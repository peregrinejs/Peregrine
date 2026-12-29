package com.peregrinejs

import android.content.res.AssetManager
import com.peregrinejs.ext.*
import java.io.InputStream
import java.net.URLConnection

internal class AssetLoader(private val assets: AssetManager) : FileLoader {
    companion object {
        const val DEFAULT_MIME_TYPE = "application/octet-stream"
    }

    override fun open(path: Path): InputStream {
        return assets.open(path.trimStart('/'), AssetManager.ACCESS_STREAMING)
    }

    override fun guessMimeType(path: Path): String {
        return when (path.extension) {
            ".js", ".mjs" -> "text/javascript"
            ".wasm" -> "application/wasm"
            // This expects a URL, and some Android versions crash if a name has `#` before the extension.
            else -> URLConnection.guessContentTypeFromName(path.extension) ?: DEFAULT_MIME_TYPE
        }
    }
}
