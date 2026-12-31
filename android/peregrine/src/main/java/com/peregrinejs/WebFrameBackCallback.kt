package com.peregrinejs

import androidx.activity.OnBackPressedCallback
import androidx.activity.OnBackPressedDispatcher

internal class WebFrameBackCallback(
    private val session: WebFrameSession,
    private val dispatcher: OnBackPressedDispatcher
) : OnBackPressedCallback(false) {
    override fun handleOnBackPressed() {
        if (session.webView.canGoBack()) {
            session.webView.goBack()
        } else {
            // The web view does not report when an iframe goes back.
            session.canGoBack.value = false
            isEnabled = false
            dispatcher.onBackPressed()
        }
    }
}
