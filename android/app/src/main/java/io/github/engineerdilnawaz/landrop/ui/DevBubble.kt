package io.github.engineerdilnawaz.landrop.ui

import androidx.compose.ui.draw.rotate
import androidx.compose.animation.core.animateFloat
import android.app.Activity
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.os.Handler
import android.os.Looper
import android.view.PixelCopy
import android.view.WindowManager
import android.view.inspector.WindowInspector
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.spring
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material3.MaterialTheme
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.engineerdilnawaz.landrop.core.DevIssue
import io.github.engineerdilnawaz.landrop.core.DevLog
import io.github.engineerdilnawaz.landrop.core.VIDEO_MAX_BYTES
import io.github.engineerdilnawaz.landrop.core.keepVideo
import io.github.engineerdilnawaz.landrop.core.fixLabel
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlin.coroutines.resume
import kotlin.math.roundToInt

/**
 * Where the floating button rests and what it's doing, the same in every window it shows in: the app's own, and over
 * each sheet or dialog (those are windows of their own, drawn over the app's).
 */
private object Bubble {
    val x = Animatable(-1f)
    var y by mutableFloatStateOf(-1f)
    var hidden by mutableStateOf(false)
    var open by mutableStateOf(false)
    /** Opened from over a sheet or dialog: its panel goes in a window of its own, over that one. */
    var over by mutableStateOf(false)
    var screen by mutableStateOf<String?>(null)
}

/**
 * Developer mode's floating button, over every screen. A tap takes a picture of the screen as it is (without the
 * button), then opens the list of issues, where a new one starts with that picture attached.
 */
@Composable
fun BoxScope.DevBubble() {
    val on by DevLog.on.collectAsStateWithLifecycle()
    if (!on) return
    val issues by DevLog.issues.collectAsStateWithLifecycle()
    val activity = androidx.activity.compose.LocalActivity.current ?: return
    val scope = rememberCoroutineScope()
    val density = LocalDensity.current
    // It rests against the left or right edge; let go anywhere and it slides to the nearer one.
    val window = androidx.compose.ui.platform.LocalWindowInfo.current.containerSize
    val size = with(density) { 60.dp.toPx() }
    val margin = with(density) { 6.dp.toPx() }
    val x = Bubble.x
    // The window's width isn't known on the first frame: it starts on the right once it is.
    LaunchedEffect(window.width) { if (window.width > 0 && x.value < 0f) x.snapTo(window.width - size - margin) }
    if (Bubble.y < 0f) Bubble.y = with(density) { 160.dp.toPx() }

    if (Bubble.open) {
        val close = { Bubble.open = false; Bubble.over = false; Bubble.screen = null }
        if (!Bubble.over) IssuesPanel(Bubble.screen, onDismiss = close)
        else androidx.compose.ui.window.Dialog(
            onDismissRequest = close,
            // Back is the panel's own, as it is in the app's window.
            androidx.compose.ui.window.DialogProperties(dismissOnBackPress = false, dismissOnClickOutside = false, usePlatformDefaultWidth = false, decorFitsSystemWindows = false),
        ) {
            // A dialog has a window of its own: its status bar icons follow the theme, as the app's do.
            val view = androidx.compose.ui.platform.LocalView.current
            val dark = colors.dark
            androidx.compose.runtime.SideEffect {
                (view.parent as? androidx.compose.ui.window.DialogWindowProvider)?.window?.let {
                    androidx.core.view.WindowCompat.getInsetsController(it, view).apply { isAppearanceLightStatusBars = !dark; isAppearanceLightNavigationBars = !dark }
                }
            }
            Box(Modifier.fillMaxSize()) {
                IssuesPanel(Bubble.screen, onDismiss = close)
                // The app's toasts are under this window: its own show here.
                ToastHost(LocalToaster.current, Modifier.align(Alignment.BottomCenter))
            }
        }
    }
    if (Bubble.open || Bubble.hidden || x.value < 0f) return
    Box(
        Modifier.align(Alignment.TopStart).offset { IntOffset(x.value.roundToInt(), Bubble.y.roundToInt()) }.size(60.dp)
            .pointerInput(window) {
                detectDragGestures(
                    onDragEnd = {
                        val edge = if (x.value + size / 2 < window.width / 2) margin else window.width - size - margin
                        scope.launch { x.animateTo(edge, spring(dampingRatio = 0.7f, stiffness = Spring.StiffnessMediumLow)) }
                    },
                ) { change, drag ->
                    change.consume()
                    scope.launch { x.snapTo((x.value + drag.x).coerceIn(0f, window.width - size)) }
                    Bubble.y = (Bubble.y + drag.y).coerceIn(0f, window.height - size)
                }
            },
    ) { BubbleFace(issues.count { !it.uploaded }) { scope.launch { shoot(activity, over = false) } } }
}

/**
 * The floating button over a sheet or dialog, where the one in the app's window can't be seen: called inside it, it
 * shows in a small window of its own over that one, where the button rests. Moved only in the app's own window.
 */
@Composable
fun DevBubbleOver() {
    val on by DevLog.on.collectAsStateWithLifecycle()
    if (!on) return
    val issues by DevLog.issues.collectAsStateWithLifecycle()
    val activity = androidx.activity.compose.LocalActivity.current ?: return
    val scope = rememberCoroutineScope()
    if (Bubble.open || Bubble.hidden || Bubble.x.value < 0f) return
    val at = IntOffset(Bubble.x.value.roundToInt(), Bubble.y.roundToInt())
    val place = remember(at) {
        object : androidx.compose.ui.window.PopupPositionProvider {
            override fun calculatePosition(
                anchorBounds: androidx.compose.ui.unit.IntRect, windowSize: androidx.compose.ui.unit.IntSize,
                layoutDirection: androidx.compose.ui.unit.LayoutDirection, popupContentSize: androidx.compose.ui.unit.IntSize,
            ) = at
        }
    }
    androidx.compose.ui.window.Popup(popupPositionProvider = place, properties = androidx.compose.ui.window.PopupProperties(focusable = false, clippingEnabled = false)) {
        Box(Modifier.size(60.dp)) { BubbleFace(issues.count { !it.uploaded }) { scope.launch { shoot(activity, over = true) } } }
    }
}

