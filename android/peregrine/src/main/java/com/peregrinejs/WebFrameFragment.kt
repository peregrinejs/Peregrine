package com.peregrinejs

import android.os.Bundle
import android.util.Log
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.fragment.app.Fragment
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import com.peregrinejs.ext.isOnTop
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.launch

/**
 * A fragment bound to a Web Frame.
 *
 * This fragment can either be constructed with or without the Web Frame (see
 * primary and secondary constructors). If constructing without the Web Frame,
 * set the [frame] property.
 *
 * The fragment and Web Frame are "bound" in that the Web Frame is shown
 * in [onViewCreated] and starts loading the [WebFrame.Configuration.baseUrl]
 * in [onStart].
 *
 * WebFrameFragment uses a [android.widget.FrameLayout] with dimensions
 * matching its parent.
 */
class WebFrameFragment() : Fragment() {
    /** The Web Frame bound to this fragment. */
    var frame: WebFrame
        get() = checkNotNull(_frame) { "The fragment has no frame yet." }
        set(value) {
            _frame = value
            if (isAdded) serve(value)
        }

    private var _frame: WebFrame? = null

    internal val viewModel
        get() = ViewModelProvider(this)[WebFrameSessionViewModel::class.java]

    internal val fileChooser = FileChooser(this)

    private var backButton: Job? = null

    constructor(frame: WebFrame) : this() {
        this.frame = frame
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        _frame?.let(::serve)
    }

    override fun onCreateView(
        inflater: LayoutInflater,
        container: ViewGroup?,
        savedInstanceState: Bundle?
    ): View? {
        return FrameLayout(inflater.context)
    }

    override fun onViewCreated(view: View, savedInstanceState: Bundle?) {
        viewModel.session?.let(::show)
        super.onViewCreated(view, savedInstanceState)
    }

    override fun onStart() {
        val session = viewModel.session

        if (session == null) {
            Log.w("Peregrine", "WebFrameFragment shows nothing until its frame is set")
        } else if (_frame == null) {
            Log.w("Peregrine", "WebFrameFragment was made again and still has the frame of the old activity")
        }

        session?.load()
        super.onStart()
    }

    override fun onDestroyView() {
        fileChooser.cancel()
        viewModel.session?.hide()
        super.onDestroyView()
    }

    private fun serve(frame: WebFrame) {
        val shown = viewModel.session

        viewModel.serve(frame)

        if (viewModel.session !== shown) {
            fileChooser.cancel()
            viewModel.session?.let(::show)
        }
    }

    private fun show(session: WebFrameSession) {
        val view = view ?: return

        session.show(this)
        backButton?.cancel()
        backButton = handleBackButton(session, view)

        if (lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)) {
            session.load()
        }
    }

    private fun WebFrameSession.load() {
        if (!isLoaded) {
            loadBaseURL()
        }
    }

    private fun handleBackButton(session: WebFrameSession, view: View): Job {
        val dispatcher = requireActivity().onBackPressedDispatcher
        val callback = WebFrameBackCallback(session, dispatcher)

        dispatcher.addCallback(viewLifecycleOwner, callback)

        return viewLifecycleOwner.lifecycleScope.launch {
            try {
                viewLifecycleOwner.repeatOnLifecycle(Lifecycle.State.RESUMED) {
                    try {
                        combine(session.canGoBack, view.isOnTop()) { canGoBack, isOnTop -> canGoBack && isOnTop }
                            .collect { callback.isEnabled = it }
                    } finally {
                        callback.isEnabled = false
                    }
                }
            } finally {
                callback.remove()
            }
        }
    }
}
