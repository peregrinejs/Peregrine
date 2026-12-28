import Combine
import Peregrine
import SwiftUI
import WebKit
import XCTest

/// The real web package with the real native library, and nothing faked in between.
///
/// Only what needs both sides belongs here. Keep the same tests in `EndToEndTest.kt`.
/// See "End-to-end tests" in CONTRIBUTING.md.
final class EndToEndTests: XCTestCase {
    // The first page in a new simulator can take over two minutes on a CI runner.
    private let timeout: TimeInterval = 300
    private let events = CurrentValueSubject<Event?, Never>(Event(0))
    private var subscribers = 0
    private let folder = FileManager.default.temporaryDirectory
        .appendingPathComponent(UUID().uuidString)
    private var webView: WKWebView! // swiftlint:disable:this implicitly_unwrapped_optional
    private var window: UIWindow?
    private var pageLoaded: XCTestExpectation?

    override func setUpWithError() throws {
        try super.setUpWithError()
        continueAfterFailure = false

        let bundle = URL(fileURLWithPath: #filePath)
            .appendingPathComponent("../../../../web/dist/peregrine.bundle.min.js")
            .standardizedFileURL
        // CI must not skip these tests, so there it fails to read the file instead.
        try XCTSkipIf(
            !FileManager.default.fileExists(atPath: bundle.path)
                && ProcessInfo.processInfo.environment["CI"] == nil,
            "The web package is not built. Run `pnpm install` and `pnpm build` in web/."
        )
        let script = try String(contentsOf: bundle, encoding: .utf8)

        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try write(script, to: "peregrine.js")
        try write("""
        <script src="peregrine.js"></script>
        <script>
            const client = new Peregrine.ProxyClient();
            onload = () => fetch('peregrine:///__rpc__/invoke/loaded', { method: 'POST' });
        </script>
        """, to: "index.html")
        try showFrame()
    }

    private func write(_ text: String, to name: String) throws {
        try Data(text.utf8).write(to: folder.appendingPathComponent(name))
    }

    private func showFrame() throws {
        let frame = WebFrame(
            configuration: WebFrame.Configuration(
                baseURL: folder,
                functions: [
                    "loaded": { [weak self] call in
                        call.respond()
                        DispatchQueue.main.async { self?.pageLoaded?.fulfill() }
                    },
                    "greet": { $0.respond(with: "Hello, \($0.request.text ?? "")!") },
                    "fail": { $0.fail("It is broken", code: "BROKEN") },
                    "send": { [events] call in
                        for number in 1...3 { events.send(Event(number)) }
                        call.respond()
                    }
                ],
                observables: [
                    "event$": events.handleEvents(
                        receiveSubscription: { [weak self] _ in self?.subscribers += 1 },
                        receiveCancel: { [weak self] in self?.subscribers -= 1 }
                    ).eraseToAnyPublisher()
                ]
            )
        )
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 320, height: 480))
        window.rootViewController = UIHostingController(rootView: frame.view)
        self.window = window
        waitForPage {
            window.isHidden = false
            window.layoutIfNeeded()
        }
        webView = try XCTUnwrap(findWebView(in: window))
    }

    private func findWebView(in view: UIView) -> WKWebView? {
        view as? WKWebView ?? view.subviews.lazy.compactMap(findWebView).first
    }

    override func tearDownWithError() throws {
        window = nil
        webView = nil
        try? FileManager.default.removeItem(at: folder)
        try super.tearDownWithError()
    }

    private func waitForPage(after action: () -> Void) {
        let loaded = expectation(description: "Page loaded")
        pageLoaded = loaded
        action()
        wait(for: [loaded], timeout: timeout)
        pageLoaded = nil
    }

    private func run(_ script: String) -> String? {
        let ran = expectation(description: script)
        var value: String?
        webView.callAsyncJavaScript(script, arguments: [:], in: nil, in: .page) { result in
            switch result {
            case let .success(result): value = result as? String
            case let .failure(error): XCTFail("\(error)")
            }
            ran.fulfill()
        }
        wait(for: [ran], timeout: timeout)

        return value
    }

    private func waitForNoSubscribers() {
        let changed = expectation(
            for: NSPredicate { [weak self] _, _ in self?.subscribers == 0 },
            evaluatedWith: nil
        )
        wait(for: [changed], timeout: timeout)
    }

    private func readEventsWhileSending() -> String? {
        run("""
        const events = [];
        const read = (async () => {
            for await (const event of client.event$) {
                if (events.push(event) === 4) break;
            }
        })();
        await client.send();
        await read;
        return events.join();
        """)
    }

    func testFunctionRespondsAndFails() {
        XCTAssertEqual(run("return await client.greet('wörld')"), "Hello, wörld!")
        XCTAssertEqual(
            run("return await client.fail().catch(({ code, message }) => `${code}: ${message}`)"),
            "BROKEN: It is broken"
        )
    }

    func testLoopGetsEventsFromFunctionCalledAfterIt() {
        XCTAssertEqual(readEventsWhileSending(), "0,1,2,3")
        waitForNoSubscribers()
    }

    func testWorksAgainAfterReload() {
        XCTAssertEqual(
            run("return String((await client.event$[Symbol.asyncIterator]().next()).value)"),
            "0"
        )
        XCTAssertEqual(subscribers, 1)

        waitForPage { webView.reload() }
        waitForNoSubscribers()

        XCTAssertEqual(readEventsWhileSending(), "0,1,2,3")
        XCTAssertEqual(run("return await client.greet('again')"), "Hello, again!")
        waitForNoSubscribers()
    }
}
