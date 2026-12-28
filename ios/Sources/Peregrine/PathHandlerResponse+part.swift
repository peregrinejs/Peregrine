import Foundation

extension PathHandlerResponse {
    /// The part that a `Range` header asks for, or the whole response if the
    /// header is missing, invalid or has several ranges.
    internal func part(_ header: String?) -> PathHandlerResponse {
        guard
            statusCode == 200,
            let header = header,
            let range = range(header, size: data.count)
        else {
            return self
        }

        let part = Data(data.dropFirst(range.lowerBound).prefix(range.count))
        let bounds = range.isEmpty ? "*" : "\(range.lowerBound)-\(range.upperBound - 1)"

        return PathHandlerResponse(
            statusCode: range.isEmpty ? 416 : 206,
            responseHeaders: responseHeaders
                .filter { $0.key.lowercased() != "content-length" }
                .merging(part.headers) { $1 }
                .merging(["Content-Range": "bytes \(bounds)/\(data.count)"]) { $1 },
            data: part
        )
    }

    /// An empty range is outside of the data.
    private func range(_ header: String, size: Int) -> Range<Int>? {
        let unit = "bytes="
        let bounds = header.dropFirst(unit.count)
            .split(separator: "-", omittingEmptySubsequences: false)

        guard header.hasPrefix(unit), bounds.count == 2 else {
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