/** The red button, with the count of issues not yet uploaded over its top edge, outside its circle, so none of it is cut off. */
@Composable
private fun BoxScope.BubbleFace(waiting: Int, onTap: () -> Unit) {
    Box(
        Modifier.align(Alignment.BottomStart).size(52.dp)
            .clip(CircleShape).background(colors.danger.copy(alpha = 0.92f))
            .clickable(onClick = onTap),
        contentAlignment = Alignment.Center,
    ) {
        Icon(Ico.Feedback, "Write an issue", Modifier.size(24.dp), tint = Color.White)
    }
    if (waiting > 0) {
        Box(
            Modifier.align(Alignment.TopEnd).height(20.dp).widthIn(min = 20.dp).clip(CircleShape).background(colors.foreground).padding(horizontal = 5.dp),
            contentAlignment = Alignment.Center,
        ) { Text("$waiting", fontSize = 11.sp, fontWeight = FontWeight.Bold, color = colors.panel) }
    }
}

/** Two frames without the button, then the screen's picture, then the issues. */
private suspend fun shoot(activity: Activity, over: Boolean) {
    Bubble.hidden = true
    withFrameNanos {}
    withFrameNanos {}
    val bitmap = capture(activity)
    Bubble.hidden = false
    Bubble.screen = bitmap?.let { withContext(Dispatchers.IO) { DevLog.keepShot(it) } }
    Bubble.over = over
    Bubble.open = true
}

/** The app as it's drawn now: its window, then each sheet, dialog or menu open over it, each a window of its own. */
private suspend fun capture(activity: Activity): Bitmap? {
    val base = activity.window.decorView
    val bitmap = suspendCancellableCoroutine<Bitmap?> { done ->
        if (base.width == 0 || base.height == 0) return@suspendCancellableCoroutine done.resume(null)
        val bitmap = Bitmap.createBitmap(base.width, base.height, Bitmap.Config.ARGB_8888)
        PixelCopy.request(activity.window, bitmap, { result -> done.resume(if (result == PixelCopy.SUCCESS) bitmap else null) }, Handler(Looper.getMainLooper()))
    } ?: return null
    // A window that can't be drawn this way is left out rather than losing the whole picture.
    runCatching {
        val canvas = Canvas(bitmap)
        val origin = IntArray(2).also { base.getLocationOnScreen(it) }
        WindowInspector.getGlobalWindowViews().filter { it !== base && it.isShown && it.width > 0 && it.height > 0 }.forEach { view ->
            runCatching {
                val params = view.layoutParams as? WindowManager.LayoutParams
                if (params != null && params.flags and WindowManager.LayoutParams.FLAG_DIM_BEHIND != 0) {
                    canvas.drawColor(android.graphics.Color.argb((params.dimAmount * 255).roundToInt(), 0, 0, 0))
                }
                val at = IntArray(2).also { view.getLocationOnScreen(it) }
                canvas.save()
                canvas.translate((at[0] - origin[0]).toFloat(), (at[1] - origin[1]).toFloat())
                view.draw(canvas)
                canvas.restore()
            }
        }
    }
    return bitmap
}

