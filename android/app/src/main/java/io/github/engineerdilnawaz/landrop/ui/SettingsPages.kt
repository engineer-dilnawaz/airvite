package io.github.engineerdilnawaz.landrop.ui

import android.content.Intent
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.platform.LocalClipboardManager
import android.os.Build
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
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
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.github.engineerdilnawaz.landrop.BuildConfig
import io.github.engineerdilnawaz.landrop.R
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.engineerdilnawaz.landrop.core.Node
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** One settings page, by its name in the route. */
@Composable
fun SettingsPage(node: Node, page: String, go: Go) {
    // Feedback lays itself out, with its own keyboard handling and a Send button at the foot.
    if (page == "feedback") return FeedbackScreen(go)
    // About shrinks its card as you scroll, so it lays itself out too.
    if (page == "about") return AboutScreen(node, go)
    // The backup lock keeps its buttons at the foot, above the keyboard, so it lays itself out too.
    if (page == "backup") return BackupLockScreen(node, go)
    val title = when (page) {
        "appearance" -> "Appearance"
        "chats" -> "Chats"
        "notifications" -> "Notifications"
        "storage" -> "Storage"
        "developer" -> "Developer mode"
        "log_queue" -> "Connection log"
        "clipboard" -> "Clipboard"
        "chat_backup" -> "Chat backup"
        else -> "Settings"
    }
    Column(Modifier.fillMaxSize().background(colors.panel)) {
        Header(title, back = { go.back() })
        // Appearance keeps its chat preview in sight while the choices under it scroll.
        if (page == "appearance") AppearancePreview()
        // The keyboard shortens the page itself, so a field being typed in scrolls up clear of it.
        Column(Modifier.fillMaxSize().imePadding().verticalScroll(rememberScrollState()).navigationBarsPadding()) {
            when (page) {
                "appearance" -> AppearancePage(node)
                "chats" -> ChatsSettingsPage(node)
                "notifications" -> NotificationsPage(node)
                "storage" -> StoragePage(node, go)
                "developer" -> DeveloperPage(node, go)
                "log_queue" -> LogQueuePage()
                "clipboard" -> ClipboardSettingsPage(node)
                "chat_backup" -> ChatBackupPage(node, go)
            }
            Spacer(Modifier.height(32.dp))
        }
    }
}

/** A setting saved as "on"/"off", with its default. */
@Composable
fun switchSetting(node: Node, key: String, default: Boolean): Boolean =
    query(node, default, key) { node.store.switch(key, default) }

fun Node.setSwitch(key: String, on: Boolean) = store.setSetting(key, if (on) "on" else "off")

/** The settings write off the main thread: the database never holds up a tap. */
fun Node.save(write: Node.() -> Unit) { scope.launch { write() } }

// ---------- Notifications ----------

/**
 * Notifications: the system's own settings as a strip on top, a banner as it would arrive now (under the app icon
 * picked in Appearance), the two main switches, then each kind.
 */
@Composable
private fun NotificationsPage(node: Node) {
    val context = LocalContext.current
    val notify = switchSetting(node, "notify", true)
    val text = switchSetting(node, "notify_text", true)
    // Read each time the page opens, so a colour just picked in Appearance shows here at once.
    val icon = remember { io.github.engineerdilnawaz.landrop.AppIcon.current(context) }

    // Sound, vibration and the lock screen are Android's to set: one tap away, above everything else here.
    Row(
        Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp).clip(squircle(18.dp)).background(colors.chipOn).clickable {
            context.startActivity(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName))
        }.padding(horizontal = 14.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(Ico.Sliders, null, Modifier.size(20.dp), tint = colors.chipOnInk)
        Spacer(Modifier.width(12.dp))
        Text("Sound, vibration and lock screen", Modifier.weight(1f), fontSize = 14.sp, fontWeight = FontWeight.Medium, color = colors.chipOnInk)
        Text("Open", fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = colors.chipOnInk)
        Icon(Ico.ArrowRight, null, Modifier.padding(start = 2.dp).size(16.dp), tint = colors.chipOnInk)
    }

    // The preview: a banner as Android shows it. Off, the same banner fades behind a pill that says so, so what
    // turning them on brings back stays in view.
    Box(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp).clip(squircle(28.dp)).background(colors.wall).padding(16.dp), contentAlignment = Alignment.Center) {
        Row(
            Modifier.fillMaxWidth().alpha(if (notify) 1f else 0.3f).clip(squircle(22.dp)).background(colors.panel).padding(14.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            AppIconTile(icon, 40.dp)
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text("Office iMac", Modifier.weight(1f), fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground)
                    Text("AirVite · now", fontSize = 12.sp, color = colors.muted)
                }
                Text(if (text) "Sent you the slides for tomorrow" else "New message", fontSize = 14.sp, color = colors.muted, maxLines = 1)
            }
        }
        if (!notify) Row(
            Modifier.clip(CircleShape).background(colors.foreground).padding(horizontal = 14.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(Ico.Bell, null, Modifier.size(16.dp), tint = colors.panel)
            Spacer(Modifier.width(6.dp))
            Text("Notifications are off", fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = colors.panel)
        }
    }

    // The two that decide everything below, as one short list like the kinds under them.
    PageSection("Banners") {
        SwitchRow("Notifications", "Banner and sound for new messages", notify) { on -> node.save { setSwitch("notify", on) } }
        SwitchRow(
            "Show message text", if (text) "Banners show what was written" else "Banners say only who wrote",
            text && notify, enabled = notify,
        ) { on -> node.save { setSwitch("notify_text", on) } }
    }

    // Each kind on its own, all on until turned off. With notifications off they stay in view, dimmed, so what comes
    // back when they're turned on is plain. The Notifications list keeps everything whatever these say.
    // One list, as Clipboard's auto-share rules: a short line each, so the six read at a glance.
    // The Lounge's only while it's on (Settings → Chats).
    val lounge = switchSetting(node, "lounge", false)
    PageSection("Notify me about", modifier = Modifier.alpha(if (notify) 1f else 0.5f)) {
        for ((key, words) in listOf(
            "notify_messages" to ("Messages" to "Your chats and groups"),
            "notify_mentions" to ("Mentions and replies" to "Even when Messages is off"),
            "notify_lounge" to ("Wi-Fi Lounge" to "Everyone on this Wi-Fi"),
            "notify_clipboard" to ("Clipboard" to "Your shared clip is copied or unshared"),
            "notify_pairing" to ("Pairing and history" to "Requests and their answers"),
            "notify_groups" to ("Groups" to "You're added to one"),
        ).filter { lounge || it.first != "notify_lounge" }) {
            val on = switchSetting(node, key, true)
            SwitchRow(words.first, words.second, on && notify, enabled = notify) { want -> node.save { setSwitch(key, want) } }
        }
    }
}

