import Foundation

internal enum ResponseStatus {
    case success
    case error
}

internal struct Response: Transferable {
    internal let type: TransferableType
    internal let data: Data
    internal let status: ResponseStatus
}

extension Response {
    internal static let null = Response(type: .json, data: Data("null".utf8), status: .success)

    internal init(_ data: Data, status: ResponseStatus) {
        type = .data
        self.data = data
        self.status = status
    }

    internal init(_ text: String, status: ResponseStatus) {
        type = .text
        data = Data(text.utf8)
        self.status = status
    }

    internal init<T: Encodable>(_ json: T, status: ResponseStatus) throws {
        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .iso8601WithMilliseconds

        type = .json
        data = try encoder.encode(json)
        self.status = status
    }

    internal init(_ error: CallError) {
        try! self.init(error, status: .error) // swiftlint:disable:this force_try
    }
}
