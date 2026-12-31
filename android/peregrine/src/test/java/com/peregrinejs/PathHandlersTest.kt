package com.peregrinejs

import android.net.Uri
import android.webkit.WebResourceResponse
import androidx.webkit.WebViewAssetLoader
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import java.io.File
import java.util.Collections

/** Path handlers, which the web client reaches with `client.url(path)`. */
@RunWith(RobolectricTestRunner::class)
class PathHandlersTest {
    private val defaultHeaders = mapOf(
        "Access-Control-Allow-Origin" to "https://app",
        "Cache-Control" to "no-cache",
        "Server" to "Peregrine",
    )

    private class EchoPathHandler(private val name: String) : WebViewAssetLoader.PathHandler {
        override fun handle(path: String) =
            WebResourceResponse("text/plain", "UTF-8", "$name: $path".byteInputStream())
    }

    private class HeadersPathHandler(headers: Map<String, String>) : WebViewAssetLoader.PathHandler {
        private val headers = Collections.unmodifiableMap(headers)

        override fun handle(path: String) =
            WebResourceResponse("text/plain", "UTF-8", 200, "OK", headers, path.byteInputStream())
    }

    @Test
    fun `a handler is given the rest of the path`() {
        val app = TestApp(
            pathHandlers = mapOf(
                "/photos/" to EchoPathHandler("photos"),
                "/my files/new/" to EchoPathHandler("files"),
            )
        )
        val text = { path: String -> app.request("https://peregrine/__user__/$path")?.text }

        assertEquals("photos: a/b.txt", text("photos/a/b.txt"))
        assertEquals("photos: a.txt", text("photos/a.txt?query#hash"))
        assertEquals("photos: wörld 100%.txt", text("photos/w%C3%B6rld%20100%25.txt"))
        assertEquals("files: a.txt", text("my%20files/new/a.txt"))
    }

    @Test
    fun `a name can have any characters`() {
        val names = listOf("a+b", "a b", "100%", "a%20b", "ünï", "a.b", "a\$b", "(a)", "[a]", "{1}", "a*", "a?", "a|b", "^a", "a\\b")
        val app = TestApp(pathHandlers = names.associate { "/$it/" to EchoPathHandler(it) })

        for (name in names) {
            val url = "https://peregrine/__user__/${Uri.encode(name)}"

            assertEquals("$name: x.txt", app.request("$url/x.txt")?.text)
            assertEquals("$name: ", app.request(url)?.text)
        }
        assertEquals(404, app.request("https://peregrine/__user__/axb/x.txt")?.statusCode)
        assertEquals(404, app.request("https://peregrine/__user__/a%20b%20/x.txt")?.statusCode)
    }

    @Test
    fun `a name starts and ends with a slash`() {
        for (name in listOf("photos", "/photos", "photos/", "")) {
            assertThrows(name, IllegalArgumentException::class.java) {
                WebFrame.Configuration(Uri.EMPTY, pathHandlers = mapOf(name to EchoPathHandler(name)))
            }
        }
    }

    @Test
    fun `a handler is given an empty path for its own URL`() {
        val app = TestApp(
            pathHandlers = mapOf(
                "/photos/" to EchoPathHandler("photos"),
                "/my files/new/" to EchoPathHandler("files"),
            )
        )
        val text = { path: String -> app.request("https://peregrine/__user__/$path")?.text }
        val status = { path: String -> app.request("https://peregrine/__user__/$path")?.statusCode }

        assertEquals("photos: ", text("photos/"))
        assertEquals("photos: ", text("photos"))
        assertEquals("photos: ", text("photos/?query#hash"))
        assertEquals("files: ", text("my%20files/new/"))
        assertEquals(404, status("photosextra/"))
        assertEquals(404, status("photosextra"))
        assertEquals(404, status("my%20files/"))
    }

    @Test
    fun `a slash at the end of a path below the handler is left out`() {
        val app = TestApp(pathHandlers = mapOf("/photos/" to EchoPathHandler("photos")))

        assertEquals("photos: a", app.request("https://peregrine/__user__/photos/a/")?.text)
    }

