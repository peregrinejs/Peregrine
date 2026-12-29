package com.peregrinejs

import android.content.Context
import android.net.Uri
import android.os.Bundle
import android.os.Looper
import android.webkit.WebMessage
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import androidx.fragment.app.FragmentActivity
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.webkit.WebViewAssetLoader
import com.peregrinejs.ext.uri
import org.junit.Assert.assertEquals
import org.robolectric.Robolectric
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.android.controller.ActivityController
import org.robolectric.fakes.RoboWebMessagePort
import org.robolectric.shadow.api.Shadow
import java.util.concurrent.ExecutionException
import java.util.concurrent.FutureTask
import kotlin.concurrent.thread

internal class TestViewModel : ViewModel() {
    var frame: WebFrame? = null
}

/** Set up like in the README. */
internal class TestActivity : FragmentActivity() {
    companion object {
        lateinit var createFrame: (Context) -> WebFrame
    }

    lateinit var frame: WebFrame

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val model = ViewModelProvider(this)[TestViewModel::class.java]

        // Robolectric gives every test a new application, but an AndroidViewModel would get the first one.
        frame = model.frame ?: createFrame(application).also {
            model.frame = it
            model.addCloseable(it)
        }

        val fragment = supportFragmentManager.findFragmentById(android.R.id.content) as? WebFrameFragment
            ?: WebFrameFragment().also {
                supportFragmentManager.beginTransaction().add(android.R.id.content, it).commit()
            }

        fragment.frame = frame
    }
}

/**
 * An activity showing a [WebFrameFragment].
 *
 * By default, it serves the web app in `src/test/assets/www/`.
 */
internal class TestApp(
    baseUrl: Uri = RuntimeEnvironment.getApplication().assets.uri("www"),
    functions: RemoteFunctions = emptyMap(),
    observables: RemoteObservables = emptyMap(),
    pathHandlers: Map<String, WebViewAssetLoader.PathHandler> = emptyMap(),
) {
    val controller: ActivityController<TestActivity>

    init {
        TestActivity.createFrame = { context ->
            WebFrame(context, WebFrame.Configuration(baseUrl, functions, observables, pathHandlers))
        }
        controller = Robolectric.buildActivity(TestActivity::class.java).setup()
        idle()
    }

    val webView: android.webkit.WebView
        get() = controller.get().frame.webView
    val shadowWebView: ShadowMessagingWebView
        get() = Shadow.extract(webView)

    /** Runs everything that is waiting for the main thread. */
    fun idle() = shadowOf(Looper.getMainLooper()).idle()

    /**
     * Requests a URL like the web view does, which is not on the main thread.
     *
     * @param origin The `Origin` header, which the web view only sends with some requests.
     * @param headers Other headers, such as `Range` for audio and video.
     * @return The response, or null if the web view should load the URL from the network.
     */
    fun request(
        url: String,
        origin: String? = null,
        headers: Map<String, String> = emptyMap(),
    ): WebResourceResponse? {
        val task = FutureTask {
            webView.webViewClient.shouldInterceptRequest(webView, TestRequest(url, origin = origin, headers = headers))
        }
        thread { task.run() }

        return try {
            task.get()
        } catch (e: ExecutionException) {
            throw e.cause!!
        }
    }

    /** Requests a page of the app like the web view does, which does not show it yet. */
    fun requestPage() {
        val request = TestRequest("https://app/", isForMainFrame = true)
        thread { webView.webViewClient.shouldInterceptRequest(webView, request) }.join()
        idle()
    }

    fun showPage() = webView.webViewClient.onPageStarted(webView, "https://app/", null)

    /** Connects like the web client does. */
    fun connect(id: String = "client"): TestClient {
        val response = request("https://peregrine/__rpc__/connect/$id", origin = "https://app")
        assertEquals(200, response?.statusCode)
        idle()

        val ports = shadowWebView.postedMessages.last().message.ports!!

        return TestClient(this, ports.single() as RoboWebMessagePort)
    }
}

/** The web client's end of a connection. */
internal class TestClient(private val app: TestApp, private val port: RoboWebMessagePort) {
    val received: List<String>
        get() = port.connectedPort.outgoingMessages

    val isDisconnected: Boolean
        get() = port.connectedPort.isClosed

    /** Sends messages, and lets the library handle them. */
    fun send(vararg messages: String) {
        messages.forEach { port.postMessage(WebMessage(it)) }
        app.idle()
    }

    /** Sends a message with no text, such as binary data. Robolectric's own port drops it. */
    fun sendWithoutText() {
        port.connectedPort.webMessageCallback.onMessage(port.connectedPort, WebMessage(null))
        app.idle()
    }
}

internal class TestRequest(
    private val url: String,
    private val isForMainFrame: Boolean = false,
    private val origin: String? = null,
    private val method: String = "GET",
    private val headers: Map<String, String> = emptyMap(),
) : WebResourceRequest {
    override fun getUrl(): Uri = Uri.parse(url)
    override fun isForMainFrame() = isForMainFrame
    override fun isRedirect() = false
    override fun hasGesture() = false
    override fun getMethod() = method
    override fun getRequestHeaders() = listOfNotNull(origin?.let { "Origin" to it }).toMap() + headers
}

internal val WebResourceResponse.text: String?
    get() = data?.reader()?.readText()
