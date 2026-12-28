import Combine
@testable import Peregrine
import WebKit
import XCTest

private final class BlockingPathHandler: PathHandler {
    let started = XCTestExpectation(description: "Path handler started")
    let unblock = DispatchSemaphore(value: 0)

    func handle(path _: String) -> PathHandlerResponse {
        started.fulfill()
        unblock.wait()

        return PathHandlerResponse(statusCode: 200, responseHeaders: [:], data: Data("Hi".utf8))
    }
}

final class SchemeHandlerTests: XCTestCase {
    private let timeout: TimeInterval = 120
    private let events = PassthroughSubject<Event?, Never>()
    private let blocker = BlockingPathHandler()
    private var folder: TemporaryFolder! // swiftlint:disable:this implicitly_unwrapped_optional
    private var frame: WebFrame! // swiftlint:disable:this implicitly_unwrapped_optional
    private var window: UIWindow?
    private var pageCalled: XCTestExpectation?
    private var slowCalled: XCTestExpectation?
    private var slowCall: Call?

    override func setUpWithError() throws {
        try super.setUpWithError()
        continueAfterFailure = false
        folder = try TemporaryFolder()
        try folder.write(
            """
            <script>
                const invoke = (name, signal) =>
                    fetch(`peregrine:///__rpc__/invoke/${name}`, { method: 'POST', signal });
                const controller = new AbortController();
                onload = () => invoke('page');
            </script>
            """,
            to: "www/index.html"
        )

        try folder.write("0123456789", to: "www/part.txt")

        frame = WebFrame(
            configuration: WebFrame.Configuration(
                baseURL: folder.served,
                functions: [
                    "page": { [weak self] call in
                        call.respond()
                        DispatchQueue.main.async { self?.pageCalled?.fulfill() }
                    },
                    "slow": { [weak self] call in
                        DispatchQueue.main.async {
                            self?.slowCall = call
                            self?.slowCalled?.fulfill()
                        }
                    },
                    "concurrent": { call in
                        let delay = DispatchTimeInterval.microseconds(.random(in: 0...20_000))
                        DispatchQueue.global().asyncAfter(deadline: .now() + delay) {
                            call.respond(with: "Hi")
                        }
                    }
                ],
                observables: ["event$": events.eraseToAnyPublisher()],
                pathHandlers: [
                    "block": blocker,
                    "files": InternalStoragePathHandler(directory: folder.served)
                ]
            )
        )
        // Outside a window, the first page can stop loading on a new simulator.
        window = UIWindow(frame: CGRect(x: 0, y: 0, width: 320, height: 480))
        window?.addSubview(frame.webView)
        waitForPage { frame.loadBaseURL() }
    }

    override func tearDownWithError() throws {
        blocker.unblock.signal()
        window = nil
        frame = nil
        try folder.remove()
        try super.tearDownWithError()
    }

    private func waitForPage(after action: () -> Void) {
        let called = expectation(description: "Page called")
        pageCalled = called
        action()
        wait(for: [called], timeout: timeout)
        pageCalled = nil
    }

    private func run(_ script: String) {
        let ran = expectation(description: script)
        frame.webView.evaluateJavaScript("\(script); null") { _, error in
            XCTAssertNil(error, script)
            ran.fulfill()
        }
        wait(for: [ran], timeout: timeout)
    }

    private func callSlowFunction() throws -> Call {
        let called = expectation(description: "Slow function called")
        slowCalled = called
        run("invoke('slow', controller.signal).catch(() => {})")
        wait(for: [called], timeout: timeout)

        return try XCTUnwrap(slowCall)
    }

    private func blockRequests() {
        run("fetch('peregrine:///__user__/block', { signal: controller.signal }).catch(() => {})")
        wait(for: [blocker.started], timeout: timeout)
    }

    private func subscribe(as source: String) {
        waitForPage {
            run("""
            const \(source) = new EventSource('peregrine:///__rpc__/subscribe');
            const \(source)Events = [];
            \(source).onmessage = ({ data }) => {
                const event = JSON.parse(data.replace('event$', ''));
                \(source)Events.push(event);
                if (event === 'Last') invoke('page');
            };
            \(source).onopen = () => invoke('page')
            """)
        }
    }

