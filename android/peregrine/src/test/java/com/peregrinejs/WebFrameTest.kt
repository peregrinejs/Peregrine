package com.peregrinejs

import android.content.Intent
import android.net.Uri
import com.peregrinejs.ext.uri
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

    @Test
    fun `runs scripts without access to files and content providers`() {
        val settings = TestApp().webView.settings

        assertTrue(settings.javaScriptEnabled)
        assertTrue(settings.domStorageEnabled)
        assertFalse(settings.allowFileAccess)
        assertFalse(settings.allowContentAccess)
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
