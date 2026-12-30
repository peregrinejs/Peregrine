package com.peregrinejs.ext

import android.webkit.WebResourceRequest
import com.peregrinejs.headersOf

internal val WebResourceRequest.isNavigation: Boolean
    get() = headersOf(requestHeaders)["Upgrade-Insecure-Requests"] != null
