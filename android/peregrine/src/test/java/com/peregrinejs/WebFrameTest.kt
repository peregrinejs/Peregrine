package com.peregrinejs

import android.content.Intent
import android.content.MutableContextWrapper
import android.content.pm.ApplicationInfo
import android.content.res.Configuration
import android.net.Uri
import android.os.Bundle
import android.view.ViewGroup
import android.os.Looper
import androidx.fragment.app.FragmentActivity
import androidx.lifecycle.lifecycleScope
import com.peregrinejs.ext.uri
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.Robolectric
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.shadows.ShadowLog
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

    private fun assertEndsPage(end: TestApp.() -> Unit) {
        val count = MutableStateFlow(Event(5))
        val calls = mutableListOf<Call>()
        val app = TestApp(functions = mapOf("wait" to { call -> calls += call }), observables = mapOf("count$" to count))
        val view = app.webView
        val shadowView = app.shadowWebView
        val client = app.connect()
        client.send(
            """{"type":"subscribe","id":"1","observable":"count$"}""",
            """{"type":"invoke","id":"2","function":"wait"}""",
        )

        app.end()
        thread { calls.single().respond("late") }.join()
        app.idle()

        assertTrue(shadowView.wasDestroyCalled())
        assertNull(view.parent)
        assertSame(RuntimeEnvironment.getApplication(), (view.context as MutableContextWrapper).baseContext)
        assertEquals(0, count.subscriptionCount.value)
        assertTrue(client.isDisconnected)
        assertEquals(listOf("""{"type":"event","id":"1","status":"next","data":5}"""), client.received)
    }

    @Test
    fun `ends the page when the fragment is removed`() = assertEndsPage {
        val manager = controller.get().supportFragmentManager

        manager.beginTransaction().remove(manager.fragments.single()).commitNow()
    }

    @Test
    fun `ends the page when the activity is finished`() = assertEndsPage {
        controller.pause().stop().destroy()
    }

    @Test
    fun `loads the page anew when a removed fragment is added again`() {
        val app = TestApp()
        val fragment = app.fragment
        val manager = app.controller.get().supportFragmentManager
        val shadowView = app.shadowWebView

        manager.beginTransaction().remove(fragment).commitNow()
        manager.beginTransaction().add(android.R.id.content, fragment).commitNow()
        app.idle()

        assertTrue(shadowView.wasDestroyCalled())
        assertFalse(app.shadowWebView.wasDestroyCalled())
        assertSame(fragment.view, app.webView.parent)
        assertEquals("https://app/", app.shadowWebView.lastLoadedUrl)
    }

    @Test
    fun `calls the functions of the frame that the new activity sets`() {
        val calls = mutableListOf<Call>()
        val app = TestApp(functions = mapOf("greet" to { call -> calls += call }))
        val client = app.connect()
        client.send("""{"type":"invoke","id":"1","function":"greet"}""")

        TestActivity.createFrame = { context ->
            WebFrame(context, configuration(functions = mapOf("greet" to { call -> call.respond("New") })))
        }
        app.controller.recreate()
        client.send("""{"type":"invoke","id":"2","function":"greet"}""")
        calls.single().respond("Old")
        app.idle()

        assertEquals(
            listOf(
                """{"type":"response","id":"2","status":"success","data":"New"}""",
                """{"type":"response","id":"1","status":"success","data":"Old"}""",
            ),
            client.received
        )
    }

    @Test
    fun `moves a subscription to the observable of the new frame`() {
        val old = MutableStateFlow(Event(5))
        val new = MutableStateFlow(Event(0))
        val app = TestApp(observables = mapOf("count$" to old))
        val client = app.connect()
        client.send("""{"type":"subscribe","id":"1","observable":"count$"}""")

        TestActivity.createFrame = { context -> WebFrame(context, configuration(observables = mapOf("count$" to new))) }
        app.controller.recreate()
        app.idle()
        old.value = Event(6)
        new.value = Event(1)
        app.idle()

        assertEquals(0, old.subscriptionCount.value)
        assertEquals(
            listOf(
                """{"type":"event","id":"1","status":"next","data":5}""",
                """{"type":"event","id":"1","status":"next","data":0}""",
                """{"type":"event","id":"1","status":"next","data":1}""",
            ),
            client.received
        )
    }

    @Test
    fun `keeps a subscription to an observable that the new frame has too`() {
        val count = MutableStateFlow(Event(5))
        val app = TestApp(observables = mapOf("count$" to count))
        val client = app.connect()
        client.send("""{"type":"subscribe","id":"1","observable":"count$"}""")

        app.controller.recreate()
        app.idle()

        assertEquals(1, count.subscriptionCount.value)
        assertEquals(listOf("""{"type":"event","id":"1","status":"next","data":5}"""), client.received)
    }

    @Test
    fun `fails a subscription to an observable that the new frame lacks`() {
        val app = TestApp(observables = mapOf("count$" to MutableStateFlow(Event(5))))
        val client = app.connect()
        client.send("""{"type":"subscribe","id":"1","observable":"count$"}""")

        TestActivity.createFrame = { context -> WebFrame(context, configuration()) }
        app.controller.recreate()
        app.idle()

        assertEquals(
            """{"type":"event","id":"1","status":"error","error":{"message":"Observable not found: 'count$'","code":"PEREGRINE_UNKNOWN_OBSERVABLE"}}""",
            client.received.last()
        )
    }

    @Test
    fun `lets go of the old frame`() {
        val app = TestApp()
        val old = app.controller.get().frame

        app.controller.recreate()

        assertNotSame(old, app.controller.get().frame)
        assertSame(app.controller.get().frame, app.fragment.viewModel.session!!.frame)
    }

    @Test
    fun `loads a new page for a frame with another base URL`() {
        val app = TestApp()
        val view = app.webView
        val shadowView = app.shadowWebView

        TestActivity.createFrame = { context ->
            WebFrame(context, configuration(baseUrl = Uri.parse("https://example.com/")))
        }
        app.controller.recreate()
        app.idle()

        assertTrue(shadowView.wasDestroyCalled())
        assertNotSame(view, app.webView)
        assertEquals("https://example.com/", app.shadowWebView.lastLoadedUrl)
    }

    @Test
    fun `shows a fragment that the app adds from a coroutine`() {
        val activity = Robolectric.buildActivity(FragmentActivity::class.java).setup().get()
        val frame = WebFrame(activity, configuration())
        val later = WebFrameFragment()

        activity.lifecycleScope.launch {
            activity.supportFragmentManager.beginTransaction()
                .add(android.R.id.content, WebFrameFragment(frame), "first")
                .commitNow()
            later.frame = frame
            activity.supportFragmentManager.beginTransaction().add(android.R.id.content, later, "later").commitNow()
        }
        shadowOf(Looper.getMainLooper()).idle()

        for (fragment in activity.supportFragmentManager.fragments) {
            assertEquals(fragment.tag, 1, (fragment.view as ViewGroup).childCount)
        }
        assertEquals(2, activity.supportFragmentManager.fragments.size)
    }

    @Test
    fun `calls the functions of a frame that the app sets from a coroutine`() {
        val app = TestApp(functions = mapOf("greet" to { call -> call.respond("Old") }))
        val client = app.connect()
        val activity = app.controller.get()
        val frame = WebFrame(activity, configuration(functions = mapOf("greet" to { call -> call.respond("New") })))

        activity.lifecycleScope.launch {
            app.fragment.frame = frame
            client.send("""{"type":"invoke","id":"1","function":"greet"}""")
        }
        app.idle()

        assertEquals(listOf("""{"type":"response","id":"1","status":"success","data":"New"}"""), client.received)
    }

    private fun warnings() = ShadowLog.getLogsForTag("Peregrine").map { it.msg }

    @Test
    fun `shows the page when the fragment gets its frame later`() {
        val activity = Robolectric.buildActivity(FragmentActivity::class.java).setup().get()
        val fragment = WebFrameFragment()
        activity.supportFragmentManager.beginTransaction().add(android.R.id.content, fragment).commitNow()

        assertEquals(0, (fragment.view as ViewGroup).childCount)
        assertEquals(listOf("WebFrameFragment shows nothing until its frame is set"), warnings())

        fragment.frame = WebFrame(activity, configuration())

        val webView = fragment.viewModel.session!!.webView
        assertSame(fragment.view, webView.parent)
        assertEquals("https://app/", shadowOf(webView).lastLoadedUrl)
    }

    @Test
    fun `shows the page when the app sets the frame from a coroutine`() {
        val activity = Robolectric.buildActivity(FragmentActivity::class.java).setup().get()
        val fragment = WebFrameFragment()
        activity.supportFragmentManager.beginTransaction().add(android.R.id.content, fragment).commitNow()

        activity.lifecycleScope.launch {
            fragment.frame = WebFrame(activity, configuration())

            assertEquals(1, (fragment.view as ViewGroup).childCount)
        }

        assertEquals(1, (fragment.view as ViewGroup).childCount)
    }

    @Test
    fun `waits for its frame when the fragment is restored in a new process`() {
        val old = Robolectric.buildActivity(FragmentActivity::class.java).setup()
        old.get().supportFragmentManager.beginTransaction()
            .add(android.R.id.content, WebFrameFragment(WebFrame(old.get(), configuration())))
            .commitNow()
        val state = Bundle()
        old.saveInstanceState(state)

        val activity = Robolectric.buildActivity(FragmentActivity::class.java).setup(state).get()
        val fragment = activity.supportFragmentManager.fragments.single() as WebFrameFragment

        assertEquals(0, (fragment.view as ViewGroup).childCount)

        fragment.frame = WebFrame(activity, configuration())

        assertSame(fragment.view, fragment.viewModel.session!!.webView.parent)
    }

    @Test
    fun `shows a new page at once for a frame with another base URL`() {
        val app = TestApp()
        val oldView = app.webView
        app.showPage()
        app.idle()

        app.fragment.frame = WebFrame(app.controller.get(), configuration(baseUrl = Uri.parse("https://example.com/")))

        assertNull(oldView.parent)
        assertSame(app.fragment.view, app.webView.parent)
        assertEquals("https://example.com/", app.shadowWebView.lastLoadedUrl)
    }

    @Test
    fun `warns when a fragment that was made again gets no new frame`() {
        val controller = Robolectric.buildActivity(FragmentActivity::class.java).setup()
        controller.get().supportFragmentManager.beginTransaction()
            .add(android.R.id.content, WebFrameFragment(WebFrame(controller.get(), configuration())))
            .commitNow()
        assertEquals(emptyList<String>(), warnings())

        controller.recreate()

        val fragment = controller.get().supportFragmentManager.fragments.single()
        assertEquals(1, (fragment.view as ViewGroup).childCount)
        assertEquals(
            listOf("WebFrameFragment was made again and still has the frame of the old activity"),
            warnings()
        )
    }

    private fun configuration(
        baseUrl: Uri = RuntimeEnvironment.getApplication().assets.uri("www"),
        functions: RemoteFunctions = emptyMap(),
        observables: RemoteObservables = emptyMap(),
    ) = WebFrame.Configuration(baseUrl, functions, observables)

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
