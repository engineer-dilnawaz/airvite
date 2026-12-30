package io.github.engineerdilnawaz.landrop.ui

import android.content.Context
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Fill
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import org.json.JSONArray

/**
 * The laptop's emoji picker (emoji-picker-react, apps/web/app/emoji-panel.tsx), drawn natively: its data
 * (assets/emoji.json, written by apps/web/scripts/android-emoji.mts), its categories in its order, its search rule and
 * ranking, recents and a remembered skin tone. Glyphs are the phone's own; ones it can't draw are left out.
 */
object EmojiData {
    class E(val char: String, val names: List<String>, val p: Int, val tones: List<String>?) {
        fun withTone(tone: Int) = if (tone > 0 && tones != null) tones[tone - 1] else char
    }
    class Cat(val id: String, val label: String, val emojis: List<E>)

    // emoji-picker-react's category labels.
    private val labels = mapOf(
        "smileys_people" to "Smileys & People", "animals_nature" to "Animals & Nature", "food_drink" to "Food & Drink",
        "travel_places" to "Travel & Places", "activities" to "Activities", "objects" to "Objects", "symbols" to "Symbols", "flags" to "Flags",
    )
    private val lock = Mutex()
    @Volatile private var cats: List<Cat>? = null

    /** Read once, off the main thread, then kept. */
    suspend fun load(ctx: Context): List<Cat> = cats ?: lock.withLock {
        cats ?: withContext(Dispatchers.IO) {
            val paint = android.graphics.Paint()
            fun drawable(s: String) = androidx.core.graphics.PaintCompat.hasGlyph(paint, s)
            val root = JSONArray(ctx.assets.open("emoji.json").bufferedReader().use { it.readText() })
            (0 until root.length()).map { i ->
                val c = root.getJSONArray(i)
                val id = c.getString(0)
                val list = c.getJSONArray(1)
                val emojis = ArrayList<E>(list.length())
                for (j in 0 until list.length()) {
                    val r = list.getJSONArray(j)
                    val char = r.getString(0)
                    if (!drawable(char)) continue
                    val tones = if (r.length() > 3) r.getJSONArray(3).let { v -> (0 until v.length()).map { v.getString(it) } }.takeIf { it.all(::drawable) } else null
                    emojis += E(char, r.getString(1).split('|'), r.getInt(2), tones)
                }
                Cat(id, labels[id] ?: id, emojis)
            }
        }.also { cats = it }
    }

    private fun matching(all: List<E>, terms: List<String>) = all.filter { e -> terms.all { t -> e.names.any { it.contains(t) } } }
    private val separators = Regex("(.)[\\s_-]+")
    private fun squash(s: String) = separators.replace(s, "$1")
    private val wordy = Regex("^[+-]1$|[^\\s!-/:-@\\[-`{-~]{2}")
    private val boosts = mapOf("lol" to "😂", "smile" to "🙂", "love" to "❤️", "thumb" to "👍", "pray" to "🙏", "sad" to "😢", "hi" to "👋", "car" to "🚗")

    /**
     * emoji-picker-react 5.8's search: emoji whose names hold the whole query (case-insensitive substring); failing
     * that, every word of it; failing that, the query without colons/underscores, then a name equal to it once spaces,
     * "_" and "-" are taken out. Ranked as it ranks them. (Its last fallback, typo correction, isn't copied.)
     */
    fun search(all: List<E>, raw: String): List<E> {
        val q = raw.trim().lowercase()
        if (q.isEmpty()) return emptyList()
        var rankBy = q
        var found = matching(all, listOf(q)).ifEmpty { matching(all, q.split(Regex("\\s+"))) }
        if (found.isEmpty()) {
            val cleaned = q.replace(Regex("^:|:$"), "").replace('_', ' ').trim()
            if (cleaned.isNotEmpty() && wordy.containsMatchIn(cleaned)) {
                rankBy = cleaned
                found = matching(all, listOf(cleaned)).ifEmpty { squash(cleaned).let { s -> all.filter { e -> e.names.any { squash(it) == s } } } }
            }
        }
        return rank(found, rankBy)
    }

    private fun score(e: E, t: String): Long {
        val n = e.names.last()
        val padded = " $n "
        val terms = if (e.names.any { it.contains(t) }) listOf(t) else t.split(Regex("\\s+"))
        val o = terms.map { w ->
            listOf(n == w, padded.contains(" $w "), n.startsWith(w), padded.contains(" $w"), e.names.any { it.startsWith(w) }, n.contains(w), true).indexOf(true)
        }
        return 10_000L * (7L * o.max() * o.size + o.sum()) + (if (e.p < 0) 10_000 else e.p)
    }

