package com.peregrinejs

import android.util.Log
import android.webkit.WebResourceResponse
import androidx.webkit.WebViewAssetLoader
import com.peregrinejs.ext.*
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.*
import kotlinx.coroutines.launch
import kotlinx.serialization.*
import kotlinx.serialization.json.*

internal class RPCPathHandler(private val frame: WebFrame) : WebViewAssetLoader.PathHandler {
    private var connection: MessageChannelConnection? = null
    private var collectors: List<Job> = emptyList()

    private val defaultHeaders = mapOf(
        "Access-Control-Allow-Origin" to frame.configuration.allowedOrigin,
        "Cache-Control" to "no-cache",
        "Server" to "Peregrine",
    )

    override fun handle(path: Path): WebResourceResponse {
        val operation = path.segments.getOrNull(1)

        return when (operation) {
            "subscribe" -> handleSubscribe()
            else -> WebResourceResponses.BadRequest(headers = defaultHeaders)
        }
    }

    private fun handleSubscribe(): WebResourceResponse {
        for (observableName in frame.configuration.observables.keys) {
            require(observableName.endsWith('$')) { "Observable names must end with a dollar sign ($)" }
        }

        // Requests arrive on background threads and can overlap. Events are sent on the main
        // thread, so replacing the connection there means that none is sent halfway through.
        frame.webView.post(::replaceConnection)

        return WebResourceResponses.OK(headers = defaultHeaders)
    }

    private fun replaceConnection() {
        collectors.forEach(Job::cancel)
        connection?.close()
        connection = MessageChannelConnection(
            webView = frame.webView,
            url = frame.configuration.appUrl,
            didReceiveMessage = ::receiveWebMessage
        )

        collectors = frame.configuration.observables.map { (observableName, observable) ->
            observable
                .cancellable() // not every flow stops by itself when its collector is cancelled
                .onEach { event -> handleEvent(observableName, event) }
                .launchIn(frame.scope)
        }
    }

    private fun handleEvent(observable: String, event: Event) {
        val message = buildJsonObject {
            put("observable", observable)
            put("data", event.serialize())
        }

        connection?.send(Json.encodeToString(message))
    }

    private fun receiveWebMessage(message: String?) {
        val json = message?.let(::parseJsonObject)
        val request = json?.let(Request::deserialize)

        if (request == null) {
            handleMalformedMessage(id = json?.let(Request::deserializeId))
            return
        }

        val function = frame.configuration.functions[request.function]

        val call = Call(
            request,
            didRespond = { response ->
                connection?.send(Json.encodeToString(response.serialize()))
            }
        )

        if (function == null) {
            call.fail(
                "Remote function not found: '${request.function}'",
                "REMOTE_FUNCTION_NOT_FOUND"
            )
        } else {
            frame.scope.launch {
                function(call)
            }
        }
    }

    private fun parseJsonObject(message: String): JsonObject? =
        try {
            Json.parseToJsonElement(message) as? JsonObject
        } catch (e: SerializationException) {
            null
        } catch (e: StackOverflowError) {
            null // nested too deeply
        }

    private fun handleMalformedMessage(id: String?) {
        if (id == null) {
            Log.w("Peregrine", "Ignored a malformed message from the page")
            return
        }

        val response = Response(
            id = id,
            status = ResponseStatus.ERROR,
            data = Json.encodeToJsonElement(CallError("Received a malformed request.", code = null)),
        )

        connection?.send(Json.encodeToString(response.serialize()))
    }
}
