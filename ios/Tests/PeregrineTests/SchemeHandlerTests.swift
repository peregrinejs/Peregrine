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

private let page = #"""
<script>
    const invoke = (name, signal) =>
        fetch(`peregrine:///__rpc__/invoke/${name}`, { method: 'POST', signal });
    const controller = new AbortController();
    const events = [];
    const subscribe = async (name, signal) => {
        const received = [];
        const id = events.push(received);
        const url = `peregrine:///__rpc__/subscribe/${encodeURIComponent(name)}/${id}`;
        for (;;) {
            const text = await (await fetch(url, { signal })).text();
            if (!text) return received.push('done');
            received.push(...JSON.parse(text));
        }
    };
    const requestOnce = async (name) => {
        await (await fetch(`peregrine:///__rpc__/subscribe/${name}/once`)).text();
        await invoke('page');
    };
    const read = (name) => { subscribe(name, controller.signal).catch(() => {}) };
    const until = async (condition) => {
        for (const end = Date.now() + 100_000; !condition();) {
            if (Date.now() > end) {
                const received = events.map((list) => ({
                    count: list.length,
                    firstOutOfOrder: list.findIndex((data, i) => data !== i),
                    last: list.slice(-3)
                }));
                throw new Error(`${condition}: ${JSON.stringify(received)}`);
            }
            await new Promise((resolve) => setTimeout(resolve, 5));
        }
    };
    onload = () => invoke('page');
</script>
"""#

private final class Counter {
    private let lock = NSLock()
    private var count = 0

    var value: Int {
        lock.lock()
        defer { lock.unlock() }
        return count
    }

    func add(_ number: Int) {
        lock.lock()
        count += number
        lock.unlock()
    }
}

final class SchemeHandlerTests: XCTestCase {
    private let timeout: TimeInterval = 300
    private let events = PassthroughSubject<Event?, Never>()
    private let count = CurrentValueSubject<Event?, Never>(Event(0))
    private let subscribers = Counter()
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
        try folder.write(page, to: "www/index.html")
        try folder.write("0123456789", to: "www/part.txt")
        showFrame()
    }

    private func showFrame() {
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
                    "send": { [events] call in
                        events.send(Event("Sent"))
                        call.respond()
                    },
                    "concurrent": { call in
                        let delay = DispatchTimeInterval.microseconds(.random(in: 0...20_000))
                        DispatchQueue.global().asyncAfter(deadline: .now() + delay) {
                            call.respond(with: "Hi")
                        }
                    }
                ],
                observables: [
                    "event$": events.eraseToAnyPublisher(),
                    "count$": count.handleEvents(
                        receiveSubscription: { [subscribers] _ in
                            XCTAssertTrue(Thread.isMainThread)
                            subscribers.add(1)
                        },
                        receiveCancel: { [subscribers] in subscribers.add(-1) }
                    ).eraseToAnyPublisher(),
                    "end$": [Event("é\n"), nil, Event(), Event(2)].publisher.eraseToAnyPublisher()
                ],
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

    private func waitUntil(_ condition: String) {
        let met = expectation(description: condition)
        frame.webView.callAsyncJavaScript(
            "await until(() => \(condition))",
            arguments: [:],
            in: nil,
            in: .page
        ) { result in
            if case let .failure(error) = result { XCTFail("\(error)") }
            met.fulfill()
        }
        wait(for: [met], timeout: timeout)
    }

    private func waitForSubscribers(_ number: Int) {
        let changed = expectation(
            for: NSPredicate { [subscribers] _, _ in subscribers.value == number },
            evaluatedWith: nil
        )
        wait(for: [changed], timeout: timeout)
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

    func testEachReaderGetsCurrentValue() {
        run("read('count$')")
        waitUntil("events[0]?.length === 1")
        count.send(Event(1))
        waitUntil("events[0].length === 2")
        run("read('count$')")
        waitUntil("events[1]?.length === 1")
        count.send(Event(2))
        waitUntil("JSON.stringify(events) === '[[0,1,2],[1,2]]'")
    }

    func testReaderEndsWithObservable() {
        run("read('end$')")
        waitUntil(#"JSON.stringify(events) === '[["é\\n",null,2,"done"]]'"#)
    }

    func testObservableIsCollectedOnlyWhileItIsRead() {
        XCTAssertEqual(subscribers.value, 0)

        run("read('count$'); read('count$')")
        waitForSubscribers(2)
        run("controller.abort()")
        waitForSubscribers(0)

        waitForPage { frame.webView.reload() }
        run("read('count$')")
        waitForSubscribers(1)
        waitForPage { frame.webView.reload() }
        waitForSubscribers(0)

        waitForPage { run("requestOnce('count$')") }
        XCTAssertEqual(subscribers.value, 1)
        waitForPage { frame.webView.reload() }
        XCTAssertEqual(subscribers.value, 0)
    }

    func testReaderGetsEventFromFunctionCalledAfterIt() {
        for index in 0..<50 {
            run("read('event$'); invoke('send')")
            waitUntil("events[\(index)]?.length > 0")
        }
    }

    func testEventsArriveInOrderWithoutLaterEvent() {
        waitForPage { run("read('event$'); invoke('page')") }

        var sent = 0
        for size in Array(repeating: 1, count: 5) + Array(repeating: 2, count: 20) + [1_000] {
            let numbers = sent..<(sent + size)
            sent += size
            DispatchQueue.global().async { [events] in
                for number in numbers { events.send(Event(number)) }
            }
            waitUntil("events[0].length === \(sent) && events[0].every((data, i) => data === i)")
        }
    }

    func testServerIsFreedWhileObservableIsRead() {
        weak var server: RPCServer?

        autoreleasepool {
            showFrame()
            run("read('count$')")
            waitForSubscribers(1)
            server = frame.rpcServer
            frame.webView.removeFromSuperview()
            frame = nil
        }

        waitForSubscribers(0)
        XCTAssertNil(server)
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
