package com.peregrinejs

import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment

@RunWith(RobolectricTestRunner::class)
class AssetLoaderTest {
    private val loader = AssetLoader(RuntimeEnvironment.getApplication().assets)

    @Test
    fun `web files have the type that browsers expect`() {
        for ((extension, type) in mapOf(
            "html" to "text/html",
            "htm" to "text/html",
            "css" to "text/css",
            "js" to "text/javascript",
            "mjs" to "text/javascript",
            "json" to "application/json",
            "map" to "application/json",
            "webmanifest" to "application/manifest+json",
            "svg" to "image/svg+xml",
            "txt" to "text/plain",
            "xml" to "application/xml",
            "vtt" to "text/vtt",
            "wasm" to "application/wasm",
            "woff" to "font/woff",
            "woff2" to "font/woff2",
            "ttf" to "font/ttf",
            "otf" to "font/otf",
            "png" to "image/png",
            "jpg" to "image/jpeg",
            "jpeg" to "image/jpeg",
            "gif" to "image/gif",
            "webp" to "image/webp",
            "avif" to "image/avif",
            "ico" to "image/x-icon",
            "mp4" to "video/mp4",
            "webm" to "video/webm",
            "mp3" to "audio/mpeg",
            "m4a" to "audio/mp4",
            "wav" to "audio/wav",
            "ogg" to "audio/ogg",
            "pdf" to "application/pdf",
            "HTML" to "text/html",
        )) {
            assertEquals(extension, type, loader.guessMimeType("/www/file.$extension"))
        }
    }

    @Test
    fun `files of unknown type are binary`() {
        assertEquals("application/octet-stream", loader.guessMimeType("/www/file.peregrine-unknown"))
        assertEquals("application/octet-stream", loader.guessMimeType("/www/file"))
    }
}
