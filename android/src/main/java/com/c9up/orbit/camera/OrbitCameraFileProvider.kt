package com.c9up.orbit.camera

import androidx.core.content.FileProvider

/**
 * A provider class of its own: an app that declares androidx's FileProvider
 * too would otherwise clash with this one when the manifests are merged.
 */
class OrbitCameraFileProvider : FileProvider()
