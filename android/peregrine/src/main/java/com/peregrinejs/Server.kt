package com.peregrinejs

import android.net.Uri
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import com.peregrinejs.ext.*

internal class Server(private val page: Page) {
    companion object {
        private val DEFAULT_HEADERS = mapOf(
            "Cache-Control" to "no-cache",
            "Server" to "Peregrine",
        )
    }

    private val appHandler = AppPathHandler(page.context, page.frame.configuration.baseUrl)
    private val rpcHandler = RPCPathHandler(page)

    private val frame: WebFrame
        get() = page.frame

    fun handle(request: WebResourceRequest): WebResourceResponse? {
        if (request.isForMainFrame) rpcHandler.pageRequested()

        val url = request.url

        return when (url.origin) {
            frame.configuration.appUrl.origin -> handleAppRequest(request)
            frame.configuration.peregrineUrl.origin -> handlePeregrineRequest(request)
            else -> null
        }?.also {
            it.responseHeaders = headersOf(DEFAULT_HEADERS, it.responseHeaders)
            allowSkipping(request, it)
        }
    }

    fun pageShown() = rpcHandler.pageShown()

    private fun handleAppRequest(request: WebResourceRequest): WebResourceResponse? {
        val url = request.url

        return when {
            !frame.configuration.local || !(frame.configuration.appUrl contains url) -> null
            request.isNavigation -> appHandler.handleNavigation(url.normalizedPath)
            else -> appHandler.handle(url.normalizedPath)
        }
    }

    private fun handlePeregrineRequest(request: WebResourceRequest): WebResourceResponse {
        val url = request.url
        val namespace = url.pathSegments.firstOrNull().orEmpty()

        return when (namespace) {
            PEREGRINE_RPC_DIRECTIVE -> handleRpcDirective(request)
            PEREGRINE_USER_DIRECTIVE -> handleUserDirective(url)
            else -> WebResourceResponses.NotFound("Unknown namespace: $namespace")
        }.also {
            val origin = mapOf("Access-Control-Allow-Origin" to frame.configuration.allowedOrigin)
            it.responseHeaders = headersOf(origin, it.responseHeaders)
        }
    }

    private fun handleRpcDirective(request: WebResourceRequest): WebResourceResponse {
        val origin = headersOf(request.requestHeaders)["Origin"]

        // CORS only hides the response from other origins. Requests without CORS have no origin.
        return if (origin == frame.configuration.allowedOrigin)
            rpcHandler.handle(request.url.normalizedPath)
        else
            WebResourceResponses.BadRequest()
    }

    private fun handleUserDirective(url: Uri): WebResourceResponse {
        if (frame.configuration.pathHandlers.isEmpty()) return WebResourceResponses.NotFound("No path handlers registered.")

        val segments = url.pathSegments
        val path = "/${segments.drop(1).joinToString("/")}"
        val handlerPath = "$path/"
        val directivePath = if (handlerPath in frame.configuration.pathHandlers) handlerPath else path
        val directiveUrl = url.buildUpon()
            .path(directivePath)
            .build()

        return frame.assetLoader.shouldInterceptRequest(directiveUrl)
            ?: WebResourceResponses.NotFound("No path handler found for URL: $url.")
    }

    private fun allowSkipping(request: WebResourceRequest, response: WebResourceResponse) {
        // 0 is a response without a status, which the web view treats as 200.
        if (response.statusCode != 0 && response.statusCode != 200) return

        val range = headersOf(request.requestHeaders)["Range"] ?: return
        val start = range.removeSurrounding("bytes=", "-").toIntOrNull() ?: return
        val size = response.data?.available() ?: return
        if (start !in 0 until size) return

        // The web view skips to the start itself, so the data must stay the whole file.
        response.setStatusCodeAndReasonPhrase(206, "Partial Content")
        response.responseHeaders = headersOf(
            response.responseHeaders,
            mapOf("Content-Range" to "bytes $start-${size - 1}/$size")
        )
    }
}
