package com.peregrinejs

import android.webkit.WebResourceResponse
import androidx.webkit.WebViewAssetLoader
import com.peregrinejs.ext.*

internal class RPCPathHandler(private val session: WebFrameSession) : WebViewAssetLoader.PathHandler {
    private var connections = emptyList<RPCConnection>()
    private var connectionsToEnd = emptyList<RPCConnection>()

    fun pageRequested() {
        // The new page may connect before the web view reports that it is shown.
        session.post { connectionsToEnd = connections }
    }

    fun pageShown() {
        connectionsToEnd.forEach { it.end() }
        connectionsToEnd = emptyList()
    }

    override fun handle(path: Path): WebResourceResponse {
        val operation = path.segments.getOrNull(1).orEmpty()

        return when (operation) {
            "connect" -> handleConnect(id = path.segments.getOrNull(2))
            else -> WebResourceResponses.NotFound("Unknown RPC operation: $operation")
        }
    }

    private fun handleConnect(id: String?): WebResourceResponse {
        if (id == null) return WebResourceResponses.BadRequest()

        for (observableName in session.configuration.observables.keys) {
            require(observableName.endsWith('$')) { "Observable names must end with a dollar sign ($)" }
        }

        session.post {
            connections = connections.filter { it.isActive } + RPCConnection(session, id)
        }

        return WebResourceResponses.OK()
    }
}
