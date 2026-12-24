package io.github.engineerdilnawaz.landrop.ui

import io.github.engineerdilnawaz.landrop.core.copyText
import android.content.Intent
import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withLink
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.zIndex
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject

/**
 * A snippet full screen, as on the laptop: code with line numbers and colours, Markdown formatted with its source a
 * tap away, JSON as a tree that folds, with search. Drawn over the chat (the status bar stays), back to close.
 * Nothing in it can run.
 */
@Composable
fun SnippetViewer(s: Snippet, onSave: (() -> Unit)? = null, onDismiss: () -> Unit) {
    BackHandler(onBack = onDismiss)
    val context = androidx.compose.ui.platform.LocalContext.current
    var copied by rememberCopied()
    var wrap by remember { mutableStateOf(false) }
    var source by remember { mutableStateOf(false) }
    // JSON-shaped words that don't parse: a go at fixing them, as the laptops' wand offers, made off the main thread.
    val repair by androidx.compose.runtime.produceState<Pair<String, List<String>>?>(null, s.code) {
        value = if (s.kind != SnippetKind.Json && s.language == "json") kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.Default) { repairJson(s.code) } else null
    }
    var fixed by remember(s.code) { mutableStateOf(false) }
    val shown = repair?.first?.takeIf { fixed } ?: s.code
    val lines = remember(shown) { shown.lines() }
    val json = remember(shown) { if (s.kind == SnippetKind.Json || shown !== s.code) parseJson(shown) else null }
    val tree = remember(json) { json?.let { JsonTree(it) } }

    // A plain column over the chat, not a dialog, so the status bar keeps showing above the header.
    Column(Modifier.fillMaxSize().background(colors.panel).clickable(enabled = false) {}) {
        val subtitle = when {
            tree != null -> tree.summary
            lines.size == 1 -> "1 line"
            else -> "%,d lines".format(lines.size)
        }
        Header(s.title, subtitle = subtitle, back = onDismiss) {
            when {
                s.kind == SnippetKind.Markdown -> Segment(listOf("Formatted", "Code"), if (source) 1 else 0) { source = it == 1 }
                tree != null -> {
                    HeaderIcon(Ico.ArrowDown, "Expand all", enabled = tree.folded.isNotEmpty()) { tree.expandAll() }
                    HeaderIcon(Ico.ArrowUp, "Collapse all") { tree.collapseAll() }
                }
                else -> Toggle("Wrap", wrap) { wrap = !wrap }
            }
            IconButton(onClick = { copyText(context, shown); copied = true }) { CopyTick(copied, 22.dp, colors.muted) }
            if (onSave != null) HeaderIcon(Ico.Save, "Save to Downloads", onClick = onSave)
        }
        // What the fix did, while it's shown: only this copy changes.
        repair?.takeIf { fixed }?.let { (_, fixes) ->
            Text(
                "${fixes.joinToString()} — this copy only; your file is untouched", Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp),
                fontSize = 13.sp, color = colors.muted,
            )
        }
        Box(Modifier.weight(1f)) {
            when {
                tree != null -> JsonView(tree)
                s.kind == SnippetKind.Markdown && !source -> MarkdownView(s.code)
                else -> CodeView(lines, s.language, wrap)
            }
            // The offer to fix it, floating at the foot as on the laptops; pressed again it shows it as it came.
            if (repair != null) Box(
                Modifier.align(Alignment.BottomEnd).navigationBarsPadding().padding(16.dp).size(48.dp).clip(androidx.compose.foundation.shape.CircleShape)
                    .background(if (fixed) colors.field else colors.accentFill).clickable(onClickLabel = if (fixed) "Show it as it came" else "Fix it up") { fixed = !fixed },
                contentAlignment = Alignment.Center,
            ) { Icon(Ico.Magic, if (fixed) "Show it as it came" else "Fix it up", Modifier.size(22.dp), tint = if (fixed) colors.muted else Color.White) }
        }
    }
}

