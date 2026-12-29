package com.peregrinejs

import android.content.res.AssetManager
import com.peregrinejs.ext.*
import java.io.InputStream

internal class AssetLoader(private val assets: AssetManager) : FileLoader {
    override fun open(path: Path): InputStream {
        return assets.open(path.trimStart('/'), AssetManager.ACCESS_STREAMING)
    }

    override fun guessMimeType(path: Path): String = MimeTypes.forExtension(path.extension)
}
