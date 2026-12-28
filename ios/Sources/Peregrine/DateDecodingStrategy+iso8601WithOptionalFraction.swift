import Foundation

extension JSONDecoder.DateDecodingStrategy {
    internal static let iso8601WithOptionalFraction = custom { decoder in
        let container = try decoder.singleValueContainer()
        let text = try container.decode(String.self)
        let style = Date.ISO8601FormatStyle(includingFractionalSeconds: text.contains("."))

        guard let date = try? style.parse(text) else {
            throw DecodingError.dataCorruptedError(
                in: container,
                debugDescription: "Expected an ISO 8601 date: '\(text)'"
            )
        }

        return date
    }
}
