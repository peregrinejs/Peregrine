import Foundation

extension RPCServer {
    internal enum Operation {
        case invoke(String, Data?)
        case subscribe(String, id: String)
        case unsubscribe(id: String)
        case user(URL)

        internal init(request: URLRequest) throws {
            let url = request.url! // swiftlint:disable:this force_unwrapping
            // Skip the leading slash. A missing component becomes an empty string,
            // which is handled like any other unknown name.
            var components = url.pathComponents.dropFirst().makeIterator()
            let namespace = components.next() ?? ""

            switch namespace {
            case RPCServer.rpcNamespace:
                let operation = components.next() ?? ""
                switch operation {
                case "invoke":
                    let method = components.next() ?? ""
                    self = .invoke(method, request.httpBody)
                case "subscribe":
                    let observable = components.next() ?? ""
                    self = .subscribe(observable, id: components.next() ?? "")
                case "unsubscribe":
                    self = .unsubscribe(id: components.next() ?? "")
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
