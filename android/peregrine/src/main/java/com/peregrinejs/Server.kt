package com.peregrinejs

import android.net.Uri
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import com.peregrinejs.ext.*

internal class Server(private val frame: WebFrame) {
    private val appHandler = AppPathHandler(frame.context, frame.configuration.baseUrl)
    private val rpcHandler = RPCPathHandler(frame)

    private val defaultHeaders = mapOf(
        "Access-Control-Allow-Origin" to frame.configuration.allowedOrigin,
        "Cache-Control" to "no-cache",
        "Server" to "Peregrine",
    )

    fun handle(request: WebResourceRequest): WebResourceResponse? {
        val url = request.url

        return when (url.origin) {
            frame.configuration.appUrl.origin -> handleAppUrl(url)
            frame.configuration.peregrineUrl.origin -> handlePeregrineRequest(request)
            else -> null
        }?.also { allowSkipping(request, it) }
    }

    private fun handleAppUrl(url: Uri): WebResourceResponse? {
        return if (frame.configuration.local && frame.configuration.appUrl contains url)
            appHandler.handle(url.normalizedPath)
        else
            null
    }

    private fun handlePeregrineRequest(request: WebResourceRequest): WebResourceResponse {
        val url = request.url
        val namespace = url.pathSegments.firstOrNull().orEmpty()

        return when (namespace) {
            PEREGRINE_RPC_DIRECTIVE -> handleRpcDirective(request)
            PEREGRINE_USER_DIRECTIVE -> handleUserDirective(url)
            else -> notFound("Unknown namespace: $namespace")
        }
    }

    private fun handleRpcDirective(request: WebResourceRequest): WebResourceResponse {
        val origin = request.requestHeaders.entries
            .find { it.key.equals("Origin", ignoreCase = true) }?.value

        // CORS only hides the response from other origins. Requests without CORS have no origin.
        return if (origin == frame.configuration.allowedOrigin)
            rpcHandler.handle(request.url.normalizedPath)
        else
            WebResourceResponses.BadRequest()
    }

    private fun handleUserDirective(url: Uri): WebResourceResponse {
        if (frame.configuration.pathHandlers.isEmpty()) return notFound("No path handlers registered.")

        val segments = url.pathSegments
        val path = "/${segments.drop(1).joinToString("/")}"
        val handlerPath = "$path/"
        val directivePath = if (handlerPath in frame.configuration.pathHandlers) handlerPath else path
        val directiveUrl = url.buildUpon()
            .path(directivePath)
            .build()

        return frame.assetLoader.shouldInterceptRequest(directiveUrl)?.also(::allowAppOrigin)
            ?: notFound("No path handler found for URL: $url.")
    }

    private fun notFound(message: String) =
        WebResourceResponses.NotFound("text/plain", defaultHeaders, message.byteInputStream())

    private fun allowAppOrigin(response: WebResourceResponse) {
        val name = "Access-Control-Allow-Origin"
        val headers = response.responseHeaders.orEmpty()

        if (headers.keys.none { it.equals(name, ignoreCase = true) }) {
            response.responseHeaders = headers + (name to frame.configuration.allowedOrigin)
        }
    }

    private fun allowSkipping(request: WebResourceRequest, response: WebResourceResponse) {
        // 0 is a response without a status, which the web view treats as 200.
        if (response.statusCode != 0 && response.statusCode != 200) return

        val range = request.requestHeaders.entries
            .find { it.key.equals("Range", ignoreCase = true) }?.value ?: return
        val start = range.removeSurrounding("bytes=", "-").toIntOrNull() ?: return
        val size = response.data?.available() ?: return
        if (start !in 0 until size) return

        // The web view skips to the start itself, so the data must stay the whole file.
        response.setStatusCodeAndReasonPhrase(206, "Partial Content")
        response.responseHeaders = response.responseHeaders.orEmpty() +
            ("Content-Range" to "bytes $start-${size - 1}/$size")
    }
}
