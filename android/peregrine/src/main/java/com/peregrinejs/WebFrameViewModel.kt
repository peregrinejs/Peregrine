package com.peregrinejs

import androidx.lifecycle.ViewModel

internal class WebFrameViewModel : ViewModel() {
    lateinit var frame: WebFrame
        private set

    fun serve(frame: WebFrame) {
        if (::frame.isInitialized) {
            if (this.frame.configuration.baseUrl == frame.configuration.baseUrl) {
                this.frame.adopt(frame)
                return
            }

            this.frame.close()
        }

        // The app may show its own frame in several fragments.
        this.frame = WebFrame(frame.context, frame.configuration)
    }

    override fun onCleared() {
        if (::frame.isInitialized) frame.close()
    }
}
