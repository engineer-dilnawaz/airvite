package io.github.engineerdilnawaz.landrop.ui

import io.github.engineerdilnawaz.landrop.core.Backup
import io.github.engineerdilnawaz.landrop.core.clipboardSettings
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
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
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.github.engineerdilnawaz.landrop.BuildConfig
import io.github.engineerdilnawaz.landrop.core.Node
import androidx.lifecycle.compose.collectAsStateWithLifecycle

/**
 * The Settings tab: you on top, then one list in three groups (Make it yours, Your data, Help), each row saying
 * what's inside and showing what it's set to now, so people learn what's there without opening each page.
 */
@Composable
fun SettingsScreen(node: Node, go: Go, modifier: Modifier = Modifier) {
    val name = query(node, "") { node.selfName() }
    val theme = query(node, "system") { node.store.setting("theme") ?: "system" }
    val accentId = query(node, "green") { node.store.setting("accent") ?: "green" }
    val accent = accents.firstOrNull { it.id == accentId } ?: accents.first()
    val notify = switchSetting(node, "notify", true)
    val live = switchSetting(node, "live_typing", true)
    val paired = query(node, 0) { node.store.paired().size }
    val context = androidx.compose.ui.platform.LocalContext.current
    var used by androidx.compose.runtime.remember { androidx.compose.runtime.mutableStateOf<Long?>(null) }
    androidx.compose.runtime.LaunchedEffect(Unit) { used = io.github.engineerdilnawaz.landrop.core.measureStorage(context, node.store).total }

    Column(modifier.fillMaxSize().background(colors.panel)) {
        Header("Settings")
        val scroll = rememberScrollState()
        ToTopOnRetap(go, Tab.Settings) { scroll.animateScrollTo(0) }
        Column(Modifier.fillMaxSize().verticalScroll(scroll).padding(horizontal = 16.dp)) {
            // You, in a soft accent wash: face, name, that you can be found, and your code one tap away.
            Column(
                Modifier.fillMaxWidth().padding(top = 4.dp).clip(Squircle(28.dp)).background(colors.chipOn).clickable { go.profile() }.padding(18.dp),
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    SelfAvatar(node, 68.dp)
                    Spacer(Modifier.width(14.dp))
                    Column(Modifier.weight(1f)) {
                        Text(name, fontSize = 19.sp, fontWeight = FontWeight.Bold, color = colors.foreground, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Spacer(Modifier.height(4.dp))
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Pulse(10.dp)
                            Spacer(Modifier.width(6.dp))
                            Text("Visible on this Wi-Fi", fontSize = 13.sp, color = colors.chipOnInk)
                        }
                    }
                }
                Spacer(Modifier.height(16.dp))
                // The card opens Profile; your code and your devices are one tap away.
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    HeroButton(Ico.Scan, "My code", Modifier.weight(1f)) { go.connect() }
                    HeroButton(Ico.People, if (paired == 1) "1 paired" else "${paired.grouped()} paired", Modifier.weight(1f)) { go.tab(Tab.Devices) }
                }
            }

            // After Clear storage the old backup can't be replaced until its folder is handed back: said here until it is.
            val blocked = query(node, false) { node.store.setting("backup_blocked") != null }
            val unblock = androidx.activity.compose.rememberLauncherForActivityResult(androidx.activity.result.contract.ActivityResultContracts.OpenDocumentTree()) { tree ->
                if (tree != null) node.scope.launch(Dispatchers.IO) { if (Backup.clearOld(context, tree)) Backup.write(context, node.store) }
            }
            if (blocked) {
                Spacer(Modifier.height(12.dp))
                ListGroup {
                    ListRow(Ico.History, Color(0xFFDC2626), "Backup paused", "Tap, then Use this folder, so AirVite can keep your chats safe") { unblock.launch(Backup.folder) }
                }
            }

            // One list in three groups, each row saying what's inside and, on the right, what it's set to now.
            GroupHeading("Make it yours")
            ListGroup {
                ListRow(Ico.Brush, Color(0xFF7C3AED), "Appearance", "Theme, app icon and colour, text size, wallpaper", "${themeLabel(theme)} · ${accent.label}") { go.settings("appearance") }
                ListRow(Ico.Chats, colors.accentFill, "Chats", "Live typing, file uploads, Lounge clean-up", if (live) "Live typing" else null) { go.settings("chats") }
                ListRow(Ico.Bell, Color(0xFFDC2626), "Notifications", "Banners, sound, message text on the lock screen", if (notify) "On" else "Off") { go.settings("notifications") }
            }

            GroupHeading("Your data")
            ListGroup {
                val clip = query(node, io.github.engineerdilnawaz.landrop.core.ClipboardSettings()) { node.store.clipboardSettings() }
                ListRow(
                    Ico.Clipboard, Color(0xFF0E7490), "Clipboard",
                    if (!clip.on) "History off" else if (clip.keepBy == "days") "History kept ${clip.keepDays} days" else "History keeps ${"%,d".format(clip.keepItems)} entries",
                ) { go.settings("clipboard") }
                ListRow(Ico.Storage, Color(0xFF0891B2), "Storage", used?.let { "${bytes(it)} used · free up space" } ?: "What AirVite keeps on this phone") { go.settings("storage") }
                if (Backup.available) {
                    val every = query(node, io.github.engineerdilnawaz.landrop.core.BackupWork.DEFAULT) { io.github.engineerdilnawaz.landrop.core.BackupWork.every(node.store) }
                    ListRow(Ico.History, Color(0xFF059669), "Chat backup", "Back up now, how often, and the backup lock", scheduleLabel(every)) { go.settings("chat_backup") }
                }
            }

            GroupHeading("Help")
            ListGroup {
                ListRow(Ico.Feedback, Color(0xFF2563EB), "Send feedback", "Ideas and problems, straight to us") { go.settings("feedback") }
                ListRow(Ico.Info, Color(0xFF475569), "About AirVite", "${if (BuildConfig.TEST_APP) "Test build · " else ""}Version ${BuildConfig.VERSION_NAME} · what's new and updates") { go.settings("about") }
                val dev by io.github.engineerdilnawaz.landrop.core.DevLog.on.collectAsStateWithLifecycle()
                ListRow(Ico.Danger, Color(0xFFEA580C), "Developer mode", "Log, crashes and issues for testing", if (dev) "On" else "Off") { go.settings("developer") }
            }

            Row(Modifier.fillMaxWidth().padding(start = 4.dp, top = 24.dp), verticalAlignment = Alignment.CenterVertically) {
                Icon(Ico.Lock, null, Modifier.size(14.dp), tint = colors.muted)
                Spacer(Modifier.width(6.dp))
                Text("Everything you send stays on this Wi-Fi.", fontSize = 12.5.sp, color = colors.muted)
            }
            Spacer(Modifier.navigationBarsPadding().height(BarSpace))
        }
    }
}

