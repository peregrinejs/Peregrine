package com.peregrinejs

import android.content.ContextWrapper
import android.content.Intent
import android.webkit.WebResourceResponse
import androidx.fragment.app.FragmentActivity
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.webkit.WebViewAssetLoader
import com.peregrinejs.ext.uri
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.map
import kotlinx.serialization.builtins.serializer
import kotlinx.serialization.json.Json
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit

/**
 * What the unit tests have to fake: a page in a real web view, with real message channels.
 *
 * Run these with a device or emulator and `./gradlew connectedCheck`.
 */
@RunWith(AndroidJUnit4::class)
class WebViewTest {
    private lateinit var scenario: ActivityScenario<FragmentActivity>
    private lateinit var frame: WebFrame
    private val openedUrls = LinkedBlockingQueue<String>()

    @Before
    fun launch() {
        scenario = ActivityScenario.launch(FragmentActivity::class.java)
        scenario.onActivity { activity ->
            val configuration = WebFrame.Configuration(
                // Test assets are in the test app, not in the library
                baseUrl = activity.assets.uri("www"),
                functions = mapOf("greet" to { call -> call.respond("Hello, ${call.request.text}!") }),
                observables = mapOf("count$" to MutableStateFlow(5).map { Event(it) }),
                pathHandlers = mapOf("/images/" to ImagePathHandler(), "/audio/" to AudioPathHandler()),
            )
            val context = object : ContextWrapper(activity) {
                override fun startActivity(intent: Intent) {
                    if (intent.scheme == "https") openedUrls.add(intent.dataString) else super.startActivity(intent)
                }
            }
            frame = WebFrame(context, configuration)

            activity.supportFragmentManager.beginTransaction()
                .add(android.R.id.content, WebFrameFragment(frame))
                .commitNow()
        }

        await("location.href === 'https://app/' && document.readyState === 'complete'")
    }

    @After
    fun close() = scenario.close()

    @Test
    fun connectsAndExchangesMessages() {
        connect()
        run("port.postMessage(JSON.stringify({ id: '1', function: 'greet', data: 'wörld 🤌' }))")
        await("received.length === 2")

        assertEquals(
            """[{"observable":"count$","data":5},{"id":"1","status":"success","data":"Hello, wörld 🤌!"}]""",
            run("return JSON.stringify(received)")
        )
    }

    @Test
    fun keepsConnectionWhenIframeSubscribes() {
        connect()

        val message = run(
            """
            const message = new Promise(resolve => addEventListener('message', resolve, { once: true }));
            const iframe = document.createElement('iframe');
            iframe.sandbox = 'allow-scripts';
            iframe.srcdoc = `<script>
                const subscribe = mode => fetch('https://peregrine/__rpc__/subscribe', { mode }).catch(() => {});
                Promise.all([subscribe('cors'), subscribe('no-cors')])
                    .then(() => parent.postMessage('done', '*'));
            </script>`;
            document.body.append(iframe);
            return (await message).data;
            """
        )
        assertEquals("done", message)

        run("port.postMessage(JSON.stringify({ id: '1', function: 'greet', data: 'again' }))")
        await("received.some(message => message.data === 'Hello, again!')")
    }

    @Test
    fun servesOnlyFilesInsideFolder() {
        fun fetch(path: String) = run(
            "const response = await fetch('$path'); return response.status + ' ' + await response.text()"
        )

        assertEquals("200 index", fetch("/"))
        assertEquals("200 text", fetch("/nested/with%20space.txt"))
        // Robolectric does not find this file.
        assertEquals("200 unicode", fetch("/w%C3%B6rld.txt"))
        assertEquals("200 percent", fetch("/100%25.txt"))
        assertEquals("200 escape", fetch("/a%2541.txt"))
        assertEquals("200 symbols", fetch("/a+b%20%231.txt"))
        assertEquals("404 Not Found", fetch("/secret.txt"))
        assertEquals("404 Not Found", fetch("/..%2Fsecret.txt"))
        assertEquals("404 Not Found", fetch("/%252e%252e%252fsecret.txt"))
        assertEquals("404 Not Found", fetch("/..%5Csecret.txt"))
        assertEquals("404 Not Found", fetch("/%252e%252e%255csecret.txt"))
    }

    @Test
    fun loadsImagesFromPathHandlers() {
        assertEquals(
            "3x2",
            run(
                """
                const image = new Image();
                image.src = 'https://peregrine/__user__/images/3x2.svg';
                await image.decode();
                return image.naturalWidth + 'x' + image.naturalHeight;
                """
            )
        )
    }

    @Test
    fun onlyAppCanFetchFromPathHandlers() {
        val url = "https://peregrine/__user__/images/3x2.svg"

        assertEquals("200 image/svg+xml", run(
            "const response = await fetch('$url'); return response.status + ' ' + (await response.blob()).type"
        ))
        assertEquals("TypeError", run(
            """
            const message = new Promise(resolve => addEventListener('message', resolve, { once: true }));
            const iframe = document.createElement('iframe');
            iframe.sandbox = 'allow-scripts';
            iframe.srcdoc = `<script>
                fetch('$url').then(() => 'loaded', error => error.name)
                    .then(result => parent.postMessage(result, '*'));
            </script>`;
            document.body.append(iframe);
            return (await message).data;
            """
        ))
    }

