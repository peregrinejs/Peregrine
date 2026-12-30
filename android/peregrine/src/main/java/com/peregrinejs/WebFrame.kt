package com.peregrinejs

import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.content.MutableContextWrapper
import android.content.pm.ApplicationInfo
import android.net.Uri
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
import kotlinx.coroutines.launch
import kotlin.math.roundToInt

class WebFrame(context: Context, configuration: Configuration) {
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

        internal val assetLoader = WebViewAssetLoader.Builder().apply {
            setDomain(peregrineUrl.authority!!)

            for ((path, handler) in pathHandlers.toList().sortedByDescending { (path) -> path.length }) {
                addPathHandler(path, handler)
            }
        }.build()
    }

    var context = context
        private set

    internal val configurations = MutableStateFlow(configuration)

    val configuration: Configuration
        get() = configurations.value

    // The web view starts dialogs and menus from this, which only an activity can show.
    private val viewContext = MutableContextWrapper(context.applicationContext)

    @SuppressLint("SetJavaScriptEnabled")
    private val lazyWebView = lazy {
        if (isDebuggable) {
            WebView.setWebContentsDebuggingEnabled(true)
        }

        WebView(viewContext).apply {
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

    internal val isDebuggable: Boolean
        get() = 0 != context.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE

    internal val isLoaded: Boolean
        get() = webView.url != null

    internal val canGoBack = MutableStateFlow(false)

    internal val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

    internal var fileChooser: FileChooser? = null
        private set

    internal val webView by lazyWebView

    internal val assetLoader
        get() = configuration.assetLoader

    internal fun adopt(frame: WebFrame) {
        context = frame.context
        configurations.value = frame.configuration
    }

    internal fun close() {
        canGoBack.value = false
        scope.cancel()

        if (!lazyWebView.isInitialized()) return

        (webView.parent as? ViewGroup)?.let(::hide)
        webView.destroy()
    }

    internal fun loadBaseURL() {
        val url = configuration.appUrl.toString()

        webView.loadUrl(url)
    }

    internal fun show(container: ViewGroup, fileChooser: FileChooser) {
        (webView.parent as? ViewGroup)?.removeView(webView)
        forgetFileChooser()
        this.fileChooser = fileChooser
        viewContext.baseContext = container.context
        // A web view takes the system font size only when it is made.
        webView.settings.textZoom = (container.resources.configuration.fontScale * 100).roundToInt()
        container.addView(webView, MATCH_PARENT, MATCH_PARENT)
    }

    internal fun hide(container: ViewGroup) {
        if (!lazyWebView.isInitialized() || webView.parent !== container) return

        container.removeView(webView)
        forgetFileChooser()
        viewContext.baseContext = context.applicationContext
    }

    private fun forgetFileChooser() {
        fileChooser?.cancel()
        fileChooser = null
    }

    internal fun post(action: () -> Unit) {
        // A view that is in no window would hold back what is posted to it.
        scope.launch(Dispatchers.Main) { action() }
    }

    internal fun startActivity(intent: Intent) {
        if (viewContext.baseContext === context.applicationContext) intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)

        viewContext.startActivity(intent)
    }
}
