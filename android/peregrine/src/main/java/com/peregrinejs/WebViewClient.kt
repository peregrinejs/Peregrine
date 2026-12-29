package com.peregrinejs

import android.content.ActivityNotFoundException
import android.content.Intent
import android.graphics.Bitmap
import android.net.Uri
import android.util.Log
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import androidx.webkit.WebViewClientCompat
import com.peregrinejs.ext.origin

internal class WebViewClient(val session: WebFrameSession) : WebViewClientCompat() {
    private val server = Server(session)

    override fun shouldInterceptRequest(
        view: WebView,
        request: WebResourceRequest
    ): WebResourceResponse? {
        // Android does not call shouldOverrideUrlLoading for POST requests.
        if (request.method == "POST" && isExternal(request)) {
            session.post { open(request.url) }
            // Without content, the web view stays on its page.
            return WebResourceResponses.NoContent()
        }

        return server.handle(request) ?: super.shouldInterceptRequest(view, request)
    }

    override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
        if (!isExternal(request)) return false

        open(request.url)

        return true
    }

    override fun onPageStarted(view: WebView, url: String?, favicon: Bitmap?) {
        server.pageShown()
        session.fileRequests.cancel()
        super.onPageStarted(view, url, favicon)
    }

    override fun doUpdateVisitedHistory(view: WebView, url: String?, isReload: Boolean) {
        session.canGoBack.value = view.canGoBack()
        super.doUpdateVisitedHistory(view, url, isReload)
    }

    // Iframes navigate as usual. Only the app's own page may open other apps.
    private fun isExternal(request: WebResourceRequest): Boolean =
        request.isForMainFrame && request.url.origin != session.configuration.appUrl.origin

    private fun open(url: Uri) {
        val intent = Intent(Intent.ACTION_VIEW, url)

        try {
            session.webView.startActivity(intent)
        } catch (e: ActivityNotFoundException) {
            Log.w("Peregrine", "No app can open the link", e)
        }
    }
}
