package com.peregrinejs

import android.app.Activity
import android.app.AlertDialog
import android.app.Instrumentation
import android.content.ClipData
import android.content.ContentValues
import android.content.Intent
import android.net.Uri
import android.os.Process
import android.os.SystemClock
import android.provider.MediaStore
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.webkit.WebResourceResponse
import androidx.activity.OnBackPressedCallback
import androidx.fragment.app.Fragment
import androidx.fragment.app.FragmentActivity
import androidx.fragment.app.FragmentTransaction
import androidx.lifecycle.Lifecycle
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.webkit.WebViewAssetLoader
import com.peregrinejs.ext.uri
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.map
import kotlinx.serialization.builtins.serializer
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.util.concurrent.CountDownLatch
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import kotlin.concurrent.thread

/**
 * What the unit tests have to fake: a page in a real web view, with real message channels.
 *
 * Run these with a device or emulator and `./gradlew connectedCheck`.
 */
@RunWith(AndroidJUnit4::class)
class WebViewTest {
    private lateinit var scenario: ActivityScenario<FragmentActivity>
    private lateinit var session: WebFrameSession
    private val openedUrls = LinkedBlockingQueue<String>()
    private val calls = LinkedBlockingQueue<Call>()
    private val imageRequests = AtomicInteger()
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val links = object : Instrumentation.ActivityMonitor() {
        override fun onStartActivity(intent: Intent): Instrumentation.ActivityResult? {
            if (intent.scheme != "https") return null

            openedUrls.add(intent.dataString)

            return Instrumentation.ActivityResult(Activity.RESULT_CANCELED, null)
        }
    }

    @Before
    fun launch() {
        instrumentation.addMonitor(links)
        scenario = ActivityScenario.launch(FragmentActivity::class.java)
        scenario.onActivity { activity ->
            val fragment = WebFrameFragment(createFrame(activity))

            activity.supportFragmentManager.beginTransaction().add(android.R.id.content, fragment).commitNow()
            session = fragment.viewModel.session
        }

        awaitFirstPage()
    }

    private fun createFrame(activity: Activity): WebFrame {
        val configuration = WebFrame.Configuration(
            // Test assets are in the test app, not in the library
            baseUrl = activity.assets.uri("www"),
            functions = mapOf(
                "greet" to { call -> call.respond("Hello, ${call.request.text}!") },
                "wait" to { call -> calls.add(call) },
            ),
            observables = mapOf("count$" to MutableStateFlow(5).map { Event(it) }),
            pathHandlers = mapOf(
                "/images/" to ImagePathHandler(),
                "/assets/" to WebViewAssetLoader.AssetsPathHandler(activity),
            ),
        )

        return WebFrame(activity, configuration)
    }

    private fun awaitFirstPage() = await("location.href === 'https://app/' && document.readyState === 'complete'")

    @After
    fun close() {
        scenario.close()
        instrumentation.removeMonitor(links)
    }

    @Test
    fun connectsAndExchangesMessages() {
        connect()
        run("port.postMessage(JSON.stringify({ type: 'subscribe', id: '1', observable: 'count$' }))")
        run("port.postMessage(JSON.stringify({ id: '2', function: 'greet', data: 'wörld 🤌' }))")
        await("received.length === 2")

        assertEquals(
            """[{"type":"event","id":"1","status":"next","data":5},{"type":"response","id":"2","status":"success","data":"Hello, wörld 🤌!"}]""",
            run("return JSON.stringify(received)")
        )
    }

