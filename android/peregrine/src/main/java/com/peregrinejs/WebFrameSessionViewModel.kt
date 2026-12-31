package com.peregrinejs

import androidx.lifecycle.ViewModel

internal class WebFrameSessionViewModel : ViewModel() {
    var session: WebFrameSession? = null
        private set

    fun serve(frame: WebFrame) {
        val session = session

        if (session != null && session.configuration.baseUrl == frame.configuration.baseUrl) {
            session.frame = frame
            return
        }

        session?.close()
        this.session = WebFrameSession(frame)
    }

    override fun onCleared() {
        session?.close()
    }
}
