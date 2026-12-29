import UniformTypeIdentifiers

extension MimeType {
    /// The system does not know all of these, and names some differently than
    /// Android. Keep the list equal to `MimeTypes.kt`.
    private static let webTypes: [String: MimeType] = [
        "html": .text("text/html"),
        "htm": .text("text/html"),
        "css": .text("text/css"),
        "js": .text("text/javascript"),
        "mjs": .text("text/javascript"),
        "json": .text("application/json"),
        "map": .text("application/json"),
        "webmanifest": .text("application/manifest+json"),
        "svg": .text("image/svg+xml"),
        "txt": .text("text/plain"),
        "xml": .text("application/xml"),
        "vtt": .text("text/vtt"),
        "wasm": .binary("application/wasm"),
        "woff": .binary("font/woff"),
        "woff2": .binary("font/woff2"),
        "ttf": .binary("font/ttf"),
        "otf": .binary("font/otf"),
        "png": .binary("image/png"),
        "jpg": .binary("image/jpeg"),
        "jpeg": .binary("image/jpeg"),
        "gif": .binary("image/gif"),
        "webp": .binary("image/webp"),
        "avif": .binary("image/avif"),
        "ico": .binary("image/x-icon"),
        "mp4": .binary("video/mp4"),
        "webm": .binary("video/webm"),
        "mp3": .binary("audio/mpeg"),
        "m4a": .binary("audio/mp4"),
        "wav": .binary("audio/wav"),
        "ogg": .binary("audio/ogg"),
        "pdf": .binary("application/pdf")
    ]

    internal init(forExtension ext: String) {
        if let webType = MimeType.webTypes[ext.lowercased()] {
            self = webType
            return
        }

        let types = UTType.types(
            tag: ext,
            tagClass: .filenameExtension,
            conformingTo: nil
        )

        guard let type = types.first,
              let preferredMIMEType = type.preferredMIMEType
        else {
            self = .binary(nil)
            return
        }

        if type.conforms(to: UTType.text) {
            self = .text(preferredMIMEType)
        } else {
            self = .binary(preferredMIMEType)
        }
    }
}