    @Test
    fun keepsConnectionWhenIframeConnects() {
        connect()

        val message = run(
            """
            const message = new Promise(resolve => addEventListener('message', resolve, { once: true }));
            const iframe = document.createElement('iframe');
            iframe.sandbox = 'allow-scripts';
            iframe.srcdoc = `<script>
                const connect = mode => fetch('https://peregrine/__rpc__/connect/iframe', { mode }).catch(() => {});
                Promise.all([connect('cors'), connect('no-cors')])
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
        assertEquals("200 nested index", fetch("/nested/"))
        assertEquals("404 Not Found", fetch("/no-index/"))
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
        val missingUrl = "https://peregrine/__user__/other/a.txt"
        assertEquals("404 No path handler found for URL: $missingUrl.", run(
            "const response = await fetch('$missingUrl'); return response.status + ' ' + await response.text()"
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
    fun addsMissingSlashToFolder() {
        assertEquals("404", run("return (await fetch('/nested')).status"))
        assertEquals(
            "https://app/100%25%20new/?query#hash new index",
            run(
                """
                const iframe = document.createElement('iframe');
                iframe.src = '/100%25%20new?query#hash';
                document.body.append(iframe);
                const { contentWindow } = iframe;
                while (!contentWindow.location.pathname.endsWith('/100%25%20new/') ||
                    contentWindow.document.readyState !== 'complete') {
                    await new Promise(resolve => setTimeout(resolve, 10));
                }
                return contentWindow.location.href + ' ' + contentWindow.document.body.innerText;
                """
            )
        )

        evaluate("setTimeout(() => location.href = '/nested?query#hash')")
        await("location.href === 'https://app/nested/?query#hash' && document.readyState === 'complete'")
        assertEquals("nested index", run("return document.body.innerText"))
        assertEquals("text", run("return (await fetch('with%20space.txt')).text()"))

        evaluate("setTimeout(() => history.back())")
        await("location.href === 'https://app/' && document.readyState === 'complete'")
    }

    @Test
    fun showsAppOnRoutes() {
        fun awaitApp(url: String) =
            await("location.href === '$url' && document.title === '' && document.body?.innerText === 'index'")

        val route = "https://app/users/jane.doe?query#hash"

        run("history.pushState(null, '', '$route'); document.title = 'old'")
        evaluate("setTimeout(() => location.reload())")
        awaitApp(route)

        evaluate("setTimeout(() => location.href = '/settings')")
        awaitApp("https://app/settings")
        evaluate("setTimeout(() => history.back())")
        awaitApp(route)
        evaluate("setTimeout(() => history.forward())")
        awaitApp("https://app/settings")
    }

    @Test
    fun showsAppOnlyForPages() {
        assertEquals(
            "404 failed failed index",
            run(
                """
                const load = (tag, properties) => new Promise(resolve => {
                    const element = Object.assign(document.createElement(tag), properties);
                    element.onload = () => resolve(element.contentDocument?.body.innerText ?? 'loaded');
                    element.onerror = () => resolve('failed');
                    document.body.append(element);
                });
                return [
                    (await fetch('/missing', { headers: { Accept: 'text/html' } })).status,
                    await load('script', { src: '/missing' }),
                    await load('img', { src: '/missing' }),
                    await load('iframe', { src: '/missing' }),
                ].join(' ');
                """
            )
        )
    }

    @Test
    fun streamsWebAssembly() {
        assertEquals(
            "[object WebAssembly.Module]",
            run(
                """
                const { module } = await WebAssembly.instantiateStreaming(fetch('/module.wasm'));
                return String(module);
                """
            )
        )
    }

    @Test
    fun skipsInAudio() {
        for (url in listOf("/silence.mp3", "https://peregrine/__user__/assets/www/silence.mp3")) {
            assertEquals(url, "50 10", run(
                """
                const audio = new Audio('$url');
                const wait = name => new Promise((resolve, reject) => {
                    audio.addEventListener(name, resolve, { once: true });
                    audio.onerror = () => reject(audio.error.message);
                });
                const skip = async time => {
                    audio.currentTime = time;
                    await wait('seeked');
                    return audio.currentTime;
                };
                await wait('loadedmetadata');
                return await skip(50) + ' ' + await skip(10);
                """
            ))
        }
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
    fun opensNewWindowsOfAppInSameWebView() {
        evaluate("setTimeout(() => window.open('/nested/index.html'))")
        await("location.pathname === '/nested/index.html' && document.readyState === 'complete'")

        evaluate(
            """
            const link = document.createElement('a');
            link.href = '/';
            link.target = '_blank';
            document.body.append(link);
            link.click();
            """
        )
        await("location.pathname === '/' && document.readyState === 'complete'")

        evaluate("window.open(); window.open('https://example.com/')")
        assertEquals("https://example.com/", openedUrls.poll(10, TimeUnit.SECONDS))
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

    @Test
    fun survivesResponseWhenPageReconnectsMeanwhile() {
        connect()
        run("port.postMessage(JSON.stringify({ id: '1', function: 'wait' }))")
        val call = checkNotNull(calls.poll(10, TimeUnit.SECONDS))
        val isEncoding = CountDownLatch(1)
        val isReconnected = CountDownLatch(1)
        val slowData = object : AbstractMap<String, JsonElement>() {
            override val entries: Set<Map.Entry<String, JsonElement>>
                get() {
                    isEncoding.countDown()
                    isReconnected.await()
                    return emptySet()
                }
        }

        val response = thread { call.respond(JsonObject(slowData)) }
        isEncoding.await()
        connect()
        isReconnected.countDown()
        response.join()

        run("port.postMessage(JSON.stringify({ id: '2', function: 'greet', data: 'again' }))")
        await("received.some(message => message.data === 'Hello, again!')")
    }

    @Test
    fun receivesEveryResponseFromBackgroundThreads() {
        connect()
        run("for (let i = 0; i < 200; i++) port.postMessage(JSON.stringify({ id: String(i), function: 'wait' }))")
        val waiting = List(200) { checkNotNull(calls.poll(10, TimeUnit.SECONDS)) }

        waiting.chunked(50)
            .map { chunk -> thread { chunk.forEach { it.respond(it.request.id) } } }
            .forEach(Thread::join)

        await("received.length === 200")
        assertEquals("true", run("return received.every(({ id, data }) => id === data)"))
        assertEquals("true", run(
            """
            const ids = received.map(({ id }) => Number(id));
            return [0, 1, 2, 3].every(thread => {
                const own = ids.filter(id => Math.floor(id / 50) === thread);
                return own.length === 50 && own.every((id, i) => id === thread * 50 + i);
            });
            """
        ))
    }

    @Test
    fun survivesResponseAfterFragmentIsRemoved() {
        connect()
        run("port.postMessage(JSON.stringify({ id: '1', function: 'wait' }))")
        val call = checkNotNull(calls.poll(10, TimeUnit.SECONDS))
        scenario.onActivity { activity ->
            val manager = activity.supportFragmentManager
            manager.beginTransaction().remove(manager.fragments.single()).commitNow()
        }

        thread { call.respond("late") }.join()
        scenario.onActivity { }
    }

    @Test
    fun answersPageWhileNoViewShowsIt() {
        connect()
        changeFragments { detach(it) }

        run("port.postMessage(JSON.stringify({ id: '1', function: 'greet', data: 'you' }))")
        await("received.length === 1")

        assertEquals("\"hidden\"", evaluate("document.visibilityState"))
        assertEquals("Hello, you!", run("return received[0].data"))
    }

    @Test
    fun keepsPageInNewActivity() {
        run("window.isKept = true")

        showInNewActivity()

        await("document.visibilityState === 'visible'")
        assertEquals("true", evaluate("isKept"))
    }

    @Test
    fun showsDialogsInNewActivity() {
        showInNewActivity()

        evaluate("setTimeout(() => { alert('Hello'); window.isAlertClosed = true })")

        // Without a dialog, the alert returns at once. With one, the page waits and gives no result.
        Thread.sleep(1_000)
        assertNull(evaluate("isAlertClosed", timeoutSeconds = 2))
    }

    @Test
    fun endsPageWhenFragmentIsRemoved() {
        run("setInterval(() => fetch('https://peregrine/__user__/images/1x1.svg'), 100)")
        while (imageRequests.get() < 3) Thread.sleep(50)

        changeFragments { remove(it) }

        Thread.sleep(500)
        val requests = imageRequests.get()
        // A page that is only hidden still runs its timers once a second.
        Thread.sleep(3_000)
        assertEquals(requests, imageRequests.get())
    }

    private fun showInNewActivity() {
        scenario.recreate()
        scenario.onActivity { activity ->
            val fragment = activity.supportFragmentManager.fragments.single() as WebFrameFragment

            fragment.frame = createFrame(activity)
        }
    }

    private fun addFileInput() {
        run(
            """
            window.events = [];
            const input = document.createElement('input');
            input.type = 'file';
            input.style.cssText = 'position: fixed; left: 0; top: 0; width: 100px; height: 100px';
            input.addEventListener('click', () => { window.isTapped = true });
            for (const name of ['change', 'cancel']) {
                input.addEventListener(name, async () => {
                    const texts = await Promise.all([...input.files].map(async file => file.name + '=' + await file.text()));
                    events.push(name + ' ' + texts);
                });
            }
            document.body.append(input);
            """
        )
    }

    private fun shareFile(name: String, text: String): Uri {
        val resolver = instrumentation.targetContext.contentResolver
        val values = ContentValues().apply { put(MediaStore.Downloads.DISPLAY_NAME, name) }
        val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)!!

        resolver.openOutputStream(uri)!!.use { it.write(text.toByteArray()) }

        return uri
    }

    @Test
    fun givesPhotoFromCameraToFileInput() {
        val resolver = instrumentation.targetContext.contentResolver
        var photo: Uri? = null
        addFileInput()
        run("Object.assign(document.querySelector('input'), { accept: 'image/*', capture: 'environment' })")

        tapFileInput { camera ->
            assertEquals(MediaStore.ACTION_IMAGE_CAPTURE, camera.action)
            photo = camera.getParcelableExtra(MediaStore.EXTRA_OUTPUT)
            resolver.openOutputStream(photo!!)!!.use { it.write("photo".toByteArray()) }

            Instrumentation.ActivityResult(Activity.RESULT_OK, null)
        }
        await("events.length === 1")
        assertEquals("change ${photo!!.lastPathSegment}=photo", run("return events[0]"))

        run("const input = document.querySelector('input'); input.removeAttribute('capture'); input.value = ''")
        tapFileInput { chooser ->
            val cameras = chooser.getParcelableArrayExtra(Intent.EXTRA_INITIAL_INTENTS)!!.map { (it as Intent).action }
            assertEquals(Intent.ACTION_CHOOSER, chooser.action)
            assertEquals(listOf(MediaStore.ACTION_IMAGE_CAPTURE), cameras)

            Instrumentation.ActivityResult(Activity.RESULT_OK, Intent().setData(photo))
        }
        await("events.length === 2")
        assertEquals("cancel ", run("return events[1]"))

        val withUser = photo!!.buildUpon().encodedAuthority("${Process.myUserHandle().hashCode()}@${photo!!.authority}").build()
        tapFileInput { Instrumentation.ActivityResult(Activity.RESULT_OK, Intent().setData(withUser)) }
        await("events.length === 3")
        assertEquals("cancel ", run("return events[2]"))
    }

    @Test
    fun givesPickedFilesToFileInput() {
        val files = listOf(shareFile("peregrine-a.txt", "first"), shareFile("peregrine-b.txt", "second"))

        try {
            givesPickedFilesToFileInput(files)
        } finally {
            files.forEach { instrumentation.targetContext.contentResolver.delete(it, null, null) }
        }
    }

    private fun givesPickedFilesToFileInput(files: List<Uri>) {
        addFileInput()

        tapFileInput(Activity.RESULT_OK, Intent().setData(files[0]))
        await("events.length === 1")
        assertEquals("change peregrine-a.txt=first", run("return events[0]"))

        run("document.querySelector('input').multiple = true")
        val clip = ClipData.newRawUri(null, files[0]).apply {
            addItem(ClipData.Item(files[1]))
        }
        tapFileInput(Activity.RESULT_OK, Intent().apply { clipData = clip })
        await("events.length === 2")
        assertEquals("change peregrine-a.txt=first,peregrine-b.txt=second", run("return events[1]"))

        run("document.querySelector('input').value = ''")
        tapFileInput(Activity.RESULT_CANCELED, null)
        await("events.length === 3")
        assertEquals("cancel ", run("return events[2]"))

        val privateFile = Uri.fromFile(File(instrumentation.targetContext.cacheDir, "a.txt").apply { writeText("first") })
        tapFileInput(Activity.RESULT_OK, Intent().setData(privateFile))
        await("events.length === 4")
        assertEquals("cancel ", run("return events[3]"))

        run("document.querySelector('input').accept = '.pdf'")
        tapFileInput(Activity.RESULT_CANCELED, null, type = "application/pdf")
        await("events.length === 5")
    }

    @Test
    fun opensFilePickerInNewActivity() {
        run(
            """
            const input = document.createElement('input');
            input.type = 'file';
            input.style.cssText = 'position: fixed; left: 0; top: 0; width: 100px; height: 100px';
            input.addEventListener('click', () => { window.isTapped = true });
            input.addEventListener('cancel', () => { window.isCancelled = true });
            document.body.append(input);
            """
        )

        showInNewActivity()
        tapFileInput(Activity.RESULT_CANCELED, null)

        await("window.isCancelled === true")
    }

    private fun tapFileInput(resultCode: Int, result: Intent?, type: String = "*/*") {
        tapFileInput { opened ->
            val picker = opened.getParcelableExtra(Intent.EXTRA_INTENT) ?: opened

            assertEquals(Intent.ACTION_GET_CONTENT, picker.action)
            assertTrue(picker.hasCategory(Intent.CATEGORY_OPENABLE))
            assertEquals(type, picker.type)

            Instrumentation.ActivityResult(resultCode, result)
        }
    }

    private fun tapFileInput(answer: (Intent) -> Instrumentation.ActivityResult) {
        val opened = object : Instrumentation.ActivityMonitor() {
            override fun onStartActivity(intent: Intent) = answer(intent)
        }
        instrumentation.addMonitor(opened)

        try {
            run("window.isTapped = false")
            tap(50f, 50f)
            awaitTrue("Picker is opened", timeoutSeconds = 30) { opened.hits > 0 }
        } finally {
            instrumentation.removeMonitor(opened)
        }
    }

    @Test
    fun backButtonGoesThroughHistory() {
        openRoute("/settings")
        openRoute("/settings/account")

        pressBack()
        await("location.pathname === '/settings'")
        pressBack()
        await("location.pathname === '/'")
        awaitBackButton(taken = false)

        tapPage()
        evaluate("location.href = '/nested/index.html'")
        await("location.pathname === '/nested/index.html' && document.readyState === 'complete'")
        pressBack()
        await("location.pathname === '/' && document.readyState === 'complete'")
        awaitBackButton(taken = false)
    }

    @Test
    fun backButtonFollowsHistoryOfPage() {
        tapPage()
        evaluate("location.hash = 'details'")
        awaitBackButton(taken = true)

        evaluate("history.back()")
        awaitBackButton(taken = false)
        evaluate("history.forward()")
        awaitBackButton(taken = true)

        evaluate("history.replaceState({}, '', '/replaced')")
        pressBack()
        await("location.href === 'https://app/'")
        awaitBackButton(taken = false)
    }

    @Test
    fun backKeyClosesDialogThenGoesBackThenLeavesApp() {
        openRoute("/settings")
        lateinit var dialog: AlertDialog
        scenario.onActivity { dialog = AlertDialog.Builder(it).setMessage("Dialog").show() }
        awaitTrue("Dialog has focus") { dialog.window!!.decorView.hasWindowFocus() }

        pressBackKey()
        awaitTrue("Dialog is closed") { !dialog.isShowing }
        assertEquals("/settings", run("return location.pathname"))

        awaitTrue("Page has focus") { session.webView.hasWindowFocus() }
        pressBackKey()
        await("location.pathname === '/'")
        awaitBackButton(taken = false)

        pressBackKey()
        awaitTrue("App is left") { scenario.state != Lifecycle.State.RESUMED }
    }

    @Test
    fun backButtonRemovesFragmentOnBackStackFirst() {
        openRoute("/settings")
        scenario.onActivity { activity ->
            val manager = activity.supportFragmentManager
            manager.beginTransaction()
                .add(android.R.id.content, Fragment(android.R.layout.simple_list_item_1))
                .addToBackStack(null)
                .commit()
            manager.executePendingTransactions()
        }
        InstrumentationRegistry.getInstrumentation().waitForIdleSync()

        pressBack()
        awaitTrue("Fragment is removed") { fragmentCount() == 1 }
        assertEquals("/settings", run("return location.pathname"))

        pressBack()
        await("location.pathname === '/'")
        awaitBackButton(taken = false)
    }

    @Test
    fun backButtonWorksAfterViewIsShownAgain() {
        openRoute("/settings")
        lateinit var fragment: Fragment

        changeFragments {
            fragment = it
            detach(it)
        }
        awaitBackButton(taken = false)
        scenario.onActivity { it.supportFragmentManager.beginTransaction().attach(fragment).commitNow() }

        pressBack()
        await("location.pathname === '/'")
        awaitBackButton(taken = false)
    }

    @Test
    fun backButtonGoesThroughHistoryInNewActivity() {
        openRoute("/settings")
        openRoute("/settings/account")

        showInNewActivity()

        pressBack()
        await("location.pathname === '/settings'")
        pressBack()
        await("location.pathname === '/'")
        awaitBackButton(taken = false)
    }

    @Test
    fun backButtonGoesToWebAppOnTop() {
        openRoute("/settings")
        val firstSession = session
        scenario.onActivity { activity ->
            val second = WebFrameFragment(createFrame(activity))

            activity.supportFragmentManager.beginTransaction().add(android.R.id.content, second, "second").commitNow()
            session = second.viewModel.session
        }
        awaitFirstPage()
        awaitBackButton(taken = false)

        openRoute("/account")
        pressBack()
        await("location.pathname === '/'")
        awaitBackButton(taken = false)

        session = firstSession
        assertEquals("/settings", run("return location.pathname"))
        removeFragment("second")
        pressBack()
        await("location.pathname === '/'")
    }

    @Test
    fun passesBackButtonOnAfterIframeWentBack() {
        run(
            """
            window.iframe = document.createElement('iframe');
            iframe.src = '/nested/index.html';
            document.body.append(iframe);
            await new Promise(resolve => { iframe.onload = resolve });
            """
        )
        tapPage()
        run("iframe.contentWindow.location.hash = 'details'")
        openRoute("/settings")

        pressBack()
        await("location.pathname === '/'")
        pressBack()
        await("iframe.contentWindow.location.hash === ''")
        assertEquals("/", run("return location.pathname"))

        val nextCallback = object : OnBackPressedCallback(false) {
            override fun handleOnBackPressed() {
                isEnabled = false
            }
        }
        scenario.onActivity { it.onBackPressedDispatcher.addCallback(nextCallback) }
        // The fragment adds its callback again, which puts it before the other one.
        scenario.moveToState(Lifecycle.State.CREATED)
        scenario.moveToState(Lifecycle.State.RESUMED)
        awaitBackButton(taken = true)
        scenario.onActivity { nextCallback.isEnabled = true }

        pressBack()
        awaitBackButton(taken = false)

        openRoute("/settings")
    }

    @Test
    fun backButtonIsFreeWhileFragmentIsHiddenOrCovered() {
        openRoute("/settings")

        changeFragments { hide(it) }
        awaitBackButton(taken = false)
        changeFragments { show(it) }
        awaitBackButton(taken = true)

        changeFragments { add(android.R.id.content, Fragment(android.R.layout.simple_list_item_1), "cover") }
        awaitBackButton(taken = false)
        scenario.onActivity { it.supportFragmentManager.findFragmentByTag("cover")!!.requireView().visibility = View.GONE }
        awaitBackButton(taken = true)
        removeFragment("cover")

        scenario.onActivity { it.findViewById<View>(android.R.id.content).visibility = View.GONE }
        awaitBackButton(taken = false)
        scenario.onActivity { it.findViewById<View>(android.R.id.content).visibility = View.VISIBLE }
        awaitBackButton(taken = true)

        changeFragments { setMaxLifecycle(it, Lifecycle.State.STARTED) }
        awaitBackButton(taken = false)
        changeFragments { setMaxLifecycle(it, Lifecycle.State.RESUMED) }
        awaitBackButton(taken = true)

        assertEquals("/settings", run("return location.pathname"))
    }

    @Test
    fun appCanHandleBackButtonItself() {
        var presses = 0
        scenario.onActivity { activity ->
            activity.onBackPressedDispatcher.addCallback(activity, object : OnBackPressedCallback(true) {
                override fun handleOnBackPressed() {
                    presses++
                }
            })
        }
        openRoute("/settings")
        scenario.moveToState(Lifecycle.State.CREATED)
        scenario.moveToState(Lifecycle.State.RESUMED)

        pressBack()

        assertEquals(1, presses)
        assertEquals("/settings", run("return location.pathname"))
    }

    private fun changeFragments(change: FragmentTransaction.(Fragment) -> Unit) = scenario.onActivity { activity ->
        val manager = activity.supportFragmentManager
        manager.beginTransaction().apply { change(manager.fragments.first()) }.commitNow()
    }

    private fun fragmentCount(): Int {
        var count = 0
        scenario.onActivity { count = it.supportFragmentManager.fragments.size }
        return count
    }

    private fun removeFragment(tag: String) = scenario.onActivity { activity ->
        val manager = activity.supportFragmentManager
        manager.beginTransaction().remove(manager.findFragmentByTag(tag)!!).commitNow()
    }

    private fun openRoute(path: String) {
        tapPage()
        evaluate("history.pushState({}, '', '$path')")
        awaitBackButton(taken = true)
    }

    /** The web view skips pages that the user did not touch when it goes back. */
    private fun tapPage() {
        run("window.isTapped = false; addEventListener('touchend', () => { isTapped = true }, { once: true })")
        tap(session.webView.width / 2f, session.webView.height * 0.9f)
    }

    /** Taps until the page sets `isTapped`. */
    private fun tap(x: Float, y: Float) {
        val deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(30)

        // The web view drops taps until it has drawn the page, which is slow in CI.
        while (evaluate("isTapped", timeoutSeconds = 1) != "true") {
            check(System.nanoTime() < deadline) { "The page got no tap" }
            scenario.onActivity {
                val time = SystemClock.uptimeMillis()
                for (action in listOf(MotionEvent.ACTION_DOWN, MotionEvent.ACTION_UP)) {
                    val event = MotionEvent.obtain(time, time, action, x, y, 0)
                    session.webView.dispatchTouchEvent(event)
                    event.recycle()
                }
            }
            Thread.sleep(500)
        }
    }

    private fun pressBack() {
        awaitBackButton(taken = true)
        scenario.onActivity { it.onBackPressedDispatcher.onBackPressed() }
    }

    private fun pressBackKey() =
        InstrumentationRegistry.getInstrumentation().sendKeyDownUpSync(KeyEvent.KEYCODE_BACK)

    private fun awaitBackButton(taken: Boolean) = awaitTrue("Back button taken: $taken") {
        var isTaken = false
        scenario.onActivity { isTaken = it.onBackPressedDispatcher.hasEnabledCallbacks() }
        isTaken == taken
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
            const response = await fetch('https://peregrine/__rpc__/connect/page');
            if (!response.ok || await connected !== 'peregrine:connect:page') throw 'Not connected';
            """
        )
        assertEquals("undefined", result)
    }