    private func assertEvents(_ expected: [String], receivedBy source: String) {
        waitForPage { events.send(Event("Last")) }

        let read = expectation(description: "Events read")
        frame.webView.evaluateJavaScript("\(source)Events") { result, _ in
            XCTAssertEqual(result as? [String], expected + ["Last"])
            read.fulfill()
        }
        wait(for: [read], timeout: timeout)
    }

    private func assertPageStillWorks() {
        waitForPage { run("invoke('page')") }
    }

    func testFunctionRespondsAfterAbort() throws {
        let call = try callSlowFunction()

        run("controller.abort()")
        DispatchQueue.global().async { call.respond(with: "Late") }

        assertPageStillWorks()
    }

    func testFunctionRespondsOnMainThreadAfterAbort() throws {
        let call = try callSlowFunction()

        run("controller.abort()")
        call.respond(with: "Late")

        assertPageStillWorks()
    }

    func testFunctionRespondsAfterReload() throws {
        let call = try callSlowFunction()

        waitForPage { frame.webView.reload() }
        DispatchQueue.global().async { call.respond(with: "Late") }

        assertPageStillWorks()
    }

    func testPathHandlerRespondsAfterAbort() {
        blockRequests()

        run("controller.abort()")
        blocker.unblock.signal()

        assertPageStillWorks()
    }

    func testFileIsServedAfterAbort() {
        blockRequests()

        run("fetch('app:///index.html', { signal: controller.signal }).catch(() => {})")
        run("controller.abort()")
        blocker.unblock.signal()

        assertPageStillWorks()
    }

    func testPartsAreServedDuringAborts() throws {
        let read = expectation(description: "Parts read")
        frame.webView.callAsyncJavaScript(
            """
            const part = async (url, range, signal) => {
                const response = await fetch(url, { headers: { Range: range }, signal });
                return `${response.status} ${await response.text()}`;
            };
            const urls = ['app:///part.txt', 'peregrine:///__user__/files/part.txt'];
            await Promise.allSettled(Array.from({ length: 200 }, (_, i) => {
                const controller = new AbortController();
                setTimeout(() => controller.abort(), i % 20);
                return part(urls[i % 2], 'bytes=2-', controller.signal);
            }));
            return await Promise.all(urls.map((url) => part(url, 'bytes=2-4')));
            """,
            arguments: [:],
            in: nil,
            in: .page
        ) { result in
            XCTAssertEqual(try? result.get() as? [String], ["206 234", "206 234"])
            read.fulfill()
        }
        wait(for: [read], timeout: timeout)
    }

    func testEventSentAfterUnsubscribeIsQueued() {
        subscribe(as: "first")
        blockRequests()

        run("first.close()")
        events.send(Event("Late"))
        run("")
        blocker.unblock.signal()

        subscribe(as: "second")
        assertEvents(["Late"], receivedBy: "second")
    }

    func testEventStaysQueuedWhenSubscriptionClosesEarly() {
        blockRequests()
        events.send(Event("Early"))

        run("const closed = new EventSource('peregrine:///__rpc__/subscribe')")
        run("closed.close()")
        run("")
        blocker.unblock.signal()

        subscribe(as: "source")
        assertEvents(["Early"], receivedBy: "source")
    }

    func testEventIsSentAfterOlderSubscriptionCloses() {
        subscribe(as: "older")
        subscribe(as: "newer")

        run("older.close()")
        assertPageStillWorks()

        assertEvents([], receivedBy: "newer")
    }

    func testEventsKeepOrderDuringSubscribe() {
        var sent: [String] = []
        var isSubscribing = true

        func send() {
            sent.append("\(sent.count)")
            events.send(Event(sent.last))
        }

        func sendWhileSubscribing() {
            guard isSubscribing else { return }
            send()
            DispatchQueue.main.asyncAfter(
                deadline: .now() + .milliseconds(1),
                execute: sendWhileSubscribing
            )
        }

        for _ in 0..<1_000 { send() }
        sendWhileSubscribing()
        subscribe(as: "source")
        isSubscribing = false

        assertEvents(sent, receivedBy: "source")
    }

    func testFunctionsRespondDuringAborts() {
        waitForPage {
            run("""
            Promise.allSettled(Array.from({ length: 500 }, (_, i) => {
                const controller = new AbortController();
                setTimeout(() => controller.abort(), i % 20);
                return invoke('concurrent', controller.signal).then((it) => it.text());
            })).then(() => invoke('page'))
            """)
        }
    }
}
