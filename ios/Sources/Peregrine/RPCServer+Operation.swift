import Foundation

extension RPCServer {
    internal enum Operation {
        case invoke(String, Data?)
        case subscribe(String, id: String)
        case unsubscribe(id: String)
        case user(URL)

        internal init(request: URLRequest, allowedOrigin: String) throws {
            let url = request.url! // swiftlint:disable:this force_unwrapping
            // Skip the leading slash. A missing component becomes an empty string,
            // which is handled like any other unknown name.
            var components = url.pathComponents.dropFirst().makeIterator()
            let namespace = components.next() ?? ""

            switch namespace {
            case RPCServer.rpcNamespace:
                // CORS only hides the response from other origins. Requests without CORS
                // have no origin.
                guard request.value(forHTTPHeaderField: "Origin") == allowedOrigin else {
                    throw OperationError.originNotAllowed
                }

                let operation = components.next() ?? ""
                switch operation {
                case "invoke":
                    let function = components.next() ?? ""
                    self = .invoke(function, request.httpBody)
                case "subscribe":
                    let observable = components.next() ?? ""
                    let id = components.next() ?? ""
                    self = .subscribe(observable, id: id)
                case "unsubscribe":
                    let id = components.next() ?? ""
                    self = .unsubscribe(id: id)
                default:
                    throw OperationError.unknownOperation(operation)
                }
            case RPCServer.userNamespace:
                self = .user(url)
            default:
                throw OperationError.unknownNamespace(namespace)
            }
        }
    }
}
