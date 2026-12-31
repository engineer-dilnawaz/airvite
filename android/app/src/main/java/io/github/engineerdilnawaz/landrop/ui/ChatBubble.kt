package io.github.engineerdilnawaz.landrop.ui

import io.github.engineerdilnawaz.landrop.core.copyText
import androidx.compose.ui.unit.Dp
import kotlinx.coroutines.delay
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.animation.Crossfade
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.MutableTransitionState
import androidx.compose.animation.core.tween
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.slideInVertically
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.foundation.text.InlineTextContent
import androidx.compose.foundation.text.appendInlineContent
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.Placeholder
import androidx.compose.ui.text.PlaceholderVerticalAlign
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withLink
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.github.engineerdilnawaz.landrop.core.Message
import io.github.engineerdilnawaz.landrop.core.CallOutcome
import io.github.engineerdilnawaz.landrop.core.callLength
import io.github.engineerdilnawaz.landrop.core.stuckWaiting
import java.text.BreakIterator
import java.text.DateFormat
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlin.math.abs
import kotlin.math.roundToInt
import kotlinx.coroutines.launch

/**
 * Name colours, as the laptop's colourFor (ui.tsx): a signed 31-hash of the id picks one of twelve, each in the shade
 * that reads at 4.5:1 or more on its bubble: a little darker on a light one, a little lighter on a dark one.
 */
private val nameColoursLight = listOf(
    0xFFD04246, 0xFFC15310, 0xFFC73C94, 0xFF8E4EC6, 0xFF6E56CF, 0xFF3E63DD,
    0xFF0076D1, 0xFF007E9B, 0xFF0E8275, 0xFF218269, 0xFF378446, 0xFF8A6E62,
).map(::Color)
private val nameColoursDark = listOf(
    0xFFEA696D, 0xFFF76B15, 0xFFDF68B3, 0xFFAD7ED5, 0xFF9785DC, 0xFF728DE6,
    0xFF0A94FF, 0xFF00A2C7, 0xFF12A594, 0xFF2BA484, 0xFF46A758, 0xFFA98B7F,
).map(::Color)

@Composable
fun nameColour(id: String): Color {
    var hash = 0
    for (c in id) hash = hash * 31 + c.code
    val shades = if (colors.dark) nameColoursDark else nameColoursLight
    return shades[abs(hash % shades.size)]
}

/** "You" for this phone's own, else the sender's name. */
fun whoSent(senderId: String?, name: String) = if (senderId == "self") "You" else name

/** Whether two times fall on the same day here. By day number, not two Calendars: it's asked for every row drawn. */
fun chatSameDay(a: Long, b: Long): Boolean {
    val zone = java.util.TimeZone.getDefault()
    return Math.floorDiv(a + zone.getOffset(a), 86_400_000L) == Math.floorDiv(b + zone.getOffset(b), 86_400_000L)
}

/** Today, Yesterday, a weekday within the week, else "5 Dec 2026". */
fun chatDay(at: Long): String {
    val now = System.currentTimeMillis()
    return when {
        chatSameDay(at, now) -> "Today"
        chatSameDay(at, now - 86_400_000L) -> "Yesterday"
        now - at < 6 * 86_400_000L -> SimpleDateFormat("EEEE", Locale.getDefault()).format(Date(at))
        // This year needs no year.
        SimpleDateFormat("yyyy", Locale.getDefault()).let { it.format(Date(at)) == it.format(Date(now)) } ->
            SimpleDateFormat("d MMM", Locale.getDefault()).format(Date(at))
        else -> SimpleDateFormat("d MMM yyyy", Locale.getDefault()).format(Date(at))
    }
}

/** "5:20 PM", always on a 12-hour clock like the laptop. */
fun chatTime(at: Long): String = SimpleDateFormat("h:mm a", Locale.getDefault()).format(Date(at))

/** A bubble's time, with "Edited" before it once its sender changed what it says, as on WhatsApp. */
fun bubbleTime(m: Message): String = if (m.editedAt != null) "Edited ${chatTime(m.createdAt)}" else chatTime(m.createdAt)

fun chatInfoTime(at: Long): String = "${chatDay(at)}, ${DateFormat.getTimeInstance(DateFormat.SHORT).format(Date(at))}"

private fun isEmoji(cp: Int) = Character.getType(cp) == Character.OTHER_SYMBOL.toInt() || cp in 0x1F000..0x1FAFF || cp in 0x2600..0x27BF

/** 1 when a message is a single emoji and nothing else (shown big, with no bubble); 0 otherwise: two or more sit in a bubble as text. Text that doesn't start with one
 * is told at once, without splitting it into characters. */
private fun emojiOnly(text: String): Int {
    val t = text.trim()
    if (t.isEmpty() || t.length > 40 || !isEmoji(t.codePointAt(0))) return 0
    val it = BreakIterator.getCharacterInstance().apply { setText(t) }
    var count = 0
    var start = it.first()
    var end = it.next()
    while (end != BreakIterator.DONE) {
        val g = t.substring(start, end)
        if (g.isNotBlank()) {
            if (!isEmoji(g.codePointAt(0))) return 0
            count++
        }
        start = end
        end = it.next()
    }
    return if (count == 1) 1 else 0
}

internal val urlPattern = Regex("""(https?://|www\.)[^\s<>"]+[^\s<>".,;:!?)\]]""")

/** The message text with links and @mentions, and any search matches marked. */
@Composable
private fun richText(text: String, query: String, own: Boolean): AnnotatedString {
    // As the laptop's: underlined always; blue in theirs, your own bubble's ink in yours.
    val link = if (own) Color.Unspecified else colors.link
    val mark = if (own) Color.White.copy(alpha = 0.35f) else colors.accent.copy(alpha = 0.3f)
    val mentions = LocalMentions.current
    // A mention of you stands out on a soft wash; anyone else's is a bold name in the mention colour, to tap.
    val you = if (own) Color.White.copy(alpha = 0.25f) else colors.chipOn
    val youInk = if (own) Color.Unspecified else colors.chipOnInk
    val named = if (own) colors.mentionOnBubble else colors.mention
    return remember(text, query, link, named, mentions) {
        buildAnnotatedString {
            var at = 0
            fun words(until: Int) {
                val part = text.substring(at, until)
                val found = mentions?.let { findMentions(part, it.people, it.selfName) }.orEmpty()
                var from = 0
                for (f in found) {
                    plain(part.substring(from, f.range.first), query, mark)
                    val said = part.substring(f.range.first, f.range.last + 1)
                    when {
                        f.self -> withStyle(SpanStyle(fontWeight = FontWeight.SemiBold, background = you, color = youInk)) { append(said) }
                        f.who != null -> withLink(LinkAnnotation.Clickable("mention:${f.who.id}", TextLinkStyles(SpanStyle(color = named, fontWeight = FontWeight.SemiBold))) { mentions?.onTap?.invoke(f.who) }) { append(said) }
                        else -> append(said)
                    }
                    from = f.range.last + 1
                }
                plain(part.substring(from), query, mark)
                at = until
            }
            for (m in urlPattern.findAll(text)) {
                words(m.range.first)
                val url = m.value.let { if (it.startsWith("www.")) "https://$it" else it }
                withLink(LinkAnnotation.Url(url, TextLinkStyles(SpanStyle(color = link, textDecoration = androidx.compose.ui.text.style.TextDecoration.Underline)))) { append(m.value) }
                at = m.range.last + 1
            }
            words(text.length)
        }
    }
}

