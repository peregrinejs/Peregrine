package com.peregrinejs

import android.content.Context
import android.content.pm.ApplicationInfo
import android.net.Uri
import android.view.ViewGroup
import androidx.webkit.WebViewAssetLoader
import com.peregrinejs.ext.*
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch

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

    private val lazyWebView = lazy { WebView(this) }

    internal val isDebuggable: Boolean
        get() = 0 != context.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE

    internal val isLoaded: Boolean
        get() = webView.url != null

    internal val canGoBack = MutableStateFlow(false)

    internal val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

    internal var fileChooser: FileChooser? = null

    internal val webView by lazyWebView

    internal val assetLoader
        get() = configuration.assetLoader

    internal fun adopt(frame: WebFrame) {
        context = frame.context
        configurations.value = frame.configuration
    }

    internal fun show(fragment: WebFrameFragment) {
        fileChooser = fragment.fileChooser
        webView.show(fragment.requireView() as ViewGroup)
    }

    internal fun hide() {
        fileChooser = null
        webView.hide()
    }

    internal fun close() {
        canGoBack.value = false
        scope.cancel()

        if (!lazyWebView.isInitialized()) return

        webView.hide()
        webView.destroy()
    }

    internal fun loadBaseURL() {
        val url = configuration.appUrl.toString()

        webView.loadUrl(url)
    }

    internal fun post(action: () -> Unit) {
        scope.launch(Dispatchers.Main) { action() }
    }
}
