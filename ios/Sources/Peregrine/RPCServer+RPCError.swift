extension RPCServer {
    internal enum RPCError: CustomStringConvertible {
        case unknownFunction
        case unknownObservable

        var description: String {
            switch self {
            case .unknownFunction:
                return "PEREGRINE_UNKNOWN_FUNCTION"
            case .unknownObservable:
                return "PEREGRINE_UNKNOWN_OBSERVABLE"
            }
        }
    }
}
