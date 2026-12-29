package com.peregrinejs

import java.net.URLConnection

internal object MimeTypes {
    private const val DEFAULT = "application/octet-stream"

    /**
     * What the system knows depends on the Android version. Keep the list equal to
     * `MimeType+init+forExtension.swift`.
     */
    private val webTypes = mapOf(
        ".html" to "text/html",
        ".htm" to "text/html",
        ".css" to "text/css",
        ".js" to "text/javascript",
        ".mjs" to "text/javascript",
        ".json" to "application/json",
        ".map" to "application/json",
        ".webmanifest" to "application/manifest+json",
        ".svg" to "image/svg+xml",
        ".txt" to "text/plain",
        ".xml" to "application/xml",
        ".vtt" to "text/vtt",
        ".wasm" to "application/wasm",
        ".woff" to "font/woff",
        ".woff2" to "font/woff2",
        ".ttf" to "font/ttf",
        ".otf" to "font/otf",
        ".png" to "image/png",
        ".jpg" to "image/jpeg",
        ".jpeg" to "image/jpeg",
        ".gif" to "image/gif",
        ".webp" to "image/webp",
        ".avif" to "image/avif",
        ".ico" to "image/x-icon",
        ".mp4" to "video/mp4",
        ".webm" to "video/webm",
        ".mp3" to "audio/mpeg",
        ".m4a" to "audio/mp4",
        ".wav" to "audio/wav",
        ".ogg" to "audio/ogg",
        ".pdf" to "application/pdf",
    )

    /** @param extension The extension of a file, with the dot. */
    fun forExtension(extension: String): String =
        webTypes[extension.lowercase()]
            // This expects a URL, and some Android versions crash if a name has `#` before the extension.
            ?: URLConnection.guessContentTypeFromName(extension)
            ?: DEFAULT
}
