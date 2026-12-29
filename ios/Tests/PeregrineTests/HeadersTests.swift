@testable import Peregrine
import XCTest

final class HeadersTests: XCTestCase {
    func testFindsNameInAnyCase() {
        let headers: Headers = ["ETag": "1"]

        XCTAssertEqual(headers["etag"], "1")
        XCTAssertNil(headers["Cache-Control"])
    }

    func testReplacesSameNameInAnyCase() {
        let headers: Headers = [
            "ETag": "1", "Cache-Control": "no-cache", "cache-control": "no-store"
        ]

        XCTAssertEqual(
            headers.merging(["CACHE-CONTROL": "max-age=60"]).fields,
            ["ETag": "1", "CACHE-CONTROL": "max-age=60"]
        )
    }

    func testAcceptsSameNameTwice() {
        let headers = Headers(["Etag": "3"]).merging(["ETag": "1", "etag": "2"])

        XCTAssertEqual(headers.fields, ["ETag": "1", "etag": "2"])
    }
}
