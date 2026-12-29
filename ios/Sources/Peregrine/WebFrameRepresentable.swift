import SwiftUI
import WebKit

public struct WebFrameRepresentable: UIViewRepresentable {
    public let frame: WebFrame

    public typealias UIViewType = WKWebView

    public func makeCoordinator() -> WebFrame {
        frame
    }

    public func makeUIView(context _: Context) -> WKWebView {
        if !frame.isLoaded {
            frame.loadBaseURL()
        }

        return frame.webView
    }

    public func updateUIView(_: WKWebView, context _: Context) {}
}
