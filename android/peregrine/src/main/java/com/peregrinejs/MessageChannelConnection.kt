package com.peregrinejs

import android.annotation.SuppressLint
import android.net.Uri
import android.webkit.WebView
import androidx.annotation.MainThread
import androidx.webkit.WebMessageCompat
import androidx.webkit.WebMessagePortCompat
import androidx.webkit.WebViewCompat

@MainThread
@SuppressLint("RequiresFeature")
internal class MessageChannelConnection(
    webView: WebView,
    id: String,
    url: Uri,
    private val didReceiveMessage: (message: String?) -> Unit
) {
    private val port: WebMessagePortCompat

    private val callback = object : WebMessagePortCompat.WebMessageCallbackCompat() {
        override fun onMessage(port: WebMessagePortCompat, message: WebMessageCompat?) {
            receive(message?.data)
        }
    }

    init {
        val (port1, port2) = WebViewCompat.createWebMessageChannel(webView)

        port = port1
        port.setWebMessageCallback(callback)

        // Transfers `port2` to the WebView by sending a 'message' event to `window`
        WebViewCompat.postWebMessage(
            webView,
            WebMessageCompat("peregrine:connect:$id", arrayOf(port2)),
            url
        )
    }

    fun send(message: String) {
        port.postMessage(WebMessageCompat(message))
    }

    fun close() {
        port.close()
    }

    private fun receive(message: String?) {
        didReceiveMessage(message)
    }
}
