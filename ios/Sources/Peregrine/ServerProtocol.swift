import Foundation

internal typealias Headers = [String: String]

internal protocol ServerResponseHandler {
    var id: ObjectIdentifier { get }
    var isActive: Bool { get }

    func respond(with response: URLResponse, body: Data)
    func didReceive(response: URLResponse)
    func didReceive(bytes: Data)
    func didFinish()
}

internal protocol ServerProtocol {
    func respond(to: URLRequest, usingHandler: ServerResponseHandler)
    func stopResponding(to: ServerResponseHandler)
}
