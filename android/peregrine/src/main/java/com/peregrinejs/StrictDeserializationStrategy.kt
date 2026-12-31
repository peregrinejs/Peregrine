package com.peregrinejs

import kotlinx.serialization.DeserializationStrategy
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.InternalSerializationApi
import kotlinx.serialization.SerializationException
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.internal.AbstractPolymorphicSerializer
import kotlinx.serialization.json.JsonClassDiscriminator
import kotlinx.serialization.json.JsonDecoder
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull

/** Reads JSON like [strategy], but does not read text as a number or boolean. */
@PublishedApi
internal class StrictDeserializationStrategy<T>(
    private val strategy: DeserializationStrategy<T>,
) : DeserializationStrategy<T> {
    override val descriptor get() = strategy.descriptor

    @OptIn(ExperimentalSerializationApi::class, InternalSerializationApi::class)
    override fun deserialize(decoder: Decoder): T {
        if (decoder !is JsonDecoder) return strategy.deserialize(decoder)
        if (strategy !is AbstractPolymorphicSerializer<*>) return strategy.deserialize(StrictJsonDecoder(decoder))

        val discriminator = descriptor.annotations.filterIsInstance<JsonClassDiscriminator>().firstOrNull()?.discriminator
            ?: decoder.json.configuration.classDiscriminator
        val element = decoder.decodeJsonElement()
        val type = ((element as? JsonObject)?.get(discriminator) as? JsonPrimitive)?.contentOrNull
            ?: throw SerializationException("Expected an object with the field '$discriminator'.")
        val actual = strategy.findPolymorphicSerializerOrNull(decoder, type)
            ?: throw SerializationException("Unknown type '$type'.")

        @Suppress("UNCHECKED_CAST")
        return decoder.json.decodeFromJsonElement(StrictDeserializationStrategy(actual as DeserializationStrategy<T>), element)
    }
}
