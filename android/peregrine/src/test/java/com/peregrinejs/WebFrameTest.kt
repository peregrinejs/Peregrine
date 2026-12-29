package com.peregrinejs

import android.content.Intent
import android.content.MutableContextWrapper
import android.content.pm.ApplicationInfo
import android.content.res.Configuration
import android.net.Uri
import android.view.ViewGroup
import com.peregrinejs.ext.uri
import kotlinx.coroutines.flow.MutableStateFlow
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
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

    private fun assertKeepsPage(replaceView: TestApp.() -> Unit) {
        val count = MutableStateFlow(Event(5))
        val app = TestApp(
            functions = mapOf("greet" to { call -> call.respond("Hello!") }),
            observables = mapOf("count$" to count),
        )
        val view = app.webView
        val client = app.connect()
        client.send("""{"type":"subscribe","id":"1","observable":"count$"}""")
        view.loadUrl("https://app/other")

        app.replaceView()
        app.idle()
        client.send("""{"type":"invoke","id":"2","function":"greet"}""")

        assertSame(view, app.webView)
        assertSame(view, app.controller.get().findViewById(R.id.webview))
        assertEquals("https://app/other", app.shadowWebView.lastLoadedUrl)
        assertEquals(
            listOf(
                """{"type":"event","id":"1","status":"next","data":5}""",
                """{"type":"response","id":"2","status":"success","data":"Hello!"}""",
            ),
            client.received
        )
    }

    @Test
    fun `keeps the page when the device is rotated`() = assertKeepsPage {
        controller.recreate()
    }

    @Test
    fun `keeps the page when the fragment's view is removed and restored`() = assertKeepsPage {
        val manager = controller.get().supportFragmentManager
        val fragment = manager.fragments.single()
        manager.beginTransaction().detach(fragment).commitNow()
        manager.beginTransaction().attach(fragment).commitNow()
    }

    @Test
    fun `runs the page while no view shows it`() {
        val count = MutableStateFlow(Event(5))
        val calls = mutableListOf<Call>()
        val app = TestApp(functions = mapOf("wait" to { call -> calls += call }), observables = mapOf("count$" to count))
        val manager = app.controller.get().supportFragmentManager
        val client = app.connect()
        client.send(
            """{"type":"subscribe","id":"1","observable":"count$"}""",
            """{"type":"invoke","id":"2","function":"wait"}""",
        )

        manager.beginTransaction().detach(manager.fragments.single()).commitNow()
        count.value = Event(6)
        thread { calls.single().respond("late") }.join()
        app.idle()

        assertNull(app.webView.parent)
        assertEquals(
            listOf(
                """{"type":"event","id":"1","status":"next","data":5}""",
                """{"type":"event","id":"1","status":"next","data":6}""",
                """{"type":"response","id":"2","status":"success","data":"late"}""",
            ),
            client.received
        )
    }

    @Test
    fun `holds the activity only while a view shows the page`() {
        val app = TestApp()
        val manager = app.controller.get().supportFragmentManager
        val fragment = manager.fragments.single()
        val context = app.webView.context as MutableContextWrapper

        assertSame(app.controller.get(), context.baseContext)

        manager.beginTransaction().detach(fragment).commitNow()
        assertSame(RuntimeEnvironment.getApplication(), context.baseContext)

        manager.beginTransaction().attach(fragment).commitNow()
        assertSame(app.controller.get(), context.baseContext)

        app.controller.recreate()
        assertSame(app.controller.get(), context.baseContext)
    }

    @Test
    fun `follows the system font size when the page is shown again`() {
        val app = TestApp()
        val view = app.webView
        val configuration = Configuration(app.controller.get().resources.configuration)
        configuration.fontScale = 1.3f

        app.controller.configurationChange(configuration)

        assertSame(view, app.webView)
        assertEquals(130, view.settings.textZoom)
    }

    @Test
    fun `gives the page to the view that showed it last`() {
        val app = TestApp()
        val activity = app.controller.get()
        val manager = activity.supportFragmentManager
        val first = manager.fragments.single()
        val second = WebFrameFragment(activity.frame)
        val context = app.webView.context as MutableContextWrapper

        manager.beginTransaction().add(android.R.id.content, second).commitNow()
        assertSame(second.view, app.webView.parent)
        assertEquals(0, (first.view as ViewGroup).childCount)

        manager.beginTransaction().remove(first).commitNow()
        assertSame(second.view, app.webView.parent)
        assertSame(activity, context.baseContext)

        manager.beginTransaction().remove(second).commitNow()
        assertNull(app.webView.parent)
        assertSame(RuntimeEnvironment.getApplication(), context.baseContext)
    }

    @Test
    fun `opens links while no view shows the page`() {
        val app = TestApp()
        val manager = app.controller.get().supportFragmentManager
        manager.beginTransaction().detach(manager.fragments.single()).commitNow()

        app.webView.webViewClient
            .shouldOverrideUrlLoading(app.webView, TestRequest("https://example.com/", isForMainFrame = true))

        val intent = shadowOf(RuntimeEnvironment.getApplication()).nextStartedActivity
        assertEquals("https://example.com/", intent.dataString)
        assertEquals(Intent.FLAG_ACTIVITY_NEW_TASK, intent.flags and Intent.FLAG_ACTIVITY_NEW_TASK)
    }

    private fun assertEndsPage(end: TestApp.(WebFrame) -> Unit) {
        val count = MutableStateFlow(Event(5))
        val calls = mutableListOf<Call>()
        val app = TestApp(functions = mapOf("wait" to { call -> calls += call }), observables = mapOf("count$" to count))
        val frame = app.controller.get().frame
        val view = app.webView
        val shadowView = app.shadowWebView
        val client = app.connect()
        client.send(
            """{"type":"subscribe","id":"1","observable":"count$"}""",
            """{"type":"invoke","id":"2","function":"wait"}""",
        )

        app.end(frame)
        thread { calls.single().respond("late") }.join()
        app.idle()

        assertTrue(shadowView.wasDestroyCalled())
        assertNull(view.parent)
        assertSame(RuntimeEnvironment.getApplication(), (view.context as MutableContextWrapper).baseContext)
        assertEquals(0, count.subscriptionCount.value)
        assertTrue(client.isDisconnected)
        assertEquals(listOf("""{"type":"event","id":"1","status":"next","data":5}"""), client.received)
        assertThrows(IllegalStateException::class.java) { frame.webView }
    }

    @Test
    fun `ends the page when the frame is closed`() = assertEndsPage { frame ->
        frame.close()
    }

    @Test
    fun `leaves an empty view when the frame is closed while it is shown`() {
        val app = TestApp()
        val activity = app.controller.get()
        activity.frame.canGoBack.value = true
        app.idle()
        assertTrue(activity.onBackPressedDispatcher.hasEnabledCallbacks())

        activity.frame.close()
        app.controller.pause().stop().restart().start().resume()
        app.idle()

        assertFalse(activity.onBackPressedDispatcher.hasEnabledCallbacks())
        assertEquals(0, (activity.supportFragmentManager.fragments.single().view as ViewGroup).childCount)
    }

    @Test
    fun `ends the page when the activity is finished`() = assertEndsPage {
        controller.pause().stop().destroy()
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
