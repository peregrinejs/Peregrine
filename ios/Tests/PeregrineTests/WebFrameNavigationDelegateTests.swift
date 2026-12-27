import Network
@testable import Peregrine
import WebKit
import XCTest

/// Notes the error of a failed navigation, then passes it on to the real delegate.
private final class NavigationRecorder: NSObject, WKNavigationDelegate {
    let delegate: WebFrameNavigationDelegate
    let failed = XCTestExpectation(description: "Navigation failed")
    private(set) var error: Error?

    init(_ delegate: WebFrameNavigationDelegate) {
        self.delegate = delegate
    }

    func webView(
        _ webView: WKWebView,
        // swiftlint:disable:next line_length
        didFailProvisionalNavigation navigation: WKNavigation!, // swiftlint:disable:this implicitly_unwrapped_optional
        withError error: Error
    ) {
        delegate.webView(webView, didFailProvisionalNavigation: navigation, withError: error)
        self.error = error
        failed.fulfill()
    }

    func webView(
        _ webView: WKWebView,
        didFail navigation: WKNavigation!, // swiftlint:disable:this implicitly_unwrapped_optional
        withError error: Error
    ) {
        delegate.webView(webView, didFail: navigation, withError: error)
        self.error = error
        failed.fulfill()
    }

    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationAction: WKNavigationAction,
        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
        delegate.webView(
            webView,
            decidePolicyFor: navigationAction,
            decisionHandler: decisionHandler
        )
    }
}

final class WebFrameNavigationDelegateTests: XCTestCase {
    /// Loads a first page that does not finish, and returns the error.
    private func errorOfFirstLoad(from baseURL: URL) throws -> Error {
        let frame = WebFrame(configuration: WebFrame.Configuration(baseURL: baseURL))
        let recorder = NavigationRecorder(frame.webViewNavigationDelegate)
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 320, height: 480))
        window.addSubview(frame.webView)
        frame.webView.navigationDelegate = recorder
        frame.loadBaseURL()

        wait(for: [recorder.failed], timeout: 120)

        return try withExtendedLifetime(window) { try XCTUnwrap(recorder.error) }
    }

    func testFirstPageThatCannotLoadDoesNotCrash() throws {
        let url = try XCTUnwrap(URL(string: "https://peregrine.invalid/"))
        let error = try errorOfFirstLoad(from: url)

        XCTAssertFalse(WebFrameNavigationDelegate.isCancellation(error), "\(error)")
    }

    func testFirstPageThatStopsLoadingIsCancelled() throws {
        let folder = try TemporaryFolder()
        defer { try? folder.remove() }
        try folder.write(
            "<script>window.stop()</script><script src='app.js'></script>",
            to: "www/index.html"
        )

        let error = try errorOfFirstLoad(from: folder.served)

        XCTAssertTrue(WebFrameNavigationDelegate.isCancellation(error), "\(error)")
    }

    func testFirstPageThatRedirectsToAnotherHostIsCancelled() throws {
        let server = try NWListener(using: .tcp)
        let ready = expectation(description: "Server is ready")
        server.stateUpdateHandler = { if case .ready = $0 { ready.fulfill() } }
        server.newConnectionHandler = { connection in
            connection.start(queue: .main)
            connection.receive(minimumIncompleteLength: 1, maximumLength: 65_536) { _, _, _, _ in
                let response = "HTTP/1.1 302 Found\r\nLocation: http://other.invalid/\r\n"
                    + "Content-Length: 0\r\nConnection: close\r\n\r\n"
                connection.send(
                    content: Data(response.utf8),
                    completion: .contentProcessed { _ in connection.cancel() }
                )
            }
        }
        server.start(queue: .main)
        defer { server.cancel() }
        wait(for: [ready], timeout: 30)

        let port = try XCTUnwrap(server.port)
        let url = try XCTUnwrap(URL(string: "http://127.0.0.1:\(port)/"))
        let error = try errorOfFirstLoad(from: url)

        XCTAssertTrue(WebFrameNavigationDelegate.isCancellation(error), "\(error)")
    }
}
