package com.peregrinejs

import android.Manifest
import android.app.Activity
import android.content.ClipData
import android.content.ComponentName
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.content.pm.ProviderInfo
import android.net.Uri
import android.provider.MediaStore
import android.webkit.MimeTypeMap
import android.webkit.WebChromeClient.FileChooserParams
import androidx.core.content.FileProvider
import androidx.fragment.app.Fragment
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import java.io.File

@RunWith(RobolectricTestRunner::class)
class FileInputTest {
    private val app = TestApp()
    private val file = Uri.parse("content://files/1")
    private val otherFile = Uri.parse("content://files/2")
    private val answers = mutableListOf<List<Uri>?>()
    private val context = RuntimeEnvironment.getApplication()
    private val captures = File(context.cacheDir, "peregrine/captures")
    private val permissionRequest = "android.content.pm.action.REQUEST_PERMISSIONS"

    @Before
    fun forgetCacheFolder() {
        // Robolectric gives each test its own cache folder, and FileProvider remembers the first one.
        val cache = FileProvider::class.java.getDeclaredField("sCache").apply { isAccessible = true }
        (cache.get(null) as MutableMap<*, *>).clear()
    }

    private val Intent.picker: Intent
        get() = if (action == Intent.ACTION_CHOOSER) getParcelableExtra(Intent.EXTRA_INTENT)!! else this

    private val Intent.cameras: List<Intent>
        get() = getParcelableArrayExtra(Intent.EXTRA_INITIAL_INTENTS).orEmpty().map { it as Intent }

    private val Intent.capture: Uri
        get() = getParcelableExtra(MediaStore.EXTRA_OUTPUT)!!

    private val Uri.file: File
        get() = File(captures, pathSegments.drop(1).joinToString("/"))

    private fun declareCamera() {
        shadowOf(context.packageManager).getInternalMutablePackageInfo(context.packageName).requestedPermissions =
            arrayOf(Manifest.permission.CAMERA)
    }

    private fun answerPermission(result: Int) {
        val request = shadowOf(app.controller.get()).lastRequestedPermission

        assertArrayEquals(arrayOf(Manifest.permission.CAMERA), request.requestedPermissions)
        app.controller.get().onRequestPermissionsResult(request.requestCode, request.requestedPermissions, intArrayOf(result))
    }

    private fun tap(
        mode: Int = FileChooserParams.MODE_OPEN,
        accept: List<String> = listOf(""),
        isCaptureEnabled: Boolean = false,
    ): Intent? {
        val isHandled = shadowOf(app.webView).webChromeClient.onShowFileChooser(
            app.webView,
            { uris -> answers += uris?.toList() },
            TestFileChooserParams(mode, accept, isCaptureEnabled),
        )
        assertTrue(isHandled)

        return shadowOf(app.controller.get()).nextStartedActivity
    }

    private fun recreate() {
        app.controller.recreate()
        app.idle()
    }

    private fun pick(picker: Intent?, resultCode: Int, result: Intent?) {
        shadowOf(app.controller.get()).receiveResult(picker, resultCode, result)
    }

    @Test
    fun `picks one file`() {
        val opened = tap()
        val picker = opened!!.picker

        assertEquals(Intent.ACTION_GET_CONTENT, picker.action)
        assertEquals(setOf(Intent.CATEGORY_OPENABLE), picker.categories)
        assertEquals("*/*", picker.type)
        assertFalse(picker.getBooleanExtra(Intent.EXTRA_ALLOW_MULTIPLE, true))
        assertEquals(emptyList<List<Uri>?>(), answers)

        pick(opened, Activity.RESULT_OK, Intent().setData(file))

        assertEquals(listOf(listOf(file)), answers)
    }

    @Test
    fun `picks several files for an input with multiple`() {
        val opened = tap(mode = FileChooserParams.MODE_OPEN_MULTIPLE)

        assertTrue(opened!!.picker.getBooleanExtra(Intent.EXTRA_ALLOW_MULTIPLE, false))

        val clip = ClipData.newRawUri(null, file).apply { addItem(ClipData.Item(otherFile)) }
        pick(opened, Activity.RESULT_OK, Intent().apply { clipData = clip })

        assertEquals(listOf(listOf(file, otherFile)), answers)
    }

