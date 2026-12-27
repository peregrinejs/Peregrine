import WebKit

internal class WebFrameScriptMessageHandler: NSObject, WKScriptMessageHandlerWithReply {
    func userContentController(
        _ userContentController: WKUserContentController,
        didReceive message: WKScriptMessage,
        replyHandler: @escaping (Any?, String?) -> Void
    ) {
        log("Ignored a script message, because Peregrine does not handle them.", level: .warn)
        replyHandler(nil, "Peregrine does not handle script messages.")
    }
}
