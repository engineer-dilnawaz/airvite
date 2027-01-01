package io.github.engineerdilnawaz.landrop.ui

import android.content.Intent
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.Crossfade
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.Canvas
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.widthIn
import androidx.compose.runtime.DisposableEffect
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.layout.ime
import io.github.engineerdilnawaz.landrop.core.copied
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.heightIn
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.github.engineerdilnawaz.landrop.core.Guests
import io.github.engineerdilnawaz.landrop.core.MAX_TEXT_LENGTH
import io.github.engineerdilnawaz.landrop.core.Node
import io.github.engineerdilnawaz.landrop.core.Share
import io.github.engineerdilnawaz.landrop.core.ShareFile
import io.github.engineerdilnawaz.landrop.core.ShareRequest
import io.github.engineerdilnawaz.landrop.core.ShareSummary
import io.github.engineerdilnawaz.landrop.core.ShareViewer
import io.github.engineerdilnawaz.landrop.core.Shares
import io.github.engineerdilnawaz.landrop.core.noteFile
import io.github.engineerdilnawaz.landrop.crypto.GuestCrypto
import io.github.engineerdilnawaz.landrop.crypto.PairCrypto
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.time.LocalDate
import java.time.ZoneId
import java.util.Date
import java.util.Locale

// Share links (core/Shares.kt): read-only bundles of files and a message anyone on this Wi-Fi opens from a link or QR,
// served from this phone. Flat: no borders, no shadows. The laptop's share-links.tsx draws the same three screens by
// these numbers.

/** The clock for "ends in …", moving on each minute. */
@Composable
private fun minuteClock(): Long = produceState(System.currentTimeMillis()) {
    while (true) { delay(60_000); value = System.currentTimeMillis() }
}.value

/** A link's line under its title: "Public · 3 views · ends in 23 h", "Private · 2 waiting", "Stopped", "Expired". */
internal fun shareSubtitle(s: ShareSummary, now: Long): String {
    val share = s.share
    if (share.stoppedAt != null) return "Stopped"
    if (!Shares.live(share, now)) return "Expired"
    val views = views(s.views)
    val ends = Shares.endsIn(share.until, now) ?: "until you stop it"
    return if (share.isPrivate && s.pending > 0) "Private · ${s.pending} waiting" else "${if (share.isPrivate) "Private" else "Public"} · $views · $ends"
}

private fun views(n: Int) = if (n == 1) "1 view" else "${n.grouped()} views"

/** A link's state in its pill: "Live · Public", "Live · Private", "Stopped" or "Expired". */
private fun statusOf(share: Share, now: Long) = when {
    share.stoppedAt != null -> "Stopped"
    !Shares.live(share, now) -> "Expired"
    share.isPrivate -> "Live · Private"
    else -> "Live · Public"
}

/** A link's state as a small pill: live in the accent's soft tint, ended in quiet grey. Both inks 4.5:1 or more. */
@Composable
private fun StatusPill(text: String, live: Boolean) {
    Text(
        text, Modifier.clip(Pill).background(if (live) colors.chipOn else colors.field).padding(horizontal = 8.dp, vertical = 2.dp),
        fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold, color = if (live) colors.chipOnInk else colors.muted, maxLines = 1,
    )
}

// ── List ────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Time left on a link, 0…1 of the time it was given; null for one that lasts until stopped. */
private fun timeLeft(share: Share, now: Long): Float? {
    val until = share.until ?: return null
    val total = (until - share.createdAt).coerceAtLeast(1)
    return ((until - now).toFloat() / total).coerceIn(0f, 1f)
}

/** Time left's colour: green with more than half, orange under half, red under a quarter. */
private fun timeColour(left: Float, green: Color) = when {
    left > 0.5f -> green
    left > 0.25f -> Color(0xFFF59E0B)
    else -> Color(0xFFEF4444)
}

/** What a link holds, for its line: "Note", a lone file's size, or "12 items". */
private fun holds(share: Share) = when {
    share.fileCount == 0 -> "Note"
    share.fileCount == 1 -> share.files.firstOrNull()?.let { bytes(it.size) } ?: "1 item"
    else -> "${share.fileCount.grouped()} items"
}

/** Devices → Share links: anyone waiting first, then live links and ended ones, as a list or a grid. */
@Composable
fun SharesScreen(node: Node, go: Go) {
    val list = query(node, null as List<ShareSummary>?) { node.store.shareSummaries() }
    val grid = query(node, false) { node.store.setting("shares_view") == "grid" }
    val now = minuteClock()
    Box(Modifier.fillMaxSize().background(colors.panel)) {
        Column(Modifier.fillMaxSize()) {
            Header("Share links", back = { go.back() }) {
                if (!list.isNullOrEmpty()) ViewToggle(grid) { wantGrid -> node.scope.launch { node.store.setSetting("shares_view", if (wantGrid) "grid" else "list") } }
            }
            when {
                list == null -> {}
                list.isEmpty() -> SharesEmpty(Modifier.weight(1f))
                else -> {
                    val (live, ended) = list.partition { Shares.live(it.share, now) }
                    val waiting = live.filter { it.share.isPrivate && it.pending > 0 }
                    if (grid) LazyVerticalGrid(
                        GridCells.Fixed(2), Modifier.fillMaxSize(),
                        contentPadding = PaddingValues(start = 14.dp, end = 14.dp, bottom = 104.dp),
                        horizontalArrangement = Arrangement.spacedBy(12.dp), verticalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        if (waiting.isNotEmpty()) item(span = { GridItemSpan(maxLineSpan) }, key = "banner") { WaitingBanner(waiting) { go.share(waiting.first().share.id) } }
                        for ((title, rows) in listOf("Live" to live, "Ended" to ended)) {
                            if (rows.isEmpty()) continue
                            item(span = { GridItemSpan(maxLineSpan) }, key = "h$title") { SectionLabel(title, rows.size, Modifier.animateItem()) }
                            items(rows, key = { it.share.id }) { s -> ShareCard(s, now, Modifier.animateItem()) { go.share(s.share.id) } }
                        }
                        item(span = { GridItemSpan(maxLineSpan) }) { Spacer(Modifier.navigationBarsPadding()) }
                    } else LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 104.dp)) {
                        if (waiting.isNotEmpty()) item(key = "banner") { Box(Modifier.padding(horizontal = 14.dp)) { WaitingBanner(waiting) { go.share(waiting.first().share.id) } } }
                        for ((title, rows) in listOf("Live" to live, "Ended" to ended)) {
                            if (rows.isEmpty()) continue
                            item(key = "h$title") { SectionLabel(title, rows.size, Modifier.animateItem().padding(horizontal = 16.dp)) }
                            items(rows, key = { it.share.id }) { s -> ShareRow(s, now, Modifier.animateItem()) { go.share(s.share.id) } }
                        }
                        item { Spacer(Modifier.navigationBarsPadding()) }
                    }
                }
            }
        }
        // The way in, always: the whole width at the foot, named for what it does.
        if (list != null) Row(
            Modifier.align(Alignment.BottomCenter).fillMaxWidth().navigationBarsPadding().padding(start = 14.dp, end = 14.dp, bottom = 16.dp)
                .height(52.dp).clip(Squircle(18.dp)).background(colors.accentFill).clickable { go.newShare() },
            horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(Ico.Share, null, Modifier.size(22.dp), tint = Color.White)
            Spacer(Modifier.width(8.dp))
            Text("Share files & text", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = Color.White)
        }
    }
}

/** A group's title, Live or Ended, on the rows' own left edge and close above them, its count beside it. */
@Composable
private fun SectionLabel(title: String, count: Int, modifier: Modifier) = Row(modifier.fillMaxWidth().padding(top = 16.dp, bottom = 6.dp), verticalAlignment = Alignment.CenterVertically) {
    Text(title, fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground)
    Spacer(Modifier.width(8.dp))
    Text(count.grouped(), Modifier.clip(Pill).background(colors.field).padding(horizontal = 8.dp, vertical = 1.dp), fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = colors.muted)
}

/** A sheet of paper in the empty state's picture, tilted. */
@Composable
private fun EmptyPaper(rotate: Float, modifier: Modifier, content: @Composable ColumnScope.() -> Unit) =
    Column(modifier.size(92.dp, 116.dp).graphicsLayer { rotationZ = rotate }.clip(Squircle(18.dp)).background(colors.field).padding(12.dp), content = content)

/** A line of writing on an [EmptyPaper]: the muted ink, faint, as the divider's colour is lost on the paper in dark. */
@Composable
private fun EmptyLine(width: Float) = Box(Modifier.padding(bottom = 7.dp).fillMaxWidth(width).height(7.dp).clip(Pill).background(colors.muted.copy(alpha = 0.35f)))

/** No links yet: a note and a photo turning into a link, what it is in a line, and the three things people ask first. */
@Composable
private fun SharesEmpty(modifier: Modifier) {
    Column(modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = 24.dp).padding(top = 32.dp, bottom = 104.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Box(Modifier.size(220.dp, 170.dp)) {
            EmptyPaper(-9f, Modifier.offset(22.dp, 22.dp)) { EmptyLine(1f); EmptyLine(0.8f); EmptyLine(1f); EmptyLine(0.6f); EmptyLine(0.7f) }
            EmptyPaper(8f, Modifier.align(Alignment.TopEnd).offset((-22).dp, 16.dp)) {
                Box(Modifier.padding(bottom = 9.dp).fillMaxWidth().height(52.dp).clip(Squircle(10.dp)).background(androidx.compose.ui.graphics.Brush.linearGradient(listOf(Color(0xFF9FE3C8), Color(0xFF4CC39A)))))
                EmptyLine(1f); EmptyLine(0.65f)
            }
            Row(
                Modifier.align(Alignment.BottomCenter).padding(bottom = 6.dp).height(46.dp).clip(Pill).background(colors.accentFill).padding(horizontal = 18.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(Ico.Link, null, Modifier.size(18.dp), tint = Color.White)
                Spacer(Modifier.width(8.dp))
                Text("airvite.vercel.app/s", fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold, color = Color.White, maxLines = 1)
            }
        }
        Spacer(Modifier.height(22.dp))
        Text("Share files and text by link", fontSize = 19.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground)
        Spacer(Modifier.height(8.dp))
        Text("Pick files, write a note, and get a link and QR code anyone on this Wi-Fi can open.", fontSize = 13.5.sp, color = colors.muted, textAlign = androidx.compose.ui.text.style.TextAlign.Center)
        Spacer(Modifier.height(22.dp))
        Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(14.dp)) {
            for ((icon, title, body) in listOf(
                Triple(Ico.Wifi, "No app needed", "It opens in any browser on this Wi-Fi, straight from your phone"),
                Triple(Ico.Lock, "Public or private", "Private links ask you before anyone sees a thing"),
                Triple(Ico.Clock, "Ends on its own", "After 1 hour, 24 hours or 7 days, or when you stop it"),
            )) Row {
                Box(Modifier.size(34.dp).clip(Squircle(12.dp)).background(colors.chipOn), contentAlignment = Alignment.Center) {
                    Icon(icon, null, Modifier.size(18.dp), tint = colors.chipOnInk)
                }
                Spacer(Modifier.width(12.dp))
                Column {
                    Text(title, fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground)
                    Text(body, fontSize = 12.5.sp, color = colors.muted)
                }
            }
        }
    }
}

