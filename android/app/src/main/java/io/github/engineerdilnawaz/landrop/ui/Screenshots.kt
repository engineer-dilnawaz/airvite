package io.github.engineerdilnawaz.landrop.ui

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.MediaStore
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.animate
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.Image
import androidx.compose.foundation.MarqueeSpacing
import androidx.compose.foundation.basicMarquee
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlin.math.roundToInt
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/**
 * The newest screenshot on this phone, to send in a tap: for when something on another app's screen needs to reach a
 * laptop now. Reading it needs the phone's permission to see photos, asked the first time it's wanted.
 */
object Screenshots {
    /** Screenshots already sent or put aside from the offer in this run of the app: each is offered once. */
    val handled: MutableSet<String> = java.util.Collections.synchronizedSet(mutableSetOf())

    /** How long after it's taken a screenshot is offered above the message box. */
    const val FRESH_MS = 10 * 60_000L

    val permission: String = if (Build.VERSION.SDK_INT >= 33) Manifest.permission.READ_MEDIA_IMAGES else Manifest.permission.READ_EXTERNAL_STORAGE

    fun allowed(context: Context) = context.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED

    class Shot(val uri: Uri, val at: Long)

    /** The newest picture in a Screenshots folder, or null (none, or not allowed to look). */
    fun latest(context: Context): Shot? = runCatching {
        if (!allowed(context)) return null
        val images = MediaStore.Images.Media.EXTERNAL_CONTENT_URI
        context.contentResolver.query(
            images, arrayOf(MediaStore.Images.Media._ID, MediaStore.Images.Media.DATE_ADDED),
            "${MediaStore.Images.Media.RELATIVE_PATH} LIKE ?", arrayOf("%Screenshots%"),
            "${MediaStore.Images.Media.DATE_ADDED} DESC",
        )?.use { c ->
            if (!c.moveToFirst()) null
            else Shot(android.content.ContentUris.withAppendedId(images, c.getLong(0)), c.getLong(1) * 1000)
        }
    }.getOrNull()
}

/**
 * Something just copied, to send as it is: "text", "image" or "gif", and when it was copied. What it says, or its
 * picture, only when the Copied history already noted it (reading the clipboard just to show it would make Android
 * say "pasted"); a password, never noted, shows neither.
 */
class Copied(val kind: String, val at: Long, val text: String? = null, val picture: java.io.File? = null)

/**
 * What was just captured in another app, offered above the message box to send in a tap: a screenshot taken in the
 * last few minutes, or something copied, whichever is newer. ✕ puts it aside. Watches for new screenshots while the chat
 * is open. A copy is only named here, not read, so Android shows no "pasted" notice until it's sent. Swiped down, it
 * goes as ✕ does. A picture's tile shows it, and a tap on it opens it full screen.
 */
