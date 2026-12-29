import Foundation

extension Error {
    internal var message: String {
        if let description = (self as? LocalizedError)?.errorDescription {
            return description
        }

        if type(of: self) is NSError.Type || self is CustomNSError {
            return localizedDescription
        }

        return String(describing: self)
    }
}
