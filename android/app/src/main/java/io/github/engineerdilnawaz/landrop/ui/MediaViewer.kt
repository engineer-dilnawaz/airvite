package io.github.engineerdilnawaz.landrop.ui

import androidx.compose.ui.layout.layout
import androidx.compose.foundation.layout.plus
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.grid.GridItemSpan
import android.app.Activity
import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.gestures.rememberTransformableState
import androidx.compose.foundation.gestures.transformable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.pointer.PointerInputChange
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.view.WindowCompat
import io.github.engineerdilnawaz.landrop.core.StreamCache
import kotlinx.coroutines.delay
import kotlinx.coroutines.async
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.launch
import kotlin.math.abs
import kotlin.math.roundToInt

/** One photo or video in a chat, as the viewers show it. `video` is its length in seconds, null for a photo. */
data class MediaItem(val key: String, val seed: Int, val ratio: Float, val video: Int?, val gif: Boolean, val from: String, val at: Long, val name: String, val uri: String? = null,
    /** A streamed video's preview from its sender (a data URL): shown until its first frame comes. */
    val thumb: String? = null,
    /** Streamed, not copied: kept on its sender's phone, yours or theirs. */
    val streamed: Boolean = false,
    /** The message it came in: an album's item is one of its own. */
    val message: String = key,
    /** A sharp preview made here (see Previews): shown in place of the small one once it's loaded. */
    val sharp: String? = null,
    /** Its size in bytes, when the message says (0: worked out from the file here, if it is). */
    val size: Long = 0,
    /**
     * Streamed to you and stopped by its sender: blurred where it is, as in the chat, and never opened full screen,
     * since they took it back.
     */
    val stopped: Boolean = false,
    /** Your own streamed one: whether you stopped sharing it (null for anything else), as the album knows it. */
    val ownStopped: Boolean? = null,
    /** Streamed to this phone: its small picture, made by its sender's computer, for its grid tile. */
    val small: String? = null)

/** Its picture until it's here: the sharp preview made here once loaded, its sender's small one until then. */
@Composable
private fun rememberPoster(item: MediaItem) = item.sharp?.let { rememberThumbnail(it) } ?: rememberPreview(item.thumb)

/** The status bar's icons turn light over a video's black full screen, and go back after. */
@Composable
private fun LightStatusIcons() {
    val activity = LocalContext.current as? Activity ?: return
    DisposableEffect(activity) {
        val bars = WindowCompat.getInsetsController(activity.window, activity.window.decorView)
        val was = bars.isAppearanceLightStatusBars
        bars.isAppearanceLightStatusBars = false
        onDispose { bars.isAppearanceLightStatusBars = was }
    }
}

/**
 * Photos and videos full screen, as on the laptop: who sent it and "3 of 12 · name" with Save on top, the picture in
 * the middle, every photo and video of the chat as thumbnails along the bottom. Swipe or tap a thumbnail to move,
 * pinch or double-tap to zoom, drag down to close. A video's full screen hides the rest on black.
 */
