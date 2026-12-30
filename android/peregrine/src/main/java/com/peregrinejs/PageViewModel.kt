package com.peregrinejs

import androidx.lifecycle.ViewModel

/** The page of a [WebFrameFragment], which stays when the fragment is made again. */
internal class PageViewModel : ViewModel() {
    var page: Page? = null
        private set

    fun serve(frame: WebFrame) {
        val page = page

        if (page != null && page.frame.configuration.baseUrl == frame.configuration.baseUrl) {
            page.frame = frame
        } else {
            page?.close()
            this.page = Page(frame)
        }
    }

    override fun onCleared() {
        page?.close()
    }
}