    private fun rank(found: List<E>, t: String): List<E> {
        val a = found.map { score(it, t) to it }.sortedBy { it.first }.toMutableList()
        val boost = boosts[t]
        val n = if (boost == null) -1 else a.indexOfFirst { it.second.char == boost && t in it.second.names }
        if (n > 0) {
            val at = a.indexOfFirst { it.second.p != 0 && it.first > 10_000 }
            if (at in 0 until n) a.add(at, a.removeAt(n))
        }
        return a.map { it.second }
    }
}

private const val PREFS = "emoji_picker"
private const val RECENT_MAX = 32
// emoji-picker-react's skin tone swatches: neutral, then light to dark.
private val toneSwatches = listOf(0xFFFFD225, 0xFFFFDFBD, 0xFFE9C197, 0xFFC88E62, 0xFFA86637, 0xFF60463A).map { Color(it) }

/** One cell or header of the grid. */
private sealed interface Cell
private class Header(val cat: Int, val label: String) : Cell
private class Glyph(val e: EmojiData.E?, val text: String) : Cell

/**
 * The emoji picker, in the composer (in the keyboard's place) and in the reactions sheet. Given [onSearching], it's
 * told when its search field has the keyboard, and shows just the field and a row of results over the keyboard, as
 * in WhatsApp; without it, the whole picker stays.
 */
@Composable
fun EmojiPicker(modifier: Modifier = Modifier, onSearching: ((Boolean) -> Unit)? = null, onPick: (String) -> Unit) {
    val ctx = LocalContext.current
    val prefs = remember { ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE) }
    val cats by produceState<List<EmojiData.Cat>?>(null) { value = EmojiData.load(ctx.applicationContext) }
    var tone by remember { mutableIntStateOf(prefs.getInt("tone", 0)) }
    var toneOpen by remember { mutableStateOf(false) }
    var recents by remember { mutableStateOf(prefs.getString("recent", "")!!.split('\n').filter { it.isNotEmpty() }) }
    var query by remember { mutableStateOf("") }
    var searchFocused by remember { mutableStateOf(false) }
    val focus = LocalFocusManager.current
    val told by rememberUpdatedState(onSearching)
    val pick = { s: String ->
        recents = (listOf(s) + recents.filter { it != s }).take(RECENT_MAX)
        prefs.edit().putString("recent", recents.joinToString("\n")).apply()
        onPick(s)
    }
    BackHandler(searchFocused) { focus.clearFocus() }
    val all = remember(cats) { cats?.flatMap { it.emojis }.orEmpty() }
    val results by produceState(emptyList<EmojiData.E>(), all, query) { value = withContext(Dispatchers.Default) { EmojiData.search(all, query) } }
    val searching = query.isNotBlank()
    val compact = onSearching != null && searchFocused

    Column(modifier) {
        Row(Modifier.fillMaxWidth().padding(start = 12.dp, end = 12.dp, top = 10.dp, bottom = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            SearchField(
                query, { query = it }, "Search emoji",
                Modifier.weight(1f).onFocusChanged {
                    if (it.hasFocus != searchFocused) { searchFocused = it.hasFocus; told?.invoke(it.hasFocus) }
                },
                // On the composer's dark fill (colors.field) the field takes the panel's, as the picker's light fill does the reverse.
                fill = if (colors.dark) colors.panel else colors.field,
            )
            Spacer(Modifier.width(8.dp))
            // The skin tone: the chosen swatch; a tap lays out all six, a tap on one picks it.
            val shown = if (toneOpen) toneSwatches.indices.toList() else listOf(tone)
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                for (i in shown) Box(
                    Modifier.size(22.dp).clip(RoundedCornerShape(6.dp)).background(toneSwatches[i])
                        .clickable(onClickLabel = if (toneOpen) "Skin tone ${i + 1}" else "Skin tone") {
                            if (toneOpen) { tone = i; prefs.edit().putInt("tone", i).apply() }
                            toneOpen = !toneOpen
                        },
                )
            }
        }
        val c = cats ?: return@Column
        if (compact) {
            // Over the keyboard: one row of what's found.
            Box(Modifier.fillMaxWidth().height(52.dp), contentAlignment = Alignment.CenterStart) {
                if (searching && results.isEmpty()) Text("No results found", Modifier.padding(horizontal = 16.dp), color = colors.muted, fontSize = 15.sp)
                else LazyRow(Modifier.fillMaxSize(), contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 8.dp)) {
                    items(if (searching) results.map { it.withTone(tone) } else recents) { s -> GlyphCell(s) { pick(s) } }
                }
            }
            return@Column
        }
        FullPicker(c, recents, tone, if (searching) results else null, pick)
    }
}

