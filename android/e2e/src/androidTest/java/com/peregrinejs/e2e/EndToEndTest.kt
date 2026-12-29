package com.peregrinejs.e2e

import android.webkit.WebView
import androidx.fragment.app.FragmentActivity
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.webkit.WebViewAssetLoader
import com.peregrinejs.Event
import com.peregrinejs.WebFrame
import com.peregrinejs.WebFrameFragment
import com.peregrinejs.ext.uri
import kotlinx.coroutines.flow.MutableSharedFlow
import org.json.JSONTokener
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit

/**
 * The real web package with the real native library, and nothing faked in between.
 *
 * Only what needs both sides belongs here. Keep the same tests in `EndToEndTests.swift`.
 * See "End-to-end tests" in CONTRIBUTING.md.
 */
@RunWith(AndroidJUnit4::class)
class EndToEndTest {
    private lateinit var scenario: ActivityScenario<FragmentActivity>
    private val events = MutableSharedFlow<Event>(replay = 1, extraBufferCapacity = 3).apply { tryEmit(Event(0)) }

    @Before
    fun launch() {
        scenario = ActivityScenario.launch(FragmentActivity::class.java)
        scenario.onActivity { activity ->
            val configuration = WebFrame.Configuration(
                baseUrl = activity.assets.uri("www"),
                functions = mapOf(
                    "greet" to { call -> call.respond("Hello, ${call.request.text}!") },
                    "fail" to { call -> call.fail("It is broken", "BROKEN") },
                    "send" to { call ->
                        for (number in 1..3) events.tryEmit(Event(number))
                        call.respond()
                    },
                ),
                observables = mapOf("event$" to events),
                pathHandlers = mapOf("/assets/" to WebViewAssetLoader.AssetsPathHandler(activity)),
            )

            activity.supportFragmentManager.beginTransaction()
                .add(android.R.id.content, WebFrameFragment(WebFrame(activity, configuration)))
                .commitNow()
        }

        awaitPage()
    }

    @After
    fun close() = scenario.close()

    @Test
    fun functionRespondsAndFails() {
        assertEquals("Hello, wörld!", run("return await client.greet('wörld')"))
        assertEquals(
            "BROKEN: It is broken",
            run("return await client.fail().catch(({ code, message }) => code + ': ' + message)")
        )
    }

    @Test
    fun loopGetsEventsFromFunctionCalledAfterIt() {
        assertEquals("0,1,2,3", readEventsWhileSending())
        awaitNoSubscribers()
    }

    @Test
    fun worksAgainAfterReload() {
        assertEquals("0", run("return (await client.event$[Symbol.asyncIterator]().next()).value"))
        assertEquals(1, events.subscriptionCount.value)

        evaluate("window.isOldPage = true; location.reload()")
        awaitPage()

        assertEquals("0,1,2,3", readEventsWhileSending())
        assertEquals("Hello, again!", run("return await client.greet('again')"))
        awaitNoSubscribers()
    }

    private fun readEventsWhileSending() = run(
        """
        const events = [];
        const read = (async () => {
            for await (const event of client.event$) {
                if (events.push(event) === 4) break;
            }
        })();
        await client.send();
        await read;
        return events.join();
        """
    )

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
        await("No result: $body") { evaluate("result !== null") == "true" }

        return JSONTokener(evaluate("result.value")).nextValue() as String
    }

    /** Returns the result as JSON, or null if there is none, such as when the page is replaced meanwhile. */
    private fun evaluate(expression: String): String? {
        val result = LinkedBlockingQueue<String>()
        scenario.onActivity { activity ->
            val webView = activity.findViewById<WebView>(com.peregrinejs.R.id.webview)
            webView.evaluateJavascript(expression, result::add)
        }

        return result.poll(1, TimeUnit.SECONDS)
    }

    private fun awaitPage() = await("The page did not load the web package") {
        evaluate("!window.isOldPage && document.readyState === 'complete' && typeof client === 'object'") == "true"
    }

    private fun awaitNoSubscribers() = await("The native subscription did not end") {
        events.subscriptionCount.value == 0
    }

    private fun await(failure: String, condition: () -> Boolean) {
        val deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(10)

        while (!condition()) {
            check(System.nanoTime() < deadline) { failure }
            Thread.sleep(50)
        }
    }
}
