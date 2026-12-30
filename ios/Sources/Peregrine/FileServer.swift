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
        let fileURL = fileURL(for: url)

        let indexURL = fileURL.appendingPathComponent("index.html")
        let appURL = configuration.baseURL.appendingPathComponent("index.html")

        if let file = file(at: url) {
            respondWithFile(to: request, file: file, usingHandler: handler)
        } else if indexURL.resolved(inside: configuration.baseURL) != nil {
            respondWithAddSlashPage(to: request, usingHandler: handler)
        } else if request.isNavigation, let app = File(at: appURL, inside: configuration.baseURL) {
            respondWithFile(to: request, file: app, usingHandler: handler)
        } else {
            respondWithFileNotFound(to: request, fileURL: fileURL, usingHandler: handler)
        }
    }

    internal func stopResponding(to _: ServerResponseHandler) {}

    internal func file(at url: URL) -> File? {
        File(at: fileURL(for: url), inside: configuration.baseURL)
    }

    private func fileURL(for url: URL) -> URL {
        let components = URLComponents(url: url, resolvingAgainstBaseURL: true)
        let path = normalize(path: components?.path ?? url.path)

        return configuration.baseURL.appendingPathComponent(
            path,
            isDirectory: false
        )
    }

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

    private func respondWithFile(
        to request: URLRequest,
        file: File,
        usingHandler handler: ServerResponseHandler
    ) {
        let url = request.url! // swiftlint:disable:this force_unwrapping
        let httpHeaders = headers()
            .merging(file.bytes.headers)
            .merging(file.mimeType.headers)

        let response = PathHandlerResponse(
            statusCode: 200,
            responseHeaders: httpHeaders,
            data: file.bytes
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
