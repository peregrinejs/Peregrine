import Foundation

extension Data {
    internal var text: String {
        // Invalid UTF-8 must be replaced, not rejected as `String(data:encoding:)` does.
        // swiftlint:disable:next optional_data_string_conversion
        String(decoding: self, as: UTF8.self)
    }
}
