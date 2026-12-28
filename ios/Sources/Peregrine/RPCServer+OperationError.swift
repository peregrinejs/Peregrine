extension RPCServer {
    internal enum OperationError: Error {
        case originNotAllowed
        case unknownNamespace(String)
        case unknownOperation(String)
    }
}
