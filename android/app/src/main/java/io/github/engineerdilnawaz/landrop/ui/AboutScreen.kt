package io.github.engineerdilnawaz.landrop.ui

import io.github.engineerdilnawaz.landrop.core.copyText
import android.content.Intent
import android.os.Build
import androidx.compose.ui.graphics.lerp
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.heightIn
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.github.engineerdilnawaz.landrop.BuildConfig
import io.github.engineerdilnawaz.landrop.R
import io.github.engineerdilnawaz.landrop.core.Node
import androidx.compose.animation.animateContentSize
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.foundation.layout.Arrangement
import io.github.engineerdilnawaz.landrop.core.GITHUB
import io.github.engineerdilnawaz.landrop.core.Offer
import io.github.engineerdilnawaz.landrop.core.ReleaseNotes
import io.github.engineerdilnawaz.landrop.core.Updates
import androidx.compose.runtime.produceState
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.rememberCoroutineScope
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

/**
 * About LANDrop: the app's card on top, which folds down to a slim bar as you scroll so the rest has room, then updates
 * and release notes, this phone, and how it stays private (one point open at a time).
 */
@Composable
fun AboutScreen(node: Node, go: Go) {
    val toaster = LocalToaster.current
    val context = androidx.compose.ui.platform.LocalContext.current
    var versionCopied by rememberCopied()
    var idCopied by rememberCopied()
    val version = "${BuildConfig.VERSION_NAME} (${BuildConfig.VERSION_CODE})"
    val id = node.store.identity.id
    fun copyVersion() {
        copyText(context, "${if (BuildConfig.TEST_APP) "AirVite Test" else "AirVite"} $version")
        versionCopied = true
        toaster.show("Version copied")
    }

    // The card's height between its full size (measured) and a slim bar. Scrolling up folds it before the page moves;
    // scrolling back down opens it again once the page is back at its top.
    val slim = with(LocalDensity.current) { 72.dp.toPx() }
    var full by remember { mutableFloatStateOf(0f) }
    var height by remember { mutableFloatStateOf(Float.NaN) }
    val fold = remember {
        object : NestedScrollConnection {
            override fun onPreScroll(available: Offset, source: NestedScrollSource): Offset {
                if (available.y >= 0 || height.isNaN()) return Offset.Zero
                val next = (height + available.y).coerceAtLeast(slim)
                val used = next - height
                height = next
                return Offset(0f, used)
            }

            override fun onPostScroll(consumed: Offset, available: Offset, source: NestedScrollSource): Offset {
                if (available.y <= 0 || height.isNaN()) return Offset.Zero
                val next = (height + available.y).coerceAtMost(full)
                val used = next - height
                height = next
                return Offset(0f, used)
            }
        }
    }
    // 1 when open, 0 when folded.
    val open = if (height.isNaN() || full <= slim) 1f else ((height - slim) / (full - slim)).coerceIn(0f, 1f)
    var point by remember { mutableStateOf<Int?>(null) }
    // This version's notes, which come with the app (What's new, as the laptops show it).
    val current by produceState<Release?>(null) { value = withContext(Dispatchers.IO) { Updates.mine(context)?.toRelease() } }
    var notes by remember { mutableStateOf<Release?>(null) }
    // Debug builds' previews of the update sheet: soft (false) or hard (true).
    var preview by remember { mutableStateOf<Boolean?>(null) }
    var previewNotes by remember { mutableStateOf(false) }

    // A newer app, from a laptop here or GitHub: asked again whenever who's here changes, or Check now is tapped. Its
    // notes come from the same place, once it's found; until then it shows its version alone.
    val here by node.peers.here.collectAsStateWithLifecycle()
    var offer by remember { mutableStateOf<Offer?>(null) }
    var checking by remember { mutableStateOf(false) }
    var asks by remember { mutableStateOf(0) }
    LaunchedEffect(here.keys, asks) {
        checking = true
        try { offer = Updates.check(here.values) } finally { checking = false }
    }
    val offered by produceState<Release?>(null, offer) { value = offer?.let { Updates.details(it).notes?.toRelease() } }
    val update = offer?.let { Update(offered ?: Release(it.version, emptyList()), it.from) }
    // Downloading and installing it, shared with the update sheet that offers it on its own.
    val updater = rememberUpdater()
    val progress = updater.progress
    fun startUpdate() { offer?.let(updater::start) }
    val scope = rememberCoroutineScope()

    // Share LANDrop: a laptop here's Get LANDrop page when one has it, else GitHub; finding out takes a moment.
    var sharing by remember { mutableStateOf(false) }
    fun shareApp() {
        if (sharing) return
        sharing = true
        scope.launch {
            try {
                val url = Updates.sharePage(here.values)
                val send = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, "Get AirVite: $url")
                runCatching { context.startActivity(Intent.createChooser(send, "Share AirVite")) }.onFailure { toaster.show("Couldn't share", alert = true) }
            } finally { sharing = false }
        }
    }

    Column(Modifier.fillMaxSize().background(colors.panel)) {
        Header("About AirVite", back = { go.back() })
        Box(
            Modifier.fillMaxWidth().padding(horizontal = 16.dp).padding(top = 4.dp, bottom = 8.dp)
                .let { m -> if (height.isNaN()) m else m.height(with(LocalDensity.current) { height.toDp() }) }
                .clip(Squircle(28.dp)).background(colors.chipOn).clipToBounds(),
        ) {
            // Open: the app's face, name, a line on what it does, and the version to copy.
            Column(
                Modifier.fillMaxWidth().wrapContentHeight(Alignment.Top, unbounded = true)
                    .onSizeChanged { if (full == 0f) { full = it.height.toFloat(); height = full } }
                    .alpha(((open - 0.35f) / 0.65f).coerceIn(0f, 1f))
                    .padding(horizontal = 24.dp, vertical = 28.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                Box(Modifier.size(84.dp).clip(Squircle(24.dp)).background(colors.accentFill)) {
                    Image(painterResource(R.drawable.ic_launcher_foreground), null, Modifier.fillMaxSize().aspectRatio(1f))
                }
                Spacer(Modifier.height(16.dp))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text("AirVite", fontSize = 24.sp, fontWeight = FontWeight.Bold, color = colors.foreground)
                    TestBadge()
                }
                Spacer(Modifier.height(6.dp))
                Text(
                    "Files, chats and clips between your devices, straight over your Wi-Fi.",
                    fontSize = 14.sp, lineHeight = 20.sp, color = colors.chipOnInk, textAlign = TextAlign.Center,
                )
                Spacer(Modifier.height(16.dp))
                Row(
                    Modifier.clip(Pill).background(colors.panel).clickable(enabled = open > 0.5f) { copyVersion() }
                        .padding(start = 14.dp, end = 12.dp, top = 8.dp, bottom = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text("Version $version", fontSize = 13.5.sp, fontWeight = FontWeight.Medium, color = colors.foreground)
                    Spacer(Modifier.width(8.dp))
                    CopyTick(versionCopied, 15.dp, colors.muted)
                }
            }
            // Folded: the same in one line.
            if (open < 1f) Row(
                Modifier.fillMaxWidth().height(72.dp).alpha((1f - open / 0.5f).coerceIn(0f, 1f))
                    .clickable(enabled = open < 0.5f) { copyVersion() }.padding(horizontal = 14.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(Modifier.size(44.dp).clip(Squircle(14.dp)).background(colors.accentFill)) {
                    Image(painterResource(R.drawable.ic_launcher_foreground), null, Modifier.fillMaxSize().aspectRatio(1f))
                }
                Spacer(Modifier.width(12.dp))
                Column(Modifier.weight(1f)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text("AirVite", fontSize = 17.sp, fontWeight = FontWeight.Bold, color = colors.foreground)
                        TestBadge()
                    }
                    Text("Version $version", fontSize = 13.sp, color = colors.chipOnInk)
                }
                CopyTick(versionCopied, 17.dp, colors.chipOnInk)
                Spacer(Modifier.width(4.dp))
            }
        }

        Column(Modifier.fillMaxSize().nestedScroll(fold).verticalScroll(rememberScrollState())) {
            GroupLabel("Updates")
            Card {
                UpdateBlock(update, checking, progress, onCheck = { asks++ }, onUpdate = ::startUpdate) { notes = update?.release }
                InfoDivider()
                Row(
                    Modifier.fillMaxWidth().clickable(enabled = current != null) { notes = current }.padding(horizontal = 16.dp, vertical = 14.dp)
                        .alpha(if (current != null) 1f else 0.5f),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    TileIcon(Ico.Magic, Color(0xFFD97706))
                    Spacer(Modifier.width(14.dp))
                    Column(Modifier.weight(1f)) {
                        Text("What's new in this version", fontSize = 15.5.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground)
                        Text(
                            current?.let { "${things(it.features.size)} in ${it.version}" } ?: "No notes for this version",
                            fontSize = 13.5.sp, color = colors.muted,
                        )
                    }
                    Icon(Ico.ArrowRight, null, Modifier.size(18.dp), tint = colors.muted)
                }
                InfoDivider()
                Row(
                    Modifier.fillMaxWidth().clickable(enabled = !sharing) { shareApp() }.padding(horizontal = 16.dp, vertical = 14.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    TileIcon(Ico.Share, Color(0xFF2563EB))
                    Spacer(Modifier.width(14.dp))
                    Column(Modifier.weight(1f)) {
                        Text("Share AirVite", fontSize = 15.5.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground)
                        Text(
                            if (sharing) "Looking for a laptop here…" else "Send a friend the link. From a laptop here, it needs no internet.",
                            fontSize = 13.5.sp, color = colors.muted,
                        )
                    }
                    Icon(Ico.ArrowRight, null, Modifier.size(18.dp), tint = colors.muted)
                }
            }
            // For testing: the update sheets as they'd look, without a newer version anywhere. Debug builds only; a
            // released app never shows them, Developer mode or not.
            if (BuildConfig.DEBUG) {
                GroupLabel("Developer")
                Card {
                    Row(Modifier.fillMaxWidth().padding(16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        for ((label, hard) in listOf("Soft update" to false, "Hard update" to true)) Box(
                            Modifier.weight(1f).height(46.dp).clip(Pill).background(colors.chipOn).clickable { preview = hard },
                            contentAlignment = Alignment.Center,
                        ) { Text(label, fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = colors.chipOnInk) }
                    }
                }
            }
            GroupLabel("This phone")
            Card {
                Row(
                    Modifier.fillMaxWidth().clickable {
                        copyText(context, id)
                        idCopied = true
                        toaster.show("Device id copied")
                    }.padding(horizontal = 18.dp, vertical = 14.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text("Device id", Modifier.weight(1f), fontSize = 15.sp, color = colors.muted)
                    Text(id.take(12), fontSize = 15.sp, fontFamily = FontFamily.Monospace, color = colors.foreground)
                    Spacer(Modifier.width(10.dp))
                    CopyTick(idCopied, 17.dp, colors.muted)
                }
                InfoDivider()
                InfoRow("Device", "${Build.MANUFACTURER} ${Build.MODEL}")
                InfoDivider()
                InfoRow("Android", "${Build.VERSION.RELEASE} (API ${Build.VERSION.SDK_INT})")
            }

            GroupLabel("How it stays private")
            Card {
                val points = listOf(
                    Triple(Ico.Wifi, Color(0xFF059669), "Stays on your Wi-Fi" to "Everything goes straight from one device to the other. No cloud and no account."),
                    Triple(Ico.Lock, Color(0xFF7C3AED), "Joined by a code" to "A device gets into your chats only after you confirm its 6-digit code."),
                    Triple(Ico.Feedback, Color(0xFF2563EB), "What leaves the Wi-Fi" to "What you send from Send feedback, when you press Send. And during the beta, connection logs (device names and Wi-Fi addresses, never messages or files) are sent to help fix connection problems."),
                )
                points.forEachIndexed { i, (icon, tint, words) ->
                    if (i > 0) InfoDivider()
                    PrivacyPoint(icon, tint, words.first, words.second, point == i) { point = if (point == i) null else i }
                }
            }

            Spacer(Modifier.navigationBarsPadding().height(32.dp))
        }
    }
    notes?.let { r ->
        val upcoming = r == update?.release
        ReleaseNotesSheet(r, upcoming, onDismiss = { notes = null }) {
            notes = null
            startUpdate()
        }
    }
    AllowInstallSheet(updater)
    preview?.let { hard ->
        UpdateSheet(
            "0.2.99", GITHUB, current, hard, null,
            onUpdate = { preview = null; toaster.show("Just a preview: there's nothing to install") },
            onNotes = { previewNotes = true },
            onLater = { preview = null },
        )
        if (previewNotes) current?.let { ReleaseNotesSheet(it, upcoming = true, onDismiss = { previewNotes = false }) { previewNotes = false; preview = null } }
    }
}

/** One release's notes: what each new thing is, and how to try it. */
data class Release(val version: String, val features: List<Feature>)
data class Feature(val title: String, val description: String, val tryIt: String)

internal fun ReleaseNotes.toRelease() = Release(version, features.map { Feature(it.title, it.description, it.tryIt) })

/** A newer build than this one, and the laptop offering it, or GitHub. */
data class Update(val release: Release, val from: String)

internal fun things(n: Int) = if (n == 1) "1 new thing" else "${n.grouped()} new things"

/** Where an update comes from, in a few words. */
internal fun where(from: String) = if (from == GITHUB) "From GitHub" else "On $from"

/**
 * The newer version when a laptop has one: its number, where it is, and Update, with its notes a tap away. Without
 * one, the same card waits with Update dimmed, so it's clear where an update will show.
 */
@Composable
private fun UpdateBlock(update: Update?, checking: Boolean, progress: Float?, onCheck: () -> Unit, onUpdate: () -> Unit, onNotes: () -> Unit) {
    val notes = update != null && update.release.features.isNotEmpty()
    Column(Modifier.fillMaxWidth().padding(16.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box {
                TileIcon(Ico.Refresh, if (update != null) colors.accentFill else Color(0xFF475569))
                if (update != null) Box(Modifier.align(Alignment.TopEnd).offset(x = 3.dp, y = (-3).dp).size(12.dp).clip(CircleShape).background(colors.panel).padding(2.dp).clip(CircleShape).background(colors.danger))
            }
            Spacer(Modifier.width(14.dp))
            Column(Modifier.weight(1f)) {
                Text(
                    if (update != null) "AirVite ${update.release.version} is ready" else "You're up to date",
                    fontSize = 15.5.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground,
                )
                Text(
                    when {
                        update == null -> "Checked GitHub and the laptops here. A newer AirVite shows up here."
                        notes -> "${where(update.from)} · ${things(update.release.features.size)}"
                        else -> where(update.from)
                    },
                    fontSize = 13.5.sp, lineHeight = 19.sp, color = colors.muted,
                )
            }
        }
        Spacer(Modifier.height(14.dp))
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(
                Modifier.weight(1f).height(46.dp).clip(Pill)
                    .background(if (update != null) colors.accentFill else lerp(colors.bar, colors.muted, 0.18f))
                    .clickable(enabled = update != null && progress == null, onClick = onUpdate),
                contentAlignment = Alignment.Center,
            ) {
                // While downloading, the button fills from the left as it goes.
                if (progress != null && progress > 0f) Box(Modifier.align(Alignment.CenterStart).fillMaxHeight().fillMaxWidth(progress).background(Color.White.copy(alpha = 0.18f)))
                Text(
                    when {
                        progress == null -> "Update"
                        progress < 0f -> "Downloading…"
                        progress >= 1f -> "Installing…"
                        else -> "Downloading ${(progress * 100).toInt()}%"
                    },
                    fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = if (update != null) Color.White else colors.muted,
                )
            }
            if (update == null) {
                Spacer(Modifier.width(8.dp))
                Box(
                    Modifier.height(46.dp).clip(Pill).background(colors.chipOn).clickable(enabled = !checking, onClick = onCheck).padding(horizontal = 18.dp),
                    contentAlignment = Alignment.Center,
                ) { Text(if (checking) "Checking…" else "Check now", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = colors.chipOnInk) }
            } else if (notes) {
                Spacer(Modifier.width(8.dp))
                Box(
                    Modifier.height(46.dp).clip(Pill).background(colors.chipOn).clickable(onClick = onNotes).padding(horizontal = 18.dp),
                    contentAlignment = Alignment.Center,
                ) { Text("What's new", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = colors.chipOnInk) }
            }
        }
    }
}

/**
 * A release's notes, full screen and easy to take in: the version and how many new things, then one card each, with an
 * icon for what it's about, its name, and a line on it. A tap opens the whole story and how to try it; the first is
 * open. An upcoming release ends with Update now, pinned at the foot.
 */
@Composable
internal fun ReleaseNotesSheet(release: Release, upcoming: Boolean, onDismiss: () -> Unit, onUpdate: () -> Unit) {
    androidx.compose.ui.window.Dialog(
        onDismiss,
        androidx.compose.ui.window.DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false),
    ) {
        var open by remember(release) { mutableStateOf(0) }
        // A dialog has a window of its own: its status bar icons follow the theme, as the app's do.
        val view = androidx.compose.ui.platform.LocalView.current
        val dark = colors.dark
        androidx.compose.runtime.SideEffect {
            (view.parent as? androidx.compose.ui.window.DialogWindowProvider)?.window?.let {
                androidx.core.view.WindowCompat.getInsetsController(it, view).apply { isAppearanceLightStatusBars = !dark; isAppearanceLightNavigationBars = !dark }
            }
        }
        DevBubbleOver()
        Column(Modifier.fillMaxSize().background(colors.panel)) {
            Header("", back = onDismiss)
            Column(Modifier.weight(1f).verticalScroll(rememberScrollState())) {
                Column(Modifier.fillMaxWidth().padding(horizontal = 24.dp).padding(top = 4.dp, bottom = 20.dp)) {
                    Text(
                        "Version ${release.version}", Modifier.clip(Pill).background(colors.chipOn).padding(horizontal = 12.dp, vertical = 5.dp),
                        fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = colors.chipOnInk,
                    )
                    Spacer(Modifier.height(14.dp))
                    Text("What's new", fontSize = 34.sp, lineHeight = 38.sp, fontWeight = FontWeight.Bold, color = colors.foreground)
                    Text(
                        "${things(release.features.size)} ${if (upcoming) "coming with the update" else "in the version you have"}",
                        Modifier.padding(top = 6.dp), fontSize = 15.sp, color = colors.muted,
                    )
                }
                Column(Modifier.padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    release.features.forEachIndexed { i, f -> NoteCard(f, open == i) { open = if (open == i) -1 else i } }
                }
                Spacer(Modifier.height(16.dp))
            }
            Box(
                Modifier.navigationBarsPadding().fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp).height(52.dp).clip(Pill)
                    .background(colors.accentFill).clickable(onClick = if (upcoming) onUpdate else onDismiss),
                contentAlignment = Alignment.Center,
            ) { Text(if (upcoming) "Update now" else "Done", fontSize = 15.5.sp, fontWeight = FontWeight.SemiBold, color = Color.White) }
        }
    }
}

