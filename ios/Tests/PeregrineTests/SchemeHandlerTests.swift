import Combine
@testable import Peregrine
import WebKit
import XCTest

/// Keeps the requests behind it waiting, since requests are handled one at a time.
private final class BlockingPathHandler: PathHandler {
    let started = XCTestExpectation(description: "Path handler started")
    let unblock = DispatchSemaphore(value: 0)

    func handle(path _: String) -> PathHandlerResponse {
        started.fulfill()
        unblock.wait()

        return PathHandlerResponse(statusCode: 200, responseHeaders: [:], data: Data("Hi".utf8))
    }
}

/// These requests are cancelled by the page. Answering one of them raises an
/// exception in WebKit, which crashes the tests.
final class SchemeHandlerTests: XCTestCase {
    // WebKit can take a long time to start on a CI runner.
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
                pathHandlers: ["block": blocker]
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

    /// Waits until the page calls the function `page`.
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

    /// Makes the page call the function `slow`, which does not respond yet.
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

    /// Also waits until everything sent before has reached WebKit.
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

    func testEventIsSentAfterUnsubscribe() {
        waitForPage {
            run("""
            const source = new EventSource('peregrine:///__rpc__/subscribe');
            source.onopen = () => invoke('page')
            """)
        }
        blockRequests()

        run("source.close()")
        events.send(Event("Late"))
        // Wait for the event, which is delivered on the main run loop.
        run("")
        blocker.unblock.signal()

        assertPageStillWorks()
    }

    /// Requests are cancelled while other threads are responding to them.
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
