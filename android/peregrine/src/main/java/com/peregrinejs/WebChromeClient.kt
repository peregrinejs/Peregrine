package com.peregrinejs

import android.net.Uri
import android.webkit.ValueCallback
import android.webkit.WebView

internal class WebChromeClient(private val session: WebFrameSession) : android.webkit.WebChromeClient() {
    override fun onShowFileChooser(
        webView: WebView,
        filePathCallback: ValueCallback<Array<Uri>>,
        fileChooserParams: FileChooserParams,
    ): Boolean {
        val fileChooser = session.fileChooser ?: return false
        fileChooser.show(fileChooserParams, filePathCallback)

        return true
    }
}