/**
 * The laptops' repairJson: a go at making broken JSON parse, for the common mechanical faults — a quote left unescaped
 * inside a value, comments, a comma before a closing brace, single quotes, bare keys, NaN. It never guesses at missing
 * data: if the result still doesn't parse, nothing is offered. The fixed JSON laid out, and what was done.
 */
internal fun repairJson(text: String): Pair<String, List<String>>? {
    val src = text.trim()
    val out = StringBuilder(src.length + 64)
    var quotes = 0; var commas = 0; var comments = 0; var singles = 0; var keys = 0; var words = 0
    fun nextReal(from: Int): Char? {
        var k = from
        while (k < src.length && src[k].isWhitespace()) k++
        return src.getOrNull(k)
    }
    fun wordChar(ch: Char, first: Boolean) = ch in 'A'..'Z' || ch in 'a'..'z' || ch == '_' || ch == '$' || (!first && ch in '0'..'9')
    var i = 0
    while (i < src.length) {
        val c = src[i]
        // A comment, which JSON has no room for.
        if (c == '/' && (src.getOrNull(i + 1) == '/' || src.getOrNull(i + 1) == '*')) {
            val end = if (src[i + 1] == '/') src.indexOf('\n', i) else src.indexOf("*/", i).let { if (it < 0) -1 else it + 2 }
            i = if (end < 0) src.length else end
            comments++
            continue
        }
        // A string, in either kind of quote: inside it, a quote that isn't followed by a comma, a colon or a closing
        // bracket is one the writer meant literally, so it's escaped rather than ending the string.
        if (c == '"' || c == '\'') {
            val single = c == '\''
            if (single) singles++
            out.append('"')
            i++
            while (i < src.length) {
                val ch = src[i]
                if (ch == '\\') { out.append(src, i, minOf(i + 2, src.length)); i += 2; continue }
                // A real newline can't sit inside a JSON string.
                if (ch == '\n') { out.append("\\n"); i++; continue }
                if (ch == (if (single) '\'' else '"')) {
                    if (single || nextReal(i + 1).let { it == null || it in ",:}]" }) break
                    out.append("\\\""); quotes++; i++; continue
                }
                if (ch == '"' && single) { out.append("\\\""); i++; continue }
                out.append(ch)
                i++
            }
            out.append('"')
            i++
            continue
        }
        // A comma with nothing after it but a closing brace or bracket.
        if (c == ',' && nextReal(i + 1).let { it == '}' || it == ']' }) { commas++; i++; continue }
        // A bare word: a key without quotes, or a value JSON doesn't know.
        if (wordChar(c, first = true)) {
            var end = i + 1
            while (end < src.length && wordChar(src[end], first = false)) end++
            val word = src.substring(i, end)
            i = end
            when {
                word == "true" || word == "false" || word == "null" -> out.append(word)
                word == "NaN" || word == "Infinity" || word == "undefined" -> { out.append("null"); words++ }
                nextReal(i) == ':' -> { out.append('"').append(word).append('"'); keys++ }
                else -> { out.append('"').append(word).append('"'); words++ }
            }
            continue
        }
        out.append(c)
        i++
    }
    val fixedText = out.toString()
    val laid = runCatching {
        (if (fixedText.startsWith("[")) JSONArray(fixedText).toString(2) else JSONObject(fixedText).toString(2)).replace("\\/", "/")
    }.getOrNull() ?: return null
    val fixes = buildList {
        fun say(n: Int, one: String, many: String) { if (n > 0) add(if (n == 1) one else "${"%,d".format(n)} $many") }
        say(quotes, "a quote inside a value escaped", "quotes inside values escaped")
        say(singles, "a single-quoted string", "single-quoted strings requoted")
        say(keys, "a key given its quotes", "keys given their quotes")
        say(commas, "a stray comma dropped", "stray commas dropped")
        say(comments, "a comment dropped", "comments dropped")
        say(words, "a bare word quoted", "bare words quoted")
    }
    return laid to fixes.ifEmpty { listOf("tidied up") }
}

// ---------- Header pieces ----------

