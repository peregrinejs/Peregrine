package com.peregrinejs

import android.annotation.SuppressLint
import android.content.Intent
import android.content.MutableContextWrapper
import android.view.ViewGroup
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import kotlin.math.roundToInt

@SuppressLint("SetJavaScriptEnabled", "ViewConstructor")
internal class WebView(session: WebFrameSession) :
    android.webkit.WebView(MutableContextWrapper(session.context.applicationContext)) {
    private val viewContext = context as MutableContextWrapper

    init {
        if (session.frame.isDebuggable) {
            setWebContentsDebuggingEnabled(true)
        }

        id = R.id.webview
        webViewClient = WebViewClient(session)
        webChromeClient = WebChromeClient(session)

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

    fun show(container: ViewGroup) {
        viewContext.baseContext = container.context
        settings.textZoom = (container.resources.configuration.fontScale * 100).roundToInt()
        container.addView(this, MATCH_PARENT, MATCH_PARENT)
    }

    fun hide() {
        (parent as? ViewGroup)?.removeView(this)
        viewContext.baseContext = context.applicationContext
    }

    fun startActivity(intent: Intent) {
        if (viewContext.baseContext === context.applicationContext) intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)

        context.startActivity(intent)
    }
}
