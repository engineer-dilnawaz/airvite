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
        title = "Allow AirVite to update itself",
        subtitle = "Android asks you to turn on Install unknown apps for AirVite once. Then come back and tap Update.",
    ) {
        SheetButtons("Open settings", onCancel = { updater.askAllow = false }) {
            updater.askAllow = false
            runCatching { context.startActivity(Updates.allowIntent(context)) }.onFailure { toaster.show("Couldn't open settings", alert = true) }
        }
    }
}

/** How often coming back to the app asks GitHub again: it allows a phone 60 reads an hour. */
private const val RECHECK_MS = 10 * 60 * 1000L

/**
 * A newer version, offered every time the app comes to the front, from a laptop here or GitHub. A soft update has
 * Later, which hides it until the app is next opened; a hard one (a release marked required in What's new) stays up
 * until it's installed, since this version can't be used with the others any more. Coming back within a few minutes
 * shows what the last look found without asking again. `asked` goes up with each tap on the update notification,
 * which looks again at once.
 */
@Composable
fun UpdatePrompt(node: Node, asked: Int = 0) {
    val updater = rememberUpdater()
    var found by remember { mutableStateOf<Pair<Offer, Details>?>(null) }
    var hidden by remember { mutableStateOf(false) }
    var notes by remember { mutableStateOf(false) }
    var fronts by remember { mutableStateOf(0) }
    var checkedAt by remember { mutableStateOf(0L) }
    androidx.lifecycle.compose.LifecycleStartEffect(Unit) {
        fronts++
        hidden = false
        onStopOrDispose {}
    }
    LaunchedEffect(asked, fronts) {
        if (fronts == 0) return@LaunchedEffect
        // A debug build is always older than every release, so it's offered only from the notification.
        if (asked == 0 && io.github.engineerdilnawaz.landrop.BuildConfig.DEBUG) return@LaunchedEffect
        if (asked == 0 && System.currentTimeMillis() - checkedAt < RECHECK_MS) return@LaunchedEffect
        // Long enough for the laptops here to be found, on the first look only.
        if (asked == 0 && checkedAt == 0L) delay(5_000)
        val offer = runCatching { Updates.check(node.peers.here.value.values) }.getOrNull()
        checkedAt = System.currentTimeMillis()
        // Offline or nothing newer: what an earlier look found stays offered.
        if (offer == null) return@LaunchedEffect
        found = offer to Updates.details(offer)
        hidden = false
    }
    val (offer, details) = found ?: return
    if (hidden && !details.required) return
    val release = details.notes?.toRelease()
    fun later() { hidden = true }
    if (notes && release != null) ReleaseNotesSheet(release, upcoming = true, onDismiss = { notes = false }) { notes = false; updater.start(offer) }
    UpdateSheet(offer.version, offer.from, release, details.required, updater.progress, onUpdate = { updater.start(offer) }, onNotes = { notes = true }, onLater = ::later)
    AllowInstallSheet(updater)
}

/**
 * The update sheet: the app's icon with a download mark, the version and where it's from, a line on it, See what's new,
 * and Update now. A hard update says why it's needed, in red, and can't be put off; a soft one has Later.
 */
@Composable
fun UpdateSheet(version: String, from: String, release: Release?, hard: Boolean, progress: Float?, onUpdate: () -> Unit, onNotes: () -> Unit, onLater: () -> Unit) {
    Sheet(onDismiss = onLater, dismissable = !hard) {
        Column(Modifier.fillMaxWidth().padding(horizontal = 24.dp).padding(top = 8.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Box {
                Box(Modifier.size(80.dp).clip(Squircle(24.dp)).background(colors.accentFill)) {
                    androidx.compose.foundation.Image(androidx.compose.ui.res.painterResource(io.github.engineerdilnawaz.landrop.R.drawable.ic_launcher_foreground), null, Modifier.fillMaxSize())
                }
                Box(
                    Modifier.align(Alignment.BottomEnd).offset(x = 10.dp, y = 10.dp).size(34.dp).clip(Pill).background(colors.panel).padding(3.dp)
                        .clip(Pill).background(if (hard) colors.danger else colors.foreground),
                    contentAlignment = Alignment.Center,
                ) { Icon(if (hard) Ico.Danger else Ico.Download, null, Modifier.size(17.dp), tint = if (hard) Color.White else colors.panel) }
            }
            Text(
                if (hard) "Update needed" else "A new AirVite is here", Modifier.padding(top = 22.dp),
                fontSize = 24.sp, fontWeight = FontWeight.Bold, color = colors.foreground,
            )
            Text(
                "Version $version · ${where(from)}", Modifier.padding(top = 4.dp),
                fontSize = 14.sp, fontWeight = FontWeight.Medium, color = if (hard) colors.danger else colors.muted,
            )
            Text(
                if (hard) "This version can't keep up with the others any more. Update to carry on; your chats and files stay as they are."
                else "Update now to get what's new. It takes a moment, and your chats and files stay as they are.",
                Modifier.padding(top = 14.dp), fontSize = 15.sp, lineHeight = 22.sp, color = colors.muted,
                textAlign = androidx.compose.ui.text.style.TextAlign.Center,
            )
            if (release != null && release.features.isNotEmpty()) Text(
                "See what's new", Modifier.padding(top = 10.dp).clip(Pill).clickable(onClick = onNotes).padding(horizontal = 12.dp, vertical = 8.dp),
                fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = colors.chipOnInk,
            )
        }
        Box(
            Modifier.fillMaxWidth().padding(horizontal = 16.dp).padding(top = 18.dp).height(52.dp).clip(Pill)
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
