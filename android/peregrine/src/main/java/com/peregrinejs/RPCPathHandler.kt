package com.peregrinejs

import android.webkit.WebResourceResponse
import androidx.webkit.WebViewAssetLoader
import com.peregrinejs.ext.*
import java.util.concurrent.atomic.AtomicInteger

internal class RPCPathHandler(private val frame: WebFrame) : WebViewAssetLoader.PathHandler {
    private val pageRequests = AtomicInteger()
    private var connections = emptyList<RPCConnection>()

    fun pageRequested() {
        pageRequests.incrementAndGet()
    }

    fun endOldConnections() {
        // The new page may already be connected, but only after it was requested.
        connections.filter { it.page < pageRequests.get() }.forEach { it.end() }
    }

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

        val page = pageRequests.get()

        frame.webView.post {
            connections = connections.filter { it.isActive } + RPCConnection(frame, id, page)
        }

        return WebResourceResponses.OK(headers = frame.configuration.defaultHeaders)
    }
}
