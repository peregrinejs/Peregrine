import Foundation

internal final class FileServer: Server, ServerProtocol {
    private static let addSlashPage = """
    <script>
        const url = new URL(location);
        url.pathname += '/';
        location.replace(url);
    </script>
    """

    internal let configuration: Configuration

    internal init(configuration: Configuration) {
        self.configuration = configuration
    }

    internal func respond(
        to request: URLRequest,
        usingHandler handler: ServerResponseHandler
    ) {
        let url = request.url! // swiftlint:disable:this force_unwrapping
        let components = URLComponents(url: url, resolvingAgainstBaseURL: true)
        let path = normalize(path: components?.path ?? url.path)
        let fileURL = configuration.baseURL.appendingPathComponent(
            path,
            isDirectory: false
        )

        let indexURL = fileURL.appendingPathComponent("index.html")
        let appURL = configuration.baseURL.appendingPathComponent("index.html")

        if let bytes = read(fileURL) {
            respondWithFile(to: request, fileURL: fileURL, bytes: bytes, usingHandler: handler)
        } else if indexURL.resolved(inside: configuration.baseURL) != nil {
            respondWithAddSlashPage(to: request, usingHandler: handler)
        } else if request.isNavigation, let bytes = read(appURL) {
            respondWithFile(to: request, fileURL: appURL, bytes: bytes, usingHandler: handler)
        } else {
            respondWithFileNotFound(to: request, fileURL: fileURL, usingHandler: handler)
        }
    }

    internal func stopResponding(to _: ServerResponseHandler) {}

    private func normalize(path: String) -> String {
        guard let lastCharacter = path.last else {
            return path
        }

        switch lastCharacter {
        case "/":
            return "\(path)index.html"
        default:
            return path
        }
    }

    private func read(_ fileURL: URL) -> Data? {
        guard let file = fileURL.resolved(inside: configuration.baseURL) else {
            return nil
        }

        return try? Data(contentsOf: file, options: .mappedIfSafe)
    }

    private func respondWithFile(
        to request: URLRequest,
        fileURL: URL,
        bytes: Data,
        usingHandler handler: ServerResponseHandler
    ) {
        let url = request.url! // swiftlint:disable:this force_unwrapping
        let mimeType = MimeType(forExtension: fileURL.pathExtension)
        let httpHeaders = headers()
            .merging(bytes.headers)
            .merging(mimeType.headers)

        let response = PathHandlerResponse(
            statusCode: 200,
            responseHeaders: httpHeaders,
            data: bytes
        ).part(request.value(forHTTPHeaderField: "Range"))

        let httpResponse = HTTPURLResponse(
            url: url,
            statusCode: response.statusCode,
            httpVersion: nil,
            headerFields: response.responseHeaders.fields
        )! // swiftlint:disable:this force_unwrapping

        handler.respond(with: httpResponse, body: response.data)
    }

    private func respondWithAddSlashPage(
        to request: URLRequest,
        usingHandler handler: ServerResponseHandler
    ) {
        respondWithMessage(
            to: request,
            message: FileServer.addSlashPage,
            mimeType: .text("text/html"),
            statusCode: 404,
            usingHandler: handler
        )
    }

    private func respondWithFileNotFound(
        to request: URLRequest,
        fileURL: URL,
        usingHandler handler: ServerResponseHandler
    ) {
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
    }
}
