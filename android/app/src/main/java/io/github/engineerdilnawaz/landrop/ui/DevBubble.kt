package io.github.engineerdilnawaz.landrop.ui

import android.app.Activity
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.os.Handler
import android.os.Looper
import android.view.PixelCopy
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
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.ui.text.input.ImeAction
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
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.engineerdilnawaz.landrop.core.DevIssue
import io.github.engineerdilnawaz.landrop.core.DevLog
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlin.coroutines.resume
import kotlin.math.roundToInt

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
    var at by remember { mutableStateOf(with(density) { IntOffset(-16.dp.roundToPx(), 160.dp.roundToPx()) }) }
    var hidden by remember { mutableStateOf(false) }
    var open by remember { mutableStateOf(false) }
    var screen by remember { mutableStateOf<String?>(null) }

    if (open) IssuesPanel(screen, onDismiss = { open = false; screen = null })
    if (open || hidden) return
    val waiting = issues.count { !it.sent }
    Box(
        Modifier.align(Alignment.TopEnd).offset { at }.size(52.dp)
            .pointerInput(Unit) { detectDragGestures { change, drag -> change.consume(); at = IntOffset(at.x + drag.x.roundToInt(), at.y + drag.y.roundToInt()) } }
            .clip(CircleShape).background(colors.danger.copy(alpha = 0.92f))
            .clickable {
                scope.launch {
                    // Two frames without the button, then the screen's picture.
                    hidden = true
                    withFrameNanos {}
                    withFrameNanos {}
                    val bitmap = capture(activity)
                    hidden = false
                    screen = bitmap?.let { withContext(Dispatchers.IO) { DevLog.keepShot(it) } }
                    open = true
                }
            },
        contentAlignment = Alignment.Center,
    ) {
        Icon(Ico.Feedback, "Write an issue", Modifier.size(24.dp), tint = Color.White)
        if (waiting > 0) {
            Box(Modifier.align(Alignment.TopEnd).size(18.dp).clip(CircleShape).background(Color.White), contentAlignment = Alignment.Center) {
                Text("$waiting", fontSize = 11.sp, fontWeight = FontWeight.Bold, color = colors.danger)
            }
        }
    }
}

/** The app's window as it's drawn now. Sheets are windows of their own, so they aren't in it. */
private suspend fun capture(activity: Activity): Bitmap? = suspendCancellableCoroutine { done ->
    val view = activity.window.decorView
    if (view.width == 0 || view.height == 0) return@suspendCancellableCoroutine done.resume(null)
    val bitmap = Bitmap.createBitmap(view.width, view.height, Bitmap.Config.ARGB_8888)
    PixelCopy.request(activity.window, bitmap, { result -> done.resume(if (result == PixelCopy.SUCCESS) bitmap else null) }, Handler(Looper.getMainLooper()))
}