    @Test
    fun `offers only the accepted types`() {
        shadowOf(MimeTypeMap.getSingleton()).addExtensionMimeTypeMapping("pdf", "application/pdf")
        val cases = listOf(
            listOf("image/*") to listOf("image/*"),
            listOf(".pdf") to listOf("application/pdf"),
            listOf(".PDF", "application/pdf") to listOf("application/pdf"),
            listOf("image/png", " .pdf", "text/plain") to listOf("image/png", "application/pdf", "text/plain"),
            listOf("image/png", ".unknown") to emptyList(),
        )

        for ((accept, types) in cases) {
            val picker = tap(accept = accept)!!.picker

            assertEquals("$accept", types.singleOrNull() ?: "*/*", picker.type)
            assertArrayEquals(
                "$accept",
                types.takeIf { it.size > 1 }?.toTypedArray(),
                picker.getStringArrayExtra(Intent.EXTRA_MIME_TYPES),
            )
        }
    }

    @Test
    fun `answers every tap once, also when no file is picked`() {
        val cancelled = tap()
        pick(cancelled, Activity.RESULT_CANCELED, null)
        assertEquals(listOf<List<Uri>?>(null), answers)

        val empty = tap()
        pick(empty, Activity.RESULT_OK, null)
        assertEquals(listOf<List<Uri>?>(null, null), answers)

        val picked = tap()
        pick(picked, Activity.RESULT_OK, Intent().setData(file))
        assertEquals(listOf(null, null, listOf(file)), answers)
    }

    @Test
    fun `gives the page only files that the picker app may share`() {
        val privateFile = Uri.parse("file:///data/data/com.example/files/secret.txt")

        pick(tap(), Activity.RESULT_OK, Intent().setData(privateFile))
        assertEquals(listOf<List<Uri>?>(null), answers)

        val clip = ClipData.newRawUri(null, privateFile).apply { addItem(ClipData.Item(file)) }
        pick(tap(mode = FileChooserParams.MODE_OPEN_MULTIPLE), Activity.RESULT_OK, Intent().apply { clipData = clip })
        assertEquals(listOf(null, listOf(file)), answers)

        val privateClip = ClipData.newRawUri(null, privateFile).apply { addItem(ClipData.Item(privateFile)) }
        pick(
            tap(mode = FileChooserParams.MODE_OPEN_MULTIPLE),
            Activity.RESULT_OK,
            Intent().apply { clipData = privateClip },
        )
        assertEquals(listOf(null, listOf(file), null), answers)
    }

    @Test
    fun `refuses files of the app's own providers`() {
        val provider = ProviderInfo().apply {
            authority = "com.peregrinejs.test.private"
            name = "PrivateProvider"
            packageName = context.packageName
        }
        shadowOf(context.packageManager).addOrUpdateProvider(provider)
        val privateFile = Uri.parse("content://com.peregrinejs.test.private/secret.txt")
        val oldCapture = Uri.parse("content://${context.packageName}.peregrine.captures/captures/old/photo.jpg")

        pick(tap(), Activity.RESULT_OK, Intent().setData(privateFile))
        pick(tap(), Activity.RESULT_OK, Intent().setData(oldCapture))
        assertEquals(listOf<List<Uri>?>(null, null), answers)

        val clip = ClipData.newRawUri(null, oldCapture).apply { addItem(ClipData.Item(file)) }
        pick(tap(mode = FileChooserParams.MODE_OPEN_MULTIPLE), Activity.RESULT_OK, Intent().apply { clipData = clip })
        assertEquals(listOf(null, null, listOf(file)), answers)

        val withUser = Uri.parse("content://0@com.peregrinejs.test.private/secret.txt")
        pick(tap(), Activity.RESULT_OK, Intent().setData(withUser))
        assertEquals(listOf(null, null, listOf(file), null), answers)
    }

