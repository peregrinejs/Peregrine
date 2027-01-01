package com.peregrinejs

import android.content.Context
import androidx.core.content.FileProvider
import java.io.File
import java.util.UUID
import kotlin.concurrent.thread

internal class CaptureProvider : FileProvider() {
    override fun onCreate(): Boolean {
        val context = context!!

        // The pages that got the captures of an earlier run of the app are gone.
        thread {
            context.allCaptures.listFiles()?.filter { it != context.captures }?.forEach { it.deleteRecursively() }
        }

        return super.onCreate()
    }
}

private val run = UUID.randomUUID().toString()

private val Context.allCaptures: File
    get() = File(cacheDir, "peregrine/captures")

internal val Context.captures: File
    get() = File(allCaptures, run)

internal val Context.capturesAuthority: String
    get() = "$packageName.peregrine.captures"
