import Foundation

internal protocol ServerResponseHandler {
    var id: ObjectIdentifier { get }
    var isActive: Bool { get }

    func respond(with response: URLResponse, body: Data)
    func didReceive(response: URLResponse)
    func didReceive(bytes: Data)
    func didFinish()
}
