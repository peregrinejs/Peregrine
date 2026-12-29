import Foundation

internal protocol ServerProtocol {
    func respond(to: URLRequest, usingHandler: ServerResponseHandler)
    func stopResponding(to: ServerResponseHandler)
}