@Composable
private fun HeaderIcon(icon: androidx.compose.ui.graphics.vector.ImageVector, label: String, enabled: Boolean = true, onClick: () -> Unit) {
    IconButton(onClick = onClick, enabled = enabled) {
        Icon(icon, label, Modifier.size(22.dp), tint = if (enabled) colors.muted else colors.muted.copy(alpha = 0.35f))
    }
}

@Composable
private fun Toggle(label: String, on: Boolean, onClick: () -> Unit) = Text(
    label,
    Modifier.clip(Pill).background(if (on) colors.chipOn else colors.field).clickable(onClick = onClick).padding(horizontal = 14.dp, vertical = 8.dp),
    fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = if (on) colors.chipOnInk else colors.muted,
)

/** Two or three choices in one rounded well, the chosen one lifted onto the panel colour. */
@Composable
private fun Segment(options: List<String>, chosen: Int, onPick: (Int) -> Unit) {
    Row(Modifier.clip(Squircle(12.dp)).background(colors.field).padding(2.dp)) {
        options.forEachIndexed { i, label ->
            Text(
                label,
                Modifier.clip(Squircle(10.dp)).background(if (i == chosen) colors.panel else Color.Transparent).clickable { onPick(i) }
                    .padding(horizontal = 12.dp, vertical = 6.dp),
                fontSize = 13.sp, fontWeight = FontWeight.Medium, color = if (i == chosen) colors.foreground else colors.muted,
            )
        }
    }
}

// ---------- Code ----------

private val mono = TextStyle(fontFamily = FontFamily.Monospace, fontSize = 13.sp, lineHeight = 21.sp)

/**
 * Line numbers down the side, the code beside them, one row per line so a long paste scrolls smoothly. Unwrapped, the
 * code scrolls sideways under line numbers that stay put.
 */
@Composable
private fun CodeView(lines: List<String>, language: String?, wrap: Boolean) {
    val palette = codePalette()
    val across = rememberScrollState()
    val gutter = (16 + 8.5 * lines.size.toString().length).dp
    val shell = language in setOf("bash", "sh", "shell", "zsh", "python", "py", "yaml", "yml", "ruby", "rb")
    LazyColumn(
        Modifier.fillMaxSize().then(if (wrap) Modifier else Modifier.horizontalScroll(across)),
        contentPadding = PaddingValues(top = 8.dp, bottom = 24.dp),
    ) {
        items(lines.size) { n ->
            Row(if (wrap) Modifier.fillMaxWidth() else Modifier) {
                Text(
                    "${n + 1}",
                    Modifier.zIndex(1f).graphicsLayer { translationX = if (wrap) 0f else across.value.toFloat() }.background(colors.panel)
                        .width(gutter).padding(end = 12.dp),
                    style = mono, color = colors.muted.copy(alpha = 0.55f), textAlign = TextAlign.End, softWrap = false,
                )
                Text(
                    remember(lines[n], palette) { highlight(lines[n], palette, shell) },
                    (if (wrap) Modifier.weight(1f) else Modifier).padding(end = 20.dp),
                    style = mono, color = colors.foreground, softWrap = wrap,
                )
            }
        }
        item { Spacer(Modifier.navigationBarsPadding()) }
    }
}

/** The laptop's code colours (GitHub's), light and dark. */
private data class CodePalette(val keyword: Color, val string: Color, val number: Color, val comment: Color, val title: Color, val type: Color, val attr: Color)

@Composable
private fun codePalette() = if (colors.dark) {
    CodePalette(Color(0xFFFF7B72), Color(0xFFA5D6FF), Color(0xFF79C0FF), Color(0xFF8B949E), Color(0xFFD2A8FF), Color(0xFFFFA657), Color(0xFF79C0FF))
} else {
    CodePalette(Color(0xFFCF222E), Color(0xFF0A3069), Color(0xFF0550AE), Color(0xFF59636E), Color(0xFF8250DF), Color(0xFF953800), Color(0xFF0550AE))
}

