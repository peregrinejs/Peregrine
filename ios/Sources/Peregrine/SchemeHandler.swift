import WebKit

/// The tasks that WebKit still wants answers to. Use this only on the main
/// thread, which is where WebKit starts and stops tasks.
internal final class ActiveSchemeTasks {
    internal var ids: Set<ObjectIdentifier> = []
}

/// Drops everything sent to a task that has stopped or finished, since WebKit
/// raises an exception for it.
///
/// Responses can come from any thread. They are sent on the main thread, so that
/// a task cannot stop between the check and the call to WebKit. A lock would
/// deadlock, because WebKit makes calls from other threads wait for the main
/// thread. Always dispatching, even from the main thread, keeps them in order.
internal struct SchemeHandlerServerResponseHandler: ServerResponseHandler {
    internal let task: WKURLSchemeTask
    internal let activeTasks: ActiveSchemeTasks

    func didReceive(response: URLResponse) {
        DispatchQueue.main.async {
            guard activeTasks.ids.contains(ObjectIdentifier(task)) else { return }
            task.didReceive(response)
        }
    }

    func didReceive(bytes: Data) {
        DispatchQueue.main.async {
            guard activeTasks.ids.contains(ObjectIdentifier(task)) else { return }
            task.didReceive(bytes)
        }
    }

    func didFinish() {
        DispatchQueue.main.async {
            guard activeTasks.ids.remove(ObjectIdentifier(task)) != nil else { return }
            task.didFinish()
        }
    }
}

internal class SchemeHandler<T: ServerProtocol>: NSObject, WKURLSchemeHandler {
    internal let server: T
    internal let queue: DispatchQueue
    private let activeTasks = ActiveSchemeTasks()

    internal init(server: T, queue: DispatchQueue) {
        self.server = server
        self.queue = queue
    }

    internal func webView(_: WKWebView, start task: WKURLSchemeTask) {
        activeTasks.ids.insert(ObjectIdentifier(task))

        queue.async {
            let request = task.request
            let handler = SchemeHandlerServerResponseHandler(
                task: task,
                activeTasks: self.activeTasks
            )

            self.server.respond(to: request, usingHandler: handler)
        }
    }

    internal func webView(_: WKWebView, stop task: WKURLSchemeTask) {
        activeTasks.ids.remove(ObjectIdentifier(task))

        queue.async {
            let request = task.request
            self.server.stopResponding(to: request)
        }
    }
}

internal final class AppSchemeHandler: SchemeHandler<FileServer> {}

internal final class RPCSchemeHandler: SchemeHandler<RPCServer> {}
