import Foundation

public struct PathHandlerResponse {
    public let statusCode: Int
    public let responseHeaders: [String: String]
    public let data: Data

    /// `Content-Type` and `Content-Length` are not added for you. Include them
    /// in `responseHeaders`, with the length of `data` in bytes.
    public init(statusCode: Int, responseHeaders: [String: String], data: Data) {
        self.statusCode = statusCode
        self.responseHeaders = responseHeaders
        self.data = data
    }
}

public protocol PathHandler {
    func handle(path: String) -> PathHandlerResponse
}

public class InternalStoragePathHandler: PathHandler {
    let directory: URL

    public init(directory: URL) {
        self.directory = directory
    }

    public func handle(path: String) -> PathHandlerResponse {
        return handle(path: path, range: nil)
    }

    internal func handle(path: String, range: String?) -> PathHandlerResponse {
        let url = directory.appendingPathComponent(path)
        let bytes: Data
        let bytesHeaders: Headers
        let mimeType: MimeType
        let statusCode: Int

        if let file = url.resolved(inside: directory),
           let content = try? RangedContent(file: file, range: range) {
            bytes = content.data
            bytesHeaders = content.headers
            mimeType = MimeType(forExtension: url.pathExtension)
            statusCode = content.statusCode
        } else {
            mimeType = MimeType.text(nil)
            bytes = Data("Not Found".utf8)
            bytesHeaders = bytes.headers
            statusCode = 404
        }

        let headers = mimeType.headers
            .merging(bytesHeaders) { $1 }

        return PathHandlerResponse(
            statusCode: statusCode,
            responseHeaders: headers,
            data: bytes
        )
    }
}
