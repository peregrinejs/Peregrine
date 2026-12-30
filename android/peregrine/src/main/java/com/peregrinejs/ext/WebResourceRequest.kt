package com.peregrinejs.ext

import android.webkit.WebResourceRequest
import com.peregrinejs.headersOf

/** Whether this request loads a page or an iframe. */
internal val WebResourceRequest.isNavigation: Boolean
    get() = headersOf(requestHeaders)["Upgrade-Insecure-Requests"] != null
