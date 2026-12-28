import Combine
@testable import Peregrine
import XCTest

private final class ResponseRecorder: ServerResponseHandler {
    var id: ObjectIdentifier { ObjectIdentifier(self) }
    var isActive = true
    var body = Data()
    var finished = false

    func didReceive(response _: URLResponse) {}

    func didReceive(bytes: Data) {
        body += bytes
    }

    func didFinish() {
        finished = true
    }
}

final class SubscriptionTests: XCTestCase {
    private let events = PassthroughSubject<Event?, Never>()

    private func assertResponse(
        _ recorder: ResponseRecorder,
        _ body: String,
        line: UInt = #line
    ) {
        let end = Date() + 10
        while !recorder.finished, Date() < end { RunLoop.main.run(until: Date() + 0.01) }
        XCTAssertEqual(String(data: recorder.body, encoding: .utf8), body, line: line)
    }

    func testKeepsEventsBetweenRequests() {
        let ended = expectation(description: "Ended")
        let subscription = Subscription(to: events.eraseToAnyPublisher()) { ended.fulfill() }
        let recorders = (0..<4).map { _ in ResponseRecorder() }

        subscription.request(usingHandler: recorders[0])
        XCTAssertFalse(recorders[0].finished)
        events.send(Event(1))
        events.send(Event(2))
        assertResponse(recorders[0], "[1]")

        subscription.request(usingHandler: recorders[1])
        assertResponse(recorders[1], "[2]")

        events.send(Event())
        events.send(Event("é"))
        events.send(completion: .finished)
        RunLoop.main.run(until: Date() + 0.1)
        subscription.request(usingHandler: recorders[2])
        assertResponse(recorders[2], #"[null,"é"]"#)

        subscription.request(usingHandler: recorders[3])
        assertResponse(recorders[3], "")
        wait(for: [ended], timeout: 10)
    }

    func testEndsWaitingRequestWhenObservableFinishes() {
        var ended = false
        let subscription = Subscription(to: events.eraseToAnyPublisher()) { ended = true }
        let recorder = ResponseRecorder()

        subscription.request(usingHandler: recorder)
        events.send(completion: .finished)
        assertResponse(recorder, "")
        XCTAssertTrue(recorder.finished)
        XCTAssertTrue(ended)
    }

    func testEndsOnlyWithoutNextRequest() {
        var ended = false
        let subscription = Subscription(to: events.eraseToAnyPublisher(), timeout: 1) {
            ended = true
        }
        let recorder = ResponseRecorder()

        subscription.request(usingHandler: recorder)
        events.send(Event(1))
        assertResponse(recorder, "[1]")
        subscription.request(usingHandler: ResponseRecorder())
        RunLoop.main.run(until: Date() + 1.5)
        XCTAssertFalse(ended)

        events.send(Event(2))
        RunLoop.main.run(until: Date() + 1.5)
        XCTAssertTrue(ended)
    }

    private func respond(
        to path: String,
        from server: RPCServer,
        usingHandler recorder: ResponseRecorder
    ) throws {
        let request = URLRequest(url: try XCTUnwrap(URL(string: "peregrine:///__rpc__/\(path)")))
        let responded = expectation(description: path)
        DispatchQueue.global().async {
            server.respond(to: request, usingHandler: recorder)
            responded.fulfill()
        }
        wait(for: [responded], timeout: 10)
    }

    private func makeServer(observable: AnyPublisher<Event?, Never>) -> RPCServer {
        RPCServer(
            configuration: RPCServer.Configuration(
                scheme: "peregrine",
                allowedOrigin: "app://",
                functions: nil,
                observables: ["event$": observable],
                pathHandlers: nil
            )
        )
    }

    func testServerForgetsSubscriptionThatEnded() throws {
        let server = makeServer(observable: [Event(1)].publisher.eraseToAnyPublisher())

        // The last request has the same ID, but is a new subscription.
        for body in ["[1]", "", "[1]"] {
            let recorder = ResponseRecorder()
            try respond(to: "subscribe/event$/1", from: server, usingHandler: recorder)
            assertResponse(recorder, body)
        }
    }

    func testServerSubscribesOnlyForActiveRequestUntilUnsubscribed() throws {
        var subscribers = 0
        let observable = events.handleEvents(
            receiveSubscription: { _ in subscribers += 1 },
            receiveCancel: { subscribers -= 1 }
        )
        let server = makeServer(observable: observable.eraseToAnyPublisher())

        let stopped = ResponseRecorder()
        stopped.isActive = false
        try respond(to: "subscribe/event$/1", from: server, usingHandler: stopped)
        XCTAssertEqual(subscribers, 0)

        let recorder = ResponseRecorder()
        try respond(to: "subscribe/event$/2", from: server, usingHandler: recorder)
        events.send(Event(1))
        assertResponse(recorder, "[1]")
        XCTAssertEqual(subscribers, 1)

        let unsubscribed = ResponseRecorder()
        try respond(to: "unsubscribe/2", from: server, usingHandler: unsubscribed)
        XCTAssertTrue(unsubscribed.finished)
        XCTAssertEqual(subscribers, 0)
    }
}
