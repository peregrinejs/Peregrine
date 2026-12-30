import Foundation

extension URLRequest {
    /// Whether this request loads a page or an iframe.
    internal var isNavigation: Bool {
        return value(forHTTPHeaderField: "Upgrade-Insecure-Requests") != nil
    }
}