// ---------- Developer mode ----------

/**
 * What the connection log hasn't sent yet, an upload per row (a day's lines, at most 2,000 each), and Send now: for
 * something that should be looked at quickly, instead of waiting for the next upload. The 15-minute uploads go on as ever.
 */
@Composable
private fun LogQueuePage() {
    val scope = rememberCoroutineScope()
    val toaster = LocalToaster.current
    var batches by remember { mutableStateOf<List<io.github.engineerdilnawaz.landrop.core.Journal.Batch>?>(null) }
    var sending by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) { batches = io.github.engineerdilnawaz.landrop.core.Journal.queue() }
    val list = batches
    Text(
        "During the beta, the connection log goes up on its own every 15 minutes, and about a minute after a drop or a failed call. " +
            "When something should be looked at now, Send now sends everything below at once.",
        Modifier.padding(horizontal = 24.dp, vertical = 10.dp), fontSize = 13.sp, lineHeight = 19.sp, color = colors.muted,
    )
    when {
        list == null -> {}
        list.isEmpty() -> Text("Nothing waiting: everything has gone up.", Modifier.padding(horizontal = 24.dp, vertical = 12.dp), fontSize = 15.sp, color = colors.foreground)
        else -> {
            GroupLabel("${list.sumOf { it.lines }.grouped()} lines in ${if (list.size == 1) "1 upload" else "${list.size} uploads"}")
            Card {
                val time = java.time.format.DateTimeFormatter.ofPattern("HH:mm")
                val zone = java.time.ZoneId.systemDefault()
                list.forEachIndexed { i, b ->
                    val from = time.format(java.time.Instant.ofEpochMilli(b.from).atZone(zone))
                    val to = time.format(java.time.Instant.ofEpochMilli(b.to).atZone(zone))
                    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp)) {
                        Text("${b.day} · ${b.lines.grouped()} ${if (b.lines == 1) "line" else "lines"}", fontSize = 15.sp, color = colors.foreground)
                        Text("$from – $to · ${bytes(b.bytes.toLong())}", fontSize = 13.sp, color = colors.muted)
                    }
                    if (i < list.lastIndex) androidx.compose.material3.HorizontalDivider(Modifier.padding(start = 16.dp), color = colors.divider)
                }
            }
        }
    }
    FilledAction(
        if (sending) "Sending…" else "Send now",
        Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 16.dp),
        enabled = !sending && !list.isNullOrEmpty(),
    ) {
        sending = true
        scope.launch {
            val said = runCatching { io.github.engineerdilnawaz.landrop.core.Journal.sendNow() }.getOrElse { "Couldn't send: ${it.message}" }
            toaster.show(said)
            batches = runCatching { io.github.engineerdilnawaz.landrop.core.Journal.queue() }.getOrNull()
            sending = false
        }
    }
}

