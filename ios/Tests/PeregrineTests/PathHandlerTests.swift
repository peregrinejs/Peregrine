import Foundation
// Not `@testable`, so that this only compiles if apps can do the same.
import Peregrine
import XCTest

private struct GreetingPathHandler: PathHandler {
    func handle(path: String) -> PathHandlerResponse {
        let data = Data("Hello, \(path)!".utf8)

        return PathHandlerResponse(
            statusCode: 200,
            responseHeaders: [
                "Content-Type": "text/plain; charset=utf-8",
                "Content-Length": "\(data.count)"
            ],
            data: data
        )
    }
}

final class PathHandlerTests: XCTestCase {
    func testCustomPathHandler() {
        let configuration = WebFrame.Configuration(
            baseURL: URL(fileURLWithPath: "/www"),
            pathHandlers: ["greetings": GreetingPathHandler()]
        )
        let response = configuration.pathHandlers?["greetings"]?.handle(path: "wörld")

        XCTAssertEqual(response?.statusCode, 200)
        XCTAssertEqual(
            response?.responseHeaders.fields,
            ["Content-Type": "text/plain; charset=utf-8", "Content-Length": "14"]
        )
        XCTAssertEqual(response?.data, Data("Hello, wörld!".utf8))
    }
}
