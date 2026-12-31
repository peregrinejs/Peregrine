import Combine
@testable import Peregrine
import SwiftUI
import WebKit
import XCTest

final class WebFrameTests: XCTestCase {
    private let timeout: TimeInterval = 120
    private var folder: TemporaryFolder! // swiftlint:disable:this implicitly_unwrapped_optional
    private var window: UIWindow! // swiftlint:disable:this implicitly_unwrapped_optional
    private var host: UIHostingController<WebFrameRepresentable>?
    private var pageCalled: XCTestExpectation?
    private var slowCall: Call?
    private let count = CurrentValueSubject<Event?, Never>(Event(0))

    override func setUpWithError() throws {
        try super.setUpWithError()
        continueAfterFailure = false
        folder = try TemporaryFolder()
        try folder.write(
            """
            <script>
                const invoke = (name) =>
                    fetch(`peregrine:///__rpc__/invoke/${name}`, { method: 'POST' });
                const read = async () => {
                    for (;;) await fetch('peregrine:///__rpc__/subscribe/count$/1');
                };
                onload = () => invoke('page');
            </script>
            """,
            to: "www/index.html"
        )
        window = UIWindow(frame: CGRect(x: 0, y: 0, width: 320, height: 480))
        window.makeKeyAndVisible()
    }

    override func tearDownWithError() throws {
        window.isHidden = true
        window = nil
        host = nil
        try folder.remove()
        try super.tearDownWithError()
    }

