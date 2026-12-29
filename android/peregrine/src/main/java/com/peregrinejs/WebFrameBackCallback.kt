package com.peregrinejs

import android.view.View
import android.view.ViewGroup
import android.view.ViewTreeObserver.OnGlobalLayoutListener
import androidx.activity.OnBackPressedCallback
import androidx.activity.OnBackPressedDispatcher
import androidx.core.view.children
import androidx.core.view.isVisible

internal class WebFrameBackCallback(
    private val frame: WebFrame,
    private val view: View,
    private val dispatcher: OnBackPressedDispatcher
) : OnBackPressedCallback(false) {
    private val isOnTop: Boolean
        get() = view.isShown && (view.parent as ViewGroup).children.last { it.isVisible } == view

    override fun handleOnBackPressed() {
        if (frame.webView.canGoBack()) {
            frame.webView.goBack()
        } else {
            // The web view does not report when an iframe goes back.
            isEnabled = false
            dispatcher.onBackPressed()
        }
    }

    suspend fun enableWhileFrameCanGoBack() {
        // Fragments that are hidden or covered do not get a lifecycle event.
        val layoutListener = OnGlobalLayoutListener(::update)
        view.viewTreeObserver.addOnGlobalLayoutListener(layoutListener)

        try {
            frame.canGoBack.collect { update() }
        } finally {
            view.viewTreeObserver.removeOnGlobalLayoutListener(layoutListener)
            isEnabled = false
        }
    }

    private fun update() {
        isEnabled = frame.canGoBack.value && isOnTop
    }
}
