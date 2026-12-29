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
    private var subscriptionEnded: XCTestExpectation?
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
                observables: [
                    "count$": count
                        .handleEvents(receiveCancel: { [weak self] in
                            DispatchQueue.main.async { self?.subscriptionEnded?.fulfill() }
                        })
                        .eraseToAnyPublisher()
                ]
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

    func testPageStopsWhenViewIsRemovedWhileFrameIsKept() throws {
        let frame = makeFrame()
        weak var webView: WKWebView?
        let ended = expectation(description: "Subscription ended")
        subscriptionEnded = ended

        autoreleasepool {
            waitForPage { show(frame.view) }
            webView = self.webView(in: window)
            waitForPage {
                frame.webView.evaluateJavaScript("read(); invoke('slow'); null")
            }
        }
        removeView()

        waitUntilFreed { webView }
        wait(for: [ended], timeout: timeout)
        try XCTUnwrap(slowCall).respond(with: "Late")
        count.send(Event(1))
    }

    func testViewCanBeShownAgain() {
        let frame = makeFrame()

        waitForPage { show(frame.view) }
        let shown = webView(in: window)
        removeView()
        waitForPage { show(frame.view) }

        XCTAssertNotNil(shown)
        XCTAssertNotNil(webView(in: window))
        XCTAssertFalse(webView(in: window) === shown)
    }

    func testKeepsNewerWebViewWhenOlderViewIsRemovedLater() {
        let frame = makeFrame()
        let other = UIWindow(frame: window.frame)
        weak var older: WKWebView?
        var newer: WKWebView?

        autoreleasepool {
            waitForPage { show(frame.view) }
            older = webView(in: window)
            waitForPage {
                other.rootViewController = UIHostingController(rootView: frame.view)
                other.makeKeyAndVisible()
                other.layoutIfNeeded()
            }
            newer = webView(in: other)
            XCTAssertNotNil(newer)
            XCTAssertFalse(newer === older)
        }
        removeView()

        waitUntilFreed { older }
        waitForPage { newer?.reload() }
        XCTAssertTrue(frame.webView === newer)
        other.isHidden = true
    }
}
