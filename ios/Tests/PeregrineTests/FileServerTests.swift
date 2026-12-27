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
        line: UInt = #line
    ) throws {
        let server = FileServer(
            configuration: FileServer.Configuration(scheme: "app", baseURL: folder.served)
        )
        let recorder = ResponseRecorder()

        server.respond(
            to: URLRequest(url: try XCTUnwrap(URL(string: url), line: line)),
            usingHandler: recorder
        )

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

    func testDoesNotServeMissingFiles() throws {
        try assertResponse(to: "app:///missing.txt", is: 404, "Not Found")
    }

    func testDoesNotServeFilesOutsideFolder() throws {
        try folder.link("www/link.txt", to: "secret.txt")

        try assertResponse(to: "app:///..%2Fsecret.txt", is: 404, "Not Found")
        try assertResponse(to: "app:///..%2Fwww-private%2Fsecret.txt", is: 404, "Not Found")
        try assertResponse(to: "app:///link.txt", is: 404, "Not Found")
    }
}
