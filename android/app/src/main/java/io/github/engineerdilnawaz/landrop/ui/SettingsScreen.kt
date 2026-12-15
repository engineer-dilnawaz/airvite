package io.github.engineerdilnawaz.landrop.ui

import io.github.engineerdilnawaz.landrop.core.Backup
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
 * The Settings tab, laid out like a dashboard rather than a list: you on top, then a tile for each kind of setting
 * showing what it's set to now, with a small preview of it, so most questions are answered without opening a page.
 */
@Composable
fun SettingsScreen(node: Node, go: Go, modifier: Modifier = Modifier) {
    val name = query(node, "") { node.selfName() }
    val theme = query(node, "system") { node.store.setting("theme") ?: "system" }
    val accentId = query(node, "green") { node.store.setting("accent") ?: "green" }
    val accent = accents.firstOrNull { it.id == accentId } ?: accents.first()
    val notify = switchSetting(node, "notify", true)
    val live = switchSetting(node, "live_typing", false)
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
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    HeroButton(Ico.User, "Profile", Modifier.weight(1f)) { go.profile() }
                    HeroButton(Ico.Scan, "My code", Modifier.weight(1f)) { go.connect() }
                    HeroButton(Ico.People, if (paired == 1) "1 paired" else "$paired paired", Modifier.weight(1f)) { go.tab(Tab.Devices) }
                }
            }

            Spacer(Modifier.height(12.dp))
            TileRow {
                Tile(Ico.Brush, Color(0xFF7C3AED), "Appearance", "${themeLabel(theme)} · ${accent.label}", Modifier.weight(1f), { go.settings("appearance") }) {
                    // The theme and accent at a glance: a page swatch with the accent dot on it.
                    Box(Modifier.size(28.dp).clip(CircleShape).background(if (theme == "dark") Color(0xFF1F2328) else Color(0xFFE6E8EB))) {
                        Box(Modifier.align(Alignment.Center).size(12.dp).clip(CircleShape).background(accent.swatch))
                    }
                }
                Tile(Ico.Chats, colors.accentFill, "Chats", if (live) "Live typing on" else "Live typing off", Modifier.weight(1f), { go.settings("chats") }) {
                    StatusDot(live) { node.save { setSwitch("live_typing", !live) } }
                }
            }
            Spacer(Modifier.height(12.dp))
            TileRow {
                Tile(Ico.Bell, Color(0xFFDC2626), "Notifications", if (notify) "Banners and sound" else "Off", Modifier.weight(1f), { go.settings("notifications") }) {
                    StatusDot(notify) { node.save { setSwitch("notify", !notify) } }
                }
                Tile(Ico.Feedback, Color(0xFF2563EB), "Send feedback", "Ideas and problems", Modifier.weight(1f), { go.settings("feedback") })
            }
            Spacer(Modifier.height(12.dp))

            // After Clear storage the old backup can't be replaced until its folder is handed back: said here until it is.
            val blocked = query(node, false) { node.store.setting("backup_blocked") != null }
            val unblock = androidx.activity.compose.rememberLauncherForActivityResult(androidx.activity.result.contract.ActivityResultContracts.OpenDocumentTree()) { tree ->
                if (tree != null) node.scope.launch(Dispatchers.IO) { if (Backup.clearOld(context, tree)) Backup.write(context, node.store) }
            }
            if (blocked) {
                WideTile(Ico.History, Color(0xFFDC2626), "Backup paused", "Tap, then Use this folder, so LANDrop can keep your chats safe") { unblock.launch(Backup.folder) }
                Spacer(Modifier.height(12.dp))
            }

            // Storage and About: wide tiles, since they're read more than tapped.
            WideTile(Ico.Storage, Color(0xFF0891B2), "Storage", used?.let { "${bytes(it)} used · Free up space" } ?: "What LANDrop keeps on this phone") { go.settings("storage") }
            Spacer(Modifier.height(12.dp))
            if (Backup.available) {
                val locked = query(node, false) { node.store.setting(Backup.LOCK) != null }
                WideTile(Ico.Lock, Color(0xFF059669), "Backup lock", if (locked) "On · only your recovery key opens it" else "Off · lock your backup with a recovery key") { go.settings("backup") }
                Spacer(Modifier.height(12.dp))
            }
            WideTile(Ico.Info, Color(0xFF475569), "About LANDrop", "Version ${BuildConfig.VERSION_NAME} · What's new and updates") { go.settings("about") }
            Spacer(Modifier.height(12.dp))
            val dev by io.github.engineerdilnawaz.landrop.core.DevLog.on.collectAsStateWithLifecycle()
            WideTile(Ico.Feedback, Color(0xFFEA580C), "Developer mode", if (dev) "On · log kept, issue button shown" else "For testing: log, crashes and issues") { go.settings("developer") }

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

/** A tile the width of the page: its icon, its name and what it says now, and an arrow. */
@Composable
private fun WideTile(icon: ImageVector, tint: Color, title: String, value: String, onClick: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().clip(Squircle(24.dp)).background(colors.bar).clickable(onClick = onClick).padding(16.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        TileIcon(icon, tint)
        Spacer(Modifier.width(14.dp))
        Column(Modifier.weight(1f)) {
            Text(title, fontSize = 16.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground)
            Text(value, fontSize = 13.sp, color = colors.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        Icon(Ico.ArrowRight, null, Modifier.size(18.dp), tint = colors.muted)
    }
}

@Composable
private fun TileRow(content: @Composable RowScope.() -> Unit) = Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp), content = content)

/** A tinted icon: the colour softly behind, the colour itself on top (lifted a touch in dark mode so it reads). */
@Composable
internal fun TileIcon(icon: ImageVector, tint: Color) {
    val ink = if (colors.dark) lerp(tint, Color.White, 0.35f) else tint
    Box(Modifier.size(44.dp).clip(Squircle(14.dp)).background(ink.copy(alpha = 0.14f)), contentAlignment = Alignment.Center) {
        Icon(icon, null, Modifier.size(22.dp), tint = ink)
    }
}

/** A square-ish tile: its icon and a small preview of the setting on top, its name and current value below. */
@Composable
private fun Tile(icon: ImageVector, tint: Color, title: String, value: String, modifier: Modifier, onClick: () -> Unit, preview: (@Composable () -> Unit)? = null) {
    Column(modifier.height(148.dp).clip(Squircle(24.dp)).background(colors.bar).clickable(onClick = onClick).padding(16.dp)) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.Top) {
            TileIcon(icon, tint)
            Spacer(Modifier.weight(1f))
            preview?.invoke()
        }
        Spacer(Modifier.weight(1f))
        Text(title, fontSize = 16.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground, maxLines = 1)
        Spacer(Modifier.height(2.dp))
        Text(value, fontSize = 13.sp, color = colors.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

/** On or off at a glance, and a tap flips it right here: a little switch, filled in the accent when on. */
@Composable
private fun StatusDot(on: Boolean, onToggle: () -> Unit) {
    Box(
        Modifier.size(width = 34.dp, height = 20.dp).clip(CircleShape).background(if (on) colors.accentFill else colors.muted.copy(alpha = 0.3f))
            .clickable(onClick = onToggle),
    ) {
        Box(Modifier.align(if (on) Alignment.CenterEnd else Alignment.CenterStart).offset(x = if (on) (-3).dp else 3.dp).size(14.dp).clip(CircleShape).background(Color.White))
    }
}
