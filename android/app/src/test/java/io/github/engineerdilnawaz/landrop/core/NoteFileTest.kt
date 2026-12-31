package io.github.engineerdilnawaz.landrop.core

import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * A note added to a share link becomes a file whoever opens the link downloads, so its extension decides what opens it:
 * JSON must stay valid JSON, Markdown must render, code must show as code (fenced, so a Markdown viewer keeps its lines
 * and symbols) and plain words stay plain. Its name must be legal on every system and never clash with another file in
 * the same link. The laptop follows the same rules, so a link reads the same from either.
 */
class NoteFileTest {
    private fun note(text: String, name: String = "", taken: Set<String> = emptySet()) = noteFile(text, name, "Pixel 9", taken)

    @Test fun `an object or array that parses is JSON, kept exactly as typed`() {
        val text = "  {\"a\": [1, 2]}\n"
        assertEquals(NoteFile("Pixel 9.json", text, "application/json"), note(text))
        assertEquals("application/json", note("[1, 2, 3]").mime)
    }

    @Test fun `a bare JSON value or broken JSON is not called JSON, so a viewer won't choke on it`() {
        // "42" parses as JSON but isn't an object or array: a number in a .json file helps nobody.
        assertEquals("text/plain", note("42").mime)
        // Starts like JSON but doesn't parse: as .json it would fail to open.
        assertEquals(".txt", note("{ not json").fileName.substringAfterLast('.').let { ".$it" })
    }

    @Test fun `any Markdown mark makes it Markdown, kept as typed so it renders`() {
        for (text in listOf("# Title", "Shopping\n- milk", "Steps\n1. open", "> quoted", "see [docs](https://x.y)", "| a | b |")) {
            val n = note(text)
            assertEquals(text, "text/markdown", n.mime)
            assertEquals(text, text, n.content)
            assertEquals(text, "Pixel 9.md", n.fileName)
        }
    }

    @Test fun `a fenced block typed by hand is Markdown already, so it isn't fenced twice`() {
        val text = "```\nval x = 1;\n```"
        assertEquals(NoteFile("Pixel 9.md", text, "text/markdown"), note(text))
    }

    @Test fun `code is fenced so a Markdown viewer shows it as code, not reflowed prose`() {
        val text = "fun main() {\n  println(\"hi\")\n}"
        assertEquals(NoteFile("Pixel 9.md", "```\n$text\n```\n", "text/markdown"), note(text))
        assertEquals("text/markdown", note("const f = (a) => a\nf(2)").mime)
    }

    @Test fun `one line of code or prose with the odd comma stays plain text`() {
        // One line is too little to call code.
        assertEquals("text/plain", note("x = foo();").mime)
        // Under 30% of lines look like code: prose that happens to end in a comma.
        assertEquals("text/plain", note("Dear Sam,\nThanks for lunch\nSee you soon\nBye for now").mime)
        assertEquals(NoteFile("Pixel 9.txt", "Just words", "text/plain"), note("Just words"))
    }

    @Test fun `the name typed is used, else this device's, else Note`() {
        assertEquals("Groceries.txt", note("eggs", name = "  Groceries  ").fileName)
        assertEquals("Pixel 9.txt", note("eggs", name = "   ").fileName)
        assertEquals("Note.txt", noteFile("eggs", "", "", emptySet()).fileName)
        // Only illegal characters: nothing usable is left.
        assertEquals("Note.txt", note("eggs", name = "///").fileName)
    }

    @Test fun `characters illegal in file names are dropped, spaces collapsed, length capped`() {
        assertEquals("ab cd ef.txt", note("x", name = "a/b\\ c:d*?  \"e<f>|\u0007").fileName)
        assertEquals("a b.txt", note("x", name = "a \t  b").fileName)
        assertEquals("y".repeat(60) + ".txt", note("x", name = "y".repeat(80)).fileName)
    }

    @Test fun `a name already in the link gets a number, ignoring case, so no file hides another`() {
        assertEquals("Pixel 9 2.txt", note("x", taken = setOf("pixel 9.TXT")).fileName)
        assertEquals("Pixel 9 3.txt", note("x", taken = setOf("Pixel 9.txt", "Pixel 9 2.txt")).fileName)
        // Same base but a different type doesn't clash.
        assertEquals("Pixel 9.md", note("# hi", taken = setOf("Pixel 9.txt")).fileName)
    }
}
