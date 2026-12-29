@testable import Peregrine
import WebKit
import XCTest

/// Keeps the system's file picker instead of showing it, since the tests have no app.
private final class PickerViewController: UIViewController {
    private(set) var picker: UIDocumentPickerViewController?

    override func present(
        _ viewController: UIViewController,
        animated _: Bool,
        completion _: (() -> Void)? = nil
    ) {
        picker = viewController as? UIDocumentPickerViewController
    }
}

final class FileInputTests: XCTestCase {
    private var folder: TemporaryFolder! // swiftlint:disable:this implicitly_unwrapped_optional
    private var frame: WebFrame! // swiftlint:disable:this implicitly_unwrapped_optional
    private var window: UIWindow! // swiftlint:disable:this implicitly_unwrapped_optional
    private let viewController = PickerViewController()

    override func setUpWithError() throws {
        try super.setUpWithError()
        folder = try TemporaryFolder()
    }

    override func tearDownWithError() throws {
        window = nil
        frame = nil
        try folder.remove()
        try super.tearDownWithError()
    }

    /// Loads a page with a file input that writes its events to the page's title.
    ///
    /// Without a type to accept, the system first shows a menu that a test cannot use.
    private func load(input attributes: String = "") throws {
        try folder.write(
            """
            <input type="file" accept=".txt" \(attributes)>
            <script>
                const input = document.querySelector('input');
                const events = [];
                for (const name of ['change', 'cancel']) {
                    input.addEventListener(name, async () => {
                        const texts = await Promise.all([...input.files].map(async file =>
                            (file.webkitRelativePath || file.name) + '=' + await file.text()));
                        events.push(name + ':' + texts.sort());
                        document.title = events.join('; ');
                    });
                }
                document.title = 'loaded';
            </script>
            """,
            to: "www/index.html"
        )

        frame = WebFrame(configuration: WebFrame.Configuration(baseURL: folder.served))
        window = UIWindow(frame: CGRect(x: 0, y: 0, width: 320, height: 480))
        window.rootViewController = viewController
        viewController.view.addSubview(frame.webView)
        // WebKit shows no picker from a view controller whose view is not in the window.
        window.isHidden = false
        frame.loadBaseURL()
        waitForTitle("loaded")
    }

    private func write(_ text: String, to path: String) throws -> URL {
        try folder.write(text, to: path)

        return folder.root.appendingPathComponent(path)
    }

    private func waitForTitle(_ title: String) {
        let titled = XCTNSPredicateExpectation(
            predicate: NSPredicate(format: "title == %@", title),
            object: frame.webView
        )
        _ = XCTWaiter.wait(for: [titled], timeout: 120)

        XCTAssertEqual(frame.webView.title, title)
    }

    /// Opens the picker like a tap on the input does.
    private func tapInput() -> UIDocumentPickerViewController {
        let previous = viewController.picker
        frame.webView.evaluateJavaScript("document.querySelector('input').click()")

        let presented = XCTNSPredicateExpectation(
            predicate: NSPredicate { _, _ in self.viewController.picker !== previous },
            object: nil
        )
        wait(for: [presented], timeout: 120)

        return viewController.picker! // swiftlint:disable:this force_unwrapping
    }

    private func pick(_ urls: [URL], in picker: UIDocumentPickerViewController) {
        picker.delegate?.documentPicker?(picker, didPickDocumentsAt: urls)
    }

    func testGivesPickedFileToFileInput() throws {
        let file = try write("first", to: "files/a.txt")
        try load()

        let picker = tapInput()
        XCTAssertFalse(picker.allowsMultipleSelection)
        pick([file], in: picker)
        waitForTitle("change:a.txt=first")

        // The system's picker gives the page a new copy of the file each time.
        pick([try write("first", to: "copies/a.txt")], in: tapInput())
        waitForTitle("change:a.txt=first; change:a.txt=first")
    }

    func testGivesSeveralFilesToFileInputWithMultiple() throws {
        let files = [
            try write("first", to: "files/a.txt"),
            try write("second", to: "files/b.txt")
        ]
        try load(input: "multiple")

        let picker = tapInput()
        XCTAssertTrue(picker.allowsMultipleSelection)
        pick(files, in: picker)

        waitForTitle("change:a.txt=first,b.txt=second")
    }

    func testGivesFilesOfFolderToFileInputWithDirectory() throws {
        try folder.write("first", to: "files/a.txt")
        let nested = try write("second", to: "files/sub/b.txt")
        try load(input: "webkitdirectory")

        pick([nested.deletingLastPathComponent().deletingLastPathComponent()], in: tapInput())

        waitForTitle("change:files/a.txt=first,files/sub/b.txt=second")
    }

    func testTellsFileInputWhenPickerIsCancelled() throws {
        let file = try write("first", to: "files/a.txt")
        try load()

        var picker = tapInput()
        picker.delegate?.documentPickerWasCancelled?(picker)
        waitForTitle("cancel:")

        pick([file], in: tapInput())
        waitForTitle("cancel:; change:a.txt=first")

        picker = tapInput()
        picker.delegate?.documentPickerWasCancelled?(picker)
        waitForTitle("cancel:; change:a.txt=first; cancel:a.txt=first")
    }
}
