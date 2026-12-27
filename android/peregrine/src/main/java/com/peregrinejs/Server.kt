package com.peregrinejs

import android.net.Uri
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import com.peregrinejs.ext.*

internal class Server(private val frame: WebFrame) {
    private val appHandler = AppPathHandler(frame.context, frame.configuration.baseUrl)
    private val rpcHandler = RPCPathHandler(frame)

    fun handle(request: WebResourceRequest): WebResourceResponse? {
        val url = request.url

        return when (url.origin) {
            frame.configuration.appUrl.origin -> handleAppUrl(url)
            frame.configuration.peregrineUrl.origin -> handlePeregrineUrl(url)
            else -> null
        }
    }

    private fun handleAppUrl(url: Uri): WebResourceResponse? {
        return if (frame.configuration.local && frame.configuration.appUrl contains url)
            appHandler.handle(url.normalizedPath)
        else
            null
    }

    private fun handlePeregrineUrl(url: Uri): WebResourceResponse? {
        val segments = url.pathSegments

        return when (segments.firstOrNull()) {
            PEREGRINE_RPC_DIRECTIVE -> rpcHandler.handle(url.normalizedPath)
            PEREGRINE_USER_DIRECTIVE -> handleUserDirective(url)
            else -> null
        }
    }

    private fun handleUserDirective(url: Uri): WebResourceResponse? {
        val segments = url.pathSegments
        val path = "/${segments.drop(1).joinToString("/")}"
        // Handlers are registered with a slash at the end, which the segments leave out.
        val handlerPath = "$path/"
        val directivePath = if (handlerPath in frame.configuration.pathHandlers) handlerPath else path
        val directiveUrl = url.buildUpon()
            .path(directivePath)
            .build()

        return frame.assetLoader.shouldInterceptRequest(directiveUrl)
    }
}
