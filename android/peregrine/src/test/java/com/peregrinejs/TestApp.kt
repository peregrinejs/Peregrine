package com.peregrinejs

import android.net.Uri
import android.os.Looper
import android.webkit.WebMessage
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import androidx.fragment.app.FragmentActivity
import androidx.webkit.WebViewAssetLoader
import com.peregrinejs.ext.uri
import org.junit.Assert.assertEquals
import org.robolectric.Robolectric
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.fakes.RoboWebMessagePort
import org.robolectric.shadow.api.Shadow
import java.util.concurrent.ExecutionException
import java.util.concurrent.FutureTask
import kotlin.concurrent.thread

/**
 * An activity showing a [WebFrameFragment], set up like an app would.
 *
 * By default, it serves the web app in `src/test/assets/www/`.
 */
internal class TestApp(
    baseUrl: Uri = RuntimeEnvironment.getApplication().assets.uri("www"),
    functions: RemoteFunctions = emptyMap(),
    observables: RemoteObservables = emptyMap(),
    pathHandlers: Map<String, WebViewAssetLoader.PathHandler> = emptyMap(),
) {
    val controller = Robolectric.buildActivity(FragmentActivity::class.java).setup()

    private val frame = WebFrame(
        controller.get(),
        WebFrame.Configuration(baseUrl, functions, observables, pathHandlers)
    )

    init {
        controller.get().supportFragmentManager.beginTransaction()
            .add(android.R.id.content, WebFrameFragment(frame))
            .commitNow()
        idle()
    }

    val webView: android.webkit.WebView = frame.webView
    val shadowWebView: ShadowMessagingWebView = Shadow.extract(webView)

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

    /** Connects like the web client does. */
    fun connect(): TestClient {
        val response = request("https://peregrine/__rpc__/subscribe", origin = "https://app")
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
