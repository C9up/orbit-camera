package com.c9up.orbit.camera

import android.Manifest
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ImageDecoder
import android.graphics.Matrix
import android.net.Uri
import android.os.Build
import android.provider.MediaStore
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts.PickMultipleVisualMedia
import androidx.activity.result.contract.ActivityResultContracts.PickVisualMedia
import androidx.annotation.RequiresApi
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.exifinterface.media.ExifInterface
import com.c9up.orbit.modules.OrbitContext
import com.c9up.orbit.modules.OrbitMap
import com.c9up.orbit.modules.OrbitMethod
import com.c9up.orbit.modules.OrbitModule
import com.c9up.orbit.modules.OrbitPromise
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.util.UUID
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.roundToInt
import kotlin.math.sqrt

/**
 * The system camera (ACTION_IMAGE_CAPTURE) and the photo picker, which needs no
 * storage permission. Neither is a camera view of the app's own.
 *
 * Every picture is decoded at the size it is written at (never the full 50
 * megapixels when 1600 pixels were asked for), turned upright, and written
 * again into `<cache>/orbit-camera/pictures/` as a JPEG, or a PNG when it was
 * one. Writing it again drops its metadata: the location a camera puts into
 * EXIF never leaves the phone with the upload.
 *
 * The camera app writes the photo through OrbitCameraFileProvider into
 * `<cache>/orbit-camera/captures/`, the one directory the provider serves;
 * that file is deleted once the picture is written.
 *
 * The package adds no permission. An app that declares CAMERA (Android then
 * refuses the camera intent until it is granted) gets the runtime prompt here.
 */
class OrbitCameraModule(context: OrbitContext) : OrbitModule(context) {
    private class Options(val maxWidth: Int, val maxHeight: Int, val quality: Double)

    /** A call waiting for the camera app or the picker. */
    private class Pending(val promise: OrbitPromise, val options: Options, val limit: Int, val capture: File?)

    /** A picture that could not be decoded: a format the phone does not read, a damaged file. */
    private class Unreadable(message: String, cause: Throwable? = null) : Exception(message, cause)

    // Both touched on the UI thread only.
    private var pending: Pending? = null
    private var asking = false

    private val worker: ExecutorService =
        Executors.newSingleThreadExecutor { task -> Thread(task, "orbit-camera").apply { isDaemon = true } }

    /**
     * The activity's result for `call`, on the UI thread. Ignored once the call
     * is no longer the one waiting (the JS runtime went away meanwhile).
     */
    private fun result(call: Pending, resultCode: Int, data: Intent?) {
        if (pending !== call) return
        pending = null
        val capture = call.capture
        if (capture != null) captured(call, capture, resultCode) else picked(call, resultCode, data)
    }

    override fun invalidate() {
        context.runOnUiThread {
            pending?.capture?.delete()
            pending = null
        }
        worker.shutdown()
    }

    @OrbitMethod
    fun takePhoto(options: OrbitMap, promise: OrbitPromise) {
        val resolved = options(options, promise) ?: return
        context.runOnUiThread { guarded(promise) { capture(resolved, promise) } }
    }

    @OrbitMethod
    fun pickImages(options: OrbitMap, promise: OrbitPromise) {
        val resolved = options(options, promise) ?: return
        val limit = if (options.hasKey("limit")) whole(options, "limit", 1, MAX_LIMIT) else 1
        if (limit == null) {
            promise.reject(INVALID_OPTIONS, "limit is a whole number from 1 to $MAX_LIMIT")
            return
        }
        context.runOnUiThread { guarded(promise) { pick(resolved, limit, promise) } }
    }

    @OrbitMethod
    fun discard(uri: String, promise: OrbitPromise) {
        guarded(promise) {
            val parsed = Uri.parse(uri)
            val path = parsed.path
            val file = if (parsed.scheme == "file" && path != null) File(path).canonicalFile else null
            if (file == null || file.parentFile != File(root(), PICTURES).canonicalFile) {
                promise.reject(FOREIGN_PICTURE, "not a picture this module wrote")
                return@guarded
            }
            file.delete()
            promise.resolve(null)
        }
    }

    // --- the camera ---

    private fun capture(options: Options, promise: OrbitPromise) {
        val activity = foreground(promise) ?: return
        if (busy(promise)) return
        if (!cameraDeclared() || granted()) {
            launchCamera(activity, options, promise)
            return
        }
        asking = true
        val asked =
            context.requestPermissions(arrayOf(Manifest.permission.CAMERA)) { grants ->
                asking = false
                if (grants.isNotEmpty() && grants[0] == PackageManager.PERMISSION_GRANTED) {
                    guarded(promise) { foreground(promise)?.let { launchCamera(it, options, promise) } }
                } else {
                    promise.reject(PERMISSION_DENIED, "the camera permission was refused")
                }
            }
        if (!asked) {
            asking = false
            promise.reject(FAILED, "no activity on screen to ask for the camera permission from")
        }
    }

