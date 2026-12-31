package com.peregrinejs

import androidx.activity.OnBackPressedCallback
import androidx.activity.OnBackPressedDispatcher

internal class WebFrameBackCallback(
    private val page: Page,
    private val dispatcher: OnBackPressedDispatcher
) : OnBackPressedCallback(false) {
    override fun handleOnBackPressed() {
        if (page.webView.canGoBack()) {
            page.webView.goBack()
        } else {
            // The web view does not report when an iframe goes back.
            page.canGoBack.value = false
            isEnabled = false
            dispatcher.onBackPressed()
        }
    }
}
