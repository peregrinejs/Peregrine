package com.peregrinejs

import androidx.lifecycle.ViewModel

internal class WebFrameSessionViewModel : ViewModel() {
    lateinit var session: WebFrameSession
        private set

    fun serve(frame: WebFrame) {
        if (::session.isInitialized) {
            if (session.configuration.baseUrl == frame.configuration.baseUrl) {
                session.frame = frame
                return
            }

            session.close()
        }

        session = WebFrameSession(frame)
    }

    override fun onCleared() {
        if (::session.isInitialized) session.close()
    }
}