    private fun assertNotFound(app: TestApp, url: String, message: String) {
        val response = app.request(url)

        assertEquals(url, 404, response?.statusCode)
        assertEquals(url, message, response?.text)
        assertEquals(url, "text/plain", response?.mimeType)
        assertEquals(url, "https://app", response?.responseHeaders?.get("Access-Control-Allow-Origin"))
    }

    @Test
    fun `a handler is only used for its own path`() {
        val app = TestApp(pathHandlers = mapOf("/photos/" to EchoPathHandler("photos")))

        for (url in listOf(
            "https://peregrine/__user__/other/a.txt",
            "https://peregrine/__user__/other/photos/a.txt",
            "https://peregrine/__user__/photosextra/a.txt",
            "https://peregrine/__user__",
            "https://peregrine/__user__/",
        )) {
            assertNotFound(app, url, "No path handler found for URL: $url.")
        }

        assertNull(app.request("https://example.com/__user__/photos/a.txt"))
        assertEquals(404, app.request("https://app/__user__/photos/a.txt")?.statusCode)
    }

    @Test
    fun `the handler with the longest path is used`() {
        val folders = listOf("/a/", "/a/b/", "/a/b/c/")
        val app = TestApp(pathHandlers = folders.associateWith { EchoPathHandler(it) })

        for (folder in folders) {
            assertEquals("$folder: x.txt", app.request("https://peregrine/__user__${folder}x.txt")?.text)
        }
    }

    @Test
    fun `an app without handlers has no files`() {
        assertNotFound(TestApp(), "https://peregrine/__user__/a.txt", "No path handlers registered.")
    }

    @Test
    fun `an unknown namespace is not found`() {
        val app = TestApp(pathHandlers = mapOf("/photos/" to EchoPathHandler("photos")))

        assertNotFound(app, "https://peregrine", "Unknown namespace: ")
        assertNotFound(app, "https://peregrine/", "Unknown namespace: ")
        assertNotFound(app, "https://peregrine/photos/a.txt", "Unknown namespace: photos")
    }

    @Test
    fun `internal storage is served without files outside of the folder`() {
        val context = RuntimeEnvironment.getApplication()
        val folder = File(context.filesDir, "photos").apply { mkdirs() }
        File(folder, "a.txt").writeText("photo")
        File(context.filesDir, "secret.txt").writeText("secret")

        val app = TestApp(
            pathHandlers = mapOf(
                "/photos/" to WebViewAssetLoader.InternalStoragePathHandler(context, folder)
            )
        )

        assertEquals("photo", app.request("https://peregrine/__user__/photos/a.txt")?.text)

        for (path in listOf(
            "../secret.txt",
            "..%2Fsecret.txt",
            "%2e%2e/secret.txt",
            "%252e%252e%252fsecret.txt",
            "..%5Csecret.txt",
            "..\\secret.txt",
            "..%2Fsecret.txt%00.txt",
            "..%2Fsecret.txt%",
            "%FF%2F..%2F..%2Fsecret.txt",
            "a.txt%2F..%2F..%2Fsecret.txt",
        )) {
            assertNull(path, app.request("https://peregrine/__user__/photos/$path")?.text)
        }
    }

    @Test
    fun `internal storage serves nothing for the folder itself`() {
        val context = RuntimeEnvironment.getApplication()
        val folder = File(context.filesDir, "photos").apply { mkdirs() }
        File(folder, "a.txt").writeText("photo")

        val app = TestApp(
            pathHandlers = mapOf(
                "/photos/" to WebViewAssetLoader.InternalStoragePathHandler(context, folder)
            )
        )
        val response = app.request("https://peregrine/__user__/photos/")

        assertNotNull(response)
        assertNull(response?.data)
    }

    @Test
    fun `a handler's response gets the default headers`() {
        val context = RuntimeEnvironment.getApplication()
        val folder = File(context.filesDir, "photos").apply { mkdirs() }
        File(folder, "a.txt").writeText("photo")

        val app = TestApp(
            pathHandlers = mapOf(
                "/echo/" to EchoPathHandler("echo"),
                "/photos/" to WebViewAssetLoader.InternalStoragePathHandler(context, folder),
                "/headers/" to HeadersPathHandler(mapOf("ETag" to "1")),
            )
        )
        val headers = { path: String -> app.request("https://peregrine/__user__/$path")?.responseHeaders }

        assertEquals(defaultHeaders, headers("echo/a.txt"))
        assertEquals(defaultHeaders, headers("photos/a.txt"))
        assertEquals(defaultHeaders, headers("photos/missing.txt"))
        assertEquals(defaultHeaders + ("ETag" to "1"), headers("headers/a.txt"))
    }

