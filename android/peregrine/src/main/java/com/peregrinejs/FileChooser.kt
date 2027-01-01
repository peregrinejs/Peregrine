package com.peregrinejs

import android.Manifest
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.ContentResolver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.MediaStore
import android.webkit.MimeTypeMap
import android.webkit.ValueCallback
import android.webkit.WebChromeClient.FileChooserParams
import androidx.activity.result.ActivityResult
import androidx.activity.result.contract.ActivityResultContracts.RequestPermission
import androidx.activity.result.contract.ActivityResultContracts.StartActivityForResult
import androidx.core.content.ContextCompat
import androidx.fragment.app.Fragment

internal class FileChooser(private val fragment: Fragment) {
    private var callback: ValueCallback<Array<Uri>>? = null
    private var capture: Capture? = null
    private var cameras = emptyList<Intent>()
    private var waitingForPermission: FileChooserParams? = null

    private val launcher = fragment.registerForActivityResult(StartActivityForResult()) { result ->
        val photo = capture?.takeIf { it.isTaken && result.resultCode == Activity.RESULT_OK }

        answer(result.picked(fragment.requireContext()).ifEmpty { listOfNotNull(photo?.uri) })
    }

    private val permission = fragment.registerForActivityResult(RequestPermission()) { isGranted ->
        val params = waitingForPermission ?: return@registerForActivityResult

        waitingForPermission = null
        if (!isGranted) cameras = emptyList()
        open(params)
    }

    fun show(params: FileChooserParams, callback: ValueCallback<Array<Uri>>) {
        val context = fragment.requireContext()

        cancel()
        this.callback = callback
        capture = if (params.accepts("image")) Capture(context) else null
        // A camera app keeps a video itself, and says where. Not every one can write it to a given file.
        cameras = listOfNotNull(
            capture?.camera,
            if (params.accepts("video")) Intent(MediaStore.ACTION_VIDEO_CAPTURE) else null,
        )

        if (cameras.isNotEmpty() && context.mustAskForCamera) {
            waitingForPermission = params
            permission.launch(Manifest.permission.CAMERA)
        } else {
            open(params)
        }
    }

    fun cancel() {
        waitingForPermission = null
        answer(emptyList())
    }

    private fun open(params: FileChooserParams) {
        val camera = cameras.firstOrNull().takeIf { params.isCaptureEnabled }
        val picker = if (cameras.isEmpty()) {
            params.picker
        } else {
            Intent.createChooser(params.picker, null).putExtra(Intent.EXTRA_INITIAL_INTENTS, cameras.toTypedArray())
        }

        for (intent in listOfNotNull(camera, picker)) {
            try {
                launcher.launch(intent)
                return
            } catch (e: ActivityNotFoundException) {
                continue
            }
        }

        cancel()
    }

    private fun answer(uris: List<Uri>) {
        val callback = callback

        capture?.takeUnless { it.uri in uris }?.delete()
        capture = null
        cameras = emptyList()
        this.callback = null
        callback?.onReceiveValue(uris.takeIf { it.isNotEmpty() }?.toTypedArray())
    }
}

private val FileChooserParams.types: List<String?>
    get() = acceptTypes.filter { it.isNotBlank() }.map { it.trim().mimeType }.distinct()

private fun FileChooserParams.accepts(kind: String): Boolean =
    types.isEmpty() || types.any { it == "*/*" || it?.startsWith("$kind/") == true }

private val FileChooserParams.picker: Intent
    get() {
        val known = types.filterNotNull().takeIf { it.size == types.size }.orEmpty()

        return Intent(Intent.ACTION_GET_CONTENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = known.singleOrNull() ?: "*/*"
            if (known.size > 1) putExtra(Intent.EXTRA_MIME_TYPES, known.toTypedArray())
            putExtra(Intent.EXTRA_ALLOW_MULTIPLE, mode == FileChooserParams.MODE_OPEN_MULTIPLE)
        }
    }

private val String.mimeType: String?
    get() =
        if (startsWith(".")) {
            MimeTypeMap.getSingleton().getMimeTypeFromExtension(drop(1).lowercase())
        } else {
            this
        }

private fun ActivityResult.picked(context: Context): List<Uri> {
    val intent = data?.takeIf { resultCode == Activity.RESULT_OK } ?: return emptyList()
    val clip = intent.clipData
    val uris = if (clip != null) List(clip.itemCount) { clip.getItemAt(it).uri } else listOf(intent.data)

    // The answer comes from another app, and the page reads what it names as this app: a `file:` URI or a
    // provider of this app could give it a private file.
    return uris.filterNotNull().filter { it.scheme == ContentResolver.SCHEME_CONTENT && !context.provides(it) }
}

private fun Context.provides(uri: Uri): Boolean {
    // The system opens `0@authority` as `authority`: the number names the user of the device.
    val authority = uri.authority.orEmpty().substringAfterLast('@')

    return packageManager.resolveContentProvider(authority, 0)?.packageName == packageName
}

private val Context.mustAskForCamera: Boolean
    get() {
        val declared = packageManager.getPackageInfo(packageName, PackageManager.GET_PERMISSIONS).requestedPermissions
        val isGranted = ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) ==
            PackageManager.PERMISSION_GRANTED

        // The system refuses to open the camera for an app that declares the permission and does not have it.
        return declared.orEmpty().contains(Manifest.permission.CAMERA) && !isGranted
    }
