package io.github.engineerdilnawaz.landrop.ui

import android.content.Context
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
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
    val hard = details.required
    if (notes && release != null) {
        ReleaseNotesSheet(release, upcoming = true, onDismiss = { notes = false }) { notes = false; updater.start(offer) }
        return
    }
    Sheet(onDismiss = {
        node.store.setSetting("update_later", "${offer.versionCode}:${System.currentTimeMillis()}")
        found = null
    }, dismissable = !hard) {
        Column(Modifier.fillMaxWidth().padding(horizontal = 24.dp).padding(bottom = 4.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                TileIcon(Ico.Refresh, if (hard) colors.danger else colors.accentFill)
                Spacer(Modifier.width(14.dp))
                Column(Modifier.weight(1f)) {
                    Text(if (hard) "Update needed" else "LANDrop ${offer.version} is ready", fontSize = 20.sp, fontWeight = FontWeight.Bold, color = colors.foreground)
                    Text(
                        if (release != null && release.features.isNotEmpty()) "${where(offer.from)} · ${things(release.features.size)}" else where(offer.from),
                        fontSize = 13.5.sp, color = colors.muted,
                    )
                }
            }
            Spacer(Modifier.height(14.dp))
            Text(
                if (hard) "This version can't keep up with the others any more. Update to ${offer.version} to carry on; your chats and files stay as they are."
                else "A newer LANDrop is out. Update now, or later from Settings → About LANDrop.",
                fontSize = 14.5.sp, lineHeight = 21.sp, color = colors.foreground,
            )
            // The new things by name, so it's clear what's in it before reading the notes.
            release?.features?.take(3)?.forEach { f ->
                Row(Modifier.padding(top = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                    Box(Modifier.size(6.dp).clip(Pill).background(colors.chipOnInk))
                    Spacer(Modifier.width(10.dp))
                    Text(f.title, fontSize = 14.sp, fontWeight = FontWeight.Medium, color = colors.foreground)
                }
            }
            if (release != null && release.features.isNotEmpty()) Text(
                "See what's new", Modifier.padding(top = 12.dp).clip(Pill).clickable { notes = true }.padding(vertical = 4.dp),
                fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = colors.chipOnInk,
            )
        }
        val progress = updater.progress
        Box(
            Modifier.fillMaxWidth().padding(horizontal = 24.dp).padding(top = 16.dp).height(50.dp).clip(Pill)
                .background(colors.accentFill).clickable(enabled = progress == null) { updater.start(offer) },
            contentAlignment = Alignment.Center,
        ) {
            if (progress != null && progress > 0f) Box(Modifier.align(Alignment.CenterStart).fillMaxHeight().fillMaxWidth(progress).background(Color.White.copy(alpha = 0.18f)))
            Text(
                when {
                    progress == null -> "Update now"
                    progress < 0f -> "Downloading…"
                    else -> "Downloading ${(progress * 100).toInt()}%"
                },
                fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = Color.White,
            )
        }
        if (!hard) Box(
            Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 6.dp).height(46.dp).clip(Pill).clickable {
                node.store.setSetting("update_later", "${offer.versionCode}:${System.currentTimeMillis()}")
                found = null
            },
            contentAlignment = Alignment.Center,
        ) { Text("Later", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = colors.muted) }
        else Spacer(Modifier.height(12.dp))
    }
    AllowInstallSheet(updater)
}