@Composable
fun MediaViewer(
    items: List<MediaItem>, start: Int, onCopied: (key: String) -> Unit = {},
    /** Off for what's only picked to send: it's on this phone already. */
    canSave: Boolean = true,
    /** Off where it's only to look at (Deleted for me): no Copy picture either. */
    canCopy: Boolean = true,
    /** Your own streamed one: whether you've stopped sharing it (null for anything else), and to stop or share again. */
    sharing: (MediaItem) -> Boolean? = { null },
    onSharing: (List<MediaItem>, stop: Boolean) -> Unit = { _, _ -> },
    onDismiss: () -> Unit,
) {
    BackHandler(onBack = onDismiss)
    val pager = rememberPagerState(initialPage = start.coerceIn(0, (items.size - 1).coerceAtLeast(0))) { items.size }
    val scope = rememberCoroutineScope()
    val context = androidx.compose.ui.platform.LocalContext.current
    val toaster = LocalToaster.current
    var zoomed by remember { mutableStateOf(false) }
    var fullScreen by remember { mutableStateOf(false) }
    BackHandler(enabled = fullScreen) { fullScreen = false }
    // Turned sideways (only a video can be, see VideoPlayer): the video alone, edge to edge, the system bars hidden
    // until swiped in.
    val landscape = androidx.compose.ui.platform.LocalConfiguration.current.orientation == android.content.res.Configuration.ORIENTATION_LANDSCAPE
    val bare = fullScreen || landscape
    val activity = context as? Activity
    DisposableEffect(activity, landscape) {
        val bars = activity?.let { WindowCompat.getInsetsController(it.window, it.window.decorView) }
        if (landscape) bars?.run {
            systemBarsBehavior = androidx.core.view.WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            hide(androidx.core.view.WindowInsetsCompat.Type.systemBars())
        }
        onDispose { if (landscape) bars?.show(androidx.core.view.WindowInsetsCompat.Type.systemBars()) }
    }
    // Only the video it opened on plays by itself, and only until another is swiped to.
    val first = remember { pager.currentPage }
    var opening by remember { mutableStateOf(true) }
    LaunchedEffect(pager.currentPage) { if (pager.currentPage != first) opening = false }
    val drag = remember { Animatable(0f) }
    // A video's details under it, scrolled up into view: how far, in px, up to their height (dims: each video's own
    // size, once the player knows it).
    var infoHeight by remember { androidx.compose.runtime.mutableIntStateOf(0) }
    // Set straight from the finger, so every move lands in order; let go, one animation settles it (a new touch stops it).
    var reveal by remember { mutableFloatStateOf(0f) }
    var settling by remember { mutableStateOf<kotlinx.coroutines.Job?>(null) }
    // A finger on it or settling: the video's controls stay hidden until it's still.
    var moving by remember { mutableStateOf(false) }
    fun settle(to: Float) {
        settling?.cancel()
        settling = scope.launch {
            moving = true
            androidx.compose.animation.core.animate(reveal, to, animationSpec = spring(0.85f, 400f)) { v, _ -> reveal = v }
            // Only once it's landed: stopped by a new touch, that touch is moving it now.
            moving = false
        }
    }
    // Where a scroll started: let go, it carries on the way it went (a small nudge goes back to the nearest).
    var from by remember { mutableFloatStateOf(0f) }
    fun release() {
        val moved = reveal - from
        val open = when { moved > 40f -> true; moved < -40f -> false; else -> reveal > infoHeight / 2f }
        settle(if (open) infoHeight.toFloat() else 0f)
    }
    fun follow(dy: Float) {
        if (!moving || settling?.isActive == true) from = reveal
        settling?.cancel()
        moving = true
        reveal = (reveal - dy).coerceIn(0f, infoHeight.toFloat())
    }
    val dims = remember { androidx.compose.runtime.mutableStateMapOf<String, Pair<Int, Int>>() }
    BackHandler(enabled = reveal > 0f) { settle(0f) }
    val fade = (1f - abs(drag.value) / 900f).coerceIn(0f, 1f)
    val current = items.getOrNull(pager.currentPage)
    LaunchedEffect(pager.currentPage) { settling?.cancel(); reveal = 0f; moving = false }
    // The one on screen is never removed to make room under Keep at most (a kept file is named by its message's id).
    val openId = current?.uri?.takeIf { it.startsWith("file:") }?.let { android.net.Uri.parse(it).lastPathSegment }
    DisposableEffect(openId) {
        openId?.let(io.github.engineerdilnawaz.landrop.core.OpenNow.ids::add)
        onDispose { openId?.let(io.github.engineerdilnawaz.landrop.core.OpenNow.ids::remove) }
    }
    // Black in both themes, as pictures and a video's controls look best on it; the status bar's icons go light.
    LightStatusIcons()

    // Every tap lands here: none falls through to the chat's header underneath and opens its info.
    Column(Modifier.fillMaxSize().background(Color.Black.copy(alpha = fade)).clickable(interactionSource = null, indication = null) {}) {
        AnimatedVisibility(!bare && drag.value == 0f) {
            Row(Modifier.fillMaxWidth().statusBarsPadding().padding(start = 4.dp, end = 8.dp, top = 4.dp, bottom = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = onDismiss) { Icon(Ico.Back, "Back", tint = Color.White) }
                Column(Modifier.weight(1f).padding(start = 2.dp)) {
                    Text(current?.from.orEmpty(), fontSize = 16.sp, color = Color.White, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    // When it was sent, not its file name (often a number that says nothing); and whether it streams.
                    // One with no time (a photo inside a zip): where it is instead.
                    val about = (if (items.size > 1) "${(pager.currentPage + 1).grouped()} of ${items.size.grouped()} · " else "") +
                            (current?.let { c -> if (c.at <= 0) c.name else chatDay(c.at) + ", " + java.text.DateFormat.getTimeInstance(java.text.DateFormat.SHORT).format(java.util.Date(c.at)) + if (c.uri?.startsWith("http") == true) " · streamed" else if (sharing(c) == true) " · stopped" else "" }.orEmpty())
                    Text(
                        about,
                        // Too long to fit: it scrolls, so all of it can be read, as the chat's status does.
                        Modifier.ticker(about),
                        fontSize = 13.sp, color = Color.White.copy(alpha = 0.7f), maxLines = 1,
                    )
                }
                // Your own streamed one: Stop sharing, or Share again, for just this one.
                current?.let { c -> sharing(c)?.let { stopped ->
                    Text(
                        if (stopped) "Share again" else "Stop sharing",
                        Modifier.padding(horizontal = 4.dp).clip(Pill).background(Color.White.copy(alpha = 0.14f)).clickable { onSharing(listOf(c), !stopped) }
                            .padding(horizontal = 12.dp, vertical = 6.dp),
                        fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = Color.White, maxLines = 1,
                    )
                } }
                // A photo copies like words do, to paste into any app; a video can't go on the clipboard.
                val picture = current?.takeIf { it.video == null }?.uri
                if (canCopy && current != null && picture != null) IconButton(onClick = {
                    scope.launch {
                        val mime = java.net.URLConnection.guessContentTypeFromName(current.name)
                        if (copyPicture(context, current.key, picture, mime, current.name)) { onCopied(current.key); toaster.show("Picture copied") }
                        else toaster.show("Couldn't copy that picture", alert = true)
                    }
                }) { Icon(Ico.Copy, "Copy picture", Modifier.size(22.dp), tint = Color.White) }
                if (canSave && current?.uri != null) IconButton(onClick = { scope.launch { saveMediaToGallery(context, toaster, listOf(current)) } }) {
                    Icon(Ico.Save, "Save to Gallery", Modifier.size(22.dp), tint = Color.White)
                }
            }
        }
        // Clipped: a zoomed photo stays between the header and the strip below.
        Box(Modifier.weight(1f).fillMaxWidth().clipToBounds()) {
            // Its details scrolled in: the video's room is that much shorter, so it moves up and shrinks to fit.
            HorizontalPager(
                pager,
                Modifier.fillMaxSize().layout { m, c ->
                    val h = (c.maxHeight - reveal.roundToInt()).coerceAtLeast(0)
                    val p = m.measure(c.copy(minHeight = h, maxHeight = h))
                    layout(c.maxWidth, c.maxHeight) { p.place(0, 0) }
                },
                userScrollEnabled = !zoomed, beyondViewportPageCount = 1, pageSpacing = 16.dp, key = { items[it].key },
            ) { page ->
                val item = items[page]
                Box(
                    Modifier.fillMaxSize()
                        .pointerInput(zoomed, bare) {
                            if (zoomed || bare) return@pointerInput
                            // A video scrolls like a page: up brings its details in under it, down takes them away, and
                            // down from the top closes it. A photo closes either way. Decided by the first move.
                            val video = item.video != null
                            var scrolling: Boolean? = null
                            detectVerticalDragGestures(
                                onDragStart = { scrolling = null },
                                onDragEnd = {
                                    scope.launch {
                                        if (scrolling == true) release()
                                        else if (abs(drag.value) > 260f) onDismiss() else drag.animateTo(0f, spring(0.8f))
                                    }
                                },
                                onDragCancel = { settle(0f); scope.launch { drag.animateTo(0f) } },
                            ) { _, dy ->
                                val up = scrolling ?: (video && (dy < 0 || reveal > 0f)).also { scrolling = it }
                                if (up) follow(dy) else scope.launch { drag.snapTo(drag.value + dy) }
                            }
                        }
                        .graphicsLayer { translationY = drag.value; val s = 1f - abs(drag.value) / 3000f; scaleX = s; scaleY = s },
                    contentAlignment = Alignment.Center,
                ) {
                    if (item.video != null) VideoPlayer(
                        item, page == pager.currentPage, bare, edge = (bare || items.size <= 1) && reveal == 0f, autoplay = opening && page == first,
                        quiet = reveal > 0f, moving = moving, onDims = { w, h -> dims[item.key] = w to h },
                        onFullScreen = if (landscape) null else ({ fullScreen = !fullScreen }),
                    )
                    else ZoomablePhoto(item, page == pager.currentPage, onZoom = { zoomed = it }) { fullScreen = !fullScreen }
                }
            }
            // Right under the video, out of sight below until scrolled up.
            if (current?.video != null && !bare) VideoInfo(
                current, dims[current.key],
                Modifier.layout { m, c ->
                    val p = m.measure(c.copy(minHeight = 0, maxHeight = androidx.compose.ui.unit.Constraints.Infinity))
                    // As far as its own height, leaving the video at least half the room.
                    infoHeight = minOf(p.height, c.maxHeight / 2)
                    layout(c.maxWidth, c.maxHeight) { p.place(0, c.maxHeight - reveal.roundToInt()) }
                }.pointerInput(Unit) {
                    detectVerticalDragGestures(
                        onDragEnd = { release() },
                        onDragCancel = { release() },
                    ) { _, dy -> follow(dy) }
                },
            )
        }
        // Every photo and video, small: the current one full and a little bigger, kept in the middle; a tap goes to it.
        // Kept out here: hidden under a video's details and back, it's where it was, not scrolled up to it again.
        // It opens already on the current one, in the middle, rather than at the first and scrolling over to it.
        val strip = with(LocalDensity.current) {
            val before = (androidx.compose.ui.platform.LocalWindowInfo.current.containerSize.width - THUMB_ON.roundToPx()) / 2 - 16.dp.roundToPx()
            val each = (THUMB + 8.dp).roundToPx()
            val n = (before + each - 1) / each
            val at = pager.currentPage
            rememberLazyListState(if (at >= n) at - n else 0, if (at >= n) n * each - before else 0)
        }
        if (items.size > 1) AnimatedVisibility(!bare && drag.value == 0f && reveal == 0f) {
            val density = LocalDensity.current
            BoxWithConstraints(Modifier.fillMaxWidth().navigationBarsPadding()) {
                val middle = with(density) { ((maxWidth - THUMB_ON) / 2).roundToPx() }
                LaunchedEffect(pager.currentPage) { strip.animateScrollToItem(pager.currentPage, -middle + with(density) { 16.dp.roundToPx() }) }
                LazyRow(
                    Modifier.fillMaxWidth().height(THUMB_ON + 28.dp), state = strip,
                    contentPadding = PaddingValues(horizontal = 16.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically,
                ) {
                    items(items.size, key = { items[it].key }) { i ->
                        val lit = i == pager.currentPage
                        val on by animateFloatAsState(if (lit) 1f else 0.5f, label = "thumb")
                        val side by androidx.compose.animation.core.animateDpAsState(if (lit) THUMB_ON else THUMB, label = "thumb size")
                        Box(Modifier.size(side).graphicsLayer { alpha = on }.clip(RoundedCornerShape(10.dp)).clickable { scope.launch { pager.animateScrollToPage(i) } }) {
                            // Streamed: its sender's preview, kept here, rather than reading it from them.
                            val preview = if (items[i].thumb != null && items[i].uri?.startsWith("http") != false) rememberPreview(items[i].thumb) else null
                            if (preview != null) androidx.compose.foundation.Image(preview, null, Modifier.matchParentSize(), contentScale = androidx.compose.ui.layout.ContentScale.Crop)
                            else Picture(items[i].seed, 1f, shape = RectangleShape, uri = items[i].uri, kept = items[i].thumb, px = io.github.engineerdilnawaz.landrop.core.GRID_THUMB_PX)
                            if (items[i].video != null) {
                                Box(Modifier.align(Alignment.Center).size(20.dp).clip(CircleShape).background(Color.Black.copy(alpha = 0.45f)), contentAlignment = Alignment.Center) {
                                    Icon(Ico.PlayBold, null, Modifier.size(11.dp), tint = Color.White)
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

/** A video's details, scrolled up under it: who sent it and when, its length, picture size, file size and where it is. */
@Composable
private fun VideoInfo(item: MediaItem, dims: Pair<Int, Int>?, modifier: Modifier) {
    val context = LocalContext.current
    // Its size: what the message said, else the file's own here.
    val size = item.size.takeIf { it > 0 } ?: remember(item.uri) {
        item.uri?.takeIf { !it.startsWith("http") }?.let { u ->
            runCatching {
                val uri = android.net.Uri.parse(u)
                if (uri.scheme == "file") java.io.File(uri.path!!).length()
                else context.contentResolver.openAssetFileDescriptor(uri, "r")?.use { it.length }
            }.getOrNull()
        } ?: 0L
    }
    val streamed = item.uri?.startsWith("http") == true
    // One inside a zip has no sender or time: its name is where `from` is, and the zip is in its name.
    val inZip = item.at <= 0
    val facts = buildList {
        if (inZip) add("Inside" to item.name.removePrefix("In "))
        else add("Sent by" to item.from.ifBlank { "You" })
        if (!inZip) add("Sent" to chatDay(item.at) + ", " + java.text.DateFormat.getTimeInstance(java.text.DateFormat.SHORT).format(java.util.Date(item.at)))
        item.video?.takeIf { it > 0 }?.let { add("Length" to clock(it)) }
        dims?.let { (w, h) -> add("Picture" to "$w × $h" + (if (minOf(w, h) >= 2160) " · 4K" else if (minOf(w, h) >= 1080) " · HD" else "")) }
        if (size > 0) add("Size" to bytes(size))
        add("Where" to if (streamed) "On their phone, streamed" else "On this phone")
    }
    Column(modifier.fillMaxWidth().navigationBarsPadding().padding(start = 20.dp, end = 20.dp, top = 20.dp, bottom = 16.dp)) {
        Text(if (inZip) item.from else item.name, fontSize = 18.sp, fontWeight = FontWeight.SemiBold, color = Color.White, maxLines = 2, overflow = TextOverflow.Ellipsis)
        Spacer(Modifier.height(8.dp))
        for ((i, fact) in facts.withIndex()) {
            if (i > 0) Box(Modifier.fillMaxWidth().height(0.5.dp).background(Color.White.copy(alpha = 0.1f)))
            Row(Modifier.fillMaxWidth().padding(vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(fact.first, Modifier.weight(1f), fontSize = 14.sp, color = Color.White.copy(alpha = 0.6f))
                Text(fact.second, fontSize = 14.sp, fontWeight = FontWeight.Medium, color = Color.White, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
    }
}

/** How far short of a video's end a jump to (or past) its end lands. */
private const val END_MARGIN_MS = 400L

private val THUMB = 46.dp
private val THUMB_ON = 58.dp

/** A photo that pinches and double-taps to zoom (up to 5×) and pans while zoomed; leaving it resets it. */
@Composable
private fun ZoomablePhoto(item: MediaItem, current: Boolean, onZoom: (Boolean) -> Unit, onTap: () -> Unit) {
    val scale = remember { Animatable(1f) }
    var pan by remember { mutableStateOf(Offset.Zero) }
    val scope = rememberCoroutineScope()
    LaunchedEffect(current) { if (!current) { scale.snapTo(1f); pan = Offset.Zero } }
    LaunchedEffect(scale.value > 1.01f) { onZoom(scale.value > 1.01f) }
    val transform = rememberTransformableState { zoom, move, _ ->
        scope.launch { scale.snapTo((scale.value * zoom).coerceIn(1f, 5f)) }
        pan = if (scale.value <= 1f) Offset.Zero else pan + move
    }
    Box(
        Modifier.fillMaxSize()
            .pointerInput(Unit) {
                // One tap hides the bars for the picture alone, and brings them back.
                detectTapGestures(onTap = { onTap() }, onDoubleTap = { at ->
                    scope.launch {
                        if (scale.value > 1.01f) { pan = Offset.Zero; scale.animateTo(1f, spring(0.85f)) }
                        else { pan = (Offset(size.width / 2f, size.height / 2f) - at) * 1.5f; scale.animateTo(2.5f, spring(0.85f)) }
                    }
                })
            }
            .transformable(transform, canPan = { scale.value > 1.01f }),
        contentAlignment = Alignment.Center,
    ) {
        // Fits the space whole, as tall or as wide as it is: a tall screenshot fits by its height, not the screen's width.
        // Its own shape once it's loaded, for one whose message didn't say (a streamed photo).
        val loaded = item.uri?.let { rememberThumbnail(it) }
        // Until then, its preview kept with the message (a streamed photo's, read from its sender), not a loading icon.
        val poster = if (loaded == null) rememberPoster(item) else null
        val ratio = (loaded ?: poster)?.let { it.width.toFloat() / it.height.coerceAtLeast(1) } ?: item.ratio
        if (poster != null) androidx.compose.foundation.Image(
            poster, null,
            Modifier.aspectRatio(ratio).graphicsLayer { scaleX = scale.value; scaleY = scale.value; translationX = pan.x; translationY = pan.y }.clip(RoundedCornerShape(4.dp)),
            contentScale = androidx.compose.ui.layout.ContentScale.Crop,
        ) else Picture(
            item.seed, null,
            Modifier.aspectRatio(ratio).graphicsLayer { scaleX = scale.value; scaleY = scale.value; translationX = pan.x; translationY = pan.y },
            shape = RoundedCornerShape(4.dp), uri = item.uri, gif = item.gif,
        ) {
            if (item.gif && !item.name.endsWith(".webp", true)) Badge("GIF", Modifier.align(Alignment.TopStart).padding(12.dp))
        }
    }
}

/** How long the controls stay up once the video plays. */
private const val HIDE_AFTER_MS = 3000L
private const val SKIP_SECONDS = 10
/** How often the time is read from the player; the bar glides between reads. */
private const val POLL_MS = 250L

/** A double-tap's skip, shown on the side it was tapped: which side, how far so far, and where the finger was. */
private data class Skip(val ahead: Boolean, val seconds: Int, val at: Offset, val n: Int)

/**
 * The laptop's video player: a big play button, then along the bottom the time either side of a seek bar in the
 * accent, play, back and ahead ten seconds, sound with its volume, and full screen. A tap shows or hides the
 * controls, which step aside on their own while it plays; a double-tap on the right skips ahead ten seconds and on
 * the left goes back, as on YouTube. The video itself plays in Android's own VideoView; its still picture shows until
 * it starts, and stays while the file is still on its way. Every call to the player is guarded: VideoView throws when
 * asked at the wrong moment, and a video must never take the app down.
 */
@Composable
private fun VideoPlayer(
    item: MediaItem, current: Boolean, fullScreen: Boolean,
    /** Its controls are at the screen's bottom edge (nothing below them): kept clear of the system bars and cutout. */
    edge: Boolean,
    autoplay: Boolean = false,
    /** Its details are scrolled up under it: its controls stay, but not Full screen. */
    quiet: Boolean = false,
    /** Scrolling to or from its details: no controls until it's still. */
    moving: Boolean = false,
    /** Its width and height once the player knows them, for its details. */
    onDims: (Int, Int) -> Unit = { _, _ -> },
    /** Null while turned sideways, which is full screen already. */
    onFullScreen: (() -> Unit)?,
) {
    val context = LocalContext.current
    val dimsTo by androidx.compose.runtime.rememberUpdatedState(onDims)
    // The app is upright only; the video on screen turns with the phone (unless rotation is locked), and upright again
    // once it's swiped from or closed.
    val activity = context as? Activity
    DisposableEffect(activity, current) {
        if (current) activity?.requestedOrientation = android.content.pm.ActivityInfo.SCREEN_ORIENTATION_FULL_USER
        onDispose { if (current) activity?.requestedOrientation = android.content.pm.ActivityInfo.SCREEN_ORIENTATION_PORTRAIT }
    }
    // Its length in ms: the file's own once it's open, else what the message said.
    var lengthMs by remember { mutableLongStateOf((item.video ?: 0) * 1000L) }
    // The one tapped to open plays straight away.
    var playing by remember { mutableStateOf(autoplay) }
    var started by remember { mutableStateOf(false) }
    // Its first frame is up: the still picture goes, or the two show at once.
    var prepared by remember { mutableStateOf(false) }
    var muted by remember { mutableStateOf(false) }
    var shown by remember { mutableStateOf(true) }
    var wakeAt by remember { mutableLongStateOf(0L) }
    var at by remember { mutableFloatStateOf(0f) }
    var scrubbing by remember { mutableStateOf(false) }
    var skip by remember { mutableStateOf<Skip?>(null) }
    // Played from its sender as it comes (a streamed file): how much has loaded, and whether it waits for more.
    val streamed = item.uri?.startsWith("http") == true
    var loaded by remember { mutableFloatStateOf(if (streamed) 0f else 1f) }
    var waiting by remember { mutableStateOf(false) }
    // A frame of it is on screen: its sender's preview stays until then, or the gap between them blinks.
    var drawn by remember { mutableStateOf(false) }
    // It played to the end: the player won't move from there by itself, so playing again goes to where the bar is.
    var ended by remember { mutableStateOf(false) }
    // Its shape, once the player knows it.
    var shape by remember { mutableFloatStateOf(item.ratio) }
    var sized by remember { mutableStateOf(false) }
    var unknownLength by remember { mutableStateOf(false) }
    // Where reading on in the background starts, as a share of the file; and the file's name in the cache.
    var aheadFrom by remember { mutableFloatStateOf(0f) }
    var streamBytes by remember { mutableLongStateOf(0L) }
    val reader = remember { kotlinx.coroutines.sync.Mutex() }
    val streamKey = remember(item.uri) { item.uri.orEmpty().substringAfterLast('/') }
    // Volume is the phone's own media volume, so the slider and the side buttons move the same thing.
    val audio = remember { context.getSystemService(android.content.Context.AUDIO_SERVICE) as? android.media.AudioManager }
    val maxVolume = remember { audio?.runCatching { getStreamMaxVolume(android.media.AudioManager.STREAM_MUSIC) }?.getOrNull()?.coerceAtLeast(1) ?: 1 }
    fun deviceVolume() = audio?.runCatching { getStreamVolume(android.media.AudioManager.STREAM_MUSIC).toFloat() / maxVolume }?.getOrNull() ?: 1f
    var volume by remember { mutableFloatStateOf(deviceVolume()) }
    // Media3's player, opened as the page shows, so it has started loading before Play is tapped. It starts playing
    // once a quarter second is in, and again half a second after running dry: the sender is on the same Wi-Fi, so
    // more is always moments away, and waiting for seconds of it first is what made a stream feel slow. Played or
    // paused, a stream keeps reading until a minute ahead is in, so there's time in hand before it's needed; a file
    // here holds only seconds, as more is a read away, and the pages either side each hold a player too.
    val player = remember(item.uri) {
        item.uri?.let { uri ->
            runCatching {
                androidx.media3.exoplayer.ExoPlayer.Builder(context)
                    .apply { if (streamed) setMediaSourceFactory(androidx.media3.exoplayer.source.DefaultMediaSourceFactory(streamCache(context, write = false))) }
                    .setLoadControl(androidx.media3.exoplayer.DefaultLoadControl.Builder().run { if (streamed) setBufferDurationsMs(60_000, 60_000, 250, 500) else setBufferDurationsMs(5_000, 10_000, 250, 500) }.build())
                    .build().apply {
                        addListener(object : androidx.media3.common.Player.Listener {
                            override fun onPlaybackStateChanged(state: Int) {
                                waiting = state == androidx.media3.common.Player.STATE_BUFFERING
                                if (state == androidx.media3.common.Player.STATE_READY) {
                                    runCatching { if (duration > 0) lengthMs = duration else if (lengthMs <= 0) unknownLength = true }
                                    prepared = true
                                }
                                if (state == androidx.media3.common.Player.STATE_ENDED) { playing = false; shown = true; at = 1f; ended = true }
                            }
                            override fun onRenderedFirstFrame() { drawn = true }
                            override fun onVideoSizeChanged(size: androidx.media3.common.VideoSize) {
                                if (size.width > 0 && size.height > 0) { shape = size.width * size.pixelWidthHeightRatio / size.height; sized = true; dimsTo(size.width, size.height) }
                            }
                            // A file it can't play, or a sender who went away: its still picture stays, and Play tries again.
                            override fun onPlayerError(error: androidx.media3.common.PlaybackException) { playing = false; shown = true; waiting = false }
                        })
                        // Cached by the message it is, not the address, whose secret changes each time the app starts.
                        setMediaItem(androidx.media3.common.MediaItem.Builder().setUri(uri).setCustomCacheKey(streamKey).build())
                        prepare()
                    }
            }.getOrNull()
        }
    }
    DisposableEffect(player) { onDispose { player?.runCatching { release() } } }
    // A video that doesn't say how long it is (a fragmented MP4, as screen recorders and web downloads write): worked
    // out from its index of pieces, read from where it plays.
    LaunchedEffect(unknownLength) {
        val uri = item.uri ?: return@LaunchedEffect
        if (!unknownLength) return@LaunchedEffect
        val ms = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
            if (streamed) io.github.engineerdilnawaz.landrop.core.streamLengthMs(uri)
            else io.github.engineerdilnawaz.landrop.core.fileLengthMs(context, android.net.Uri.parse(uri))
        }
        if (ms != null && ms > 0) lengthMs = ms
    }
    fun wake() { shown = true; wakeAt = System.nanoTime() }
    fun toggle() { playing = !playing; wake() }
    fun seek(f: Float) {
        val to = f.coerceIn(0f, 1f)
        at = to
        // Never at or past its very end: just short of it, the last moment plays and it ends as usual. To that very
        // moment, not the keyframe before it; the player says it's there at once, so the handle stays where let go.
        val ms = (to * lengthMs).toLong().coerceAtMost(lengthMs - END_MARGIN_MS).coerceAtLeast(0)
        player?.runCatching { seekTo(ms) }
        // Past what's read so far: reading on in the background goes there too.
        if (streamed && cachedReach(streamKey, streamBytes, to) <= to) aheadFrom = to
    }
    val length = (lengthMs / 1000).toInt().coerceAtLeast(1)
    fun skipBy(seconds: Int) = seek(at + seconds.toFloat() / length)
    LaunchedEffect(current) { if (!current) playing = false }
    LaunchedEffect(playing) {
        val p = player ?: return@LaunchedEffect
        if (!playing) { p.runCatching { pause() }; return@LaunchedEffect }
        if (at >= 0.999f) seek(0f) else if (ended) seek(at)
        ended = false
        // Stopped by an error (its sender away a moment): it opens again from where it was.
        if (p.playbackState == androidx.media3.common.Player.STATE_IDLE) p.runCatching { prepare() }
        if (p.runCatching { play() }.isFailure) { playing = false; return@LaunchedEffect }
        started = true
        // The handle follows the player every frame: its position is its own smooth clock, which holds still while it
        // waits and right after a jump, so the handle never runs ahead and snaps back.
        while (playing) {
            androidx.compose.runtime.withFrameMillis { }
            if (!scrubbing && lengthMs > 0) p.runCatching { currentPosition }.getOrNull()?.let { at = (it.toFloat() / lengthMs).coerceIn(0f, 1f) }
        }
    }
    // A streamed video is read on in the background, from where it's at to its end, into the cache: its sender is on
    // the same Wi-Fi, so it comes far faster than it plays, and from then on playing on or jumping ahead finds it here.
    // Ends when the video is closed or swiped from (the ones either side read only what their player asks for);
    // starts again from wherever a jump lands past what's read.
    LaunchedEffect(player, aheadFrom, current) {
        val uri = item.uri ?: return@LaunchedEffect
        if (!streamed || player == null || !current) return@LaunchedEffect
        val size = streamBytes.takeIf { it > 0 }
            ?: kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) { io.github.engineerdilnawaz.landrop.core.streamSize(uri) }
            ?: return@LaunchedEffect
        streamBytes = size
        // One at a time: a jump starts a new one before the last has let go of where it was writing. From where it's
        // at to the end, then from the start, filling what a jump skipped (what's here already is passed over).
        reader.withLock {
            for (from in listOf(aheadFrom, 0f).distinct()) {
                val spec = androidx.media3.datasource.DataSpec.Builder().setUri(uri).setKey(streamKey).setPosition((from * size).toLong())
                    // Kept in pieces as it comes, so each is here (and on the bar) at once, not only when the whole file is.
                    .setFlags(androidx.media3.datasource.DataSpec.FLAG_ALLOW_CACHE_FRAGMENTATION).build()
                val writer = androidx.media3.datasource.cache.CacheWriter(streamCache(context, write = true).createDataSource(), spec, null, null)
                val done: Boolean = kotlinx.coroutines.coroutineScope {
                    val reading = async(kotlinx.coroutines.Dispatchers.IO) { runCatching { writer.cache() }.isSuccess }
                    try { reading.await() } finally { writer.cancel() }
                }
                // Its sender gone, say: no point reading on from elsewhere.
                if (!done) break
            }
        }
    }
    // How much is in, played or not: it starts reading as the video opens, so the bar fills before Play is tapped,
    // and on to as far as is here unbroken from where it's at.
    LaunchedEffect(player) {
        val p = player ?: return@LaunchedEffect
        while (true) {
            if (streamed && lengthMs > 0) loaded = maxOf(
                (p.runCatching { bufferedPosition }.getOrDefault(0L).toFloat() / lengthMs).coerceIn(0f, 1f),
                cachedReach(streamKey, streamBytes, at),
            )
            volume = deviceVolume()
            delay(POLL_MS)
        }
    }
    LaunchedEffect(muted, player) { player?.let { p -> p.runCatching { p.volume = if (muted) 0f else 1f } } }
    LaunchedEffect(playing, wakeAt, shown) { if (playing && shown) { delay(HIDE_AFTER_MS); shown = false } }
    LaunchedEffect(skip?.n) { if (skip != null) { delay(700); skip = null } }
    fun changeVolume(f: Float) {
        volume = f
        muted = f <= 0.01f
        if (!muted) audio?.runCatching { setStreamVolume(android.media.AudioManager.STREAM_MUSIC, (f * maxVolume).roundToInt().coerceAtLeast(1), 0) }
    }

    Box(
        Modifier.fillMaxSize().pointerInput(Unit) {
            detectTapGestures(
                onTap = { if (shown) shown = false else wake() },
                onDoubleTap = { p ->
                    val ahead = p.x > size.width / 2f
                    // Taps on the same side keep adding up while the last one is still showing: +10, +20…
                    val was = skip?.takeIf { it.ahead == ahead }
                    skip = Skip(ahead, (was?.seconds ?: 0) + SKIP_SECONDS, p, (skip?.n ?: 0) + 1)
                    skipBy(if (ahead) SKIP_SECONDS else -SKIP_SECONDS)
                },
            )
        },
        contentAlignment = Alignment.Center,
    ) {
        // The video and its still picture in one frame, at one shape (the player's once it knows it, the picture's
        // until then), so neither moves or resizes as one hands over to the other. The picture stays over the video
        // until its first frame is on screen and only then fades away, as on YouTube: taken off at once, the moment
        // before that frame reaches the screen shows black.
        val poster = rememberPoster(item)
        val frame = if (sized || poster == null) shape else poster.width.toFloat() / poster.height.coerceAtLeast(1)
        if (player != null || poster != null) Box(Modifier.aspectRatio(frame)) {
            if (player != null) androidx.compose.ui.viewinterop.AndroidView(
                { c -> android.view.TextureView(c).also { player.setVideoTextureView(it) } }, Modifier.matchParentSize(),
                onRelease = { player.runCatching { clearVideoTextureView(it) } },
            )
            val cover by animateFloatAsState(if (player != null && drawn) 0f else 1f, tween(180, delayMillis = 60), label = "poster")
            if (poster != null && cover > 0.01f) androidx.compose.foundation.Image(
                poster, null, Modifier.matchParentSize().graphicsLayer { alpha = cover }, contentScale = androidx.compose.ui.layout.ContentScale.Crop,
            )
        }
        // No picture of it at all (or it won't play): drawn from the file, until it's ready.
        if (poster == null && (player == null || (!started && !prepared))) {
            Picture(
                item.seed, null, Modifier.aspectRatio(item.ratio),
                shape = RectangleShape, uri = item.uri,
            )
        }
        SkipFeedback(skip, Modifier.matchParentSize())
        // Waiting for more of a stream (after a jump past what has loaded, or a slow Wi-Fi): a spinner, always shown.
        val stalled = playing && waiting
        if (stalled) Box(Modifier.size(64.dp).clip(CircleShape).background(Color.Black.copy(alpha = 0.45f)), contentAlignment = Alignment.Center) {
            androidx.compose.material3.CircularProgressIndicator(Modifier.size(32.dp), color = Color.White, strokeWidth = 3.dp)
        }
        val big by animateFloatAsState(if (shown && !stalled && !moving) 1f else 0f, tween(200), label = "play")
        if (big > 0.01f) {
            Box(
                Modifier.graphicsLayer { alpha = big }.size(64.dp).clip(CircleShape).background(Color.Black.copy(alpha = 0.45f)).clickable { toggle() },
                contentAlignment = Alignment.Center,
            ) { Icon(if (playing) Ico.PauseBold else Ico.PlayBold, if (playing) "Pause" else "Play", Modifier.size(32.dp), tint = Color.White) }
        }
        AnimatedVisibility(shown && !moving, Modifier.align(Alignment.BottomCenter), enter = fadeIn(tween(200)), exit = fadeOut(tween(200))) {
            Column(
                Modifier.fillMaxWidth().background(Brush.verticalGradient(listOf(Color.Transparent, Color.Black.copy(alpha = 0.75f))))
                    .then(if (edge) Modifier.windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Horizontal + WindowInsetsSides.Bottom)) else Modifier)
                    .padding(start = 12.dp, end = 12.dp, top = 40.dp, bottom = if (edge) 16.dp else 8.dp),
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    TimeLabel(clock((at * length).toInt()))
                    // Grey behind the handle: how much has loaded (all of it, for a file that's here).
                    SeekBar(
                        at, if (player != null) loaded else 0f, Modifier.weight(1f).padding(horizontal = 10.dp), label = { f -> clock((f * length).toInt()) },
                        onScrub = { f -> scrubbing = true; wake(); seek(f) }, onSeek = { f -> seek(f); scrubbing = false },
                    )
                    TimeLabel(clock(length))
                }
                Row(Modifier.padding(top = 2.dp), verticalAlignment = Alignment.CenterVertically) {
                    PlayerButton(if (playing) Ico.PauseBold else Ico.PlayBold, if (playing) "Pause" else "Play") { toggle() }
                    PlayerButton(Ico.Back10, "Back 10 seconds") { skipBy(-SKIP_SECONDS); wake() }
                    PlayerButton(Ico.Ahead10, "Ahead 10 seconds") { skipBy(SKIP_SECONDS); wake() }
                    Spacer(Modifier.weight(1f))
                    PlayerButton(if (muted) Ico.Muted else Ico.Sound, if (muted) "Sound on" else "Mute") {
                        // Unmuting at no volume would stay silent, so it comes back at a low level.
                        if (muted && volume <= 0.01f) changeVolume(0.3f) else muted = !muted
                        wake()
                    }
                    SeekBar(
                        if (muted) 0f else volume, 0f, Modifier.width(84.dp).padding(end = 6.dp),
                        onScrub = { f -> wake(); changeVolume(f) }, onSeek = { f -> changeVolume(f) },
                    )
                    if (onFullScreen != null && !quiet) PlayerButton(if (fullScreen) Ico.Shrink else Ico.FullScreen, if (fullScreen) "Leave full screen" else "Full screen") { onFullScreen(); wake() }
                }
            }
        }
    }
}

@Composable
private fun TimeLabel(text: String) {
    // Figures all one width, so the time doesn't shuffle as it counts.
    Text(text, fontSize = 12.5.sp, fontWeight = FontWeight.SemiBold, color = Color.White, maxLines = 1, style = androidx.compose.ui.text.TextStyle(fontFeatureSettings = "tnum"))
}

/**
 * A double-tap's answer, on the side it was tapped: a soft half-oval with a ripple spreading from the finger, and
 * "+10" or "−10" with the skip icon. It fades as the skip lets go.
 */
@Composable
private fun SkipFeedback(skip: Skip?, modifier: Modifier) {
    // Kept after it clears, so it can fade out where it was.
    var last by remember { mutableStateOf<Skip?>(null) }
    if (skip != null) last = skip
    val s = last ?: return
    val alpha by animateFloatAsState(if (skip != null) 1f else 0f, tween(if (skip != null) 120 else 300), label = "skip")
    val ripple = remember { Animatable(0f) }
    LaunchedEffect(skip?.n) { if (skip != null) { ripple.snapTo(0f); ripple.animateTo(1f, tween(450)) } }
    if (alpha < 0.01f) return
    Box(modifier.graphicsLayer { this.alpha = alpha }) {
        val half = if (s.ahead) RoundedCornerShape(topStartPercent = 50, bottomStartPercent = 50) else RoundedCornerShape(topEndPercent = 50, bottomEndPercent = 50)
        Box(
            Modifier.align(if (s.ahead) Alignment.CenterEnd else Alignment.CenterStart).fillMaxHeight().fillMaxWidth(0.4f)
                .clip(half).background(Color.Black.copy(alpha = 0.25f))
                .drawBehind {
                    // The ripple, from where the finger was in this half's own coordinates.
                    val x = if (s.ahead) s.at.x - (size.width / 0.4f - size.width) else s.at.x
                    drawCircle(Color.White.copy(alpha = 0.18f * (1f - ripple.value)), radius = size.maxDimension * ripple.value, center = Offset(x, s.at.y))
                },
            contentAlignment = Alignment.Center,
        ) {
            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                Icon(if (s.ahead) Ico.Ahead10 else Ico.Back10, null, Modifier.size(28.dp), tint = Color.White)
                Text((if (s.ahead) "+" else "−") + "${s.seconds}", Modifier.padding(top = 4.dp), fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = Color.White)
            }
        }
    }
}

@Composable
private fun PlayerButton(icon: ImageVector, label: String, onClick: () -> Unit) {
    Box(Modifier.size(40.dp).clip(CircleShape).clickable(onClick = onClick), contentAlignment = Alignment.Center) {
        Icon(icon, label, Modifier.size(22.dp), tint = Color.White)
    }
}

/**
 * A rounded bar: the played part in the accent, what has loaded behind it in soft white, and a white handle. Held, the
 * bar thickens, the handle grows, and `label` (the time there, for a video) floats above it in a small pill. Taps
 * jump, drags scrub; `onSeek` always follows once the finger lifts or is taken away.
 */
@Composable
private fun SeekBar(value: Float, loaded: Float, modifier: Modifier = Modifier, label: ((Float) -> String)? = null, onScrub: (Float) -> Unit, onSeek: (Float) -> Unit) {
    var width by remember { mutableFloatStateOf(1f) }
    var held by remember { mutableStateOf(false) }
    val thumb by animateFloatAsState(if (held) 20f else 14f, spring(0.7f, 600f), label = "thumb")
    val track by animateFloatAsState(if (held) 8f else 5f, spring(0.8f, 600f), label = "track")
    val shownLoaded by animateFloatAsState(loaded.coerceIn(0f, 1f), tween(300), label = "loaded")
    val accent = colors.accentFill
    val density = LocalDensity.current
    val at = value.coerceIn(0f, 1f)
    Box(
        modifier.height(32.dp)
            .onSizeChanged { width = it.width.toFloat().coerceAtLeast(1f) }
            .pointerInput(Unit) {
                detectTapGestures(onPress = {
                    val f = (it.x / width).coerceIn(0f, 1f)
                    held = true; onScrub(f)
                    tryAwaitRelease(); held = false
                    onSeek(f)
                })
            }
            .pointerInput(Unit) {
                var last = 0f
                detectHorizontalDragGestures(
                    onDragStart = { held = true; last = (it.x / width).coerceIn(0f, 1f) },
                    onDragEnd = { held = false; onSeek(last) }, onDragCancel = { held = false; onSeek(last) },
                ) { change: PointerInputChange, _: Float -> last = (change.position.x / width).coerceIn(0f, 1f); onScrub(last) }
            },
        contentAlignment = Alignment.CenterStart,
    ) {
        Box(Modifier.fillMaxWidth().height(track.dp).clip(Pill).background(Color.White.copy(alpha = 0.22f))) {
            Box(Modifier.fillMaxWidth(shownLoaded).fillMaxHeight().clip(Pill).background(accent.copy(alpha = 0.4f)))
            Box(Modifier.fillMaxWidth(at).fillMaxHeight().clip(Pill).background(accent))
        }
        Box(
            Modifier.graphicsLayer { translationX = at * width - with(density) { thumb.dp.toPx() } / 2 }.size(thumb.dp).clip(CircleShape).background(Color.White),
            contentAlignment = Alignment.Center,
        ) { Box(Modifier.size((thumb * 0.36f).dp).clip(CircleShape).background(accent)) }
        // The time under the finger, above the handle, while it's held.
        if (label != null) {
            val tip by animateFloatAsState(if (held) 1f else 0f, tween(150), label = "tip")
            if (tip > 0.01f) {
                var tipWidth by remember { mutableFloatStateOf(0f) }
                Text(
                    label(at),
                    Modifier
                        .onSizeChanged { tipWidth = it.width.toFloat() }
                        .graphicsLayer {
                            alpha = tip
                            translationX = (at * width - tipWidth / 2).coerceIn(0f, (width - tipWidth).coerceAtLeast(0f))
                            translationY = -with(density) { 30.dp.toPx() } * tip
                        }
                        .clip(Pill).background(Color.Black.copy(alpha = 0.75f)).padding(horizontal = 10.dp, vertical = 4.dp),
                    fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = Color.White, maxLines = 1,
                    style = androidx.compose.ui.text.TextStyle(fontFeatureSettings = "tnum"),
                )
            }
        }
    }
}

/**
 * An album's every photo and video, as on the laptop: a grid three across, Select to pick some (or press and hold
 * one), and Download all floating at the foot. A tap opens one full screen. The filter in the header shows only
 * photos, videos or files; picking and Download all act on what's shown.
 */
@Composable
fun AlbumGrid(
    from: String, at: Long, items: List<MediaItem>, files: List<AlbumFile>,
    /** Its files streamed to you and stopped by their sender: blurred, not opened, not saved, as its photos are. */
    stoppedFiles: Set<String>,
    /** Its files copied here rather than streamed: yours to keep whatever their sender does. */
    savedFiles: Set<String>,
    /** Its songs and recordings, by message: Audio shows them apart from its other files, and each plays in its tile. */
    audioFiles: Map<String, AlbumAudio>,
    /** Puts these of the album's files (not its photos and videos) in Downloads; how many went. */
    onSaveFiles: suspend (List<AlbumFile>) -> Int,
    onFile: (AlbumFile) -> Unit, onOpen: (Int) -> Unit,
    /** Your own streamed one: whether you've stopped sharing it (null for anything else), and to stop or share again. */
    sharing: (MediaItem) -> Boolean? = { null },
    onSharing: (List<MediaItem>, stop: Boolean) -> Unit = { _, _ -> },
    /** How many of it are still on their way: their places shimmer at its end until each arrives, as on the laptops. */
    toCome: Int = 0,
    /** Its sender gone or the album stopped: what's still to come won't, so its places stay still instead of shimmering. */
    toComeStill: Boolean = false,
    /** Its files greyed as stopped: `stoppedFiles`, and your own stopped ones, which still open. */
    greyedFiles: Set<String> = stoppedFiles,
    onDismiss: () -> Unit,
) {
    val scope = rememberCoroutineScope()
    val context = androidx.compose.ui.platform.LocalContext.current
    val toaster = LocalToaster.current
    var picked by remember { mutableStateOf<Set<String>?>(null) }
    var picking by rememberSaveable { mutableStateOf("all") }
    // Some of it stopped by its sender and some copied here: Saved shows what Download all still saves.
    val mixed = (items.any { !it.streamed } || savedFiles.isNotEmpty()) && (items.any { it.stopped } || stoppedFiles.isNotEmpty())
    // Saved goes back to All once nothing of it is stopped any more.
    val show = if (picking == "saved" && !mixed) "all" else picking
    var filtering by remember { mutableStateOf(false) }
    var more by remember { mutableStateOf(false) }
    BackHandler { if (picked != null) picked = null else onDismiss() }
    fun toggle(key: String) { picked = picked.orEmpty().let { if (key in it) it - key else it + key } }
    // What the grid shows, each with where it sits in the album, which is what opening one goes by.
    val shown = remember(items, show) {
        items.withIndex().filter { (_, m) ->
            when (show) { "photos" -> m.video == null; "videos" -> m.video != null; "files", "audio" -> false; "saved" -> !m.streamed; else -> true }
        }
    }
    val shownFiles = when (show) {
        "all" -> files; "files" -> files.filter { it.id !in audioFiles }; "audio" -> files.filter { it.id in audioFiles }
        "saved" -> files.filter { it.id in savedFiles }; else -> emptyList()
    }
    val shownMedia = shown.map { it.value }
    // As on the laptops: who sent it, and "Today · 6 photos".
    val kind = when { files.isNotEmpty() -> "items"; items.all { it.video == null } -> "photos"; else -> "photos and videos" }
    val subtitle = "${dayLabel(at)} · ${(items.size + files.size + toCome).grouped()} $kind"
    val p = picked.orEmpty()
    val playingId = LocalPlayer.current.current
    // As the composer's Attached: on the chat's wallpaper, each in your bubble's frame, Download all at the foot.
    WallpaperGrid(
        picked != null, toTop = true,
        // A photo or video kept on this phone, as its tile reads it.
        ahead = { n -> shown.getOrNull(n)?.value?.takeIf { it.small == null }?.uri?.takeIf { it.startsWith("file:") }?.let { prefetchStill(context, it, io.github.engineerdilnawaz.landrop.core.GRID_THUMB_PX) } },
        header = { picking ->
            if (picking) SelectingHeader(p.size, shown.isNotEmpty() && p.size == shown.size, onAll = { picked = if (it) shownMedia.map { m -> m.key }.toSet() else emptySet() }) { picked = null }
            // Select and Download all under ⋮, so the name has the room; the filter floats at the foot.
            else Header(from, subtitle = subtitle, back = onDismiss) {
                IconButton(onClick = { more = true }) { Icon(Ico.More, "More", tint = colors.foreground) }
            }
        },
        footer = { picking ->
            if (picking) {
                // Your own streamed ones picked: Stop sharing them, or Share again once every one of them is stopped.
                val own = shownMedia.filter { it.key in p && sharing(it) != null }
                val again = own.isNotEmpty() && own.all { sharing(it) == true }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    GridButton(Ico.Save, if (p.isEmpty()) "Save" else "Save ${p.size.grouped()}", enabled = p.isNotEmpty(), modifier = Modifier.weight(1f)) {
                        scope.launch { saveMediaToGallery(context, toaster, shownMedia.filter { it.key in p && !it.stopped }); picked = null }
                    }
                    if (own.isNotEmpty()) GridButton(
                        if (again) Ico.Stream else Ico.Unshare, if (again) "Share again" else "Stop sharing", danger = !again, modifier = Modifier.weight(1f),
                    ) { onSharing(own.filter { sharing(it) == again }, !again); picked = null }
                }
            } else Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
                // The song playing, floating over the grid just above the filter: its controls wherever you scroll.
                val now = playingId?.let { id -> files.firstOrNull { it.id == id } }
                val sound = now?.let { audioFiles[it.id] }
                androidx.compose.animation.AnimatedVisibility(
                    now != null && sound != null,
                    enter = androidx.compose.animation.fadeIn(tween(220)) + androidx.compose.animation.expandVertically(tween(260), expandFrom = Alignment.Bottom),
                    exit = androidx.compose.animation.fadeOut(tween(160)) + androidx.compose.animation.shrinkVertically(tween(220), shrinkTowards = Alignment.Bottom),
                ) {
                    // Kept while it leaves, so it doesn't empty as it goes.
                    val last = remember { mutableStateOf(now to sound) }
                    if (now != null && sound != null) last.value = now to sound
                    val (f, s) = last.value
                    if (f != null && s != null) NowPlayingStrip(f.name, s, Modifier.padding(bottom = 12.dp)) { onFile(f) }
                }
                // The filter, floating at the foot: its kind named while one is on, so a shorter grid is never a surprise.
                Row(
                    Modifier.clip(Pill).background(colors.accentFill).clickable { filtering = true }.padding(horizontal = 22.dp, vertical = 13.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(Ico.Sliders, null, Modifier.size(20.dp), tint = Color.White)
                    Spacer(Modifier.size(8.dp))
                    Text(if (show == "all") "Filter" else "Filter · ${showLabel(show)}", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = Color.White)
                }
            }
        },
    ) {
        items(shown.size, key = { shown[it].value.key }) { n ->
            val (i, item) = shown[n]
            AlbumTile(item, picked, Modifier.aspectRatio(1f), stopped = sharing(item) == true || item.stopped, onLong = { if (picked == null) picked = setOf(item.key) else toggle(item.key) }) {
                if (picked != null) toggle(item.key) else if (!item.stopped) onOpen(i)
            }
        }
        // Its files after its photos and videos, a tile each in the same grid, as in the chat and on the laptops.
        items(shownFiles.size, key = { "file:${shownFiles[it].id}" }) { n ->
            val f = shownFiles[n]
            val stopped = f.id in stoppedFiles
            val look = Modifier.pickedFrame(16.dp).stoppedBlur(f.id in greyedFiles).clickable(enabled = !stopped, onClickLabel = "Open ${f.name}") { if (picked == null) onFile(f) }
            val sound = audioFiles[f.id]
            // Streamed ones say so, as its photos and videos do.
            Box {
                if (sound != null) AlbumAudioTile(f.name, sound, stopped, picked == null, Modifier.aspectRatio(1f).then(look))
                else FileTypeTile(f.name, Modifier.aspectRatio(1f).then(look))
                if (f.id !in savedFiles) StreamBadge(Modifier.align(Alignment.TopStart))
            }
        }
        if (show == "all") items(toCome, key = { "to-come:$it" }) {
            Box(Modifier.aspectRatio(1f).pickedFrame(16.dp).background(colors.field)) { if (toComeStill) PictureAway() else PictureLoading() }
        }
        if (shown.isEmpty() && shownFiles.isEmpty()) item(span = { GridItemSpan(maxLineSpan) }) {
            Text(
                "Nothing like that in this album", Modifier.fillMaxWidth().padding(vertical = 48.dp), fontSize = 14.sp, color = colors.muted,
                textAlign = androidx.compose.ui.text.style.TextAlign.Center,
            )
        }
    }
    if (more) Sheet({ more = false }, "Album") {
        SheetItem("Select", Ico.TickSquare, enabled = shown.isNotEmpty() || shownFiles.isNotEmpty()) { more = false; picked = emptySet() }
        if (shownMedia.any { !it.stopped } || shownFiles.any { it.id !in stoppedFiles }) SheetItem("Download all", Ico.Save) {
            more = false
            scope.launch {
                // What its sender stopped sharing isn't yours to keep: only the rest go.
                val keep = shownMedia.filterNot { it.stopped }
                if (keep.isNotEmpty()) saveMediaToGallery(context, toaster, keep)
                val these = shownFiles.filterNot { it.id in stoppedFiles }
                if (these.isNotEmpty()) {
                    val saved = onSaveFiles(these)
                    toaster.show(if (saved == these.size) "Saved ${if (saved == 1) "1 file" else "${saved.grouped()} files"} to Downloads" else "Couldn't save ${(these.size - saved).grouped()} of ${these.size.grouped()} files", alert = saved != these.size)
                }
            }
        }
    }
    if (filtering) Sheet({ filtering = false }, "Show") {
        // Only the kinds this album has.
        val kinds = listOfNotNull(
            "all" to "All",
            ("photos" to "Photos").takeIf { items.any { it.video == null } },
            ("videos" to "Videos").takeIf { items.any { it.video != null } },
            ("audio" to "Audio").takeIf { audioFiles.isNotEmpty() },
            ("files" to "Files").takeIf { files.any { it.id !in audioFiles } },
            ("saved" to "Saved").takeIf { mixed },
        )
        // One under another; picking one shows it and closes.
        for ((id, label) in kinds) RadioRow(label, null, show == id) { picking = id; filtering = false }
    }
}

/** A filter's name, as its row in the Show sheet says it. */
/** An album's file: its message and name (an album can hold several of one name). */
data class AlbumFile(val id: String, val name: String)

/** An album's song or recording: which message it is, where it plays from (null while it can't), and its length. */
data class AlbumAudio(val id: String, val sound: String?, val seconds: Int)

/**
 * A song in an album's grid: its type, with a play button that plays it right there. The one playing shows a wave
 * swaying in place of its type; the strip above the filter has its controls. Anywhere else on it opens it full screen.
 */
@Composable
private fun AlbumAudioTile(name: String, a: AlbumAudio, stopped: Boolean, canPlay: Boolean, modifier: Modifier) {
    val player = LocalPlayer.current
    val current = player.current == a.id
    val playing = player.isPlaying(a.id)
    val ext = fileExt(name)
    val colour = extColour(ext)
    val (top, bottom) = artColours[abs(name.hashCode()) % artColours.size]
    // The one playing on its cover's colours, as the strip above the filter.
    val lit by androidx.compose.animation.core.animateFloatAsState(if (current) 1f else 0f, tween(300), label = "lit")
    Box(
        modifier.background(colour.copy(alpha = 0.16f)).drawBehind { if (lit > 0f) drawRect(Brush.horizontalGradient(listOf(Color(top), Color(bottom))), alpha = lit) },
        contentAlignment = Alignment.Center,
    ) {
        Box(Modifier.size(56.dp).clip(Squircle(16.dp)).background(androidx.compose.ui.graphics.lerp(colour, Color.White.copy(alpha = 0.18f), lit)), contentAlignment = Alignment.Center) {
            androidx.compose.animation.Crossfade(current, label = "song") { on ->
                if (on) Wave(name, 1f, playing, Color.White, Color.White, Modifier.size(32.dp, 26.dp), count = 5)
                else Text(ext, fontSize = 13.sp, fontWeight = FontWeight.Bold, color = Color.White)
            }
        }
        if (a.sound != null && !stopped) Box(
            Modifier.align(Alignment.BottomEnd).padding(8.dp).size(34.dp).clip(CircleShape).background(colors.accentFill)
                .clickable(enabled = canPlay, onClickLabel = if (playing) "Pause" else "Play") { player.toggle(a.id, name, a.seconds, a.sound) },
            contentAlignment = Alignment.Center,
        ) { PlayMark(playing, Color.White, 12.dp) }
    }
}

/**
 * The album's song playing, floating above its filter on its cover's colours: play or pause, its name and time, a wave
 * swaying while it plays, and ✕ to stop it; a line along its foot fills as it plays. A tap on it opens it full screen.
 */
@Composable
private fun NowPlayingStrip(name: String, a: AlbumAudio, modifier: Modifier = Modifier, onOpen: () -> Unit) {
    val player = LocalPlayer.current
    val playing = player.isPlaying(a.id)
    val progress = player.at(a.id)
    val (top, bottom) = artColours[abs(name.hashCode()) % artColours.size]
    Column(
        modifier.widthIn(max = 480.dp).fillMaxWidth().clip(Squircle(20.dp))
            .background(Brush.horizontalGradient(listOf(Color(top), Color(bottom)))).clickable(onClickLabel = "Open $name", onClick = onOpen),
    ) {
        Row(Modifier.padding(start = 10.dp, end = 2.dp, top = 10.dp, bottom = 9.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(
                Modifier.size(42.dp).clip(CircleShape).background(Color.White).clickable(onClickLabel = if (playing) "Pause" else "Play") {
                    player.toggle(a.id, name, a.seconds, a.sound)
                },
                contentAlignment = Alignment.Center,
            ) { PlayMark(playing, Color(bottom), 15.dp) }
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Text(name, fontSize = 14.5.sp, fontWeight = FontWeight.SemiBold, color = Color.White, maxLines = 1, overflow = TextOverflow.Ellipsis)
                val seconds = player.length(a.id, a.seconds)
                Text(
                    if (seconds > 0) "${clock((progress * seconds).toInt())} / ${clock(seconds)}" else if (playing) "Playing" else "Paused",
                    fontSize = 12.5.sp, color = Color.White.copy(alpha = 0.85f), maxLines = 1,
                )
            }
            Wave(name, 1f, playing, Color.White, Color.White, Modifier.padding(start = 8.dp).size(36.dp, 22.dp), count = 6)
            IconButton(onClick = { player.stop() }) { Icon(Ico.Close, "Stop", Modifier.size(20.dp), tint = Color.White) }
        }
        Box(Modifier.fillMaxWidth().height(3.dp).background(Color.White.copy(alpha = 0.3f))) {
            Box(Modifier.fillMaxWidth(progress.coerceIn(0f, 1f)).fillMaxHeight().background(Color.White))
        }
    }
}

private fun showLabel(show: String) = when (show) { "photos" -> "Photos"; "videos" -> "Videos"; "files" -> "Files"; "audio" -> "Audio"; "saved" -> "Saved"; else -> "All" }

private const val STREAM_CACHE_PIECE = 2L * 1024 * 1024

/**
 * Reads through the cache, fetching from the stream what it hasn't got. Only the reading on in the background
 * (`write`) keeps what it fetches: the player only reads, as a player that kept its own would hold the rest of the
 * file to itself while it's open and the reading on would wait on it.
 */
/**
 * Streams come from another device: its redirect is never followed, as a hostile one could point the player at this
 * phone's own localhost or the rest of the Wi-Fi. One client for every player, so they share its connections.
 */
private val streamClient by lazy {
    okhttp3.OkHttpClient.Builder().connectTimeout(8, java.util.concurrent.TimeUnit.SECONDS).readTimeout(8, java.util.concurrent.TimeUnit.SECONDS)
        .followRedirects(false).followSslRedirects(false).build()
}

private fun streamCache(context: android.content.Context, write: Boolean) = androidx.media3.datasource.cache.CacheDataSource.Factory()
    .setCache(StreamCache.of(context))
    .setUpstreamDataSourceFactory(androidx.media3.datasource.okhttp.OkHttpDataSource.Factory(streamClient))
    .setCacheWriteDataSinkFactory(if (write) androidx.media3.datasource.cache.CacheDataSink.Factory().setCache(StreamCache.of(context)).setFragmentSize(STREAM_CACHE_PIECE) else null)

/**
 * How far a streamed file is here unbroken from `from` (a share of it), as a share of it: the seek bar shows it
 * loaded up to there. `from` itself when nothing is, there.
 */
private fun cachedReach(key: String, size: Long, from: Float): Float = runCatching {
    val cache = StreamCache.peek() ?: return from
    if (size <= 0) return from
    val at = (from.coerceIn(0f, 1f) * size).toLong().coerceAtMost(size - 1)
    val run = cache.getCachedLength(key, at, size - at)
    if (run <= 0) from else ((at + run).toFloat() / size).coerceIn(0f, 1f)
}.getOrDefault(from)

/** One album item, square in the grid; a pick mark while picking, shrinking a touch when picked. */
@Composable
internal fun AlbumTile(item: MediaItem, picked: Set<String>?, modifier: Modifier, onLong: () -> Unit,
                       /** In your bubble's frame, as the album's grid is; plain rounded where it isn't (chat info). */
                       framed: Boolean = true,
                       /** Stream off: its picture blurred where it is, its marks left sharp, as on the laptop. */
                       stopped: Boolean = false, onTap: () -> Unit) {
    val on = picked?.contains(item.key) == true
    val press by animateFloatAsState(if (on) 0.9f else 1f, spring(0.6f, 500f), label = "pick")
    Box(modifier.graphicsLayer { scaleX = press; scaleY = press }.then(if (framed) Modifier.pickedFrame(16.dp) else Modifier.clip(Squircle(10.dp))).combinedClickable(onLongClick = onLong, onClick = onTap)) {
        // Streamed to this phone: its sender's preview, kept here.
        // Its small picture from its sender's computer, where there is one: a few KB, kept here so it shows at once next time.
        val small = item.small?.takeIf { item.sharp == null }
        val preview = if (small == null && (item.thumb != null || item.sharp != null) && item.uri?.startsWith("http") != false) rememberPoster(item) else null
        val shown = SlowPictures.shown(item.message)
        Box(Modifier.matchParentSize().stoppedBlur(stopped)) {
            if (!shown) Box(Modifier.matchParentSize().background(colors.field)) { PictureLoading() }
            else if (small != null) Picture(item.seed, 1f, shape = RectangleShape, tallest = 1f, uri = small, kept = item.thumb, fallback = item.uri, keep = "thumb:${item.message}")
            else if (preview != null) androidx.compose.foundation.Image(preview, null, Modifier.matchParentSize(), contentScale = androidx.compose.ui.layout.ContentScale.Crop)
            // Nothing of it to show or read (stopped or away with no preview): its place, still, as in the chat.
            else if (item.uri == null) PictureAway(video = item.video != null)
            else Picture(item.seed, 1f, shape = RectangleShape, tallest = 1f, uri = item.uri, kept = item.thumb, px = io.github.engineerdilnawaz.landrop.core.GRID_THUMB_PX)
            // A GIF or sticker plays over its still once it's read.
            if (shown && item.gif) item.uri?.let { src -> rememberAnimated(src)?.let { Animated(it, Modifier.matchParentSize()) } }
        }
        // A video shows its play mark, not its length.
        if (item.video != null) Box(Modifier.align(Alignment.Center).size(40.dp).clip(CircleShape).background(Color.Black.copy(alpha = 0.45f)), contentAlignment = Alignment.Center) {
            PlayMark(playing = false, Color.White, 16.dp)
        }
        if (item.gif && !item.name.endsWith(".webp", true)) Badge("GIF", Modifier.align(Alignment.TopStart).padding(6.dp))
        // Streamed: kept on its sender's phone, played and opened from there. On solid accent, clear over any picture.
        else if (item.streamed) StreamBadge(Modifier.align(Alignment.TopStart))
        if (picked != null) PickMark(on, Modifier.align(Alignment.TopEnd).padding(6.dp))
    }
}

/** Streamed: kept on its sender's device, played and opened from there. On solid accent, clear over any picture. */
@Composable
internal fun StreamBadge(modifier: Modifier) = Box(
    modifier.padding(6.dp).size(24.dp).clip(CircleShape).background(colors.accentFill),
    contentAlignment = Alignment.Center,
) { Icon(Ico.Stream, "Streamed", Modifier.size(14.dp), tint = Color.White) }

/** Every photo and video among these messages, oldest first, so a viewer swipes through them all. */
internal fun mediaOf(messages: List<io.github.engineerdilnawaz.landrop.core.Message>, attachments: Map<String, Attach>): List<MediaItem> = messages.flatMap { m ->
    val from = whoSent(m.senderId, m.senderName)
    when (val a = attachments[m.id]) {
        is Attach.Photo -> listOf(MediaItem(m.id, a.seed, a.ratio, null, a.moves && !a.stopped, from, m.createdAt, mediaName(m.createdAt, 0, if (a.gif) "gif" else if (a.moves) "webp" else "jpg"), a.uri, streamed = a.streamed, ownStopped = a.stopped.takeIf { a.streamed }))
        is Attach.Video -> listOf(MediaItem(m.id, a.seed, a.ratio, a.seconds, false, from, m.createdAt, mediaName(m.createdAt, 0, "mp4"), a.uri, streamed = a.streamed, size = m.attachment?.size ?: 0, ownStopped = a.stopped.takeIf { a.streamed }))
        is Attach.Album -> albumItems(m, a, from).filterNot { it.stopped }
        // Streamed to this phone, or a Lounge one not here yet: shown from its sender's preview, opened from them
        // while they're here. Stopped by its sender (nothing of it left to show): not among them.
        is Attach.File -> if ((a.streamed || a.held) && (a.thumb != null || a.stream != null) && (a.video || isPhotoName(a.name))) listOf(
            MediaItem(
                m.id, m.id.hashCode(), m.attachment?.ratio ?: if (a.video) 16f / 10f else 4f / 3f, if (a.video) m.attachment?.seconds ?: 0 else null,
                a.name.endsWith(".gif", true) || a.name.endsWith(".webp", true), from, m.createdAt, a.name, a.stream, a.thumb, streamed = a.streamed, sharp = a.preview, stopped = a.unshared, size = m.attachment?.size ?: 0, small = a.small,
            ),
        ) else emptyList()
        else -> emptyList()
    }
}

/** An album's photos and videos as viewer items, pictures first as in its tiles; its files open on their own. */
/**
 * Saves photos and videos into the Gallery's LANDrop album, one after another off the main thread, and says how it
 * went. A long batch says it has started, so the wait shows.
 */
internal suspend fun saveMediaToGallery(
    context: android.content.Context, toaster: Toaster, items: List<MediaItem>,
    /** Other files, by where they are and their name: they go to Downloads, said in the same toast. */
    files: List<Pair<String, String>> = emptyList(),
) {
    val here = items.filter { it.uri != null }
    if (here.isEmpty() && files.isEmpty()) { toaster.show("Nothing here to save yet", alert = true); return }
    if (files.isNotEmpty()) {
        val all = here.size + files.size
        if (all > 3) toaster.show("Saving ${all.grouped()} items…")
        val media = here.count { saveToGallery(context, it.uri!!, it.name, video = it.video != null) }
        val docs = files.count { (uri, name) -> saveToDownloads(context, uri, name) }
        val parts = listOfNotNull(
            media.takeIf { it > 0 }?.let { "${it.grouped()} to Gallery" },
            docs.takeIf { it > 0 }?.let { "${it.grouped()} to Downloads" },
        )
        toaster.show(
            if (parts.isEmpty()) "Couldn't save them" else "Saved " + parts.joinToString(" and ") + if (media + docs < all) " (${(all - media - docs).grouped()} couldn't be saved)" else "",
            alert = media + docs < all,
        )
        return
    }
    val kind = when {
        here.all { it.video == null } -> if (here.size == 1) "photo" else "photos"
        here.all { it.video != null } -> if (here.size == 1) "video" else "videos"
        else -> "items"
    }
    if (here.size > 3) toaster.show("Saving ${here.size.grouped()} $kind to Gallery…")
    val saved = here.count { saveToGallery(context, it.uri!!, it.name, video = it.video != null) }
    toaster.show(
        when {
            saved == here.size -> if (saved == 1) "Saved to Gallery" else "Saved ${saved.grouped()} $kind to Gallery"
            saved == 0 -> "Couldn't save to Gallery"
            else -> "Saved ${saved.grouped()} of ${here.size.grouped()} to Gallery"
        },
        alert = saved != here.size,
    )
}

internal fun albumItems(m: io.github.engineerdilnawaz.landrop.core.Message, a: Attach.Album, from: String) =
    a.tiles.filter { it.picture }.mapIndexed { i, t ->
        val video = t.seconds != null
        val stopped = t.streamed && t.stopped && m.senderId != "self"
        MediaItem("${m.id}/$i", t.seed, if (i % 2 == 0) 4f / 3f else 3f / 4f, t.seconds, t.moving != null && !stopped, from, m.createdAt, mediaName(m.createdAt, i, if (video) "mp4" else t.moving ?: "jpg"), t.uri ?: t.stream, t.thumb, t.streamed, t.message ?: m.id, t.preview, stopped = stopped, small = t.small,
            ownStopped = t.stopped.takeIf { t.streamed && m.senderId == "self" })
    }

/** A camera-style file name for a sample photo or video: IMG_20261206_142530.jpg. */
private fun mediaName(at: Long, n: Int, ext: String): String =
    (if (ext == "mp4") "VID_" else "IMG_") + mediaStamp.format(java.time.Instant.ofEpochMilli(at + n * 1000L)) + ".$ext"

/** One for every name: making one each was most of the work of listing a chat of tens of thousands. */
private val mediaStamp = java.time.format.DateTimeFormatter.ofPattern("yyyyMMdd_HHmmss", java.util.Locale.US).withZone(java.time.ZoneId.systemDefault())
