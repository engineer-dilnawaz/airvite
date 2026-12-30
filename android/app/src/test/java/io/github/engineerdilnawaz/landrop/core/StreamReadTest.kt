package io.github.engineerdilnawaz.landrop.core

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * A 410 from the phone a file streams from makes the other phone blur it as stopped for good, and it doesn't ask again,
 * while the sender still shows Stop sharing (P1 on v0.2.32: "Stream" on one phone, "Stream · stopped" on the other).
 * So only a file that's really gone may say so; a moment's failure to open it must leave it shared.
 */
class StreamReadTest {
    @Test
    fun aFileDeletedOrNoLongerAllowedIsGoneForGood() {
        assertTrue(unreadableForGood(java.io.FileNotFoundException("deleted")))
        assertTrue(unreadableForGood(SecurityException("permission given back")))
        // The provider gave nothing at all to read.
        assertTrue(unreadableForGood(null))
    }

    @Test
    fun aMomentsTroubleOpeningItIsNotAStop() {
        assertFalse(unreadableForGood(java.io.IOException("provider busy")))
        assertFalse(unreadableForGood(IllegalStateException("provider died")))
    }
}
