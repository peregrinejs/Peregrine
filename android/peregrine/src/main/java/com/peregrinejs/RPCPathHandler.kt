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
    private val subscriptions = mutableMapOf<String, Job>()

    private val defaultHeaders = mapOf(
        "Access-Control-Allow-Origin" to frame.configuration.allowedOrigin,
        "Cache-Control" to "no-cache",
        "Server" to "Peregrine",
    )

    override fun handle(path: Path): WebResourceResponse {
        val operation = path.segments.getOrNull(1)

        return when (operation) {
            "connect" -> handleConnect()
            else -> WebResourceResponses.BadRequest(headers = defaultHeaders)
        }
    }

    private fun handleConnect(): WebResourceResponse {
        for (observableName in frame.configuration.observables.keys) {
            require(observableName.endsWith('$')) { "Observable names must end with a dollar sign ($)" }
        }

        // Requests arrive on background threads and can overlap. Events are sent on the main
        // thread, so replacing the connection there means that none is sent halfway through.
        frame.webView.post(::replaceConnection)

        return WebResourceResponses.OK(headers = defaultHeaders)
    }

    private fun replaceConnection() {
        subscriptions.values.forEach(Job::cancel)
        subscriptions.clear()
        connection?.close()
        connection = MessageChannelConnection(
            webView = frame.webView,
            url = frame.configuration.appUrl,
            didReceiveMessage = ::receiveWebMessage
        )
    }

    private fun subscribe(id: String, name: String) {
        val observable = frame.configuration.observables[name]

        if (observable == null) {
            val error = CallError("Observable not found: '$name'", "PEREGRINE_UNKNOWN_OBSERVABLE")
            sendEvent(id, MessageStatus.ERROR, Json.encodeToJsonElement(error))
            return
        }

        subscriptions[id] = observable
            .cancellable() // not every flow stops by itself when its collector is cancelled
            .onEach { event -> sendEvent(id, MessageStatus.NEXT, event.serialize()) }
            .onCompletion { e -> if (e == null) sendEvent(id, MessageStatus.DONE, JsonNull) }
            .catch { e ->
                Log.e("Peregrine", "Observable '$name' failed", e)
                val error = CallError(e.message ?: "Error", code = null)
                sendEvent(id, MessageStatus.ERROR, Json.encodeToJsonElement(error))
            }
            .launchIn(frame.scope)
    }

    private fun sendEvent(id: String, status: MessageStatus, data: JsonElement) {
        send(Message(MessageType.EVENT, id, status, data))
    }

    private fun send(message: Message) {
        val json = Json.encodeToString(message.serialize())

        // Functions can respond on any thread. Reading the connection on the main thread means
        // that it is never one that was closed.
        frame.webView.post { connection?.send(json) }
    }

    private fun receiveWebMessage(message: String?) {
        val json = message?.let(::parseJsonObject)
        val id = json?.let(Request::deserializeId)

        if (json == null || id == null) {
            Log.w("Peregrine", "Ignored a malformed message from the page")
            return
        }

        when (json.string("type")) {
            "subscribe" -> subscribe(id, json.string("observable").orEmpty())
            "unsubscribe" -> subscriptions.remove(id)?.cancel()
            else -> invoke(id, json)
        }
    }

    private fun invoke(id: String, json: JsonObject) {
        val request = Request.deserialize(json)

        if (request == null) {
            val error = CallError("Received a malformed request.", code = null)
            send(Message(MessageType.RESPONSE, id, MessageStatus.ERROR, Json.encodeToJsonElement(error)))
            return
        }

        val function = frame.configuration.functions[request.function]

        val call = Call(request, didRespond = ::send)

        if (function == null) {
            call.fail(
                "Remote function not found: '${request.function}'",
                "PEREGRINE_UNKNOWN_FUNCTION"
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
}
