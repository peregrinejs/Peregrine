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
    private let isDownload: Bool

    override var request: URLRequest { URLRequest(url: url) }
    override var targetFrame: WKFrameInfo? { target }
    override var shouldPerformDownload: Bool { isDownload }

    init(url: URL, isForMainFrame: Bool, isDownload: Bool) {
        self.url = url
        target = FakeFrameInfo(isMain: isForMainFrame)
        self.isDownload = isDownload
    }
}

final class WebFrameNavigationDelegateTests: XCTestCase {
    private func policy(
        for url: String,
        isForMainFrame: Bool = true,
        isDownload: Bool = false,
        baseURL: String = "file:///www/"
    ) throws -> WKNavigationActionPolicy? {
        let frame = WebFrame(
            configuration: WebFrame.Configuration(baseURL: try XCTUnwrap(URL(string: baseURL)))
        )
        let action = FakeNavigationAction(
            url: try XCTUnwrap(URL(string: url)),
            isForMainFrame: isForMainFrame,
            isDownload: isDownload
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

    func testDoesNotFollowLinksToFilesOfAppThatAreNotPages() throws {
        let folder = try TemporaryFolder()
        defer { try? folder.remove() }
        let baseURL = folder.served.absoluteString

        for file in ["export.zip", "module.wasm", "data.unknown", "nested/export.zip"] {
            try folder.write("file", to: "www/\(file)")
            XCTAssertEqual(try policy(for: "app:///\(file)?a#b", baseURL: baseURL), .cancel, file)
        }
        XCTAssertEqual(
            try policy(for: "app:///export.zip", isForMainFrame: false, baseURL: baseURL),
            .cancel
        )
    }

    func testFollowsLinksToFilesOfAppThatArePages() throws {
        let folder = try TemporaryFolder()
        defer { try? folder.remove() }
        let baseURL = folder.served.absoluteString

        let pages = ["page.html", "notes.txt", "image.png", "document.pdf", "video.mp4"]

        for file in pages + ["nested/index.html"] {
            try folder.write("file", to: "www/\(file)")
            XCTAssertEqual(try policy(for: "app:///\(file)", baseURL: baseURL), .allow, file)
        }
        XCTAssertEqual(try policy(for: "app:///nested/", baseURL: baseURL), .allow)
        XCTAssertEqual(try policy(for: "app:///nested", baseURL: baseURL), .allow)
    }

    func testFollowsLinksToRoutesThatLookLikeFiles() throws {
        let folder = try TemporaryFolder()
        defer { try? folder.remove() }

        for route in ["users/john.doe", "export.zip", "../secret.zip"] {
            XCTAssertEqual(
                try policy(for: "app:///\(route)", baseURL: folder.served.absoluteString),
                .allow,
                route
            )
        }
    }

    func testDoesNotFollowLinksWithDownload() throws {
        let folder = try TemporaryFolder()
        defer { try? folder.remove() }
        let baseURL = folder.served.absoluteString

        let urls = ["app:///index.html", "blob:app:///1234", "data:text/csv,a"]

        for url in urls + ["app:///missing.csv"] {
            XCTAssertEqual(try policy(for: url, isDownload: true, baseURL: baseURL), .cancel, url)
        }
        XCTAssertEqual(
            try policy(
                for: "http://localhost:5173/export",
                isDownload: true,
                baseURL: "http://localhost:5173"
            ),
            .cancel
        )
    }
}