    private inner class ImagePathHandler : WebViewAssetLoader.PathHandler {
        override fun handle(path: String): WebResourceResponse {
            imageRequests.incrementAndGet()

            val (width, height) = path.removeSuffix(".svg").split("x")
            val svg = """<svg xmlns="http://www.w3.org/2000/svg" width="$width" height="$height"/>"""

            return WebResourceResponse("image/svg+xml", "UTF-8", svg.byteInputStream())
        }
    }

    /** Evaluates an expression in the page and returns its result as JSON. */
    private fun evaluate(expression: String): String =
        checkNotNull(evaluate(expression, timeoutSeconds = 10)) { "No result: $expression" }

    /** Returns null if there is no result in time, such as when the page is replaced meanwhile. */
    private fun evaluate(expression: String, timeoutSeconds: Long): String? {
        val result = LinkedBlockingQueue<String>()
        scenario.onActivity { session.webView.evaluateJavascript(expression, result::add) }

        return result.poll(timeoutSeconds, TimeUnit.SECONDS)
    }

    private fun await(condition: String) =
        awaitTrue(condition) { evaluate(condition, timeoutSeconds = 1) == "true" }

    private fun awaitTrue(description: String, timeoutSeconds: Long = 10, isTrue: () -> Boolean) {
        val deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(timeoutSeconds)

        while (!isTrue()) {
            check(System.nanoTime() < deadline) { "Timed out: $description" }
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
