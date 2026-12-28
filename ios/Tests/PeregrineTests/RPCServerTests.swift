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

private struct NamedPathHandler: PathHandler {
    let name: String

    func handle(path: String) -> PathHandlerResponse {
        PathHandlerResponse(
            statusCode: 200,
            responseHeaders: ["Content-Type": "text/plain; charset=utf-8"],
            data: Data("\(name): \(path)".utf8)
        )
    }
}

final class RPCServerTests: XCTestCase {
    private let folders = ["a", "a/b", "a/b/c", "a/b/c/d", "a/b/c/d/e", "a/b/c/d/e/f"]

    private func response(to url: String, line: UInt = #line) throws -> ResponseRecorder {
        let server = RPCServer(
            configuration: RPCServer.Configuration(
                scheme: "peregrine",
                allowedOrigin: "app://",
                functions: [
                    "greet": { $0.respond(with: "Hello!") },
                    "a": { $0.respond(with: "Wrong function") },
                    "a?b#c%2F é😀": { $0.respond(with: "Special!") }
                ],
                observables: nil,
                pathHandlers: Dictionary(
                    uniqueKeysWithValues: folders.map { ($0, NamedPathHandler(name: $0)) }
                )
            )
        )
        let recorder = ResponseRecorder()

        server.respond(
            to: URLRequest(url: try XCTUnwrap(URL(string: url), line: line)),
            usingHandler: recorder
        )

        return recorder
    }

    private func assertResponse(
        to url: String,
        is statusCode: Int,
        _ text: String,
        line: UInt = #line
    ) throws {
        let recorder = try response(to: url, line: line)

        XCTAssertEqual(recorder.response?.statusCode, statusCode, url, line: line)
        XCTAssertEqual(
            recorder.response?.value(forHTTPHeaderField: "Content-Type"),
            "text/plain; charset=utf-8",
            url,
            line: line
        )
        XCTAssertEqual(String(data: recorder.body, encoding: .utf8), text, url, line: line)
    }

    func testInvokesFunction() throws {
        try assertResponse(to: "peregrine:///__rpc__/invoke/greet", is: 200, "Hello!")
    }

    func testTextIsNilOnlyWithoutData() throws {
        // The web client sends no body when a function is called without data.
        let bodies: [(Data?, String?)] = [
            (nil, nil),
            (Data(), ""),
            (Data("null".utf8), "null"),
            (Data("hi".utf8), "hi")
        ]

        for (body, expected) in bodies {
            var received: Request?
            let server = RPCServer(
                configuration: RPCServer.Configuration(
                    scheme: "peregrine",
                    allowedOrigin: "app://",
                    functions: ["save": { received = $0.request }],
                    observables: nil,
                    pathHandlers: nil
                )
            )
            let url = try XCTUnwrap(URL(string: "peregrine:///__rpc__/invoke/save"))
            var request = URLRequest(url: url)
            request.httpMethod = "POST"
            request.httpBody = body

            server.respond(to: request, usingHandler: ResponseRecorder())

            let call = try XCTUnwrap(received)
            XCTAssertEqual(call.text, expected)
            XCTAssertEqual(call.data, body ?? Data())
        }
    }

    func testInvokesFunctionWithEscapedName() throws {
        // As `encodeURIComponent` escapes it in the web client.
        try assertResponse(
            to: "peregrine:///__rpc__/invoke/a%3Fb%23c%252F%20%C3%A9%F0%9F%98%80",
            is: 200,
            "Special!"
        )
    }

    func testRespondsWithErrorWithoutNamespace() throws {
        try assertResponse(to: "peregrine:///", is: 404, "Unknown namespace: ")
        try assertResponse(to: "peregrine://", is: 404, "Unknown namespace: ")
    }

    func testRespondsWithErrorWithoutOperation() throws {
        try assertResponse(to: "peregrine:///__rpc__", is: 404, "Unknown RPC operation: ")
        try assertResponse(to: "peregrine:///__rpc__/", is: 404, "Unknown RPC operation: ")
    }

    func testRespondsWithErrorWithoutFunction() throws {
        for url in ["peregrine:///__rpc__/invoke", "peregrine:///__rpc__/invoke/"] {
            let recorder = try response(to: url)
            let error = try JSONDecoder().decode([String: String].self, from: recorder.body)

            XCTAssertEqual(recorder.response?.statusCode, 400, url)
            XCTAssertEqual(
                recorder.response?.value(forHTTPHeaderField: "Content-Type"),
                "application/json; charset=utf-8",
                url
            )
            XCTAssertEqual(
                error,
                ["message": "Unknown function: ", "code": "PEREGRINE_UNKNOWN_FUNCTION"],
                url
            )
        }
    }

    func testRespondsWithErrorForUnknownObservable() throws {
        for (url, name) in [
            ("peregrine:///__rpc__/subscribe/a%3Fb%24", "a?b$"),
            ("peregrine:///__rpc__/subscribe", "")
        ] {
            let recorder = try response(to: url)
            let error = try JSONDecoder().decode([String: String].self, from: recorder.body)

            XCTAssertEqual(recorder.response?.statusCode, 400, url)
            XCTAssertEqual(
                error,
                [
                    "message": "Observable not found: '\(name)'",
                    "code": "PEREGRINE_UNKNOWN_OBSERVABLE"
                ],
                url
            )
        }
    }

    func testUsesPathHandlerWithLongestMatch() throws {
        for folder in folders {
            try assertResponse(
                to: "peregrine:///__user__/\(folder)/x.txt",
                is: 200,
                "\(folder): x.txt"
            )
        }
    }

    func testRespondsWithErrorWithoutPathHandler() throws {
        let url = "peregrine:///__user__/other/x.txt"

        try assertResponse(to: url, is: 404, "No path handler found for URL: \(url).")
    }
}
