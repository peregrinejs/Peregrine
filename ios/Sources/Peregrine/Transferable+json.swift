import Foundation

extension Transferable {
    public func json<T: Decodable>(_ type: T.Type) throws -> T {
        try Self.decode(type, from: data)
    }

    internal static func decode<T: Decodable>(_ type: T.Type, from json: Data) throws -> T {
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601WithOptionalFraction

        return try decoder.decode(type, from: json)
    }
}
