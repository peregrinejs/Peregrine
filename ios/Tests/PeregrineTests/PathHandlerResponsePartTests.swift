@testable import Peregrine
import XCTest

final class PathHandlerResponsePartTests: XCTestCase {
    private let headers: Headers = ["ETag": "1", "content-length": "10"]

    private func response(statusCode: Int) -> PathHandlerResponse {
        // A slice, whose indices do not start at 0.
        let data = Data("x0123456789".utf8).dropFirst()

        return PathHandlerResponse(statusCode: statusCode, responseHeaders: headers, data: data)
    }

    func testReturnsRequestedPart() {
        let part = response(statusCode: 200).part("bytes=4-6")

        XCTAssertEqual(part.statusCode, 206)
        XCTAssertEqual(part.data, Data("456".utf8))
        XCTAssertEqual(
            part.responseHeaders.fields,
            ["ETag": "1", "Content-Length": "3", "Content-Range": "bytes 4-6/10"]
        )
    }

    func testKeepsOtherResponses() {
        for (statusCode, range) in [(206, "bytes=4-6"), (404, "bytes=4-6"), (200, nil)] {
            let part = response(statusCode: statusCode).part(range)

            XCTAssertEqual(part.statusCode, statusCode)
            XCTAssertEqual(part.data, Data("0123456789".utf8))
            XCTAssertEqual(part.responseHeaders.fields, headers.fields)
        }
    }
}
