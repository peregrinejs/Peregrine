import SwiftUI
import WebKit

public struct WebFrameRepresentable: UIViewRepresentable {
    public let frame: WebFrame

    public typealias UIViewType = WKWebView

    public func makeCoordinator() -> WebFrame {
        frame
    }

    public func makeUIView(context _: Context) -> WKWebView {
        // SwiftUI can make this view before it dismantles the one that shows the frame now.
        if frame.webView.superview != nil {
            frame.unload(frame.webView)
        }

        let webView = frame.webView
        frame.loadBaseURL()
        return webView
    }

    public static func dismantleUIView(_ webView: WKWebView, coordinator: WebFrame) {
        coordinator.unload(webView)
    }

    public func updateUIView(_: WKWebView, context _: Context) {}
}
