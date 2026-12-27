import Foundation

public struct Request: Transferable {
    public let type: TransferableType = .data
    public let data: Data
    private let hasData: Bool

    /// `nil` if the call has no data.
    public var text: String? { hasData ? data.text : nil }

    internal init(data: Data?) {
        self.data = data ?? Data()
        hasData = data != nil
    }
}
