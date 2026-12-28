import Foundation

internal class PathMatcher {
    internal let baseURL: URL
    internal let handler: PathHandler

    internal init(baseURL: URL, handler: PathHandler) {
        self.baseURL = baseURL
        self.handler = handler
    }

    internal func matches(url: URL) -> Bool {
        if baseURL.scheme != url.scheme {
            return false
        }

        if baseURL.host != url.host {
            return false
        }

        return url.pathComponents.starts(with: baseURL.pathComponents)
    }

    internal func handle(url: URL, range: String? = nil) -> PathHandlerResponse {
        let pathComponents = url.pathComponents[baseURL.pathComponents.count...]
        let path = pathComponents.joined(separator: "/")

        if let handler = handler as? InternalStoragePathHandler {
            return handler.handle(path: path, range: range)
        }

        let response = handler.handle(path: path)

        guard
            let range = range,
            response.statusCode == 200,
            let content = RangedContent(range: range, size: response.data.count, read: { part in
                Data(response.data.dropFirst(part.lowerBound).prefix(part.count))
            })
        else {
            return response
        }

        return PathHandlerResponse(
            statusCode: content.statusCode,
            responseHeaders: response.responseHeaders
                .filter { $0.key.lowercased() != "content-length" }
                .merging(content.headers) { $1 },
            data: content.data
        )
    }
}
