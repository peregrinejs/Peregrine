import Foundation

extension URL {
    /// The real location of this file, or nil if it does not exist or is
    /// outside of `folder`.
    ///
    /// Read from the returned URL, not the original. All symlinks in it have
    /// been followed, so it is the location that was checked.
    internal func resolved(inside folder: URL) -> URL? {
        guard let file = realPath, let folder = folder.realPath else {
            return nil
        }

        // Compare whole components, so that /photos does not contain
        // /photos-private.
        guard file.split(separator: "/").starts(with: folder.split(separator: "/")) else {
            return nil
        }

        return URL(fileURLWithPath: file)
    }

    /// Foundation's `resolvingSymlinksInPath()` removes ".." before following
    /// symlinks, unlike the file system, so it can name a different file.
    private var realPath: String? {
        return withUnsafeFileSystemRepresentation { path in
            guard let path = path, let resolvedPath = realpath(path, nil) else {
                return nil
            }

            defer { free(resolvedPath) }

            return String(cString: resolvedPath)
        }
    }
}