/** Anyone waiting at a private link, in one banner at the top: Review opens the (first) link they wait at. */
@Composable
private fun WaitingBanner(waiting: List<ShareSummary>, onReview: () -> Unit) {
    val people = waiting.sumOf { it.pending }
    val text = (if (people == 1) "1 person waiting" else "${people.grouped()} people waiting") +
        (if (waiting.size == 1) " on “${Shares.title(waiting[0].share)}”" else " on ${waiting.size.grouped()} links")
    Row(
        Modifier.fillMaxWidth().padding(top = 6.dp, bottom = 4.dp).clip(Squircle(18.dp)).background(colors.banner).clickable(onClick = onReview).padding(horizontal = 14.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(Ico.Clock, null, Modifier.size(18.dp), tint = colors.bannerInk)
        Spacer(Modifier.width(10.dp))
        Text(text, Modifier.weight(1f), fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold, color = colors.bannerInk, maxLines = 2, overflow = TextOverflow.Ellipsis)
        Spacer(Modifier.width(10.dp))
        Text("Review", fontSize = 13.5.sp, fontWeight = FontWeight.Bold, color = colors.bannerInk)
    }
}

/** A link's time left as a small ring that empties, coloured by how much is left; ∞ for one that lasts until stopped. */
@Composable
private fun TimeRing(left: Float?) {
    if (left == null) { Text("∞", fontSize = 18.sp, color = colors.muted); return }
    val track = colors.field
    val ink = timeColour(left, colors.accentFill)
    Canvas(Modifier.size(30.dp)) {
        val w = 4.dp.toPx()
        val inset = w / 2
        val box = androidx.compose.ui.geometry.Size(size.width - w, size.height - w)
        drawArc(track, 0f, 360f, false, Offset(inset, inset), box, style = Stroke(w))
        drawArc(ink, -90f, 360f * left, false, Offset(inset, inset), box, style = Stroke(w, cap = androidx.compose.ui.graphics.StrokeCap.Round))
    }
}

/** One link in the list: its mosaic, title and one line, and its time left as a ring. Ended ones sit back, faded. */
@Composable
private fun ShareRow(s: ShareSummary, now: Long, modifier: Modifier, onClick: () -> Unit) {
    val share = s.share
    val live = Shares.live(share, now)
    Row(
        modifier.fillMaxWidth().clickable(onClick = onClick).padding(horizontal = 16.dp, vertical = 10.dp).alpha(if (live) 1f else 0.62f),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        ShareMosaic(share, Modifier.size(52.dp).clip(Squircle(14.dp)))
        Spacer(Modifier.width(14.dp))
        Column(Modifier.weight(1f)) {
            Text(Shares.title(share), fontSize = 16.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Spacer(Modifier.height(2.dp))
            val line = if (live) "${if (share.isPrivate) "Private" else "Public"} · ${holds(share)} · ${views(s.views)}"
                else "${statusOf(share, now)} · ${views(s.views)}"
            Text(line, fontSize = 13.sp, color = colors.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        if (live) {
            Spacer(Modifier.width(12.dp))
            TimeRing(timeLeft(share, now))
        }
    }
}

/** One link in the grid: a big mosaic, who's waiting on it, its title, time left and a bar that empties. */
@Composable
private fun ShareCard(s: ShareSummary, now: Long, modifier: Modifier, onClick: () -> Unit) {
    val share = s.share
    val live = Shares.live(share, now)
    Column(modifier.clip(Squircle(22.dp)).background(colors.field).clickable(onClick = onClick).alpha(if (live) 1f else 0.62f)) {
        Box {
            ShareMosaic(share, Modifier.fillMaxWidth().height(150.dp))
            if (live && share.isPrivate && s.pending > 0) Text(
                s.pending.grouped(),
                Modifier.align(Alignment.TopEnd).padding(10.dp).clip(Pill).background(colors.bannerInk).padding(horizontal = 8.dp, vertical = 2.dp),
                fontSize = 12.sp, fontWeight = FontWeight.Bold, color = colors.banner,
            )
        }
        Column(Modifier.padding(start = 12.dp, end = 12.dp, top = 10.dp, bottom = 12.dp)) {
            Text(Shares.title(share), fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Spacer(Modifier.height(2.dp))
            val line = if (live) "${Shares.endsIn(share.until, now) ?: "until you stop it"} · ${if (share.isPrivate) "Private" else "Public"}" else statusOf(share, now)
            Text(line, fontSize = 12.sp, color = colors.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
            val left = if (live) timeLeft(share, now) else null
            if (left != null) {
                Spacer(Modifier.height(9.dp))
                Box(Modifier.fillMaxWidth().height(4.dp).clip(Pill).background(colors.panel)) {
                    Box(Modifier.fillMaxWidth(left).fillMaxHeight().clip(Pill).background(timeColour(left, colors.accentFill)))
                }
            }
        }
    }
}

/** One of a [ShareMosaic]'s tiles: a photo's or video's small picture, or another file's type; "+N" on the last. */
@Composable
private fun MosaicTile(file: ShareFile, more: Int, modifier: Modifier) {
    Box(modifier.background(colors.field)) {
        if (file.mime.startsWith("image/") || file.mime.startsWith("video/")) SmallPicture(file.uri, Modifier.matchParentSize()) else ExtTile(file.name, Modifier.matchParentSize())
        if (more > 0) Box(Modifier.matchParentSize().background(Color.Black.copy(alpha = 0.45f)), contentAlignment = Alignment.Center) {
            Text("+${more.grouped()}", fontSize = 13.sp, fontWeight = FontWeight.Bold, color = Color.White)
        }
    }
}

/**
 * What a link holds, at a glance: up to four of its files, one filling it, two side by side, three as one big and two
 * small, four in a square; "+N" on the last when there are more. A link that's only a note shows "Aa".
 */
@Composable
private fun ShareMosaic(share: Share, modifier: Modifier) {
    val files = share.files.take(4)
    val more = share.fileCount - files.size
    val gap = 2.dp
    fun extra(i: Int) = if (i == files.lastIndex) more else 0
    Box(modifier.background(colors.chipOn)) {
        when (files.size) {
            0 -> Text("Aa", Modifier.align(Alignment.Center), fontSize = 20.sp, fontWeight = FontWeight.Bold, color = colors.chipOnInk)
            1 -> MosaicTile(files[0], extra(0), Modifier.matchParentSize())
            2 -> Row(Modifier.matchParentSize(), horizontalArrangement = Arrangement.spacedBy(gap)) {
                MosaicTile(files[0], 0, Modifier.weight(1f).fillMaxHeight())
                MosaicTile(files[1], extra(1), Modifier.weight(1f).fillMaxHeight())
            }
            3 -> Row(Modifier.matchParentSize(), horizontalArrangement = Arrangement.spacedBy(gap)) {
                MosaicTile(files[0], 0, Modifier.weight(1f).fillMaxHeight())
                Column(Modifier.weight(1f).fillMaxHeight(), verticalArrangement = Arrangement.spacedBy(gap)) {
                    MosaicTile(files[1], 0, Modifier.weight(1f).fillMaxWidth())
                    MosaicTile(files[2], extra(2), Modifier.weight(1f).fillMaxWidth())
                }
            }
            else -> Column(Modifier.matchParentSize(), verticalArrangement = Arrangement.spacedBy(gap)) {
                for (r in 0..1) Row(Modifier.weight(1f).fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(gap)) {
                    MosaicTile(files[r * 2], extra(r * 2), Modifier.weight(1f).fillMaxHeight())
                    MosaicTile(files[r * 2 + 1], extra(r * 2 + 1), Modifier.weight(1f).fillMaxHeight())
                }
            }
        }
    }
}

/** A picked photo's or video's small picture, read where it is (never copied), at the size it's drawn. */
@Composable
private fun SmallPicture(uri: String, modifier: Modifier) {
    val context = androidx.compose.ui.platform.LocalContext.current
    val request = remember(uri) { coil3.request.ImageRequest.Builder(context).data(uri).size(240).precision(coil3.size.Precision.INEXACT).build() }
    coil3.compose.AsyncImage(request, null, modifier, contentScale = androidx.compose.ui.layout.ContentScale.Crop)
}

// ── Pieces both New link and a link's page use ─────────────────────────────────────────────────────────────────────

/** Ink on a file type's colour: black where white wouldn't reach 4.5:1, as the laptop's typeColour. */
private fun extInk(ext: String) = when (ext) {
    "PDF", "MP3", "WAV", "M4A", "AAC", "FLAC", "OGG", "MOV", "MP4", "DOC", "DOCX", "TXT", "XLS", "XLSX", "CSV" -> Color.Black
    else -> Color.White
}

/** A file's type as a small tile in its colour, its extension across it. */
@Composable
private fun ExtTile(name: String, modifier: Modifier) {
    val ext = fileExt(name)
    Box(modifier.background(extColour(ext)), contentAlignment = Alignment.Center) {
        Text(ext, fontSize = 10.5.sp, fontWeight = FontWeight.Bold, color = extInk(ext), maxLines = 1)
    }
}

/** A photo or video as a rounded square: a video says its length; [onRemove] puts a small remove in its corner. */
@Composable
private fun MediaTile(uri: String, video: Boolean, seconds: Int?, name: String, modifier: Modifier, onRemove: (() -> Unit)? = null) {
    Box(modifier.aspectRatio(1f).clip(Squircle(14.dp)).background(colors.field)) {
        SmallPicture(uri, Modifier.matchParentSize())
        if (video) Row(
            // White on a dark wash: 4.5:1 over even a white picture.
            Modifier.align(Alignment.BottomStart).padding(5.dp).clip(Pill).background(Color.Black.copy(alpha = 0.55f)).padding(horizontal = 6.dp, vertical = 2.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(Ico.PlayBold, null, Modifier.size(9.dp), tint = Color.White)
            if (seconds != null && seconds > 0) {
                Spacer(Modifier.width(3.dp))
                Text(clock(seconds), fontSize = 11.sp, fontWeight = FontWeight.SemiBold, color = Color.White, maxLines = 1)
            }
        }
        if (onRemove != null) RemoveDisc(name, Modifier.align(Alignment.TopEnd), onRemove)
    }
}

/** Take one out: white on a dark disc, readable over any picture. */
@Composable
private fun RemoveDisc(name: String, modifier: Modifier, onRemove: () -> Unit) {
    Box(modifier.padding(4.dp).size(24.dp).clip(CircleShape).background(Color.Black.copy(alpha = 0.6f)).clickable(onClick = onRemove), contentAlignment = Alignment.Center) {
        Icon(Ico.Close, "Remove $name", Modifier.size(13.dp), tint = Color.White)
    }
}

/**
 * Something added or taken out of a grid: it grows in from a little smaller and fades up once, the first time it's
 * seen ([seen] remembers that across the rows it moves between), and shrinks away before [onGone] takes it out.
 * Transform and opacity only; with Remove animations on, it simply appears and goes.
 */
@Composable
private fun Pop(key: String, seen: MutableSet<String>, modifier: Modifier, onGone: () -> Unit = {}, content: @Composable (remove: () -> Unit) -> Unit) {
    val still = rememberReduceMotion()
    val shown = remember(key) { Animatable(if (still || key in seen) 1f else 0f) }
    var leaving by remember(key) { mutableStateOf(false) }
    LaunchedEffect(key, leaving) {
        if (leaving) {
            shown.animateTo(0f, if (still) snap() else tween(140))
            onGone()
        } else {
            seen += key
            shown.animateTo(1f, spring(dampingRatio = 0.8f, stiffness = Spring.StiffnessMediumLow))
        }
    }
    Box(modifier.graphicsLayer { alpha = shown.value.coerceIn(0f, 1f); val s = 0.86f + 0.14f * shown.value; scaleX = s; scaleY = s }) {
        content { leaving = true }
    }
}

// ── New link ────────────────────────────────────────────────────────────────────────────────────────────────────────

/** How long a link lasts, shortest first, as indexes into [Shares.EXPIRY_MS] (whose first, 24 hours, is the default). */
private val LASTS = listOf(1 to "1 hour", 0 to "24 hours", 2 to "7 days", 3 to "Until stopped")

/** "ends at 11:13 PM" today, "ends tomorrow at 10:13 PM", "ends Mon at …" this week, else "ends Jan 5 at …". */
internal fun endsAt(at: Long, now: Long): String {
    val zone = ZoneId.systemDefault()
    val time = java.text.DateFormat.getTimeInstance(java.text.DateFormat.SHORT).format(Date(at))
    val days = java.time.temporal.ChronoUnit.DAYS.between(java.time.Instant.ofEpochMilli(now).atZone(zone).toLocalDate(), java.time.Instant.ofEpochMilli(at).atZone(zone).toLocalDate())
    val day = when {
        days <= 0L -> ""
        days == 1L -> "tomorrow "
        days < 7L -> java.text.SimpleDateFormat("EEE ", Locale.getDefault()).format(Date(at))
        else -> java.text.SimpleDateFormat("MMM d ", Locale.getDefault()).format(Date(at))
    }
    return "ends ${day}at $time"
}

/**
 * New link: the note in its own box (the Clipboard's copies a tap away at its corner), who can open it and how long it
 * lasts as two small menus, then one big box for what's shared: the four ways to add, two by two, until something's
 * picked, then everything as tiles (a tap previews one before the link goes live) with a + tile to add more. Create link
 * is pinned at the foot. `seed`: files (and words) shared into the app from another.
 */
@Composable
fun NewShareScreen(node: Node, go: Go, seed: Shared?) {
    val context = androidx.compose.ui.platform.LocalContext.current
    val toaster = LocalToaster.current
    val picks = remember { mutableStateListOf<Picked>() }
    var reading by remember { mutableStateOf<Int?>(null) }
    var text by remember { mutableStateOf("") }
    var private by remember { mutableStateOf(false) }
    var lasts by remember { mutableStateOf(0) }
    var creating by remember { mutableStateOf(false) }
    var adding by remember { mutableStateOf(false) }
    var recording by remember { mutableStateOf(false) }
    var pasting by remember { mutableStateOf(false) }
    var noting by remember { mutableStateOf(false) }
    // Notes written here as files (their addresses): any not in a made link go when they're removed or the screen closes.
    val notes = remember { mutableSetOf<String>() }
    var viewing by remember { mutableStateOf<Int?>(null) }
    var preview by remember { mutableStateOf<Triple<String, String, Preview>?>(null) }
    var pdf by remember { mutableStateOf<Pair<String, String>?>(null) }
    // A voice note or song opens in the app's own player, as in a chat.
    var listening by remember { mutableStateOf<Picked?>(null) }
    val player = rememberPlayer()

    /** What was picked, taken, recorded or shared in: new ones only, up to the most a link holds. */
    fun add(got: List<Picked>) {
        val have = picks.map { it.uri }.toSet()
        val fresh = got.distinctBy { it.uri }.filter { it.uri !in have }
        val room = Shares.MAX_FILES - picks.size
        if (fresh.size > room) toaster.show("A link can hold at most ${Shares.MAX_FILES} files", alert = true)
        picks.addAll(fresh.take(room.coerceAtLeast(0)))
    }
    val pickers = rememberPickers(onPicked = ::add, onFail = { toaster.show(it, alert = true) }, onReading = { reading = it })
    val scope = rememberCoroutineScope()
    LaunchedEffect(Unit) {
        seed?.let { s ->
            s.text?.let { text = it.take(MAX_TEXT_LENGTH) }
            if (s.uris.isNotEmpty()) {
                reading = s.uris.size
                add(withContext(Dispatchers.IO) { s.uris.mapNotNull { describeFile(context, it) } })
                reading = null
            }
        }
    }
    /** One of this app's own files (a voice note, a Clipboard picture) added as a picked item. */
    fun addFile(f: java.io.File, failed: String) = scope.launch {
        val uri = androidx.core.content.FileProvider.getUriForFile(context, "${context.packageName}.files", f)
        withContext(Dispatchers.IO) { describeFile(context, uri) }?.let { add(listOf(it)) } ?: toaster.show(failed, alert = true)
    }
    /** A note's file goes from this phone (off the main thread). */
    fun dropNote(uri: String) {
        if (notes.remove(uri)) node.scope.launch(Dispatchers.IO) { runCatching { Shares.keptFile(context, uri)?.delete() } }
    }
    androidx.compose.runtime.DisposableEffect(Unit) { onDispose { notes.toList().forEach(::dropNote) } }
    /**
     * A note as a small file of its own ([noteFile] picks its type and name), written straight into the folder a link
     * keeps its files in ([Shares.keepMade]), so a made link owns it and deletes it with itself; added like a picked file.
     */
    fun addNote(body: String, name: String) = scope.launch {
        if (picks.size >= Shares.MAX_FILES) { toaster.show("A link can hold at most ${Shares.MAX_FILES} files", alert = true); return@launch }
        val n = noteFile(body, name, runCatching { node.selfName() }.getOrDefault(""), picks.map { it.name }.toSet())
        val uri = withContext(Dispatchers.IO) {
            runCatching {
                val dir = java.io.File(context.filesDir, "shared").apply { mkdirs() }
                val f = java.io.File(dir, "${java.util.UUID.randomUUID()}-${n.fileName}")
                f.writeText(n.content)
                androidx.core.content.FileProvider.getUriForFile(context, "${context.packageName}.files", f).toString() to f.length()
            }.getOrNull()
        }
        if (uri == null) { toaster.show("Couldn't add the note", alert = true); return@launch }
        notes += uri.first
        add(listOf(Picked(uri.first, n.fileName, uri.second, n.mime, 4f / 3f, 0)))
        toaster.show("Added ${n.fileName}")
    }

    fun create() {
        if (creating) return
        creating = true
        val chosen = picks.toList()
        node.scope.launch {
            val made = runCatching {
                val shareFiles = chosen.map { p ->
                    ShareFile(
                        PairCrypto.b64(GuestCrypto.random(12)), p.name, p.size, p.mime.take(255),
                        ratio = p.ratio.takeIf { p.picture && it in 0.1f..10f },
                        seconds = p.seconds.takeIf { (p.video || p.audio) && it > 0 },
                        // A photo or video taken here, a voice note or a Clipboard picture: kept with the link instead.
                        uri = withContext(Dispatchers.IO) { Shares.keepMade(context, p.uri, p.name) },
                    )
                }
                node.shares.create(text, shareFiles, private, Shares.EXPIRY_MS[lasts])
            }
            withContext(Dispatchers.Main) {
                creating = false
                // The link owns the notes in it now: they go when it's deleted.
                made.onSuccess { notes.removeAll(chosen.map { p -> p.uri }.toSet()); go.back(); go.share(it.id) }
                    .onFailure { toaster.show((it as? IllegalStateException)?.message ?: "Couldn't make the link", alert = true) }
            }
        }
    }

    val list = picks.toList()
    val ready = list.isNotEmpty() || text.isNotBlank()
    fun open(i: Int) {
        if (list.getOrNull(i)?.audio == true) { listening = list[i]; return }
        openPicked(context, list, i, onFail = { toaster.show(it, alert = true) },
            preview = { p, kind -> if (kind == Preview.Pdf) pdf = p.name to p.uri else preview = Triple(p.name, p.uri, kind) }) { viewing = i }
    }
    val addWays = listOf(pickers.gallery, pickers.photo, pickers.files, { recording = true }, { noting = true })
    Box(Modifier.fillMaxSize()) {
    Column(Modifier.fillMaxSize().background(colors.panel)) {
        // Who can open it, under the title; when it ends, over Create link.
        Header("New link", if (private) "Only people you let in" else "Anyone on this Wi-Fi with the link", back = { go.back() })
        // Create link stays pinned at the foot and the keyboard covers it, as on the issue screen. The list keeps its
        // height and only gains room at its end to scroll clear of the keyboard: shrinking it by the keyboard's height
        // too left a blank band the height of the foot above the keyboard.
        val keyboard = with(androidx.compose.ui.platform.LocalDensity.current) { androidx.compose.foundation.layout.WindowInsets.ime.getBottom(this).toDp() }
        LazyColumn(Modifier.weight(1f), contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 4.dp, bottom = 16.dp + keyboard)) {
            item(key = "note") {
                NoteField(text, onChange = { text = it.take(MAX_TEXT_LENGTH) }, onClipboard = { pasting = true })
            }
            item(key = "settings") {
                Row(Modifier.fillMaxWidth().padding(vertical = 12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    MenuPill(
                        if (private) Ico.Lock else Ico.Wifi, if (private) "Only people I let in" else "Anyone",
                        listOf(Triple("Anyone", "with the link on this Wi-Fi", !private), Triple("Only people I let in", "you allow each one", private)),
                        Modifier.weight(1f),
                    ) { private = it == 1 }
                    MenuPill(
                        Ico.Clock, LASTS.first { it.first == lasts }.second,
                        LASTS.map { (i, label) -> Triple(label, null, lasts == i) },
                        Modifier.weight(1f),
                    ) { lasts = LASTS[it].first }
                }
            }
            item(key = "media") {
                Column(Modifier.fillMaxWidth().clip(Squircle(22.dp)).background(colors.field).padding(10.dp)) {
                    if (list.isEmpty() && reading == null) AddChoices(addWays, NEW_ADD_WAYS)
                    else {
                        // Three to a row, the + tile after the last; its menu drops from it.
                        val cells = list.size + (reading ?: 0) + 1
                        for (r in 0 until (cells + 2) / 3) Row(Modifier.fillMaxWidth().padding(bottom = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            for (c in 0 until 3) {
                                val i = r * 3 + c
                                Box(Modifier.weight(1f)) {
                                    when {
                                        i < list.size -> androidx.compose.runtime.key(list[i].uri) {
                                            ShareTile(list[i], onOpen = { open(i) }, onRemove = { val u = list[i].uri; picks.removeAll { p -> p.uri == u }; dropNote(u) })
                                        }
                                        i < list.size + (reading ?: 0) -> Box(Modifier.aspectRatio(1f).clip(Squircle(16.dp)).background(colors.panel), contentAlignment = Alignment.Center) {
                                            androidx.compose.material3.CircularProgressIndicator(Modifier.size(20.dp), color = colors.accent, strokeWidth = 2.dp)
                                        }
                                        i == cells - 1 -> Box {
                                            Box(
                                                Modifier.aspectRatio(1f).clip(Squircle(16.dp)).background(colors.panel).clickable { adding = true },
                                                contentAlignment = Alignment.Center,
                                            ) { Icon(Ico.Add, "Add more", Modifier.size(28.dp), tint = colors.accent) }
                                            AddMenu(adding, { adding = false }, addWays, NEW_ADD_WAYS)
                                        }
                                    }
                                }
                            }
                        }
                        if (list.isNotEmpty()) Text(
                            "${if (list.size == 1) "1 item" else "${list.size.grouped()} items"} · ${bytes(list.sumOf { it.size })}",
                            Modifier.padding(start = 4.dp, bottom = 2.dp), fontSize = 12.5.sp, color = colors.muted,
                        )
                    }
                }
            }
        }
        Column(Modifier.fillMaxWidth().background(colors.panel).padding(horizontal = 16.dp).padding(top = 8.dp, bottom = 12.dp).navigationBarsPadding()) {
            val now = minuteClock()
            val until = Shares.EXPIRY_MS[lasts]
            val line = when {
                reading != null -> "Reading the files…"
                !ready -> "Add a note or something to share"
                else -> until?.let { endsAt(now + it, now).replaceFirstChar(Char::uppercase) } ?: "Lasts until you stop it"
            }
            Crossfade(line, label = "summary") {
                Text(it, Modifier.fillMaxWidth().padding(bottom = 10.dp), fontSize = 13.sp, color = colors.muted, textAlign = TextAlign.Center, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            CreateButton(
                when { creating -> "Making the link…"; list.isEmpty() -> "Create link"; list.size == 1 -> "Create link · 1 item"; else -> "Create link · ${list.size.grouped()} items" },
                enabled = !creating && reading == null && ready,
            ) { create() }
        }
    }
    viewing?.let { PickedViewer(list, it) { viewing = null } }
    preview?.let { (n, u, k) -> FilePreview(n, u, k, onSave = null) { preview = null } }
    pdf?.let { (name, uri) ->
        val file by produceState<java.io.File?>(null, name, uri) { value = runCatching { cacheCopy(context, uri, name) }.getOrNull() }
        PdfReader(name, file) { pdf = null }
    }
    listening?.let { p ->
        androidx.compose.runtime.CompositionLocalProvider(LocalPlayer provides player) {
            AudioScreen(
                io.github.engineerdilnawaz.landrop.core.Message("pick:" + p.uri, "", "", "You", System.currentTimeMillis(), null, null, delivered = true),
                Attach.Audio(p.name, p.seconds, p.size, p.uri),
            ) { player.stop(); listening = null }
        }
    }
    if (recording) VoiceNoteScreen(onDone = { got -> recording = false; got?.let { addFile(it, "Couldn't add the voice note") } })
    if (pasting) PasteSheet(node, onDismiss = { pasting = false },
        onText = { t -> pasting = false; text = (if (text.isBlank()) t else text.trimEnd() + "\n" + t).take(MAX_TEXT_LENGTH) },
        onPicture = { f -> pasting = false; addFile(f, "Couldn't add that picture") })
    if (noting) NoteSheet(query(node, "") { node.selfName() }, onDismiss = { noting = false }) { body, name -> addNote(body, name) }
    }
}

/** A note to add to the link as a file: an optional name (this phone's when left empty) and the words; many, one at a time. */
@Composable
private fun NoteSheet(deviceName: String, onDismiss: () -> Unit, onAdd: (String, String) -> Unit) {
    var name by remember { mutableStateOf("") }
    var body by remember { mutableStateOf("") }
    Sheet(onDismiss, "Add a note", subtitle = "Text, JSON or code, shared as a file") {
        Column(Modifier.fillMaxWidth().padding(horizontal = 24.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Box(Modifier.fillMaxWidth().clip(Squircle(16.dp)).background(colors.field).padding(horizontal = 16.dp, vertical = 13.dp)) {
                if (name.isEmpty()) Text(deviceName.ifBlank { "Name" }, fontSize = 15.sp, color = colors.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                BasicTextField(
                    name, { name = it.take(120) }, Modifier.fillMaxWidth(), singleLine = true,
                    textStyle = TextStyle(color = colors.foreground, fontSize = 15.sp), cursorBrush = SolidColor(colors.accent),
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
                )
            }
            Box(Modifier.fillMaxWidth().heightIn(min = 200.dp, max = 320.dp).clip(Squircle(16.dp)).background(colors.field).padding(horizontal = 16.dp, vertical = 14.dp)) {
                if (body.isEmpty()) Text("Write or paste the note", fontSize = 15.sp, lineHeight = 21.sp, color = colors.muted)
                BasicTextField(
                    body, { body = it.take(MAX_TEXT_LENGTH) }, Modifier.fillMaxWidth().heightIn(min = 172.dp),
                    textStyle = TextStyle(color = colors.foreground, fontSize = 15.sp, lineHeight = 21.sp), cursorBrush = SolidColor(colors.accent),
                )
            }
        }
        SheetButtons("Add note", enabled = body.isNotBlank(), cancel = "Done", onCancel = onDismiss) {
            onAdd(body, name)
            name = ""; body = ""
        }
    }
}

/** The note in its own box: a few lines to begin with, growing to eight, then scrolling; the Clipboard at its top corner. */
@Composable
private fun NoteField(value: String, onChange: (String) -> Unit, onClipboard: () -> Unit) {
    Box(Modifier.fillMaxWidth().clip(Squircle(22.dp)).background(colors.field)) {
        Box(Modifier.fillMaxWidth().heightIn(min = 112.dp).padding(start = 16.dp, top = 14.dp, end = 52.dp, bottom = 14.dp)) {
            if (value.isEmpty()) Text("Write a note… (optional)", fontSize = 15.sp, lineHeight = 21.sp, color = colors.muted)
            BasicTextField(
                value, onChange, Modifier.fillMaxWidth(),
                textStyle = TextStyle(color = colors.foreground, fontSize = 15.sp, lineHeight = 21.sp),
                cursorBrush = SolidColor(colors.accent), maxLines = 8,
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
            )
        }
        Box(
            Modifier.align(Alignment.TopEnd).padding(6.dp).size(40.dp).clip(CircleShape).clickable(onClick = onClipboard),
            contentAlignment = Alignment.Center,
        ) { Icon(Ico.Clipboard, "Paste from Clipboard", Modifier.size(21.dp), tint = colors.accent) }
    }
}

/**
 * The Clipboard's Copied list, newest first, to paste from: a text goes into the note, a picture joins what's shared.
 */
@Composable
private fun PasteSheet(node: Node, onDismiss: () -> Unit, onText: (String) -> Unit, onPicture: (java.io.File) -> Unit, picturesOnly: Boolean = false) {
    val context = androidx.compose.ui.platform.LocalContext.current
    val copied = query(node, null as List<io.github.engineerdilnawaz.landrop.core.Copied>?) { node.store.copied() }
    // A live link's note can't change: only pictures can be added to it.
    Sheet(onDismiss, "Paste from Clipboard", subtitle = if (picturesOnly) "Pictures you copied join what's shared" else "Words go in the note, pictures join what's shared") {
        val items = copied.orEmpty().filter { !picturesOnly || it.image != null }.sortedByDescending { it.at }.take(30)
        if (copied != null && items.isEmpty()) Text(
            if (picturesOnly) "No pictures copied yet. Pictures you copy show here." else "Nothing copied yet. What you copy shows here.",
            Modifier.fillMaxWidth().padding(24.dp), fontSize = 14.sp, color = colors.muted, textAlign = TextAlign.Center,
        )
        LazyColumn(Modifier.heightIn(max = 440.dp)) {
            items(items, key = { it.id }) { c ->
                val picture = c.image?.let { java.io.File(io.github.engineerdilnawaz.landrop.core.copiedDir(context), it) }
                Row(
                    Modifier.fillMaxWidth().clickable { if (picture != null) onPicture(picture) else onText(c.text) }.padding(horizontal = 24.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    if (picture != null) Box(Modifier.size(52.dp).clip(Squircle(12.dp)).background(colors.field)) {
                        rememberThumbnail(android.net.Uri.fromFile(picture).toString(), 200)?.let {
                            androidx.compose.foundation.Image(it, null, Modifier.matchParentSize(), contentScale = androidx.compose.ui.layout.ContentScale.Crop)
                        }
                    } else Box(Modifier.size(52.dp).clip(Squircle(12.dp)).background(colors.chipOn), contentAlignment = Alignment.Center) {
                        Icon(Ico.Paste, null, Modifier.size(22.dp), tint = colors.chipOnInk)
                    }
                    Spacer(Modifier.width(14.dp))
                    Column(Modifier.weight(1f)) {
                        Text(if (picture != null) "Picture" else c.text.trim(), fontSize = 14.5.sp, color = colors.foreground, maxLines = 2, overflow = TextOverflow.Ellipsis)
                        Text(ago(c.at), fontSize = 12.sp, color = colors.muted)
                    }
                }
            }
        }
    }
}

/** The ways to add something, as one list: the + tile's menu and, before anything's picked, the big box's own choices. */
private val ADD_WAYS = listOf("Photos & videos" to "From your gallery", "Camera" to "Take a photo now", "Files" to "Any kind of file", "Voice note" to "Record it now")

/** Adding to a live link: the same ways, and the Clipboard's pictures (the form pastes them from its note's corner). */
private val LIVE_ADD_WAYS = ADD_WAYS + ("Clipboard" to "A picture you copied")

/** A new link's: the same ways, and a note written here, added as a file. */
private val NEW_ADD_WAYS = ADD_WAYS + ("Notes" to "Text, JSON or code")

@Composable
private fun addIcon(way: String) = when (way) {
    "Photos & videos" -> Ico.Gallery; "Camera" -> Ico.Camera; "Files" -> Ico.Folder; "Voice note" -> Ico.Mic; "Notes" -> Ico.Document; else -> Ico.Paste
}

/**
 * A menu here is deep graphite with light words in both themes: flat, so its fill alone sets it apart from the page and
 * the boxes under it; a lighter graphite in the dark theme, so it still stands off a dark page. White on it is 10:1 or
 * more, its grey hints 5:1, the mint tick 7:1.
 */
private val menuFill @Composable get() = if (colors.dark) Color(0xFF34414A) else Color(0xFF1E272D)
private val menuInk = Color(0xFFF4F7F8)
private val menuMuted = Color(0xFFA9B4BB)
private val menuMint = Color(0xFF5EEAB0)

/**
 * Nothing picked yet: the ways to add, two by two, each its icon centred over its name and where from; an odd last one
 * takes the whole last row, a little shorter.
 */
@Composable
private fun AddChoices(actions: List<() -> Unit>, ways: List<Pair<String, String>>) {
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        for (r in 0 until (ways.size + 1) / 2) Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            for (i in (r * 2) until minOf(r * 2 + 2, ways.size)) {
                val alone = i == ways.lastIndex && ways.size % 2 == 1
                Column(
                    Modifier.weight(1f).height(if (alone) 120.dp else 148.dp).clip(Squircle(18.dp)).background(colors.panel).clickable { runCatching { actions[i]() } },
                    horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center,
                ) {
                    Box(Modifier.size(52.dp).clip(Squircle(16.dp)).background(colors.chipOn), contentAlignment = Alignment.Center) {
                        Icon(addIcon(ways[i].first), null, Modifier.size(26.dp), tint = colors.chipOnInk)
                    }
                    Spacer(Modifier.height(10.dp))
                    Text(ways[i].first, fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground)
                    Text(ways[i].second, fontSize = 12.sp, color = colors.muted, textAlign = TextAlign.Center, modifier = Modifier.padding(horizontal = 8.dp))
                }
            }
        }
    }
}

/** The + tile's menu: the ways to add, each with a line saying where from. */
@Composable
private fun AddMenu(open: Boolean, onDismiss: () -> Unit, actions: List<() -> Unit>, ways: List<Pair<String, String>> = ADD_WAYS) {
    androidx.compose.material3.DropdownMenu(
        open, onDismiss, shape = Squircle(20.dp), containerColor = menuFill, tonalElevation = 0.dp, shadowElevation = 0.dp,
    ) {
        for ((i, way) in ways.withIndex()) MenuRow(addIcon(way.first), way.first, way.second, false) { onDismiss(); runCatching { actions[i]() } }
    }
}

/** One row of a menu here: an icon on the accent's tint, words and a line under them, a tick when it's the one chosen. */
@Composable
private fun MenuRow(icon: ImageVector?, title: String, hint: String?, chosen: Boolean, onClick: () -> Unit) {
    Row(Modifier.widthIn(min = 220.dp).clickable(onClick = onClick).padding(horizontal = 14.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
        if (icon != null) {
            Box(Modifier.size(32.dp).clip(Squircle(10.dp)).background(Color.White.copy(alpha = 0.08f)), contentAlignment = Alignment.Center) {
                Icon(icon, null, Modifier.size(17.dp), tint = menuMint)
            }
            Spacer(Modifier.width(12.dp))
        }
        Column(Modifier.weight(1f)) {
            Text(title, fontSize = 14.5.sp, fontWeight = if (chosen) FontWeight.SemiBold else FontWeight.Normal, color = menuInk)
            if (hint != null) Text(hint, fontSize = 12.sp, color = menuMuted)
        }
        if (chosen) {
            Spacer(Modifier.width(12.dp))
            Icon(Ico.Tick, "Chosen", Modifier.size(18.dp), tint = menuMint)
        }
    }
}

/** A choice as a small pill ("Anyone ▾", "24 hours ▾") that drops its options below it. */
@Composable
private fun MenuPill(icon: ImageVector, label: String, options: List<Triple<String, String?, Boolean>>, modifier: Modifier = Modifier, onPick: (Int) -> Unit) {
    var open by remember { mutableStateOf(false) }
    Box(modifier) {
        Row(
            Modifier.fillMaxWidth().height(40.dp).clip(Pill).background(colors.field).clickable { open = true }.padding(start = 12.dp, end = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(icon, null, Modifier.size(17.dp), tint = colors.accent)
            Spacer(Modifier.width(7.dp))
            // Half the row each, whatever is chosen: a long choice ends in "…" rather than pushing the other.
            Text(label, Modifier.weight(1f), fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Spacer(Modifier.width(4.dp))
            Icon(Ico.ArrowDown, null, Modifier.size(14.dp), tint = colors.muted)
        }
        androidx.compose.material3.DropdownMenu(
            open, { open = false }, shape = Squircle(20.dp), containerColor = menuFill, tonalElevation = 0.dp, shadowElevation = 0.dp,
        ) {
            for ((i, o) in options.withIndex()) MenuRow(null, o.first, o.second, o.third) { open = false; onPick(i) }
        }
    }
}

/** One picked thing in the box: the chats' picked tile (its picture or type, and ✕); a voice note or song as play and a wave; with its length. */
@Composable
private fun ShareTile(p: Picked, onOpen: () -> Unit, onRemove: () -> Unit) {
    Box {
        if (p.audio) Box(Modifier.aspectRatio(1f).clip(Squircle(16.dp)).background(colors.chipOn).clickable(onClick = onOpen), contentAlignment = Alignment.Center) {
            // A voice note or song: play on the accent and a little wave; a tap opens the app's player.
            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                Box(Modifier.size(32.dp).clip(CircleShape).background(colors.accentFill), contentAlignment = Alignment.Center) {
                    Icon(Ico.PlayBold, "Play ${p.name}", Modifier.size(14.dp), tint = Color.White)
                }
                Spacer(Modifier.height(6.dp))
                Wave(colors.chipOnInk.copy(alpha = 0.6f), listOf(0.35f, 0.7f, 1f, 0.55f, 0.85f, 0.45f, 0.75f, 0.4f), Modifier.size(38.dp, 16.dp), 2.5.dp)
            }
            Box(
                Modifier.align(Alignment.TopEnd).padding(6.dp).size(26.dp).clip(CircleShape).background(Color.Black.copy(alpha = 0.55f)).clickable(onClick = onRemove),
                contentAlignment = Alignment.Center,
            ) { Icon(Ico.Close, "Remove ${p.name}", Modifier.size(14.dp), tint = Color.White) }
        } else PickedTile(p, mark = null, onRemove = onRemove, onTap = onOpen, onLong = {})
        if ((p.audio || p.video) && p.seconds > 0) Text(
            clock(p.seconds),
            // White on a dark wash: 4.5:1 over even a white picture.
            Modifier.align(Alignment.BottomStart).padding(5.dp).clip(Pill).background(Color.Black.copy(alpha = 0.55f)).padding(horizontal = 6.dp, vertical = 1.dp),
            fontSize = 11.sp, fontWeight = FontWeight.SemiBold, color = Color.White,
        )
    }
}

/** Bars of a sound, centred on a line, [width] each; `bars` 0 to 1. */
@Composable
private fun Wave(ink: Color, bars: List<Float>, modifier: Modifier, width: Dp, slots: Int = bars.size) {
    Canvas(modifier) {
        val w = width.toPx()
        val step = size.width / slots
        for ((i, b) in bars.withIndex()) {
            val h = (size.height * b).coerceAtMost(size.height)
            drawRoundRect(ink, Offset(i * step, (size.height - h) / 2), androidx.compose.ui.geometry.Size(w, h), androidx.compose.ui.geometry.CornerRadius(w / 2))
        }
    }
}

/**
 * A voice note for the link, on the audio player's own page. Recording, it glows red: its time, a live wave, the big
 * button pausing and resuming, and Listen at its right. Listening opens the recording in the audio player itself, a mic
 * at its right to record more onto the end. Add to link sits at the header's right throughout; close throws it away.
 * Each stretch is its own file (the chats' recorder: AAC in an .m4a), joined into one when listened to or added.
 * [onDone] gets the file, or null when it was thrown away or too short.
 */
@Composable
private fun VoiceNoteScreen(onDone: (java.io.File?) -> Unit) {
    val context = androidx.compose.ui.platform.LocalContext.current
    val toaster = LocalToaster.current
    val scope = rememberCoroutineScope()
    val recorder = remember { VoiceRecorder(context) }
    /** A stretch is being recorded (perhaps paused). */
    var live by remember { mutableStateOf(false) }
    var paused by remember { mutableStateOf(false) }
    /** The stretches kept so far, in order, and how long they are in all. */
    val parts = remember { mutableListOf<java.io.File>() }
    var partsMs by remember { mutableStateOf(0L) }
    /** Its loudness every 90 ms while recording. */
    val levels = remember { mutableStateListOf<Float>() }
    var elapsed by remember { mutableStateOf(0L) }
    /** Listening: everything so far as one file. */
    var heard by remember { mutableStateOf<java.io.File?>(null) }
    var joining by remember { mutableStateOf(false) }
    val player = rememberPlayer()

    fun begin() {
        if (recorder.start()) { live = true; paused = false }
        else { toaster.show("Couldn't start recording", alert = true); if (parts.isEmpty()) onDone(null) }
    }
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted) begin() else { toaster.show("Allow the microphone in Settings to record here", alert = true); onDone(null) }
    }
    LaunchedEffect(Unit) {
        if (androidx.core.content.ContextCompat.checkSelfPermission(context, android.Manifest.permission.RECORD_AUDIO) == android.content.pm.PackageManager.PERMISSION_GRANTED) begin()
        else ask.launch(android.Manifest.permission.RECORD_AUDIO)
    }
    LaunchedEffect(live, paused) {
        while (live && !paused) {
            elapsed = partsMs + recorder.elapsed
            levels += recorder.level()
            delay(90)
        }
    }
    DisposableEffect(Unit) { onDispose { recorder.cancel() } }

    /** Ends the stretch being recorded, kept unless it's too short. */
    fun endPart() {
        if (!live) return
        recorder.stop()?.let { (f, ms) -> parts += f; partsMs += ms }
        live = false; paused = false; elapsed = partsMs
    }
    /** Everything as one file: a single stretch as it is, else the stretches joined under the first one's name. */
    suspend fun whole(): java.io.File? = withContext(Dispatchers.IO) {
        if (parts.size <= 1) return@withContext parts.firstOrNull()
        val first = parts[0]
        val out = java.io.File(first.parentFile, "joining " + first.name)
        if (!joinVoice(parts, out)) return@withContext null
        parts.forEach { it.delete() }
        if (!out.renameTo(first)) return@withContext null
        parts.clear(); parts += first
        first
    }
    /** Gathers it into one file, then [then] with it. */
    fun gather(then: (java.io.File) -> Unit) {
        if (joining) return
        player.stop()
        endPart()
        if (parts.isEmpty()) { toaster.show("Too short to keep", alert = true); begin(); return }
        joining = true
        scope.launch {
            val f = whole()
            joining = false
            if (f == null) toaster.show("Couldn't put the voice note together", alert = true) else then(f)
        }
    }
    fun discard() { player.stop(); recorder.cancel(); parts.forEach { it.delete() }; onDone(null) }
    val add: @Composable () -> Unit = {
        val can = !joining && (parts.isNotEmpty() || elapsed >= 1000)
        Text(
            "Add to link",
            Modifier.padding(end = 8.dp).clip(Pill).clickable(enabled = can) { gather { onDone(it) } }.padding(horizontal = 14.dp, vertical = 10.dp),
            fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = colors.accent.copy(alpha = if (can) 1f else 0.4f),
        )
    }

    val f = heard
    if (f != null) androidx.compose.runtime.CompositionLocalProvider(LocalPlayer provides player) {
        // The same file grows each time more is recorded: its length in the id, so the player starts afresh.
        AudioScreen(
            io.github.engineerdilnawaz.landrop.core.Message("voice:${f.path}:$partsMs", "", "", "Voice note", System.currentTimeMillis(), null, null, delivered = true),
            Attach.Audio(f.name, ((partsMs + 500) / 1000).toInt(), f.length(), android.net.Uri.fromFile(f).toString()),
            onDismiss = ::discard, action = add,
            extra = {
                Box(
                    Modifier.size(52.dp).clip(CircleShape).background(Color(0xFFEF4444)).clickable { player.stop(); heard = null; begin() },
                    contentAlignment = Alignment.Center,
                ) { Icon(Ico.Mic, "Record more", Modifier.size(24.dp), tint = Color.White) }
            },
        )
    } else {
        val red = Color(0xFFEF4444)
        val recording = live && !paused
        AudioFrame(
            red, Color(0xFFDB2777), recording, ::discard,
            "New voice note", when { recording -> "Recording"; live -> "Paused"; else -> "Starting…" },
            longClock((elapsed / 1000).toInt()), if (paused) "Paused · tap play to listen" else "Recording",
            action = add,
            cover = {
                Wave("voice", 1f, recording, Color.White.copy(alpha = 0.9f), Color.White, Modifier.fillMaxWidth(0.6f).height(72.dp), count = 18)
                Row(Modifier.align(Alignment.BottomStart).padding(20.dp), verticalAlignment = Alignment.CenterVertically) {
                    val blink = rememberInfiniteTransition(label = "rec").animateFloat(1f, 0.25f, infiniteRepeatable(tween(600), RepeatMode.Reverse), label = "dot")
                    Box(Modifier.size(8.dp).graphicsLayer { alpha = if (recording) blink.value else 1f }.clip(CircleShape).background(Color.White))
                    Spacer(Modifier.width(6.dp))
                    Text("REC", fontSize = 14.sp, fontWeight = FontWeight.Bold, color = Color.White.copy(alpha = 0.85f))
                }
            },
        ) {
            // The live wave: the newest at the right, running in from it.
            val slots = 56
            val shown = levels.takeLast(slots).map { 0.08f + 0.92f * it }
            Wave(
                if (recording) red else colors.foreground.copy(alpha = 0.3f), shown,
                Modifier.fillMaxWidth().height(56.dp).graphicsLayer { translationX = (slots - shown.size) * size.width / slots },
                3.dp, slots = slots,
            )
            Spacer(Modifier.height(8.dp))
            Row {
                Text(longClock((elapsed / 1000).toInt()), fontSize = 13.sp, color = colors.muted)
            }
            Spacer(Modifier.height(20.dp))
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Spacer(Modifier.width(64.dp))
                Spacer(Modifier.weight(1f))
                Box(
                    Modifier.size(72.dp).clip(CircleShape).background(red).clickable(enabled = live) {
                        if (paused) recorder.resume() else { recorder.pause(); elapsed = partsMs + recorder.elapsed }
                        paused = recorder.paused
                    },
                    contentAlignment = Alignment.Center,
                ) { Icon(if (paused) Ico.Mic else Ico.PauseBold, if (paused) "Resume recording" else "Pause recording", Modifier.size(30.dp), tint = Color.White) }
                Spacer(Modifier.weight(1f))
                val canListen = !joining && (parts.isNotEmpty() || elapsed >= 1000)
                Box(Modifier.width(64.dp), contentAlignment = Alignment.CenterEnd) {
                    Box(
                        Modifier.size(52.dp).alpha(if (canListen) 1f else 0.4f).clip(CircleShape).background(colors.chipOn).clickable(enabled = canListen) { gather { heard = it } },
                        contentAlignment = Alignment.Center,
                    ) { Icon(Ico.PlayBold, "Listen", Modifier.size(20.dp), tint = colors.chipOnInk) }
                }
            }
        }
    }
}

/** [BigButton] with the link mark before its words. */
@Composable
private fun CreateButton(text: String, enabled: Boolean, onClick: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().height(56.dp).alpha(if (enabled) 1f else 0.4f).clip(Squircle(18.dp)).background(colors.accentFill).clickable(enabled = enabled, onClick = onClick),
        horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(Ico.Link, null, Modifier.size(20.dp), tint = Color.White)
        Spacer(Modifier.width(8.dp))
        Text(text, color = Color.White, fontSize = 16.sp, fontWeight = FontWeight.SemiBold)
    }
}

// ── A link's page ──────────────────────────────────────────────────────────────────────────────────────────────────

/** What a browser runs on, from its user agent: "iPhone", "Android", "Mac", "Windows", else "Browser". */
private fun deviceOf(ua: String) = Shares.deviceName(ua)

/** A link's title on its page: its note's first line, else what it holds ("43 files"); never one file's name. */
internal fun pageTitle(share: Share): String =
    share.text.lineSequence().firstOrNull { it.isNotBlank() }?.trim()?.take(120)
        ?: if (share.fileCount == 1) "1 file" else "${share.fileCount.grouped()} files"

/** What a link holds, by kind: "20 photos, 2 videos, 21 files". */
private fun kinds(files: List<ShareFile>): String {
    val photos = files.count { it.mime.startsWith("image/") }
    val videos = files.count { it.mime.startsWith("video/") }
    val others = files.size - photos - videos
    return listOf(photos to "photo", videos to "video", others to "file").filter { it.first > 0 }
        .joinToString(", ") { (n, w) -> if (n == 1) "1 $w" else "${n.grouped()} ${w}s" }
}

private val ShareFile.media get() = mime.startsWith("image/") || mime.startsWith("video/")

/** A link's file as the form's picked item, so it opens in the same viewers. */
private fun ShareFile.picked() = Picked(uri, name, size, mime, ratio ?: (4f / 3f), seconds ?: 0)

/** The page's filter: everything, photos and videos, or the other files. */
private enum class LinkFilter(val label: String) { All("All"), Media("Photos & videos"), Files("Files") }

/**
 * A link's page, as the viewer's page but with the owner's controls: its state and end, its title (the note's first
 * line) and what it holds; the link with Copy link, Share and the QR code (in a sheet); who can open it and how long it
 * lasts, changed in place; anyone waiting (Allow / Reject) and who opened it; Stop link. Then its files, filtered and as
 * a grid or a list, each opening in the app's own viewers, each removable from the list's ⋯ or a long press on its
 * tile, and on a live link an Add tile (or Add files row) to put more in. An ended link offers Use again (a new link)
 * and Delete in place of the controls.
 */
@Composable
fun ShareDetailScreen(node: Node, go: Go, id: String) {
    val context = androidx.compose.ui.platform.LocalContext.current
    val toaster = LocalToaster.current
    val share = query(node, null as Share?, id) { node.store.share(id) }
    val requests = query(node, emptyList<ShareRequest>(), id) { node.store.shareRequests(id) }
    val viewers = query(node, emptyList<ShareViewer>(), id) { node.store.shareViewers(id) }
    val layout = query(node, null as String?) { node.store.setting("share_items_view") }
    val now = minuteClock()
    var offline by remember { mutableStateOf(false) }
    var onHotspot by remember { mutableStateOf(false) }
    var showQr by remember { mutableStateOf(false) }
    var stopping by remember { mutableStateOf(false) }
    var deleting by remember { mutableStateOf(false) }
    var reusing by remember { mutableStateOf(false) }
    var removing by remember { mutableStateOf<ShareFile?>(null) }
    var filter by remember { mutableStateOf(LinkFilter.All) }
    var everyone by remember { mutableStateOf(false) }
    var viewing by remember { mutableStateOf<Int?>(null) }
    var preview by remember { mutableStateOf<Triple<String, String, Preview>?>(null) }
    var pdf by remember { mutableStateOf<Pair<String, String>?>(null) }
    var listening by remember { mutableStateOf<Picked?>(null) }
    // Adding to a live link: its menu open, how many are being read or put in (their places spin), recording, pasting.
    var addOpen by remember { mutableStateOf(false) }
    var addBusy by remember { mutableStateOf<Int?>(null) }
    var addReading by remember { mutableStateOf<Int?>(null) }
    var recording by remember { mutableStateOf(false) }
    var pasting by remember { mutableStateOf(false) }
    val player = rememberPlayer()
    val seen = remember { mutableSetOf<String>() }
    val wifi = remember { node.address() }
    /** Picked, taken, recorded or pasted for this live link: put in where they are (one made here kept first), as at creation. */
    fun addPicked(got: List<Picked>) {
        val have = share?.files.orEmpty().map { it.uri }.toSet()
        val fresh = got.distinctBy { it.uri }.filter { it.uri !in have }
        if (fresh.isEmpty()) { addBusy = null; if (got.isNotEmpty()) toaster.show("Already in the link"); return }
        addBusy = fresh.size
        node.scope.launch {
            val done = runCatching {
                val files = fresh.map { p ->
                    ShareFile(
                        PairCrypto.b64(GuestCrypto.random(12)), p.name, p.size, p.mime.take(255),
                        ratio = p.ratio.takeIf { p.picture && it in 0.1f..10f },
                        seconds = p.seconds.takeIf { (p.video || p.audio) && it > 0 },
                        uri = withContext(Dispatchers.IO) { Shares.keepMade(context, p.uri, p.name) },
                    )
                }
                node.shares.addFiles(id, files)
            }
            withContext(Dispatchers.Main) {
                addBusy = null
                done.onSuccess { toaster.show(if (fresh.size == 1) "Added to the link" else "${fresh.size.grouped()} added to the link") }
                    .onFailure { toaster.show((it as? IllegalStateException)?.message ?: "Couldn't add them", alert = true) }
            }
        }
    }
    val pickers = rememberPickers(onPicked = ::addPicked, onFail = { toaster.show(it, alert = true) }, onReading = { addReading = it })
    val scope = rememberCoroutineScope()
    /** One of this app's own files (a voice note, a Clipboard picture) added like a pick. */
    fun addOwn(f: java.io.File, failed: String) = scope.launch {
        val uri = androidx.core.content.FileProvider.getUriForFile(context, "${context.packageName}.files", f)
        withContext(Dispatchers.IO) { describeFile(context, uri) }?.let { addPicked(listOf(it)) } ?: toaster.show(failed, alert = true)
    }
    val addWays = listOf(pickers.gallery, pickers.photo, pickers.files, { recording = true }, { pasting = true })
    val hotspot = remember { node.hotspotUrl() }
    Box(Modifier.fillMaxSize().background(colors.panel)) {
        val s = share
        if (s == null) {
            Header("", back = { go.back() })
            return@Box
        }
        val live = Shares.live(s, now)
        // The link names a private one (`m=p`, the page asks a name), so it's made again when that changes.
        val link = if (live) remember(s.id, s.isPrivate, offline, onHotspot) { node.shares.link(s, onHotspot, offline) } else null
        val copy = { l: String ->
            io.github.engineerdilnawaz.landrop.core.copyText(context, l, "AirVite share link")
            toaster.show("Link copied")
        }
        val waiting = if (s.isPrivate) requests.filter { it.state == Shares.PENDING } else emptyList()
        val mediaCount = s.files.count { it.media }
        val filesCount = s.files.size - mediaCount
        // Both kinds there: the chips; one kind only: All is all there is.
        val chips = mediaCount > 0 && filesCount > 0
        val chosen = if (chips) filter else LinkFilter.All
        val shown = remember(s.files, chosen) {
            when (chosen) { LinkFilter.All -> s.files; LinkFilter.Media -> s.files.filter { it.media }; LinkFilter.Files -> s.files.filterNot { it.media } }
        }
        val picked = remember(shown) { shown.map { it.picked() } }
        // Grid when it's mostly photos and videos, until the owner picks; the pick is kept for every link.
        val grid = layout?.let { it == "grid" } ?: (mediaCount * 2 >= s.files.size)
        val removable = live && Shares.canRemove(s)
        fun open(i: Int) {
            if (picked.getOrNull(i)?.audio == true) { listening = picked[i]; return }
            openPicked(context, picked, i, onFail = { toaster.show(it, alert = true) },
                preview = { p, kind -> if (kind == Preview.Pdf) pdf = p.name to p.uri else preview = Triple(p.name, p.uri, kind) }) { viewing = i }
        }
        fun useAgain() {
            if (reusing) return
            reusing = true
            node.scope.launch {
                val made = runCatching { node.shares.again(s.id) }
                withContext(Dispatchers.Main) {
                    reusing = false
                    made.onSuccess { go.back(); go.share(it.id) }
                        .onFailure { toaster.show((it as? IllegalStateException)?.message ?: "Couldn't make the link", alert = true) }
                }
            }
        }
        Column(Modifier.fillMaxSize()) {
            Header("", back = { go.back() })
            LazyColumn(Modifier.weight(1f), contentPadding = PaddingValues(bottom = 24.dp)) {
                item(key = "head") {
                    Column(Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, bottom = 12.dp)) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            StatusPill(statusOf(s, now), live)
                            if (live) {
                                Spacer(Modifier.width(10.dp))
                                Text((Shares.endsIn(s.until, now) ?: "until you stop it").replaceFirstChar { it.uppercase() }, fontSize = 13.5.sp, color = colors.muted, maxLines = 1)
                            }
                        }
                        Spacer(Modifier.height(8.dp))
                        Text(pageTitle(s), fontSize = 19.sp, fontWeight = FontWeight.SemiBold, lineHeight = 24.sp, color = colors.foreground, maxLines = 3, overflow = TextOverflow.Ellipsis)
                        Spacer(Modifier.height(4.dp))
                        val line = listOfNotNull(
                            kinds(s.files).takeIf { it.isNotEmpty() },
                            bytes(s.files.sumOf { it.size }).takeIf { s.files.isNotEmpty() },
                            views(viewers.size),
                        ).joinToString(" · ")
                        Text(line, fontSize = 13.5.sp, color = colors.muted, maxLines = 2, overflow = TextOverflow.Ellipsis)
                        // The note in full, when there's more of it than the title.
                        if (s.text.isNotBlank() && s.text.trim() != pageTitle(s)) Text(
                            s.text.trim(), Modifier.padding(top = 12.dp).fillMaxWidth().clip(Squircle(18.dp)).background(colors.field).padding(horizontal = 16.dp, vertical = 12.dp),
                            fontSize = 15.sp, lineHeight = 21.sp, color = colors.foreground, maxLines = 8, overflow = TextOverflow.Ellipsis,
                        )
                    }
                }
                item(key = "link") {
                    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp)) {
                        when {
                            !live -> {
                                Text(
                                    if (s.stoppedAt != null) "This link was stopped. Nobody can open it any more." else "This link has expired. Nobody can open it any more.",
                                    Modifier.padding(bottom = 12.dp), fontSize = 14.sp, color = colors.muted,
                                )
                                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                    Row(
                                        Modifier.weight(1f).height(48.dp).alpha(if (reusing) 0.5f else 1f).clip(Pill).background(colors.accentFill).clickable(enabled = !reusing) { useAgain() },
                                        horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically,
                                    ) {
                                        Icon(Ico.Refresh, null, Modifier.size(18.dp), tint = Color.White)
                                        Spacer(Modifier.width(8.dp))
                                        Text(if (reusing) "Making the link…" else "Use again", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = Color.White, maxLines = 1)
                                    }
                                    Row(
                                        Modifier.height(48.dp).clip(Pill).background(colors.field).clickable { deleting = true }.padding(horizontal = 20.dp),
                                        horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically,
                                    ) {
                                        Icon(Ico.Trash, null, Modifier.size(18.dp), tint = colors.danger)
                                        Spacer(Modifier.width(8.dp))
                                        Text("Delete", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = colors.danger, maxLines = 1)
                                    }
                                }
                            }
                            link == null -> Text("Join a Wi-Fi first: people open the link over it.", fontSize = 14.sp, color = colors.muted)
                            else -> {
                                if (hotspot != null && wifi != null) {
                                    HotspotSwitch(onHotspot) { onHotspot = it }
                                    Spacer(Modifier.height(10.dp))
                                }
                                // The link on one line, Copy link filled at its end: the main thing to do here.
                                Row(
                                    Modifier.fillMaxWidth().height(48.dp).clip(Pill).background(colors.field).clickable { copy(link) }.padding(start = 16.dp, end = 5.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                ) {
                                    Text(link.substringAfter("://"), Modifier.weight(1f), fontSize = 13.5.sp, color = colors.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                    Spacer(Modifier.width(8.dp))
                                    Text(
                                        "Copy link", Modifier.clip(Pill).background(colors.accentFill).clickable { copy(link) }.padding(horizontal = 14.dp, vertical = 9.dp),
                                        fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = Color.White, maxLines = 1,
                                    )
                                }
                                Spacer(Modifier.height(10.dp))
                                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                    CodeAction(Ico.Share, "Share", Modifier) {
                                        runCatching {
                                            val send = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, link)
                                            context.startActivity(Intent.createChooser(send, "Share the link"))
                                        }.onFailure { toaster.show("Couldn’t share the link", alert = true) }
                                    }
                                    CodeAction(Ico.Scan, "QR code", Modifier) { showQr = true }
                                }
                            }
                        }
                    }
                }
                if (live) item(key = "access") {
                    LinkCard("General access") {
                        AccessRow(
                            if (s.isPrivate) Ico.Lock else Ico.Wifi,
                            if (s.isPrivate) "Only people you let in" else "Anyone on this Wi-Fi",
                            if (s.isPrivate) "You allow each person who asks" else "Anyone with the link can open it",
                            listOf(Triple("Anyone", "with the link on this Wi-Fi", !s.isPrivate), Triple("Only people I let in", "you allow each one", s.isPrivate)),
                        ) { i ->
                            val priv = i == 1
                            if (priv != s.isPrivate) {
                                node.shares.setPrivate(s.id, priv)
                                toaster.show(if (priv) "Only people you let in can open it now" else "Anyone with the link can open it now")
                            }
                        }
                        AccessRow(
                            Ico.Clock,
                            (Shares.endsIn(s.until, now) ?: "Lasts until you stop it").replaceFirstChar { it.uppercase() },
                            s.until?.let { endsAt(it, now).replaceFirstChar { c -> c.uppercase() } } ?: "No end time",
                            LASTS.map { (i, label) -> Triple(label, Shares.EXPIRY_MS[i]?.let { "from now" }, s.lasts == Shares.EXPIRY_MS[i]) },
                        ) { i ->
                            val lasts = Shares.EXPIRY_MS[LASTS[i].first]
                            node.shares.setLasts(s.id, lasts)
                            toaster.show(lasts?.let { endsAt(now + it, now).replaceFirstChar { c -> c.uppercase() } } ?: "Lasts until you stop it")
                        }
                    }
                }
                if (waiting.isNotEmpty()) item(key = "waiting") {
                    LinkCard("Waiting · ${waiting.size.grouped()}", Modifier.animateItem()) {
                        for (r in waiting) androidx.compose.runtime.key(r.who) {
                            Pop("w" + r.who, seen, Modifier) { _ ->
                                RequestRow(r) {
                                    ChipAction("Reject", danger = true) { node.shares.answer(s.id, r.who, false) }
                                    if (live) {
                                        Spacer(Modifier.width(6.dp))
                                        FilledAction("Allow") { node.shares.answer(s.id, r.who, true) }
                                    }
                                }
                            }
                        }
                    }
                }
                if (viewers.isNotEmpty()) item(key = "viewers") {
                    LinkCard("Opened by · ${viewers.size.grouped()}", Modifier.animateItem()) {
                        val few = if (everyone) viewers else viewers.take(5)
                        for (v in few) androidx.compose.runtime.key(v.who) { ViewerRow(v) }
                        if (viewers.size > few.size || everyone && viewers.size > 5) Text(
                            if (everyone) "Show fewer" else "Show all ${viewers.size.grouped()}",
                            Modifier.padding(top = 4.dp).clip(Pill).clickable { everyone = !everyone }.padding(horizontal = 8.dp, vertical = 8.dp),
                            fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = colors.chipOnInk,
                        )
                    }
                }
                if (live) item(key = "stop") {
                    Row(
                        Modifier.animateItem().fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp).height(48.dp).clip(Pill).background(colors.field).clickable { stopping = true },
                        horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Icon(Ico.LinkOff, null, Modifier.size(18.dp), tint = colors.danger)
                        Spacer(Modifier.width(8.dp))
                        Text("Stop link", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = colors.danger)
                    }
                }
                if (s.files.isNotEmpty()) item(key = "tools") {
                    Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 12.dp, top = 16.dp, bottom = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                        Row(Modifier.weight(1f).horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            if (chips) {
                                FilterChip("${LinkFilter.All.label} ${s.files.size.grouped()}", chosen == LinkFilter.All) { filter = LinkFilter.All }
                                FilterChip("${LinkFilter.Media.label} ${mediaCount.grouped()}", chosen == LinkFilter.Media) { filter = LinkFilter.Media }
                                FilterChip("${LinkFilter.Files.label} ${filesCount.grouped()}", chosen == LinkFilter.Files) { filter = LinkFilter.Files }
                            } else Text(
                                if (mediaCount > 0) "Photos & videos" else "Files", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground,
                            )
                        }
                        Spacer(Modifier.width(8.dp))
                        ViewToggle(grid) { wantGrid -> node.scope.launch { node.store.setSetting("share_items_view", if (wantGrid) "grid" else "list") } }
                    }
                }
                if (grid) {
                    // The files three to a row, and on a live link the Add tile after the last (spinning while it adds).
                    val cells = shown.size + if (live) 1 else 0
                    val rowCount = (cells + 2) / 3
                    items(rowCount, key = { r -> shown.getOrNull(r * 3)?.let { "g" + it.id } ?: "gadd" }) { r ->
                        Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 2.dp), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                            for (c in 0 until 3) {
                                val i = r * 3 + c
                                val f = shown.getOrNull(i)
                                when {
                                    f != null -> androidx.compose.runtime.key(f.id) {
                                        LinkTile(f, live, removable, Modifier.weight(1f), onOpen = { open(i) }) { removing = f }
                                    }
                                    i == shown.size && live -> Box(Modifier.weight(1f)) {
                                        AddTile(addBusy ?: addReading) { addOpen = true }
                                        AddMenu(addOpen, { addOpen = false }, addWays, LIVE_ADD_WAYS)
                                    }
                                    else -> Spacer(Modifier.weight(1f))
                                }
                            }
                        }
                    }
                } else {
                    items(shown.size, key = { i -> "l" + shown[i].id }) { i ->
                        LinkFileRow(shown[i], live, removable, Modifier.animateItem(), onOpen = { open(i) }) { removing = shown[i] }
                    }
                    if (live) item(key = "add") {
                        Box(Modifier.animateItem()) {
                            AddFilesRow(addBusy ?: addReading) { addOpen = true }
                            AddMenu(addOpen, { addOpen = false }, addWays, LIVE_ADD_WAYS)
                        }
                    }
                }
                item(key = "end") { Spacer(Modifier.navigationBarsPadding()) }
            }
        }
        if (showQr && link != null) Sheet({ showQr = false }) {
            QrSheet(link, pageTitle(s), offline, onOffline = { offline = it })
        }
        if (stopping) Sheet({ stopping = false }, "Stop this link?", "Anyone who has it open sees it stopped, and nobody can open it again. You can use it again as a new link, or delete it after.") {
            SheetButtons("Stop link", danger = true, onCancel = { stopping = false }) { stopping = false; node.shares.stop(s.id) }
        }
        if (deleting) Sheet({ deleting = false }, "Delete this link?", "It leaves your list. The files stay where they are on this phone.") {
            SheetButtons("Delete", danger = true, onCancel = { deleting = false }) { deleting = false; node.shares.delete(s.id); go.back() }
        }
        removing?.let { f ->
            Sheet({ removing = null }, "Remove from link?", "“${f.name}” stops showing for anyone with the link, at once. The file stays on this phone.") {
                SheetButtons("Remove", danger = true, onCancel = { removing = null }) {
                    removing = null
                    node.shares.removeFile(s.id, f.id)
                    toaster.show("Removed from the link")
                }
            }
        }
        viewing?.let { PickedViewer(picked, it) { viewing = null } }
        preview?.let { (n, u, k) -> FilePreview(n, u, k, onSave = null) { preview = null } }
        pdf?.let { (name, uri) ->
            val file by produceState<java.io.File?>(null, name, uri) { value = runCatching { cacheCopy(context, uri, name) }.getOrNull() }
            PdfReader(name, file) { pdf = null }
        }
        listening?.let { p ->
            androidx.compose.runtime.CompositionLocalProvider(LocalPlayer provides player) {
                AudioScreen(
                    io.github.engineerdilnawaz.landrop.core.Message("pick:" + p.uri, "", "", "You", System.currentTimeMillis(), null, null, delivered = true),
                    Attach.Audio(p.name, p.seconds, p.size, p.uri),
                ) { player.stop(); listening = null }
            }
        }
        if (recording) VoiceNoteScreen(onDone = { got -> recording = false; got?.let { addOwn(it, "Couldn't add the voice note") } })
        if (pasting) PasteSheet(node, onDismiss = { pasting = false }, onText = { pasting = false }, picturesOnly = true,
            onPicture = { f -> pasting = false; addOwn(f, "Couldn't add that picture") })
    }
}

