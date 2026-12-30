package com.peregrinejs

import android.webkit.WebResourceResponse
import com.peregrinejs.ext.*
import java.io.InputStream

internal class WebResourceResponses {
    class OK(
        mimeType: String? = null,
        data: InputStream? = null
    ) : WebResourceResponse(
        mimeType,
        "UTF-8",
        200,
        200.reasonPhrase,
        null,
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
        data: InputStream? = "Bad Request".byteInputStream()
    ) : WebResourceResponse(
        mimeType,
        "UTF-8",
        400,
        400.reasonPhrase,
        null,
        data
    )

    class NotFound(
        message: String = "Not Found",
        mimeType: String = "text/plain",
    ) : WebResourceResponse(
        mimeType,
        "UTF-8",
        404,
        404.reasonPhrase,
        null,
        message.byteInputStream()
    )
}
