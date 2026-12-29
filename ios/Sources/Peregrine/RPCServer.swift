import Combine
import Foundation

internal final class RPCServer: Server, ServerProtocol {
    internal static let rpcNamespace: String = "__rpc__"
    internal static let userNamespace: String = "__user__"

    internal let configuration: Configuration

    // Use only on the main thread.
    private var subscriptions: [String: Subscription] = [:]

    internal init(configuration: Configuration) {
        self.configuration = configuration
        super.init()

        for observableName in (configuration.observables ?? [:]).keys
            where !observableName.hasSuffix("$") {
            fatalError("Observables must end in a dollar sign ($).")
        }
    }

    override internal func headers() -> Headers {
        let baseHeaders = super.headers()
        let headers = [
            "Access-Control-Allow-Origin": configuration.allowedOrigin
        ]

        return headers.merging(baseHeaders) { $1 }
    }

    private func operation(
        fromRequest request: URLRequest,
        usingHandler handler: ServerResponseHandler
    ) -> Operation? {
        do {
            return try Operation(request: request)
        } catch let OperationError.unknownNamespace(namespace) {
            respondWithNotFound(
                to: request,
                message: "Unknown namespace: \(namespace)",
                usingHandler: handler
            )
        } catch let OperationError.unknownOperation(operation) {
            respondWithNotFound(
                to: request,
                message: "Unknown RPC operation: \(operation)",
                usingHandler: handler
            )
        } catch OperationError.missingSubscriptionID {
            respondWithBadRequest(to: request, message: "Bad Request", usingHandler: handler)
        } catch {
            log(
                """
                Unknown error: \(String(describing: error))
                """,
                level: .error
            )

            respondWithInternalError(
                to: request,
                message: "Internal Server Error",
                usingHandler: handler
            )
        }

        return nil
    }

    private func isAllowed(_ operation: Operation, from request: URLRequest) -> Bool {
        switch operation {
        case .invoke, .subscribe, .unsubscribe:
            return request.value(forHTTPHeaderField: "Origin") == configuration.allowedOrigin
        case .user:
            return true
        }
    }

    internal func respond(
        to request: URLRequest,
        usingHandler handler: ServerResponseHandler
    ) {
        guard let operation = operation(fromRequest: request, usingHandler: handler) else {
            return
        }

        guard isAllowed(operation, from: request) else {
            respondWithBadRequest(to: request, message: "Bad Request", usingHandler: handler)

            return
        }

        switch operation {
        case let .invoke(function, body):
            invoke(function: function, with: body) { response in
                self.respond(
                    to: request,
                    with: response,
                    usingHandler: handler
                )
            }
        case let .subscribe(observable, id):
            subscribe(to: observable, id: id, request: request, usingHandler: handler)
        case let .unsubscribe(id):
            DispatchQueue.main.sync { subscriptions[id] = nil }
            respond(to: request, with: Response(Data(), status: .success), usingHandler: handler)
        case let .user(url):
            guard let matchers = configuration.pathMatchers else {
                respondWithNotFound(
                    to: request,
                    message: "No path handlers registered.",
                    usingHandler: handler
                )

                return
            }

            guard let matcher = matchers.first(where: { $0.matches(url: url) }) else {
                respondWithNotFound(
                    to: request,
                    message: "No path handler found for URL: \(url.absoluteString).",
                    usingHandler: handler
                )

                return
            }

            respond(
                to: request,
                usingMatcher: matcher,
                usingHandler: handler
            )
        }
    }

    private func respond(
        to request: URLRequest,
        with response: Response,
        usingHandler handler: ServerResponseHandler
    ) {
        let url = request.url! // swiftlint:disable:this force_unwrapping
        let httpHeaders = headers()
            .merging(response.data.headers) { $1 }
            .merging(response.mimeType.headers) { $1 }

        let httpResponse = HTTPURLResponse(
            url: url,
            statusCode: response.statusCode,
            httpVersion: nil,
            headerFields: httpHeaders
        )! // swiftlint:disable:this force_unwrapping

        handler.respond(with: httpResponse, body: response.data)
    }

    private func respond(
        to request: URLRequest,
        usingMatcher matcher: PathMatcher,
        usingHandler handler: ServerResponseHandler
    ) {
        let url = request.url! // swiftlint:disable:this force_unwrapping
        let response = matcher.handle(url: url)
            .part(request.value(forHTTPHeaderField: "Range"))
        let names = Set(response.responseHeaders.keys.map { $0.lowercased() })
        let missingHeaders = headers().filter { !names.contains($0.key.lowercased()) }

        let httpResponse = HTTPURLResponse(
            url: url,
            statusCode: response.statusCode,
            httpVersion: nil,
            headerFields: response.responseHeaders.merging(missingHeaders) { $1 }
        )! // swiftlint:disable:this force_unwrapping

        handler.respond(with: httpResponse, body: response.data)
    }

    internal func stopResponding(to handler: ServerResponseHandler) {
        subscriptions = subscriptions.filter { !$0.value.isWaiting(with: handler) }
    }

    /// End the subscriptions of a page that is gone, which may be between two requests.
    internal func endSubscriptions() {
        subscriptions = [:]
    }

    private func invoke(
        function functionKey: String,
        with body: Data?,
        didReceive: @escaping (Response) -> Void
    ) {
        let call = Call(request: Request(data: body)) { response in
            didReceive(response)
        }

        guard let functions = configuration.functions, let function = functions[functionKey] else {
            call.fail(
                "Unknown function: \(functionKey)",
                code: RPCError.unknownFunction.description
            )

            return
        }

        do {
            try function(call)
        } catch {
            log("Function '\(functionKey)' failed: \(String(reflecting: error))", level: .error)
            call.fail(error.message)
        }
    }

    private func subscribe(
        to observableKey: String,
        id: String,
        request: URLRequest,
        usingHandler handler: ServerResponseHandler
    ) {
        guard let observable = configuration.observables?[observableKey] else {
            let error = CallError(
                "Observable not found: '\(observableKey)'",
                code: RPCError.unknownObservable.description
            )

            respond(to: request, with: Response(error), usingHandler: handler)

            return
        }

        let url = request.url! // swiftlint:disable:this force_unwrapping
        let httpHeaders = headers()
            .merging(["Content-Type": "application/json"]) { $1 }
        let httpResponse = HTTPURLResponse(
            url: url,
            statusCode: 200,
            httpVersion: nil,
            headerFields: httpHeaders
        )! // swiftlint:disable:this force_unwrapping

        handler.didReceive(response: httpResponse)

        // Wait for the main thread, so that the web app gets events from functions
        // that it calls after this.
        DispatchQueue.main.sync {
            guard handler.isActive else { return }

            subscription(withID: id, to: observable).request(usingHandler: handler)
        }
    }

    private func subscription(
        withID id: String,
        to observable: AnyPublisher<Event?, Never>
    ) -> Subscription {
        if let subscription = subscriptions[id] {
            return subscription
        }

        let subscription = Subscription(to: observable) { [weak self] in
            self?.subscriptions[id] = nil
        }

        subscriptions[id] = subscription

        return subscription
    }
}
