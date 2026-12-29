/// HTTP headers, whose names are the same in upper and lower case.
public struct Headers: ExpressibleByDictionaryLiteral {
    public let fields: [String: String]

    public init(_ fields: [String: String]) {
        self.fields = fields
    }

    public init(dictionaryLiteral elements: (String, String)...) {
        self.init(Dictionary(elements) { $1 })
    }

    public subscript(name: String) -> String? {
        return fields.first { $0.key.lowercased() == name.lowercased() }?.value
    }

    internal func merging(_ others: Headers) -> Headers {
        let names = Set(others.fields.keys.map { $0.lowercased() })
        let kept = fields.filter { !names.contains($0.key.lowercased()) }

        return Headers(kept.merging(others.fields) { $1 })
    }
}
