import Foundation

public struct Request: Transferable {
    public let type: TransferableType
    public let data: Data

    /// `nil` if the call has no data.
    public let text: String?

    private let json: Data

    internal init(data: Data?) {
        type = .data
        self.data = data ?? Data()
        text = data?.text
        json = self.data
    }

    internal init(json: Data?) {
        let string = json?.first == UInt8(ascii: "\"")
            ? try? JSONDecoder().decode(String.self, from: json ?? Data())
            : nil

        type = .json
        text = string ?? json?.text
        data = Data((text ?? "").utf8)
        self.json = json ?? Data("null".utf8)
    }

    internal init(_ request: URLRequest) {
        let contentType = request.value(forHTTPHeaderField: "Content-Type") ?? ""

        if contentType.hasPrefix("application/json") {
            self.init(json: request.httpBody)
        } else {
            self.init(data: request.httpBody)
        }
    }

    public func json<T: Decodable>(_ type: T.Type) throws -> T {
        try Self.decode(type, from: json)
    }
}
