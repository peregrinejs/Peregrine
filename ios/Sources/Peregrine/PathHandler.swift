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

        guard let file = File(at: url, inside: directory) else {
            let message = Data("Not Found".utf8)

            return PathHandlerResponse(
                statusCode: 404,
                responseHeaders: MimeType.text(nil).headers.merging(message.headers),
                data: message
            )
        }

        return PathHandlerResponse(
            statusCode: 200,
            responseHeaders: file.mimeType.headers.merging(file.bytes.headers),
            data: file.bytes
        )
    }
}
