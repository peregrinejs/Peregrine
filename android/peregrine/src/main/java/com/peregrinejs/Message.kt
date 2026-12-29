package com.peregrinejs

import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

internal enum class MessageStatus {
    SUCCESS, ERROR, NEXT, DONE
}

internal enum class MessageType {
    RESPONSE, EVENT
}

internal data class Message(
    val type: MessageType,
    val id: String,
    val status: MessageStatus,
    val data: JsonElement,
) {
    fun serialize(): JsonObject {
        val dataKey = when (status) {
            MessageStatus.ERROR -> "error"
            else -> "data"
        }

        return buildJsonObject {
            put("type", type.name.lowercase())
            put("id", id)
            put("status", status.name.lowercase())
            put(dataKey, data)
        }
    }
}
