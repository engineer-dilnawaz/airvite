package io.github.engineerdilnawaz.landrop.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import java.text.DateFormat
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale

// What the Chats, Devices, Clipboard and Notifications screens share.

private fun dayOffset(at: Long): Int {
    val then = Calendar.getInstance().apply { timeInMillis = at; set(Calendar.HOUR_OF_DAY, 0); set(Calendar.MINUTE, 0); set(Calendar.SECOND, 0); set(Calendar.MILLISECOND, 0) }
    val today = Calendar.getInstance().apply { set(Calendar.HOUR_OF_DAY, 0); set(Calendar.MINUTE, 0); set(Calendar.SECOND, 0); set(Calendar.MILLISECOND, 0) }
    return ((today.timeInMillis - then.timeInMillis) / 86_400_000L).toInt()
}

/** The chat list's time: the time today, "Yesterday", the weekday within a week, else d/m/yy. */
fun listTime(at: Long): String = when (dayOffset(at)) {
    0 -> DateFormat.getTimeInstance(DateFormat.SHORT).format(Date(at))
    1 -> "Yesterday"
    in 2..6 -> SimpleDateFormat("EEEE", Locale.getDefault()).format(Date(at))
    else -> SimpleDateFormat("d/M/yy", Locale.getDefault()).format(Date(at))
}

/** A day's label for grouping: Today, Yesterday, the weekday, or "5 Dec 2026". */
fun dayLabel(at: Long): String = when (dayOffset(at)) {
    0 -> "Today"
    1 -> "Yesterday"
    in 2..6 -> SimpleDateFormat("EEEE", Locale.getDefault()).format(Date(at))
    else -> SimpleDateFormat("d MMM yyyy", Locale.getDefault()).format(Date(at))
}

/** "online", or when it was last here: "last seen today at 3:20 PM". */
fun lastSeen(online: Boolean, at: Long?): String {
    if (online) return "online"
    if (at == null) return "not seen yet"
    val time = DateFormat.getTimeInstance(DateFormat.SHORT).format(Date(at))
    return when (dayOffset(at)) {
        0 -> "last seen today at $time"
        1 -> "last seen yesterday at $time"
        else -> "last seen ${SimpleDateFormat("d MMM", Locale.getDefault()).format(Date(at))} at $time"
    }
}

/** How long ago, for clipboard entries: Just now, 5 min ago, 2 h ago, then the day and time. */
fun ago(at: Long): String {
    val minutes = (System.currentTimeMillis() - at) / 60_000
    return when {
        minutes < 1 -> "Just now"
        minutes < 60 -> "$minutes min ago"
        minutes < 24 * 60 -> "${minutes / 60} h ago"
        else -> "${dayLabel(at)}, ${DateFormat.getTimeInstance(DateFormat.SHORT).format(Date(at))}"
    }
}

/** Paired devices being connected to just now, by id: their dot turns orange wherever it's drawn. */
val LocalConnecting = androidx.compose.runtime.compositionLocalOf<Set<String>> { emptySet() }

/**
 * A device's face with a green dot when it's online, an orange one while it's being connected to, and a grey one when
 * `away` asks for it while it's offline.
 */
@Composable
fun OnlineAvatar(name: String, seed: String, deviceId: String, online: Boolean, size: Dp = 49.dp, away: Boolean = false) {
    Box {
        Avatar(name, seed, size, deviceId = deviceId)
        // Green while it's online, orange while connecting, grey when `away` asks for it: a dot says it without words.
        val connecting = !online && deviceId in LocalConnecting.current
        if (online || connecting || away) {
            // On the face's edge, where a corner of its square meets the circle, however big the face: at a big face the
            // square's corner is far off the circle. 16 across at a list's size, a little bigger with a big face.
            val dot = maxOf(16.dp, size * 0.16f)
            val inset = size / 2 * (1 - 0.7071f) - dot / 2
            Box(
                Modifier.align(Alignment.BottomEnd).offset(-inset.coerceAtLeast(0.dp), -inset.coerceAtLeast(0.dp)).size(dot).clip(CircleShape).background(colors.panel).padding(3.dp)
                    .clip(CircleShape).background(if (online) colors.online else if (connecting) colors.connecting else colors.muted)
                    .semantics { contentDescription = if (online) "Online" else if (connecting) "Connecting" else "Offline" },
            )
        }
    }
}

/** The Wi-Fi Lounge belongs to no device, so it wears the channel mark in place of a face. */
@Composable
fun LoungeMark(size: Dp = 49.dp) {
    Box(Modifier.size(size).clip(CircleShape).background(colors.chipOn), contentAlignment = Alignment.Center) {
        Icon(Ico.People, null, Modifier.size(size / 2), tint = colors.chipOnInk)
    }
}

/** The chat with yourself is named after you, as on the laptops. */
fun mineName(node: io.github.engineerdilnawaz.landrop.core.Node) = "${node.selfName()} (You)"

/** An 11sp uppercase section label, optionally with a count and a chevron that folds the section. */
@Composable
fun Section(text: String, count: Int? = null, open: Boolean? = null, top: Dp = 18.dp, onToggle: (() -> Unit)? = null) {
    Row(
        Modifier.fillMaxWidth().let { if (onToggle != null) it.clickable(onClick = onToggle) else it }.padding(start = 20.dp, end = 20.dp, top = top, bottom = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(text.uppercase(), fontSize = 11.sp, fontWeight = FontWeight.SemiBold, letterSpacing = 0.9.sp, color = colors.muted)
        if (count != null) {
            Spacer(Modifier.width(8.dp))
            Text(
                count.grouped(), Modifier.clip(Squircle(6.dp)).background(colors.field).padding(horizontal = 6.dp, vertical = 1.dp),
                fontSize = 11.sp, fontWeight = FontWeight.SemiBold, color = colors.muted,
            )
        }
        if (open != null) {
            Spacer(Modifier.width(4.dp))
            Icon(Ico.ArrowDown, if (open) "Fold" else "Unfold", Modifier.size(18.dp).rotate(if (open) 0f else -90f), tint = colors.muted)
        }
    }
}

/** A row's two lines: title over a muted subtitle. */
@Composable
fun TwoLines(title: String, subtitle: String, modifier: Modifier = Modifier) {
    Column(modifier) {
        Text(title, fontSize = 15.5.sp, fontWeight = FontWeight.Medium, color = colors.foreground, maxLines = 1)
        Text(subtitle, fontSize = 13.5.sp, color = colors.muted, maxLines = 1)
    }
}

/**
 * Under a paired device's name while it's offline: "connecting…" while it's being tried, else when it was last seen
 * and why it's offline, as far as this phone can tell. Messages to it wait and go once it's online.
 */
fun offlineStatus(o: io.github.engineerdilnawaz.landrop.core.Offline?, lastSeen: Long?): String {
    if (o?.connecting == true) return "connecting…"
    val seen = lastSeen?.let { "last seen ${lastHere(it)}" } ?: "offline"
    val why = when (o?.why) {
        io.github.engineerdilnawaz.landrop.core.AwayReason.Nearby -> "nearby, but this Wi-Fi doesn't connect you"
        io.github.engineerdilnawaz.landrop.core.AwayReason.Quiet -> "AirVite may be closed on it, or it's asleep"
        else -> "not on this Wi-Fi"
    }
    return "$seen · $why"
}
