import Foundation
@testable import Peregrine

extension ServerResponseHandler {
    func respond(with response: URLResponse, body: Data) {
        didReceive(response: response)
        didReceive(bytes: body)
        didFinish()
    }
}
