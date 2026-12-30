@testable import Peregrine
import XCTest

final class InternalStoragePathHandlerTests: XCTestCase {
    private var folder: TemporaryFolder! // swiftlint:disable:this implicitly_unwrapped_optional

    override func setUpWithError() throws {
        try super.setUpWithError()
        folder = try TemporaryFolder()
    }

    override func tearDownWithError() throws {
        try folder.remove()
        try super.tearDownWithError()
    }

    private func assertServes(
        _ text: String,
        at path: String,
        from directory: URL? = nil,
        line: UInt = #line
    ) {
        let handler = InternalStoragePathHandler(directory: directory ?? folder.served)
        let response = handler.handle(path: path)

        XCTAssertEqual(response.statusCode, 200, path, line: line)
        XCTAssertEqual(response.data, Data(text.utf8), path, line: line)
    }

    private func assertNotFound(_ path: String, line: UInt = #line) {
        let response = InternalStoragePathHandler(directory: folder.served).handle(path: path)

        XCTAssertEqual(response.statusCode, 404, path, line: line)
        XCTAssertEqual(response.data, Data("Not Found".utf8), path, line: line)
    }

    func testServesFilesInsideFolder() throws {
        let paths = [
            "photo.txt",
            "nested/deeply/photo.txt",
            "with space.txt",
            "100%.txt",
            "a%2Fb.txt",
            "wörld 🤌.txt",
            "a..b.txt",
            "..hidden",
            ".../photo.txt"
        ]

        for path in paths {
            try folder.write(path, to: "www/\(path)")
            assertServes(path, at: path)
        }
    }

    func testServesParentPathThatStaysInsideFolder() throws {
        try folder.write("photo", to: "www/nested/photo.txt")

        assertServes("index", at: "nested/../index.html")
        assertServes("index", at: "../www/index.html")
    }

    func testDoesNotServeMissingFilesOrFolders() throws {
        try folder.write("photo", to: "www/nested/photo.txt")

        assertNotFound("missing.txt")
        assertNotFound("nested")
        assertNotFound("")
    }

    func testDoesNotServeFilesOutsideFolder() throws {
        try folder.write("photo", to: "www/nested/photo.txt")

        assertNotFound("../secret.txt")
        assertNotFound("nested/../../secret.txt")
        assertNotFound("/../secret.txt")
    }

    func testDoesNotServeFolderWithSamePrefix() {
        assertNotFound("../www-private/secret.txt")
    }

    func testSendsTypeAndLength() throws {
        try folder.link("www/link.css", to: "www/index.html")
        let handler = InternalStoragePathHandler(directory: folder.served)

        for (path, type, length) in [
            ("index.html", "text/html; charset=utf-8", "5"),
            ("link.css", "text/css; charset=utf-8", "5"),
            ("missing.png", "text/plain; charset=utf-8", "9")
        ] {
            XCTAssertEqual(
                handler.handle(path: path).responseHeaders.fields,
                ["Content-Type": type, "Content-Length": length],
                path
            )
        }
    }

    func testSymlinks() throws {
        try folder.link("www/inside.txt", to: "www/index.html")
        try folder.link("www/outside.txt", to: "secret.txt")
        try folder.link("www/outside", to: "www-private")

        assertServes("index", at: "inside.txt")
        assertNotFound("outside.txt")
        assertNotFound("outside/secret.txt")
        // The parent of the link's destination, not of the link.
        assertNotFound("outside/../secret.txt")
    }

    func testServesFolderThatIsSymlink() throws {
        try folder.link("link", to: "www")

        assertServes("index", at: "index.html", from: folder.root.appendingPathComponent("link"))
    }

    func testServesFolderWithEitherSpellingOfVar() throws {
        // The simulator's temporary folder is not in /var, but a device's is.
        let name = "peregrine-\(UUID().uuidString)"
        let folder = URL(fileURLWithPath: "/private/var/tmp/\(name)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        try Data("var".utf8).write(to: folder.appendingPathComponent("a.txt"))

        assertServes("var", at: "a.txt", from: folder)
        assertServes("var", at: "a.txt", from: URL(fileURLWithPath: "/var/tmp/\(name)"))
    }
}