@Composable
private fun GlyphCell(text: String, onClick: () -> Unit) {
    Box(Modifier.size(44.dp).clip(CircleShape).clickable(onClick = onClick).semantics { contentDescription = text }, contentAlignment = Alignment.Center) {
        Text(text, fontSize = 28.sp)
    }
}

@Composable
private fun FullPicker(cats: List<EmojiData.Cat>, recents: List<String>, tone: Int, results: List<EmojiData.E>?, pick: (String) -> Unit) {
    // Section 0 is Recently Used (shown when there are any), 1.. the categories.
    val cells = remember(cats, recents, tone, results) {
        buildList<Cell> {
            if (results != null) {
                add(Header(-1, "Search results"))
                results.forEach { add(Glyph(it, it.withTone(tone))) }
                return@buildList
            }
            if (recents.isNotEmpty()) { add(Header(0, "Recently Used")); recents.forEach { add(Glyph(null, it)) } }
            cats.forEachIndexed { i, cat -> add(Header(i + 1, cat.label)); cat.emojis.forEach { add(Glyph(it, it.withTone(tone))) } }
        }
    }
    val headerAt = remember(cells) { cells.withIndex().filter { it.value is Header }.associate { (it.value as Header).cat to it.index } }
    val grid = rememberLazyGridState()
    LaunchedEffect(results != null) { grid.scrollToItem(0) }
    val active by remember(cells) {
        derivedStateOf { headerAt.entries.lastOrNull { it.value <= grid.firstVisibleItemIndex }?.key ?: 0 }
    }
    val scope = rememberCoroutineScope()
    Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp), horizontalArrangement = Arrangement.SpaceBetween) {
        for (section in 0..cats.size) {
            val on = section == active && results == null
            val enabled = section in headerAt
            Box(
                Modifier.size(36.dp).clip(CircleShape).clickable(enabled = enabled, onClickLabel = if (section == 0) "Recently Used" else cats[section - 1].label) {
                    scope.launch { grid.scrollToItem(headerAt[section] ?: return@launch) }
                },
                contentAlignment = Alignment.Center,
            ) {
                CategoryIcon(if (section == 0) 8 else section - 1, if (on) colors.accent else colors.muted.copy(alpha = if (enabled) 1f else 0.4f), Modifier.size(22.dp))
            }
        }
    }
    if (results != null && results.isEmpty()) {
        Text("No results found", Modifier.fillMaxWidth().padding(24.dp), color = colors.muted, fontSize = 15.sp)
        return
    }
    LazyVerticalGrid(GridCells.Adaptive(44.dp), Modifier.fillMaxSize(), grid, contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 8.dp, vertical = 4.dp)) {
        items(cells.size, key = { i -> cells[i].let { if (it is Header) "h${it.cat}" else "e$i" } }, span = { i -> GridItemSpan(if (cells[i] is Header) maxLineSpan else 1) }) { i ->
            when (val cell = cells[i]) {
                is Header -> Text(cell.label, Modifier.padding(start = 6.dp, top = 10.dp, bottom = 4.dp), color = colors.muted, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                is Glyph -> GlyphCell(cell.text) { pick(cell.text) }
            }
        }
    }
}

/** emoji-picker-react's category icons (its 20×20 line drawings), by its index: 0 smileys … 7 flags, 8 recent. */
private sealed interface Mark
private class P(val d: String, val fill: Boolean = false, val stroke: Float = 1f, val round: Boolean = false) : Mark
private class Ring(val cx: Float, val cy: Float, val r: Float, val stroke: Float = 1f) : Mark
private class Dot(val cx: Float, val cy: Float, val rx: Float = .7f, val ry: Float = rx) : Mark

