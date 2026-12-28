import Combine
import Foundation

/// Events of an observable for one reader in the page. Use only on the main thread.
///
/// The page requests events again and again. Each request gets a complete response
/// with all waiting events, or an empty one after the last event. Do not stream
/// them: WebKit in iOS 26.4 and 26.5 holds back the newest part of a stream.
internal final class Subscription {
    private var handler: ServerResponseHandler?
    private var events: [Data] = []
    private var ended = false
    private var cancellable: AnyCancellable?
    private var expiration: DispatchWorkItem?
    private let timeout: TimeInterval
    private let onEnd: () -> Void

    /// - Parameter timeout: How long to wait for the next request. It never comes
    ///   if the page goes away after a response.
    internal init(
        to observable: AnyPublisher<Event?, Never>,
        timeout: TimeInterval = 60,
        onEnd: @escaping () -> Void
    ) {
        self.timeout = timeout
        self.onEnd = onEnd

        cancellable = observable
            .compactMap { $0 }
            .sink(
                receiveCompletion: { [weak self] _ in
                    DispatchQueue.main.async {
                        self?.ended = true
                        self?.respond()
                    }
                },
                receiveValue: { [weak self] event in
                    DispatchQueue.main.async {
                        self?.events.append(event.data.isEmpty ? Data("null".utf8) : event.data)
                        self?.respond()
                    }
                }
            )
    }

    internal func request(usingHandler handler: ServerResponseHandler) {
        expiration?.cancel()
        self.handler = handler
        respond()
    }

    internal func isWaiting(with handler: ServerResponseHandler) -> Bool {
        self.handler?.id == handler.id
    }

    private func respond() {
        guard let handler = handler, ended || !events.isEmpty else { return }

        self.handler = nil

        if events.isEmpty {
            onEnd()
        } else {
            handler.didReceive(
                bytes: Data("[".utf8) + events.joined(separator: Data(",".utf8)) + Data("]".utf8)
            )
            events = []

            let expiration = DispatchWorkItem(block: onEnd)
            self.expiration = expiration
            DispatchQueue.main.asyncAfter(deadline: .now() + timeout, execute: expiration)
        }

        handler.didFinish()
    }
}