    private fun launchCamera(activity: Activity, options: Options, promise: OrbitPromise) {
        val dir = File(root(), CAPTURES)
        // A capture left by an earlier run (the app was killed while the camera was open).
        dir.listFiles()?.forEach { it.delete() }
        dir.mkdirs()
        val file = File(dir, "${UUID.randomUUID()}.jpg")
        val uri = FileProvider.getUriForFile(activity, activity.packageName + AUTHORITY_SUFFIX, file)
        val intent =
            Intent(MediaStore.ACTION_IMAGE_CAPTURE)
                .putExtra(MediaStore.EXTRA_OUTPUT, uri)
                .addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_READ_URI_PERMISSION)
        // The grant travels with the clip data, which is what the camera app is handed.
        intent.clipData = ClipData.newRawUri("", uri)
        val call = Pending(promise, options, 1, file)
        pending = call
        try {
            if (!context.startActivityForResult(intent) { resultCode, data -> result(call, resultCode, data) }) {
                pending = null
                file.delete()
                promise.reject(FAILED, "no activity on screen to open the camera from")
            }
        } catch (error: ActivityNotFoundException) {
            pending = null
            file.delete()
            promise.reject(UNAVAILABLE, "no camera app on this phone", error)
        } catch (error: Exception) {
            pending = null
            file.delete()
            throw error
        }
    }

    private fun captured(call: Pending, file: File, resultCode: Int) {
        if (resultCode != Activity.RESULT_OK) {
            file.delete()
            call.promise.resolve(null)
            return
        }
        worker.execute {
            guarded(call.promise) {
                try {
                    if (!file.isFile || file.length() == 0L) {
                        call.promise.reject(FAILED, "the camera app returned no photo")
                    } else {
                        call.promise.resolve(write(Uri.fromFile(file), call.options))
                    }
                } finally {
                    file.delete()
                }
            }
        }
    }

    // --- the photo picker ---

    private fun pick(options: Options, limit: Int, promise: OrbitPromise) {
        val activity = foreground(promise) ?: return
        if (busy(promise)) return
        val request = PickVisualMediaRequest.Builder().setMediaType(PickVisualMedia.ImageOnly).build()
        val intent =
            if (limit == 1) {
                PickVisualMedia().createIntent(activity, request)
            } else {
                PickMultipleVisualMedia(limit).createIntent(activity, request)
            }
        val call = Pending(promise, options, limit, null)
        pending = call
        try {
            if (!context.startActivityForResult(intent) { resultCode, data -> result(call, resultCode, data) }) {
                pending = null
                promise.reject(FAILED, "no activity on screen to open the picker from")
            }
        } catch (error: ActivityNotFoundException) {
            pending = null
            promise.reject(UNAVAILABLE, "no photo picker on this phone", error)
        } catch (error: Exception) {
            pending = null
            throw error
        }
    }

    private fun picked(call: Pending, resultCode: Int, data: Intent?) {
        val uris =
            if (call.limit == 1) {
                listOfNotNull(PickVisualMedia().parseResult(resultCode, data))
            } else {
                // The fallback picker (no system photo picker) does not cap the count itself.
                PickMultipleVisualMedia(call.limit).parseResult(resultCode, data).take(call.limit)
            }
        // Read now: the grant on what the picker returned lasts as long as the activity.
        worker.execute {
            val written = mutableListOf<Map<String, Any>>()
            guarded(call.promise) {
                try {
                    uris.forEach { written.add(write(it, call.options)) }
                } catch (error: Throwable) {
                    written.forEach { picture -> Uri.parse(picture["uri"] as String).path?.let { File(it).delete() } }
                    throw error
                }
                call.promise.resolve(written)
            }
        }
    }

    // --- decoding and writing ---

    /** Decode `source` at its written size, upright, and write it into the pictures directory. */
    private fun write(source: Uri, options: Options): Map<String, Any> {
        val (bitmap, png) = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) decode(source, options) else decodeLegacy(source, options)
        try {
            val dir = File(root(), PICTURES).apply { mkdirs() }
            val file = File(dir, "${UUID.randomUUID()}.${if (png) "png" else "jpg"}")
            try {
                FileOutputStream(file).use { out ->
                    val encoded =
                        if (png) {
                            bitmap.compress(Bitmap.CompressFormat.PNG, 100, out)
                        } else {
                            val flat = opaque(bitmap)
                            try {
                                flat.compress(Bitmap.CompressFormat.JPEG, (options.quality * 100).roundToInt(), out)
                            } finally {
                                if (flat !== bitmap) flat.recycle()
                            }
                        }
                    if (!encoded) throw IOException("the picture could not be encoded")
                }
            } catch (error: Throwable) {
                file.delete()
                throw error
            }
            return mapOf(
                "uri" to Uri.fromFile(file).toString(),
                "name" to file.name,
                "mimeType" to if (png) "image/png" else "image/jpeg",
                "width" to bitmap.width,
                "height" to bitmap.height,
                "size" to file.length().toDouble(),
            )
        } finally {
            bitmap.recycle()
        }
    }

    /** Android 9 and later: ImageDecoder decodes at the target size and applies the EXIF orientation. */
    @RequiresApi(Build.VERSION_CODES.P)
    private fun decode(uri: Uri, options: Options): Pair<Bitmap, Boolean> {
        var png = false
        val bitmap =
            try {
                ImageDecoder.decodeBitmap(ImageDecoder.createSource(context.applicationContext.contentResolver, uri)) { decoder, info, _ ->
                    png = info.mimeType == "image/png"
                    val (width, height) = scaledSize(info.size.width, info.size.height, options)
                    decoder.setTargetSize(width, height)
                    decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
                }
            } catch (error: IOException) {
                // ImageDecoder.DecodeException included.
                throw Unreadable("the picture cannot be decoded (${error.javaClass.simpleName})", error)
            }
        return Pair(bitmap, png)
    }

    /** Before Android 9: BitmapFactory, sampled down, then scaled and turned by the EXIF orientation. */
    private fun decodeLegacy(uri: Uri, options: Options): Pair<Bitmap, Boolean> {
        val resolver = context.applicationContext.contentResolver
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        resolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, bounds) }
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) throw Unreadable("the picture cannot be decoded")
        val exif = resolver.openInputStream(uri)?.use { ExifInterface(it) }
        val degrees = exif?.rotationDegrees ?: 0
        val flipped = exif?.isFlipped ?: false
        val turned = degrees == 90 || degrees == 270
        val uprightWidth = if (turned) bounds.outHeight else bounds.outWidth
        val uprightHeight = if (turned) bounds.outWidth else bounds.outHeight
        val (width, height) = scaledSize(uprightWidth, uprightHeight, options)
        // The largest power of two that still decodes at least the target size.
        var sample = 1
        while (uprightWidth / (sample * 2) >= width && uprightHeight / (sample * 2) >= height) sample *= 2
        val sampled =
            resolver.openInputStream(uri)?.use {
                BitmapFactory.decodeStream(it, null, BitmapFactory.Options().apply { inSampleSize = sample })
            } ?: throw Unreadable("the picture cannot be decoded")
        // Scale in the stored orientation, then flip and turn it upright.
        val storedWidth = if (turned) height else width
        val storedHeight = if (turned) width else height
        val matrix =
            Matrix().apply {
                setScale(storedWidth.toFloat() / sampled.width, storedHeight.toFloat() / sampled.height)
                if (flipped) postScale(-1f, 1f)
                postRotate(degrees.toFloat())
            }
        val upright = Bitmap.createBitmap(sampled, 0, 0, sampled.width, sampled.height, matrix, true)
        if (upright !== sampled) sampled.recycle()
        return Pair(upright, bounds.outMimeType == "image/png")
    }

    /** A JPEG has no transparency: what was transparent becomes white, not black. */
    private fun opaque(bitmap: Bitmap): Bitmap {
        if (!bitmap.hasAlpha()) return bitmap
        return Bitmap.createBitmap(bitmap.width, bitmap.height, Bitmap.Config.ARGB_8888).also {
            Canvas(it).apply {
                drawColor(Color.WHITE)
                drawBitmap(bitmap, 0f, 0f, null)
            }
        }
    }

    // --- helpers ---

    private fun root(): File = File(context.applicationContext.cacheDir, DIR)

    private fun foreground(promise: OrbitPromise): Activity? {
        val activity = context.currentActivity
        if (activity == null) promise.reject(FAILED, "no activity on screen to open the camera or the picker from")
        return activity
    }

    private fun busy(promise: OrbitPromise): Boolean {
        if (pending == null && !asking) return false
        promise.reject(BUSY, "the camera or the picker is already open")
        return true
    }

    @Suppress("DEPRECATION")
    private fun cameraDeclared(): Boolean {
        val app = context.applicationContext
        val info = app.packageManager.getPackageInfo(app.packageName, PackageManager.GET_PERMISSIONS)
        return info.requestedPermissions?.contains(Manifest.permission.CAMERA) == true
    }

    private fun granted(): Boolean =
        ContextCompat.checkSelfPermission(context.applicationContext, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED

    /** A whole number in `low..high`, or null when it is missing or out of range. */
    private fun whole(map: OrbitMap, name: String, low: Int, high: Int): Int? {
        if (!map.hasKey(name)) return null
        val value = map.getDouble(name)
        return if (value == floor(value) && value >= low && value <= high) value.toInt() else null
    }

    /** The options, checked again here: the JS entry is not the only caller of a native module. */
    private fun options(map: OrbitMap, promise: OrbitPromise): Options? {
        val maxWidth = whole(map, "maxWidth", 1, MAX_SIDE)
        val maxHeight = whole(map, "maxHeight", 1, MAX_SIDE)
        val quality = if (map.hasKey("quality")) map.getDouble("quality") else Double.NaN
        if (maxWidth == null || maxHeight == null || !(quality >= 0.0 && quality <= 1.0)) {
            promise.reject(INVALID_OPTIONS, "maxWidth and maxHeight are 1 to $MAX_SIDE pixels, quality 0 to 1")
            return null
        }
        return Options(maxWidth, maxHeight, quality)
    }

    /** Runs `work` and turns a failure into a named rejection. */
    private fun guarded(promise: OrbitPromise, work: () -> Unit) {
        try {
            work()
        } catch (error: Unreadable) {
            promise.reject(UNREADABLE, error.message, error)
        } catch (error: OutOfMemoryError) {
            promise.reject(FAILED, "the picture is too large to decode")
        } catch (error: Exception) {
            promise.reject(FAILED, "the camera failed (${error.javaClass.simpleName})", error)
        }
    }

    companion object {
        const val NAME = "OrbitCamera"
        private const val DIR = "orbit-camera"
        private const val CAPTURES = "captures"
        private const val PICTURES = "pictures"
        private const val AUTHORITY_SUFFIX = ".orbitcamera"

        // In step with src/picture.ts.
        private const val MAX_SIDE = 16_384
        private const val MAX_PIXELS = 16_777_216.0
        private const val MAX_LIMIT = 100

        private fun scaledSize(width: Int, height: Int, options: Options): Pair<Int, Int> {
            if (width <= 0 || height <= 0) throw Unreadable("the picture has no size")
            return scaledSize(width, height, options.maxWidth, options.maxHeight)
        }

        /**
         * Inside both bounds and MAX_PIXELS, each side within a pixel of its
         * exact scaled size, never enlarged (src/picture.ts `scaledSize`).
         */
        internal fun scaledSize(width: Int, height: Int, maxWidth: Int, maxHeight: Int): Pair<Int, Int> {
            val scale =
                minOf(
                    minOf(1.0, maxWidth.toDouble() / width),
                    minOf(maxHeight.toDouble() / height, sqrt(MAX_PIXELS / (width.toDouble() * height))),
                )
            val exactWidth = width * scale
            val exactHeight = height * scale
            val w = max(exactWidth.roundToInt(), 1)
            val h = max(exactHeight.roundToInt(), 1)
            if (w.toLong() * h <= MAX_PIXELS) return Pair(w, h)
            // Rounded to the nearest, both sides can overshoot the budget. Each
            // side then stays within a pixel of its exact size, floored or
            // ceiled, and the largest of those that fits wins (both floored
            // always fits).
            val floorWidth = max(floor(exactWidth).toInt(), 1)
            val floorHeight = max(floor(exactHeight).toInt(), 1)
            val ceilWidth = minOf(maxWidth, ceil(exactWidth).toInt())
            val ceilHeight = minOf(maxHeight, ceil(exactHeight).toInt())
            var best = Pair(floorWidth, floorHeight)
            for ((cw, ch) in listOf(Pair(floorWidth, max(floorHeight, ceilHeight)), Pair(max(floorWidth, ceilWidth), floorHeight))) {
                val area = cw.toLong() * ch
                if (area <= MAX_PIXELS && area > best.first.toLong() * best.second) best = Pair(cw, ch)
            }
            return best
        }

        const val UNAVAILABLE = "E_ORBIT_CAMERA_UNAVAILABLE"
        const val PERMISSION_DENIED = "E_ORBIT_CAMERA_PERMISSION_DENIED"
        const val BUSY = "E_ORBIT_CAMERA_BUSY"
        const val INVALID_OPTIONS = "E_ORBIT_CAMERA_INVALID_OPTIONS"
        const val UNREADABLE = "E_ORBIT_CAMERA_UNREADABLE"
        const val FOREIGN_PICTURE = "E_ORBIT_CAMERA_FOREIGN_PICTURE"
        const val FAILED = "E_ORBIT_CAMERA_FAILED"
    }
}