    @Test
    fun `offers the cameras that fit the accepted types`() {
        val photo = MediaStore.ACTION_IMAGE_CAPTURE
        val video = MediaStore.ACTION_VIDEO_CAPTURE
        val cases = listOf(
            emptyList<String>() to listOf(photo, video),
            listOf("*/*") to listOf(photo, video),
            listOf("image/*") to listOf(photo),
            listOf("video/mp4") to listOf(video),
            listOf("image/png", "video/*", "text/plain") to listOf(photo, video),
            listOf("audio/*") to emptyList(),
            listOf("text/plain") to emptyList(),
        )

        for ((accept, cameras) in cases) {
            val opened = tap(accept = accept)!!

            assertEquals("$accept", cameras, opened.cameras.map { it.action })
            assertEquals("$accept", cameras.isNotEmpty(), opened.action == Intent.ACTION_CHOOSER)
            assertEquals("$accept", Intent.ACTION_GET_CONTENT, opened.picker.action)
        }
    }

    @Test
    fun `opens the camera at once for an input with capture`() {
        val photo = MediaStore.ACTION_IMAGE_CAPTURE
        val cases = listOf(
            emptyList<String>() to photo,
            listOf("image/*") to photo,
            listOf("image/*", "video/*") to photo,
            listOf("video/*") to MediaStore.ACTION_VIDEO_CAPTURE,
            listOf("audio/*") to Intent.ACTION_GET_CONTENT,
        )

        for ((accept, action) in cases) {
            assertEquals("$accept", action, tap(accept = accept, isCaptureEnabled = true)?.action)
        }
    }

    @Test
    fun `lets the camera write a photo of its own for each request`() {
        val cameras = tap()!!.cameras + tap()!!.cameras
        val (photos, videos) = cameras.partition { it.action == MediaStore.ACTION_IMAGE_CAPTURE }
        val writable = Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION

        assertEquals(2, photos.map { it.capture }.distinct().size)
        for (photo in photos) {
            assertEquals("${context.packageName}.peregrine.captures", photo.capture.authority)
            assertEquals(writable, photo.flags and writable)
            assertEquals(photo.capture, photo.clipData?.getItemAt(0)?.uri)
            assertTrue(photo.capture.file.parentFile!!.isDirectory)
            assertEquals("jpg", photo.capture.file.extension)
        }
        assertEquals(listOf(false, false), videos.map { it.hasExtra(MediaStore.EXTRA_OUTPUT) })
    }

    @Test
    fun `gives the page the photo that the camera took`() {
        val camera = tap(isCaptureEnabled = true)!!
        camera.capture.file.writeText("photo")

        pick(camera, Activity.RESULT_OK, null)

        assertEquals(listOf(listOf(camera.capture)), answers)
        assertEquals("photo", camera.capture.file.readText())
    }

    @Test
    fun `gives the page the video that the camera kept`() {
        val camera = tap(accept = listOf("video/*"), isCaptureEnabled = true)!!
        val video = Uri.parse("content://media/external/video/media/1")

        pick(camera, Activity.RESULT_OK, Intent().setData(video))

        assertEquals(listOf(listOf(video)), answers)
    }

    @Test
    fun `answers with nothing when the camera took nothing`() {
        val cancelled = tap(isCaptureEnabled = true)!!
        cancelled.capture.file.writeText("photo")
        pick(cancelled, Activity.RESULT_CANCELED, null)

        val empty = tap(isCaptureEnabled = true)!!
        pick(empty, Activity.RESULT_OK, null)

        val named = tap(isCaptureEnabled = true)!!
        pick(named, Activity.RESULT_OK, Intent().setData(named.capture))

        assertEquals(listOf<List<Uri>?>(null, null, null), answers)
        assertFalse(cancelled.capture.file.exists())
    }

    @Test
    fun `deletes the captures that the page did not get`() {
        val opened = tap()!!
        val photo = opened.cameras.first().capture.file
        photo.writeText("photo")

        pick(opened, Activity.RESULT_OK, Intent().setData(file))

        assertEquals(listOf(listOf(file)), answers)
        assertFalse(photo.exists())
    }

    @Test
    fun `opens the file picker when no app can take a photo`() {
        val chooser = ComponentName("android", "Chooser")
        shadowOf(context).checkActivities(true)
        shadowOf(context.packageManager).addActivityIfNotPresent(chooser)
        shadowOf(context.packageManager).addIntentFilterForActivity(
            chooser,
            IntentFilter(Intent.ACTION_CHOOSER).apply { addCategory(Intent.CATEGORY_DEFAULT) },
        )

        val opened = tap(accept = listOf("image/*"), isCaptureEnabled = true)

        assertEquals(Intent.ACTION_CHOOSER, opened?.action)
        assertEquals(Intent.ACTION_GET_CONTENT, opened?.picker?.action)
    }

