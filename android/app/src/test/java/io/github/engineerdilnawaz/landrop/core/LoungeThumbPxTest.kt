package io.github.engineerdilnawaz.landrop.core

import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * A Lounge picture is asked for at one of the sizes its holder gives (the protocol's LOUNGE_THUMB_SIZES): any other
 * gets a 404 and the phone falls back to reading the whole photo. Within the size picked in Settings, so Small and
 * Medium keep saving space, and sharp enough for an upright photo's height.
 */
class LoungeThumbPxTest {
    @Test fun alwaysOneTheHolderGives() {
        for (side in listOf(100, 480, 700, 960, 1080, 1220, 1440)) for (ratio in listOf(null, 0.5f, 0.75f, 1f, 1.78f))
            assert(loungeThumbPx(side, ratio) in LOUNGE_THUMB_SIZES) { "$side $ratio" }
    }

    @Test fun withinThePickedSize() {
        assertEquals(480, loungeThumbPx(480, 1.5f)) // Small
        assertEquals(720, loungeThumbPx(960, 1.5f)) // Medium
        assertEquals(1080, loungeThumbPx(1080, 1.5f)) // Sharp on a 1080 screen
        assertEquals(1080, loungeThumbPx(1220, null))
    }

    @Test fun anUprightPhotoIsAskedForTaller() {
        assertEquals(1440, loungeThumbPx(1080, 0.75f))
        assertEquals(1440, loungeThumbPx(960, 0.4f))
    }
}
