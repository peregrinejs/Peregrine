package com.peregrinejs

import android.app.Activity
import android.content.ClipData
import android.content.Intent
import android.net.Uri
import android.webkit.MimeTypeMap
import android.webkit.WebChromeClient.FileChooserParams
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf

@RunWith(RobolectricTestRunner::class)
class FileInputTest {
    private val app = TestApp()
    private val file = Uri.parse("content://files/1")
    private val otherFile = Uri.parse("content://files/2")
    private val answers = mutableListOf<List<Uri>?>()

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

    private fun pick(picker: Intent?, resultCode: Int, result: Intent?) {
        shadowOf(app.controller.get()).receiveResult(picker, resultCode, result)
    }

    @Test
    fun `picks one file`() {
        val picker = tap()

        assertEquals(Intent.ACTION_GET_CONTENT, picker?.action)
        assertEquals(setOf(Intent.CATEGORY_OPENABLE), picker?.categories)
        assertEquals("*/*", picker?.type)
        assertFalse(picker!!.getBooleanExtra(Intent.EXTRA_ALLOW_MULTIPLE, true))
        assertEquals(emptyList<List<Uri>?>(), answers)

        pick(picker, Activity.RESULT_OK, Intent().setData(file))

        assertEquals(listOf(listOf(file)), answers)
    }

    @Test
    fun `picks several files for an input with multiple`() {
        val picker = tap(mode = FileChooserParams.MODE_OPEN_MULTIPLE)

        assertTrue(picker!!.getBooleanExtra(Intent.EXTRA_ALLOW_MULTIPLE, false))

        val clip = ClipData.newRawUri(null, file).apply { addItem(ClipData.Item(otherFile)) }
        pick(picker, Activity.RESULT_OK, Intent().apply { clipData = clip })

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
            val picker = tap(accept = accept)

            assertEquals("$accept", types.singleOrNull() ?: "*/*", picker?.type)
            assertArrayEquals(
                "$accept",
                types.takeIf { it.size > 1 }?.toTypedArray(),
                picker?.getStringArrayExtra(Intent.EXTRA_MIME_TYPES),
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
    fun `opens the file picker for an input with capture`() {
        val picker = tap(accept = listOf("image/*"), isCaptureEnabled = true)

        assertEquals(Intent.ACTION_GET_CONTENT, picker?.action)
        assertEquals("image/*", picker?.type)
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
    fun `lets go of the fragment when its view goes away`() {
        val manager = app.controller.get().supportFragmentManager
        val frame = app.fragment.viewModel.requireFrame()

        manager.beginTransaction().detach(manager.fragments.single()).commitNow()

        assertNull(frame.fileChooser)
    }

    @Test
    fun `picks files when another fragment showed the frame first`() {
        val manager = app.controller.get().supportFragmentManager
        val oldFragment = manager.fragments.single()

        manager.beginTransaction().add(android.R.id.content, WebFrameFragment(app.controller.get().frame)).commitNow()
        manager.beginTransaction().remove(oldFragment).commitNow()

        pick(tap(), Activity.RESULT_OK, Intent().setData(file))
        assertEquals(listOf(listOf(file)), answers)
    }

    @Test
    fun `answers when no app can pick files`() {
        shadowOf(RuntimeEnvironment.getApplication()).checkActivities(true)

        assertNull(tap())

        assertEquals(listOf<List<Uri>?>(null), answers)
    }

    @Test
    fun `answers when the view goes away while the picker is open`() {
        val picker = tap()
        val manager = app.controller.get().supportFragmentManager
        val fragment = manager.fragments.single()

        manager.beginTransaction().detach(fragment).commitNow()
        assertEquals(listOf<List<Uri>?>(null), answers)

        manager.beginTransaction().attach(fragment).commitNow()
        pick(picker, Activity.RESULT_OK, Intent().setData(file))
        assertEquals(listOf<List<Uri>?>(null), answers)

        pick(tap(), Activity.RESULT_OK, Intent().setData(otherFile))
        assertEquals(listOf(null, listOf(otherFile)), answers)
    }

    @Test
    fun `answers when the activity is recreated while the picker is open`() {
        tap()
        val requestCode = shadowOf(app.controller.get()).nextStartedActivityForResult.requestCode

        app.controller.recreate()
        app.idle()
        assertEquals(listOf<List<Uri>?>(null), answers)

        val isDelivered = app.controller.get().activityResultRegistry
            .dispatchResult(requestCode, Activity.RESULT_OK, Intent().setData(file))
        assertTrue(isDelivered)
        assertEquals(listOf<List<Uri>?>(null), answers)

        pick(tap(), Activity.RESULT_OK, Intent().setData(otherFile))
        assertEquals(listOf(null, listOf(otherFile)), answers)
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
