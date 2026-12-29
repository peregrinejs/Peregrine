import WebKit

internal struct SchemeHandlerServerResponseHandler<T: ServerProtocol>: ServerResponseHandler {
    internal let id: ObjectIdentifier
    // Weak, because a subscription holds this. WebKit's task holds the scheme
    // handler, so they would never be freed.
    private weak var task: WKURLSchemeTask?
    private weak var schemeHandler: SchemeHandler<T>?

    internal init(task: WKURLSchemeTask, schemeHandler: SchemeHandler<T>) {
        id = ObjectIdentifier(task)
        self.task = task
        self.schemeHandler = schemeHandler
    }

    var isActive: Bool {
        schemeHandler?.activeTasks.contains(id) ?? false
    }

    func respond(with response: URLResponse, body: Data) {
        sendIfActive {
            schemeHandler?.activeTasks.remove(id)
            $0.didReceive(response)
            $0.didReceive(body)
            $0.didFinish()
        }
    }

    func didReceive(response: URLResponse) {
        sendIfActive { $0.didReceive(response) }
    }

    func didReceive(bytes: Data) {
        sendIfActive { $0.didReceive(bytes) }
    }

    func didFinish() {
        sendIfActive {
            schemeHandler?.activeTasks.remove(id)
            $0.didFinish()
        }
    }

    /// WebKit raises an exception if a stopped task gets a response. It stops tasks
    /// on the main thread, so checking there is safe. A lock could deadlock.
    private func sendIfActive(_ send: @escaping (WKURLSchemeTask) -> Void) {
        DispatchQueue.main.async {
            guard isActive, let task = task else { return }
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
