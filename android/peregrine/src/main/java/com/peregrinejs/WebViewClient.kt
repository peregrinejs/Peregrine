package com.peregrinejs

import android.content.ActivityNotFoundException
import android.content.Intent
import android.util.Log
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import androidx.webkit.WebViewClientCompat
import com.peregrinejs.ext.origin

internal class WebViewClient(val frame: WebFrame) : WebViewClientCompat() {
    private val server = Server(frame)

    override fun shouldInterceptRequest(
        view: WebView,
        request: WebResourceRequest
    ): WebResourceResponse? {
        return server.handle(request) ?: super.shouldInterceptRequest(view, request)
    }

    override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
        // Iframes navigate as usual. Only the app's own page may open other apps.
        if (!request.isForMainFrame) return false
        if (request.url.origin == frame.configuration.appUrl.origin) return false

        val intent = Intent(Intent.ACTION_VIEW, request.url)

        try {
            frame.context.startActivity(intent)
        } catch (e: ActivityNotFoundException) {
            Log.w("Peregrine", "No app can open the link", e)
        }

        return true
    }
}
