@testable import Peregrine
import WebKit
import XCTest

final class RouteTests: XCTestCase {
    private let timeout: TimeInterval = 120
    private var folder: TemporaryFolder! // swiftlint:disable:this implicitly_unwrapped_optional
    private var frame: WebFrame! // swiftlint:disable:this implicitly_unwrapped_optional
    private var window: UIWindow! // swiftlint:disable:this implicitly_unwrapped_optional

    override func setUpWithError() throws {
        try super.setUpWithError()
        continueAfterFailure = false
        folder = try TemporaryFolder()
        try folder.write("<title>app</title>", to: "www/index.html")
        frame = WebFrame(configuration: WebFrame.Configuration(baseURL: folder.served))
        window = UIWindow(frame: CGRect(x: 0, y: 0, width: 320, height: 480))
        window.addSubview(frame.webView)
        window.makeKeyAndVisible()
        frame.webView.load(URLRequest(url: try XCTUnwrap(URL(string: "app:///"))))
        waitForApp(at: "app:///")
    }

    override func tearDownWithError() throws {
        window.isHidden = true
        window = nil
        frame = nil
        try folder.remove()
        try super.tearDownWithError()
    }

    private func waitForApp(at url: String) {
        let webView = frame.webView
        let isShown = NSPredicate { _, _ in
            webView.title == "app" && webView.url?.absoluteString == url && !webView.isLoading
        }
        wait(for: [expectation(for: isShown, evaluatedWith: nil)], timeout: timeout)
    }

    private func run(_ body: String) throws -> String? {
        let done = expectation(description: "Script finished")
        var result: Result<Any, Error>?
        frame.webView.callAsyncJavaScript(body, in: nil, in: .page) {
            result = $0
            done.fulfill()
        }
        wait(for: [done], timeout: timeout)

        return try result?.get() as? String
    }

    func testShowsAppOnRoutes() throws {
        let route = "app:///users/jane.doe?query#hash"

        _ = try run("""
        history.pushState(null, '', '/users/jane.doe?query#hash');
        document.title = 'old';
        setTimeout(() => location.reload());
        return '';
        """)
        waitForApp(at: route)

        _ = try run("setTimeout(() => location.href = '/settings'); return ''")
        waitForApp(at: "app:///settings")
        _ = try run("setTimeout(() => history.back()); return ''")
        waitForApp(at: route)
        _ = try run("setTimeout(() => history.forward()); return ''")
        waitForApp(at: "app:///settings")
    }

    func testShowsAppAgainAfterWebProcessDied() throws {
        _ = try run("""
        history.pushState(null, '', '/settings');
        document.title = 'old';
        return '';
        """)
        frame.webView.perform(Selector(("_killWebContentProcess")))
        waitForApp(at: "app:///settings")
    }

    func testShowsAppOnlyForPages() throws {
        XCTAssertEqual(
            try run("""
            const load = (tag, properties) => new Promise(resolve => {
                const element = Object.assign(document.createElement(tag), properties);
                element.onload = () => resolve(element.contentDocument?.title ?? 'loaded');
                element.onerror = () => resolve('failed');
                document.body.append(element);
            });
            return [
                (await fetch('/missing', { headers: { Accept: 'text/html' } })).status,
                await load('script', { src: '/missing' }),
                await load('img', { src: '/missing' }),
                await load('iframe', { src: '/missing' }),
            ].join(' ');
            """),
            "404 failed failed app"
        )
    }
}
