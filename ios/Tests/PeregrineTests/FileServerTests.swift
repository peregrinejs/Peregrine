@testable import Peregrine
import XCTest

private final class ResponseRecorder: ServerResponseHandler {
    var id: ObjectIdentifier { ObjectIdentifier(self) }
    let isActive = true
    var response: HTTPURLResponse?
    var body = Data()

    func didReceive(response: URLResponse) {
        self.response = response as? HTTPURLResponse
    }

    func didReceive(bytes: Data) {
        body += bytes
    }

    func didFinish() {}
}

final class FileServerTests: XCTestCase {
    private var folder: TemporaryFolder! // swiftlint:disable:this implicitly_unwrapped_optional

    override func setUpWithError() throws {
        try super.setUpWithError()
        folder = try TemporaryFolder()
    }

    override func tearDownWithError() throws {
        try folder.remove()
        try super.tearDownWithError()
    }

    private func assertResponse(
        to url: String,
        is statusCode: Int,
        _ text: String,
        headers: [String: String] = [:],
        line: UInt = #line
    ) throws {
        let server = FileServer(
            configuration: FileServer.Configuration(scheme: "app", baseURL: folder.served)
        )
        let recorder = ResponseRecorder()

        var request = URLRequest(url: try XCTUnwrap(URL(string: url), line: line))
        request.allHTTPHeaderFields = headers
        server.respond(to: request, usingHandler: recorder)

        XCTAssertEqual(recorder.response?.statusCode, statusCode, url, line: line)
        XCTAssertEqual(recorder.body, Data(text.utf8), url, line: line)
    }

    func testServesFilesInsideFolder() throws {
        try folder.write("nested", to: "www/nested/a..b.txt")
        try folder.write("space", to: "www/with space.txt")
        try folder.write("percent", to: "www/100%.txt")
        try folder.write("unicode", to: "www/wörld.txt")

        try assertResponse(to: "app:///", is: 200, "index")
        try assertResponse(to: "app:///index.html?query#hash", is: 200, "index")
        try assertResponse(to: "app:///nested/a..b.txt", is: 200, "nested")
        try assertResponse(to: "app:///with%20space.txt", is: 200, "space")
        try assertResponse(to: "app:///100%25.txt", is: 200, "percent")
        try assertResponse(to: "app:///w%C3%B6rld.txt", is: 200, "unicode")
        try assertResponse(to: "app:///nested/..%2Findex.html", is: 200, "index")
    }

    func testServesIndexFileOfFolder() throws {
        try folder.write("nested index", to: "www/nested/index.html")
        try folder.write("new index", to: "www/100% new/index.html")

        try assertResponse(to: "app:///", is: 200, "index")
        try assertResponse(to: "app:///?query#hash", is: 200, "index")
        try assertResponse(to: "app:///nested/", is: 200, "nested index")
        try assertResponse(to: "app:///nested/?query#hash", is: 200, "nested index")
        try assertResponse(to: "app:///nested%2F", is: 200, "nested index")
        try assertResponse(to: "app:///100%25%20new/", is: 200, "new index")
    }

    func testDoesNotServeMissingFilesOrFolders() throws {
        try folder.write("text", to: "www/no-index/a.txt")

        for path in ["missing.txt", "missing/", "no-index/", "no-index", "index.html/"] {
            try assertResponse(to: "app:///\(path)", is: 404, "Not Found")
        }
    }

    func testServesAppForPagesWithoutFile() throws {
        let headers = ["Upgrade-Insecure-Requests": "1"]
        try folder.write("nested index", to: "www/nested/index.html")
        try folder.write("text", to: "www/no-index/a.txt")

        for path in [
            "settings", "settings/", "users/jane.doe?query#hash", "no-index/", "..%2Fsecret.txt"
        ] {
            try assertResponse(to: "app:///\(path)", is: 200, "index", headers: headers)
        }
        try assertResponse(to: "app:///no-index/a.txt", is: 200, "text", headers: headers)
        try assertResponse(to: "app:///nested/", is: 200, "nested index", headers: headers)

        try folder.remove("www/index.html")

        for path in ["", "index.html", "settings"] {
            try assertResponse(to: "app:///\(path)", is: 404, "Not Found", headers: headers)
        }
    }

