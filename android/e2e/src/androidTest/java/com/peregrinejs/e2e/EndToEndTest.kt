package com.peregrinejs.e2e

import android.app.Activity
import android.os.Handler
import android.os.Looper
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
            activity.supportFragmentManager.beginTransaction()
                .add(android.R.id.content, WebFrameFragment(createFrame(activity)))
                .commitNow()
        }

        awaitPage()
    }

    private fun createFrame(activity: Activity): WebFrame {
        val configuration = WebFrame.Configuration(
            baseUrl = activity.assets.uri("www"),
            functions = mapOf(
                "greet" to { call -> call.respond("Hello, ${call.request.text}!") },
                "fail" to { call -> call.fail("It is broken", "BROKEN") },
                "text" to { call -> call.respond<String?>(call.request.text) },
                "readString" to { call -> call.respond<String>(call.request.json()) },
                "readNumber" to { call -> call.respond<Double>(call.request.json()) },
                "readBool" to { call -> call.respond<Boolean>(call.request.json()) },
                "readOptional" to { call -> call.respond<String?>(call.request.json()) },
                "readNested" to { call -> call.respond<Map<String, List<Int>>>(call.request.json()) },
                "throwError" to { _ -> error("It is broken") },
                "respondAndThrow" to { call ->
                    call.respond("First")
                    error("Too late")
                },
                "send" to { call ->
                    for (number in 1..3) events.tryEmit(Event(number))
                    call.respond()
                },
                "sendSoon" to { call ->
                    call.respond()
                    Handler(Looper.getMainLooper()).postDelayed({ events.tryEmit(Event(1)) }, 200)
                },
            ),
            observables = mapOf("event$" to events),
            pathHandlers = mapOf("/assets/" to WebViewAssetLoader.AssetsPathHandler(activity)),
        )

        return WebFrame(activity, configuration)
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
    fun functionReadsValueAsJson() {
        assertEquals(
            """["5",5,false,null,null,{"a":[1,2]}]""",
            run(
                """
                return JSON.stringify([
                    await client.readString('5'),
                    await client.readNumber(5),
                    await client.readBool(false),
                    await client.readOptional(null),
                    await client.readOptional(),
                    await client.readNested({ a: [1, 2] }),
                ]);
                """
            )
        )
    }

    @Test
    fun functionReadsValueAsText() {
        assertEquals(
            """["{\"a\":1}","5","true",null,"{\"a\":[1,2]}","1970-01-01T00:00:00.000Z","a�"]""",
            run(
                """
                return JSON.stringify([
                    await client.text('{"a":1}'),
                    await client.text(5),
                    await client.text(true),
                    await client.text(),
                    await client.text({ a: [1, 2] }),
                    await client.text(new Date(0)),
                    await client.text('a😀'.slice(0, 2)),
                ]);
                """
            )
        )
    }

    @Test
    fun functionThatRespondsWithoutValueReturnsNull() {
        assertEquals("null", run("return String(await client.send())"))
    }

    @Test
    fun functionThatThrowsFailsItsCall() {
        assertEquals(
            "null,It is broken,Hello, again!",
            run(
                """
                const error = await client.throwError().catch(error => error);
                return [error.code, error.message, await client.greet('again')].map(String).join();
                """
            )
        )
    }

    @Test
    fun functionThatRespondsAndThenThrowsKeepsItsResponse() {
        assertEquals(
            "First,Hello, again!",
            run("return [await client.respondAndThrow(), await client.greet('again')].join()")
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

    @Test
    fun severalClientsWorkAtTheSameTime() {
        assertEquals(
            "0,1,2,3 0,1,2,3 Hello, first! Hello, second!",
            run(
                """
                const clients = [client, new Peregrine.ProxyClient()];
                const reads = clients.map(async ({ event$ }) => {
                    const events = [];
                    for await (const event of event$) {
                        if (events.push(event) === 4) return events.join();
                    }
                });
                await Promise.all(clients.map(({ greet }) => greet('both')));
                await clients[1].send();
                return [
                    ...await Promise.all(reads),
                    await clients[0].greet('first'),
                    await clients[1].greet('second'),
                ].join(' ');
                """
            )
        )
        awaitNoSubscribers()
    }

    @Test
    fun iframeOfAppHasItsOwnClient() {
        assertEquals(
            "0 0 Hello, iframe!",
            run(
                """
                window.iframe = document.createElement('iframe');
                iframe.src = '/';
                const loaded = new Promise(resolve => { iframe.onload = resolve });
                document.body.append(iframe);
                await loaded;
                const other = iframe.contentWindow.eval('client');
                window.loops = [client, other].map(({ event$ }) => event$[Symbol.asyncIterator]());
                const events = await Promise.all(loops.map(loop => loop.next()));
                return [...events.map(({ value }) => value), await other.greet('iframe')].join(' ');
                """
            )
        )
        assertEquals(2, events.subscriptionCount.value)

        run(
            """
            await client.sendSoon();
            const end = performance.now() + 1000;
            while (performance.now() < end);
            iframe.remove();
            """
        )
        await("The subscription of the iframe did not end") { events.subscriptionCount.value == 1 }
        assertEquals("Hello, page!", run("return await client.greet('page')"))
    }

    @Test
    fun leavingPageEndsItsSubscriptions() {
        assertEquals("0", run("return (await client.event$[Symbol.asyncIterator]().next()).value"))
        assertEquals(1, events.subscriptionCount.value)

        evaluate("location.href = '/empty.html'")
        awaitNoSubscribers()
    }

    @Test
    fun leavingPageThatWroteItsDocumentAgainEndsItsSubscriptions() {
        assertEquals("0", run("return (await client.event$[Symbol.asyncIterator]().next()).value"))

        // This removes the listeners of the web package.
        evaluate("document.open(); document.write('New'); document.close()")
        evaluate("window.isOldPage = true; location.href = '/'")
        awaitPage()

        assertEquals("0,1,2,3", readEventsWhileSending())
        awaitNoSubscribers()
    }

    @Test
    fun newPageKeepsSubscriptionThatItStartsAtOnce() {
        assertEquals("0", run("return (await client.event$[Symbol.asyncIterator]().next()).value"))

        evaluate("window.isOldPage = true; location.href = '/subscribed.html'")
        awaitPage()

        assertEquals(
            "0,1,2,3",
            run(
                """
                const wait = () => new Promise(resolve => setTimeout(resolve, 50));
                while (events.length < 1) await wait();
                await client.send();
                while (events.length < 4) await wait();
                return events.join();
                """
            )
        )
        await("The old subscription did not end") { events.subscriptionCount.value == 1 }
    }

    @Test
    fun changingOnlyTheHashOrStateKeepsSubscriptions() {
        assertEquals(
            "0,1,2,3",
            run(
                """
                const loop = client.event$[Symbol.asyncIterator]();
                const events = [(await loop.next()).value];
                const wait = () => new Promise(resolve => setTimeout(resolve, 500));
                location.hash = 'hash';
                await wait();
                history.pushState(null, '', '#state');
                await wait();
                await client.send();
                while (events.length < 4) events.push((await loop.next()).value);
                return events.join();
                """
            )
        )
        assertEquals(1, events.subscriptionCount.value)
    }

    @Test
    fun navigationThatStaysOnPageKeepsItsLoops() {
        assertEquals(
            "0,1,2,3",
            run(
                """
                const loop = client.event$[Symbol.asyncIterator]();
                const events = [(await loop.next()).value];
                const wait = () => new Promise(resolve => setTimeout(resolve, 500));
                location.href = 'empty.html';
                stop();
                await wait();
                location.href = 'download.zip';
                await wait();
                await client.send();
                while (events.length < 4) events.push((await loop.next()).value);
                return events.join();
                """
            )
        )
        assertEquals(1, events.subscriptionCount.value)
    }

    @Test
    fun loopKeepsGettingEventsInNewActivity() {
        assertEquals(
            "0",
            run("window.loop = client.event$[Symbol.asyncIterator](); return (await loop.next()).value")
        )

        showInNewActivity()

        assertEquals(
            "1,2,3 Hello, again!",
            run(
                """
                await client.send();
                const events = [];
                while (events.length < 3) events.push((await loop.next()).value);
                return events.join() + ' ' + await client.greet('again');
                """
            )
        )
        assertEquals(1, events.subscriptionCount.value)
    }

    private fun showInNewActivity() {
        scenario.recreate()
        scenario.onActivity { activity ->
            val fragment = activity.supportFragmentManager.fragments.single() as WebFrameFragment

            fragment.frame = createFrame(activity)
        }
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
