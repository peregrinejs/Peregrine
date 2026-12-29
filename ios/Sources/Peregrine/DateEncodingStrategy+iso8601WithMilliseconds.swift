import Foundation

// `Date.ISO8601FormatStyle` can write a date one millisecond too early.
private let formatter: ISO8601DateFormatter = {
    let formatter = ISO8601DateFormatter()
    formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    return formatter
}()

extension JSONEncoder.DateEncodingStrategy {
    internal static let iso8601WithMilliseconds = custom { date, encoder in
        var container = encoder.singleValueContainer()
        try container.encode(formatter.string(from: date))
    }
}
