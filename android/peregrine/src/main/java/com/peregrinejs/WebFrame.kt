package com.peregrinejs

import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.content.MutableContextWrapper
import android.content.pm.ApplicationInfo
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.view.ViewGroup
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.webkit.WebView
import androidx.webkit.WebViewAssetLoader
import com.peregrinejs.ext.*
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import java.io.Closeable
import kotlin.math.roundToInt

class WebFrame(context: Context, val configuration: Configuration) : Closeable {
    class Configuration(
        /**
         * The URL to the web app.
         *
         * If this is a file URI that lies within the Android asset directory
         * (e.g. `file://android_asset/www/`), then the app will be loaded locally. Use a
         * remote URL only for development, such as a local dev server.
         */
        internal val baseUrl: Uri,

        /**
         * The functions exposed to the web view.
         */
        internal val functions: RemoteFunctions = emptyMap(),

        /**
         * The observables exposed to the web view.
         */
        internal val observables: RemoteObservables = emptyMap(),

        internal val pathHandlers: Map<Path, WebViewAssetLoader.PathHandler> = emptyMap(),
    ) {
        /**
         * Whether or not the app will load from assets on the device.
         */
        internal val local: Boolean = baseUrl.isAndroidAssetUrl

        /**
         * The URL that the WebView will load.
         */
        internal val appUrl: Uri =
            if (local)
                DEFAULT_APP_URL
            else
                baseUrl

        internal val peregrineUrl: Uri = PEREGRINE_URL

        /**
         * The origin which is allowed during CORS requests to the Peregrine RPC server.
         */
        internal val allowedOrigin: String = appUrl.origin

        internal val assetLoaderBuilder = WebViewAssetLoader.Builder().apply {
            setDomain(peregrineUrl.authority!!)

            for ((path, handler) in pathHandlers.toList().sortedByDescending { (path) -> path.length }) {
                addPathHandler(path, handler)
            }
        }
    }

    val context: Context = context.applicationContext

    // The web view starts dialogs and menus from this, which only an activity can show.
    private val viewContext = MutableContextWrapper(this.context)

    private var _webView: WebView? = null

    // A view that is in no window would hold back what is posted to it.
    private val mainThread = Handler(Looper.getMainLooper())
    internal var isClosed = false
        private set

    internal var fileChooser: FileChooser? = null
        private set

    internal val isDebuggable: Boolean
        get() = 0 != context.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE

    internal val isLoaded: Boolean
        get() = webView.url != null

    internal val canGoBack = MutableStateFlow(false)

    internal val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

    internal val webView: WebView
        get() = _webView ?: createWebView().also { _webView = it }

    internal val assetLoader = configuration.assetLoaderBuilder.build()

    /** Ends the page. */
    override fun close() {
        isClosed = true
        canGoBack.value = false
        scope.cancel()

        val webView = _webView ?: return

        // A web view must leave its parent before it is destroyed.
        (webView.parent as? ViewGroup)?.let(::hide)
        _webView = null
        webView.destroy()
    }

    internal fun loadBaseURL() {
        val url = configuration.appUrl.toString()

        webView.loadUrl(url)
    }

    internal fun show(container: ViewGroup, fileChooser: FileChooser) {
        val webView = webView

        (webView.parent as? ViewGroup)?.removeView(webView)
        forgetFileChooser()
        this.fileChooser = fileChooser
        viewContext.baseContext = container.context
        // A web view takes the system font size only when it is made.
        webView.settings.textZoom = (container.resources.configuration.fontScale * 100).roundToInt()
        container.addView(webView, MATCH_PARENT, MATCH_PARENT)
    }

    internal fun hide(container: ViewGroup) {
        val webView = _webView ?: return

        if (webView.parent !== container) return

        container.removeView(webView)
        forgetFileChooser()
        // The container's activity would stay in memory.
        viewContext.baseContext = context
    }

    private fun forgetFileChooser() {
        fileChooser?.cancel()
        fileChooser = null
    }

    internal fun post(action: () -> Unit) {
        mainThread.post { if (!isClosed) action() }
    }

    internal fun startActivity(intent: Intent) {
        // Only an activity may start another one without this flag.
        if (viewContext.baseContext === context) intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)

        viewContext.startActivity(intent)
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun createWebView(): WebView {
        check(!isClosed) { "The web frame is closed." }

        if (isDebuggable) {
            WebView.setWebContentsDebuggingEnabled(true)
        }

        return WebView(viewContext).apply {
            id = R.id.webview
            webViewClient = WebViewClient(this@WebFrame)
            webChromeClient = WebChromeClient(this@WebFrame)

            settings.apply {
                allowContentAccess = false
                allowFileAccess = false
                databaseEnabled = true
                domStorageEnabled = true
                javaScriptCanOpenWindowsAutomatically = true
                javaScriptEnabled = true
                mediaPlaybackRequiresUserGesture = false
            }
        }
    }
}
