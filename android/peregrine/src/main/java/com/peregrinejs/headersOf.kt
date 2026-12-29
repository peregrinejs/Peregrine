package com.peregrinejs

import java.util.TreeMap

internal fun headersOf(vararg headers: Map<String, String>?): Map<String, String> =
    TreeMap<String, String>(String.CASE_INSENSITIVE_ORDER).apply {
        headers.filterNotNull().forEach { putAll(it) }
    }
