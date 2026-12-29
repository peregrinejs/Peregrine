package com.peregrinejs

import android.content.Intent
import android.content.pm.ApplicationInfo
import android.net.Uri
import com.peregrinejs.ext.uri
import kotlinx.coroutines.flow.MutableStateFlow
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import kotlin.concurrent.thread

@RunWith(RobolectricTestRunner::class)
class WebFrameTest {
    @Test
    fun `loads a local app from its own origin`() {
        val assets = RuntimeEnvironment.getApplication().assets

        for (path in listOf("www", "/www", "www/")) {
            val app = TestApp(baseUrl = assets.uri(path))

            assertEquals(path, "https://app/", app.shadowWebView.lastLoadedUrl)
            assertEquals(path, "index", app.request("https://app/")?.text)
        }
    }

    @Test
    fun `loads a remote app from its URL`() {
        val app = TestApp(baseUrl = Uri.parse("https://example.com/app/?a=b"))

        assertEquals("https://example.com/app/?a=b", app.shadowWebView.lastLoadedUrl)
    }

    @Test
    fun `keeps the current page when the activity is restarted`() {
        val app = TestApp()
        app.webView.loadUrl("https://app/other")

        app.controller.pause().stop().restart().start().resume()
        app.idle()

        assertEquals("https://app/other", app.shadowWebView.lastLoadedUrl)
    }

    private fun assertWorksAgain(replaceView: TestApp.() -> Unit) {
        val count = MutableStateFlow(Event(5))
        val app = TestApp(
            functions = mapOf("greet" to { call -> call.respond("Hello!") }),
            observables = mapOf("count$" to count),
        )
        val oldView = app.webView
        app.connect().send("""{"type":"subscribe","id":"1","observable":"count$"}""")

        app.replaceView()
        app.idle()

        assertNotSame(oldView, app.webView)
        assertEquals("https://app/", app.shadowWebView.lastLoadedUrl)
        assertEquals(0, count.subscriptionCount.value)

        val client = app.connect()
        client.send(
            """{"type":"subscribe","id":"1","observable":"count$"}""",
            """{"type":"invoke","id":"2","function":"greet"}""",
        )
        assertEquals(
            listOf(
                """{"type":"event","id":"1","status":"next","data":5}""",
                """{"type":"response","id":"2","status":"success","data":"Hello!"}""",
            ),
            client.received
        )
    }

    @Test
    fun `works again after the device is rotated`() = assertWorksAgain {
        controller.recreate()
    }

    @Test
    fun `works again after the fragment's view is removed and restored`() = assertWorksAgain {
        val manager = controller.get().supportFragmentManager
        val fragment = manager.fragments.single()
        manager.beginTransaction().detach(fragment).commitNow()
        manager.beginTransaction().attach(fragment).commitNow()
    }

    @Test
    fun `destroys the web view when the fragment's view is gone`() {
        val removals = listOf<TestApp.() -> Unit>(
            { controller.get().supportFragmentManager.run { beginTransaction().detach(fragments.single()).commitNow() } },
            { controller.get().supportFragmentManager.run { beginTransaction().remove(fragments.single()).commitNow() } },
            { controller.pause().stop().destroy() },
        )

        for (remove in removals) {
            val app = TestApp()
            val frame = app.controller.get().frame
            val oldView = app.webView

            app.remove()

            assertTrue(shadowOf(oldView).wasDestroyCalled())
            assertNull(oldView.parent)
            assertThrows(IllegalStateException::class.java) { frame.webView }
        }
    }

    @Test
    fun `keeps the newer web view when another fragment showed the frame first`() {
        val app = TestApp(functions = mapOf("greet" to { call -> call.respond("Hello!") }))
        val frame = app.controller.get().frame
        val manager = app.controller.get().supportFragmentManager
        val oldFragment = manager.fragments.single()
        val oldView = app.webView

        manager.beginTransaction().add(android.R.id.content, WebFrameFragment(frame)).commitNow()
        val newView = app.webView
        manager.beginTransaction().remove(oldFragment).commitNow()
        app.idle()

        assertTrue(shadowOf(oldView).wasDestroyCalled())
        assertFalse(shadowOf(newView).wasDestroyCalled())
        assertSame(newView, app.webView)

        val client = app.connect()
        client.send("""{"type":"invoke","id":"1","function":"greet"}""")
        assertEquals(listOf("""{"type":"response","id":"1","status":"success","data":"Hello!"}"""), client.received)
    }

    @Test
    fun `ignores late answers and requests of a view that is gone`() {
        val calls = mutableListOf<Call>()
        val app = TestApp(functions = mapOf("wait" to { call -> calls += call }))
        val manager = app.controller.get().supportFragmentManager
        val fragment = manager.fragments.single()
        val oldView = app.webView
        val oldClient = app.connect()
        oldClient.send("""{"type":"invoke","id":"1","function":"wait"}""")
        val request = TestRequest("https://peregrine/__rpc__/connect/late", isForMainFrame = true, origin = "https://app")
        val requestLate = {
            thread { assertEquals(200, oldView.webViewClient.shouldInterceptRequest(oldView, request)?.statusCode) }
                .join()
        }

        // The view goes away while the main thread has not handled the request yet.
        requestLate()
        manager.beginTransaction().detach(fragment).commitNow()
        requestLate()
        thread { calls.single().respond("late") }.join()
        app.idle()
        manager.beginTransaction().attach(fragment).commitNow()
        thread { calls.single().respond("later") }.join()
        app.idle()

        assertEquals(emptyList<String>(), oldClient.received)
        assertEquals(emptyList<ShadowMessagingWebView.PostedMessage>(), app.shadowWebView.postedMessages)
    }