    private func makeFrame() -> WebFrame {
        WebFrame(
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
                            self?.pageCalled?.fulfill()
                        }
                    }
                ],
                observables: ["count$": count.eraseToAnyPublisher()]
            )
        )
    }

    private func waitForPage(after action: () -> Void) {
        let called = expectation(description: "Page called")
        pageCalled = called
        action()
        wait(for: [called], timeout: timeout)
        pageCalled = nil
    }

    private func show(_ view: WebFrameRepresentable) {
        if let host = host {
            host.rootView = view
        } else {
            host = UIHostingController(rootView: view)
            window.rootViewController = host
        }
        window.layoutIfNeeded()
    }

    private func webView(in view: UIView) -> WKWebView? {
        view as? WKWebView ?? view.subviews.lazy.compactMap { self.webView(in: $0) }.first
    }

    private func removeView() {
        autoreleasepool {
            window.rootViewController = nil
            host = nil
        }
    }

    private func waitUntilFreed(_ object: () -> AnyObject?) {
        let end = Date() + timeout
        while object() != nil, Date() < end {
            autoreleasepool { RunLoop.main.run(until: Date() + 0.01) }
        }
        XCTAssertNil(object())
    }

    private func assertIsFreed(after show: (WebFrame) -> Void) {
        weak var frame: WebFrame?
        weak var webView: WKWebView?

        autoreleasepool {
            let newFrame = makeFrame()
            show(newFrame)
            frame = newFrame
            webView = self.webView(in: window)
        }
        removeView()

        waitUntilFreed { frame }
        waitUntilFreed { webView }
    }

    private func run(_ body: String, in frame: WebFrame) throws -> String? {
        let done = expectation(description: "Script finished")
        var result: Result<Any, Error>?
        frame.webView.callAsyncJavaScript(body, in: nil, in: .page) {
            result = $0
            done.fulfill()
        }
        wait(for: [done], timeout: timeout)

        return try result?.get() as? String
    }

    private func waitForURL(_ url: String, in frame: WebFrame) {
        let isShown = NSPredicate { _, _ in
            frame.webView.url?.absoluteString == url && !frame.webView.isLoading
        }
        wait(for: [expectation(for: isShown, evaluatedWith: nil)], timeout: timeout)
    }

    func testAddsMissingSlashToFolder() throws {
        try folder.write("nested index", to: "www/nested/index.html")
        try folder.write("text", to: "www/nested/with space.txt")
        try folder.write("new index", to: "www/100% new/index.html")
        let frame = makeFrame()
        waitForPage { show(frame.view) }

        XCTAssertEqual(try run("return String((await fetch('/nested')).status)", in: frame), "404")
        XCTAssertEqual(
            try run(
                """
                const iframe = document.createElement('iframe');
                iframe.src = '/100%25%20new?query#hash';
                document.body.append(iframe);
                const { contentWindow } = iframe;
                while (!contentWindow.location.pathname.endsWith('/100%25%20new/') ||
                    contentWindow.document.readyState !== 'complete') {
                    await new Promise(resolve => setTimeout(resolve, 10));
                }
                return contentWindow.location.href + ' ' + contentWindow.document.body.innerText;
                """,
                in: frame
            ),
            "app:///100%25%20new/?query#hash new index"
        )

        frame.webView.evaluateJavaScript("location.href = '/nested?query#hash'; null")
        waitForURL("app:///nested/?query#hash", in: frame)
        XCTAssertEqual(try run("return document.body.innerText", in: frame), "nested index")
        XCTAssertEqual(
            try run("return (await fetch('with%20space.txt')).text()", in: frame),
            "text"
        )

        frame.webView.evaluateJavaScript("history.back(); null")
        waitForURL("app:///", in: frame)
    }

    func testStreamsWebAssembly() throws {
        try folder.write("\u{0}asm\u{1}\u{0}\u{0}\u{0}", to: "www/module.wasm")
        let frame = makeFrame()
        waitForPage { show(frame.view) }

        XCTAssertEqual(
            try run(
                """
                const { module } = await WebAssembly.instantiateStreaming(fetch('/module.wasm'));
                return String(module);
                """,
                in: frame
            ),
            "[object WebAssembly.Module]"
        )
    }

    func testIsFreedAfterViewIsUsed() {
        weak var frame: WebFrame?

        autoreleasepool {
            let newFrame = makeFrame()
            _ = newFrame.view
            frame = newFrame
        }

        XCTAssertNil(frame)
    }

    func testIsFreedAfterViewIsShown() {
        assertIsFreed { frame in waitForPage { show(frame.view) } }
    }

    func testIsFreedWhilePageLoads() {
        for milliseconds in [0, 1, 5, 10, 20, 50, 100, 200] {
            assertIsFreed { frame in
                show(frame.view)
                RunLoop.main.run(until: Date() + Double(milliseconds) / 1_000)
            }
        }
    }

    func testIsFreedWhileFunctionRunsAndObservableIsRead() throws {
        assertIsFreed { frame in
            waitForPage { show(frame.view) }
            waitForPage {
                frame.webView.evaluateJavaScript("read(); invoke('slow'); null")
            }
        }

        try XCTUnwrap(slowCall).respond(with: "Late")
        count.send(Event(1))
        waitForPage { show(makeFrame().view) }
    }

    func testIsFreedAfterViewIsUpdatedWithNewFrame() {
        assertIsFreed { frame in
            waitForPage { show(frame.view) }
            show(makeFrame().view)
        }
    }

    func testPageWorksAfterViewIsUpdatedWithNewFrame() throws {
        autoreleasepool {
            waitForPage { show(makeFrame().view) }
        }
        let shown = try XCTUnwrap(webView(in: window))
        show(makeFrame().view)

        XCTAssertTrue(webView(in: window) === shown)
        waitForPage { shown.reload() }

        // An external link must not replace the page.
        waitForPage {
            shown.evaluateJavaScript(
                "location = 'about:blank'; setTimeout(() => invoke('page'), 200); null"
            )
        }

        shown.evaluateJavaScript("setTimeout(() => alert('Hi')); null")
        let alerted = expectation(
            for: NSPredicate { [host] _, _ in
                (host?.presentedViewController as? UIAlertController)?.message == "Hi"
            },
            evaluatedWith: nil
        )
        wait(for: [alerted], timeout: timeout)
    }

    func testViewWorksWithoutFrame() throws {
        let view = makeFrame().view

        waitForPage { show(view) }
        let shown = try XCTUnwrap(webView(in: window))
        waitForPage { shown.reload() }
    }

    private func evaluate(_ script: String, in frame: WebFrame) -> String? {
        let done = expectation(description: "Script evaluated")
        var result: String?
        frame.webView.evaluateJavaScript(script) { value, _ in
            result = value as? String
            done.fulfill()
        }
        wait(for: [done], timeout: timeout)
        return result
    }

    func testKeepsPageWhenViewIsShownAgain() {
        let frame = makeFrame()
        let loadedAgain = expectation(description: "Page loaded again")
        loadedAgain.isInverted = true

        waitForPage { show(frame.view) }
        let shown = webView(in: window)
        _ = evaluate("window.kept = 'kept'", in: frame)
        removeView()
        pageCalled = loadedAgain
        show(frame.view)
        wait(for: [loadedAgain], timeout: 1)

        XCTAssertNotNil(shown)
        XCTAssertTrue(webView(in: window) === shown)
        XCTAssertEqual(evaluate("kept", in: frame), "kept")
        XCTAssertEqual(evaluate("document.visibilityState", in: frame), "visible")
    }

    func testRunsPageWhileNoViewShowsIt() {
        let frame = makeFrame()
        waitForPage { show(frame.view) }
        removeView()

        waitForPage {
            frame.webView.evaluateJavaScript("invoke('slow').then(() => invoke('page')); null")
        }
        waitForPage { slowCall?.respond(with: "Late") }

        XCTAssertEqual(evaluate("document.visibilityState", in: frame), "hidden")
    }

    func testGivesPageToViewThatShowedItLast() {
        let frame = makeFrame()
        let other = UIWindow(frame: window.frame)

        waitForPage { show(frame.view) }
        let shown = webView(in: window)
        other.rootViewController = UIHostingController(rootView: frame.view)
        other.makeKeyAndVisible()
        other.layoutIfNeeded()

        XCTAssertNotNil(shown)
        XCTAssertTrue(webView(in: other) === shown)
        XCTAssertNil(webView(in: window))

        removeView()
        XCTAssertTrue(webView(in: other) === shown)
        other.isHidden = true
    }

    func testPageCanStopLoading() throws {
        try folder.write(
            """
            <script>
                const invoke = () =>
                    fetch('peregrine:///__rpc__/invoke/page', { method: 'POST' });
                stop();
                invoke();
            </script>
            """,
            to: "www/index.html"
        )
        let frame = makeFrame()

        waitForPage { show(frame.view) }
        waitForPage { frame.webView.evaluateJavaScript("invoke(); null") }
    }
}
