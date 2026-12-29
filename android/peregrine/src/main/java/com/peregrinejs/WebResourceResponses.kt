package com.peregrinejs

import android.webkit.WebResourceResponse
import com.peregrinejs.ext.*
import java.io.InputStream

internal class WebResourceResponses {
    class OK(
        mimeType: String? = null,
        headers: Map<String, String>? = null,
        data: InputStream? = null
    ) : WebResourceResponse(
        mimeType,
        "UTF-8",
        200,
        200.reasonPhrase,
        headers,
        data
    )

    class NoContent : WebResourceResponse(
        null,
        null,
        204,
        204.reasonPhrase,
        null,
        null
    )

    class BadRequest(
        mimeType: String? = null,
        headers: Map<String, String>? = null,
        data: InputStream? = "Bad Request".byteInputStream()
    ) : WebResourceResponse(
        mimeType,
        "UTF-8",
        400,
        400.reasonPhrase,
        headers,
        data
    )

    class NotFound(
        message: String = "Not Found",
        headers: Map<String, String>? = null,
        mimeType: String = "text/plain",
    ) : WebResourceResponse(
        mimeType,
        "UTF-8",
        404,
        404.reasonPhrase,
        headers,
        message.byteInputStream()
    )
}
