package com.peregrinejs

import android.net.Uri
import com.peregrinejs.ext.uri
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment

/** Loading the web app from `src/test/assets/www/`, next to a file that must not be served. */
@RunWith(RobolectricTestRunner::class)
class AppAssetsTest {
    private fun assertServes(text: String, url: String) {
        val response = TestApp().request(url)

        assertEquals(url, 200, response?.statusCode)
        assertEquals(url, text, response?.text)
    }

    private fun assertNotFound(url: String) {
        val response = TestApp().request(url)

        assertEquals(url, 404, response?.statusCode)
        assertEquals(url, "Not Found", response?.text)
    }

    @Test
    fun `serves files`() {
        assertServes("index", "https://app/index.html")
        assertServes("index", "https://app/index.html?query#hash")
        assertServes("text", "https://app/nested/with%20space.txt")
    }

    @Test
    fun `serves files with special characters in their name`() {
        assertServes("percent", "https://app/100%25.txt")
        assertServes("escape", "https://app/a%2541.txt")
        assertServes("symbols", "https://app/a+b%20%231.txt")
        assertServes("symbols", "https://app/a%2Bb%20%231.txt")
    }

    @Test
    fun `serves the index file of a folder`() {
        assertServes("index", "https://app")
        assertServes("index", "https://app/")
        assertServes("index", "https://app/?query#hash")
        assertServes("nested index", "https://app/nested/")
        assertServes("nested index", "https://app/nested/?query#hash")
        assertServes("nested index", "https://app/nested%2F")
        assertServes("new index", "https://app/100%25%20new/")
    }

    @Test
    fun `serves files with a type that web views accept`() {
        val app = TestApp()

        for ((file, type) in mapOf(
            "index.html" to "text/html",
            // Browsers refuse to run modules and stream WebAssembly with any other type.
            "script.js" to "text/javascript",
            "module.mjs" to "text/javascript",
            "module.wasm" to "application/wasm",
            "image.png" to "image/png",
            "data.unknown" to "application/octet-stream",
            "x%23y.html" to "text/html",
        )) {
            assertEquals(file, type, app.request("https://app/$file")?.mimeType)
        }
    }

    @Test
    fun `does not let the web view cache files`() {
        // They would be outdated after an app update.
        val response = TestApp().request("https://app/index.html")

        assertEquals("no-cache", response?.responseHeaders?.get("Cache-Control"))
    }

    @Test
    fun `sends the same headers with every response`() {
        val app = TestApp()

        for (path in listOf("index.html", "nested", "missing.txt")) {
            assertEquals(
                path,
                mapOf("Cache-Control" to "no-cache", "Server" to "Peregrine"),
                app.request("https://app/$path")?.responseHeaders
            )
        }
    }

    @Test
    fun `audio and video can skip to a part of a file`() {
        val app = TestApp()
        val response = app.request("https://app/index.html", headers = mapOf("Range" to "bytes=2-"))

        assertEquals(206, response?.statusCode)
        assertEquals("bytes 2-4/5", response?.responseHeaders?.get("Content-Range"))
        assertEquals("no-cache", response?.responseHeaders?.get("Cache-Control"))
        assertEquals("index", response?.text)
        assertEquals(206, app.request("https://app/index.html", headers = mapOf("range" to "bytes=2-"))?.statusCode)
        assertEquals(404, app.request("https://app/missing.mp4", headers = mapOf("Range" to "bytes=2-"))?.statusCode)
    }

    @Test
    fun `does not serve missing files or folders`() {
        assertNotFound("https://app/missing.txt")
        assertNotFound("https://app/missing/")
        assertNotFound("https://app/no-index/")
        assertNotFound("https://app/no-index")
        assertNotFound("https://app/index.html/")
    }

    @Test
    fun `serves the app for pages without a file`() {
        val headers = mapOf("Upgrade-Insecure-Requests" to "1")
        val app = TestApp()

        for ((path, text) in mapOf(
            "settings" to "index",
            "settings/" to "index",
            "users/jane.doe?query#hash" to "index",
            "no-index/" to "index",
            "..%2Fsecret.txt" to "index",
            "nested/with%20space.txt" to "text",
            "nested/" to "nested index",
        )) {
            val response = app.request("https://app/$path", headers = headers)

            assertEquals(path, 200, response?.statusCode)
            assertEquals(path, text, response?.text)
        }

        assertEquals("text/html", app.request("https://app/song.mp3", headers = headers)?.mimeType)

        val appWithoutIndex = TestApp(RuntimeEnvironment.getApplication().assets.uri("www/no-index"))

        for (path in listOf("", "index.html", "settings")) {
            assertEquals(path, 404, appWithoutIndex.request("https://app/$path", headers = headers)?.statusCode)
        }
    }

    @Test
    fun `does not serve files outside of the folder`() {
        assertNotFound("https://app/secret.txt")
        assertNotFound("https://app/../secret.txt")
        assertNotFound("https://app/..%2Fsecret.txt")
        assertNotFound("https://app/%2e%2e/secret.txt")
        assertNotFound("https://app/%252e%252e%252fsecret.txt")
        assertNotFound("https://app/nested/..%2F..%2Fsecret.txt")
        assertNotFound("https://app/..%252Fsecret.txt")
        assertNotFound("https://app/%25252e%25252e%25252fsecret.txt")
        assertNotFound("https://app/..%5Csecret.txt")
        assertNotFound("https://app/%252e%252e%255csecret.txt")
    }

    @Test
    fun `leaves other origins to the web view`() {
        val app = TestApp()

        for (url in listOf(
            "https://example.com/index.html",
            "https://app.example.com/index.html",
            "https://app:8080/index.html",
            "http://app/index.html",
            "file:///android_asset/www/index.html",
        )) {
            assertNull(url, app.request(url))
        }
    }

    @Test
    fun `leaves a remote app to the web view`() {
        val app = TestApp(baseUrl = Uri.parse("https://example.com/app/"))

        assertNull(app.request("https://example.com/app/index.html"))
        assertNull(app.request("https://app/index.html"))
    }
}