/** One new thing: folded, its name and the start of what it does; open, all of it and a "Try it" step. */
@Composable
private fun NoteCard(f: Feature, open: Boolean, onToggle: () -> Unit) {
    val (icon, tint) = noteIcon(f.title)
    val turn by animateFloatAsState(if (open) 180f else 0f, label = "note")
    Column(Modifier.fillMaxWidth().clip(Squircle(22.dp)).background(colors.bar).clickable(onClick = onToggle).padding(14.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            TileIcon(icon, tint)
            Spacer(Modifier.width(12.dp))
            Text(f.title, Modifier.weight(1f), fontSize = 15.5.sp, fontWeight = FontWeight.SemiBold, lineHeight = 20.sp, color = colors.foreground)
            Spacer(Modifier.width(8.dp))
            Icon(Ico.ArrowDown, if (open) "Less" else "More", Modifier.size(18.dp).rotate(turn), tint = colors.muted)
        }
        Text(
            f.description, Modifier.padding(top = 10.dp).animateContentSize(),
            fontSize = 14.sp, lineHeight = 20.sp, color = colors.muted,
            maxLines = if (open) Int.MAX_VALUE else 2, overflow = TextOverflow.Ellipsis,
        )
        AnimatedVisibility(open) {
            Row(Modifier.padding(top = 12.dp).fillMaxWidth().clip(Squircle(14.dp)).background(colors.panel).padding(12.dp), verticalAlignment = Alignment.Top) {
                Text("TRY IT", Modifier.padding(top = 2.dp), fontSize = 11.sp, fontWeight = FontWeight.Bold, letterSpacing = 0.8.sp, color = colors.chipOnInk)
                Spacer(Modifier.width(10.dp))
                Text(f.tryIt, fontSize = 13.5.sp, lineHeight = 19.sp, color = colors.foreground)
            }
        }
    }
}

