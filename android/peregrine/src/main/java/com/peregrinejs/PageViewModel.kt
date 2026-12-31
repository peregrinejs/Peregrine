package com.peregrinejs

import androidx.lifecycle.ViewModel

internal class PageViewModel : ViewModel() {
    lateinit var page: Page
        private set

    fun serve(frame: WebFrame) {
        if (::page.isInitialized) {
            if (page.configuration.baseUrl == frame.configuration.baseUrl) {
                page.frame = frame
                return
            }

            page.close()
        }

        page = Page(frame)
    }

    override fun onCleared() {
        if (::page.isInitialized) page.close()
    }
}
