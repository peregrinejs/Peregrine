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

    private func date(fromJSON json: String) throws -> Date {
        try Request(data: Data(json.utf8)).json([Date].self)[0]
    }

    func testJSONReadsJavaScriptDate() throws {
        XCTAssertEqual(
            try date(fromJSON: #"["2026-12-28T10:20:30.123Z"]"#).timeIntervalSince1970,
            1_798_453_230.123,
            accuracy: 0.0001
        )
    }

    func testJSONReadsDateThatPeregrineWrote() throws {
        let date = Date(timeIntervalSince1970: 1_798_453_230)

        XCTAssertEqual(try Response([date], status: .success).json([Date].self), [date])
        XCTAssertEqual(try XCTUnwrap(Event([date])).json([Date].self), [date])
    }

    func testJavaScriptDateComesBackUnchanged() throws {
        let json = #"["2026-12-28T10:20:30.001Z","2026-12-28T10:20:30.000Z"]"#
        let dates = try Request(data: Data(json.utf8)).json([Date].self)
        var response: Response?

        try Call(request: Request(data: nil)) { response = $0 }.respond(with: dates)

        XCTAssertEqual(response?.text, json)
        XCTAssertEqual(Event(dates)?.text, json)
    }

    func testJSONReadsDateWithOffset() throws {
        let expected = Date(timeIntervalSince1970: 1_798_453_230)

        XCTAssertEqual(try date(fromJSON: #"["2026-12-28T12:20:30+02:00"]"#), expected)
        XCTAssertEqual(try date(fromJSON: #"["2026-12-28T05:20:30.000-05:00"]"#), expected)
    }

    func testJSONDoesNotReadDateFromNumber() {
        XCTAssertThrowsError(try date(fromJSON: "[1234.5]")) { error in
            guard case DecodingError.typeMismatch = error else {
                return XCTFail("Unexpected error: \(error)")
            }
        }
    }

    func testJSONNamesTextThatIsNotDate() {
        for text in ["tomorrow", "", "2026-12-28"] {
            XCTAssertThrowsError(try date(fromJSON: "[\"\(text)\"]"), text) { error in
                guard case let DecodingError.dataCorrupted(context) = error else {
                    return XCTFail("Unexpected error: \(error)")
                }

                XCTAssertEqual(context.debugDescription, "Expected an ISO 8601 date: '\(text)'")
            }
        }
    }

    func testMimeTypeForTextExtension() {
        let mimeType = MimeType(forExtension: "html")

        XCTAssertEqual(mimeType.contentType, "text/html; charset=utf-8")
    }

    func testMimeTypeForBinaryExtension() {
        XCTAssertEqual(MimeType(forExtension: "png").contentType, "image/png")
    }

    func testMimeTypeForWebFiles() {
        for (ext, type) in [
            "html": "text/html; charset=utf-8",
            "htm": "text/html; charset=utf-8",
            "css": "text/css; charset=utf-8",
            "js": "text/javascript; charset=utf-8",
            "mjs": "text/javascript; charset=utf-8",
            "json": "application/json; charset=utf-8",
            "map": "application/json; charset=utf-8",
            "webmanifest": "application/manifest+json; charset=utf-8",
            "svg": "image/svg+xml; charset=utf-8",
            "txt": "text/plain; charset=utf-8",
            "xml": "application/xml; charset=utf-8",
            "vtt": "text/vtt; charset=utf-8",
            "wasm": "application/wasm",
            "woff": "font/woff",
            "woff2": "font/woff2",
            "ttf": "font/ttf",
            "otf": "font/otf",
            "png": "image/png",
            "jpg": "image/jpeg",
            "jpeg": "image/jpeg",
            "gif": "image/gif",
            "webp": "image/webp",
            "avif": "image/avif",
            "ico": "image/x-icon",
            "mp4": "video/mp4",
            "webm": "video/webm",
            "mp3": "audio/mpeg",
            "m4a": "audio/mp4",
            "wav": "audio/wav",
            "ogg": "audio/ogg",
            "pdf": "application/pdf",
            "HTML": "text/html; charset=utf-8"
        ] {
            XCTAssertEqual(MimeType(forExtension: ext).contentType, type, ext)
        }
    }

    func testMimeTypeForUnknownExtension() {
        let mimeType = MimeType(forExtension: "peregrine-unknown")

        XCTAssertEqual(mimeType.contentType, "application/octet-stream")
        XCTAssertEqual(MimeType(forExtension: "").contentType, "application/octet-stream")
    }
}