/** An icon and colour for what a new thing is about, from its name; a spark for anything else. */
@Composable
internal fun noteIcon(title: String): Pair<ImageVector, Color> {
    val t = title.lowercase()
    fun has(vararg words: String) = words.any { it in t }
    return when {
        has("mention", "group", "people") -> (Ico.People to Color(0xFF7C3AED))
        has("clipboard", "cop") -> (Ico.Clipboard to Color(0xFF2563EB))
        has("wi-fi", "network", "hotspot") -> (Ico.Wifi to Color(0xFF059669))
        has("developer", "issue", "feedback", "crash") -> (Ico.Feedback to Color(0xFFEA580C))
        has("typing", "chat", "message", "reply") -> (Ico.Chats to Color(0xFF0D9488))
        has("photo", "picture", "image", "album", "video") -> (Ico.Gallery to Color(0xFFDB2777))
        has("file", "pdf", "download") -> (Ico.Folder to Color(0xFFD97706))
        has("voice", "record") -> (Ico.Mic to Color(0xFFDC2626))
        has("pair", "private", "lock", "secure") -> (Ico.Lock to Color(0xFF4F46E5))
        has("update") -> (Ico.Refresh to Color(0xFF475569))
        has("scan", "qr", "camera") -> (Ico.Scan to Color(0xFF0891B2))
        else -> (Ico.Magic to Color(0xFFD97706))
    }
}


