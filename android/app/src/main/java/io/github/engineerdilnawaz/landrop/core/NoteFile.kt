package io.github.engineerdilnawaz.landrop.core

import kotlinx.serialization.json.Json

/** A note typed for a share link, as the small file it becomes: its name, what's written in it and its type. */
data class NoteFile(val fileName: String, val content: String, val mime: String)

private val HEADING = Regex("^#{1,6} ")
private val LIST = Regex("^\\s*([-*+]|\\d+\\.) ")
private val QUOTE = Regex("^> ")
private val LINK = Regex("\\[[^\\]]+\\]\\([^)]+\\)")
private val TABLE = Regex("^\\|.*\\|$")
private val CODE_ENDS = listOf(";", "{", "}", ")", ",")
private val CODE_STARTS = listOf("import ", "from ", "def ", "class ", "function ", "const ", "let ", "var ", "fun ", "val ", "public ", "private ", "#include", "package ", "return ")
private val ILLEGAL = Regex("[/\\\\:*?\"<>|\\p{Cntrl}]")

/**
 * A note as a file, by the same rules as the laptop's: JSON (an object or array that parses) as `.json`; Markdown as
 * `.md`; something that reads as code as `.md` inside a fence, so it shows as code; anything else as `.txt`. Named
 * after [name], else [deviceName], made safe for a file name; a name already in [taken] (any case) gets " 2", " 3"…
 */
fun noteFile(text: String, name: String, deviceName: String, taken: Set<String>): NoteFile {
    val trimmed = text.trim()
    val lines = text.lines()
    val nonEmpty = lines.filter { it.isNotBlank() }
    val json = (trimmed.startsWith("{") || trimmed.startsWith("[")) && runCatching { Json.parseToJsonElement(trimmed) }.isSuccess
    val markdown = lines.any { l ->
        HEADING.containsMatchIn(l) || LIST.containsMatchIn(l) || l.startsWith("```") || QUOTE.containsMatchIn(l) || LINK.containsMatchIn(l) || TABLE.containsMatchIn(l)
    }
    val code = nonEmpty.size >= 2 && nonEmpty.count { l ->
        CODE_ENDS.any { l.endsWith(it) } || CODE_STARTS.any { l.startsWith(it) } || l.contains("=>")
    } * 10 >= nonEmpty.size * 3
    val (ext, content, mime) = when {
        json -> Triple(".json", text, "application/json")
        markdown -> Triple(".md", text, "text/markdown")
        code -> Triple(".md", "```\n$text\n```\n", "text/markdown")
        else -> Triple(".txt", text, "text/plain")
    }
    val base = (name.trim().ifEmpty { deviceName })
        .replace(ILLEGAL, "").replace(Regex("\\s+"), " ").trim().take(60).trim().ifEmpty { "Note" }
    val lower = taken.map { it.lowercase() }.toSet()
    var fileName = base + ext
    var n = 2
    while (fileName.lowercase() in lower) fileName = "$base ${n++}$ext"
    return NoteFile(fileName, content, mime)
}
