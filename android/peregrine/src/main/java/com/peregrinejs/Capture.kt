package com.peregrinejs

import android.content.ClipData
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.MediaStore
import androidx.core.content.FileProvider
import java.io.File
import java.util.UUID

internal class Capture(context: Context) {
    private val file = File(context.captures.apply { mkdirs() }, "${UUID.randomUUID()}.jpg")

    val uri: Uri = FileProvider.getUriForFile(context, context.capturesAuthority, file)

    val camera: Intent = Intent(MediaStore.ACTION_IMAGE_CAPTURE).apply {
        putExtra(MediaStore.EXTRA_OUTPUT, uri)
        clipData = ClipData.newRawUri(null, uri)
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
    }

    val isTaken: Boolean
        get() = file.length() > 0

    fun delete() {
        file.delete()
    }
}
