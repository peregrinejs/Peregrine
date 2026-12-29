package com.peregrinejs

import android.view.ViewGroup
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch

/** The running web app of a [WebFrameFragment], with the [WebFrame] that the app set last. */
internal class WebFrameSession(frame: WebFrame) {
    val frames = MutableStateFlow(frame)

    var frame: WebFrame
        get() = frames.value
        set(value) {
            frames.value = value
        }

    val context
        get() = frame.context

    val configuration
        get() = frame.configuration

    val isLoaded: Boolean
        get() = webView.url != null

    val canGoBack = MutableStateFlow(false)

    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

    val fileRequests = FileRequests(this)

    val webView = WebView(this)

    fun show(fragment: WebFrameFragment) {
        fileRequests.show(fragment.fileChooser)
        webView.show(fragment.requireView() as ViewGroup)
    }

    fun hide() {
        fileRequests.hide()
        webView.hide()
    }

    fun close() {
        canGoBack.value = false
        scope.cancel()
        fileRequests.cancel()
        webView.hide()
        webView.destroy()
    }

    fun loadBaseURL() {
        val url = configuration.appUrl.toString()

        webView.loadUrl(url)
    }

    fun post(action: () -> Unit) {
        scope.launch(Dispatchers.Main) { action() }
    }
}