/** Every issue in the repo, from every phone, with this phone's own not yet uploaded on top; tap one to read it. */
@Composable
private fun IssuesPanel(screen: String?, onDismiss: () -> Unit) {
    val mine by DevLog.issues.collectAsStateWithLifecycle()
    val shared by DevLog.shared.collectAsStateWithLifecycle()
    val uploading by DevLog.uploading.collectAsStateWithLifecycle()
    val problem by DevLog.problem.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    // This phone's copy wins: it has the newest words while they upload, and only it can be edited.
    val issues = remember(mine, shared) { (mine + shared.filter { s -> mine.none { it.id == s.id } }).sortedByDescending { it.at } }
    LaunchedEffect(Unit) { DevLog.refresh() }
    // A new issue opens straight away when there's a fresh picture of the screen to go with it.
    var editing by remember { mutableStateOf<DevIssue?>(if (screen != null) DevIssue("", "", emptyList(), listOf(screen), 0) else null) }
    var reading by remember { mutableStateOf<String?>(null) }
    val unused = remember { mutableStateListOf<String>().apply { screen?.let { add(it) } } }
    fun close() {
        // A picture of the screen that went into no issue is thrown away.
        val kept = DevLog.issues.value.flatMap { it.shots }.toSet()
        unused.filter { it !in kept }.forEach { DevLog.shot(it).delete() }
        onDismiss()
    }

    editing?.let { issue ->
        IssueEditor(issue, onDone = { editing = null })
        return
    }
    issues.firstOrNull { it.id == reading }?.let { issue ->
        val own = mine.any { it.id == issue.id }
        IssueDetail(issue, uploading == issue.id, onEdit = if (own) ({ editing = issue }) else null, onBack = { reading = null })
        return
    }
    BackHandler { close() }
    // The filters, picked in a sheet from the header; the last ones are kept while the app is open.
    var status by remember { mutableStateOf(keptStatus) }
    var time by remember { mutableStateOf(keptWhen) }
    var from by remember { mutableStateOf(keptFrom) }
    var query by remember { mutableStateOf(keptQuery) }
    var filtering by remember { mutableStateOf(false) }
    val zone = remember { java.time.ZoneId.systemDefault() }
    val today = remember(issues) { java.time.LocalDate.now(zone) }
    // Each issue's words in lower case, made once per list rather than on every key.
    val texts = remember(issues) { issues.associate { it.id to (listOf(it.title) + it.points + listOfNotNull(it.fixNote)).joinToString("\n").lowercase() } }
    // Every word typed must be in the title, the points or the fix note, in any order.
    val words = remember(query) { query.lowercase().split(Regex("\\s+")).filter { it.isNotEmpty() } }
    val inTime = remember(issues, mine, time, today, from, words) {
        issues.filter {
            time.has(it.at, today, zone) && (from == IssueFrom.All || platformOf(it, mine.any { m -> m.id == it.id }) == from) &&
                words.all { w -> texts[it.id].orEmpty().contains(w) }
        }
    }
    val counts = remember(inTime) { inTime.groupingBy { statusOf(it) }.eachCount() }
    val days = remember(inTime, status, today) { issueDays(inTime.filter { status == IssueStatus.All || statusOf(it) == status }, today, zone) }
    val filtered = status != IssueStatus.Open || time != IssueWhen.Any || from != IssueFrom.All
    Column(Modifier.fillMaxSize().background(colors.panel)) {
        // How many the list shows now, filters and all.
        val shown = days.sumOf { it.issues.size }
        Header("Issues", subtitle = "${if (shown == 1) "1 issue" else "${shown.grouped()} issues"} from every device using this repo", back = { close() }) {
            Box(Modifier.size(44.dp).clip(CircleShape).clickable { filtering = true }, contentAlignment = Alignment.Center) {
                Icon(Ico.Filter, "Filters", Modifier.size(22.dp), tint = colors.foreground)
                // Something other than the usual open issues is showing.
                if (filtered) Box(Modifier.align(Alignment.TopEnd).padding(top = 10.dp, end = 10.dp).size(8.dp).clip(CircleShape).background(colors.accent))
            }
            val refreshing by DevLog.refreshing.collectAsStateWithLifecycle()
            // Turns round and round while the list is read again.
            val turn = androidx.compose.animation.core.rememberInfiniteTransition(label = "refresh")
            val angle by turn.animateFloat(0f, 360f, androidx.compose.animation.core.infiniteRepeatable(androidx.compose.animation.core.tween(800, easing = androidx.compose.animation.core.LinearEasing)), label = "angle")
            Box(Modifier.size(44.dp).clip(CircleShape).clickable(enabled = !refreshing) { DevLog.refresh(); DevLog.uploadPending() }, contentAlignment = Alignment.Center) {
                Icon(Ico.Refresh, if (refreshing) "Refreshing" else "Refresh", Modifier.size(22.dp).rotate(if (refreshing) angle else 0f), tint = if (refreshing) colors.accent else colors.foreground)
            }
        }
        if (filtering) IssueFilters(
            status, counts, inTime.size, time, from,
            onStatus = { status = it; keptStatus = it }, onTime = { time = it; keptWhen = it }, onFrom = { from = it; keptFrom = it },
            onDismiss = { filtering = false },
        )
        // Outside the list, so it stays put while the list scrolls.
        if (issues.isNotEmpty()) SearchField(query, { query = it; keptQuery = it }, "Search issues", Modifier.padding(start = 16.dp, end = 16.dp, top = 4.dp, bottom = 4.dp))
        problem?.let {
            Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp).clip(squircle(16.dp)).background(colors.bar).padding(start = 14.dp), verticalAlignment = Alignment.CenterVertically) {
                Icon(Ico.Danger, null, Modifier.size(18.dp), tint = colors.danger)
                Text(it, Modifier.weight(1f).padding(10.dp), fontSize = 13.sp, lineHeight = 18.sp, color = colors.foreground)
                TextAction("Try again") { DevLog.uploadPending() }
            }
        }
        if (issues.isEmpty()) {
            Column(Modifier.weight(1f).fillMaxWidth().padding(32.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
                Icon(Ico.Feedback, null, Modifier.size(40.dp), tint = colors.muted)
                Spacer(Modifier.height(12.dp))
                Text("No issues yet", fontSize = 17.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground)
                Spacer(Modifier.height(6.dp))
                Text(
                    "Write down what went wrong, point by point, with screenshots. Each one keeps the app's log from when it was written.",
                    fontSize = 14.sp, lineHeight = 20.sp, color = colors.muted, textAlign = androidx.compose.ui.text.style.TextAlign.Center,
                )
            }
        } else {
            if (days.isEmpty()) {
                Column(Modifier.weight(1f).fillMaxWidth().padding(32.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
                    val narrowed = status != IssueStatus.All || time != IssueWhen.Any || from != IssueFrom.All
                    Text(
                        if (words.isNotEmpty()) "No issues match “${query.trim()}”${if (narrowed) " with these filters" else ""}" else status.none + time.none,
                        fontSize = 17.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground, textAlign = androidx.compose.ui.text.style.TextAlign.Center,
                    )
                    if (words.isNotEmpty()) TextAction("Clear search", Modifier.padding(top = 4.dp)) { query = ""; keptQuery = "" }
                    else if (narrowed) TextAction("Show all", Modifier.padding(top = 4.dp)) {
                        status = IssueStatus.All; time = IssueWhen.Any; from = IssueFrom.All; keptStatus = status; keptWhen = time; keptFrom = from
                    }
                }
            } else {
                LazyColumn(Modifier.weight(1f), contentPadding = androidx.compose.foundation.layout.PaddingValues(start = 16.dp, end = 16.dp, bottom = 16.dp)) {
                    days.forEach { day ->
                        item(key = "day:${day.key}") {
                            Text(
                                day.label.uppercase(), Modifier.padding(start = 6.dp, top = 18.dp, bottom = 8.dp),
                                fontSize = 11.sp, fontWeight = FontWeight.SemiBold, letterSpacing = 0.8.sp, color = colors.muted,
                            )
                        }
                        items(day.issues, key = { it.id }) { issue ->
                            IssueCard(issue, uploading == issue.id, own = mine.any { it.id == issue.id }, Modifier.padding(bottom = 10.dp)) { reading = issue.id }
                        }
                    }
                }
            }
        }
        Column(Modifier.fillMaxWidth().navigationBarsPadding().padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            BigButton("New issue") { editing = DevIssue("", "", emptyList(), emptyList(), 0) }
            // Off the phone only: GitHub keeps them, and they still show here from there.
            if (mine.any { it.uploaded }) BigButton("Clear from phone", secondary = true) { scope.launch(Dispatchers.IO) { DevLog.clearUploaded() } }
        }
    }
}

