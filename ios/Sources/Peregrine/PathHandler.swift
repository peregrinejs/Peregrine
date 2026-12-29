import Foundation

public struct PathHandlerResponse {
    public let statusCode: Int
    public let responseHeaders: Headers
    public let data: Data

    /// `Content-Type` and `Content-Length` are not added for you. Include them
    /// in `responseHeaders`, with the length of `data` in bytes.
    public init(statusCode: Int, responseHeaders: Headers, data: Data) {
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
        let url = directory.appendingPathComponent(path)
        let bytes: Data
        let mimeType: MimeType
        let statusCode: Int

        if let file = url.resolved(inside: directory),
           let data = try? Data(contentsOf: file, options: .mappedIfSafe) {
            bytes = data
            mimeType = MimeType(forExtension: url.pathExtension)
            statusCode = 200
        } else {
            mimeType = MimeType.text(nil)
            bytes = Data("Not Found".utf8)
            statusCode = 404
        }

        return PathHandlerResponse(
            statusCode: statusCode,
            responseHeaders: mimeType.headers.merging(bytes.headers),
            data: bytes
        )
    }
}
