import Foundation

extension Transferable {
    public func json<T: Decodable>(_ type: T.Type) throws -> T {
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601WithOptionalFraction

        return try decoder.decode(type, from: data.isEmpty ? Data("null".utf8) : data)
    }
}
