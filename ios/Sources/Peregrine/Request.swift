import Foundation

public struct Request: Transferable {
    public let type: TransferableType
    public let data: Data

    /// `nil` if the call has no data.
    public let text: String?

    internal init(data: Data?) {
        type = .data
        self.data = data ?? Data()
        text = data?.text
    }

    internal init(json: Data?) {
        let string = json?.first == UInt8(ascii: "\"")
            ? try? JSONDecoder().decode(String.self, from: json ?? Data())
            : nil

        type = .json
        data = json ?? Data()
        text = string ?? json?.text
    }

    internal init(_ request: URLRequest) {
        let contentType = request.value(forHTTPHeaderField: "Content-Type") ?? ""

        if contentType.hasPrefix("application/json") {
            self.init(json: request.httpBody)
        } else {
            self.init(data: request.httpBody)
        }
    }
}
