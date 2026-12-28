import Combine
import Foundation

internal final class RPCServer: Server, ServerProtocol {
    internal static let rpcNamespace: String = "__rpc__"
    internal static let userNamespace: String = "__user__"

    internal let configuration: Configuration

    // Use only on the main thread.
    private var subscriptions: [ObjectIdentifier: AnyCancellable] = [:]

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

    internal func respond(
        to request: URLRequest,
        usingHandler handler: ServerResponseHandler
    ) {
        guard let operation = operation(fromRequest: request, usingHandler: handler) else {
            return
        }

        switch operation {
        case let .invoke(method, body):
            invoke(method: method, with: body) { response in
                self.respond(
                    to: request,
                    with: response,
                    usingHandler: handler
                )
            }
        case let .subscribe(observable):
            subscribe(to: observable, request: request, usingHandler: handler)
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

        respond(
            response: httpResponse,
            body: response.data,
            usingHandler: handler
        )
    }

    private func respond(
        to request: URLRequest,
        usingMatcher matcher: PathMatcher,
        usingHandler handler: ServerResponseHandler
    ) {
        let url = request.url! // swiftlint:disable:this force_unwrapping
        let response = matcher.handle(url: url)
            .part(request.value(forHTTPHeaderField: "Range"))

        let httpResponse = HTTPURLResponse(
            url: url,
            statusCode: response.statusCode,
            httpVersion: nil,
            headerFields: headers().merging(response.responseHeaders) { $1 }
        )! // swiftlint:disable:this force_unwrapping

        respond(
            response: httpResponse,
            body: response.data,
            usingHandler: handler
        )
    }

    internal func stopResponding(to handler: ServerResponseHandler) {
        subscriptions[handler.id] = nil
    }

    private func invoke(
        method methodKey: String,
        with body: Data?,
        didReceive: @escaping (Response) -> Void
    ) {
        let call = Call(request: Request(data: body)) { response in
            didReceive(response)
        }

        guard let functions = configuration.functions, let method = functions[methodKey] else {
            call.fail(
                "Unknown function: \(methodKey)",
                code: RPCError.unknownMethod.description
            )

            return
        }

        method(call)
    }

    private func subscribe(
        to observableKey: String,
        request: URLRequest,
        usingHandler handler: ServerResponseHandler
    ) {
        guard let observable = configuration.observables?[observableKey] else {
            let call = Call(request: Request(data: nil)) { response in
                self.respond(to: request, with: response, usingHandler: handler)
            }

            call.fail(
                "Observable not found: '\(observableKey)'",
                code: RPCError.unknownObservable.description
            )

            return
        }

        let url = request.url! // swiftlint:disable:this force_unwrapping
        let httpHeaders = headers()
            .merging(["Content-Type": "application/x-ndjson"]) { $1 }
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

            subscriptions[handler.id] = observable
                .compactMap { $0 }
                .sink(
                    receiveCompletion: { [weak self] _ in
                        handler.didFinish()
                        DispatchQueue.main.async { self?.stopResponding(to: handler) }
                    },
                    receiveValue: { event in
                        handler.didReceive(bytes: event.data + Data("\n".utf8))

                        log(
                            """
                            Observable '\(observableKey)' sent \(event.data.count) bytes.
                            """,
                            level: .debug
                        )
                    }
                )
        }
    }
}
