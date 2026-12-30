package com.peregrinejs

import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.content.MutableContextWrapper
import android.view.ViewGroup
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.webkit.WebView
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import kotlin.math.roundToInt

/** A page of the web app in its web view. */
internal class Page(frame: WebFrame) {
    val context: Context = frame.context.applicationContext

    // The web view starts dialogs and menus from this, which only an activity can show.
    private val viewContext = MutableContextWrapper(context)

    var fileChooser: FileChooser? = null
        private set

    val frames = MutableStateFlow(frame)

    var frame: WebFrame by frames::value

    val canGoBack = MutableStateFlow(false)

    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

    @SuppressLint("SetJavaScriptEnabled")
    val webView = WebView(viewContext).apply {
        id = R.id.webview
        webViewClient = WebViewClient(this@Page)
        webChromeClient = WebChromeClient(this@Page)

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

    val isLoaded: Boolean
        get() = webView.url != null

    init {
        if (frame.isDebuggable) {
            WebView.setWebContentsDebuggingEnabled(true)
        }
    }

    fun close() {
        canGoBack.value = false
        scope.cancel()
        (webView.parent as? ViewGroup)?.let(::hide)
        webView.destroy()
    }

    fun loadBaseURL() {
        val url = frame.configuration.appUrl.toString()

        webView.loadUrl(url)
    }

    fun show(container: ViewGroup, fileChooser: FileChooser) {
        (webView.parent as? ViewGroup)?.removeView(webView)
        forgetFileChooser()
        this.fileChooser = fileChooser
        viewContext.baseContext = container.context
        // A web view takes the system font size only when it is made.
        webView.settings.textZoom = (container.resources.configuration.fontScale * 100).roundToInt()
        container.addView(webView, MATCH_PARENT, MATCH_PARENT)
    }

    fun hide(container: ViewGroup) {
        if (webView.parent !== container) return

        container.removeView(webView)
        forgetFileChooser()
        viewContext.baseContext = context
    }

    private fun forgetFileChooser() {
        fileChooser?.cancel()
        fileChooser = null
    }

    fun post(action: () -> Unit) {
        // A view that is in no window would hold back what is posted to it.
        scope.launch(Dispatchers.Main) { action() }
    }

    fun startActivity(intent: Intent) {
        if (viewContext.baseContext === context) intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)

        viewContext.startActivity(intent)
    }
}
