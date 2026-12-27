package com.peregrinejs

import android.net.Uri
import android.webkit.WebMessage
import android.webkit.WebView
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements
import org.robolectric.shadows.ShadowWebView

/** Records messages posted to the page's `window`, which Robolectric's own shadow drops. */
@Implements(WebView::class)
class ShadowMessagingWebView : ShadowWebView() {
    class PostedMessage(val message: WebMessage, val targetOrigin: Uri)

    val postedMessages = mutableListOf<PostedMessage>()

    @Implementation
    fun postWebMessage(message: WebMessage, targetOrigin: Uri) {
        postedMessages += PostedMessage(message, targetOrigin)
    }
}