/** One way LANDrop keeps things private: its name always, the sentence on how when opened. */
@Composable
private fun PrivacyPoint(icon: ImageVector, tint: Color, title: String, hint: String, open: Boolean, onToggle: () -> Unit) {
    val turn by animateFloatAsState(if (open) 180f else 0f, label = "point")
    Row(Modifier.fillMaxWidth().clickable(onClick = onToggle).padding(horizontal = 16.dp, vertical = 12.dp), verticalAlignment = Alignment.Top) {
        TileIcon(icon, tint)
        Spacer(Modifier.width(14.dp))
        Column(Modifier.weight(1f).padding(top = 11.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(title, Modifier.weight(1f), fontSize = 15.5.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground)
                Icon(Ico.ArrowDown, null, Modifier.size(18.dp).rotate(turn), tint = colors.muted)
            }
            AnimatedVisibility(open) {
                Text(hint, Modifier.padding(top = 4.dp, bottom = 4.dp), fontSize = 13.5.sp, lineHeight = 19.sp, color = colors.muted)
            }
        }
    }
}

/** AirVite Test's (the beta's) mark beside the name, as on its icon: white on amber, 5:1. Nothing in AirVite itself. */
@Composable
private fun TestBadge() {
    if (!BuildConfig.TEST_APP) return
    Spacer(Modifier.width(8.dp))
    Text(
        "TEST", Modifier.clip(Pill).background(Color(0xFFB45309)).padding(horizontal = 8.dp, vertical = 2.dp),
        fontSize = 11.sp, fontWeight = FontWeight.Bold, letterSpacing = 0.8.sp, color = Color.White,
    )
}
