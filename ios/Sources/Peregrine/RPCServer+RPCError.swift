extension RPCServer {
    internal enum RPCError: CustomStringConvertible {
        case unknownMethod
        case unknownObservable

        var description: String {
            switch self {
            case .unknownMethod:
                return "PEREGRINE_UNKNOWN_METHOD"
            case .unknownObservable:
                return "PEREGRINE_UNKNOWN_OBSERVABLE"
            }
        }
    }
}
