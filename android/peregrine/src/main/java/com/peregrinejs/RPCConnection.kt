package com.peregrinejs

import android.util.Log
import com.peregrinejs.ext.*
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.*
import kotlinx.coroutines.job
import kotlinx.coroutines.launch
import kotlinx.coroutines.plus
import kotlinx.serialization.*
import kotlinx.serialization.json.*

/**
 * The connection of one web client, with its subscriptions.
 *
 * It ends when the client disconnects or the view is destroyed. Until then, the job of the view
 * keeps it alive.
 */
internal class RPCConnection(private val frame: WebFrame, id: String) {
    private val job = SupervisorJob(frame.scope.coroutineContext.job)
    private val subscriptions = mutableMapOf<String, Job>()
    private val channel = MessageChannelConnection(
        webView = frame.webView,
        id = id,
        url = frame.configuration.appUrl,
        didReceiveMessage = ::receiveWebMessage
    )

    init {
        job.invokeOnCompletion { channel.close() }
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
            .launchIn(frame.scope + job)
    }

    private fun sendEvent(id: String, status: MessageStatus, data: JsonElement) {
        send(Message(MessageType.EVENT, id, status, data))
    }

    private fun send(message: Message) {
        val json = Json.encodeToString(message.serialize())
        frame.webView.post { if (job.isActive) channel.send(json) }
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
            "disconnect" -> job.cancel()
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
