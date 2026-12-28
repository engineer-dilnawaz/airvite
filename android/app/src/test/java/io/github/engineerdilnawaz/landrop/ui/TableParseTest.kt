package io.github.engineerdilnawaz.landrop.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * A CSV or TSV opens as a table the same way on the phone and the laptop (apps/web/app/table.ts): what the heading is,
 * how many rows there are, and whether the viewer says "first 5,000" or "the rest is in the file" must not lie.
 */
class TableParseTest {
    private fun lines(n: Int) = (1..n).joinToString("\n") { "r$it,$it" }

    @Test
    fun saysFirst5000OnlyWhenThereAreMoreRows() {
        // Exactly 5,000 rows under the heading: all shown, nothing more to say.
        val exact = parseTable("a,b\n" + lines(MAX_ROWS), ',')
        assertEquals(MAX_ROWS, exact.rows.size)
        assertFalse(exact.more)
        // One more and the viewer must say only the first 5,000 show.
        val over = parseTable("a,b\n" + lines(MAX_ROWS + 1), ',')
        assertEquals(MAX_ROWS, over.rows.size)
        assertTrue(over.more)
    }

    @Test
    fun aFileUnderOneMegabyteIsReadWhole() {
        val t = readTable("a\nb\n".toByteArray().inputStream(), ',')
        assertFalse(t.cut)
        assertEquals(listOf(listOf("b")), t.rows)
    }

    @Test
    fun aCutFileCountsOnlyTheRowsItRead() {
        // 2,000 rows of ~600 bytes: over 1 MB, under 5,000 rows, so the count is the rows read and nothing else.
        val cell = "y".repeat(600)
        val text = "h\n" + (1..2_000).joinToString("") { "$cell\n" }
        val t = readTable(text.toByteArray().inputStream(), ',')
        assertTrue(t.cut)
        val whole = (1_000_000 - 2) / (cell.length + 1)
        assertEquals(whole, t.rows.size)
        assertTrue(t.rows.all { it == listOf(cell) })
    }

    @Test
    fun aByteOrderMarkIsNotPartOfTheFirstHeading() {
        assertEquals(listOf("name", "age"), parseTable("﻿name,age\nAna,3", ',').head)
        // A quoted first cell still reads as quoted, its comma kept inside.
        assertEquals(listOf("a, b", "c"), parseTable("﻿\"a, b\",c\n1,2", ',').head)
        val read = readTable(byteArrayOf(0xEF.toByte(), 0xBB.toByte(), 0xBF.toByte()).plus("id\n7".toByteArray()).inputStream(), ',')
        assertEquals(listOf("id"), read.head)
    }

    @Test
    fun readsCsvAsSpreadsheetsWriteIt() {
        val t = parseTable("a,b\r\n\"say \"\"hi\"\"\",\"two\nlines\"\r\n\r\n,\n1\n", ',')
        assertEquals(listOf("a", "b"), t.head)
        // Doubled quotes, a line break in quotes, CRLF, blank rows dropped, a short row kept short.
        assertEquals(listOf(listOf("say \"hi\"", "two\nlines"), listOf("1")), t.rows)
        assertEquals(listOf(listOf("1", "2")), parseTable("a\tb\n1\t2", '\t').rows)
    }
}
