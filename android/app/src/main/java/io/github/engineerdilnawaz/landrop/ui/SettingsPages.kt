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
        "clipboard" -> "Clipboard"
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
                "developer" -> DeveloperPage(node)
                "clipboard" -> ClipboardSettingsPage(node)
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

/** Notifications: a banner preview that shows what you'll get, the two switches, and the system's own settings. */
@Composable
private fun NotificationsPage(node: Node) {
    val context = LocalContext.current
    val notify = switchSetting(node, "notify", true)
    val text = switchSetting(node, "notify_text", true)

    // The preview: a notification as it would arrive now, or a quiet note when they're off.
    Box(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp).clip(squircle(28.dp)).background(colors.wall).padding(16.dp)) {
        if (notify) {
            Row(
                Modifier.fillMaxWidth().clip(squircle(20.dp)).background(colors.panel).padding(14.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(Modifier.size(40.dp).clip(squircle(12.dp)).background(colors.accentFill), contentAlignment = Alignment.Center) {
                    Icon(Ico.Chats, null, Modifier.size(22.dp), tint = Color.White)
                }
                Spacer(Modifier.width(12.dp))
                Column(Modifier.weight(1f)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text("Office iMac", Modifier.weight(1f), fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground)
                        Text("now", fontSize = 12.sp, color = colors.muted)
                    }
                    Text(if (text) "Sent you the slides for tomorrow" else "New message", fontSize = 13.5.sp, color = colors.muted, maxLines = 1)
                }
            }
        } else {
            Column(Modifier.fillMaxWidth().padding(vertical = 10.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                Icon(Ico.Bell, null, Modifier.size(28.dp), tint = colors.muted)
                Spacer(Modifier.height(6.dp))
                Text("No banners or sounds", fontSize = 14.sp, fontWeight = FontWeight.Medium, color = colors.muted)
            }
        }
    }

    SwitchCard(Ico.Bell, Color(0xFFDC2626), "Message notifications", notify, "A banner and a sound when a message arrives and its chat isn't open.") { on ->
        node.save { setSwitch("notify", on) }
    }
    SwitchCard(
        Ico.Eye, Color(0xFF7C3AED), "Show message text", text && notify,
        if (text) "Banners show what was written." else "Banners only say who wrote, so the words stay private on the lock screen.",
        enabled = notify,
    ) { on -> node.save { setSwitch("notify_text", on) } }

    Row(
        Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp).clip(squircle(24.dp)).background(colors.bar).clickable {
            context.startActivity(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName))
        }.padding(16.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        TileIcon(Ico.Sliders, Color(0xFF475569))
        Spacer(Modifier.width(14.dp))
        Column(Modifier.weight(1f)) {
            Text("System notification settings", fontSize = 16.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground)
            Text("Sounds, vibration and the lock screen", fontSize = 13.sp, color = colors.muted)
        }
        Icon(Ico.ArrowRight, null, Modifier.size(18.dp), tint = colors.muted)
    }

    // Each kind on its own, all on until turned off. With notifications off they stay in view, dimmed, so what comes
    // back when they're turned on is plain. The Notifications list keeps everything whatever these say.
    GroupLabel("Notify me about")
    for ((key, look) in listOf(
        "notify_messages" to Triple(Ico.Chats, Color(0xFF2563EB), "Messages" to "New messages in your chats and groups"),
        "notify_mentions" to Triple(Ico.Reply, Color(0xFF0891B2), "Mentions and replies" to "When someone @mentions you or replies to you, even with Messages off"),
        "notify_lounge" to Triple(Ico.Wifi, Color(0xFF15803D), "Wi-Fi Lounge" to "New messages in the Lounge"),
        "notify_clipboard" to Triple(Ico.Clipboard, Color(0xFFB45309), "Clipboard" to "Someone copies or stops sharing your shared clip"),
        "notify_pairing" to Triple(Ico.Link, Color(0xFF4F46E5), "Pairing and history" to "Requests to pair or for your chat history, and their answers"),
        "notify_groups" to Triple(Ico.People, Color(0xFFDB2777), "Groups" to "You're added to a group"),
    )) {
        val (icon, tint, words) = look
        val on = switchSetting(node, key, true)
        SwitchCard(icon, tint, words.first, on && notify, words.second, enabled = notify) { want -> node.save { setSwitch(key, want) } }
    }
}

// ---------- Developer mode ----------

/** Developer mode: one switch, and what it keeps and where it goes, said plainly before it's turned on. */
@Composable
private fun DeveloperPage(node: Node) {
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
    // Debug builds only: a full history to try the app with, and a way to take it out again.
    if (io.github.engineerdilnawaz.landrop.BuildConfig.DEBUG) {
        val toaster = LocalToaster.current
        var busy by remember { mutableStateOf(false) }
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
