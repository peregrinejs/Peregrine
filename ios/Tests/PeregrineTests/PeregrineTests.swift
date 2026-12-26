@testable import Peregrine
import XCTest

final class PeregrineTests: XCTestCase {
    func testTextDecodesUTF8() {
        XCTAssertEqual(Request(data: Data("héllo 🤌".utf8)).text, "héllo 🤌")
        XCTAssertEqual(Request(data: Data()).text, "")
    }

    func testTextReplacesInvalidUTF8() {
        let data = Data([0x61, 0xFF, 0x62])

        XCTAssertEqual(Request(data: data).text, "a\u{FFFD}b")
    }

    func testMimeTypeForTextExtension() {
        let mimeType = MimeType(forExtension: "html")

        XCTAssertEqual(mimeType.contentType, "text/html; charset=utf-8")
    }

    func testMimeTypeForBinaryExtension() {
        XCTAssertEqual(MimeType(forExtension: "png").contentType, "image/png")
    }

    func testMimeTypeForUnknownExtension() {
        let mimeType = MimeType(forExtension: "peregrine-unknown")

        XCTAssertEqual(mimeType.contentType, "application/octet-stream")
    }
}
