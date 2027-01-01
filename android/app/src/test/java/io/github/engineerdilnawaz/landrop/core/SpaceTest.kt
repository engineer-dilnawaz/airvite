package io.github.engineerdilnawaz.landrop.core

import java.io.File
import org.junit.After
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * A file that would leave less than the margin free is not fetched or kept: the chats save into that room, so a
 * storage filled by a big file must never leave them unable to save. A phone that won't say how full it is still takes
 * files, as a write that fails does so safely.
 */
class SpaceTest {
    private val was = Space.free
    private val dir = File(".")
    @After fun restore() { Space.free = was }

    @Test
    fun aFileThatWouldEatIntoTheMarginIsRefusedAndOneThatFitsIsNot() {
        Space.free = { Space.MARGIN_BYTES + 1_000 }
        assertTrue(Space.hasRoom(dir, 1_000))
        assertFalse(Space.hasRoom(dir, 1_001))
    }

    @Test
    fun aStorageThatWontSayLetsFilesThrough() {
        Space.free = { null }
        assertTrue(Space.hasRoom(dir, Long.MAX_VALUE))
    }

    @Test
    fun aSaveThatFailedForWantOfRoomIsToldAndOtherErrorsAreNot() {
        var told = 0
        val was = Space.onFull
        Space.onFull = { told++ }
        try {
            Space.noticed(RuntimeException("saving", java.io.IOException("write failed: ENOSPC (No space left on device)")))
            Space.noticed(IllegalStateException("database or disk is full (code 13 SQLITE_FULL)"))
            Space.noticed(IllegalStateException("something else"))
            assertTrue(told == 2)
        } finally {
            Space.onFull = was
        }
    }
}