/** Its fix, when marked: which release (the pill already says how it stands), then the owner's note on what was done. */
@Composable
private fun FixLine(issue: DevIssue) {
    val label = fixLabel(issue.status, issue.fixedIn) ?: return
    val note = issue.fixNote?.takeIf { it.isNotBlank() }
    if (note == null && " · " !in label) return
    Spacer(Modifier.height(8.dp))
    if (" · " in label) Text(label, fontSize = 13.sp, fontWeight = FontWeight.Medium, color = colors.muted)
    note?.let { Text(it, Modifier.padding(top = 4.dp), fontSize = 13.5.sp, lineHeight = 19.sp, color = colors.muted) }
}

/** Which phone wrote it and when, in a line. */
private fun byline(issue: DevIssue, own: Boolean): String {
    val day = java.text.SimpleDateFormat("d MMM, h:mm a", java.util.Locale.US).format(java.util.Date(issue.at))
    return "${deviceOf(issue, own)} · $day"
}

/** The device that wrote it: its LANDrop name, or its model for issues sent before names went with them. */
private fun deviceOf(issue: DevIssue, own: Boolean) = if (own) "This phone" else issue.device ?: "Another device"

/** One issue in the list: its title first, one pill for where it stands, then who and when, the fix, two points and the pictures. */
@Composable
private fun IssueCard(issue: DevIssue, uploading: Boolean, own: Boolean, modifier: Modifier = Modifier, onOpen: () -> Unit) {
    Column(modifier.fillMaxWidth().clip(squircle(22.dp)).background(colors.bar).clickable(onClick = onOpen).padding(16.dp)) {
        Row(verticalAlignment = Alignment.Top) {
            Text(issue.title, Modifier.weight(1f).padding(end = 10.dp), fontSize = 16.sp, fontWeight = FontWeight.SemiBold, lineHeight = 21.sp, color = colors.foreground, maxLines = 2, overflow = TextOverflow.Ellipsis)
            StatusPill(issue, uploading)
        }
        val time = java.text.SimpleDateFormat("h:mm a", java.util.Locale.US).format(java.util.Date(issue.at))
        Text("${deviceOf(issue, own)} · $time", Modifier.padding(top = 4.dp), fontSize = 12.5.sp, color = colors.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
        // The fix in one line, led by how it was marked, e.g. "Fixed · v0.2.19 — reconnects after a hotspot switch".
        val label = fixLabel(issue.status, issue.fixedIn)
        val note = issue.fixNote?.takeIf { it.isNotBlank() }
        if (label != null && (note != null || label.contains(" · "))) {
            Text(listOfNotNull(label, note).joinToString(" — "), Modifier.padding(top = 8.dp), fontSize = 13.sp, lineHeight = 18.sp, color = colors.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        if (issue.points.isNotEmpty()) Spacer(Modifier.height(8.dp))
        issue.points.take(2).forEach { Bullet(it, maxLines = 1) }
        if (issue.points.size > 2) Text("+${(issue.points.size - 2).grouped()} more", Modifier.padding(start = 17.dp, top = 2.dp), fontSize = 12.5.sp, color = colors.muted)
        if (issue.shots.isNotEmpty() || issue.video != null) {
            Spacer(Modifier.height(10.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                issue.shots.take(4).forEach { Thumb(it, Modifier.size(40.dp, 68.dp)) }
                if (issue.shots.size > 4) Box(Modifier.size(40.dp, 68.dp).clip(squircle(12.dp)).background(colors.field), contentAlignment = Alignment.Center) {
                    Text("+${(issue.shots.size - 4).grouped()}", fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = colors.muted)
                }
                if (issue.video != null) VideoTile(Modifier.size(40.dp, 68.dp), small = true)
            }
        }
    }
}

/**
 * Where an issue stands, in one pill: sending or waiting to send while it's only on this phone, then open (neutral),
 * fixed (the accent), partly fixed (amber) or closed (grey). Each ink is 4.5:1 or more on its tint in both themes.
 */
@Composable
private fun StatusPill(issue: DevIssue, uploading: Boolean) {
    val (label, tint, ink) = when {
        uploading -> Triple("Sending…", colors.field, colors.muted)
        !issue.uploaded -> Triple("Waiting to send", colors.field, colors.muted)
        else -> when (statusOf(issue)) {
            IssueStatus.Fixed -> Triple("Fixed", colors.chipOn, colors.chipOnInk)
            IssueStatus.Partly -> Triple("Partly fixed", colors.banner, colors.bannerInk)
            IssueStatus.Closed -> Triple("Closed", colors.field, colors.muted)
            else -> Triple("Open", colors.field, colors.foreground)
        }
    }
    Text(
        label, Modifier.clip(CircleShape).background(tint).padding(horizontal = 10.dp, vertical = 4.dp),
        fontSize = 12.sp, fontWeight = FontWeight.Medium, color = ink, maxLines = 1,
    )
}

/** A filter chip with how many it holds, the count a little quieter than the name. */
@Composable
private fun CountChip(text: String, count: Int, selected: Boolean, onClick: () -> Unit) {
    val ink = if (selected) colors.panel else colors.muted
    Row(
        Modifier.height(32.dp).clip(squircle(16.dp)).background(if (selected) colors.foreground else colors.field).clickable(onClick = onClick).padding(horizontal = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(text, fontSize = 13.sp, fontWeight = FontWeight.Medium, color = ink)
        Spacer(Modifier.width(6.dp))
        Text(count.grouped(), fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = ink)
    }
}

/** The status filter's last pick and the date filter's, kept while the app is open. */
private var keptStatus = IssueStatus.Open
private var keptWhen = IssueWhen.Any
private var keptFrom = IssueFrom.All
private var keptQuery = ""

/** Which kind of device wrote it: the developer's way to look at the phones or the laptops. */
internal enum class IssueFrom(val chip: String) { All("All"), Android("Android"), Mac("Mac"), Windows("Windows") }

private fun platformOf(issue: DevIssue, own: Boolean): IssueFrom =
    if (own) IssueFrom.Android else IssueFrom.entries.firstOrNull { it.chip == issue.platform } ?: IssueFrom.Android

/** The filters in groups, each a row of choices: where it stands (with how many), when it was written, and on what. */
@OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)
@Composable
private fun IssueFilters(
    status: IssueStatus, counts: Map<IssueStatus, Int>, all: Int, time: IssueWhen, from: IssueFrom,
    onStatus: (IssueStatus) -> Unit, onTime: (IssueWhen) -> Unit, onFrom: (IssueFrom) -> Unit, onDismiss: () -> Unit,
) {
    Sheet(onDismiss = onDismiss, title = "Filters") {
        @Composable
        fun Group(title: String, chips: @Composable () -> Unit) {
            Text(title.uppercase(), Modifier.padding(start = 24.dp, top = 12.dp, bottom = 8.dp), fontSize = 11.sp, fontWeight = FontWeight.SemiBold, letterSpacing = 0.8.sp, color = colors.muted)
            androidx.compose.foundation.layout.FlowRow(
                Modifier.fillMaxWidth().padding(horizontal = 24.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp),
            ) { chips() }
        }
        Group("Status") { for (s in IssueStatus.entries) CountChip(s.chip, if (s == IssueStatus.All) all else counts[s] ?: 0, status == s) { onStatus(s) } }
        Group("Time") { for (w in IssueWhen.entries) FilterChip(w.chip, time == w) { onTime(w) } }
        Group("Device") { for (f in IssueFrom.entries) FilterChip(f.chip, from == f) { onFrom(f) } }
        Spacer(Modifier.height(16.dp))
    }
}

/** Where an issue stands for the filters. Unmarked, or marked something this version doesn't know, is open. */
internal enum class IssueStatus(val chip: String, val none: String) {
    All("All", "No issues"), Open("Open", "No open issues"), Fixed("Fixed", "No fixed issues"),
    Partly("Partly", "No partly fixed issues"), Closed("Closed", "No closed issues"),
}

internal fun statusOf(issue: DevIssue) = when (issue.status) {
    "fixed" -> IssueStatus.Fixed
    "partly" -> IssueStatus.Partly
    "closed" -> IssueStatus.Closed
    else -> IssueStatus.Open
}

/** The date filter, by calendar day here: the last 7 days are today and the six before it; older is anything before. */
internal enum class IssueWhen(val chip: String, val none: String) {
    Any("Any time", ""), Today("Today", " today"), Week("Last 7 days", " in the last 7 days"), Older("Older", " older than a week");

    fun has(at: Long, today: java.time.LocalDate, zone: java.time.ZoneId): Boolean {
        val day = java.time.Instant.ofEpochMilli(at).atZone(zone).toLocalDate()
        // A clock ahead of this phone's counts as today rather than vanishing from every filter but Any.
        return when (this) {
            Any -> true
            Today -> day >= today
            Week -> day > today.minusDays(7)
            Older -> day <= today.minusDays(7)
        }
    }
}

/** One day's issues under its header. */
internal class IssueDay(val key: String, val label: String, val issues: List<DevIssue>)

/** Issues by day, newest day and newest issue first, each day labelled Today, Yesterday, "14 Dec" or "14 Dec 2025". */
internal fun issueDays(issues: List<DevIssue>, today: java.time.LocalDate, zone: java.time.ZoneId): List<IssueDay> =
    issues.sortedByDescending { it.at }
        .groupBy { java.time.Instant.ofEpochMilli(it.at).atZone(zone).toLocalDate() }
        .map { (day, list) ->
            val label = when {
                day >= today -> "Today"
                day == today.minusDays(1) -> "Yesterday"
                else -> day.format(java.time.format.DateTimeFormatter.ofPattern(if (day.year == today.year) "d MMM" else "d MMM yyyy", java.util.Locale.US))
            }
            IssueDay(day.toString(), label, list)
        }

@Composable
private fun Bullet(text: String, maxLines: Int = Int.MAX_VALUE) {
    Row(Modifier.padding(vertical = 2.dp)) {
        Box(Modifier.padding(top = 8.dp, start = 2.dp, end = 10.dp).size(5.dp).clip(CircleShape).background(colors.chipOnInk))
        Text(text, fontSize = 14.sp, lineHeight = 20.sp, color = colors.foreground.copy(alpha = 0.85f), maxLines = maxLines, overflow = TextOverflow.Ellipsis)
    }
}

/** One issue to read: who wrote it, its points and its screenshots large; a screenshot opens full screen. */
@Composable
private fun IssueDetail(issue: DevIssue, uploading: Boolean, onEdit: (() -> Unit)?, onBack: () -> Unit) {
    val links = androidx.compose.ui.platform.LocalUriHandler.current
    var viewing by remember { mutableStateOf<Int?>(null) }
    var playing by remember { mutableStateOf(false) }
    BackHandler(onBack = onBack)
    Column(Modifier.fillMaxSize().background(colors.panel)) {
        Header("Issue", back = onBack) {
            if (onEdit != null) TextAction("Edit", onClick = onEdit)
        }
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(horizontal = 20.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(byline(issue, onEdit != null), Modifier.weight(1f), fontSize = 13.sp, color = colors.muted)
                StatusPill(issue, uploading)
            }
            Spacer(Modifier.height(10.dp))
            Text(issue.title, fontSize = 22.sp, fontWeight = FontWeight.Bold, lineHeight = 28.sp, color = colors.foreground)
            FixLine(issue)
            Spacer(Modifier.height(14.dp))
            issue.points.forEach { Bullet(it) }
            if (issue.shots.isNotEmpty()) {
                Spacer(Modifier.height(20.dp))
                Text("SCREENSHOTS", fontSize = 11.sp, fontWeight = FontWeight.SemiBold, letterSpacing = 0.8.sp, color = colors.muted)
                Spacer(Modifier.height(10.dp))
                issue.shots.chunked(2).forEachIndexed { row, pair ->
                    Row(Modifier.padding(bottom = 10.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        pair.forEachIndexed { i, name ->
                            Thumb(name, Modifier.weight(1f).clickable { viewing = row * 2 + i }, sample = 2, whole = true)
                        }
                        if (pair.size == 1) Spacer(Modifier.weight(1f))
                    }
                }
            }
            issue.video?.let { name ->
                Spacer(Modifier.height(10.dp))
                Text("SCREEN RECORDING", fontSize = 11.sp, fontWeight = FontWeight.SemiBold, letterSpacing = 0.8.sp, color = colors.muted)
                Spacer(Modifier.height(10.dp))
                VideoRow(name, onPlay = { playing = true })
                Spacer(Modifier.height(10.dp))
            }
            issue.folder?.let { folder ->
                TextAction("Open in GitHub", Modifier.padding(vertical = 8.dp)) { links.openUri(DevLog.webLink(folder)) }
            }
            Spacer(Modifier.navigationBarsPadding().height(24.dp))
        }
    }
    viewing?.let { start -> ShotsViewer(issue.id, issue.shots, issue.device, issue.at, start) { viewing = null } }
    if (playing) issue.video?.let { VideoViewer(it, issue.device, issue.at) { playing = false } }
}

/** An issue's screen recording full screen, fetched from the repo first when it's another phone's. */
@Composable
private fun VideoViewer(name: String, device: String?, at: Long, onDismiss: () -> Unit) {
    val context = LocalContext.current
    val toaster = LocalToaster.current
    val item by produceState<MediaItem?>(null, name) {
        value = withContext(Dispatchers.IO) {
            runCatching {
                DevLog.videoFile(context, name)?.let { file ->
                    val uri = android.net.Uri.fromFile(file)
                    val measured = io.github.engineerdilnawaz.landrop.core.measure(context, uri, "video/mp4")
                    MediaItem("video:$name", name.hashCode(), measured.ratio ?: (9f / 20f), measured.seconds ?: 0, false, device ?: "This phone", at, "Screen recording", uri.toString())
                }
            }.getOrNull()
        }
        if (value == null) { toaster.show("Couldn't open the recording", alert = true); onDismiss() }
    }
    BackHandler(onBack = onDismiss)
    item?.let { MediaViewer(listOf(it), 0, canSave = false, onDismiss = onDismiss) }
        ?: Box(Modifier.fillMaxSize().background(colors.panel), contentAlignment = Alignment.Center) {
            Text("Opening the recording…", fontSize = 14.sp, color = colors.muted)
        }
}

/** A screen recording's stand-in picture: a play mark on a tile. */
@Composable
private fun VideoTile(modifier: Modifier, small: Boolean = false) {
    Box(modifier.clip(squircle(12.dp)).background(colors.field), contentAlignment = Alignment.Center) {
        Box(Modifier.size(if (small) 24.dp else 32.dp).clip(CircleShape).background(colors.foreground.copy(alpha = 0.7f)), contentAlignment = Alignment.Center) {
            Icon(Ico.PlayBold, null, Modifier.size(if (small) 11.dp else 14.dp), tint = colors.panel)
        }
    }
}

/** The screen recording as a full-width card: its size when it's on this phone; a tap plays it. */
@Composable
private fun VideoRow(name: String, onPlay: () -> Unit, onRemove: (() -> Unit)? = null) {
    val size by produceState<Long?>(null, name) {
        value = if (name.startsWith(io.github.engineerdilnawaz.landrop.core.REMOTE)) null
        else withContext(Dispatchers.IO) { runCatching { DevLog.video(name).length() }.getOrNull() }
    }
    Row(
        Modifier.fillMaxWidth().clip(squircle(18.dp)).background(colors.bar).clickable(onClick = onPlay).padding(10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        VideoTile(Modifier.size(64.dp, 112.dp))
        Column(Modifier.weight(1f).padding(horizontal = 14.dp)) {
            Text("Screen recording", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground)
            Text(size?.let { "${bytes(it)} · Tap to play" } ?: "Tap to play", fontSize = 13.sp, color = colors.muted)
        }
        if (onRemove != null) Box(Modifier.size(40.dp).clip(CircleShape).clickable(onClick = onRemove), contentAlignment = Alignment.Center) {
            Icon(Ico.Close, "Remove screen recording", Modifier.size(18.dp), tint = colors.muted)
        }
    }
}

/** An issue's screenshots full screen, from the one tapped. */
@Composable
private fun ShotsViewer(id: String, shots: List<String>, device: String?, at: Long, start: Int, onDismiss: () -> Unit) {
    val context = LocalContext.current
    // The full-size files, fetched from the repo first when they're another phone's.
    val files by produceState<List<java.io.File?>?>(null, id, shots) { value = withContext(Dispatchers.IO) { shots.map { DevLog.shotFile(context, it) } } }
    val items = files?.mapIndexedNotNull { i, f -> f?.let { MediaItem("$id#$i", it.hashCode(), shape(it), null, false, device ?: "This phone", at, "Screenshot ${i + 1}", android.net.Uri.fromFile(it).toString()) } }
    if (items != null) MediaViewer(items, start.coerceAtMost(items.lastIndex.coerceAtLeast(0)), canSave = false, onDismiss = onDismiss)
}

/** One issue being written: its title, what happened point by point, and its screenshots. */
@Composable
private fun IssueEditor(issue: DevIssue, onDone: () -> Unit) {
    val context = LocalContext.current
    val focus = LocalFocusManager.current
    val scope = rememberCoroutineScope()
    var title by remember { mutableStateOf(issue.title) }
    var described by remember {
        val text = if (issue.points.isEmpty()) BULLET else issue.points.joinToString("\n") { BULLET + it }
        mutableStateOf(TextFieldValue(text, TextRange(text.length)))
    }
    val shots = remember { mutableStateListOf<String>().apply { addAll(issue.shots) } }
    val added = remember { mutableStateListOf<String>() }
    val toaster = LocalToaster.current
    var viewing by remember { mutableStateOf<Int?>(null) }
    var video by remember { mutableStateOf(issue.video) }
    // Recordings picked while editing, deleted again on Cancel; and how far the one being shrunk has got.
    val addedVideos = remember { mutableStateListOf<String>() }
    var shrinking by remember { mutableStateOf<Float?>(null) }
    var shrinkJob by remember { mutableStateOf<kotlinx.coroutines.Job?>(null) }
    var playing by remember { mutableStateOf(false) }
    // What's left of what the website takes, with the screenshots and recording as they are now.
    val room by produceState(0L, shots.toList(), video) { value = withContext(Dispatchers.IO) { runCatching { DevLog.room(shots.toList(), video) }.getOrDefault(0L) } }
    val recordings = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
        if (uri == null) return@rememberLauncherForActivityResult
        shrinkJob = scope.launch {
            try {
                shrinking = 0f
                // A recording takes what the screenshots leave, up to its own most.
                val max = withContext(Dispatchers.IO) { runCatching { DevLog.room(shots.toList(), null) }.getOrDefault(0L) }.coerceAtMost(VIDEO_MAX_BYTES)
                if (max < 300_000) { toaster.show("No room for a recording. Take out a screenshot first.", alert = true); return@launch }
                keepVideo(context, uri, max) { shrinking = it }
                    .onSuccess { name -> video = name; addedVideos.add(name) }
                    .onFailure { toaster.show(it.message ?: "Couldn't add that video", alert = true) }
            } finally {
                shrinking = null
                shrinkJob = null
            }
        }
    }
    fun keep(names: List<String>) {
        // The website takes six screenshots an issue; any over that are dropped here rather than refused there.
        val room = names.take((MAX_SHOTS - shots.size).coerceAtLeast(0))
        (names - room.toSet()).forEach { DevLog.shot(it).delete() }
        shots.addAll(room)
        added.addAll(room)
    }
    val gallery = rememberLauncherForActivityResult(ActivityResultContracts.PickMultipleVisualMedia(MAX_SHOTS)) { uris ->
        scope.launch { keep(withContext(Dispatchers.IO) { uris.mapNotNull { DevLog.keepShot(context, it) } }) }
    }
    // A copied picture can be pasted in. Until then only the clipboard's kind is looked at, which Android doesn't
    // announce as a paste.
    val clipboard = remember { context.getSystemService(android.content.ClipboardManager::class.java) }
    var canPaste by remember { mutableStateOf(false) }
    fun checkClip() { canPaste = runCatching { clipboard?.primaryClipDescription?.hasMimeType("image/*") == true }.getOrDefault(false) }
    androidx.compose.runtime.DisposableEffect(clipboard) {
        checkClip()
        val listener = android.content.ClipboardManager.OnPrimaryClipChangedListener { checkClip() }
        runCatching { clipboard?.addPrimaryClipChangedListener(listener) }
        onDispose { runCatching { clipboard?.removePrimaryClipChangedListener(listener) } }
    }
    androidx.lifecycle.compose.LifecycleEventEffect(androidx.lifecycle.Lifecycle.Event.ON_RESUME) { checkClip() }
    fun paste() {
        val uri = runCatching { clipboard?.primaryClip?.getItemAt(0)?.uri }.getOrNull()
        scope.launch {
            val name = uri?.let { withContext(Dispatchers.IO) { DevLog.keepShot(context, it) } }
            // Some apps don't let others open what they copy.
            if (name == null) toaster.show("Couldn't read that picture", alert = true) else keep(listOf(name))
        }
    }
    fun cancel() {
        added.forEach { DevLog.shot(it).delete() }
        shrinkJob?.cancel()
        addedVideos.forEach { DevLog.video(it).delete() }
        onDone()
    }
    BackHandler { cancel() }
    Column(Modifier.fillMaxSize().background(colors.panel)) {
        Header(if (issue.id == "") "New issue" else "Edit issue", back = { cancel() })
        // A tap off the fields puts the keyboard away: some keyboards (Huawei's) have no key for it, and it covers Save.
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).imePadding().pointerInput(Unit) { detectTapGestures { focus.clearFocus() } }) {
            GroupLabel("What went wrong")
            SettingsField(title, { title = it }, "A short title", Modifier.padding(horizontal = 16.dp), max = 120)
            Spacer(Modifier.height(16.dp))
            GroupLabel("What happened, point by point")
            Box(Modifier.padding(horizontal = 16.dp).fillMaxWidth().heightIn(min = 140.dp).clip(squircle(16.dp)).background(colors.field).padding(14.dp)) {
                if (described.text == BULLET) Text(BULLET + "e.g. Switched to my hotspot", color = colors.muted, fontSize = 15.sp, lineHeight = 22.sp)
                BasicTextField(
                    described, { described = bulleted(described, it) },
                    textStyle = MaterialTheme.typography.bodyLarge.copy(color = colors.foreground, fontSize = 15.sp, lineHeight = 22.sp),
                    cursorBrush = SolidColor(colors.accent), modifier = Modifier.fillMaxWidth(),
                )
            }
            Text("Enter starts the next point.", Modifier.padding(horizontal = 24.dp, vertical = 6.dp), fontSize = 12.sp, color = colors.muted)
            Spacer(Modifier.height(12.dp))
            GroupLabel("Screenshots · ${shots.size} of $MAX_SHOTS")
            Column(Modifier.padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                shots.forEachIndexed { i, name ->
                    // Each one a full-width card; a tap opens it full screen.
                    Row(
                        Modifier.fillMaxWidth().clip(squircle(18.dp)).background(colors.bar).clickable { viewing = i }.padding(10.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Thumb(name, Modifier.size(64.dp, 112.dp))
                        Column(Modifier.weight(1f).padding(horizontal = 14.dp)) {
                            Text("Screenshot ${i + 1}", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground)
                            Text("Tap to view", fontSize = 13.sp, color = colors.muted)
                        }
                        Box(Modifier.size(40.dp).clip(CircleShape).clickable { shots.remove(name) }, contentAlignment = Alignment.Center) {
                            Icon(Ico.Close, "Remove screenshot", Modifier.size(18.dp), tint = colors.muted)
                        }
                    }
                }
                if (shots.size < MAX_SHOTS) {
                    AddShotRow(Ico.Gallery, "From gallery") { gallery.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) }
                    if (canPaste) AddShotRow(Ico.Copy, "Paste picture") { paste() }
                }
            }
            Spacer(Modifier.height(16.dp))
            GroupLabel("Screen recording")
            Column(Modifier.padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                val progress = shrinking
                val current = video
                when {
                    progress != null -> ShrinkingRow(progress) { shrinkJob?.cancel() }
                    current != null -> VideoRow(current, onPlay = { playing = true }, onRemove = { video = null })
                    else -> AddShotRow(Ico.Gallery, "Add screen recording") { recordings.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.VideoOnly)) }
                }
            }
            Text(
                if (room < 0) "Too big to send together. Take out a screenshot or the recording."
                else "Record with Android's screen recorder, then pick it here. It's made smaller to send, up to about a minute and a half, without sound.",
                Modifier.padding(horizontal = 24.dp, vertical = 6.dp), fontSize = 12.sp, lineHeight = 17.sp, color = if (room < 0) colors.danger else colors.muted,
            )
            Spacer(Modifier.height(24.dp))
        }
        // Pinned at the foot: the keyboard covers them rather than pushing them up.
        Column(Modifier.fillMaxWidth().navigationBarsPadding().padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            BigButton("Save", enabled = title.isNotBlank() && shrinking == null && room >= 0) {
                val kept = described.text.lines().map { it.removePrefix(BULLET.trim()).trim() }.filter { it.isNotEmpty() }
                // Screenshots and recordings taken out of the issue are deleted with it.
                (issue.shots - shots.toSet()).forEach { DevLog.shot(it).delete() }
                (addedVideos + listOfNotNull(issue.video)).filter { it != video }.forEach { DevLog.video(it).delete() }
                scope.launch {
                    withContext(Dispatchers.IO) {
                        if (issue.id == "") DevLog.write(title.trim(), kept, shots.toList(), video)
                        else DevLog.change(issue.copy(title = title.trim(), points = kept, shots = shots.toList(), video = video))
                    }
                    onDone()
                }
            }
            BigButton("Cancel", secondary = true) { cancel() }
        }
    }
    viewing?.let { start -> ShotsViewer(issue.id.ifEmpty { "new" }, shots.toList(), null, issue.at.takeIf { it > 0 } ?: System.currentTimeMillis(), start) { viewing = null } }
    if (playing) video?.let { VideoViewer(it, null, issue.at.takeIf { at -> at > 0 } ?: System.currentTimeMillis()) { playing = false } }
}

