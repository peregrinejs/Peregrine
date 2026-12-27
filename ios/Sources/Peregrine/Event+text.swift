// Not on `Transferable`: `Request.text` is optional, and code that expects a `String` would
// silently use this one instead.
extension Event {
    public var text: String {
        // Invalid UTF-8 must be replaced, not rejected as `String(data:encoding:)` does.
        // swiftlint:disable:next optional_data_string_conversion
        String(decoding: data, as: UTF8.self)
    }
}
