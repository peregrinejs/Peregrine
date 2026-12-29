package com.peregrinejs

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.ContentResolver
import android.content.Intent
import android.net.Uri
import android.webkit.MimeTypeMap
import android.webkit.ValueCallback
import android.webkit.WebChromeClient.FileChooserParams
import androidx.activity.result.ActivityResult
import androidx.activity.result.ActivityResultCaller
import androidx.activity.result.contract.ActivityResultContracts.StartActivityForResult

/** The system's file picker for `<input type="file">`. */
internal class FileChooser(caller: ActivityResultCaller) {
    private var callback: ValueCallback<Array<Uri>>? = null

    private val launcher = caller.registerForActivityResult(StartActivityForResult()) { result ->
        answer(result.uris)
    }

    fun show(params: FileChooserParams, callback: ValueCallback<Array<Uri>>) {
        cancel()
        this.callback = callback

        try {
            launcher.launch(params.intent)
        } catch (e: ActivityNotFoundException) {
            cancel()
        }
    }

    fun cancel() = answer(null)

    // The web view ignores every later click on the input until its callback is called.
    private fun answer(uris: Array<Uri>?) {
        val callback = callback
        this.callback = null
        callback?.onReceiveValue(uris)
    }
}

private val FileChooserParams.intent: Intent
    get() {
        val types = acceptTypes.filter { it.isNotBlank() }.map { it.trim().mimeType }.distinct()
        // A type that Android does not know cannot be filtered for.
        val known = types.filterNotNull().takeIf { it.size == types.size }.orEmpty()

        return Intent(Intent.ACTION_GET_CONTENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = known.singleOrNull() ?: "*/*"
            if (known.size > 1) putExtra(Intent.EXTRA_MIME_TYPES, known.toTypedArray())
            putExtra(Intent.EXTRA_ALLOW_MULTIPLE, mode == FileChooserParams.MODE_OPEN_MULTIPLE)
        }
    }

/** The MIME type for a value of the `accept` attribute, which is a type or an extension. */
private val String.mimeType: String?
    get() =
        if (startsWith("."))
            MimeTypeMap.getSingleton().getMimeTypeFromExtension(drop(1).lowercase())
        else
            this

private val ActivityResult.uris: Array<Uri>?
    get() {
        val intent = data?.takeIf { resultCode == Activity.RESULT_OK } ?: return null
        val clip = intent.clipData
        val uris = if (clip != null) List(clip.itemCount) { clip.getItemAt(it).uri } else listOf(intent.data)

        // The answer comes from another app, and a `file:` URI could name a private file of this app.
        return uris.filterNotNull()
            .filter { it.scheme == ContentResolver.SCHEME_CONTENT }
            .takeIf { it.isNotEmpty() }
            ?.toTypedArray()
    }
