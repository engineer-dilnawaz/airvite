package io.github.engineerdilnawaz.landrop.ui

import android.content.Context
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.animation.core.animateFloat
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.github.engineerdilnawaz.landrop.core.Details
import io.github.engineerdilnawaz.landrop.core.Node
import io.github.engineerdilnawaz.landrop.core.Offer
import io.github.engineerdilnawaz.landrop.core.Updates
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** Downloading an offered update, checking it's ours and newer, and installing it: for About and the update sheet alike. */
@Stable
class Updater(private val context: Context, private val scope: CoroutineScope, private val toaster: Toaster) {
    /** How far the download is (0 to 1, or -1 when the size isn't known); null when nothing is downloading. */
    var progress by mutableStateOf<Float?>(null)
        private set
    /** Android first needs Install unknown apps turned on for LANDrop. */
    var askAllow by mutableStateOf(false)
    private var job: Job? = null

    fun start(offer: Offer) {
        if (job?.isActive == true) return
        if (!Updates.allowed(context)) { askAllow = true; return }
        job = scope.launch {
            progress = 0f
            try {
                val file = Updates.download(context, offer) { progress = it }
                val refused = Updates.verify(context, file)
                if (refused != null) {
                    file.parentFile?.deleteRecursively()
                    toaster.show(refused, alert = true)
                } else Updates.install(context, file) { toaster.show(it, alert = true) }
            } catch (e: CancellationException) {
                throw e
            } catch (_: Throwable) {
                toaster.show("Couldn't get the update ${if (offer.from == io.github.engineerdilnawaz.landrop.core.GITHUB) "from GitHub" else "from ${offer.from}"}", alert = true)
            } finally { progress = null }
        }
    }
}

@Composable
fun rememberUpdater(): Updater {
    val context = androidx.compose.ui.platform.LocalContext.current
    val scope = rememberCoroutineScope()
    val toaster = LocalToaster.current
    return remember { Updater(context, scope, toaster) }
}

/** Asks for Install unknown apps, once, when an update is to be installed without it. */
@Composable
fun AllowInstallSheet(updater: Updater) {
    if (!updater.askAllow) return
    val context = androidx.compose.ui.platform.LocalContext.current
    val toaster = LocalToaster.current
    Sheet(
        onDismiss = { updater.askAllow = false },
        title = "Allow LANDrop to update itself",
        subtitle = "Android asks you to turn on Install unknown apps for LANDrop once. Then come back and tap Update.",
    ) {
        SheetButtons("Open settings", onCancel = { updater.askAllow = false }) {
            updater.askAllow = false
            runCatching { context.startActivity(Updates.allowIntent(context)) }.onFailure { toaster.show("Couldn't open settings", alert = true) }
        }
    }
}

/** How long Later keeps a soft update from asking again. */
private const val LATER_MS = 24 * 60 * 60 * 1000L

/**
 * A newer version, offered on its own a few seconds after the app opens, from a laptop here or GitHub. A soft update
 * has Later, which keeps that version quiet for a day; a hard one (a release marked required in What's new) stays
 * up until it's installed, since this version can't be used with the others any more.
 */
@Composable
fun UpdatePrompt(node: Node) {
    val updater = rememberUpdater()
    var found by remember { mutableStateOf<Pair<Offer, Details>?>(null) }
    var notes by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) {
        // Long enough for the laptops here to be found.
        delay(5_000)
        val offer = runCatching { Updates.check(node.peers.here.value.values) }.getOrNull() ?: return@LaunchedEffect
        val details = Updates.details(offer)
        val later = node.store.setting("update_later")?.split(":")
        val snoozed = later?.getOrNull(0) == "${offer.versionCode}" && (later.getOrNull(1)?.toLongOrNull() ?: 0) > System.currentTimeMillis() - LATER_MS
        if (details.required || !snoozed) found = offer to details
    }
    val (offer, details) = found ?: return
    val release = details.notes?.toRelease()
    fun later() {
        node.store.setSetting("update_later", "${offer.versionCode}:${System.currentTimeMillis()}")
        found = null
    }
    if (notes && release != null) ReleaseNotesSheet(release, upcoming = true, onDismiss = { notes = false }) { notes = false; updater.start(offer) }
    UpdateSheet(offer.version, offer.from, release, details.required, updater.progress, onUpdate = { updater.start(offer) }, onNotes = { notes = true }, onLater = ::later)
    AllowInstallSheet(updater)
}

/**
 * The update sheet: an animated picture of the app rising to its new version, what's new by name, and Update now. A
 * hard update says why it's needed and can't be put off; a soft one has Later.
 */
