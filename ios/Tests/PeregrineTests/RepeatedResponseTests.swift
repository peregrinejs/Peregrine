@testable import Peregrine
import WebKit
import XCTest

private final class RecordingTask: NSObject, WKURLSchemeTask {
    let request: URLRequest
    private(set) var steps: [String] = []

    init(request: URLRequest) {
        self.request = request
    }

    func didReceive(_: URLResponse) {
        steps.append("response")
    }

    func didReceive(_: Data) {
        steps.append("data")
    }

    func didFinish() {
        steps.append("finish")
    }

    func didFailWithError(_: Error) {
        steps.append("error")
    }
}

final class RepeatedResponseTests: XCTestCase {
    func testOnlyOneOfSimultaneousResponsesIsSent() throws {
        let responded = expectation(description: "Responded")
        responded.expectedFulfillmentCount = 2_000
        let configuration = RPCServer.Configuration(
            scheme: "peregrine",
            allowedOrigin: "app://",
            functions: [
                "repeat": { call in
                    DispatchQueue.concurrentPerform(iterations: 8) { _ in call.respond() }
                    DispatchQueue.main.async { responded.fulfill() }
                }
            ],
            observables: nil,
            pathHandlers: nil
        )
        let schemeHandler = RPCSchemeHandler(
            server: RPCServer(configuration: configuration),
            queue: DispatchQueue(label: "test")
        )
        let url = try XCTUnwrap(URL(string: "peregrine:///__rpc__/invoke/repeat"))
        var request = URLRequest(url: url)
        request.setValue(configuration.allowedOrigin, forHTTPHeaderField: "Origin")
        let tasks = (0..<2_000).map { _ in RecordingTask(request: request) }
        let webView = WKWebView()

        for task in tasks { schemeHandler.webView(webView, start: task) }
        wait(for: [responded], timeout: 60)

        for task in tasks { XCTAssertEqual(task.steps, ["response", "data", "finish"]) }
    }
}