    @Test
    fun skipsInAudioFromPathHandlers() {
        assertEquals(
            "50 10",
            run(
                """
                const audio = new Audio('https://peregrine/__user__/audio/silence.wav');
                const skip = time => new Promise((resolve, reject) => {
                    audio.onerror = () => reject(audio.error.message);
                    audio.onseeked = () => resolve(audio.currentTime);
                    audio.currentTime = time;
                });
                await new Promise((resolve, reject) => {
                    audio.onerror = () => reject(audio.error.message);
                    audio.onloadedmetadata = resolve;
                });
                return await skip(50) + ' ' + await skip(10);
                """
            )
        )
    }

    @Test
    fun loadsIframes() {
        run(
            """
            window.loaded = [];
            addEventListener('message', event => loaded.push(event.data));
            const add = (attribute, value) => {
                const iframe = document.createElement('iframe');
                iframe[attribute] = value;
                document.body.append(iframe);
            };
            add('src', 'unknown:link');
            add('src', 'data:text/html,<script>parent.postMessage("data", "*")</script>');
            add('srcdoc', '<script>parent.postMessage("srcdoc", "*")</script>');
            """
        )
        await("loaded.includes('data') && loaded.includes('srcdoc')")

        assertEquals("https://app/", run("return location.href"))
    }

    @Test
    fun staysOnPageWhenNoAppCanOpenLink() {
        run("window.isSamePage = true; location.href = 'unknown:link'")
        // The link is handled after the script has finished.
        Thread.sleep(500)

        assertEquals("https://app/ true", run("return location.href + ' ' + window.isSamePage"))
    }

    @Test
    fun staysOnPageWhenFormPostsToOtherSite() {
        run(
            """
            window.isSamePage = true;
            const form = document.createElement('form');
            form.method = 'post';
            form.action = 'https://example.com/';
            document.body.append(form);
            form.submit();
            """
        )

        assertEquals("https://example.com/", openedUrls.poll(10, TimeUnit.SECONDS))
        // The web view gets its response after the link is opened.
        Thread.sleep(500)
        assertEquals("https://app/ true", run("return location.href + ' ' + window.isSamePage"))
    }

    @Test
    fun connectsAgainAfterReloadAndLink() {
        connect()

        evaluate("window.isOldPage = true; location.reload()")
        await("!window.isOldPage && document.readyState === 'complete'")
        connect()

        evaluate(
            """
            const link = document.createElement('a');
            link.href = '/nested/index.html';
            document.body.append(link);
            link.click();
            """
        )
        await("location.pathname === '/nested/index.html' && document.readyState === 'complete'")
        connect()

        run("port.postMessage(JSON.stringify({ id: '1', function: 'greet', data: 'again' }))")
        await("received.some(message => message.data === 'Hello, again!')")
    }

    /** Connects like `web/src/AndroidConnection.ts`. */
    private fun connect() {
        val result = run(
            """
            window.received = [];
            const connected = new Promise(resolve => {
                addEventListener('message', event => {
                    window.port = event.ports[0];
                    port.onmessage = ({ data }) => received.push(JSON.parse(data));
                    resolve(event.data);
                }, { once: true });
            });
            const response = await fetch('https://peregrine/__rpc__/subscribe');
            if (!response.ok || await connected !== 'peregrine:connect') throw 'Not connected';
            """
        )
        assertEquals("undefined", result)
    }

    private class ImagePathHandler : WebViewAssetLoader.PathHandler {
        override fun handle(path: String): WebResourceResponse {
            val (width, height) = path.removeSuffix(".svg").split("x")
            val svg = """<svg xmlns="http://www.w3.org/2000/svg" width="$width" height="$height"/>"""

            return WebResourceResponse("image/svg+xml", "UTF-8", svg.byteInputStream())
        }
    }

    private class AudioPathHandler : WebViewAssetLoader.PathHandler {
        override fun handle(path: String): WebResourceResponse {
            val rate = 8000
            val size = 60 * rate
            val wav = ByteBuffer.allocate(44 + size).order(ByteOrder.LITTLE_ENDIAN)
                .put("RIFF".toByteArray()).putInt(36 + size).put("WAVEfmt ".toByteArray()).putInt(16)
                .putShort(1).putShort(1).putInt(rate).putInt(rate).putShort(1).putShort(8)
                .put("data".toByteArray()).putInt(size)
            wav.array().fill(128.toByte(), fromIndex = 44)

            return WebResourceResponse("audio/wav", null, wav.array().inputStream())
        }
    }

    /** Evaluates an expression in the page and returns its result as JSON. */
    private fun evaluate(expression: String): String =
        checkNotNull(evaluate(expression, timeoutSeconds = 10)) { "No result: $expression" }

    /** Returns null if there is no result in time, such as when the page is replaced meanwhile. */
    private fun evaluate(expression: String, timeoutSeconds: Long): String? {
        val result = LinkedBlockingQueue<String>()
        scenario.onActivity { frame.webView.evaluateJavascript(expression, result::add) }

        return result.poll(timeoutSeconds, TimeUnit.SECONDS)
    }

    private fun await(condition: String) {
        val deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(10)

        while (evaluate(condition, timeoutSeconds = 1) != "true") {
            check(System.nanoTime() < deadline) { "Timed out: $condition" }
            Thread.sleep(50)
        }
    }

    /** Runs the body of an async function in the page and returns its result as text. */
    private fun run(body: String): String {
        evaluate(
            """
            window.result = null;
            (async () => { $body })().then(
                value => { result = { value: String(value) } },
                error => { result = { value: 'Error: ' + error } }
            );
            """
        )
        await("result !== null")

        return Json.decodeFromString(String.serializer(), evaluate("result.value"))
    }
}
