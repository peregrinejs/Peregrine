package com.peregrinejs

import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.encodeToJsonElement

class Call internal constructor(
    val request: Request,
    internal val didRespond: (message: Message) -> Unit
) {
    fun respond() {
        respond(JsonNull)
    }

    fun respond(text: String) {
        respond(PeregrineJson.encodeToJsonElement(text))
    }

    inline fun <reified T> respond(json: T) {
        respond(PeregrineJson.encodeToJsonElement(json))
    }

    fun respond(data: JsonElement) {
        val message = Message(
            type = MessageType.RESPONSE,
            id = request.id,
            status = MessageStatus.SUCCESS,
            data = data,
        )

        respond(message)
    }

    fun fail(message: String = "Error", code: String? = null) {
        fail(CallError(message, code))
    }

    private fun respond(message: Message) {
        didRespond(message)
    }

    private fun fail(error: CallError) {
        val message = Message(
            type = MessageType.RESPONSE,
            id = request.id,
            status = MessageStatus.ERROR,
            data = PeregrineJson.encodeToJsonElement(error),
        )

        respond(message)
    }
}
