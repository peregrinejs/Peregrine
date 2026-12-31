package com.peregrinejs

import kotlinx.serialization.DeserializationStrategy
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.SerializationException
import kotlinx.serialization.builtins.serializer
import kotlinx.serialization.descriptors.SerialDescriptor
import kotlinx.serialization.descriptors.StructureKind
import kotlinx.serialization.encoding.CompositeDecoder
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.json.JsonDecoder
import kotlinx.serialization.json.JsonPrimitive

/** Reads JSON like [decoder], but does not read text as a number. */
@OptIn(ExperimentalSerializationApi::class)
internal class StrictJsonDecoder(private val decoder: JsonDecoder) : JsonDecoder by decoder {
    private companion object {
        val unsignedNumbers = setOf(
            UByte.serializer().descriptor,
            UShort.serializer().descriptor,
            UInt.serializer().descriptor,
            ULong.serializer().descriptor,
        )
    }

    override fun decodeByte() = number(decoder::decodeByte)
    override fun decodeShort() = number(decoder::decodeShort)
    override fun decodeInt() = number(decoder::decodeInt)
    override fun decodeLong() = number(decoder::decodeLong)
    override fun decodeFloat() = number(decoder::decodeFloat)
    override fun decodeDouble() = number(decoder::decodeDouble)

    override fun decodeByteElement(descriptor: SerialDescriptor, index: Int) =
        decodeSerializableElement(descriptor, index, Byte.serializer())

    override fun decodeShortElement(descriptor: SerialDescriptor, index: Int) =
        decodeSerializableElement(descriptor, index, Short.serializer())

    override fun decodeIntElement(descriptor: SerialDescriptor, index: Int) =
        decodeSerializableElement(descriptor, index, Int.serializer())

    override fun decodeLongElement(descriptor: SerialDescriptor, index: Int) =
        decodeSerializableElement(descriptor, index, Long.serializer())

    override fun decodeFloatElement(descriptor: SerialDescriptor, index: Int) =
        decodeSerializableElement(descriptor, index, Float.serializer())

    override fun decodeDoubleElement(descriptor: SerialDescriptor, index: Int) =
        decodeSerializableElement(descriptor, index, Double.serializer())

    override fun beginStructure(descriptor: SerialDescriptor): CompositeDecoder =
        strict(decoder.beginStructure(descriptor))

    override fun decodeInline(descriptor: SerialDescriptor): Decoder =
        if (descriptor in unsignedNumbers) {
            number { decoder.decodeInline(descriptor) }
        } else {
            strict(decoder.decodeInline(descriptor))
        }

    override fun decodeInlineElement(descriptor: SerialDescriptor, index: Int): Decoder =
        strict(decoder.decodeInlineElement(descriptor, index))

    override fun <T> decodeSerializableValue(deserializer: DeserializationStrategy<T>): T =
        decoder.decodeSerializableValue(StrictDeserializationStrategy(deserializer))

    override fun <T> decodeSerializableElement(
        descriptor: SerialDescriptor,
        index: Int,
        deserializer: DeserializationStrategy<T>,
        previousValue: T?,
    ): T {
        val isMapKey = descriptor.kind == StructureKind.MAP && index % 2 == 0
        val strategy = if (isMapKey) deserializer else StrictDeserializationStrategy(deserializer)

        return decoder.decodeSerializableElement(descriptor, index, strategy, previousValue)
    }

    override fun <T : Any> decodeNullableSerializableElement(
        descriptor: SerialDescriptor,
        index: Int,
        deserializer: DeserializationStrategy<T?>,
        previousValue: T?,
    ): T? = decoder.decodeNullableSerializableElement(
        descriptor,
        index,
        StrictDeserializationStrategy(deserializer),
        previousValue,
    )

    private fun <T> number(decode: () -> T): T {
        val element = decoder.decodeJsonElement()

        if (element is JsonPrimitive && element.isString) {
            throw SerializationException("Expected a number but found text.")
        }

        return decode()
    }

    private fun <D : Any> strict(decoder: D): D {
        @Suppress("UNCHECKED_CAST")
        return if (decoder is JsonDecoder) StrictJsonDecoder(decoder) as D else decoder
    }
}