private fun AnnotatedString.Builder.plain(text: String, query: String, mark: Color) {
    if (query.isBlank()) { append(text); return }
    var at = 0
    while (true) {
        val i = text.indexOf(query, at, ignoreCase = true)
        if (i < 0) break
        append(text.substring(at, i))
        withStyle(SpanStyle(background = mark)) { append(text.substring(i, i + query.length)) }
        at = i + query.length
    }
    append(text.substring(at))
}

/** "LANDrop message 2026-12-17 21.05.txt": a long message saved as a file. */
fun textFileName(at: Long): String =
    "AirVite message ${java.text.SimpleDateFormat("yyyy-MM-dd HH.mm", java.util.Locale.US).format(java.util.Date(at))}.txt"

/** Where a long message is cut before "Read more": 600 characters or 12 lines, at a word. */
private fun cutPoint(text: String): Int? {
    var lines = 0
    var lineCut = -1
    for ((i, c) in text.withIndex()) if (c == '\n' && ++lines == 12) { lineCut = i; break }
    if (text.length <= 600 && lineCut < 0) return null
    val limit = if (lineCut in 0 until 600) lineCut else 600
    val space = text.lastIndexOf(' ', limit)
    return if (space > limit / 2) space else limit
}

/**
 * The mark on this phone's own messages: a clock while it waits in the outbox, two grey ticks once the other device
 * has it, two blue ticks once it's read there. (A paired message is only "sent" once it's delivered.)
 */
@Composable
fun MessageTicks(m: Message, theyRead: Long, tint: Color, size: Int = 15, readTint: Color = colors.tick) {
    val read = theyRead >= m.createdAt
    if (!read && !m.delivered) return SendingClock(m.id, tint, size)
    Icon(Ico.Ticks, if (read) "Read" else "Delivered", Modifier.size(size.dp), tint = if (read) readTint else tint)
}

/** The time now, moved on every few seconds by the chat (one clock for every bubble): when waiting turns stuck. */
val LocalMinuteNow = androidx.compose.runtime.staticCompositionLocalOf<androidx.compose.runtime.State<Long>> { mutableStateOf(0L) }

/** Own messages a send is under way for right now (Paired.sendingNow), read only by the clocks of those waiting. */
val LocalSendingNow = androidx.compose.runtime.staticCompositionLocalOf<androidx.compose.runtime.State<Set<String>>> { mutableStateOf(emptySet()) }

/**
 * Waiting to send: a still clock, whose hand turns round (once in 1.2 s) while a send is actually under way for it.
 * Only this icon redraws as it turns; with animations off in the system's settings it stays still.
 */
@Composable
private fun SendingClock(id: String, tint: Color, size: Int) {
    val sendingNow = LocalSendingNow.current
    val now by remember(id, sendingNow) { androidx.compose.runtime.derivedStateOf { id in sendingNow.value } }
    if (!now || rememberReduceMotion()) return Icon(Ico.Clock, if (now) "Sending" else "Waiting to send", Modifier.size(size.dp), tint = tint)
    val turn = androidx.compose.animation.core.rememberInfiniteTransition(label = "clock").animateFloat(
        0f, 360f, androidx.compose.animation.core.infiniteRepeatable(tween(1200, easing = androidx.compose.animation.core.LinearEasing)), label = "hand",
    )
    androidx.compose.foundation.Canvas(Modifier.size(size.dp).semantics { contentDescription = "Sending" }) {
        // The clock icon's own lines (24 grid, 1.5 stroke): its circle, and one hand from the middle, turned as it draws.
        val u = this.size.minDimension / 24f
        drawCircle(tint, radius = 10f * u, style = androidx.compose.ui.graphics.drawscope.Stroke(1.5f * u))
        rotate(turn.value) {
            drawLine(tint, center, center.copy(y = center.y - 5.5f * u), 1.5f * u, androidx.compose.ui.graphics.StrokeCap.Round)
        }
    }
}

