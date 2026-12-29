package com.peregrinejs.ext

import android.view.View
import android.view.ViewGroup
import android.view.ViewTreeObserver.OnGlobalLayoutListener
import androidx.core.view.children
import androidx.core.view.isVisible
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.flow.conflate

private val View.isLastVisibleInContainer: Boolean
    get() = isShown && (parent as ViewGroup).children.last { it.isVisible } == this

internal fun View.isOnTop(): Flow<Boolean> = callbackFlow {
    // Fragments that are hidden or covered do not get a lifecycle event.
    val listener = OnGlobalLayoutListener { trySend(isLastVisibleInContainer) }

    trySend(isLastVisibleInContainer)
    viewTreeObserver.addOnGlobalLayoutListener(listener)
    awaitClose { viewTreeObserver.removeOnGlobalLayoutListener(listener) }
}.conflate()
