package com.peregrinejs

import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import com.peregrinejs.ext.*

internal class Server(private val frame: WebFrame) {
    private val appHandler = AppPathHandler(frame.context, frame.configuration.baseUrl)
    private val rpcHandler = RPCPathHandler(frame)

    fun handle(request: WebResourceRequest): WebResourceResponse? {
        val url = request.url

        return when (url.origin) {
            frame.configuration.appUrl.origin -> handleAppRequest(request)
            frame.configuration.peregrineUrl.origin -> handlePeregrineRequest(request)
            else -> null
        }
    }

    private fun handleAppRequest(request: WebResourceRequest): WebResourceResponse? {
        val url = request.url

        return if (frame.configuration.local && frame.configuration.appUrl contains url)
            appHandler.handle(url.normalizedPath).also { allowSkipping(it, request) }
        else
            null
    }

    private fun handlePeregrineRequest(request: WebResourceRequest): WebResourceResponse? {
        val url = request.url
        val segments = url.pathSegments

        return when (segments.firstOrNull()) {
            PEREGRINE_RPC_DIRECTIVE -> handleRpcDirective(request)
            PEREGRINE_USER_DIRECTIVE -> handleUserDirective(request)
            else -> null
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

    private fun handleUserDirective(request: WebResourceRequest): WebResourceResponse? {
        val url = request.url
        val segments = url.pathSegments
        val path = "/${segments.drop(1).joinToString("/")}"
        val handlerPath = "$path/"
        val directivePath = if (handlerPath in frame.configuration.pathHandlers) handlerPath else path
        val directiveUrl = url.buildUpon()
            .path(directivePath)
            .build()

        return frame.assetLoader.shouldInterceptRequest(directiveUrl)
            ?.also(::allowAppOrigin)
            ?.also { allowSkipping(it, request) }
    }

    private fun allowAppOrigin(response: WebResourceResponse) {
        val name = "Access-Control-Allow-Origin"
        val headers = response.responseHeaders.orEmpty()

        if (headers.keys.none { it.equals(name, ignoreCase = true) }) {
            response.responseHeaders = headers + (name to frame.configuration.allowedOrigin)
        }
    }

    private fun allowSkipping(response: WebResourceResponse, request: WebResourceRequest) {
        // 0 is a response without a status, which the web view treats as 200.
        if (response.statusCode != 0 && response.statusCode != 200) return

        val range = request.requestHeaders.entries
            .find { it.key.equals("Range", ignoreCase = true) }?.value ?: return
        val start = Regex("bytes=(\\d+)-").matchEntire(range)?.groupValues?.get(1)?.toLongOrNull() ?: return
        val size = response.data?.available() ?: return
        if (start >= size) return

        // The web view skips to the start itself, so the data must stay the whole file.
        response.setStatusCodeAndReasonPhrase(206, "Partial Content")
        response.responseHeaders = response.responseHeaders.orEmpty() +
            ("Content-Range" to "bytes $start-${size - 1}/$size")
    }
}