private val keywords = setOf(
    "fun", "val", "var", "class", "object", "interface", "enum", "data", "sealed", "private", "public", "protected", "internal", "override",
    "return", "if", "else", "when", "for", "while", "do", "in", "is", "as", "null", "true", "false", "this", "super", "import", "package",
    "const", "let", "function", "async", "await", "export", "default", "new", "typeof", "instanceof", "static", "final", "void", "int", "long",
    "boolean", "def", "self", "None", "True", "False", "elif", "lambda", "from", "with", "try", "catch", "finally", "throw", "throws", "switch",
    "case", "break", "continue", "func", "struct", "impl", "pub", "mut", "match", "type", "extends", "implements", "suspend", "companion",
    "lateinit", "init", "where", "yield", "echo", "then", "fi", "done", "esac", "local", "not", "and", "or", "pass", "raise", "except",
    "SELECT", "FROM", "WHERE", "INSERT", "UPDATE", "DELETE", "JOIN", "ORDER", "BY", "GROUP", "LIMIT", "AND", "OR", "NOT", "INTO", "VALUES",
)

private val token = Regex(
    """(//.*$|/\*.*?(\*/|$))|(#.*$)|("(\\.|[^"\\])*"?|'(\\.|[^'\\])*'?|`[^`]*`?)|(\b\d[\d_]*(\.\d+)?[fFLdD]?\b|\b0x[0-9a-fA-F]+\b)|(@\w+)|([A-Za-z_$][\w$]*)""",
)

/** Colours one line: comments, strings, numbers, keywords, function names (before a bracket), and types. */
private fun highlight(line: String, p: CodePalette, hashComments: Boolean): AnnotatedString = buildAnnotatedString {
    var at = 0
    for (m in token.findAll(line)) {
        val v = m.value
        val style = when {
            m.groups[1] != null -> SpanStyle(color = p.comment, fontStyle = FontStyle.Italic)
            m.groups[3] != null -> if (hashComments) SpanStyle(color = p.comment, fontStyle = FontStyle.Italic) else null
            m.groups[4] != null -> SpanStyle(color = p.string)
            m.groups[7] != null -> SpanStyle(color = p.number)
            m.groups[9] != null -> SpanStyle(color = p.attr)
            v in keywords -> SpanStyle(color = p.keyword)
            line.getOrNull(m.range.last + 1) == '(' -> SpanStyle(color = p.title)
            v.first().isUpperCase() && v.length > 1 -> SpanStyle(color = p.type)
            else -> null
        }
        // A '#' that isn't a comment in this language (Kotlin, C#, CSS colours) is just text: carry on after it.
        if (m.groups[3] != null && !hashComments) continue
        append(line.substring(at, m.range.first))
        if (style != null) withStyle(style) { append(v) } else append(v)
        at = m.range.last + 1
    }
    append(line.substring(at.coerceAtMost(line.length)))
}

// ---------- Markdown ----------

private sealed interface Block {
    data class Heading(val level: Int, val text: String) : Block
    data class Para(val text: String) : Block
    data class Item(val marker: String, val text: String, val depth: Int) : Block
    data class Quote(val text: String) : Block
    data class Code(val lines: List<String>) : Block
    data object Rule : Block
}

private fun blocks(md: String): List<Block> {
    val out = mutableListOf<Block>()
    val para = StringBuilder()
    fun flush() { if (para.isNotBlank()) out += Block.Para(para.toString().trim()); para.clear() }
    val lines = md.lines()
    var i = 0
    while (i < lines.size) {
        val line = lines[i]
        val t = line.trim()
        when {
            t.startsWith("```") -> {
                flush()
                val code = mutableListOf<String>()
                i++
                while (i < lines.size && !lines[i].trim().startsWith("```")) code += lines[i++]
                out += Block.Code(code)
            }
            t.isEmpty() -> flush()
            Regex("^#{1,6}\\s").containsMatchIn(t) -> { flush(); out += Block.Heading(t.takeWhile { it == '#' }.length, t.trimStart('#').trim()) }
            Regex("^(-{3,}|\\*{3,}|_{3,})$").matches(t) -> { flush(); out += Block.Rule }
            Regex("^[-*+]\\s").containsMatchIn(t) -> { flush(); out += Block.Item("•", t.drop(2).trim(), (line.length - line.trimStart().length) / 2) }
            Regex("^\\d+[.)]\\s").containsMatchIn(t) -> {
                flush(); out += Block.Item(t.substringBefore(' '), t.substringAfter(' ').trim(), (line.length - line.trimStart().length) / 2)
            }
            t.startsWith(">") -> { flush(); out += Block.Quote(t.trimStart('>').trim()) }
            else -> para.append(t).append(' ')
        }
        i++
    }
    flush()
    return out
}

