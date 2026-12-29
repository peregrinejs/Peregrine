package com.peregrinejs

import android.Manifest
import android.content.Intent
import androidx.activity.result.contract.ActivityResultContracts.RequestPermission
import androidx.activity.result.contract.ActivityResultContracts.StartActivityForResult
import androidx.fragment.app.Fragment

internal class FileChooser(fragment: Fragment) {
    var requests: FileRequests? = null
    var isWaiting = false

    private val activity = fragment.registerForActivityResult(StartActivityForResult()) { result ->
        isWaiting = false
        requests?.receive(result)
    }

    private val permission = fragment.registerForActivityResult(RequestPermission()) { isGranted ->
        isWaiting = false
        requests?.allowCamera(isGranted)
    }

    fun launch(intent: Intent) {
        activity.launch(intent)
        isWaiting = true
    }

    fun askForCamera() {
        permission.launch(Manifest.permission.CAMERA)
        isWaiting = true
    }
}
