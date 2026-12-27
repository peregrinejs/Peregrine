@testable import Peregrine
import WebKit
import XCTest

final class WebFrameConfigurationTests: XCTestCase {
    private func waitForTitle(of webView: WKWebView) -> String? {
        let titled = XCTNSPredicateExpectation(
            predicate: NSPredicate(format: "title != ''"),
            object: webView
        )
        wait(for: [titled], timeout: 120)

        return webView.title
    }

    func testAllowsOriginOfRemoteApp() throws {
        let origins = [
            "http://example.com": "http://example.com",
            "http://example.com/": "http://example.com",
            "http://example.com/app/index.html?a=b#c": "http://example.com",
            "http://user:password@example.com/": "http://example.com",
            "HTTP://Example.COM/": "http://example.com",
            "http://example.com:80/": "http://example.com",
            "https://example.com:443/": "https://example.com",
            "http://example.com:443/": "http://example.com:443",
            "https://example.com:80/": "https://example.com:80",
            "http://localhost:8080/app/": "http://localhost:8080",
            "http://192.168.0.1:8080/app/": "http://192.168.0.1:8080",
            "http://[::1]:8080/app/": "http://[::1]:8080",
            "http://[2001:DB8:0:0:0:0:0:1]/": "http://[2001:db8::1]",
            "http://XN--MNCHEN-3YA.de/": "http://xn--mnchen-3ya.de",
            "http://m%C3%BCnchen.de/": "http://xn--mnchen-3ya.de"
        ]
        let urls = origins.keys.sorted()
        let webView = WKWebView()

        // Check that the web view agrees with the origins above.
        let json = try XCTUnwrap(String(data: JSONEncoder().encode(urls), encoding: .utf8))
        webView.loadHTMLString(
            "<script>document.title = \(json).map(url => new URL(url).origin).join(' ')</script>",
            baseURL: nil
        )
        XCTAssertEqual(
            waitForTitle(of: webView)?.components(separatedBy: " "),
            urls.compactMap { origins[$0] }
        )

        for url in urls {
            let baseURL = try XCTUnwrap(URL(string: url), url)
            let configuration = WebFrame.Configuration(baseURL: baseURL)

            XCTAssertEqual(configuration.allowedOrigin, origins[url], url)
        }
    }

    func testAllowsOriginOfFileApp() {
        let configuration = WebFrame.Configuration(baseURL: URL(fileURLWithPath: "/www"))

        XCTAssertEqual(configuration.allowedOrigin, "app://")
    }

    func testRemoteAppWithPathCallsFunction() throws {
        let baseURL = try XCTUnwrap(URL(string: "http://example.com/app/"))
        let frame = WebFrame(
            configuration: WebFrame.Configuration(
                baseURL: baseURL,
                functions: ["greet": { $0.respond(with: "Hello!") }]
            )
        )

        // Load the page without the network, but with the origin of `baseURL`.
        frame.webView.loadHTMLString(
            """
            <script>
                fetch('peregrine:///__rpc__/invoke/greet', { method: 'POST', body: '' })
                    .then(response => response.text())
                    .catch(String)
                    .then(text => { document.title = text });
            </script>
            """,
            baseURL: baseURL
        )

        XCTAssertEqual(waitForTitle(of: frame.webView), "Hello!")
    }
}
