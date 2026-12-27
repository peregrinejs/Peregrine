import Foundation

extension URL {
    internal var origin: String? {
        guard let scheme = scheme?.lowercased(), let host = host?.lowercased(), !host.isEmpty else {
            return nil
        }

        let origin = "\(scheme)://\(host.contains(":") ? "[\(host)]" : host)"

        switch (scheme, port) {
        case (_, nil), ("http", 80?), ("https", 443?):
            return origin
        case let (_, port?):
            return "\(origin):\(port)"
        }
    }
}
