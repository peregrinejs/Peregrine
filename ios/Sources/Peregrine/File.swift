import Foundation
import UniformTypeIdentifiers

internal struct File {
    internal let bytes: Data
    internal let mimeType: MimeType
    internal let isPage: Bool

    internal init?(at url: URL, inside folder: URL) {
        guard
            let file = url.resolved(inside: folder),
            let bytes = try? Data(contentsOf: file, options: .mappedIfSafe)
        else {
            return nil
        }

        self.bytes = bytes
        mimeType = MimeType(forExtension: url.pathExtension)
        isPage = UTType(filenameExtension: url.pathExtension)?.conforms(to: .content) ?? false
    }
}
