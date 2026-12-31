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
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.filterNotNull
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
        get() = checkNotNull(frames.value) { "The fragment has no frame yet." }
        set(value) {
            frames.value = value
        }

    private val frames = MutableStateFlow<WebFrame?>(null)

    internal val viewModel by lazy { ViewModelProvider(this)[WebFrameViewModel::class.java] }

    private val fileChooser = FileChooser(this)

    init {
        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.CREATED) {
                frames.filterNotNull().collect(viewModel::serve)
            }
        }
    }

    constructor(frame: WebFrame) : this() {
        this.frame = frame
    }

    override fun onCreateView(
        inflater: LayoutInflater,
        container: ViewGroup?,
        savedInstanceState: Bundle?
    ): View? {
        return FrameLayout(inflater.context)
    }

    override fun onViewCreated(view: View, savedInstanceState: Bundle?) {
        viewModel.frame.fileChooser = fileChooser
        viewModel.frame.webView.show(view as ViewGroup)
        super.onViewCreated(view, savedInstanceState)
        handleBackButton(view)
    }

    override fun onStart() {
        if (!viewModel.frame.isLoaded) {
            viewModel.frame.loadBaseURL()
        }

        super.onStart()
    }

    override fun onDestroyView() {
        fileChooser.cancel()
        viewModel.frame.fileChooser = null
        viewModel.frame.webView.hide()
        super.onDestroyView()
    }

    private fun handleBackButton(view: View) {
        val dispatcher = requireActivity().onBackPressedDispatcher
        val frame = viewModel.frame
        val callback = WebFrameBackCallback(frame, dispatcher)

        dispatcher.addCallback(viewLifecycleOwner, callback)
        viewLifecycleOwner.lifecycleScope.launch {
            viewLifecycleOwner.repeatOnLifecycle(Lifecycle.State.RESUMED) {
                try {
                    combine(frame.canGoBack, view.isOnTop()) { canGoBack, isOnTop -> canGoBack && isOnTop }
                        .collect { callback.isEnabled = it }
                } finally {
                    callback.isEnabled = false
                }
            }
        }
    }
}
