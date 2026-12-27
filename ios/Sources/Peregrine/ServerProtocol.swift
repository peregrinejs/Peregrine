import Foundation

internal typealias Headers = [String: String]

internal protocol ServerResponseHandler {
    var isActive: Bool { get }

    func didReceive(response: URLResponse)
    func didReceive(bytes: Data)
    func didFinish()
}

internal protocol ServerProtocol {
    func respond(to: URLRequest, usingHandler: ServerResponseHandler)
    func didStopRequest()
}
