import Foundation

internal final class FileServer: Server, ServerProtocol {
    internal let configuration: Configuration

    internal init(configuration: Configuration) {
        self.configuration = configuration
    }

    internal func respond(
        to request: URLRequest,
        usingHandler handler: ServerResponseHandler
    ) {
        let url = request.url! // swiftlint:disable:this force_unwrapping

        respondWithFile(
            to: request,
            path: path(of: url),
            usingHandler: handler
        )
    }

    internal func stopResponding(to _: ServerResponseHandler) {}

    private func path(of url: URL) -> String {
        // `URL.path` leaves out a slash at the end.
        let path = URLComponents(url: url, resolvingAgainstBaseURL: true)?.path ?? url.path

        return path.isEmpty || path.hasSuffix("/") ? "\(path)index.html" : path
    }

    /// The file system also finds files by names such as `a//b` and `a/../b`,
    /// unlike Android, where only the exact name of a file works.
    private func isExact(_ path: String) -> Bool {
        return path.trimmingCharacters(in: ["/"])
            .split(separator: "/", omittingEmptySubsequences: false)
            .allSatisfy { !["", ".", ".."].contains($0) }
    }

    private func respondWithFile(
        to request: URLRequest,
        path: String,
        usingHandler handler: ServerResponseHandler
    ) {
        let fileURL = configuration.baseURL.appendingPathComponent(
            path,
            isDirectory: false
        )

        guard
            isExact(path),
            let file = fileURL.resolved(inside: configuration.baseURL),
            let bytes = try? Data(contentsOf: file, options: .mappedIfSafe)
        else {
            log(
                """
                File not found at '\(fileURL.absoluteString)'. Server will \
                respond with 404 Not Found.
                """,
                level: .warn
            )

            respondWithNotFound(
                to: request,
                message: "Not Found",
                usingHandler: handler
            )

            return
        }

        let url = request.url! // swiftlint:disable:this force_unwrapping
        let mimeType = MimeType(forExtension: fileURL.pathExtension)
        let httpHeaders = headers()
            .merging(bytes.headers) { $1 }
            .merging(mimeType.headers) { $1 }

        let response = PathHandlerResponse(
            statusCode: 200,
            responseHeaders: httpHeaders,
            data: bytes
        ).part(request.value(forHTTPHeaderField: "Range"))

        let httpResponse = HTTPURLResponse(
            url: url,
            statusCode: response.statusCode,
            httpVersion: nil,
            headerFields: response.responseHeaders
        )! // swiftlint:disable:this force_unwrapping

        respond(
            response: httpResponse,
            body: response.data,
            usingHandler: handler
        )
    }
}
