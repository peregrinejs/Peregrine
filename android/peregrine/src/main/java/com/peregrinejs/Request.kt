package com.peregrinejs

import kotlinx.serialization.json.*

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

        private fun JsonObject.string(key: String): String? =
            (this[key] as? JsonPrimitive)?.takeIf { it.isString }?.content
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
        return Json.decodeFromJsonElement(data)
    }
}