private val inline = Regex("""\*\*(.+?)\*\*|__(.+?)__|`([^`]+)`|\[([^\]]+)]\(([^)\s]+)\)|\*([^*]+)\*|_([^_]+)_""")

/** Bold, italic, inline code and links inside a line of Markdown; a tapped link goes to [onLink]. */
private fun inlineText(text: String, link: Color, codeBg: Color, onLink: (String) -> Unit): AnnotatedString = buildAnnotatedString {
    var at = 0
    for (m in inline.findAll(text)) {
        append(text.substring(at, m.range.first))
        val g = m.groupValues
        when {
            g[1].isNotEmpty() || g[2].isNotEmpty() -> withStyle(SpanStyle(fontWeight = FontWeight.SemiBold)) { append(g[1].ifEmpty { g[2] }) }
            g[3].isNotEmpty() -> withStyle(SpanStyle(fontFamily = FontFamily.Monospace, background = codeBg, fontSize = 13.5.sp)) { append(" ${g[3]} ") }
            g[4].isNotEmpty() -> withLink(
                LinkAnnotation.Clickable(g[5], TextLinkStyles(SpanStyle(color = link, fontWeight = FontWeight.Medium, textDecoration = TextDecoration.Underline))) { onLink(g[5]) },
            ) { append(g[4]) }
            else -> withStyle(SpanStyle(fontStyle = FontStyle.Italic)) { append(g[6].ifEmpty { g[7] }) }
        }
        at = m.range.last + 1
    }
    append(text.substring(at))
}

/** A line of Markdown's words alone, as a heading's link name is made from them. */
private fun plainInline(text: String): String = inline.replace(text) { m -> m.groupValues.let { g -> listOf(1, 2, 3, 4, 6, 7).firstNotNullOfOrNull { g[it].ifEmpty { null } } ?: "" } }

/**
 * A heading's link name as GitHub makes it, so a README's table of contents finds it: lowercase,
 * punctuation dropped, spaces as hyphens, and a repeat gets -1, -2. [seen] holds the document's names so far.
 */
internal fun headingSlug(text: String, seen: MutableMap<String, Int>): String {
    val base = text.trim().lowercase().replace(Regex("[^\\p{L}\\p{M}\\p{N}\\p{Pc} -]"), "").replace(' ', '-')
    var slug = base
    while (slug in seen) {
        val n = seen.getValue(base) + 1
        seen[base] = n
        slug = "$base-$n"
    }
    seen[slug] = 0
    return slug
}

/**
 * Markdown as a page: headings, paragraphs, lists, quotes, code blocks and rules. A link to "#a-heading"
 * scrolls to it; any other opens in the app that handles it, or does nothing if none does.
 */