/** A picked recording while it's made smaller: how far it's got, and a way to stop. */
@Composable
private fun ShrinkingRow(progress: Float, onStop: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().height(56.dp).clip(squircle(18.dp)).background(colors.bar).padding(start = 16.dp, end = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Text("Making the recording smaller… ${(progress * 100).roundToInt()}%", fontSize = 14.sp, fontWeight = FontWeight.Medium, color = colors.foreground)
            Spacer(Modifier.height(6.dp))
            Box(Modifier.fillMaxWidth().height(4.dp).clip(CircleShape).background(colors.field)) {
                Box(Modifier.fillMaxWidth(progress.coerceIn(0f, 1f)).height(4.dp).clip(CircleShape).background(colors.chipOnInk))
            }
        }
        Box(Modifier.size(40.dp).clip(CircleShape).clickable(onClick = onStop), contentAlignment = Alignment.Center) {
            Icon(Ico.Close, "Stop", Modifier.size(18.dp), tint = colors.muted)
        }
    }
}

/** A way to add a screenshot, as a full-width card under the ones added. */
@Composable
private fun AddShotRow(icon: androidx.compose.ui.graphics.vector.ImageVector, label: String, onClick: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().height(56.dp).clip(squircle(18.dp)).background(colors.bar).clickable(onClick = onClick).padding(horizontal = 16.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(icon, null, Modifier.size(20.dp), tint = colors.chipOnInk)
        Spacer(Modifier.width(12.dp))
        Text(label, fontSize = 15.sp, fontWeight = FontWeight.Medium, color = colors.chipOnInk)
    }
}

