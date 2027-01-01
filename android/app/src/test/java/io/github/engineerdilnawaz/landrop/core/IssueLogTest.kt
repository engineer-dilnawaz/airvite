package io.github.engineerdilnawaz.landrop.core

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * An issue's log must fit the website's limit in bytes, or the issue is refused ("That issue doesn't look right") on
 * every try. A log of names with curly quotes and emoji is several bytes a character, so counting characters isn't enough.
 */
class IssueLogTest {
    @Test
    fun aLogOfManyByteCharactersIsCutToFitKeepingItsNewestPart() {
        val log = "old line\n" + "Dilnawaz’s S25 FE 😀 sent a file\n".repeat(40_000) + "the newest line"
        val sent = newestBytes(log, 850_000)
        assertTrue(sent.size <= 850_000)
        assertTrue(sent.decodeToString().endsWith("the newest line"))
        assertTrue(!sent.decodeToString().startsWith("old line"))
    }

    @Test
    fun aLogThatFitsIsSentWhole() {
        val log = "short log ’\n"
        assertArrayEquals(log.encodeToByteArray(), newestBytes(log, 850_000))
        assertEquals(0, newestBytes("", 850_000).size)
    }
}
