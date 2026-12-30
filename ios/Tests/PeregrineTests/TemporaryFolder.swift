import Foundation

/// A folder named `www` to serve, next to files that must not be served:
///
///     secret.txt
///     www-private/secret.txt
///     www/
internal final class TemporaryFolder {
    internal let root: URL
    internal let served: URL

    internal init() throws {
        root = FileManager.default.temporaryDirectory
            .appendingPathComponent(UUID().uuidString)
        served = root.appendingPathComponent("www")

        try write("secret", to: "secret.txt")
        try write("secret", to: "www-private/secret.txt")
        try write("index", to: "www/index.html")
    }

    internal func write(_ text: String, to path: String) throws {
        let url = root.appendingPathComponent(path)

        try FileManager.default.createDirectory(
            at: url.deletingLastPathComponent(),
            withIntermediateDirectories: true
        )
        try Data(text.utf8).write(to: url)
    }

    internal func link(_ path: String, to destination: String) throws {
        try FileManager.default.createSymbolicLink(
            at: root.appendingPathComponent(path),
            withDestinationURL: root.appendingPathComponent(destination)
        )
    }

    internal func remove(_ path: String) throws {
        try FileManager.default.removeItem(at: root.appendingPathComponent(path))
    }

    internal func remove() throws {
        try FileManager.default.removeItem(at: root)
    }
}