/** A screenshot's thumbnail, read small off the main thread; one from the repo is fetched first. */
@Composable
private fun Thumb(name: String, modifier: Modifier, sample: Int = 4, whole: Boolean = false) {
    val context = LocalContext.current
    val image by produceState<ImageBitmap?>(null, name) {
        value = withContext(Dispatchers.IO) {
            runCatching { DevLog.shotFile(context, name)?.let { BitmapFactory.decodeFile(it.path, BitmapFactory.Options().apply { inSampleSize = sample })?.asImageBitmap() } }.getOrNull()
        }
    }
    // Whole: the picture at its own shape, nothing cut off; otherwise cropped to fill the tile.
    val ratio = image?.let { it.width.toFloat() / it.height } ?: (9f / 20f)
    Box((if (whole) modifier.aspectRatio(ratio) else modifier).clip(squircle(12.dp)).background(colors.field)) {
        image?.let { Image(it, null, Modifier.fillMaxSize(), contentScale = if (whole) ContentScale.Fit else ContentScale.Crop) }
    }
}

/** A picture's width over height, read without decoding it. */
private fun shape(file: java.io.File): Float {
    val o = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeFile(file.path, o)
    return if (o.outWidth > 0 && o.outHeight > 0) o.outWidth.toFloat() / o.outHeight else 9f / 20f
}

private const val BULLET = "• "
/** As many screenshots as the website takes for one issue. */
private const val MAX_SHOTS = 6

/** Typing in the description: a new line starts with a bullet, so Enter is all it takes to begin the next point. */
private fun bulleted(old: TextFieldValue, new: TextFieldValue): TextFieldValue {
    val text = new.text
    val at = new.selection.start
    val typedNewLine = text.length == old.text.length + 1 && at > 0 && text[at - 1] == '\n'
    if (!typedNewLine) return if (text.isEmpty()) TextFieldValue(BULLET, TextRange(BULLET.length)) else new
    val withBullet = text.substring(0, at) + BULLET + text.substring(at)
    return TextFieldValue(withBullet, TextRange(at + BULLET.length))
}