@Composable
private fun MarkdownView(md: String) {
    val all = remember(md) { blocks(md) }
    val anchors = remember(all) {
        val seen = mutableMapOf<String, Int>()
        buildMap { all.forEachIndexed { i, b -> if (b is Block.Heading) put(headingSlug(plainInline(b.text), seen), i) } }
    }
    val list = rememberLazyListState()
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val onLink: (String) -> Unit = { url ->
        if (url.startsWith("#")) {
            val name = Uri.decode(url.drop(1)).lowercase().removePrefix("user-content-")
            anchors[name]?.let { scope.launch { list.animateScrollToItem(it) } }
        } else {
            // A web page opens in the browser; a link to another file in the folder has nowhere to go.
            try { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) } catch (_: Exception) {}
        }
    }
    val link = colors.link
    val codeBg = colors.field
    LazyColumn(Modifier.fillMaxSize(), state = list, contentPadding = PaddingValues(horizontal = 20.dp, vertical = 16.dp)) {
        items(all.size) { i ->
            when (val b = all[i]) {
                is Block.Heading -> Text(
                    inlineText(b.text, link, codeBg, onLink),
                    Modifier.padding(top = if (i == 0) 0.dp else 18.dp, bottom = 6.dp),
                    fontSize = when (b.level) { 1 -> 26.sp; 2 -> 21.sp; 3 -> 18.sp; else -> 16.sp },
                    lineHeight = when (b.level) { 1 -> 32.sp; 2 -> 27.sp; else -> 24.sp },
                    fontWeight = FontWeight.Bold, color = colors.foreground,
                )
                is Block.Para -> Text(inlineText(b.text, link, codeBg, onLink), Modifier.padding(vertical = 6.dp), fontSize = 15.sp, lineHeight = 24.sp, color = colors.foreground)
                is Block.Item -> Row(Modifier.padding(start = (b.depth * 18).dp, top = 3.dp, bottom = 3.dp)) {
                    Text(b.marker, Modifier.widthIn(min = 22.dp), fontSize = 15.sp, lineHeight = 24.sp, color = colors.muted)
                    Text(inlineText(b.text, link, codeBg, onLink), fontSize = 15.sp, lineHeight = 24.sp, color = colors.foreground)
                }
                is Block.Quote -> Row(Modifier.padding(vertical = 6.dp).height(androidx.compose.foundation.layout.IntrinsicSize.Min)) {
                    Box(Modifier.width(3.dp).fillMaxHeight().clip(Pill).background(colors.muted.copy(alpha = 0.35f)))
                    Spacer(Modifier.width(12.dp))
                    Text(inlineText(b.text, link, codeBg, onLink), fontSize = 15.sp, lineHeight = 24.sp, color = colors.muted, fontStyle = FontStyle.Italic)
                }
                is Block.Code -> Text(
                    b.lines.joinToString("\n"),
                    Modifier.padding(vertical = 8.dp).fillMaxWidth().clip(Squircle(12.dp)).background(colors.field)
                        .horizontalScroll(rememberScrollState()).padding(14.dp),
                    style = mono, color = colors.foreground, softWrap = false,
                )
                Block.Rule -> Box(Modifier.padding(vertical = 14.dp).fillMaxWidth().height(1.dp).background(colors.muted.copy(alpha = 0.2f)))
            }
        }
        item { Spacer(Modifier.navigationBarsPadding()) }
    }
}

// ---------- JSON ----------

private fun parseJson(text: String): Any? = runCatching { if (text.trimStart().startsWith("[")) JSONArray(text) else JSONObject(text) }.getOrNull()

/** One line of the tree. */
private class JsonRow(val id: String, val depth: Int, val key: String?, val kind: Int, val value: Any?, val comma: Boolean, val count: Int = 0) {
    companion object { const val LEAF = 0; const val OPEN = 1; const val CLOSE = 2; const val FOLDED = 3 }
}

/** Past this many lines the tree opens folded, so a huge paste never stalls the screen. */
private const val OPEN_FOLDED_ABOVE = 2000

/** The JSON as rows to draw, which objects and arrays are folded, and what search finds. */
private class JsonTree(val root: Any) {
    var folded by mutableStateOf(emptySet<String>())
    val all: List<JsonRow> = rows(emptySet())
    val containers = all.filter { it.kind == JsonRow.OPEN && it.id.isNotEmpty() }.map { it.id }
    val summary: String = when (root) {
        is JSONObject -> "${root.length().grouped()} ${if (root.length() == 1) "key" else "keys"} · %,d lines".format(all.size)
        is JSONArray -> "${root.length().grouped()} ${if (root.length() == 1) "item" else "items"} · %,d lines".format(all.size)
        else -> ""
    }

    init { if (all.size > OPEN_FOLDED_ABOVE) folded = containers.toSet() }

