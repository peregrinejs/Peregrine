@testable import Peregrine
import XCTest

private struct EchoPathHandler: PathHandler {
    func handle(path: String) -> PathHandlerResponse {
        return PathHandlerResponse(statusCode: 200, responseHeaders: [:], data: Data(path.utf8))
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

    func testMatchesNamesWithAnyCharacters() throws {
        let names = [
            "a+b", "a b", "100%", "a%20b", "ünï", "a.b", "a$b", "(a)", "[a]", "{1}", "a*", "a?", "a|b",
            "^a", "a\\b"
        ]

        for name in names {
            let encoded = try XCTUnwrap(
                name.addingPercentEncoding(withAllowedCharacters: .alphanumerics)
            )

            XCTAssertEqual(try path(givenTo: name, for: "\(encoded)/x.txt"), "x.txt", name)
            XCTAssertEqual(try path(givenTo: name, for: encoded), "", name)
        }
        XCTAssertNil(try path(givenTo: "a.b", for: "axb/x.txt"))
        XCTAssertNil(try path(givenTo: "a b", for: "a%20b%20/x.txt"))
    }

    func testMatchesEverythingWithEmptyName() throws {
        XCTAssertEqual(try path(givenTo: "", for: "photos/a.txt"), "photos/a.txt")
        XCTAssertEqual(try path(givenTo: "/", for: "photos/a.txt"), "photos/a.txt")
    }
}
