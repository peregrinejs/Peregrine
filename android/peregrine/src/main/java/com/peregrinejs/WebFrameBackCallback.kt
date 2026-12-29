package com.peregrinejs

import androidx.activity.OnBackPressedCallback
import androidx.activity.OnBackPressedDispatcher

internal class WebFrameBackCallback(
    private val frame: WebFrame,
    private val dispatcher: OnBackPressedDispatcher
) : OnBackPressedCallback(false) {
    override fun handleOnBackPressed() {
        if (frame.webView.canGoBack()) {
            frame.webView.goBack()
        } else {
            // The web view does not report when an iframe goes back.
            frame.canGoBack.value = false
            isEnabled = false
            dispatcher.onBackPressed()
        }
    }
}
