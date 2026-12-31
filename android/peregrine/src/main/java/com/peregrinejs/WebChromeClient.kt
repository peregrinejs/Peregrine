package com.peregrinejs

import android.net.Uri
import android.webkit.ValueCallback
import android.webkit.WebView

internal class WebChromeClient(private val page: Page) : android.webkit.WebChromeClient() {
    override fun onShowFileChooser(
        webView: WebView,
        filePathCallback: ValueCallback<Array<Uri>>,
        fileChooserParams: FileChooserParams,
    ): Boolean {
        val fileChooser = page.fileChooser ?: return false
        fileChooser.show(fileChooserParams, filePathCallback)

        return true
    }
}
