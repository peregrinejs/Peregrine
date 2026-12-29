@testable import Peregrine
import XCTest

private enum CameraError: Error {
    case missing(lens: String)
}

private struct DescribedError: LocalizedError {
    let errorDescription: String?
}

private struct DiskError: CustomNSError {
    let errorUserInfo: [String: Any] = [NSLocalizedDescriptionKey: "Disk full"]
}

final class ErrorMessageTests: XCTestCase {
    func testLocalizedErrorUsesItsDescription() {
        XCTAssertEqual(DescribedError(errorDescription: "No camera").message, "No camera")
    }

    func testLocalizedErrorWithoutDescriptionUsesItsValue() {
        XCTAssertEqual(
            DescribedError(errorDescription: nil).message,
            "DescribedError(errorDescription: nil)"
        )
    }

    func testSwiftErrorUsesItsValue() {
        XCTAssertEqual(CameraError.missing(lens: "wide").message, #"missing(lens: "wide")"#)
    }

    func testNSErrorUsesItsLocalizedDescription() {
        let error = NSError(domain: "a", code: 1, userInfo: [NSLocalizedDescriptionKey: "No disk"])

        XCTAssertEqual(error.message, "No disk")
    }

    func testCustomNSErrorUsesItsLocalizedDescription() {
        XCTAssertEqual(DiskError().message, "Disk full")
    }

    func testSystemErrorUsesItsLocalizedDescription() {
        let error = CocoaError(.fileNoSuchFile)

        XCTAssertEqual(error.message, error.localizedDescription)
    }
}