    func testSendsHeaders() throws {
        try folder.write("text", to: "www/a.txt")
        let server = FileServer(
            configuration: FileServer.Configuration(scheme: "app", baseURL: folder.served)
        )
        let page = ["Upgrade-Insecure-Requests": "1"]

        for (path, headers, type, length) in [
            ("a.txt", [:], "text/plain; charset=utf-8", "4"),
            ("missing.png", [:], "text/plain; charset=utf-8", "9"),
            ("song.mp3", page, "text/html; charset=utf-8", "5")
        ] {
            var request = URLRequest(url: try XCTUnwrap(URL(string: "app:///\(path)")))
            request.allHTTPHeaderFields = headers
            let recorder = ResponseRecorder()
            server.respond(to: request, usingHandler: recorder)

            XCTAssertEqual(
                recorder.response?.allHeaderFields as? [String: String],
                [
                    "Cache-Control": "no-cache",
                    "Content-Length": length,
                    "Content-Type": type,
                    "Server": "Peregrine"
                ],
                path
            )
        }
    }

    func testDoesNotServeFilesOutsideFolder() throws {
        try folder.link("www/link.txt", to: "secret.txt")

        try assertResponse(to: "app:///..%2Fsecret.txt", is: 404, "Not Found")
        try assertResponse(to: "app:///..%2Fwww-private%2Fsecret.txt", is: 404, "Not Found")
        try assertResponse(to: "app:///link.txt", is: 404, "Not Found")
    }

    private func assertRange(
        _ range: String,
        is statusCode: Int,
        _ text: String,
        _ contentRange: String?,
        line: UInt = #line
    ) throws {
        let url = try XCTUnwrap(URL(string: "app:///index.html"), line: line)
        var request = URLRequest(url: url)
        request.setValue(range, forHTTPHeaderField: "Range")

        let recorder = ResponseRecorder()
        FileServer(configuration: FileServer.Configuration(scheme: "app", baseURL: folder.served))
            .respond(to: request, usingHandler: recorder)

        let response = try XCTUnwrap(recorder.response, line: line)
        let header = { response.value(forHTTPHeaderField: $0) }
        XCTAssertEqual(response.statusCode, statusCode, range, line: line)
        XCTAssertEqual(recorder.body, Data(text.utf8), range, line: line)
        XCTAssertEqual(header("Content-Range"), contentRange, range, line: line)
        XCTAssertEqual(header("Content-Length"), "\(text.utf8.count)", range, line: line)
        XCTAssertEqual(header("Content-Type"), "text/html; charset=utf-8", range, line: line)
    }

    func testServesRequestedPart() throws {
        try folder.write("0123456789", to: "www/index.html")

        try assertRange("bytes=0-1", is: 206, "01", "bytes 0-1/10")
        try assertRange("bytes=9-9", is: 206, "9", "bytes 9-9/10")
        try assertRange("bytes=4-99", is: 206, "456789", "bytes 4-9/10")
        try assertRange("bytes=4-\(Int.max)", is: 206, "456789", "bytes 4-9/10")
        try assertRange("bytes=0-", is: 206, "0123456789", "bytes 0-9/10")
        try assertRange("bytes=4-", is: 206, "456789", "bytes 4-9/10")
        try assertRange("bytes=-3", is: 206, "789", "bytes 7-9/10")
        try assertRange("bytes=-99", is: 206, "0123456789", "bytes 0-9/10")
    }

    func testRejectsPartOutsideFile() throws {
        try folder.write("0123456789", to: "www/index.html")

        for range in ["bytes=10-", "bytes=10-20", "bytes=\(Int.max)-", "bytes=-0"] {
            try assertRange(range, is: 416, "", "bytes */10")
        }

        try folder.write("", to: "www/index.html")
        try assertRange("bytes=0-1", is: 416, "", "bytes */0")
    }

    func testServesWholeFileForOtherRanges() throws {
        for range in ["", "bytes", "bytes=", "bytes=-", "bytes=x-", "bytes=1-x", "bytes=x-1",
                      "bytes=3-2", "bytes=1--2", "bytes=0-1,3-4", "items=0-1"] {
            try assertRange(range, is: 200, "index", nil)
        }
    }
}
