import WebKit

internal class WebFrameUIDelegate: NSObject, WKUIDelegate, ObservableObject {
    internal weak var frame: WebFrame?

    private var _frame: WebFrame {
        guard let frame = frame else {
            fatalError("WebFrameUIDelegate lost reference to WebFrame.")
        }

        return frame
    }

    func webView(
        _ webView: WKWebView,
        createWebViewWith _: WKWebViewConfiguration,
        for navigationAction: WKNavigationAction,
        windowFeatures _: WKWindowFeatures
    ) -> WKWebView? {
        // `window.open()` without a URL would replace the app with an empty page.
        if navigationAction.request.url?.absoluteString.isEmpty == false {
            webView.load(navigationAction.request)
        }

        return nil
    }

    func webView(
        _ webView: WKWebView,
        runJavaScriptAlertPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping () -> Void
    ) {
        let answer = DialogAnswer(cancelled: ()) { completionHandler() }
        let alert = dialog(message: message, from: frame, in: webView)

        alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in answer.send(()) })
        present(alert, in: webView)
    }

    func webView(
        _ webView: WKWebView,
        runJavaScriptConfirmPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping (Bool) -> Void
    ) {
        let answer = DialogAnswer(cancelled: false, completionHandler)
        let alert = dialog(message: message, from: frame, in: webView)

        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in answer.send(false) })
        alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in answer.send(true) })
        present(alert, in: webView)
    }

    func webView(
        _ webView: WKWebView,
        runJavaScriptTextInputPanelWithPrompt prompt: String,
        defaultText: String?,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping (String?) -> Void
    ) {
        let answer = DialogAnswer(cancelled: nil, completionHandler)
        let alert = dialog(message: prompt, from: frame, in: webView)

        alert.addTextField { $0.text = defaultText }
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in answer.send(nil) })
        alert.addAction(UIAlertAction(title: "OK", style: .default) { [weak alert] _ in
            answer.send(alert?.textFields?.first?.text ?? "")
        })
        present(alert, in: webView)
    }

    private func dialog(
        message: String,
        from frame: WKFrameInfo,
        in webView: WKWebView
    ) -> UIAlertController {
        UIAlertController(
            title: dialogTitle(for: frame, in: webView),
            message: message,
            preferredStyle: .alert
        )
    }

    /// Say where a dialog comes from, unless it is from the app's own origin.
    private func dialogTitle(for frame: WKFrameInfo, in webView: WKWebView) -> String? {
        let origin = frame.securityOrigin
        let url = webView.url

        if frame.isMainFrame
            || (origin.protocol == url?.scheme
                && origin.host == url?.host ?? ""
                && origin.port == url?.port ?? 0) {
            return nil
        }

        return origin.host.isEmpty ? "Embedded page says" : "\(origin.host) says"
    }

    private func present(_ alert: UIAlertController, in webView: WKWebView) {
        guard var presenter = webView.window?.rootViewController else {
            log("No view controller can show a JavaScript dialog. Cancelling it.", level: .warn)
            return
        }

        while let presented = presenter.presentedViewController, !presented.isBeingDismissed {
            presenter = presented
        }

        presenter.present(alert, animated: true)
    }
}

/// Answers a JavaScript dialog exactly once, as WebKit requires.
///
/// Only the dialog's actions hold on to this. If the dialog goes away without
/// an answer, or is never shown, the page is told that it was cancelled.
private final class DialogAnswer<Value> {
    private let cancelled: Value
    private var completionHandler: ((Value) -> Void)?

    init(cancelled: Value, _ completionHandler: @escaping (Value) -> Void) {
        self.cancelled = cancelled
        self.completionHandler = completionHandler
    }

    deinit {
        send(cancelled)
    }

    func send(_ value: Value) {
        let completionHandler = completionHandler
        self.completionHandler = nil
        completionHandler?(value)
    }
}
