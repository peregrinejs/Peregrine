import WebKit

internal struct SchemeHandlerServerResponseHandler<T: ServerProtocol>: ServerResponseHandler {
    internal let task: WKURLSchemeTask
    internal let schemeHandler: SchemeHandler<T>

    var id: ObjectIdentifier {
        ObjectIdentifier(task)
    }

    var isActive: Bool {
        schemeHandler.activeTasks.contains(id)
    }

    func didReceive(response: URLResponse) {
        sendIfActive { $0.didReceive(response) }
    }

    func didReceive(bytes: Data) {
        sendIfActive { $0.didReceive(bytes) }
    }

    func didFinish() {
        sendIfActive {
            schemeHandler.activeTasks.remove(ObjectIdentifier($0))
            $0.didFinish()
        }
    }

    /// WebKit raises an exception if a stopped task gets a response. It stops tasks
    /// on the main thread, so checking there is safe. A lock could deadlock.
    private func sendIfActive(_ send: @escaping (WKURLSchemeTask) -> Void) {
        DispatchQueue.main.async {
            guard isActive else { return }
            send(task)
        }
    }
}

internal class SchemeHandler<T: ServerProtocol>: NSObject, WKURLSchemeHandler {
    internal let server: T
    internal let queue: DispatchQueue
    fileprivate var activeTasks: Set<ObjectIdentifier> = []

    internal init(server: T, queue: DispatchQueue) {
        self.server = server
        self.queue = queue
    }

    internal func webView(_: WKWebView, start task: WKURLSchemeTask) {
        activeTasks.insert(ObjectIdentifier(task))

        queue.async {
            let request = task.request
            let handler = SchemeHandlerServerResponseHandler(task: task, schemeHandler: self)

            self.server.respond(to: request, usingHandler: handler)
        }
    }

    internal func webView(_: WKWebView, stop task: WKURLSchemeTask) {
        activeTasks.remove(ObjectIdentifier(task))
        server.stopResponding(
            to: SchemeHandlerServerResponseHandler(task: task, schemeHandler: self)
        )
    }
}

internal final class AppSchemeHandler: SchemeHandler<FileServer> {}

internal final class RPCSchemeHandler: SchemeHandler<RPCServer> {}
