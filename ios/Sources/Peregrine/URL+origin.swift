import Foundation

extension URL {
    /// The origin as web views write it, such as `https://example.com`, or
    /// `nil` if the URL has no host.
    internal var origin: String? {
        guard let scheme = scheme?.lowercased(), var host = host, !host.isEmpty else {
            return nil
        }

        var address = in6_addr()

        if inet_pton(AF_INET6, host, &address) == 1 {
            var buffer = [CChar](repeating: 0, count: Int(INET6_ADDRSTRLEN))
            inet_ntop(AF_INET6, &address, &buffer, socklen_t(buffer.count))
            host = "[\(String(cString: buffer))]"
        } else {
            // An international name can be percent-encoded in the URL, and `host`
            // decodes it. Parsing it again converts it to Punycode from iOS 17.
            host = (URL(string: "\(scheme)://\(host)")?.host ?? host).lowercased()
        }

        let defaultPort = ["http": 80, "https": 443][scheme]

        if let port = port, port != defaultPort {
            return "\(scheme)://\(host):\(port)"
        }

        return "\(scheme)://\(host)"
    }
}