    fun expandAll() { folded = emptySet() }
    fun collapseAll() { folded = containers.toSet() }
    fun toggle(id: String) { folded = if (id in folded) folded - id else folded + id }
    /** Opens every object and array around these rows, so matches inside folded ones show. */
    fun unfoldAround(ids: Collection<String>) {
        val parents = ids.flatMap { id -> generateSequence(id.substringBeforeLast('/', "")) { p -> if (p.isEmpty()) null else p.substringBeforeLast('/', "") }.toList() + "" }
        if (folded.any { it in parents }) folded = folded - parents.toSet()
    }

    fun rows(folded: Set<String>): List<JsonRow> = buildList {
        fun walk(v: Any?, key: String?, id: String, depth: Int, comma: Boolean) {
            val size = when (v) { is JSONObject -> v.length(); is JSONArray -> v.length(); else -> -1 }
            if (size < 0) { add(JsonRow(id, depth, key, JsonRow.LEAF, v, comma)); return }
            if (id in folded && id.isNotEmpty()) { add(JsonRow(id, depth, key, JsonRow.FOLDED, v, comma, size)); return }
            add(JsonRow(id, depth, key, JsonRow.OPEN, v, false, size))
            when (v) {
                is JSONObject -> v.keys().asSequence().toList().let { keys -> keys.forEachIndexed { i, k -> walk(v.opt(k), k, "$id/${k.replace("/", "%2F")}", depth + 1, i < keys.size - 1) } }
                is JSONArray -> for (i in 0 until v.length()) walk(v.opt(i), null, "$id/$i", depth + 1, i < v.length() - 1)
            }
            add(JsonRow("$id#", depth, null, JsonRow.CLOSE, v, comma))
        }
        walk(root, null, "", 0, false)
    }
}

private fun leafText(v: Any?): String = when (v) {
    null, JSONObject.NULL -> "null"
    is String -> JSONObject.quote(v).replace("\\/", "/")
    else -> v.toString()
}

