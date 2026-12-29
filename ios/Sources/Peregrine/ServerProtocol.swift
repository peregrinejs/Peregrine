import Foundation

internal typealias Headers = [String: String]

internal protocol ServerProtocol {
    func respond(to: URLRequest, usingHandler: ServerResponseHandler)
    func stopResponding(to: ServerResponseHandler)
}
