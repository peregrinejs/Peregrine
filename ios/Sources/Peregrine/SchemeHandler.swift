import WebKit

/// Drops everything sent to a task that has stopped or finished, since WebKit
/// raises an exception for it.
///
/// Responses can come from any thread. They are sent on the main thread, so that
/// a task cannot stop between the check and the call to WebKit. A lock would
/// deadlock, because WebKit makes calls from other threads wait for the main
/// thread. Always dispatching, even from the main thread, keeps them in order.
internal struct SchemeHandlerServerResponseHandler<T: ServerProtocol>: ServerResponseHandler {
    internal let task: WKURLSchemeTask
    internal let schemeHandler: SchemeHandler<T>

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

    private func sendIfActive(_ send: @escaping (WKURLSchemeTask) -> Void) {
        DispatchQueue.main.async {
            guard schemeHandler.activeTasks.contains(ObjectIdentifier(task)) else { return }
            send(task)
        }
    }
}

internal class SchemeHandler<T: ServerProtocol>: NSObject, WKURLSchemeHandler {
    internal let server: T
    internal let queue: DispatchQueue
    /// The tasks that WebKit still wants answers to. Use this only on the main
    /// thread, which is where WebKit starts and stops tasks.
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

        queue.async {
            let request = task.request
            self.server.stopResponding(to: request)
        }
    }
}

internal final class AppSchemeHandler: SchemeHandler<FileServer> {}

internal final class RPCSchemeHandler: SchemeHandler<RPCServer> {}