    @Test
    fun `asks for the camera only if the app declares the permission and does not have it`() {
        assertEquals(Intent.ACTION_CHOOSER, tap()?.action)
        assertNull(shadowOf(app.controller.get()).lastRequestedPermission)

        declareCamera()
        assertEquals(Intent.ACTION_GET_CONTENT, tap(accept = listOf("text/plain"))?.action)
        assertNull(shadowOf(app.controller.get()).lastRequestedPermission)

        shadowOf(context).grantPermissions(Manifest.permission.CAMERA)
        assertEquals(Intent.ACTION_CHOOSER, tap()?.action)
        assertNull(shadowOf(app.controller.get()).lastRequestedPermission)

        shadowOf(context).denyPermissions(Manifest.permission.CAMERA)
        assertEquals(permissionRequest, tap()?.action)
        answerPermission(PackageManager.PERMISSION_GRANTED)
        val opened = shadowOf(app.controller.get()).nextStartedActivity

        assertEquals(listOf(MediaStore.ACTION_IMAGE_CAPTURE, MediaStore.ACTION_VIDEO_CAPTURE), opened.cameras.map { it.action })
    }

    @Test
    fun `opens the file picker without the camera when the user refuses the permission`() {
        declareCamera()

        assertEquals(permissionRequest, tap()?.action)
        answerPermission(PackageManager.PERMISSION_DENIED)
        val opened = shadowOf(app.controller.get()).nextStartedActivity

        assertEquals(Intent.ACTION_GET_CONTENT, opened.action)
        pick(opened, Activity.RESULT_OK, Intent().setData(file))
        assertEquals(listOf(listOf(file)), answers)
    }

    @Test
    fun `opens the file picker for an input with capture when the user refuses the permission`() {
        declareCamera()

        assertEquals(permissionRequest, tap(isCaptureEnabled = true)?.action)
        answerPermission(PackageManager.PERMISSION_DENIED)

        assertEquals(Intent.ACTION_GET_CONTENT, shadowOf(app.controller.get()).nextStartedActivity.action)
    }

    @Test
    fun `opens the camera when the activity is recreated while the user is asked for it`() {
        declareCamera()

        assertEquals(permissionRequest, tap(isCaptureEnabled = true)?.action)
        val request = shadowOf(app.controller.get()).lastRequestedPermission
        recreate()
        app.controller.get().onRequestPermissionsResult(
            request.requestCode,
            request.requestedPermissions,
            intArrayOf(PackageManager.PERMISSION_GRANTED),
        )

        assertEquals(MediaStore.ACTION_IMAGE_CAPTURE, shadowOf(app.controller.get()).nextStartedActivity.action)
        assertEquals(emptyList<List<Uri>?>(), answers)
    }

    @Test
    fun `deletes the captures of earlier runs of the app when it starts`() {
        val old = File(captures, "earlier/photo.jpg").apply { parentFile!!.mkdirs() }
        old.writeText("old")
        val current = tap(isCaptureEnabled = true)!!.capture.file
        current.writeText("new")

        Robolectric.buildContentProvider(CaptureProvider::class.java).create(
            ProviderInfo().apply {
                authority = "${context.packageName}.peregrine.captures"
                grantUriPermissions = true
            }
        )

        val deadline = System.nanoTime() + 5_000_000_000
        while (old.exists() && System.nanoTime() < deadline) Thread.sleep(10)
        assertFalse(old.parentFile!!.exists())
        assertEquals("new", current.readText())
    }

    @Test
    fun `cancels a request when the next one comes first`() {
        tap()
        val picker = tap()
        assertEquals(listOf<List<Uri>?>(null), answers)

        pick(picker, Activity.RESULT_OK, Intent().setData(file))
        assertEquals(listOf(null, listOf(file)), answers)
    }

    @Test
    fun `opens nothing while the page is not shown`() {
        val manager = app.controller.get().supportFragmentManager
        val webView = app.webView

        manager.beginTransaction().detach(manager.fragments.single()).commitNow()
        val isHandled = shadowOf(webView).webChromeClient.onShowFileChooser(
            webView,
            { uris -> answers += uris?.toList() },
            TestFileChooserParams(FileChooserParams.MODE_OPEN, listOf(""), false),
        )

        assertFalse(isHandled)
        assertNull(shadowOf(app.controller.get()).nextStartedActivity)
    }