private val catMarks: List<List<Mark>> = listOf(
    listOf(Ring(12.8f, 8.33f, .77f, .85f), Ring(7.2f, 8.33f, .77f, .85f),
        P("M14.6,11.2c-.1-.1-.2-.2-.3-.2H5.7c-.1,0-.2,.1-.3,.2c-.1,.1-.1,.2,0,.4c.7,2,2.5,3.3,4.6,3.3s3.9-1.3,4.6-3.3C14.7,11.4,14.7,11.3,14.6,11.2zM10,14.1c-1.6,0-3-.9-3.7-2.2h7.3C13,13.2,11.6,14.1,10,14.1z", fill = true, stroke = .1f),
        Ring(10f, 10f, 6.6f, .9f)),
    listOf(P("M24.2,11V3.5c.1,.1,.8,.9,2.8,3.1c2.5-1.7,5.6-.7,6.9,0l2.4-3.1v7.1c0,1.2-.1,2.5-.9,3.4c-1,1.2-2.7,2.5-5.3,2.5c-2.9,0-4.5-1.5-5.3-2.9C24.2,12.9,24.2,11.9,24.2,11zM21.2,10l5.4,1.2M21.2,14.1l5.4-1.2M38.8,10l-5.4,1.2M38.8,14.1l-5.4-1.2M32.4,12.1l-.1,.2c-.4,1-1.8,1.1-2.3,.2", round = true),
        P("M29.5,12.4L29,11.7c-.2-.3,0-.6,.3-.6h1.4c.3,0,.5,.4,.3,.6l-.7,1l0,0c-.7,1.2-2.6,1.1-3.1-.3l-.1-.2c-.1-.2,0-.4,.2-.5s.4,0,.5,.2l.1,.2C28.3,12.7,29.1,12.9,29.5,12.4z", fill = true, stroke = 0f),
        Dot(27.6f, 9.7f), Dot(32.4f, 9.7f)),
    listOf(P("M48.1,3.5h3.7c2.5,0,4.5,2,4.5,4.5c0,.5-.4,.9-.9,.9H44.5c-.5,0-.9-.4-.9-.9C43.6,5.5,45.6,3.5,48.1,3.5zM43.5,8.7c-.2,.1-.5,1.2,0,1.5c1.4,.9,8.5,.8,11.3,.6c.8-.1,1.6-.4,1.7-1.2c0-.3-.1-.6-.6-.9M43.5,10.6L43.3,11c-.2,.5,.2,1,.7,.9c.3-.1,.5,.1,.7,.3l.1,.2c.3,.5,1,.6,1.5,.2l0,0c.3-.2,.7-.3,1-.2l.8,.3c.4,.1,.8,.1,1.2,0l.5-.2c.4-.2,.9-.2,1.3,0l.5,.2c.4,.2,.8,.1,1.2-.1l.2-.1c.3-.2,.8-.1,1.1,.1l.2,.2c.3,.3,.8,.2,1-.2l.1-.2c.1-.2,0-.3,.2-.4c.5,0,1.2-.3,1.1-.7l-.4-1.1M43.5,12.1c-.1,.2-.3,.8,0,1.1c.3,.4,3,1.1,6.4,1.1c2.2,0,4.6-.3,6-.6c.5-.1,.9-.4,.8-.9c0-.2-.2-.5-.4-.7M43.5,13.3c0,.5,.6,2.4,1.3,2.6c1.8,.8,5.7,.7,8.1,.5c1.3-.1,2.5-.7,3.2-1.8c.3-.5,.5-1,.5-1.4", round = true),
        Dot(51.6f, 6.5f, .3f, .4f), Dot(53f, 4.9f, .3f, .4f), Dot(53f, 7.2f, .3f, .4f), Dot(54.3f, 6.5f, .3f, .4f), Dot(50.9f, 4.9f, .3f, .4f)),
    listOf(P("M64.1,13.4l2.3,0c.2,0,.4,.2,.4,.4v2.1c0,.2-.2,.4-.4,.4h-2.3c-.2,0-.4-.2-.4-.4v-2.1C63.7,13.6,63.8,13.4,64.1,13.4zM73.5,13.4h2.4c.2,0,.4,.2,.4,.4v2.1c0,.2-.2,.4-.4,.4h-2.4c-.2,0-.4-.2-.4-.4l0-2.1C73.1,13.6,73.3,13.4,73.5,13.4zM63.7,8.4h12.6v5H63.7V8.4zM65.5,3.6h8.9c1,0,1.9,.8,1.9,1.9v3.1H63.7V5.5C63.7,4.4,64.5,3.6,65.5,3.6z"),
        Dot(66.2f, 10.9f, .9f), Dot(73.8f, 10.9f, .9f)),
    listOf(Ring(90f, 10f, 6.45f),
        P("M96.3,8.6c0,0,0,.1,0,.1c-.9,.1-2.9,.1-4.6-1.2c-1.1-.8-2-1.7-2.6-2.5c-.3-.4-.6-.8-.7-1.1c-.1-.1-.1-.2-.1-.2c.5-.1,1.2-.2,2-.2c1.2,0,2.5,.3,3.5,1.1c1,.8,1.7,1.8,2.1,2.8C96.1,7.9,96.2,8.3,96.3,8.6zM84,12.1c0,0,0-.1,0-.1c.9-.2,2.9-.4,4.7,.6c1.1,.6,1.9,1.5,2.4,2.3c.4,.5,.6,1,.7,1.3c-.4,.1-1,.2-1.7,.3c-1,0-2.1-.1-3.2-.8c-1.1-.6-1.9-1.6-2.4-2.5C84.2,12.8,84.1,12.4,84,12.1z")),
    listOf(P("M116.3,6.8l-1.4,2L114.1,8l-.6-.7l0,.9l-.1,8.2h-6.8l-.1-8.2l0-.9L105.9,8l-.8,.8l-1.4-2l2.6-2.9c.1-.1,.2-.1,.3-.1h1.3l.4,.7c.7,1.3,2.6,1.3,3.3-.1l.3-.6h1.2c.1,0,.2,0,.3,.1l.3-.3l-.3,.3L116.3,6.8zM110.1,7.7h2v.9c0,.4-.4,.7-1,.7c-.6,0-1-.3-1-.7L110.1,7.7L110.1,7.7z", round = true)),
    listOf(Ring(124.6f, 14.3f, 2.2f), Ring(135.4f, 14.3f, 2.2f), P("M126.8,4.4v9.9M137.7,4.4v9.9M126.8,3.5h10.8v2.7h-10.8z")),
    listOf(P("M156,4.3c-.2-.1-.4-.1-.5,0c0,0-.2,.1-.9,.1c-.7,0-2.4-.1-3.8-.6c-.8-.3-1.7-.5-2.5-.5c-.2,0-.4,0-.5,0c-1.3,0-2.5,.3-3.6,1c-.2,.1-.2,.2-.2,.4v11.6c0,.3,.1,.5,.3,.5c.6,0,.5-.4,.5-.6v-5.7c.7-.3,3.2-1.1,5.8-.1c1.6,.6,3.5,.7,4.3,.7c.8,0,1.3-.3,1.3-.3c.2-.1,.3-.2,.3-.4V4.7C156.2,4.5,156.1,4.4,156,4.3zM155.6,10.2c-.1,0-.7,.1-1,.1c-.7,0-2.4-.1-3.8-.6c-2.5-1-5-.5-6.2-.1V4.7c.9-.5,2.2-.7,3.2-.7c.1,0,.3,0,.4,0c.7,0,1.5,.2,2.2,.4c1.6,.6,3.5,.7,4.3,.7c.2,0,.8,0,1-.1V10.2z", fill = true, stroke = .25f)),
    listOf(P("M170.8,3.1L170.8,3.1c-.3,0-.5,0-.8,0c-2.1,0-4,1-5.3,2.5l-.1,0l-.1-.1l-1-1.2l-.3,3.4l3.4,.3l-1.1-1.3l-.1-.1l.1-.1c1.1-1.4,3-2.3,5-2.1l0,0c3.2,.3,5.5,3.1,5.2,6.3c-.3,3-3.1,5.3-6.1,5.1c-3.1-.2-5.4-2.9-5.3-6L163,9.5c-.2,3.8,2.6,7.1,6.3,7.4c3.9,.4,7.3-2.6,7.6-6.5C177.2,6.8,174.4,3.5,170.8,3.1zM170.3,7.4c0-.3-.3-.6-.6-.6S169,7.1,169,7.4v3.2c0,.2,.1,.3,.2,.4c.1,.1,.3,.2,.4,.2h2.4c.4,0,.6-.3,.6-.6s-.3-.6-.6-.6h-1.6h-.2V9.8L170.3,7.4L170.3,7.4z", fill = true, stroke = 0f)),
)

@Composable
private fun CategoryIcon(index: Int, tint: Color, modifier: Modifier) {
    val marks = catMarks[index]
    val paths = remember(index) { marks.map { if (it is P) PathParser().parsePathString(it.d).toPath() else null } }
    Canvas(modifier) {
        val k = size.minDimension / 20f
        scale(k, k, Offset.Zero) {
            translate(left = -20f * index) {
                marks.forEachIndexed { i, m ->
                    when (m) {
                        is P -> {
                            val path = paths[i]!!
                            if (m.fill) drawPath(path, tint, style = Fill)
                            if (m.stroke > 0f) drawPath(path, tint, style = Stroke(m.stroke, cap = if (m.round) StrokeCap.Round else StrokeCap.Butt))
                        }
                        is Ring -> drawCircle(tint, m.r, Offset(m.cx, m.cy), style = Stroke(m.stroke))
                        is Dot -> drawOval(tint, Offset(m.cx - m.rx, m.cy - m.ry), Size(m.rx * 2, m.ry * 2))
                    }
                }
            }
        }
    }
}
