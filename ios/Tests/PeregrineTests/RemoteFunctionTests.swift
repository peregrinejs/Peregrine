@testable import Peregrine
import XCTest

private final class ResponseRecorder: ServerResponseHandler {
    var id: ObjectIdentifier { ObjectIdentifier(self) }
    let isActive = true
    var statusCodes: [Int?] = []
    var contentType: String?
    var body = Data()

    var text: String { String(bytes: body, encoding: .utf8) ?? "" }

    func didReceive(response: URLResponse) {
        let response = response as? HTTPURLResponse
        statusCodes.append(response?.statusCode)
        contentType = response?.value(forHTTPHeaderField: "Content-Type")
    }

    func didReceive(bytes: Data) {
        body += bytes
    }

    func didFinish() {}
}

private struct Settings: Decodable {
    let volume: Int
}

private enum CameraError: Error {
    case missing
}

final class RemoteFunctionTests: XCTestCase {
    private func call(
        with body: String? = nil,
        _ function: @escaping RemoteFunction
    ) throws -> ResponseRecorder {
        let server = RPCServer(
            configuration: RPCServer.Configuration(
                scheme: "peregrine",
                allowedOrigin: "app://",
                functions: ["test": function],
                observables: nil,
                pathHandlers: nil
            )
        )
        let url = try XCTUnwrap(URL(string: "peregrine:///__rpc__/invoke/test"))
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("app://", forHTTPHeaderField: "Origin")
        request.httpBody = body.map { Data($0.utf8) }
        let recorder = ResponseRecorder()

        server.respond(to: request, usingHandler: recorder)

        return recorder
    }

    func testFunctionRespondsWithoutValue() throws {
        let recorder = try call { $0.respond() }

        XCTAssertEqual(recorder.contentType, "application/json; charset=utf-8")
        XCTAssertEqual(recorder.text, "null")
    }

    func testFunctionRespondsWithEmptyData() throws {
        let recorder = try call { $0.respond(with: Data()) }

        XCTAssertEqual(recorder.contentType, "application/octet-stream")
        XCTAssertEqual(recorder.body, Data())
    }

    func testFunctionThatThrowsFailsItsCall() throws {
        let recorder = try call { _ in throw CameraError.missing }

        XCTAssertEqual(recorder.statusCodes, [400])
        XCTAssertEqual(recorder.text, #"{"message":"missing"}"#)
    }

    func testFunctionThatThrowsBecauseOfItsDataFailsWithMessageAboutIt() throws {
        let recorder = try call(with: "{}") { call in
            _ = try call.request.json(Settings.self)
        }

        XCTAssertEqual(recorder.statusCodes, [400])
        XCTAssertTrue(recorder.text.contains("volume"), recorder.text)
    }
}
