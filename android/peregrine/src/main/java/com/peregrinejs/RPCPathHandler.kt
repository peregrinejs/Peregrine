package com.peregrinejs

import android.webkit.WebResourceResponse
import androidx.webkit.WebViewAssetLoader
import com.peregrinejs.ext.*

internal class RPCPathHandler(private val frame: WebFrame) : WebViewAssetLoader.PathHandler {
    override fun handle(path: Path): WebResourceResponse {
        val operation = path.segments.getOrNull(1).orEmpty()

        return when (operation) {
            "connect" -> handleConnect(id = path.segments.getOrNull(2))
            else -> WebResourceResponses.NotFound(
                "Unknown RPC operation: $operation",
                frame.configuration.defaultHeaders
            )
        }
    }

    private fun handleConnect(id: String?): WebResourceResponse {
        if (id == null) return WebResourceResponses.BadRequest(headers = frame.configuration.defaultHeaders)

        for (observableName in frame.configuration.observables.keys) {
            require(observableName.endsWith('$')) { "Observable names must end with a dollar sign ($)" }
        }

        frame.webView.post { RPCConnection(frame, id) }

        return WebResourceResponses.OK(headers = frame.configuration.defaultHeaders)
    }
}