/** The issues written so far, newest first, and the buttons to write one or send them. */
@Composable
private fun IssuesPanel(screen: String?, onDismiss: () -> Unit) {
    val issues by DevLog.issues.collectAsStateWithLifecycle()
    val toaster = LocalToaster.current
    val scope = rememberCoroutineScope()
    // A new issue opens straight away when there's a fresh picture of the screen to go with it.
    var editing by remember { mutableStateOf<DevIssue?>(if (screen != null) DevIssue("", "", emptyList(), listOf(screen), 0) else null) }
    var sending by remember { mutableStateOf(false) }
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
    BackHandler { close() }
    Column(Modifier.fillMaxSize().background(colors.panel)) {
        Header("Issues", subtitle = "Developer mode · the log is kept with each one", back = { close() })
        if (issues.isEmpty()) {
            Text(
                "Nothing written yet. Write down what went wrong, point by point, with screenshots. Each issue keeps the app's log from when you wrote it, so it can be traced.",
                Modifier.padding(24.dp).weight(1f), fontSize = 14.sp, lineHeight = 21.sp, color = colors.muted,
            )
        } else {
            LazyColumn(Modifier.weight(1f).padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                items(issues, key = { it.id }) { issue -> IssueCard(issue, onOpen = { if (!issue.sent) editing = issue }, onDelete = { scope.launch(Dispatchers.IO) { DevLog.delete(issue) } }) }
            }
        }
        val waiting = issues.count { !it.sent }
        Row(
            Modifier.fillMaxWidth().navigationBarsPadding().padding(16.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically,
        ) {
            if (issues.any { it.sent }) TextAction("Clear sent") { scope.launch(Dispatchers.IO) { DevLog.clearSent() } }
            Spacer(Modifier.weight(1f))
            FilledAction("New issue") { editing = DevIssue("", "", emptyList(), emptyList(), 0) }
            if (waiting > 0) FilledAction(if (sending) "Sending…" else "Send $waiting", enabled = !sending) {
                sending = true
                scope.launch {
                    val (sent, problem) = withContext(Dispatchers.IO) { DevLog.send() }
                    sending = false
                    toaster.show(problem ?: if (sent == 1) "Issue sent" else "$sent issues sent", alert = problem != null)
                }
            }
        }
    }
}

@Composable
private fun IssueCard(issue: DevIssue, onOpen: () -> Unit, onDelete: () -> Unit) {
    Column(Modifier.fillMaxWidth().clip(squircle(20.dp)).background(colors.bar).clickable(onClick = onOpen).padding(16.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(issue.title, Modifier.weight(1f), fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground, maxLines = 2, overflow = TextOverflow.Ellipsis)
            Text(if (issue.sent) "Sent" else "Not sent", fontSize = 12.sp, color = if (issue.sent) colors.chipOnInk else colors.muted)
            Spacer(Modifier.width(4.dp))
            Box(Modifier.size(32.dp).clip(CircleShape).clickable(onClick = onDelete), contentAlignment = Alignment.Center) {
                Icon(Ico.Trash, "Delete", Modifier.size(18.dp), tint = colors.muted)
            }
        }
        issue.points.take(4).forEach { Text("•  $it", fontSize = 13.5.sp, lineHeight = 19.sp, color = colors.muted, maxLines = 2, overflow = TextOverflow.Ellipsis) }
        if (issue.points.size > 4) Text("…and ${issue.points.size - 4} more", fontSize = 12.sp, color = colors.muted)
        if (issue.shots.isNotEmpty()) {
            Spacer(Modifier.height(8.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) { issue.shots.forEach { Thumb(it, Modifier.size(48.dp, 80.dp)) } }
        }
    }
}

/** One issue being written: its title, what happened point by point, and its screenshots. */
@Composable
private fun IssueEditor(issue: DevIssue, onDone: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var title by remember { mutableStateOf(issue.title) }
    val points = remember { mutableStateListOf<String>().apply { addAll(issue.points.ifEmpty { listOf("") }) } }
    val shots = remember { mutableStateListOf<String>().apply { addAll(issue.shots) } }
    val added = remember { mutableStateListOf<String>() }
    val focus = remember { mutableMapOf<Int, FocusRequester>() }
    var next by remember { mutableStateOf<Int?>(null) }
    LaunchedEffect(next) { next?.let { runCatching { focus[it]?.requestFocus() }; next = null } }
    val gallery = rememberLauncherForActivityResult(ActivityResultContracts.PickMultipleVisualMedia(6)) { uris ->
        scope.launch {
            val names = withContext(Dispatchers.IO) { uris.mapNotNull { DevLog.keepShot(context, it) } }
            shots.addAll(names)
            added.addAll(names)
        }
    }
    fun cancel() {
        added.forEach { DevLog.shot(it).delete() }
        onDone()
    }
    BackHandler { cancel() }
    Column(Modifier.fillMaxSize().background(colors.panel)) {
        Header(if (issue.id == "") "New issue" else "Edit issue", back = { cancel() })
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).imePadding()) {
            GroupLabel("What went wrong")
            SettingsField(title, { title = it }, "A short title", Modifier.padding(horizontal = 16.dp), max = 120)
            Spacer(Modifier.height(16.dp))
            GroupLabel("What happened, point by point")
            points.forEachIndexed { i, point ->
                Row(Modifier.padding(start = 10.dp, end = 16.dp, bottom = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text("•", Modifier.padding(horizontal = 6.dp), fontSize = 18.sp, color = colors.muted)
                    SettingsField(
                        point, { points[i] = it }, if (i == 0) "e.g. Switched to my hotspot" else "Then…",
                        Modifier.weight(1f).focusRequester(focus.getOrPut(i) { FocusRequester() }), max = 500,
                        keyboard = KeyboardOptions(imeAction = ImeAction.Done),
                        // Enter starts the next point, and the typing carries on there.
                        onDone = { if (point.isNotBlank()) { points.add(i + 1, ""); next = i + 1 } },
                    )
                    if (points.size > 1) Box(Modifier.size(36.dp).clip(CircleShape).clickable { points.removeAt(i) }, contentAlignment = Alignment.Center) {
                        Icon(Ico.Close, "Remove point", Modifier.size(16.dp), tint = colors.muted)
                    }
                }
            }
            TextAction("Add a point", Modifier.padding(horizontal = 8.dp)) { points.add("") }
            Spacer(Modifier.height(12.dp))
            GroupLabel("Screenshots")
            Row(Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                shots.forEach { name ->
                    Box {
                        Thumb(name, Modifier.size(90.dp, 160.dp))
                        Box(
                            Modifier.align(Alignment.TopEnd).padding(4.dp).size(26.dp).clip(CircleShape).background(Color.Black.copy(alpha = 0.6f)).clickable { shots.remove(name) },
                            contentAlignment = Alignment.Center,
                        ) { Icon(Ico.Close, "Remove screenshot", Modifier.size(14.dp), tint = Color.White) }
                    }
                }
                Column(
                    Modifier.size(90.dp, 160.dp).clip(squircle(14.dp)).background(colors.bar)
                        .clickable { gallery.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) },
                    horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center,
                ) {
                    Icon(Ico.Gallery, null, Modifier.size(22.dp), tint = colors.chipOnInk)
                    Spacer(Modifier.height(6.dp))
                    Text("From gallery", fontSize = 12.sp, color = colors.chipOnInk)
                }
            }
            Spacer(Modifier.height(24.dp))
        }
        Row(Modifier.fillMaxWidth().navigationBarsPadding().imePadding().padding(16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End)) {
            TextAction("Cancel") { cancel() }
            FilledAction("Save", enabled = title.isNotBlank()) {
                val kept = points.map { it.trim() }.filter { it.isNotEmpty() }
                // Screenshots taken out of the issue are deleted with it.
                (issue.shots - shots.toSet()).forEach { DevLog.shot(it).delete() }
                scope.launch {
                    withContext(Dispatchers.IO) {
                        if (issue.id == "") DevLog.write(title.trim(), kept, shots.toList())
                        else DevLog.edit(issue.copy(title = title.trim(), points = kept, shots = shots.toList()))
                    }
                    onDone()
                }
            }
        }
    }
}

/** A screenshot's thumbnail, read small off the main thread. */
@Composable
private fun Thumb(name: String, modifier: Modifier) {
    val image by produceState<ImageBitmap?>(null, name) {
        value = withContext(Dispatchers.IO) {
            runCatching { BitmapFactory.decodeFile(DevLog.shot(name).path, BitmapFactory.Options().apply { inSampleSize = 4 })?.asImageBitmap() }.getOrNull()
        }
    }
    Box(modifier.clip(squircle(14.dp)).background(colors.bar)) {
        image?.let { Image(it, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop) }
    }
}
