@testable import Peregrine
import WebKit
import XCTest

private final class FakeFrameInfo: WKFrameInfo {
    private let isMain: Bool

    override var isMainFrame: Bool { isMain }

    init(isMain: Bool) {
        self.isMain = isMain
    }
}

private final class FakeNavigationAction: WKNavigationAction {
    private let url: URL
    private let target: WKFrameInfo

    override var request: URLRequest { URLRequest(url: url) }
    override var targetFrame: WKFrameInfo? { target }

    init(url: URL, isForMainFrame: Bool) {
        self.url = url
        target = FakeFrameInfo(isMain: isForMainFrame)
    }
}

final class WebFrameNavigationDelegateTests: XCTestCase {
    private func policy(
        for url: String,
        isForMainFrame: Bool = true,
        baseURL: String = "file:///www/"
    ) throws -> WKNavigationActionPolicy? {
        let frame = WebFrame(
            configuration: WebFrame.Configuration(baseURL: try XCTUnwrap(URL(string: baseURL)))
        )
        let action = FakeNavigationAction(
            url: try XCTUnwrap(URL(string: url)),
            isForMainFrame: isForMainFrame
        )
        // WebKit crashes when it frees an action or frame that it did not create.
        _ = Unmanaged.passRetained(action)
        var policy: WKNavigationActionPolicy?

        frame.webViewNavigationDelegate.webView(frame.webView, decidePolicyFor: action) {
            policy = $0
        }

        return policy
    }

    func testKeepsPagesOfAppInWebView() throws {
        XCTAssertEqual(try policy(for: "app:///nested/index.html?a#b"), .allow)
        XCTAssertEqual(
            try policy(for: "http://localhost:5173/other", baseURL: "http://localhost:5173"),
            .allow
        )
    }

    func testDoesNotOpenOtherSitesInWebView() throws {
        for url in ["https://example.com/a?b#c", "unknown:link"] {
            XCTAssertEqual(try policy(for: url), .cancel, url)
        }
        XCTAssertEqual(
            try policy(for: "http://localhost:8080/", baseURL: "http://localhost:5173"),
            .cancel
        )
    }

    func testLetsIframesNavigate() throws {
        for url in ["https://example.com/", "data:text/html,frame", "unknown:link"] {
            XCTAssertEqual(try policy(for: url, isForMainFrame: false), .allow, url)
        }
    }
}
