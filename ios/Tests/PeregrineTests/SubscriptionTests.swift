import Combine
@testable import Peregrine
import XCTest

private final class ResponseRecorder: ServerResponseHandler {
    var id: ObjectIdentifier { ObjectIdentifier(self) }
    let isActive = true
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
}
