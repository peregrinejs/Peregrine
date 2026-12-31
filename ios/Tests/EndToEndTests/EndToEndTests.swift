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
    private let valueReaders: [String: RemoteFunction] = [
        "text": { try $0.respond(with: $0.request.text) },
        "readString": { try $0.respond(with: $0.request.json(String.self)) },
        "readNumber": { try $0.respond(with: $0.request.json(Double.self)) },
        "readBool": { try $0.respond(with: $0.request.json(Bool.self)) },
        "readOptional": { try $0.respond(with: $0.request.json(String?.self)) },
        "readNested": { try $0.respond(with: $0.request.json([String: [Int]].self)) }
    ]
    private let folder = FileManager.default.temporaryDirectory
        .appendingPathComponent(UUID().uuidString)
    private var webView: WKWebView! // swiftlint:disable:this implicitly_unwrapped_optional
    private var window: UIWindow?
    private var frame: WebFrame?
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
        try write("""
        <script src="peregrine.js"></script>
        <script>
            const client = new Peregrine.ProxyClient();
            const events = [];
            (async () => { for await (const event of client.event$) events.push(event); })();
            onload = () => fetch('peregrine:///__rpc__/invoke/loaded', { method: 'POST' });
        </script>
        """, to: "subscribed.html")
        try write("<title>A page without a client</title>", to: "empty.html")
        try write("A file that is not shown", to: "download.zip")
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
                    "throwError": { _ in
                        throw NSError(
                            domain: "test",
                            code: 1,
                            userInfo: [NSLocalizedDescriptionKey: "It is broken"]
                        )
                    },
                    "respondAndThrow": { call in
                        call.respond(with: "First")
                        throw URLError(.unknown)
                    },
                    "send": { [events] call in
                        for number in 1...3 { events.send(Event(number)) }
                        call.respond()
                    },
                    "sendSoon": { [events] call in
                        call.respond()
                        DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) {
                            events.send(Event(1))
                        }
                    }
                ].merging(valueReaders) { $1 },
                observables: [
                    "event$": events.handleEvents(
                        receiveSubscription: { [weak self] _ in self?.subscribers += 1 },
                        receiveCancel: { [weak self] in self?.subscribers -= 1 }
                    ).eraseToAnyPublisher()
                ]
            )
        )
        self.frame = frame
        waitForPage { showInNewWindow(frame) }
        webView = try XCTUnwrap(window.flatMap(findWebView))
    }

    private func showInNewWindow(_ frame: WebFrame) {
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 320, height: 480))
        window.rootViewController = UIHostingController(rootView: frame.view)
        self.window = window
        window.isHidden = false
        window.layoutIfNeeded()
    }

    private func findWebView(in view: UIView) -> WKWebView? {
        view as? WKWebView ?? view.subviews.lazy.compactMap(findWebView).first
    }

    override func tearDownWithError() throws {
        window = nil
        frame = nil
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

    private func waitForSubscribers(_ count: Int) {
        let changed = expectation(
            for: NSPredicate { [weak self] _, _ in self?.subscribers == count },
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

    func testFunctionReadsValueAsJSON() {
        XCTAssertEqual(
            run("""
            return JSON.stringify([
                await client.readString('5'),
                await client.readNumber(5),
                await client.readBool(false),
                await client.readOptional(null),
                await client.readOptional(),
                await client.readNested({ a: [1, 2] }),
            ]);
            """),
            #"["5",5,false,null,null,{"a":[1,2]}]"#
        )
    }

    func testFunctionReadsValueAsText() {
        XCTAssertEqual(
            run("""
            return JSON.stringify([
                await client.text('{"a":1}'),
                await client.text(5),
                await client.text(true),
                await client.text(),
                await client.text({ a: [1, 2] }),
                await client.text(new Date(0)),
                await client.text('a😀'.slice(0, 2)),
            ]);
            """),
            #"["{\"a\":1}","5","true",null,"{\"a\":[1,2]}","1970-01-01T00:00:00.000Z","a�"]"#
        )
    }

    func testFunctionThatRespondsWithoutValueReturnsNull() {
        XCTAssertEqual(run("return String(await client.send())"), "null")
    }

    func testFunctionThatThrowsFailsItsCall() {
        XCTAssertEqual(
            run("""
            const error = await client.throwError().catch(error => error);
            return [error.code, error.message, await client.greet('again')].map(String).join();
            """),
            "null,It is broken,Hello, again!"
        )
    }

    func testFunctionThatRespondsAndThenThrowsKeepsItsResponse() {
        XCTAssertEqual(
            run("return [await client.respondAndThrow(), await client.greet('again')].join()"),
            "First,Hello, again!"
        )
    }

    func testLoopGetsEventsFromFunctionCalledAfterIt() {
        XCTAssertEqual(readEventsWhileSending(), "0,1,2,3")
        waitForSubscribers(0)
    }

    func testLoopKeepsGettingEventsInNewWindow() throws {
        XCTAssertEqual(
            run("""
            window.loop = client.event$[Symbol.asyncIterator]();
            return String((await loop.next()).value);
            """),
            "0"
        )

        showInNewWindow(try XCTUnwrap(frame))

        XCTAssertEqual(
            run("""
            await client.send();
            const events = [];
            while (events.length < 3) events.push((await loop.next()).value);
            return events.join() + ' ' + await client.greet('again');
            """),
            "1,2,3 Hello, again!"
        )
        XCTAssertEqual(subscribers, 1)
    }

    func testWorksAgainAfterReload() {
        XCTAssertEqual(
            run("return String((await client.event$[Symbol.asyncIterator]().next()).value)"),
            "0"
        )
        XCTAssertEqual(subscribers, 1)

        waitForPage { webView.reload() }
        waitForSubscribers(0)

        XCTAssertEqual(readEventsWhileSending(), "0,1,2,3")
        XCTAssertEqual(run("return await client.greet('again')"), "Hello, again!")
        waitForSubscribers(0)
    }

    func testSeveralClientsWorkAtTheSameTime() {
        XCTAssertEqual(
            run("""
            const clients = [client, new Peregrine.ProxyClient()];
            const reads = clients.map(async ({ event$ }) => {
                const events = [];
                for await (const event of event$) {
                    if (events.push(event) === 4) return events.join();
                }
            });
            await Promise.all(clients.map(({ greet }) => greet('both')));
            await clients[1].send();
            return [
                ...await Promise.all(reads),
                await clients[0].greet('first'),
                await clients[1].greet('second'),
            ].join(' ');
            """),
            "0,1,2,3 0,1,2,3 Hello, first! Hello, second!"
        )
        waitForSubscribers(0)
    }

    func testIframeOfAppHasItsOwnClient() {
        XCTAssertEqual(
            run("""
            window.iframe = document.createElement('iframe');
            iframe.src = 'index.html';
            const loaded = new Promise(resolve => { iframe.onload = resolve });
            document.body.append(iframe);
            await loaded;
            const other = iframe.contentWindow.eval('client');
            window.loops = [client, other].map(({ event$ }) => event$[Symbol.asyncIterator]());
            const events = await Promise.all(loops.map(loop => loop.next()));
            return [...events.map(({ value }) => value), await other.greet('iframe')].join(' ');
            """),
            "0 0 Hello, iframe!"
        )
        XCTAssertEqual(subscribers, 2)

        // The iframe gets an event, but has no time to ask for the next one.
        _ = run("""
        await client.sendSoon();
        const end = performance.now() + 1000;
        while (performance.now() < end);
        iframe.remove();
        """)
        waitForSubscribers(1)
        XCTAssertEqual(run("return await client.greet('page')"), "Hello, page!")
    }
}

// Leaving a page or staying on it
extension EndToEndTests {
    func testLeavingPageEndsItsSubscriptions() {
        XCTAssertEqual(
            run("return String((await client.event$[Symbol.asyncIterator]().next()).value)"),
            "0"
        )
        XCTAssertEqual(subscribers, 1)

        _ = run("location.href = 'empty.html'")
        waitForSubscribers(0)
    }

    func testLeavingPageThatWroteItsDocumentAgainEndsItsSubscriptions() {
        XCTAssertEqual(
            run("return String((await client.event$[Symbol.asyncIterator]().next()).value)"),
            "0"
        )

        // This removes the listeners of the web package.
        _ = run("document.open(); document.write('New'); document.close()")
        waitForPage { _ = run("location.href = 'index.html'") }
        waitForSubscribers(0)

        XCTAssertEqual(readEventsWhileSending(), "0,1,2,3")
        waitForSubscribers(0)
    }

    func testNewPageKeepsSubscriptionThatItStartsAtOnce() {
        XCTAssertEqual(
            run("return String((await client.event$[Symbol.asyncIterator]().next()).value)"),
            "0"
        )

        waitForPage { _ = run("location.href = 'subscribed.html'") }

        XCTAssertEqual(
            run("""
            const wait = () => new Promise(resolve => setTimeout(resolve, 50));
            while (events.length < 1) await wait();
            await client.send();
            while (events.length < 4) await wait();
            return events.join();
            """),
            "0,1,2,3"
        )
        waitForSubscribers(1)
    }

    func testChangingOnlyTheHashOrStateKeepsSubscriptions() {
        XCTAssertEqual(
            run("""
            const loop = client.event$[Symbol.asyncIterator]();
            const events = [(await loop.next()).value];
            const wait = () => new Promise(resolve => setTimeout(resolve, 500));
            location.hash = 'hash';
            await wait();
            history.pushState(null, '', '#state');
            await wait();
            await client.send();
            while (events.length < 4) events.push((await loop.next()).value);
            return events.join();
            """),
            "0,1,2,3"
        )
        XCTAssertEqual(subscribers, 1)
    }

    func testNavigationThatStaysOnPageKeepsItsLoops() {
        // WebKit breaks requests during a navigation. Calls then fail, and loops subscribe again.
        XCTAssertEqual(
            run("""
            const events = [];
            (async () => { for await (const event of client.event$) events.push(event); })();
            const wait = () => new Promise(resolve => setTimeout(resolve, 500));
            await wait();
            for (const navigate of [
                () => { location.href = 'empty.html'; stop(); },
                () => { location.href = 'download.zip'; },
            ]) {
                navigate();
                await wait();
                events.length = 0;
                while (!events.includes(3)) {
                    await client.send().catch(() => {});
                    await wait();
                }
            }
            return 'still here';
            """),
            "still here"
        )
        waitForSubscribers(1)
    }
}
