package io.github.engineerdilnawaz.landrop.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Keep at most: a phone fills up with what others send, so past the cap the oldest go, as few as it takes, and never
 * one someone pinned or is looking at.
 */
class StorageCapTest {
    private val mb = 1024L * 1024
    private fun kept(id: String, sizeMb: Long, at: Long, protected: Boolean = false) = KeptFile(id, sizeMb * mb, at, protected)

    @Test fun oneBigFileRemovesSeveralOldOnes() {
        // A 300 MB video into a full 500 MB cap: the three oldest go until it fits, the newest stays.
        val files = listOf(kept("new", 125, 40), kept("a", 125, 10), kept("b", 125, 20), kept("c", 125, 30))
        assertEquals(Fit.Remove(listOf("a", "b", "c")), fitUnderCap(files, 300 * mb, 500 * mb))
    }

    @Test fun anExactFitRemovesNothingExtra() {
        // Landing exactly on the cap is within it: removing more would throw away a file for nothing.
        val files = listOf(kept("a", 200, 10), kept("b", 200, 20))
        assertEquals(Fit.Remove(emptyList<String>()), fitUnderCap(files, 100 * mb, 500 * mb))
        assertEquals(Fit.Remove(listOf("a")), fitUnderCap(files, 101 * mb, 500 * mb))
    }

    @Test fun aFileBiggerThanTheCapIsRefused() {
        // Emptying everything still wouldn't make room: refuse it rather than wipe the phone's whole history.
        assertEquals(Fit.TooBig, fitUnderCap(listOf(kept("a", 10, 10)), 501 * mb, 500 * mb))
    }

    @Test fun aProtectedFileIsNeverChosen() {
        // A pinned photo, or the one open in the viewer, stays even though it's the oldest: the next oldest goes instead.
        val files = listOf(kept("pinned", 200, 1, protected = true), kept("b", 200, 20), kept("c", 100, 30))
        val fit = fitUnderCap(files, 200 * mb, 500 * mb) as Fit.Remove
        assertFalse("pinned" in fit.ids)
        assertEquals(listOf("b"), fit.ids)
    }

    @Test fun noLimitNeverEvicts() {
        // "No limit" means the person chose to keep everything, however much it is.
        assertEquals(Fit.Remove(emptyList<String>()), fitUnderCap(listOf(kept("a", 9000, 1)), 9000 * mb, null))
    }

    @Test fun loweringTheCapBringsWhatsKeptDownToIt() {
        // Lowering the cap applies at once: nothing new is coming, the oldest go until what's left is under it.
        val files = listOf(kept("a", 400, 10), kept("b", 400, 20), kept("c", 400, 30))
        assertEquals(Fit.Remove(listOf("a", "b")), fitUnderCap(files, 0, 500 * mb))
    }

    @Test fun onlyPhotosVideosAndZipsFromOthersCount() {
        // Voice notes and documents are small and precious, and what this phone sent is its person's own: none count.
        assertTrue(countsTowardCap("laptop", "image/jpeg", "a.jpg"))
        assertTrue(countsTowardCap("laptop", "video/mp4", "a.mp4"))
        assertTrue(countsTowardCap("laptop", "application/octet-stream", "Photos.ZIP"))
        assertFalse(countsTowardCap("laptop", "audio/webm", "Voice message.webm"))
        assertFalse(countsTowardCap("laptop", "application/pdf", "a.pdf"))
        assertFalse(countsTowardCap("self", "image/jpeg", "a.jpg"))
    }

    @Test fun anUnknownSavedCapFallsBackToTheDefault() {
        // A value from another build or a typo must never mean "no limit" by accident.
        assertEquals(DEFAULT_STORAGE_CAP, storageCap(null))
        assertEquals(DEFAULT_STORAGE_CAP, storageCap("123"))
        assertEquals(null, storageCap("none"))
        assertEquals(500 * mb, storageCap(storageCapSetting(500 * mb)))
    }
}