    @Test
    fun `cancels when the answer came before the page was shown again`() {
        val manager = app.controller.get().supportFragmentManager
        val requests = app.fragment.viewModel.session.fileRequests
        val late = Fragment()
        val chooser = FileChooser(late)
        manager.beginTransaction().add(late, null).commitNow()
        tap()
        requests.hide()

        val picker = Intent(Intent.ACTION_GET_CONTENT)
        chooser.launch(picker)
        pick(picker, Activity.RESULT_OK, Intent().setData(file))
        assertEquals(emptyList<List<Uri>?>(), answers)

        requests.show(chooser)
        assertEquals(listOf<List<Uri>?>(null), answers)
    }

    @Test
    fun `cancels when the fragment is removed`() {
        val manager = app.controller.get().supportFragmentManager
        val picker = tap()

        manager.beginTransaction().remove(app.fragment).commitNow()
        assertEquals(listOf<List<Uri>?>(null), answers)

        pick(picker, Activity.RESULT_OK, Intent().setData(file))
        assertEquals(listOf<List<Uri>?>(null), answers)
    }

    @Test
    fun `cancels when the page is left, but not when it changes its address`() {
        val picker = tap()
        val webView = app.webView

        webView.webViewClient.doUpdateVisitedHistory(webView, "https://app/settings", false)
        assertEquals(emptyList<List<Uri>?>(), answers)

        webView.webViewClient.onPageStarted(webView, "https://app/", null)
        assertEquals(listOf<List<Uri>?>(null), answers)

        pick(picker, Activity.RESULT_OK, Intent().setData(file))
        assertEquals(listOf<List<Uri>?>(null), answers)
    }

    @Test
    fun `answers when no app can pick files`() {
        shadowOf(context).checkActivities(true)

        assertNull(tap(accept = listOf("text/plain")))

        assertEquals(listOf<List<Uri>?>(null), answers)
    }

    @Test
    fun `gives the page the file when the view comes back while the picker is open`() {
        val picker = tap()
        val manager = app.controller.get().supportFragmentManager
        val fragment = manager.fragments.single()

        manager.beginTransaction().detach(fragment).commitNow()
        manager.beginTransaction().attach(fragment).commitNow()
        assertEquals(emptyList<List<Uri>?>(), answers)

        pick(picker, Activity.RESULT_OK, Intent().setData(file))
        assertEquals(listOf(listOf(file)), answers)
    }

    @Test
    fun `gives the page the file when the activity is recreated while the picker is open`() {
        tap()
        val requestCode = shadowOf(app.controller.get()).nextStartedActivityForResult.requestCode

        recreate()
        assertEquals(emptyList<List<Uri>?>(), answers)

        val isDelivered = app.controller.get().activityResultRegistry
            .dispatchResult(requestCode, Activity.RESULT_OK, Intent().setData(file))
        assertTrue(isDelivered)
        assertEquals(listOf(listOf(file)), answers)

        pick(tap(), Activity.RESULT_OK, Intent().setData(otherFile))
        assertEquals(listOf(listOf(file), listOf(otherFile)), answers)
    }

    @Test
    fun `gives the page the photo when the activity is recreated while the camera is open`() {
        val photo = tap(isCaptureEnabled = true)!!.capture
        val requestCode = shadowOf(app.controller.get()).nextStartedActivityForResult.requestCode

        recreate()
        photo.file.writeText("photo")
        app.controller.get().activityResultRegistry.dispatchResult(requestCode, Activity.RESULT_OK, null)

        assertEquals(listOf(listOf(photo)), answers)
        assertEquals("photo", photo.file.readText())
    }
}

private class TestFileChooserParams(
    private val mode: Int,
    private val acceptTypes: List<String>,
    private val isCaptureEnabled: Boolean,
) : FileChooserParams() {
    override fun getMode() = mode
    override fun getAcceptTypes() = acceptTypes.toTypedArray()
    override fun isCaptureEnabled() = isCaptureEnabled
    override fun getTitle(): CharSequence? = null
    override fun getFilenameHint(): String? = null
    override fun createIntent() = throw UnsupportedOperationException()
}
