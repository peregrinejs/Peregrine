import Combine
@testable import Peregrine
import WebKit
import XCTest

private let page = #"""
<script>
    const call = (path, options) => fetch(`peregrine:///__rpc__/${path}`, options);
    const runIframe = (script, attributes) => new Promise((resolve) => {
        const iframe = Object.assign(document.createElement('iframe'), attributes);
        onmessage = resolve;
        iframe.srcdoc = `<script>
            const call = ${call};
            Promise.allSettled([${script}]).then(() => parent.postMessage('done', '*'));
        <\/script>`;
        document.body.append(iframe);
    });
    onload = async () => {
        await call('subscribe/count$/1');
        await runIframe(`...['cors', 'no-cors'].flatMap((mode) => [
            call('invoke/sandboxed', { method: 'POST', mode }),
            call('invoke/sandboxed', { mode }),
            call('subscribe/count$/' + mode, { mode }),
            call('unsubscribe/1', { mode })
        ])`, { sandbox: 'allow-scripts' });
        await runIframe(`call('invoke/ownOrigin', { method: 'POST' })`);
        await call('invoke/page', { method: 'POST' });
    };
</script>
"""#

final class IframeTests: XCTestCase {
    func testOnlyIframeOfOwnOriginCanUseNativeCode() throws {
        let folder = try TemporaryFolder()
        try folder.write(page, to: "www/index.html")
        let finished = expectation(description: "Page finished")
        var calls: [String] = []
        var subscribers = 0
        let functions = ["sandboxed", "ownOrigin", "page"].map { name -> (String, RemoteFunction) in
            (name, { call in
                call.respond()
                DispatchQueue.main.async {
                    calls.append(name)
                    if name == "page" { finished.fulfill() }
                }
            })
        }
        let count = CurrentValueSubject<Event?, Never>(Event(0)).handleEvents(
            receiveSubscription: { _ in subscribers += 1 },
            receiveCancel: { subscribers -= 1 }
        )
        let frame = WebFrame(
            configuration: WebFrame.Configuration(
                baseURL: folder.served,
                functions: Dictionary(uniqueKeysWithValues: functions),
                observables: ["count$": count.eraseToAnyPublisher()]
            )
        )
        // Outside a window, the first page can stop loading on a new simulator.
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 320, height: 480))
        window.addSubview(frame.webView)
        frame.loadBaseURL()
        // The first page in a new simulator can take over two minutes on a CI runner.
        wait(for: [finished], timeout: 300)

        XCTAssertEqual(calls, ["ownOrigin", "page"])
        XCTAssertEqual(subscribers, 1)
        frame.webView.removeFromSuperview()
        try folder.remove()
    }
}
