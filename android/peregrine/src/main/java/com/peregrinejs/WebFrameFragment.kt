package com.peregrinejs

import android.os.Bundle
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
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.launch

/**
 * A fragment bound to a Web Frame.
 *
 * This fragment can either be constructed with or without the Web Frame (see
 * primary and secondary constructors). If constructing without the Web Frame,
 * set the [frame] property before [onViewCreated] is called.
 *
 * The fragment and Web Frame are "bound" in that the Web Frame is shown
 * in [onViewCreated] and starts loading the [WebFrame.Configuration.baseUrl]
 * in [onStart].
 *
 * WebFrameFragment uses a [android.widget.FrameLayout] with dimensions
 * matching its parent.
 */
class WebFrameFragment() : Fragment() {
    /**
     * The Web Frame bound to this fragment.
     *
     * This must be initialized before [onViewCreated] is called.
     */
    var frame: WebFrame
        get() = checkNotNull(_frame) { "The fragment has no frame yet." }
        set(value) {
            _frame = value
            if (isAdded) viewModel.serve(value)
        }

    private var _frame: WebFrame? = null

    internal val viewModel
        get() = ViewModelProvider(this)[WebFrameSessionViewModel::class.java]

    internal val fileChooser = FileChooser(this)

    constructor(frame: WebFrame) : this() {
        this.frame = frame
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        _frame?.let(viewModel::serve)
        fileChooser.isWaiting = savedInstanceState?.getBoolean(IS_WAITING_FOR_FILES) ?: false
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        outState.putBoolean(IS_WAITING_FOR_FILES, fileChooser.isWaiting)
    }

    override fun onCreateView(
        inflater: LayoutInflater,
        container: ViewGroup?,
        savedInstanceState: Bundle?
    ): View? {
        return FrameLayout(inflater.context)
    }

    override fun onViewCreated(view: View, savedInstanceState: Bundle?) {
        viewModel.session.show(this)
        super.onViewCreated(view, savedInstanceState)
        handleBackButton(view)
    }

    override fun onStart() {
        if (!viewModel.session.isLoaded) {
            viewModel.session.loadBaseURL()
        }

        super.onStart()
    }

    override fun onDestroyView() {
        viewModel.session.hide()
        super.onDestroyView()
    }

    private fun handleBackButton(view: View) {
        val dispatcher = requireActivity().onBackPressedDispatcher
        val session = viewModel.session
        val callback = WebFrameBackCallback(session, dispatcher)

        dispatcher.addCallback(viewLifecycleOwner, callback)
        viewLifecycleOwner.lifecycleScope.launch {
            viewLifecycleOwner.repeatOnLifecycle(Lifecycle.State.RESUMED) {
                try {
                    combine(session.canGoBack, view.isOnTop()) { canGoBack, isOnTop -> canGoBack && isOnTop }
                        .collect { callback.isEnabled = it }
                } finally {
                    callback.isEnabled = false
                }
            }
        }
    }
}

private const val IS_WAITING_FOR_FILES = "com.peregrinejs.isWaitingForFiles"