@Composable
fun SendOffer(copied: Copied?, onSendShot: (Uri) -> Unit, onSendCopy: () -> Unit, onSkipCopy: () -> Unit, onView: (MediaItem) -> Unit) {
    val context = LocalContext.current
    var changed by remember { mutableIntStateOf(0) }
    var shot by remember { mutableStateOf<Screenshots.Shot?>(null) }
    DisposableEffect(context) {
        val observer = object : android.database.ContentObserver(android.os.Handler(android.os.Looper.getMainLooper())) {
            override fun onChange(selfChange: Boolean) { changed++ }
        }
        runCatching { context.contentResolver.registerContentObserver(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, true, observer) }
        onDispose { runCatching { context.contentResolver.unregisterContentObserver(observer) } }
    }
    androidx.lifecycle.compose.LifecycleResumeEffect(Unit) { changed++; onPauseOrDispose {} }
    LaunchedEffect(changed) { shot = withContext(Dispatchers.IO) { Screenshots.latest(context) } }
    val s = shot?.takeIf { System.currentTimeMillis() - it.at < Screenshots.FRESH_MS && it.uri.toString() !in Screenshots.handled }
    val copy = copied?.takeIf { s == null || it.at > s.at }
    val showing = copy?.let { it.kind to it.at } ?: s?.let { "shot" to it.at }
    AnimatedVisibility(showing != null, enter = fadeIn(tween(160)) + expandVertically(tween(200)), exit = fadeOut(tween(120)) + shrinkVertically(tween(160))) {
        // Kept while it closes, so it doesn't empty first.
        var last by remember { mutableStateOf(showing) }
        if (showing != null) last = showing
        val (kind, at) = last ?: return@AnimatedVisibility
        // What it is, kept while it closes too.
        var lastCopy by remember { mutableStateOf(copy) }
        if (copy != null) lastCopy = copy
        val copiedFile = lastCopy?.picture.takeIf { kind != "shot" }
        val pictureUri = if (kind == "shot") s?.uri?.toString() else copiedFile?.let { Uri.fromFile(it).toString() }
        val picture = pictureUri?.let { rememberThumbnail(it, 240) }
        val words = lastCopy?.text.takeIf { kind == "text" }?.replace(Regex("\\s+"), " ")?.trim()?.take(300)?.takeIf { it.isNotEmpty() }
        fun send() { if (copy != null) onSendCopy() else if (s != null) { Screenshots.handled += s.uri.toString(); changed++; onSendShot(s.uri) } }
        fun skip() { if (copy != null) onSkipCopy() else if (s != null) { Screenshots.handled += s.uri.toString(); changed++ } }
        // Swiped down: it follows the finger, and let go far enough (or flung) it slides the rest of the way out and goes.
        // The finger's offset, set as it moves (not queued, so a slow drag's last moves can't land after the finger
        // lifts and stop the slide out halfway).
        var drag by remember { mutableFloatStateOf(0f) }
        var height by remember { mutableIntStateOf(0) }
        val away = with(LocalDensity.current) { 32.dp.toPx() }
        Row(
            Modifier.fillMaxWidth().padding(start = 12.dp, end = 12.dp, top = 4.dp)
                .onSizeChanged { height = it.height }
                .offset { IntOffset(0, drag.roundToInt()) }
                .graphicsLayer { alpha = 1f - (drag / height.coerceAtLeast(1)).coerceIn(0f, 1f) }
                .draggable(
                    rememberDraggableState { drag = (drag + it).coerceAtLeast(0f) },
                    Orientation.Vertical,
                    onDragStopped = { velocity ->
                        val going = drag > away || velocity > 1200f
                        // Put aside even if the slide is cut short: it never stays stuck halfway.
                        try {
                            animate(drag, if (going) height.toFloat() else 0f, animationSpec = if (going) tween(140) else spring()) { v, _ -> drag = v }
                        } finally {
                            if (going) skip()
                        }
                    },
                )
                .clip(Squircle(22.dp)).background(if (colors.dark) colors.field else colors.panel).padding(8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(
                Modifier.size(44.dp).clip(Squircle(12.dp)).background(colors.bar)
                    .then(if (picture != null && pictureUri != null) Modifier.clickable(onClickLabel = "View the picture") {
                        val name = if (kind == "shot") "Screenshot" else if (kind == "gif") "Copied GIF" else "Copied image"
                        onView(MediaItem("copied:$pictureUri", pictureUri.hashCode(), picture.width.toFloat() / picture.height.coerceAtLeast(1), null, kind == "gif", "You", at, name, pictureUri))
                    } else Modifier),
                contentAlignment = Alignment.Center,
            ) {
                if (picture != null) Image(picture, null, Modifier.size(44.dp), contentScale = ContentScale.Crop)
                else if (kind != "shot") Icon(if (kind == "text") Ico.Clipboard else Ico.Gallery, null, Modifier.size(20.dp), tint = colors.chipOnInk)
            }
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Text(
                    when (kind) { "shot" -> "Your screenshot"; "text" -> "Text you copied"; "gif" -> "GIF you copied"; else -> "Image you copied" } + " · " + ago(at).let { if (it == "Just now") "just now" else it },
                    fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground, maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
                // What it says, on one line; too long to fit, it scrolls by as the chat header's status does.
                if (words != null) Text(
                    words, Modifier.basicMarquee(iterations = Int.MAX_VALUE, initialDelayMillis = 1500, spacing = MarqueeSpacing(32.dp), velocity = 28.dp),
                    fontSize = 12.sp, color = colors.muted, maxLines = 1, softWrap = false,
                )
            }
            Text(
                "Send", Modifier.clip(CircleShape).background(colors.accentFill).clickable { send() }.padding(horizontal = 16.dp, vertical = 8.dp),
                fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = Color.White,
            )
            Box(Modifier.size(36.dp).clip(CircleShape).clickable { skip() }, contentAlignment = Alignment.Center) {
                Icon(Ico.Close, "Not now", Modifier.size(18.dp), tint = colors.muted)
            }
        }
    }
}
