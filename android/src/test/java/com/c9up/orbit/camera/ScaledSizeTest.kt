package com.c9up.orbit.camera

import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sqrt
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class ScaledSizeTest {
    private val maxSide = 16_384
    private val maxPixels = 16_777_216L

    private fun size(width: Int, height: Int, maxWidth: Int = maxSide, maxHeight: Int = maxSide) =
        OrbitCameraModule.scaledSize(width, height, maxWidth, maxHeight)

    @Test
    fun givesWhatSrcPictureTsGives() {
        // Rounded, 8160 x 6120 would give 4730 x 3547: 94 pixels over the budget.
        assertEquals(Pair(4729, 3547), size(8160, 6120))
        assertEquals(Pair(3547, 4729), size(6120, 8160))
        assertEquals(Pair(2867, 5851), size(3000, 6120))
        assertEquals(Pair(1752, 9573), size(3000, 16_384))
        assertEquals(Pair(1600, 1200), size(4000, 3000, 1600, 1600))
        assertEquals(Pair(640, 480), size(640, 480))
    }

    @Test
    fun staysWithinTheBoundsAndThePixelBudgetEachSideWithinAPixel() {
        for ((maxWidth, maxHeight) in listOf(Pair(maxSide, maxSide), Pair(4729, 4000), Pair(9000, 5850))) {
            for (width in 3000..maxSide step 37) {
                for (height in listOf(1, 7, 480, 3001, 6120, 9999, maxSide)) {
                    val scale =
                        min(
                            min(1.0, maxWidth.toDouble() / width),
                            min(maxHeight.toDouble() / height, sqrt(maxPixels / (width.toDouble() * height))),
                        )
                    val (w, h) = size(width, height, maxWidth, maxHeight)
                    val at = "$width x $height in $maxWidth x $maxHeight: $w x $h"
                    assertTrue(at, w.toLong() * h <= maxPixels)
                    assertTrue(at, w <= min(width, maxWidth) && h <= min(height, maxHeight))
                    assertTrue(at, abs(w - width * scale) < 1)
                    assertTrue(at, abs(h - max(1.0, height * scale)) < 1)
                }
            }
        }
    }
}
