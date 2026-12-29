package com.peregrinejs

import org.junit.Assert.assertEquals
import org.junit.Test

class HeadersOfTest {
    @Test
    fun `finds a header in any case`() {
        assertEquals("bytes=0-", headersOf(mapOf("range" to "bytes=0-"))["Range"])
        assertEquals(null, headersOf(null)["Range"])
    }

    @Test
    fun `replaces the same name in any case`() {
        val headers = headersOf(
            mapOf("ETag" to "1", "Cache-Control" to "no-cache"),
            null,
            mapOf("cache-control" to "no-store", "CACHE-CONTROL" to "max-age=60"),
        )

        assertEquals(setOf("1", "max-age=60"), headers.values.toSet())
        assertEquals(2, headers.size)
        assertEquals("max-age=60", headers["Cache-Control"])
    }
}
