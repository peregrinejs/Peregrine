@testable import Peregrine
import WebKit
import XCTest

final class WebFrameScriptMessageHandlerTests: XCTestCase {
    private var folder: TemporaryFolder! // swiftlint:disable:this implicitly_unwrapped_optional

    override func setUpWithError() throws {
        try super.setUpWithError()
        folder = try TemporaryFolder()
    }

    override func tearDownWithError() throws {
        try folder.remove()
        try super.tearDownWithError()
    }

    /// Loads a page and waits until it sets its title.
    private func title(ofPage html: String) throws -> String? {
        try folder.write(html, to: "www/index.html")

        let frame = WebFrame(configuration: WebFrame.Configuration(baseURL: folder.served))
        // Outside a window, the first page can stop loading on a new simulator.
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 320, height: 480))
        window.addSubview(frame.webView)
        frame.loadBaseURL()

        let titled = XCTNSPredicateExpectation(
            predicate: NSPredicate(format: "title != ''"),
            object: frame.webView
        )
        // WebKit can take a long time to start on a CI runner.
        wait(for: [titled], timeout: 120)

        return withExtendedLifetime(window) { frame.webView.title }
    }

    func testRejectsMessageFromMainPage() throws {
        let title = try title(ofPage: """
        <script>
            webkit.messageHandlers.peregrine.postMessage('Hi').then(
                () => { document.title = 'resolved' },
                () => { document.title = 'rejected' }
            )
        </script>
        """)

        XCTAssertEqual(title, "rejected")
    }

    func testRejectsMessageFromIframe() throws {
        let title = try title(ofPage: """
        <script>onmessage = (event) => { document.title = event.data }</script>
        <iframe srcdoc="<script>
            webkit.messageHandlers.peregrine.postMessage('Hi').then(
                () => parent.postMessage('resolved', '*'),
                () => parent.postMessage('rejected', '*')
            )
        </script>"></iframe>
        """)

        XCTAssertEqual(title, "rejected")
    }
}
