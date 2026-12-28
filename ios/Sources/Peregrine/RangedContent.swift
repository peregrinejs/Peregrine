import Foundation

/// The content that answers a request, which can ask for a part with its `Range` header.
internal struct RangedContent {
    internal let statusCode: Int
    internal let headers: Headers
    internal let data: Data

    internal init(file: URL, range: String?) throws {
        if let range = range,
           let size = try file.resourceValues(forKeys: [.fileSizeKey]).fileSize,
           let content = try RangedContent(range: range, size: size, read: { part in
               let handle = try FileHandle(forReadingFrom: file)
               defer { try? handle.close() }
               try handle.seek(toOffset: UInt64(part.lowerBound))
               return try handle.read(upToCount: part.count) ?? Data()
           }) {
            self = content
        } else {
            statusCode = 200
            data = try Data(contentsOf: file)
            headers = data.headers
        }
    }

    /// Returns nil if the whole content should be sent, which is always allowed.
    internal init?(range: String, size: Int, read: (Range<Int>) throws -> Data) rethrows {
        guard let part = RangedContent.part(range, size: size) else {
            return nil
        }

        if part.isEmpty {
            statusCode = 416
            data = Data()
            headers = data.headers.merging(["Content-Range": "bytes */\(size)"]) { $1 }
        } else {
            let contentRange = "bytes \(part.lowerBound)-\(part.upperBound - 1)/\(size)"
            statusCode = 206
            data = try read(part)
            headers = data.headers.merging(["Content-Range": contentRange]) { $1 }
        }
    }

    /// Returns nil if the range is invalid or has several parts, and an empty
    /// range if it is outside of the content.
    private static func part(_ range: String, size: Int) -> Range<Int>? {
        let unit = "bytes="
        let bounds = range.dropFirst(unit.count)
            .split(separator: "-", omittingEmptySubsequences: false)

        guard range.hasPrefix(unit), bounds.count == 2 else {
            return nil
        }

        switch (Int(bounds[0]), Int(bounds[1])) {
        case let (start?, end?) where start <= end:
            return min(start, size)..<min(end, size - 1) + 1
        case let (start?, nil) where bounds[1].isEmpty:
            return min(start, size)..<size
        case let (nil, length?) where bounds[0].isEmpty:
            return max(size - length, 0)..<size
        default:
            return nil
        }
    }
}

internal extension URLRequest {
    /// The `Range` header, unless it depends on `If-Range`, which is not supported.
    var range: String? {
        guard httpMethod == "GET", value(forHTTPHeaderField: "If-Range") == nil else {
            return nil
        }

        return value(forHTTPHeaderField: "Range")
    }
}