/** A live link's Add tile at the end of its grid: + on the panel, as the form's; a spinner while files go in. */
@Composable
private fun AddTile(busy: Int?, onClick: () -> Unit) {
    Box(
        Modifier.fillMaxWidth().aspectRatio(1f).clip(Squircle(14.dp)).background(colors.field).clickable(enabled = busy == null, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        if (busy != null) androidx.compose.material3.CircularProgressIndicator(Modifier.size(20.dp), color = colors.accent, strokeWidth = 2.dp)
        else Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Icon(Ico.Add, null, Modifier.size(28.dp), tint = colors.accent)
            Spacer(Modifier.height(4.dp))
            Text("Add", fontSize = 12.5.sp, fontWeight = FontWeight.SemiBold, color = colors.chipOnInk)
        }
    }
}

/** A live link's Add files row at the end of its list, laid out as a file's row: + where the picture goes. */
@Composable
private fun AddFilesRow(busy: Int?, onClick: () -> Unit) {
    Row(Modifier.fillMaxWidth().clickable(enabled = busy == null, onClick = onClick).padding(start = 16.dp, end = 8.dp, top = 6.dp, bottom = 6.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(48.dp).clip(Squircle(12.dp)).background(colors.chipOn), contentAlignment = Alignment.Center) {
            if (busy != null) androidx.compose.material3.CircularProgressIndicator(Modifier.size(20.dp), color = colors.chipOnInk, strokeWidth = 2.dp)
            else Icon(Ico.Add, null, Modifier.size(24.dp), tint = colors.chipOnInk)
        }
        Spacer(Modifier.width(14.dp))
        Column(Modifier.weight(1f)) {
            Text(if (busy != null) "Adding…" else "Add files", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = colors.chipOnInk, maxLines = 1)
            Text(when { busy == null -> "Photos, videos, files and more"; busy <= 1 -> "1 item"; else -> "${busy.grouped()} items" }, fontSize = 13.sp, color = colors.muted, maxLines = 1)
        }
    }
}

