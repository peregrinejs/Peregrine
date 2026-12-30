package com.peregrinejs.ext

import android.webkit.WebResourceResponse
import com.peregrinejs.headersOf

internal fun WebResourceResponse.addDefaultHeaders(headers: Map<String, String>) {
    responseHeaders = headersOf(headers, responseHeaders)
}
