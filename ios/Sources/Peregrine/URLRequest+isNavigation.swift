import Foundation

extension URLRequest {
    internal var isNavigation: Bool {
        return value(forHTTPHeaderField: "Upgrade-Insecure-Requests") != nil
    }
}