/** Developer mode: one switch, and what it keeps and where it goes, said plainly before it's turned on. */
@Composable
private fun DeveloperPage(node: Node, go: Go) {
    val context = LocalContext.current
    val on by io.github.engineerdilnawaz.landrop.core.DevLog.on.collectAsStateWithLifecycle()
    SwitchCard(
        Ico.Feedback, Color(0xFFEA580C), "Developer mode", on,
        "While it's on, this app keeps its own log on this phone, with each network change and screen opened, and writes down a crash before it closes. " +
            "A floating button over every screen lets you write an issue point by point with screenshots; the log is kept with it.",
    ) { want ->
        node.save {
            setSwitch("dev_mode", want)
            if (want) io.github.engineerdilnawaz.landrop.core.DevLog.start(context.applicationContext)
            else io.github.engineerdilnawaz.landrop.core.DevLog.stop(context.applicationContext)
        }
    }
    Text(
        "Each issue is uploaded as soon as it's saved, to its own folder in AirVite's GitHub repo (the dev-issues branch): the issue, its screenshots and the app's log. Without internet it waits and goes when the phone is back online. " +
            "The repo is public, so anyone can read them, and the log can include device names, addresses and file names. " +
            "Turning this off deletes what's on this phone; what's in GitHub stays.",
        Modifier.padding(horizontal = 24.dp, vertical = 10.dp), fontSize = 13.sp, lineHeight = 19.sp, color = colors.muted,
    )
    // The connection log goes up on its own every 15 minutes; this shows what's waiting and sends it now.
    GroupLabel("Connection log")
    Card { SettingsRow(Ico.Upload, "Waiting to send", "What the connection log hasn't sent yet, and Send now for something to look at quickly") { go.settings("log_queue") } }
    // Voice calls (test): this release's two Wi-Fi tunings, each off for a test call, to see if a Wi-Fi handles them badly.
    val dscp = switchSetting(node, io.github.engineerdilnawaz.landrop.core.CALL_DSCP_SETTING, true)
    val lowLatency = switchSetting(node, io.github.engineerdilnawaz.landrop.core.CALL_LOW_LATENCY_SETTING, true)
    GroupLabel("Voice calls")
    Card {
        SwitchRow("Mark the voice for the router", "Tells the Wi-Fi to send call sound first. Turn off to test a call without it.", dscp) { on ->
            node.save { setSwitch(io.github.engineerdilnawaz.landrop.core.CALL_DSCP_SETTING, on) }
        }
        SwitchRow("Low-latency Wi-Fi during calls", "Keeps the Wi-Fi out of power saving while a call lasts. Turn off to test a call without it.", lowLatency) { on ->
            node.save { setSwitch(io.github.engineerdilnawaz.landrop.core.CALL_LOW_LATENCY_SETTING, on) }
        }
    }
    // Its own switch: the monitor without the issue button over every screen.
    val monitor by io.github.engineerdilnawaz.landrop.core.DevMetrics.shown.collectAsStateWithLifecycle()
    GroupLabel("Performance")
    Card {
        SwitchRow("Performance monitor", "FPS, frame time, memory and CPU in a floating card", monitor) { want ->
            io.github.engineerdilnawaz.landrop.core.DevMetrics.show(want)
            node.save { setSwitch("perf_monitor", want) }
        }
    }
    // Debug builds only: a full history to try the app with, and a way to take it out again.
    if (io.github.engineerdilnawaz.landrop.BuildConfig.DEBUG) {
        val toaster = LocalToaster.current
        var busy by remember { mutableStateOf(false) }
        GroupLabel("Pictures")
        Card {
            SwitchRow(
                "Slow album pictures", "Each album cell shimmers for a moment before its picture shows, to see how it loads. Off again when the app restarts.",
                SlowPictures.on,
            ) { SlowPictures.on = it }
            SwitchRow(
                "Slow storage measuring", "Settings → Storage leaves out its last numbers and shimmers for a few seconds while it measures, to see how it first loads. Off again when the app restarts.",
                SlowStorage.on,
            ) { SlowStorage.on = it }
        }
        GroupLabel("Test data")
        Card {
            Row(Modifier.fillMaxWidth().padding(16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                for ((label, fill) in listOf("Fill with test data" to true, "Remove test data" to false)) Box(
                    Modifier.weight(1f).height(46.dp).clip(Pill).background(colors.chipOn).clickable(enabled = !busy) {
                        busy = true
                        if (fill) toaster.show("Adding test data…")
                        node.scope.launch(kotlinx.coroutines.Dispatchers.IO) {
                            val said = runCatching {
                                if (fill) "Added %,d test messages".format(io.github.engineerdilnawaz.landrop.core.Seed.fill(node.store))
                                else { io.github.engineerdilnawaz.landrop.core.Seed.remove(node.store); "Test data removed" }
                            }.getOrElse { "Couldn't: ${it.message}" }
                            kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.Main) { busy = false; toaster.show(said) }
                        }
                    },
                    contentAlignment = Alignment.Center,
                ) { Text(label, fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = colors.chipOnInk.copy(alpha = if (busy) 0.5f else 1f)) }
            }
        }
        Text(
            "Adds 36 devices that aren't really here, each with a chat from one message to 2,000, ten groups of them and 800 " +
                "Lounge messages, with replies, edits, deleted ones and unread ones. All of it comes out with Remove test data.",
            Modifier.padding(horizontal = 24.dp, vertical = 10.dp), fontSize = 13.sp, lineHeight = 19.sp, color = colors.muted,
        )
    }
}
