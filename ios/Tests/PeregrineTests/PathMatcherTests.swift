@testable import Peregrine
import XCTest

private struct EchoPathHandler: PathHandler {
    func handle(path: String) -> PathHandlerResponse {
        return PathHandlerResponse(statusCode: 200, responseHeaders: [:], data: Data(path.utf8))
    }
}

private struct FixedPathHandler: PathHandler {
    static let headers = ["ETag": "1", "content-length": "10"]
    let statusCode: Int

    func handle(path _: String) -> PathHandlerResponse {
        // A slice, whose indices do not start at 0.
        let data = Data("x0123456789".utf8).dropFirst()

        return PathHandlerResponse(
            statusCode: statusCode,
            responseHeaders: Self.headers,
            data: data
        )
    }
}

final class PathMatcherTests: XCTestCase {
    /// The path given to a handler registered as `name`, or nil if it does not match.
    private func path(
        givenTo name: String,
        for path: String,
        line: UInt = #line
    ) throws -> String? {
        let configuration = RPCServer.Configuration(
            scheme: "peregrine",
            allowedOrigin: "app://",
            functions: nil,
            observables: nil,
            pathHandlers: [name: EchoPathHandler()]
        )
        let matcher = try XCTUnwrap(configuration.pathMatchers?.first, line: line)
        let url = try XCTUnwrap(URL(string: "peregrine:///__user__/\(path)"), line: line)

        guard matcher.matches(url: url) else {
            return nil
        }

        return String(data: matcher.handle(url: url).data, encoding: .utf8)
    }

    func testMatchesWithOrWithoutSlashes() throws {
        for name in ["photos", "/photos", "photos/", "/photos/"] {
            XCTAssertEqual(try path(givenTo: name, for: "photos/a/b.txt"), "a/b.txt", name)
            XCTAssertEqual(try path(givenTo: name, for: "photos/"), "", name)
            XCTAssertEqual(try path(givenTo: name, for: "photos"), "", name)
            XCTAssertNil(try path(givenTo: name, for: "photosextra/a.txt"), name)
            XCTAssertNil(try path(givenTo: name, for: "photosextra"), name)
            XCTAssertNil(try path(givenTo: name, for: "other/photos/a.txt"), name)
        }
    }

    func testMatchesNestedAndEncodedNames() throws {
        XCTAssertEqual(try path(givenTo: "my photos/new", for: "my%20photos/new/a.txt"), "a.txt")
        XCTAssertNil(try path(givenTo: "my photos/new", for: "my%20photos/newer/a.txt"))
        XCTAssertNil(try path(givenTo: "my photos/new", for: "my%20photos"))
    }

    func testMatchesEverythingWithEmptyName() throws {
        XCTAssertEqual(try path(givenTo: "", for: "photos/a.txt"), "photos/a.txt")
        XCTAssertEqual(try path(givenTo: "/", for: "photos/a.txt"), "photos/a.txt")
    }

    private func response(
        from handler: PathHandler,
        range: String,
        path: String = ""
    ) throws -> PathHandlerResponse {
        let baseURL = try XCTUnwrap(URL(string: "peregrine:///__user__/files"))
        let url = baseURL.appendingPathComponent(path)

        return PathMatcher(baseURL: baseURL, handler: handler).handle(url: url, range: range)
    }

    func testServesRequestedPartFromInternalStorage() throws {
        let folder = try TemporaryFolder()
        defer { try? folder.remove() }
        let handler = InternalStoragePathHandler(directory: folder.served)

        let part = try response(from: handler, range: "bytes=1-2", path: "index.html")
        XCTAssertEqual(part.statusCode, 206)
        XCTAssertEqual(part.data, Data("nd".utf8))
        XCTAssertEqual(
            part.responseHeaders,
            [
                "Content-Type": "text/html; charset=utf-8",
                "Content-Length": "2",
                "Content-Range": "bytes 1-2/5"
            ]
        )

        let missing = try response(from: handler, range: "bytes=1-2", path: "missing.html")
        XCTAssertEqual(missing.statusCode, 404)
    }

    func testServesRequestedPartFromCustomHandler() throws {
        let handler = FixedPathHandler(statusCode: 200)

        let part = try response(from: handler, range: "bytes=4-6")
        XCTAssertEqual(part.statusCode, 206)
        XCTAssertEqual(part.data, Data("456".utf8))
        XCTAssertEqual(
            part.responseHeaders,
            ["ETag": "1", "Content-Length": "3", "Content-Range": "bytes 4-6/10"]
        )

        let outside = try response(from: handler, range: "bytes=10-")
        XCTAssertEqual(outside.statusCode, 416)
        XCTAssertEqual(outside.data, Data())
    }

    func testKeepsOtherResponsesFromCustomHandler() throws {
        for (statusCode, range) in [(206, "bytes=4-6"), (404, "bytes=4-6"), (200, "bytes=x")] {
            let response = try response(
                from: FixedPathHandler(statusCode: statusCode),
                range: range
            )

            XCTAssertEqual(response.statusCode, statusCode)
            XCTAssertEqual(response.data, Data("0123456789".utf8))
            XCTAssertEqual(response.responseHeaders, FixedPathHandler.headers)
        }
    }
}
