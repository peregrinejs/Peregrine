import SwiftUI
import WebKit

public struct WebFrameRepresentable: UIViewRepresentable {
    public let frame: WebFrame

    public typealias UIViewType = WKWebView

    /// SwiftUI keeps the coordinator, and so the frame, while the page is on screen.
    public func makeCoordinator() -> WebFrame {
        frame
    }

    public func makeUIView(context _: Context) -> WKWebView {
        let webView = frame.webView
        frame.loadBaseURL()
        return webView
    }

    public func updateUIView(_: WKWebView, context _: Context) {}
}
