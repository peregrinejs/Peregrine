package com.peregrinejs

import com.peregrinejs.ext.string
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.serializer

class Request internal constructor(
    internal val id: String,
    internal val function: String,
    private val sentData: JsonElement?,
) {
    internal companion object {
        /** Returns null if the request is malformed. */
        internal fun deserialize(element: JsonObject): Request? {
            return Request(
                id = deserializeId(element) ?: return null,
                function = element.string("function") ?: return null,
                sentData = element["data"],
            )
        }

        /** Returns null if there is no ID that a response could refer to. */
        internal fun deserializeId(element: JsonObject): String? =
            element.string("id")?.ifEmpty { null }
    }

    val data: JsonElement
        get() = sentData ?: JsonNull

    /** Null if the call has no data. */
    val text: String?
        get() = when (sentData) {
            null -> null
            is JsonPrimitive -> sentData.content
            else -> sentData.toString()
        }

    inline fun <reified T> json(): T {
        val strategy = StrictDeserializationStrategy(PeregrineJson.serializersModule.serializer<T>())

        return PeregrineJson.decodeFromJsonElement(strategy, data)
    }
}
