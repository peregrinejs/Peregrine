package com.peregrinejs

import androidx.lifecycle.ViewModel

/** The frame with the page of a [WebFrameFragment], which stays when the fragment is made again. */
internal class WebFrameViewModel : ViewModel() {
    var frame: WebFrame? = null
        private set

    fun serve(frame: WebFrame) {
        val kept = this.frame

        if (kept != null && kept.configuration.baseUrl == frame.configuration.baseUrl) {
            kept.adopt(frame)
        } else {
            kept?.close()
            // The app may show its own frame in several fragments.
            this.frame = WebFrame(frame.context, frame.configuration)
        }
    }

    override fun onCleared() {
        frame?.close()
    }
}