/**
 * A message: its bubble with an optional reply quote, text with links, and time with ticks. Swipe right to reply,
 * left for its actions; hold to pick. `first`/`last` say where it sits in its run, which decides the tail corner and the gap above it.
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun ChatBubble(
    m: Message,
    theyRead: Long,
    first: Boolean,
    last: Boolean,
    pinned: Boolean,
    picked: Boolean,
    picking: Boolean,
    highlighted: Boolean,
    query: String,
    animate: Boolean,
    onReply: () -> Unit,
    onPick: () -> Unit,
    onQuote: (String) -> Unit,
    onActions: () -> Unit = {},
    /** Your own streamed file: whether you've stopped sharing it (null for anything else), and to stop or share again. */
    streamStopped: Boolean? = null,
    onStreamSharing: (stop: Boolean) -> Unit = {},
    failed: Boolean = false,
    /** A paired chat's: once one of your own has waited over a minute, Send again shows beside it (stuckWaiting). */
    stuckable: Boolean = false,
    retrying: Boolean = false,
    onRetry: () -> Unit = {},
    copyable: Boolean = true,
    onSave: () -> Unit = {},
    /** Given for a picture that's here: puts it on the clipboard. */
    onCopyPicture: (() -> Unit)? = null,
    /** Its words were copied here: its sender may hear so. */
    onCopied: () -> Unit = {},
    /** The copy beside words: the same Copy text or Save as .txt choice the header's Copy gives. */
    onCopyChoice: (() -> Unit)? = null,
    attach: Attach? = null,
    onSoon: (String) -> Unit = {},
    onOpen: () -> Unit = {},
    /** What it replies to, when that's here: how it reads and what it carries, rather than what came with the reply. */
    quote: Pair<String, Attach?>? = null,
    /** An album's photo or video tapped (its place among them): opened on its own, full screen. */
    onOpenItem: ((Int) -> Unit)? = null,
    /** A file that stays on its sender's device: its save button keeps a copy here. */
    onKeep: () -> Unit = {},
    onSnippet: (Snippet) -> Unit = {},
    avatar: (@Composable () -> Unit)? = null,
    /** Shown above the first bubble of a run that isn't this phone's own, where several people write (the Lounge). */
    sender: String? = null,
    /** Whether this phone's own carry ticks: in the Lounge, where nobody answers for the others, they don't. */
    ticks: Boolean = true,
    /** Only to look at (Deleted for me): no swipe to reply or for its actions, and a photo or video shown whole. */
    browse: Boolean = false,
    /** Said before its time, inside the bubble: how long Deleted for me keeps it ("21 days left"). */
    left: String? = null,
    /** Held: where its bubble is on screen, for the reaction bar (null when it can't be told); before onPick. */
    onHold: ((androidx.compose.ui.geometry.Rect?) -> Unit)? = null,
    /** Its reactions' chips tapped: who reacted with what. */
    onReactions: () -> Unit = {},
) {
    val mine = m.senderId == "self"
    var choose by remember { mutableStateOf(false) }
    val context = androidx.compose.ui.platform.LocalContext.current
    val toaster = LocalToaster.current
    val haptics = LocalHapticFeedback.current
    val scope = rememberCoroutineScope()
    val swipe = remember { Animatable(0f) }
    val trigger = with(LocalDensity.current) { 56.dp.toPx() }
    val max = with(LocalDensity.current) { 72.dp.toPx() }
    val tail = 6.dp
    val round = 20.dp
    val shape = if (mine) Squircle(round, if (first) tail else round, round, round) else Squircle(if (first) tail else round, round, round, round)
    val ink = if (mine) colors.bubbleOutInk else colors.foreground
    val text = m.text.orEmpty()
    val media = attach?.media == true
    // Didn't go: a text that couldn't be sent, or a file that stopped part way.
    // Or one the device it went to refused.
    val failed = mine && (failed || m.refused || (attach as? Attach.File)?.state == FileState.Failed)
    // Still waiting after a minute: retries go on, but Send again is offered too. One shared clock (LocalMinuteNow), no timer here.
    val stuck = if (mine && stuckable && !m.delivered && !m.refused) {
        val now = LocalMinuteNow.current
        val sendingNow = LocalSendingNow.current
        val s by remember(m.id) { androidx.compose.runtime.derivedStateOf { stuckWaiting(m.createdAt, now.value, false, false, m.id in sendingNow.value) } }
        s
    } else false
    val snippet = remember(text, attach) { if (attach == null) snippetOf(text) else null }
    val emoji = remember(text, attach, snippet) { if (attach != null || snippet != null) 0 else emojiOnly(text) }
    // Your own solid bubble keeps its time full white: anything fainter drops under 4.5:1. Emoji alone sit on the wall, bubble-less.
    val metaInk = when { emoji > 0 -> colors.foreground.copy(alpha = 0.6f); mine -> ink; else -> ink.copy(alpha = 0.6f) }
    var expanded by rememberSaveable(m.id) { mutableStateOf(false) }
    val flash = remember { Animatable(0f) }
    LaunchedEffect(highlighted) {
        if (highlighted) { flash.snapTo(1f); flash.animateTo(0f, tween(1400)) }
    }

    // Where its bubble was last placed, read only when it's held: the reaction bar opens over it.
    val placed = remember { arrayOfNulls<androidx.compose.ui.layout.LayoutCoordinates>(1) }
    val held = {
        haptics.performHapticFeedback(HapticFeedbackType.LongPress)
        onHold?.invoke(placed[0]?.takeIf { it.isAttached }?.boundsInRoot())
        onPick()
    }
    // Taps inside it (a photo, a file, play) still let a hold pick the message, and a tap pick it while picking.
    val hold = BubbleHold(picking, onPick, held)
    androidx.compose.runtime.CompositionLocalProvider(LocalBubbleHold provides hold) {
    // Ones already there when the chat opened skip the animation's machinery: about a third of what a row cost to compose.
    val body = @Composable {
        Row(
            Modifier.fillMaxWidth()
                // The gap before a new run stays outside the highlight, so a picked row is lit evenly above and below.
                .padding(top = if (first) 8.dp else 0.dp)
                .background(if (picked) colors.accent.copy(alpha = 0.15f) else colors.accent.copy(alpha = 0.18f * flash.value))
                // Anywhere on its row: hold to pick it, and while picking, a tap picks or drops it.
                .combinedClickable(
                    interactionSource = null, indication = null,
                    onClick = { if (picking) onPick() },
                    onLongClick = held,
                )
                .padding(vertical = 2.dp)
                .pointerInput(picking, browse) {
                    if (picking || browse) return@pointerInput
                    detectHorizontalDragGestures(
                        onDragEnd = {
                            if (swipe.value >= trigger) onReply() else if (swipe.value <= -trigger) onActions()
                            scope.launch { swipe.animateTo(0f) }
                        },
                        onDragCancel = { scope.launch { swipe.animateTo(0f) } },
                    ) { change, delta ->
                        val before = swipe.value
                        val next = (before + delta).coerceIn(-max, max)
                        if (abs(before) < trigger && abs(next) >= trigger) haptics.performHapticFeedback(HapticFeedbackType.GestureThresholdActivate)
                        scope.launch { swipe.snapTo(next) }
                        change.consume()
                    }
                }
                .padding(horizontal = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            BoxWithConstraints(Modifier.weight(1f)) {
                // Room beside the bubble for its copy button, and for their picture's column (32 + 8) when it has one.
                val beside = if (!mine && avatar != null) 40.dp else 0.dp
                val widest = minOf(maxWidth * 0.85f, maxWidth - 44.dp) - beside
                // Pulled right, the reply arrow fades in behind it; pulled left, the actions mark does.
                Icon(
                    Ico.Reply, null,
                    Modifier.align(Alignment.CenterStart).padding(start = 8.dp).size(22.dp).alpha((swipe.value / trigger).coerceIn(0f, 1f)),
                    tint = colors.muted,
                )
                Icon(
                    Ico.More, null,
                    Modifier.align(Alignment.CenterEnd).padding(end = 8.dp).size(22.dp).alpha((-swipe.value / trigger).coerceIn(0f, 1f)),
                    tint = colors.muted,
                )
                // Picking: the mark sits in the empty space beside the bubble, so nothing moves.
                if (picking) PickMark(picked, Modifier.align(if (mine) Alignment.CenterStart else Alignment.CenterEnd).padding(horizontal = 6.dp))
                Row(
                    Modifier.fillMaxWidth().offset { IntOffset(swipe.value.roundToInt(), 0) },
                    horizontalArrangement = if (mine) Arrangement.End else Arrangement.Start,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    // Copy always sits beside the bubble, on the outer side, like the laptop's.
                    // A message that didn't go has WhatsApp's red "!" there instead; tapping it tries again.
                    val copy = @Composable {
                        if ((failed || stuck || retrying) && !picking) Box(
                            Modifier.size(36.dp).clip(CircleShape)
                                .clickable(enabled = !retrying, interactionSource = null, indication = null, role = androidx.compose.ui.semantics.Role.Button, onClick = onRetry)
                                .semantics { contentDescription = if (retrying) "Sending again" else "Send again" },
                            contentAlignment = Alignment.Center,
                        ) {
                            if (retrying) androidx.compose.material3.CircularProgressIndicator(Modifier.size(20.dp), color = colors.muted, strokeWidth = 2.dp, trackColor = Color.Transparent)
                            else AlertDot(22.dp)
                        }
                        else if (!picking && copyable) {
                            // Beside the bubble: copy for words, save for what came with it, and a quick choice when it has both.
                            val saves = attach?.let { saveLabel(it, mine) }
                            // A picture can be copied as well as saved, so it gets the same choice words do.
                            val copiesPicture = onCopyPicture != null && attach is Attach.Photo
                            when {
                                saves != null && (text.isNotEmpty() || copiesPicture) -> SideButton(Ico.Save, "Save or copy") { choose = true }
                                saves != null -> SideButton(Ico.Save, saves, onSave)
                                text.isNotEmpty() && onCopyChoice != null -> SideButton(Ico.Copy, "Copy or save", onCopyChoice)
                                text.isNotEmpty() -> CopyButton(text, onCopied)
                            }
                            if (choose && saves != null) Sheet({ choose = false }) {
                                SheetItem(saves, Ico.Save) { choose = false; onSave() }
                                if (copiesPicture) SheetItem("Copy picture", Ico.Copy) { choose = false; onCopyPicture?.invoke() }
                                if (text.isNotEmpty()) SheetItem("Copy text", Ico.Copy) { choose = false; copyText(context, text); onCopied(); toaster.show("Copied") }
                            }
                        }
                    }
                    if (mine) copy()
                    // Like the laptop: their picture beside the first message of their run, the rest lined up under it.
                    if (!mine && avatar != null) {
                        Box(Modifier.size(32.dp).align(Alignment.Top)) { if (first) avatar() }
                        Spacer(Modifier.width(8.dp))
                    }
                    // Words alone (a name or a quote over them maybe): as wide as its widest line, so its time can sit at
                    // the bubble's right edge, not just after the words.
                    val words = attach == null && snippet == null
                    // The bubble, and under it its reactions.
                    Column(horizontalAlignment = if (mine) Alignment.End else Alignment.Start) {
                    Column(
                        Modifier.reactLift(m.id).onPlaced { placed[0] = it }
                            .widthIn(min = 76.dp, max = widest)
                            .then(if (words) Modifier.width(IntrinsicSize.Max) else Modifier)
                            .clip(shape)
                            .background(if (emoji > 0) Color.Transparent else if (mine) colors.bubbleOut else colors.bubbleIn)
                            .padding(if (media) PaddingValues(4.dp) else PaddingValues(start = 12.dp, end = 12.dp, top = 8.dp, bottom = 6.dp)),
                    ) {
                        val stamp = left?.let { "$it · ${bubbleTime(m)}" } ?: bubbleTime(m)
                        val meta = @Composable { tint: Color -> BubbleMeta(m, stamp, theyRead, pinned, mine && ticks, failed, tint) }
                        // Who wrote, over their first bubble, in the colour their name keeps everywhere.
                        if (sender != null && !mine && first) {
                            Text(sender, color = nameColour(m.senderId), fontSize = 13.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                        m.replyTo?.let { r ->
                            Box(if (media) Modifier.padding(start = 6.dp, end = 6.dp, top = 4.dp) else Modifier) {
                                ChatQuote(r.senderId, r.senderName, quote?.first ?: r.preview, mine, quoted = quote?.second) { onQuote(r.id) }
                            }
                        }
                        if (attach != null) {
                            // Streamed: said in a strip of its own over the picture, never on it.
                            // Your own: Stop sharing, or Share again, at its end, where it's one tap away.
                            (attach.streamLabel(mine) ?: streamStopped?.let { if (it) StreamLabel("Stream · stopped", StreamState.Stopped) else StreamLabel("Stream") })?.let { label ->
                                StreamStrip(
                                    label, ink, mine, if (media) Modifier.padding(start = 8.dp, end = 8.dp, top = 4.dp, bottom = 6.dp) else Modifier.padding(bottom = 8.dp),
                                    action = streamStopped?.let { stopped -> (if (stopped) "Share again" else "Stop sharing") to { onStreamSharing(!stopped) } },
                                )
                            }
                            // Stopped: greyed out, so it's plain at a glance it no longer plays for anyone. An album's tiles
                            // are, each, under its "+N", which stays sharp, as on the laptops.
                            Box(Modifier.stoppedBlur(streamStopped == true && attach !is Attach.Album)) {
                                AttachView(m.id, attach, mine, ink, m.senderName, onOpen, onSoon, whole = browse, onItem = onOpenItem, onKeep = onKeep)
                                // A voice message's time shares the row with its length.
                                if (attach is Attach.Voice && text.isEmpty()) Box(Modifier.align(Alignment.BottomEnd).padding(bottom = 2.dp)) { meta(metaInk) }
                            }
                            // A picture with no words: its time and ticks under it, in the bubble, as under words; never over it.
                            if (media && text.isEmpty()) Box(Modifier.align(Alignment.End).padding(start = 8.dp, end = 8.dp, top = 4.dp, bottom = 2.dp)) { meta(metaInk) }
                        }
                        if (snippet != null) {
                            SnippetView(snippet, ink) { onSnippet(snippet) }
                            Box(Modifier.align(Alignment.End)) { meta(metaInk) }
                        } else if (text.isNotEmpty()) // Under a picture or a file card the caption spans the bubble, so the time sits in its corner, not against the words.
                            Box(
                                when { media -> Modifier.fillMaxWidth().padding(start = 8.dp, end = 8.dp, top = 6.dp, bottom = 4.dp); attach != null -> Modifier.fillMaxWidth().padding(start = 2.dp, top = 8.dp); else -> Modifier.fillMaxWidth() },
                            ) {
                            if (emoji > 0) {
                                Text(text, fontSize = 48.sp, lineHeight = 56.sp, modifier = Modifier.padding(bottom = 20.dp))
                            } else {
                                val cut = if (expanded) null else cutPoint(text)
                                // The app's own label, not part of the message: blue in theirs, the read ticks' pale sky in yours.
                                val moreStyle = SpanStyle(color = if (mine) colors.tickOnBubble else colors.readMore, fontWeight = FontWeight.SemiBold)
                                val body = richText(if (cut != null) text.substring(0, cut) else text, query, mine)
                                val shownText = buildAnnotatedString {
                                    append(body)
                                    if (cut != null) {
                                        append("… ")
                                        withLink(LinkAnnotation.Clickable("more", TextLinkStyles(moreStyle)) { expanded = true }) { append("Read more") }
                                    } else if (expanded) {
                                        append("  ")
                                        withLink(LinkAnnotation.Clickable("less", TextLinkStyles(moreStyle)) { expanded = false }) { append("Read less") }
                                    }
                                    // Exactly the time's room at the end, so it sits on the last line when that has space
                                    // and wraps below it when it doesn't, never over the words.
                                    appendInlineContent("time", " ")
                                }
                                val measurer = rememberTextMeasurer()
                                val room = with(LocalDensity.current) {
                                    // Measured as the time is drawn (the theme's letter spacing too), or long ones crowd the words.
                                    val time = measurer.measure(stamp, androidx.compose.material3.LocalTextStyle.current.merge(fontSize = 11.sp)).size.width.toDp()
                                    (time + 12.dp + (if (mine) 18.dp else 0.dp) + (if (pinned) 15.dp else 0.dp)).toSp()
                                }
                                Text(
                                    shownText, style = chatText, color = ink,
                                    inlineContent = mapOf("time" to InlineTextContent(Placeholder(room, 1.sp, PlaceholderVerticalAlign.TextBottom)) {}),
                                )
                            }
                            Box(Modifier.align(Alignment.BottomEnd).offset(y = 2.dp)) { meta(metaInk) }
                        } else if (attach != null && !media && attach !is Attach.Voice) {
                            Box(Modifier.align(Alignment.End).padding(top = 4.dp)) { meta(metaInk) }
                        }
                    }
                    // Refused: said on the wall under it, in red on the panel's colour (red on your own bubble is unreadable).
                    if (mine && m.refused) Text(
                        "Couldn't be delivered", color = colors.danger, fontSize = 11.sp,
                        modifier = Modifier.padding(top = 2.dp).clip(Pill).background(colors.panel).padding(horizontal = 8.dp, vertical = 2.dp),
                    )
                    if (m.reactions.isNotEmpty()) ReactionChips(m.reactions, mine, Modifier.padding(horizontal = 8.dp).offset(y = (-4).dp), onReactions)
                    }
                    if (!mine) copy()
                }
            }
        }
    }
    // New messages rise in; ones already there when the chat opened just show.
    if (animate) AnimatedVisibility(remember { MutableTransitionState(false).apply { targetState = true } }, enter = fadeIn(tween(280)) + slideInVertically(tween(280)) { it / 3 } + expandVertically(tween(280))) { body() } else body()
    }
}

/** Pinned, the time and, on your own, the ticks: in the bubble's corner. */
@Composable
private fun BubbleMeta(m: Message, time: String, theyRead: Long, pinned: Boolean, mine: Boolean, failed: Boolean, tint: Color) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        if (pinned) {
            Icon(Ico.Pin, "Pinned", Modifier.size(12.dp), tint = tint)
            Spacer(Modifier.width(3.dp))
        }
        Text(time, fontSize = 11.sp, color = tint)
        if (mine) {
            Spacer(Modifier.width(3.dp))
            // A send that stopped part way claims no ticks; its red "!" sits beside the bubble.
            if (!failed) MessageTicks(m, theyRead, tint, readTint = if (tint == Color.White) colors.tickOnBubble else colors.tick)
        }
    }
}

/** Copies a message's words; the tick shows it worked, then it's back to the copy icon. */
@Composable
private fun CopyButton(text: String, onCopied: () -> Unit) {
    val context = androidx.compose.ui.platform.LocalContext.current
    var copied by rememberCopied()
    Box(
        Modifier.padding(horizontal = 6.dp).size(32.dp).clip(CircleShape).background(colors.panel.copy(alpha = 0.9f))
            .clickable(onClickLabel = "Copy message") { copyText(context, text); onCopied(); copied = true },
        contentAlignment = Alignment.Center,
    ) {
        CopyTick(copied, 17.dp, colors.muted)
    }
}

/** What a hold or tap inside a bubble does: pick the message (taps only while picking). */
class BubbleHold(val picking: Boolean, val pick: () -> Unit, val hold: () -> Unit)

val LocalBubbleHold = androidx.compose.runtime.staticCompositionLocalOf<BubbleHold?> { null }

/**
 * A tap inside a bubble: does its own thing, except while picking, when it picks the message instead; and a hold
 * anywhere picks it, as on the rest of the bubble. Outside a bubble it's a plain tap.
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun Modifier.bubbleTap(enabled: Boolean = true, onClick: () -> Unit): Modifier {
    val h = LocalBubbleHold.current ?: return if (enabled) clickable(onClick = onClick) else this
    return combinedClickable(
        interactionSource = null, indication = null,
        onClick = { if (h.picking) h.pick() else if (enabled) onClick() },
        onLongClick = h.hold,
    )
}

/** What saving this message's attachment would save, or null while it can't be (still sending, failed, offline). */
private fun saveLabel(a: Attach, mine: Boolean): String? = when (a) {
    is Attach.Photo -> "Save photo"
    is Attach.Video -> "Save video"
    is Attach.Audio -> "Save audio"
    is Attach.Folder -> "Save folder"
    // One streamed or still on its sender has Save on its card: no second one beside it.
    // A streamed photo or video drawn as its picture has no card, so its Save goes beside it.
    is Attach.File -> when {
        a.state == FileState.Ready && !a.streamed && !a.held -> "Save file"
        a.streamed && !a.unshared && a.download && (a.video || isPhotoName(a.name)) && (a.thumb != null || a.preview != null || (!a.video && a.stream != null)) ->
            if (a.video) "Save video" else "Save photo"
        else -> null
    }
    // What its sender stopped sharing isn't yours to keep: only the rest are saved, and nothing to save, no button.
    is Attach.Album -> (if (mine) a.count else a.count - a.stoppedStreams).let { n -> if (a.sending != null || n == 0) null else "Save all ${n.grouped()}" }
    else -> null
}

/** A round button beside a bubble, like copy's. */
@Composable
private fun SideButton(icon: androidx.compose.ui.graphics.vector.ImageVector, label: String, onClick: () -> Unit) {
    Box(
        Modifier.padding(horizontal = 6.dp).size(32.dp).clip(CircleShape).background(colors.panel.copy(alpha = 0.9f)).clickable(onClickLabel = label, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) { Icon(icon, label, Modifier.size(17.dp), tint = colors.muted) }
}

/** A quoted message inside a bubble or the composer: a bar and the name in the sender's colour, two lines of it. */
@Composable
fun ChatQuote(senderId: String?, senderName: String, preview: String, onOwnBubble: Boolean, modifier: Modifier = Modifier, sayYou: Boolean = true,
              /** What it quotes, when it's here: a photo or video shows small at its end. */
              quoted: Attach? = null, onClick: (() -> Unit)? = null) {
    // Your own name in the accent, as everywhere else you're "You"; others keep their colour.
    // On your own solid bubble only white reads, so the bar, name and words all go white on a deeper inset.
    val tint = if (onOwnBubble) Color.White else if (senderId == "self") colors.chipOnInk else nameColour(senderId ?: senderName)
    // As the reply bar over the composer: a rounded inset, a slim bar in their colour, who, then what it says.
    Row(
        modifier.fillMaxWidth().height(IntrinsicSize.Min).padding(bottom = 6.dp).clip(Squircle(14.dp))
            .background(if (onOwnBubble) Color.Black.copy(alpha = 0.18f) else tint.copy(alpha = if (colors.dark) 0.12f else 0.08f))
            .then(if (onClick != null) Modifier.clickable(onClick = onClick) else Modifier)
            .padding(start = 8.dp, top = 7.dp, bottom = 7.dp, end = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.width(3.dp).fillMaxHeight().clip(Pill).background(tint))
        Spacer(Modifier.width(8.dp))
        Column(Modifier.weight(1f)) {
            Text(if (sayYou) whoSent(senderId, senderName) else senderName, color = tint, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Spacer(Modifier.height(1.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                val ink = if (onOwnBubble) Color.White.copy(alpha = 0.9f) else colors.foreground.copy(alpha = 0.8f)
                // A photo, video or file says what it is with its mark, as the chat list does.
                quotedIcon(quoted)?.let { Icon(it, null, Modifier.size(14.dp), tint = ink); Spacer(Modifier.width(4.dp)) }
                Text(preview, color = ink, fontSize = 13.5.sp, lineHeight = 18.sp, maxLines = 2, overflow = TextOverflow.Ellipsis)
            }
        }
        QuoteThumb(quoted, Modifier.padding(start = 8.dp))
    }
}

/** A quoted photo or video, small (44dp), a video with its play mark; nothing for anything else. */
@Composable
fun QuoteThumb(quoted: Attach?, modifier: Modifier = Modifier) {
    val picture = rememberQuotePicture(quoted) ?: return
    Box(modifier.size(44.dp).clip(Squircle(8.dp))) {
        androidx.compose.foundation.Image(picture, null, Modifier.matchParentSize(), contentScale = androidx.compose.ui.layout.ContentScale.Crop)
        if (quoted is Attach.Video || (quoted as? Attach.File)?.video == true) Box(
            Modifier.align(Alignment.Center).size(20.dp).clip(CircleShape).background(Color.Black.copy(alpha = 0.45f)), contentAlignment = Alignment.Center,
        ) { Icon(Ico.PlayBold, null, Modifier.size(11.dp), tint = Color.White) }
    }
}

/** The day over its messages: a soft pill, small capitals. */
@Composable
fun DayChip(at: Long, top: Dp = 16.dp) {
    Box(Modifier.fillMaxWidth().padding(top = top, bottom = 4.dp), contentAlignment = Alignment.Center) {
        Text(
            chatDay(at).uppercase(),
            Modifier.clip(Pill).background(colors.panel.copy(alpha = 0.85f)).padding(horizontal = 12.dp, vertical = 5.dp),
            fontSize = 11.sp, fontWeight = FontWeight.SemiBold, letterSpacing = 0.6.sp, color = colors.muted,
        )
    }
}

/**
 * A pairing, unpairing or history request, said as the laptops say it; [name] is the other device. In a group, who its
 * creator removed (Paired.removedLine). Null for one this phone doesn't know.
 */
private fun eventText(e: io.github.engineerdilnawaz.landrop.core.ChatEvent, name: String): String? {
    val messages = { n: Int? -> "${(n ?: 0).grouped()} message${if (n == 1) "" else "s"}" }
    if (e.kind.startsWith(io.github.engineerdilnawaz.landrop.core.Paired.GROUP_REMOVED + "\n")) {
        val (by, member) = e.kind.split('\n').drop(1).takeIf { it.size == 2 } ?: return null
        return "$by removed $member"
    }
    return when (e.kind) {
        "paired" -> "Paired with this device"
        "unpaired" -> "Unpaired"
        "history-asked" -> "You asked $name for your chat history"
        "history-allowed" -> "$name is sending your chat history"
        "history-restored" -> "$name sent your chat history · ${if ((e.count ?: 0) > 0) "${messages(e.count)} new" else "nothing new"}"
        "history-empty" -> "$name had no chat history to send"
        "history-declined" -> "$name declined to send your chat history"
        "history-asked-by" -> "$name asked for your chat history"
        "history-sent" -> "You sent your chat history to $name · ${messages(e.count)}"
        "history-refused" -> "You declined $name's history request"
        else -> null
    }
}

/**
 * Notes in a row among the messages (pairing, unpairing, history requests), oldest first. One shows as it is; more
 * fold into the newest with "and N more", so asking again and again never crowds out the messages. A tap unfolds them.
 */
@Composable
fun EventChips(events: List<io.github.engineerdilnawaz.landrop.core.ChatEvent>, name: String) {
    val shown = events.mapNotNull { e -> eventText(e, name)?.let { e to it } }
    if (shown.isEmpty()) return
    var open by rememberSaveable { mutableStateOf(false) }
    if (shown.size == 1 || open) Column(if (shown.size > 1) Modifier.clickable { open = false } else Modifier) {
        for ((e, text) in shown) EventChip(e, text)
        if (shown.size > 1) Box(Modifier.fillMaxWidth().padding(bottom = 6.dp), contentAlignment = Alignment.Center) {
            Text(
                "Show less", Modifier.clip(Pill).background(colors.panel.copy(alpha = 0.85f)).padding(horizontal = 12.dp, vertical = 5.dp),
                fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = colors.chipOnInk,
            )
        }
    } else {
        val (e, text) = shown.last()
        EventChip(e, text, more = shown.size - 1, onClick = { open = true })
    }
}

@Composable
private fun EventChip(e: io.github.engineerdilnawaz.landrop.core.ChatEvent, text: String, more: Int = 0, onClick: (() -> Unit)? = null) {
    val icon = when {
        e.kind.startsWith("history") -> Ico.History
        e.kind.startsWith(io.github.engineerdilnawaz.landrop.core.Paired.GROUP_REMOVED) -> Ico.People
        e.kind == "paired" -> Ico.Link
        else -> Ico.LinkOff
    }
    Box(Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 6.dp), contentAlignment = Alignment.Center) {
        Row(
            Modifier.clip(Pill).background(colors.panel.copy(alpha = 0.85f))
                .then(if (onClick != null) Modifier.clickable(onClick = onClick) else Modifier)
                .padding(horizontal = 12.dp, vertical = 5.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(icon, null, Modifier.size(13.dp), tint = colors.muted)
            Spacer(Modifier.width(6.dp))
            val ink = colors.chipOnInk
            Text(
                modifier = Modifier.weight(1f, fill = false),
                text = buildAnnotatedString {
                    // When stays whole ("Today, 11:05 pm"), never a lone "pm" on a line of its own.
                    append("$text · ${"${chatDay(e.at)}, ${chatTime(e.at)}".replace(' ', '\u00A0')}")
                    if (more > 0) withStyle(SpanStyle(color = ink, fontWeight = FontWeight.SemiBold)) { append(" · and ${more.grouped()} more") }
                },
                fontSize = 12.sp, lineHeight = 16.sp, color = colors.muted, maxLines = 1, overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

/** At the top of the Lounge: who can read it, and that deleting there is for the one deleting. */
@Composable
fun LoungeScopeCard() {
    Row(
        Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 12.dp)
            .clip(Squircle(22.dp)).background(colors.panel.copy(alpha = 0.94f)).padding(14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        IconTile(Ico.People, background = colors.chipOn, tint = colors.chipOnInk, size = 40)
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Text("Everyone on this Wi-Fi", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground)
            Text(
                "The Lounge belongs to no one. Anything said here is open to every AirVite on this Wi-Fi, and isn't sealed. Deleting is for you alone.",
                fontSize = 13.sp, lineHeight = 18.sp, color = colors.muted,
            )
        }
    }
}

/** At the top of the chat with yourself: who can read it. */
@Composable
fun MineScopeCard() {
    Row(
        Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 12.dp)
            .clip(Squircle(22.dp)).background(colors.panel.copy(alpha = 0.94f)).padding(14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        IconTile(Ico.Lock, background = colors.chipOn, tint = colors.chipOnInk, size = 40)
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Text("Just you", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground)
            Text(
                "Notes, links and files for yourself. They stay on this phone: nothing here is sent anywhere.",
                fontSize = 13.sp, lineHeight = 18.sp, color = colors.muted,
            )
        }
    }
}

/**
 * At the top of a group: who can read it. Each message goes from this phone to each member it's paired with, sealed
 * for that member alone, so it's end-to-end encrypted; a member it isn't paired with doesn't get it from here.
 */
@Composable
fun GroupScopeCard(cantJoin: List<String> = emptyList(), onInfo: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 12.dp)
            .clip(Squircle(22.dp)).background(colors.panel.copy(alpha = 0.94f)).clickable(onClick = onInfo).padding(14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        IconTile(Ico.Lock, background = colors.chipOn, tint = colors.chipOnInk, size = 40)
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Text("Just the devices in this group", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground)
            Text(
                "Sealed for each member you're paired with, and never off this Wi-Fi. Members you aren't paired with don't get your messages.",
                fontSize = 13.sp, lineHeight = 18.sp, color = colors.muted,
            )
            // Laptops can't join phone groups yet: said plainly, not left looking like they get it.
            if (cantJoin.isNotEmpty()) Text(
                "${cantJoin.joinToString(", ")} can't join groups yet, so ${if (cantJoin.size == 1) "it doesn't" else "they don't"} get these messages.",
                Modifier.padding(top = 4.dp), fontSize = 13.sp, lineHeight = 18.sp, fontWeight = FontWeight.Medium, color = colors.danger,
            )
        }
    }
}

/** The top of a hosted guest's chat: what it is, and that it isn't encrypted. */
@Composable
fun GuestScopeCard(name: String) {
    Row(
        Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 12.dp)
            .clip(Squircle(22.dp)).background(colors.panel.copy(alpha = 0.94f)).padding(14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        IconTile(Ico.User, background = colors.chipOn, tint = colors.chipOnInk, size = 40)
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Text("Guest in a browser", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground)
            Text(
                "$name uses AirVite in a browser on this Wi-Fi. Messages and files are sealed end to end, so only that browser and this phone can read them. Files stay with whoever sent them until they're downloaded. Nothing goes to the internet.",
                fontSize = 13.sp, lineHeight = 18.sp, color = colors.muted,
            )
        }
    }
}

/** At the top of a paired chat: who can read it, and the way to get earlier history back. */
@Composable
fun ScopeCard(name: String, waiting: Boolean, canAsk: Boolean, onAsk: () -> Unit, onStop: () -> Unit) {
    Column(
        Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 12.dp)
            .clip(Squircle(22.dp)).background(colors.panel.copy(alpha = 0.94f)).padding(14.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            IconTile(Ico.Lock, background = colors.chipOn, tint = colors.chipOnInk, size = 40)
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Text("Just the two of you", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground)
                Text("Sealed for this phone and $name, and never off this Wi-Fi.", fontSize = 13.sp, lineHeight = 18.sp, color = colors.muted)
            }
        }
        // Only with a history to ask for; once asked, the same button stops the request.
        if (canAsk || waiting) {
            Spacer(Modifier.height(12.dp))
            Row(
                Modifier.fillMaxWidth().clip(Pill).background(if (waiting) colors.field else colors.chipOn)
                    .clickable(onClick = if (waiting) onStop else onAsk).padding(vertical = 10.dp),
                horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically,
            ) {
                val ink = if (waiting) colors.foreground else colors.chipOnInk
                Icon(if (waiting) Ico.Close else Ico.History, null, Modifier.size(16.dp), tint = ink)
                Spacer(Modifier.width(8.dp))
                Text(if (waiting) "Stop asking" else "Ask for your earlier messages", fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = ink)
            }
        }
    }
}

/** What a removed file was, in a word: "Photo", "Video", "Voice message", or its name. */
fun removedWhat(a: io.github.engineerdilnawaz.landrop.core.Attachment): String {
    val mime = a.mimeType.lowercase()
    return when {
        mime == "image/gif" -> "GIF"
        mime.startsWith("image/") -> "Photo"
        mime.startsWith("video/") -> "Video"
        mime.startsWith("audio/") && a.name.startsWith("Voice message") -> "Voice message"
        else -> "“${a.name}”"
    }
}

/**
 * A message removed for everyone, or whose file was removed from this phone to free up space: only that it was there
 * stays, in its place, with nothing to reply to, copy or open.
 */
@Composable
fun DeletedBubble(
    m: Message, first: Boolean,
    /** Several deleted in a row, said once. */
    count: Int = 1,
    /** Its row lit when picked (Deleted for me), evenly above and below like a picked bubble. */
    highlight: Color = Color.Transparent,
    /** Said before its time, as in ChatBubble. */
    left: String? = null,
    avatar: (@Composable () -> Unit)? = null,
) {
    val mine = m.senderId == "self"
    val tail = 6.dp
    val round = 20.dp
    val shape = if (mine) Squircle(round, if (first) tail else round, round, round) else Squircle(if (first) tail else round, round, round, round)
    val ink = if (mine) colors.bubbleOutInk else colors.foreground
    Row(
        Modifier.fillMaxWidth().padding(top = if (first) 8.dp else 0.dp).background(highlight).padding(vertical = 2.dp).padding(horizontal = 10.dp),
        horizontalArrangement = if (mine) Arrangement.End else Arrangement.Start,
    ) {
        if (!mine && avatar != null) {
            Box(Modifier.size(32.dp)) { if (first) avatar() }
            Spacer(Modifier.width(8.dp))
        }
        // The time sits where every bubble's does: bottom right, just below the words' line, with its room kept after them.
        val time = left?.let { "$it · ${bubbleTime(m)}" } ?: bubbleTime(m)
        val room = with(LocalDensity.current) { rememberTextMeasurer().measure(time, androidx.compose.material3.LocalTextStyle.current.merge(fontSize = 11.sp)).size.width.toDp() + 12.dp }
        Box(
            Modifier.widthIn(max = 320.dp).clip(shape).background(if (mine) colors.bubbleOut else colors.bubbleIn)
                .padding(start = 12.dp, end = 12.dp, top = 8.dp, bottom = 6.dp),
        ) {
            Text(
                m.attachment?.takeIf { it.evicted }?.let { "Removed to save space" }
                    ?: m.attachment?.takeIf { it.removed }?.let { "${removedWhat(it)} removed from this phone to free up space" }
                    ?: if (count > 1) (if (mine) "You deleted ${count.grouped()} messages" else "${count.grouped()} messages were deleted")
                    else if (mine) "You deleted this message" else "This message was deleted",
                Modifier.padding(end = room),
                style = chatText, fontStyle = FontStyle.Italic, color = ink,
            )
            Box(Modifier.align(Alignment.BottomEnd).offset(y = 2.dp)) {
                Text(time, fontSize = 11.sp, color = if (mine) ink else ink.copy(alpha = 0.6f))
            }
        }
    }
}

/**
 * A call's row in the chat, on its caller's side, as WhatsApp draws one: the phone in a round badge (red when missed),
 * "Voice call" or "Missed voice call", under it how long they talked or what came of it, and when. A tap anywhere calls
 * them back when they can be called (`onCall`), or says why not; a hold offers only Delete for me (`onHold`). Never
 * picked, replied to, forwarded or copied.
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun CallBubble(m: Message, first: Boolean, onCall: (() -> Unit)?, onHold: () -> Unit, avatar: (@Composable () -> Unit)? = null) {
    val call = m.call ?: return
    val toaster = LocalToaster.current
    val mine = m.senderId == "self"
    val tail = 6.dp
    val round = 20.dp
    val shape = if (mine) Squircle(round, if (first) tail else round, round, round) else Squircle(if (first) tail else round, round, round, round)
    val ink = if (mine) colors.bubbleOutInk else colors.foreground
    val soft = if (mine) ink else ink.copy(alpha = 0.6f)
    val title = if (call.missed) "Missed voice call" else "Voice call"
    val detail = when {
        call.outcome == CallOutcome.Talked -> callLength(call.seconds)
        call.missed -> if (onCall != null) "Tap to call back" else "Missed"
        else -> call.title
    }
    Row(
        Modifier.fillMaxWidth().padding(top = if (first) 8.dp else 0.dp).padding(vertical = 2.dp).padding(horizontal = 10.dp),
        horizontalArrangement = if (mine) Arrangement.End else Arrangement.Start,
    ) {
        if (!mine && avatar != null) {
            Box(Modifier.size(32.dp)) { if (first) avatar() }
            Spacer(Modifier.width(8.dp))
        }
        Row(
            Modifier.widthIn(min = 220.dp, max = 320.dp).clip(shape).background(if (mine) colors.bubbleOut else colors.bubbleIn)
                .combinedClickable(onClick = { onCall?.invoke() ?: toaster.show("Calls with them aren't on right now") }, onLongClick = onHold)
                .semantics { contentDescription = "$title, $detail, ${bubbleTime(m)}" + if (onCall != null) ". Tap to call back" else "" }
                .padding(start = 10.dp, end = 12.dp, top = 10.dp, bottom = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            // Missed in red: 5.2:1 on the bubble in the dark, 5.7:1 in the light.
            Box(Modifier.size(40.dp).clip(CircleShape).background(ink.copy(alpha = 0.12f)), contentAlignment = Alignment.Center) {
                Icon(Ico.Call, null, Modifier.size(20.dp), tint = if (call.missed) colors.danger else ink)
            }
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Text(title, style = chatText, color = ink, fontWeight = FontWeight.Medium, maxLines = 1)
                Row(verticalAlignment = Alignment.Bottom) {
                    Text(detail, Modifier.weight(1f), fontSize = 13.sp, color = soft, maxLines = 1)
                    Spacer(Modifier.width(12.dp))
                    Text(bubbleTime(m), fontSize = 11.sp, color = soft)
                }
            }
        }
    }
}
