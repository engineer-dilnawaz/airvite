package io.github.engineerdilnawaz.landrop.core

import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Remove old files: a phone with years of history must clean in small slices, reading only what's due, so the hourly
 * run never holds the database for long and costs nothing when nothing is due. The cut-off is exactly the chosen age.
 */
class StorageCleanTest {
    private val day = 86_400_000L
    private val now = 1_000 * day

    /** A stand-in for the database: files kept here by when they were sent, and the reads and removals it saw. */
    private class Kept(at: List<Long>) {
        val left = at.withIndex().associate { (i, t) -> "f$i" to t }.toMutableMap()
        val reads = mutableListOf<Int>()
        fun due(before: Long, limit: Int): List<String> =
            left.entries.filter { it.value < before }.sortedBy { it.value }.take(limit).map { it.key }.also { reads += it.size }
        fun remove(ids: List<String>) { ids.forEach(left::remove) }
    }

    @Test fun onlyFilesOlderThanTheChoiceGo() = runBlocking {
        // 30 days: one sent 31 days ago goes; one sent 29 days ago, and one exactly 30 days ago, stay.
        val kept = Kept(listOf(now - 31 * day, now - 29 * day, now - 30 * day))
        assertEquals(1, cleanOldFiles(30, now, kept::due, kept::remove))
        assertEquals(setOf("f1", "f2"), kept.left.keys)
    }

    @Test fun neverRemovesNothing() = runBlocking {
        // Never (0): not even read, however old the files.
        val kept = Kept(listOf(now - 900 * day))
        assertEquals(0, cleanOldFiles(0, now, kept::due, kept::remove))
        assertTrue(kept.reads.isEmpty())
        assertEquals(1, kept.left.size)
    }

    @Test fun aBigBacklogGoesInSlices() = runBlocking {
        // 250 old files and 5 new: three reads of at most a slice each, every old file gone, the new ones kept.
        val kept = Kept(List(250) { now - (200 + it) * day } + List(5) { now - it * day })
        assertEquals(250, cleanOldFiles(30, now, kept::due, kept::remove))
        assertEquals(listOf(CLEAN_SLICE, CLEAN_SLICE, 50), kept.reads)
        assertEquals(5, kept.left.size)
    }

    @Test fun nothingDueIsOneRead() = runBlocking {
        // The usual hour: a single read that finds nothing, whatever the history's size.
        val kept = Kept(List(10_000) { now - (it % 20) * day })
        assertEquals(0, cleanOldFiles(30, now, kept::due, kept::remove))
        assertEquals(listOf(0), kept.reads)
    }

    @Test fun aRemovalThatDoesNothingStopsRatherThanLooping() = runBlocking {
        // If the files can't be removed, the same slice comes back: the run stops instead of spinning forever.
        val kept = Kept(List(150) { now - 100 * day })
        var reads = 0
        cleanOldFiles(30, now, { b, l -> reads++; kept.due(b, l) }) { }
        assertEquals(2, reads)
    }
}
