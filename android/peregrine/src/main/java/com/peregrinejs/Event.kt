package com.peregrinejs

import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.encodeToJsonElement

@Suppress("FunctionName")
inline fun <reified T> Event(json: T) = Event(PeregrineJson.encodeToJsonElement(json))

class Event(val data: JsonElement) {
    internal fun serialize(): JsonElement {
        return data
    }
}
