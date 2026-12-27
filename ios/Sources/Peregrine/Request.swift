import Foundation

public struct Request: Transferable {
    public let type: TransferableType = .data
    /// Empty if the call has no data.
    public var data: Data { sentData ?? Data() }
    /// `nil` if the call has no data.
    public var text: String? {
        // Invalid UTF-8 must be replaced, not rejected as `String(data:encoding:)` does.
        // swiftlint:disable:next optional_data_string_conversion
        sentData.map { String(decoding: $0, as: UTF8.self) }
    }

    private let sentData: Data?

    internal init(data: Data?) {
        sentData = data
    }
}