    @Test
    fun `a handler can replace the default headers`() {
        for (headers in listOf(
            mapOf("Access-Control-Allow-Origin" to "*", "Cache-Control" to "max-age=60"),
            mapOf("access-control-allow-origin" to "*", "cache-control" to "max-age=60"),
        )) {
            val app = TestApp(pathHandlers = mapOf("/photos/" to HeadersPathHandler(headers)))

            assertEquals(
                headers + ("Server" to "Peregrine"),
                app.request("https://peregrine/__user__/photos/a.txt")?.responseHeaders
            )
        }
    }

    @Test
    fun `a file is not found if its handler returns nothing`() {
        val app = TestApp(pathHandlers = mapOf("/photos/" to WebViewAssetLoader.PathHandler { null }))
        val url = "https://peregrine/__user__/photos/a.txt"

        assertNotFound(app, url, "No path handler found for URL: $url.")
    }

    @Test
    fun `audio and video can skip to a part of a file`() {
        val context = RuntimeEnvironment.getApplication()
        val folder = File(context.filesDir, "media").apply { mkdirs() }
        File(folder, "a.mp4").writeText("0123456789")

        val app = TestApp(
            pathHandlers = mapOf(
                "/files/" to WebViewAssetLoader.InternalStoragePathHandler(context, folder),
                "/headers/" to WebViewAssetLoader.PathHandler {
                    WebResourceResponse(
                        "video/mp4", null, 200, "OK", mapOf("ETag" to "1"), "0123456789".byteInputStream()
                    )
                },
            )
        )

        for ((path, headers) in mapOf("files/a.mp4" to emptyMap(), "headers/a.mp4" to mapOf("ETag" to "1"))) {
            for (start in listOf(0, 4, 9)) {
                val response = app.request("https://peregrine/__user__/$path", headers = mapOf("Range" to "bytes=$start-"))

                assertEquals(206, response?.statusCode)
                assertEquals(headers + defaultHeaders + ("Content-Range" to "bytes $start-9/10"), response?.responseHeaders)
                assertEquals("0123456789", response?.text)
            }
        }
    }

    @Test
    fun `other responses stay as the handler made them`() {
        val handlerHeaders = mapOf("Access-Control-Allow-Origin" to "*", "Content-Range" to "bytes 4-9/10")
        val respond = { status: Int, reason: String ->
            WebViewAssetLoader.PathHandler {
                WebResourceResponse("video/mp4", null, status, reason, handlerHeaders, "0123456789".byteInputStream())
            }
        }
        val app = TestApp(
            pathHandlers = mapOf(
                "/ok/" to respond(200, "OK"),
                "/partial/" to respond(206, "Partial Content"),
                "/missing/" to respond(404, "Not Found"),
                "/empty/" to WebViewAssetLoader.PathHandler { WebResourceResponse(null, null, null) },
                "/blank/" to WebViewAssetLoader.PathHandler {
                    WebResourceResponse("video/mp4", null, "".byteInputStream())
                },
            )
        )
        val status = { path: String, range: String? ->
            val headers = range?.let { mapOf("Range" to it) }.orEmpty()
            val response = app.request("https://peregrine/__user__/$path/", headers = headers)
            if (path !in listOf("empty", "blank")) assertEquals(defaultHeaders + handlerHeaders, response?.responseHeaders)
            response?.statusCode
        }

        for (range in listOf(
            null, "", "bytes=", "bytes=-", "bytes=x-", "bytes=10-", "bytes=99999999999-",
            "bytes=2-4", "bytes=-3", "bytes=0-1,4-", "items=4-",
        )) {
            assertEquals(range, 200, status("ok", range))
        }
        assertEquals(206, status("partial", "bytes=4-"))
        assertEquals(404, status("missing", "bytes=4-"))
        assertEquals(0, status("empty", "bytes=4-"))
        assertEquals(0, status("blank", "bytes=0-"))
    }
}
