package com.peregrinejs

import kotlinx.serialization.json.*

internal enum class ResponseStatus {
    SUCCESS, ERROR, NEXT, DONE
}

internal enum class ResponseType {
    RESPONSE, EVENT
}

internal data class Response(
    val id: String,
    val status: ResponseStatus,
    val data: JsonElement,
    val type: ResponseType = ResponseType.RESPONSE,
) {
    fun serialize(): JsonObject {
        val dataKey = when (status) {
            ResponseStatus.ERROR -> "error"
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
