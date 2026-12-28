import WebKit

/// Keeps its delegates, which WebKit holds weakly, because the page can stay on
/// screen after its frame is freed.
internal final class WebFrameWebView: WKWebView {
    internal var delegates: [NSObject] = []
}