/** The tree: a search field, then one row per line, objects and arrays folding at their arrow or their "… n keys". */
@Composable
private fun JsonView(tree: JsonTree) {
    val p = codePalette()
    val focus = LocalFocusManager.current
    var search by remember { mutableStateOf("") }
    var current by remember { mutableIntStateOf(0) }
    val q = search.trim().lowercase()
    // Matches are found in the whole tree, folded or not; stepping to one unfolds what's around it.
    val matches = remember(q) {
        if (q.isEmpty()) emptyList()
        else tree.all.filter { (it.kind == JsonRow.LEAF || it.kind == JsonRow.OPEN) && (it.key?.lowercase()?.contains(q) == true || (it.kind == JsonRow.LEAF && leafText(it.value).lowercase().contains(q))) }.map { it.id }
    }
    LaunchedEffect(matches) { current = 0; tree.unfoldAround(matches.take(200)) }
    val rows = remember(tree.folded) { tree.rows(tree.folded) }
    val list = rememberLazyListState()
    val across = rememberScrollState()
    LaunchedEffect(current, matches, rows) {
        val id = matches.getOrNull(current) ?: return@LaunchedEffect
        tree.unfoldAround(listOf(id))
        val i = rows.indexOfFirst { it.id == id }
        if (i >= 0) list.animateScrollToItem((i - 4).coerceAtLeast(0))
    }
    val hit = if (colors.dark) Color(0xFF6B5A16) else Color(0xFFFFF1A8)
    val strong = if (colors.dark) Color(0xFF9A7A0A) else Color(0xFFFFD43B)

    Column(Modifier.fillMaxSize().imePadding()) {
        Row(
            Modifier.padding(horizontal = 16.dp, vertical = 6.dp).fillMaxWidth().height(44.dp).clip(Squircle(16.dp)).background(colors.field).padding(start = 12.dp, end = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(Ico.Search, null, Modifier.size(18.dp), tint = colors.muted)
            Spacer(Modifier.width(8.dp))
            Box(Modifier.weight(1f), contentAlignment = Alignment.CenterStart) {
                if (search.isEmpty()) Text("Search keys & values", fontSize = 15.sp, color = colors.muted)
                BasicTextField(
                    search, { search = it }, Modifier.fillMaxWidth(), singleLine = true,
                    textStyle = TextStyle(fontSize = 15.sp, color = colors.foreground), cursorBrush = SolidColor(colors.accent),
                )
            }
            if (q.isNotEmpty()) {
                Text(if (matches.isEmpty()) "No matches" else "${(current + 1).grouped()} of ${matches.size.grouped()}", fontSize = 13.sp, color = colors.muted)
                IconButton(onClick = { if (matches.isNotEmpty()) current = (current - 1 + matches.size) % matches.size }, enabled = matches.isNotEmpty()) {
                    Icon(Ico.ArrowUp, "Previous match", Modifier.size(18.dp), tint = colors.muted)
                }
                IconButton(onClick = { if (matches.isNotEmpty()) current = (current + 1) % matches.size }, enabled = matches.isNotEmpty()) {
                    Icon(Ico.ArrowDown, "Next match", Modifier.size(18.dp), tint = colors.muted)
                }
                IconButton(onClick = { search = ""; focus.clearFocus() }) { Icon(Ico.Close, "Clear search", Modifier.size(18.dp), tint = colors.muted) }
            }
        }
        val matchSet = remember(matches) { matches.toHashSet() }
        val currentId = matches.getOrNull(current)
        val gutter = (16 + 8.5 * rows.size.toString().length).dp
        LazyColumn(Modifier.fillMaxSize().horizontalScroll(across), state = list, contentPadding = PaddingValues(top = 4.dp, bottom = 24.dp)) {
            items(rows.size, key = { rows[it].id }) { n ->
                val r = rows[n]
                val bg = when (r.id) { currentId -> strong; in matchSet -> hit; else -> Color.Transparent }
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        "${n + 1}",
                        Modifier.zIndex(1f).graphicsLayer { translationX = across.value.toFloat() }.background(colors.panel).width(gutter).padding(end = 8.dp),
                        style = mono, color = colors.muted.copy(alpha = 0.55f), textAlign = TextAlign.End, softWrap = false,
                    )
                    Spacer(Modifier.width((r.depth * 18).dp))
                    // The fold arrow, for an object or array that opens or is folded.
                    Box(Modifier.size(22.dp), contentAlignment = Alignment.Center) {
                        if (r.kind == JsonRow.OPEN && r.id.isNotEmpty() || r.kind == JsonRow.FOLDED) {
                            Icon(
                                Ico.ArrowDown, if (r.kind == JsonRow.FOLDED) "Expand" else "Collapse",
                                Modifier.size(16.dp).clip(Pill).clickable { tree.toggle(r.id) }.rotate(if (r.kind == JsonRow.FOLDED) -90f else 0f),
                                tint = colors.muted,
                            )
                        }
                    }
                    Text(
                        buildAnnotatedString {
                            if (r.key != null) {
                                withStyle(SpanStyle(color = p.attr)) { append(JSONObject.quote(r.key)) }
                                append(": ")
                            }
                            when (r.kind) {
                                JsonRow.LEAF -> withStyle(SpanStyle(color = if (r.value is String) p.string else if (r.value is Number) p.number else p.keyword)) { append(leafText(r.value)) }
                                JsonRow.OPEN -> append(if (r.value is JSONArray) "[" else "{")
                                JsonRow.CLOSE -> append(if (r.value is JSONArray) "]" else "}")
                                else -> {
                                    append(if (r.value is JSONArray) "[" else "{")
                                    withStyle(SpanStyle(color = colors.muted, background = colors.field)) {
                                        val noun = if (r.value is JSONArray) (if (r.count == 1) "item" else "items") else (if (r.count == 1) "key" else "keys")
                                        append(" … ${r.count.grouped()} $noun ")
                                    }
                                    append(if (r.value is JSONArray) "]" else "}")
                                }
                            }
                            if (r.comma) append(",")
                        },
                        Modifier.clip(Squircle(4.dp)).background(bg).then(if (r.kind == JsonRow.FOLDED) Modifier.clickable { tree.toggle(r.id) } else Modifier)
                            .padding(end = 20.dp),
                        style = mono, color = colors.foreground, softWrap = false,
                    )
                }
            }
            item { Spacer(Modifier.navigationBarsPadding()) }
        }
    }
}
