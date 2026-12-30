package com.peregrinejs

import android.util.Log
import com.peregrinejs.ext.*
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.*
import kotlinx.coroutines.job
import kotlinx.coroutines.launch
import kotlinx.coroutines.plus
import kotlinx.serialization.*
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.encodeToJsonElement

internal class RPCConnection(private val page: Page, id: String) {
    // As a child of the page's job, this keeps the connection alive until one of them ends.
    private val job = SupervisorJob(page.scope.coroutineContext.job)
    private val subscriptions = mutableMapOf<String, Job>()
    private val channel = MessageChannelConnection(
        webView = page.webView,
        id = id,
        url = page.frame.configuration.appUrl,
        didReceiveMessage = ::receiveWebMessage
    )

    val isActive: Boolean
        get() = job.isActive

    init {
        job.invokeOnCompletion { channel.close() }
    }

    fun end() = job.cancel()

    private fun subscribe(id: String, name: String) {
        subscriptions[id] = (page.scope + job).launch {
            page.frames
                .map { it.configuration.observables[name] }
                // A new frame often has the same observable, which must not start again.
                .distinctUntilChanged()
                .collectLatest { observable ->
                    sendEvents(id, name, observable)
                    this@launch.cancel()
                }
        }
    }

    private suspend fun sendEvents(id: String, name: String, observable: RemoteObservable?) {
        if (observable == null) {
            val error = CallError("Observable not found: '$name'", "PEREGRINE_UNKNOWN_OBSERVABLE")
            sendEvent(id, MessageStatus.ERROR, PeregrineJson.encodeToJsonElement(error))
            return
        }

        observable
            .cancellable() // not every flow stops by itself when its collector is cancelled
            .onEach { event -> sendEvent(id, MessageStatus.NEXT, event.serialize()) }
            .onCompletion { e -> if (e == null) sendEvent(id, MessageStatus.DONE, JsonNull) }
            .catch { e ->
                Log.e("Peregrine", "Observable '$name' failed", e)
                val error = CallError(e.message ?: "Error", code = null)
                sendEvent(id, MessageStatus.ERROR, PeregrineJson.encodeToJsonElement(error))
            }
            .collect()
    }

    private fun sendEvent(id: String, status: MessageStatus, data: JsonElement) {
        send(Message(MessageType.EVENT, id, status, data))
    }

    private fun send(message: Message) {
        val json = PeregrineJson.encodeToString(message.serialize())
        page.post { if (isActive) channel.send(json) }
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
            "disconnect" -> end()
            else -> invoke(id, json)
        }
    }

    private fun invoke(id: String, json: JsonObject) {
        val request = Request.deserialize(json)

        if (request == null) {
            val error = CallError("Received a malformed request.", code = null)
            send(Message(MessageType.RESPONSE, id, MessageStatus.ERROR, PeregrineJson.encodeToJsonElement(error)))
            return
        }

        val function = page.frame.configuration.functions[request.function]

        val call = Call(request, didRespond = ::send)

        if (function == null) {
            call.fail(
                "Remote function not found: '${request.function}'",
                "PEREGRINE_UNKNOWN_FUNCTION"
            )
        } else {
            page.scope.launch {
                try {
                    function(call)
                } catch (e: Throwable) {
                    Log.e("Peregrine", "Function '${request.function}' failed", e)
                    call.fail(e.message ?: "Error")
                }
            }
        }
    }

    private fun parseJsonObject(message: String): JsonObject? =
        try {
            PeregrineJson.parseToJsonElement(message) as? JsonObject
        } catch (e: SerializationException) {
            null
        } catch (e: StackOverflowError) {
            null // nested too deeply
        }
}