@Composable
fun UpdateSheet(version: String, from: String, release: Release?, hard: Boolean, progress: Float?, onUpdate: () -> Unit, onNotes: () -> Unit, onLater: () -> Unit) {
    Sheet(onDismiss = onLater, dismissable = !hard) {
        UpdateArt(hard, Modifier.padding(horizontal = 16.dp))
        Column(Modifier.fillMaxWidth().padding(horizontal = 24.dp).padding(top = 20.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Text(
                if (hard) "Update needed" else "A new LANDrop is here", fontSize = 24.sp, fontWeight = FontWeight.Bold, color = colors.foreground,
                textAlign = androidx.compose.ui.text.style.TextAlign.Center,
            )
            Text(
                "Version $version · ${where(from)}", Modifier.padding(top = 6.dp).clip(Pill).background(if (hard) colors.danger.copy(alpha = 0.12f) else colors.chipOn)
                    .padding(horizontal = 12.dp, vertical = 5.dp),
                fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = if (hard) colors.danger else colors.chipOnInk,
            )
            Text(
                if (hard) "This version can't keep up with the others any more. Update to carry on; your chats and files stay as they are."
                else "Update now to get what's new. It takes a moment, and your chats and files stay as they are.",
                Modifier.padding(top = 14.dp), fontSize = 15.sp, lineHeight = 22.sp, color = colors.muted,
                textAlign = androidx.compose.ui.text.style.TextAlign.Center,
            )
        }
        // The new things by name, each a line with its icon, so it's clear what's in it before reading the notes.
        val features = release?.features.orEmpty()
        if (features.isNotEmpty()) Column(
            Modifier.fillMaxWidth().padding(horizontal = 16.dp).padding(top = 18.dp).clip(Squircle(22.dp)).background(colors.bar).padding(vertical = 6.dp),
        ) {
            features.take(3).forEach { f ->
                val (icon, tint) = noteIcon(f.title)
                Row(Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                    TileIcon(icon, tint)
                    Spacer(Modifier.width(12.dp))
                    Text(f.title, Modifier.weight(1f), fontSize = 14.5.sp, fontWeight = FontWeight.Medium, color = colors.foreground, maxLines = 2)
                }
            }
            Text(
                if (features.size > 3) "See all ${features.size} new things" else "See what's new",
                Modifier.fillMaxWidth().clickable(onClick = onNotes).padding(horizontal = 14.dp, vertical = 12.dp),
                fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = colors.chipOnInk,
            )
        }
        Box(
            Modifier.fillMaxWidth().padding(horizontal = 16.dp).padding(top = 20.dp).height(52.dp).clip(Pill)
                .background(colors.accentFill).clickable(enabled = progress == null, onClick = onUpdate),
            contentAlignment = Alignment.Center,
        ) {
            if (progress != null && progress > 0f) Box(Modifier.align(Alignment.CenterStart).fillMaxHeight().fillMaxWidth(progress).background(Color.White.copy(alpha = 0.18f)))
            Text(
                when {
                    progress == null -> "Update now"
                    progress < 0f -> "Downloading…"
                    else -> "Downloading ${(progress * 100).toInt()}%"
                },
                fontSize = 15.5.sp, fontWeight = FontWeight.SemiBold, color = Color.White,
            )
        }
        if (!hard) Box(
            Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp).height(48.dp).clip(Pill).clickable(onClick = onLater),
            contentAlignment = Alignment.Center,
        ) { Text("Later", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = colors.muted) }
        else Spacer(Modifier.height(14.dp))
    }
}

/**
 * The picture at the top of the update sheet: LANDrop's icon floating in a soft panel while rings ripple out from it,
 * with an arrow bobbing up at its corner (a warning sign for a hard update).
 */
@Composable
private fun UpdateArt(hard: Boolean, modifier: Modifier = Modifier) {
    val motion = androidx.compose.animation.core.rememberInfiniteTransition(label = "update")
    val ripple by motion.animateFloat(
        0f, 1f, androidx.compose.animation.core.infiniteRepeatable(androidx.compose.animation.core.tween(2400, easing = androidx.compose.animation.core.LinearEasing)), label = "ripple",
    )
    val float by motion.animateFloat(
        -4f, 4f, androidx.compose.animation.core.infiniteRepeatable(androidx.compose.animation.core.tween(1600, easing = androidx.compose.animation.core.FastOutSlowInEasing), androidx.compose.animation.core.RepeatMode.Reverse), label = "float",
    )
    val bob by motion.animateFloat(
        3f, -5f, androidx.compose.animation.core.infiniteRepeatable(androidx.compose.animation.core.tween(700, easing = androidx.compose.animation.core.FastOutSlowInEasing), androidx.compose.animation.core.RepeatMode.Reverse), label = "bob",
    )
    val ink = if (hard) colors.danger else colors.chipOnInk
    val panel = if (hard) colors.danger.copy(alpha = 0.10f) else colors.chipOn
    Box(modifier.fillMaxWidth().height(176.dp).clip(Squircle(28.dp)).background(panel), contentAlignment = Alignment.Center) {
        androidx.compose.foundation.Canvas(Modifier.fillMaxSize()) {
            // Three rings, a third of the way apart, each growing and fading as it goes.
            for (k in 0 until 3) {
                val t = (ripple + k / 3f) % 1f
                drawCircle(ink.copy(alpha = 0.28f * (1f - t)), radius = 44.dp.toPx() + t * 70.dp.toPx(), style = androidx.compose.ui.graphics.drawscope.Stroke(2.dp.toPx()))
            }
        }
        Box(Modifier.offset(y = float.dp)) {
            Box(Modifier.size(76.dp).clip(Squircle(22.dp)).background(colors.accentFill)) {
                androidx.compose.foundation.Image(androidx.compose.ui.res.painterResource(io.github.engineerdilnawaz.landrop.R.drawable.ic_launcher_foreground), null, Modifier.fillMaxSize())
            }
            Box(
                Modifier.align(Alignment.BottomEnd).offset(x = 10.dp, y = (8 + bob).dp).size(32.dp).clip(Pill).background(colors.panel).padding(3.dp).clip(Pill).background(if (hard) colors.danger else colors.accentFill),
                contentAlignment = Alignment.Center,
            ) { Icon(if (hard) Ico.Danger else Ico.ArrowUp, null, Modifier.size(16.dp), tint = Color.White) }
        }
    }
}