    @Test
    fun `runs scripts without access to files and content providers`() {
        val settings = TestApp().webView.settings

        assertTrue(settings.javaScriptEnabled)
        assertTrue(settings.domStorageEnabled)
        assertFalse(settings.allowFileAccess)
        assertFalse(settings.allowContentAccess)
    }

    @Test
    fun `can be inspected only in a debug build`() {
        val info = RuntimeEnvironment.getApplication().applicationInfo

        info.flags = info.flags or ApplicationInfo.FLAG_DEBUGGABLE
        assertTrue(TestApp().controller.get().frame.isDebuggable)

        info.flags = info.flags and ApplicationInfo.FLAG_DEBUGGABLE.inv()
        assertFalse(TestApp().controller.get().frame.isDebuggable)
    }

    @Test
    fun `keeps pages of the app in the web view`() {
        val assets = RuntimeEnvironment.getApplication().assets
        val cases = listOf(
            assets.uri("www") to "https://app/nested/index.html?a#b",
            Uri.parse("http://10.0.2.2:5173") to "http://10.0.2.2:5173/other",
        )

        for ((baseUrl, url) in cases) {
            val app = TestApp(baseUrl)

            val isHandled = app.webView.webViewClient
                .shouldOverrideUrlLoading(app.webView, TestRequest(url, isForMainFrame = true))

            assertFalse(url, isHandled)
            assertNull(url, shadowOf(app.controller.get()).nextStartedActivity)
        }
    }

    @Test
    fun `opens links outside of the web view`() {
        val app = TestApp()

        val isHandled = app.webView.webViewClient
            .shouldOverrideUrlLoading(
                app.webView,
                TestRequest("https://example.com/a?b#c", isForMainFrame = true)
            )

        val intent = shadowOf(app.controller.get()).nextStartedActivity
        assertTrue(isHandled)
        assertEquals(Intent.ACTION_VIEW, intent.action)
        assertEquals("https://example.com/a?b#c", intent.dataString)
    }

    @Test
    fun `opens links to another port outside of the web view`() {
        val app = TestApp(Uri.parse("http://10.0.2.2:5173"))

        val isHandled = app.webView.webViewClient
            .shouldOverrideUrlLoading(app.webView, TestRequest("http://10.0.2.2:8080/", isForMainFrame = true))

        assertTrue(isHandled)
        assertEquals(
            "http://10.0.2.2:8080/",
            shadowOf(app.controller.get()).nextStartedActivity.dataString
        )
    }

    @Test
    fun `opens forms that post to other sites outside of the web view`() {
        val app = TestApp()

        val response = app.webView.webViewClient.shouldInterceptRequest(
            app.webView,
            TestRequest("https://example.com/a?b", isForMainFrame = true, method = "POST")
        )
        app.idle()

        val intent = shadowOf(app.controller.get()).nextStartedActivity
        assertEquals(204, response?.statusCode)
        assertEquals(Intent.ACTION_VIEW, intent.action)
        assertEquals("https://example.com/a?b", intent.dataString)
    }

    @Test
    fun `keeps forms of the app and of iframes in the web view`() {
        val app = TestApp()
        val cases = listOf(
            TestRequest("https://app/", isForMainFrame = true, method = "POST") to 200,
            TestRequest("https://example.com/", isForMainFrame = false, method = "POST") to null,
        )

        for ((request, status) in cases) {
            val response = app.webView.webViewClient.shouldInterceptRequest(app.webView, request)
            app.idle()

            assertEquals(status, response?.statusCode)
            assertNull(shadowOf(app.controller.get()).nextStartedActivity)
        }
    }

    @Test
    fun `stays on the page when no app can open a link`() {
        val app = TestApp()
        shadowOf(RuntimeEnvironment.getApplication()).checkActivities(true)

        val isHandled = app.webView.webViewClient
            .shouldOverrideUrlLoading(app.webView, TestRequest("unknown:link", isForMainFrame = true))

        assertTrue(isHandled)
        assertNull(shadowOf(app.controller.get()).nextStartedActivity)
    }

    @Test
    fun `lets iframes navigate without opening other apps`() {
        val app = TestApp()

        for (url in listOf("https://example.com/", "data:text/html,frame", "unknown:link")) {
            val isHandled = app.webView.webViewClient
                .shouldOverrideUrlLoading(app.webView, TestRequest(url, isForMainFrame = false))

            assertFalse(url, isHandled)
            assertNull(url, shadowOf(app.controller.get()).nextStartedActivity)
        }
    }
}