private fun themeLabel(id: String) = when (id) {
    "light" -> "Light"
    "dark" -> "Dark"
    else -> "System"
}

/** One of the three buttons on your card: panel-coloured, an icon over a short label. */
@Composable
private fun HeroButton(icon: ImageVector, label: String, modifier: Modifier, onClick: () -> Unit) {
    Column(
        modifier.clip(Squircle(16.dp)).background(colors.panel).clickable(onClick = onClick).padding(vertical = 10.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Icon(icon, null, Modifier.size(20.dp), tint = colors.chipOnInk)
        Spacer(Modifier.height(4.dp))
        Text(label, fontSize = 12.5.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

/** A group's name over it, in small capitals. */
@Composable
private fun GroupHeading(text: String) = Text(
    text.uppercase(), Modifier.padding(start = 8.dp, top = 24.dp, bottom = 8.dp),
    fontSize = 12.sp, fontWeight = FontWeight.SemiBold, letterSpacing = 0.8.sp, color = colors.muted,
)

/** Rows that belong together, on one rounded panel. */
@Composable
internal fun ListGroup(content: @Composable androidx.compose.foundation.layout.ColumnScope.() -> Unit) =
    Column(Modifier.fillMaxWidth().clip(Squircle(24.dp)).background(colors.bar).padding(vertical = 4.dp), content = content)

/** One setting: its icon, its name and what's inside, what it's set to now on the right, and an arrow. */
@Composable
internal fun ListRow(icon: ImageVector, tint: Color, title: String, hint: String, value: String? = null, onClick: () -> Unit) {
    Row(Modifier.fillMaxWidth().clickable(onClick = onClick).padding(horizontal = 14.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
        TileIcon(icon, tint, 40.dp)
        Spacer(Modifier.width(14.dp))
        Column(Modifier.weight(1f)) {
            Text(title, fontSize = 15.5.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(hint, fontSize = 13.sp, lineHeight = 17.sp, color = colors.muted, maxLines = 2, overflow = TextOverflow.Ellipsis)
        }
        if (value != null) {
            Spacer(Modifier.width(8.dp))
            Text(value, fontSize = 13.sp, color = colors.muted, maxLines = 1)
        }
        Spacer(Modifier.width(4.dp))
        Icon(Ico.ArrowRight, null, Modifier.size(18.dp), tint = colors.muted)
    }
}

/** A tinted icon: the colour softly behind, the colour itself on top (lifted a touch in dark mode so it reads). */
@Composable
internal fun TileIcon(icon: ImageVector, tint: Color, size: androidx.compose.ui.unit.Dp = 44.dp) {
    val ink = if (colors.dark) lerp(tint, Color.White, 0.35f) else tint
    Box(Modifier.size(size).clip(Squircle(size / 3.15f)).background(ink.copy(alpha = 0.14f)), contentAlignment = Alignment.Center) {
        Icon(icon, null, Modifier.size(size / 2), tint = ink)
    }
}
