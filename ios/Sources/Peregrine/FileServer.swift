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

        respondWithFile(
            to: request,
            fileURL: fileURL,
            usingHandler: handler
        )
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

    private func respondWithFile(
        to request: URLRequest,
        fileURL: URL,
        usingHandler handler: ServerResponseHandler
    ) {
        guard
            let file = fileURL.resolved(inside: configuration.baseURL),
            let bytes = try? Data(contentsOf: file, options: .mappedIfSafe)
        else {
            let indexURL = fileURL.appendingPathComponent("index.html")

            if indexURL.resolved(inside: configuration.baseURL) != nil {
                respondWithMessage(
                    to: request,
                    message: FileServer.addSlashPage,
                    statusCode: 404,
                    usingHandler: handler,
                    mimeType: .text("text/html")
                )

                return
            }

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
