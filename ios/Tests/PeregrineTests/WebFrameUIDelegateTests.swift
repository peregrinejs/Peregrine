@testable import Peregrine
import WebKit
import XCTest

/// Answers dialogs instead of showing them, since the tests have no app.
private final class DialogViewController: UIViewController {
    struct Dialog: Equatable {
        var title: String?
        var message: String?
        var text: String?
        var buttons: [String?]
    }

    private(set) var dialogs: [Dialog] = []
    /// The button to press. If there is none, the dialog goes away unanswered.
    var button: String?
    var typedText: String?

    override func present(
        _ viewController: UIViewController,
        animated _: Bool,
        completion _: (() -> Void)? = nil
    ) {
        guard let alert = viewController as? UIAlertController else {
            return XCTFail("Not a dialog: \(viewController)")
        }

        dialogs.append(
            Dialog(
                title: alert.title,
                message: alert.message,
                text: alert.textFields?.first?.text,
                buttons: alert.actions.map(\.title)
            )
        )

        if let typedText = typedText {
            alert.textFields?.first?.text = typedText
        }

        guard let action = alert.actions.first(where: { $0.title == button }) else { return }

        // UIKit has no public way to press a button.
        typealias Handler = @convention(block) (UIAlertAction) -> Void
        let handler = action.value(forKey: "handler") as AnyObject
        unsafeBitCast(handler, to: Handler.self)(action)
    }
}

final class WebFrameUIDelegateTests: XCTestCase {
    private var folder: TemporaryFolder! // swiftlint:disable:this implicitly_unwrapped_optional

    override func setUpWithError() throws {
        try super.setUpWithError()
        folder = try TemporaryFolder()
    }

    override func tearDownWithError() throws {
        try folder.remove()
        try super.tearDownWithError()
    }

    /// Runs a script in a page and waits until it sets the page's title.
    private func title(
        settingWith script: String,
        body: String = "",
        in viewController: UIViewController? = nil
    ) throws -> String? {
        try folder.write("\(body)<script>\(script)</script>", to: "www/index.html")

        let frame = WebFrame(configuration: WebFrame.Configuration(baseURL: folder.served))
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 320, height: 480))
        window.rootViewController = viewController
        window.addSubview(frame.webView)
        frame.loadBaseURL()

        let titled = XCTNSPredicateExpectation(
            predicate: NSPredicate(format: "title != ''"),
            object: frame.webView
        )
        wait(for: [titled], timeout: 120)

        return withExtendedLifetime(window) { frame.webView.title }
    }

    private let callAll = "document.title = JSON.stringify("
        + "[String(alert('Hi')), confirm('Sure?'), prompt('Name?', 'Ann')])"

    func testShowsDialogsAndReturnsAnswers() throws {
        let viewController = DialogViewController()
        viewController.button = "OK"
        viewController.typedText = "Bob"

        let title = try title(settingWith: callAll, in: viewController)

        XCTAssertEqual(title, #"["undefined",true,"Bob"]"#)
        XCTAssertEqual(viewController.dialogs, [
            .init(message: "Hi", buttons: ["OK"]),
            .init(message: "Sure?", buttons: ["Cancel", "OK"]),
            .init(message: "Name?", text: "Ann", buttons: ["Cancel", "OK"])
        ])
    }

    func testReturnsCancelledAnswersWhenUserCancels() throws {
        let viewController = DialogViewController()
        viewController.button = "Cancel"

        let title = try title(settingWith: callAll, in: viewController)

        XCTAssertEqual(title, #"["undefined",false,null]"#)
        XCTAssertEqual(viewController.dialogs.count, 3)
    }

    func testCancelsDialogsThatGoAwayUnanswered() throws {
        let viewController = DialogViewController()

        let title = try title(settingWith: callAll, in: viewController)

        XCTAssertEqual(title, #"["undefined",false,null]"#)
        XCTAssertEqual(viewController.dialogs.count, 3)
    }

    func testCancelsDialogsWithoutViewController() throws {
        XCTAssertEqual(try title(settingWith: callAll), #"["undefined",false,null]"#)
    }

    func testSaysWhenDialogIsFromAnotherOrigin() throws {
        let viewController = DialogViewController()
        let script = "<script>alert('Hi'); parent.postMessage('', '*')</script>"

        _ = try title(
            settingWith: "",
            body: """
            <script>
                let count = 0;
                onmessage = () => { if (++count === 2) document.title = 'done' };
            </script>
            <iframe srcdoc="\(script)"></iframe>
            <iframe sandbox="allow-scripts allow-modals" srcdoc="\(script)"></iframe>
            """,
            in: viewController
        )

        XCTAssertEqual(
            Set(viewController.dialogs.map(\.title)),
            [nil, "Embedded page says"]
        )
    }

    func testOpensNewWindowsOfAppInSameWebView() throws {
        try folder.write(
            """
            <a href="/last.html" target="_blank"></a>
            <script>document.querySelector('a').click()</script>
            """,
            to: "www/link.html"
        )
        try folder.write(
            """
            <script>
                window.open();
                window.open('https://example.com/');
                setTimeout(() => { document.title = location.pathname }, 500);
            </script>
            """,
            to: "www/last.html"
        )

        XCTAssertEqual(
            try title(settingWith: "setTimeout(() => window.open('/link.html'))"),
            "/last.html"
        )
    }
}