/** ⋯'s menu for one of a live link's files, from its list row or a long press on its grid tile: Remove from link. */
@Composable
private fun RemoveMenu(open: Boolean, onDismiss: () -> Unit, removable: Boolean, onRemove: () -> Unit) {
    androidx.compose.material3.DropdownMenu(
        open, onDismiss, shape = Squircle(20.dp), containerColor = menuFill, tonalElevation = 0.dp, shadowElevation = 0.dp,
    ) {
        // The last file of a link without a note stays: a link keeps something to show.
        MenuRow(Ico.Trash, "Remove from link", if (removable) "It stops showing at once" else "A link keeps its last file without a note", false) {
            onDismiss()
            if (removable) onRemove()
        }
    }
}

/** A card on a link's page: its heading in small capitals, then its rows. */
@Composable
private fun LinkCard(title: String, modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    Column(modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp).clip(Squircle(20.dp)).background(colors.field).padding(start = 16.dp, end = 12.dp, top = 14.dp, bottom = 8.dp)) {
        Text(title.uppercase(), fontSize = 12.sp, fontWeight = FontWeight.SemiBold, letterSpacing = 0.8.sp, color = colors.muted)
        Spacer(Modifier.height(4.dp))
        content()
    }
}

/** One of General access's choices: its icon, what it is now and a line under it, and Change ▾ dropping the graphite menu. */
@Composable
private fun AccessRow(icon: ImageVector, title: String, hint: String, options: List<Triple<String, String?, Boolean>>, onPick: (Int) -> Unit) {
    var open by remember { mutableStateOf(false) }
    Row(Modifier.fillMaxWidth().padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(40.dp).clip(CircleShape).background(colors.panel), contentAlignment = Alignment.Center) {
            Icon(icon, null, Modifier.size(19.dp), tint = colors.accent)
        }
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Text(title, fontSize = 15.sp, color = colors.foreground, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(hint, fontSize = 13.sp, color = colors.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        Spacer(Modifier.width(8.dp))
        Box {
            Row(Modifier.clip(Pill).clickable { open = true }.padding(horizontal = 8.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                Text("Change", fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = colors.chipOnInk)
                Spacer(Modifier.width(3.dp))
                Icon(Ico.ArrowDown, null, Modifier.size(14.dp), tint = colors.chipOnInk)
            }
            androidx.compose.material3.DropdownMenu(
                open, { open = false }, shape = Squircle(20.dp), containerColor = menuFill, tonalElevation = 0.dp, shadowElevation = 0.dp,
            ) {
                for ((i, o) in options.withIndex()) MenuRow(null, o.first, o.second, o.third) { open = false; onPick(i) }
            }
        }
    }
}

/** Someone a link was shown to: their name, else their browser ("Chrome on Android"), and when they opened it. */
@Composable
private fun ViewerRow(v: ShareViewer) {
    val name = Shares.viewerTitle(v.name, v.ua)
    Row(Modifier.fillMaxWidth().padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        Avatar(name, v.who, 36.dp)
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Text(name, fontSize = 15.sp, color = colors.foreground, maxLines = 1, overflow = TextOverflow.Ellipsis)
            v.at?.let { Text(opened(ago(it)), fontSize = 13.sp, color = colors.muted, maxLines = 1) }
        }
    }
}

/** "Opened 2 min ago", "Opened just now", "Opened yesterday, 9:06 pm" from [ago]'s words. */
internal fun opened(ago: String): String =
    "Opened " + if (listOf("Just", "Today", "Yesterday").any { ago.startsWith(it) }) ago.replaceFirstChar { it.lowercase() } else ago

/** The link's QR code on white (any camera reads it best), Save as picture and the offline code. */
@Composable
private fun QrSheet(link: String, title: String, offline: Boolean, onOffline: (Boolean) -> Unit) {
    val context = androidx.compose.ui.platform.LocalContext.current
    val toaster = LocalToaster.current
    val scope = rememberCoroutineScope()
    val accent = colors.accentFill
    Column(Modifier.fillMaxWidth().padding(horizontal = 24.dp).padding(bottom = 12.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Crossfade(link, label = "code") { l ->
            Box(Modifier.size(240.dp).clip(Squircle(28.dp)).background(Color.White).padding(14.dp)) { QrCode(l, Modifier.fillMaxSize()) }
        }
        Spacer(Modifier.height(14.dp))
        Text("Scan to open", fontSize = 16.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground)
        Crossfade(offline, label = "offline hint") { off ->
            Text(
                if (off) "The offline code opens straight from this phone, for a phone with no internet." else "Works on this Wi-Fi while AirVite is on here. Files stay on this phone and travel sealed end to end.",
                Modifier.fillMaxWidth().padding(top = 4.dp), fontSize = 13.5.sp, color = colors.muted, textAlign = TextAlign.Center,
            )
        }
        Spacer(Modifier.height(16.dp))
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            CodeAction(Ico.Download, "Save as picture", Modifier.weight(1f)) {
                scope.launch {
                    val file = withContext(Dispatchers.IO) { runCatching { codePicture(context, link, title, accent) }.getOrNull() }
                    if (file == null) { toaster.show("Couldn’t make the picture", alert = true); return@launch }
                    val saved = saveToGallery(context, Uri.fromFile(file).toString(), file.name, video = false)
                    toaster.show(if (saved) "Saved to Gallery" else "Couldn’t save to Gallery", alert = !saved)
                }
            }
            CodeAction(Ico.Wifi, if (offline) "Usual code" else "Offline code", Modifier.weight(1f)) { onOffline(!offline) }
        }
    }
}

/**
 * One of a link's files in the grid, a square: a photo's or video's picture, a sound's play and wave, another file's type
 * and name. On a live link a long press opens the list row's ⋯ menu (Remove from link) from the tile.
 */
@Composable
private fun LinkTile(f: ShareFile, live: Boolean, removable: Boolean, modifier: Modifier, onOpen: () -> Unit, onRemove: () -> Unit) {
    var menu by remember { mutableStateOf(false) }
    val haptics = androidx.compose.ui.platform.LocalHapticFeedback.current
    val press = Modifier.combinedClickable(
        onClick = onOpen,
        onLongClickLabel = if (live) "More for ${f.name}" else null,
        onLongClick = if (live) ({ haptics.performHapticFeedback(androidx.compose.ui.hapticfeedback.HapticFeedbackType.LongPress); menu = true }) else null,
    )
    Box(modifier) {
        LinkTileFace(f, press)
        if (live) RemoveMenu(menu, { menu = false }, removable, onRemove)
    }
}

@Composable
private fun LinkTileFace(f: ShareFile, press: Modifier) {
    if (f.media) {
        Box(Modifier.clip(Squircle(14.dp)).then(press)) { MediaTile(f.uri, f.mime.startsWith("video/"), f.seconds, f.name, Modifier.fillMaxWidth()) }
        return
    }
    val ext = f.name.substringAfterLast('.', "").uppercase().take(4).ifEmpty { "FILE" }
    val tint = extColour(ext)
    Box(
        Modifier.fillMaxWidth().aspectRatio(1f).clip(Squircle(14.dp)).background(colors.field).background(tint.copy(alpha = if (colors.dark) 0.18f else 0.12f)).then(press),
        contentAlignment = Alignment.Center,
    ) {
        Column(Modifier.padding(8.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            if (f.mime.startsWith("audio/")) Box(Modifier.size(40.dp).clip(CircleShape).background(colors.accentFill), contentAlignment = Alignment.Center) {
                Icon(Ico.PlayBold, "Play ${f.name}", Modifier.size(16.dp), tint = Color.White)
            } else DocPage(tint, Color.White, ext, 38.dp)
            Spacer(Modifier.height(6.dp))
            Text(f.name, fontSize = 11.5.sp, color = colors.foreground, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        if (f.mime.startsWith("audio/") && (f.seconds ?: 0) > 0) Text(
            clock(f.seconds!!),
            // White on a dark wash: 4.5:1 over any tint.
            Modifier.align(Alignment.BottomStart).padding(5.dp).clip(Pill).background(Color.Black.copy(alpha = 0.55f)).padding(horizontal = 6.dp, vertical = 1.dp),
            fontSize = 11.sp, fontWeight = FontWeight.SemiBold, color = Color.White,
        )
    }
}

/** One of a link's files in the list: its picture or type, name and what it is, and ⋯ with Remove from link. */
@Composable
private fun LinkFileRow(f: ShareFile, live: Boolean, removable: Boolean, modifier: Modifier, onOpen: () -> Unit, onRemove: () -> Unit) {
    var menu by remember { mutableStateOf(false) }
    Row(modifier.fillMaxWidth().clickable(onClick = onOpen).padding(start = 16.dp, end = 8.dp, top = 6.dp, bottom = 6.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(48.dp).clip(Squircle(12.dp)).background(colors.field)) {
            if (f.media) SmallPicture(f.uri, Modifier.matchParentSize()) else ExtTile(f.name, Modifier.matchParentSize())
        }
        Spacer(Modifier.width(14.dp))
        Column(Modifier.weight(1f)) {
            Text(f.name, fontSize = 15.sp, color = colors.foreground, maxLines = 1, overflow = TextOverflow.Ellipsis)
            val kind = when {
                f.mime.startsWith("video/") -> listOfNotNull("Video", f.seconds?.takeIf { it > 0 }?.let { clock(it) })
                f.mime.startsWith("image/") -> listOf("Photo")
                f.mime.startsWith("audio/") -> listOfNotNull("Audio", f.seconds?.takeIf { it > 0 }?.let { clock(it) })
                else -> emptyList()
            }
            Text((kind + bytes(f.size)).joinToString(" · "), fontSize = 13.sp, color = colors.muted, maxLines = 1)
        }
        if (live) Box {
            Box(
                Modifier.size(44.dp).clip(CircleShape).clickable { menu = true },
                contentAlignment = Alignment.Center,
            ) { Icon(Ico.More, "More for ${f.name}", Modifier.size(20.dp), tint = colors.muted) }
            RemoveMenu(menu, { menu = false }, removable, onRemove)
        }
    }
}

/** Someone who asked to open a private link: their name, their device and when, and what can be done about it. */
@Composable
private fun RequestRow(r: ShareRequest, actions: @Composable () -> Unit) {
    Row(Modifier.fillMaxWidth().padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        Avatar(r.name, r.who, 36.dp)
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Text(r.name, fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text("${deviceOf(r.ua)} · ${shortTime(r.at)}", fontSize = 13.sp, color = colors.muted, maxLines = 1)
        }
        actions()
    }
}
