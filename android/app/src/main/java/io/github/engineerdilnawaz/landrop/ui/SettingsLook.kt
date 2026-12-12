package io.github.engineerdilnawaz.landrop.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.github.engineerdilnawaz.landrop.core.Node

// Appearance (theme, colour, text size, wallpaper) and Chats (typing, files, pairing): two settings pages.

/**
 * Everything about how LANDrop looks on this phone, on one page: a live chat preview on top that changes as you pick,
 * then the theme, the accent colour, the text size and the chat wallpaper.
 */
@Composable
fun AppearancePage(node: Node) {
    val look = LocalLook.current
    // The preview: three bubbles on the chosen wallpaper, in the chosen theme, colour and size.
    Box(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp).clip(squircle(28.dp)).background(colors.wall)) {
        WallpaperPattern(look.wallpaper, Modifier.matchParentSize())
        Column(Modifier.fillMaxWidth().padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            PreviewBubble("Did the photos come through? 📸", "9:41 AM", mine = false, read = false)
            PreviewBubble("All of them, thanks!", "9:42 AM", mine = true, read = true)
            PreviewBubble("See you at 5", "9:42 AM", mine = true, read = false)
        }
    }

    CardSection("Theme", "System follows this device's light or dark setting.") {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            for ((id, label) in listOf("system" to "System", "light" to "Light", "dark" to "Dark")) {
                val on = look.theme == id
                Column(
                    Modifier.weight(1f).clip(squircle(20.dp)).background(if (on) colors.chipOn else colors.panel)
                        .clickable { node.save { store.setSetting("theme", id) } }.padding(8.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    ThemePreview(id, Modifier.fillMaxWidth().aspectRatio(0.72f))
                    Spacer(Modifier.height(8.dp))
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(label, fontSize = 14.sp, fontWeight = FontWeight.Medium, color = if (on) colors.chipOnInk else colors.foreground)
                        Spacer(Modifier.width(6.dp))
                        PickMark(on, Modifier.size(18.dp))
                    }
                    Spacer(Modifier.height(2.dp))
                }
            }
        }
    }

    val accent = accents.firstOrNull { it.id == look.accent } ?: accents.first()
    CardSection("Accent colour", "${accent.label} · buttons, your bubbles and highlights.") {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            for (a in accents) {
                val on = a.id == look.accent
                // Picked: the swatch shrinks inside a ring of itself, with a gap of the card's colour between.
                Box(
                    Modifier.size(38.dp).clip(CircleShape).background(a.swatch).clickable { node.save { store.setSetting("accent", a.id) } }
                        .let { if (on) it.padding(3.dp).clip(CircleShape).background(colors.bar).padding(3.dp).clip(CircleShape).background(a.swatch) else it },
                )
            }
        }
    }

    CardSection("Text size", "For messages in every chat.") {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("A", fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = colors.muted)
            Segmented(listOf("small" to "Small", "medium" to "Medium", "large" to "Large"), look.textSize, Modifier.weight(1f).padding(horizontal = 12.dp)) { id ->
                node.save { store.setSetting("text_size", id) }
            }
            Text("A", fontSize = 20.sp, fontWeight = FontWeight.SemiBold, color = colors.muted)
        }
    }

    CardSection("Chat wallpaper", "Behind the messages in every chat.") {
        val papers = listOf("plain" to "Plain", "doodles" to "Doodles", "dots" to "Dots", "grid" to "Grid", "lines" to "Lines", "waves" to "Waves")
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            for (row in papers.chunked(3)) {
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    for ((id, label) in row) {
                        val on = id == look.wallpaper
                        Column(Modifier.weight(1f).clip(squircle(18.dp)).clickable { node.save { store.setSetting("wallpaper", id) } }, horizontalAlignment = Alignment.CenterHorizontally) {
                            // Picked: a tick in the corner, no outline (the app draws no borders).
                            Box(Modifier.fillMaxWidth().aspectRatio(1f).clip(squircle(18.dp)).background(colors.wall)) {
                                WallpaperPattern(id, Modifier.matchParentSize())
                                if (on) Box(
                                    Modifier.align(Alignment.TopEnd).padding(8.dp).size(24.dp).clip(CircleShape).background(colors.accentFill),
                                    contentAlignment = Alignment.Center,
                                ) { Icon(Ico.Tick, "Picked", Modifier.size(13.dp), tint = Color.White) }
                            }
                            Spacer(Modifier.height(6.dp))
                            Text(label, fontSize = 13.sp, fontWeight = if (on) FontWeight.SemiBold else FontWeight.Normal, color = if (on) colors.chipOnInk else colors.muted)
                        }
                    }
                }
            }
        }
    }
    Text(
        "Only changes how LANDrop looks on this phone.",
        Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 8.dp), fontSize = 13.sp, color = colors.muted,
    )
}

/** One part of a settings page: a rounded card with its name and a line about it on top, then its controls. */
@Composable
internal fun CardSection(title: String, hint: String?, content: @Composable () -> Unit) {
    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp).clip(squircle(24.dp)).background(colors.bar).padding(16.dp)) {
        Text(title, fontSize = 16.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground)
        if (hint != null) Text(hint, Modifier.padding(top = 2.dp), fontSize = 13.sp, color = colors.muted)
        Spacer(Modifier.height(14.dp))
        content()
    }
}

/** A tiny chat in that theme's colours; System is split corner to corner. */
@Composable
private fun ThemePreview(id: String, modifier: Modifier) {
    val accent = colors.accentFill
    Canvas(modifier.clip(squircle(16.dp))) {
        fun scene(dark: Boolean) {
            val wall = if (dark) Color(0xFF0E1418) else Color(0xFFEFEAE2)
            val bar = if (dark) Color(0xFF1D262C) else Color(0xFFF0F2F5)
            val bubbleIn = if (dark) Color(0xFF202B31) else Color.White
            drawRect(wall)
            drawRect(bar, size = size.copy(height = size.height * 0.16f))
            drawCircle(accent.copy(alpha = 0.8f), size.width * 0.07f, Offset(size.width * 0.14f, size.height * 0.08f))
            val r = androidx.compose.ui.geometry.CornerRadius(size.width * 0.06f)
            drawRoundRect(bubbleIn, Offset(size.width * 0.08f, size.height * 0.26f), androidx.compose.ui.geometry.Size(size.width * 0.58f, size.height * 0.13f), r)
            drawRoundRect(accent.copy(alpha = if (dark) 0.55f else 0.3f), Offset(size.width * 0.34f, size.height * 0.45f), androidx.compose.ui.geometry.Size(size.width * 0.58f, size.height * 0.13f), r)
            drawRoundRect(bubbleIn, Offset(size.width * 0.08f, size.height * 0.64f), androidx.compose.ui.geometry.Size(size.width * 0.44f, size.height * 0.13f), r)
            drawRect(bar, Offset(0f, size.height * 0.86f), size.copy(height = size.height * 0.14f))
        }
        when (id) {
            "light" -> scene(false)
            "dark" -> scene(true)
            else -> {
                scene(false)
                val half = Path().apply { moveTo(size.width, 0f); lineTo(size.width, size.height); lineTo(0f, size.height); close() }
                clipPath(half) { scene(true) }
            }
        }
    }
}

/** How chats behave: typing, files and pairing. How they look lives in Appearance. */
@Composable
fun ChatsSettingsPage(node: Node) {
    val live = switchSetting(node, "live_typing", false)
    val upload = switchSetting(node, "upload_small", true)

    SwitchCard(
        Ico.Chats, colors.accentFill, "Live typing", live,
        if (live) "You see what others write as they type it, if they turned this on too, and they see yours."
        else "Others only see that you're typing. Turn on to see each other's messages as they're written, with others who turned it on.",
    ) { on -> node.save { setSwitch("live_typing", on) } }

    SwitchCard(
        Ico.Folder, Color(0xFFB45309), "Upload files under 500 MB", upload,
        if (upload) "They're copied to the other device and stay after you leave. Bigger files stream live from this phone."
        else "Everything streams live from this phone: it opens at once, and leaves the chat when this phone goes offline.",
    ) { on -> node.save { setSwitch("upload_small", on) } }

    // Hidden for now: pairing always just asks (Pairing.start). Restore this to let people choose a code again.
    // PairModeChoice(node)
}

/** How pairing confirms: just ask, type the code, or compare codes. Hidden for now, kept for when it's back. */
@Suppress("unused")
@Composable
private fun PairModeChoice(node: Node) {
    val mode = query(node, "ask") { node.store.pairMode() }
    CardSection("Pairing confirms by", "How a new device proves it's the one you meant.") {
        PairChoice(Ico.Send, "Just ask", "The other person accepts, like AirDrop. Check the security code in the chat later if you like.", mode == "ask", Modifier.fillMaxWidth()) {
            node.save { store.setPairMode("ask") }
        }
        Spacer(Modifier.height(10.dp))
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            PairChoice(Ico.Edit, "Type the code", "The other device types the code this phone shows.", mode == "type", Modifier.weight(1f)) {
                node.save { store.setPairMode("type") }
            }
            PairChoice(Ico.Ticks, "Compare codes", "Both screens show a code; you check they match.", mode == "compare", Modifier.weight(1f)) {
                node.save { store.setPairMode("compare") }
            }
        }
    }
}

/** A setting that's on or off, as its own card: tinted icon, name and switch on top, what it means below. */
@Composable
internal fun SwitchCard(icon: ImageVector, tint: Color, title: String, on: Boolean, hint: String, enabled: Boolean = true, onChange: (Boolean) -> Unit) {
    Column(
        Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp).clip(squircle(24.dp)).background(colors.bar)
            .clickable(enabled = enabled) { onChange(!on) }.alpha(if (enabled) 1f else 0.5f).padding(16.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            TileIcon(icon, tint)
            Spacer(Modifier.width(14.dp))
            Text(title, Modifier.weight(1f), fontSize = 16.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground)
            Switch(
                on, onChange, enabled = enabled,
                colors = SwitchDefaults.colors(
                    checkedTrackColor = colors.accent, checkedThumbColor = Color.White, checkedBorderColor = Color.Transparent,
                    uncheckedTrackColor = colors.muted.copy(alpha = 0.35f), uncheckedThumbColor = Color.White, uncheckedBorderColor = Color.Transparent,
                ),
            )
        }
        Text(hint, Modifier.padding(top = 10.dp), fontSize = 13.sp, lineHeight = 19.sp, color = colors.muted)
    }
}

/** One way to confirm pairing, as a tile: the picked one in the accent wash with its mark. */
@Composable
private fun PairChoice(icon: ImageVector, title: String, hint: String, on: Boolean, modifier: Modifier, onClick: () -> Unit) {
    Column(modifier.clip(squircle(20.dp)).background(if (on) colors.chipOn else colors.panel).clickable(onClick = onClick).padding(14.dp)) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Icon(icon, null, Modifier.size(22.dp), tint = if (on) colors.chipOnInk else colors.muted)
            Spacer(Modifier.weight(1f))
            PickMark(on, Modifier.size(20.dp))
        }
        Spacer(Modifier.height(12.dp))
        Text(title, fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = if (on) colors.chipOnInk else colors.foreground)
        Spacer(Modifier.height(2.dp))
        Text(hint, fontSize = 12.5.sp, lineHeight = 17.sp, color = colors.muted)
    }
}

@Composable
private fun PreviewBubble(text: String, time: String, mine: Boolean, read: Boolean) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = if (mine) Arrangement.End else Arrangement.Start) {
        Row(
            Modifier.widthIn(max = 260.dp).clip(Squircle(20.dp, 20.dp, if (mine) 4.dp else 20.dp, if (mine) 20.dp else 4.dp))
                .background(if (mine) colors.bubbleOut else colors.bubbleIn).padding(start = 12.dp, end = 10.dp, top = 7.dp, bottom = 6.dp),
            verticalAlignment = Alignment.Bottom,
        ) {
            Text(text, style = chatText, color = if (mine) colors.bubbleOutInk else colors.foreground, modifier = Modifier.weight(1f, fill = false))
            Spacer(Modifier.width(8.dp))
            Text(time, fontSize = 11.sp, color = if (mine) colors.bubbleOutInk else colors.muted.copy(alpha = 0.7f))
            if (mine) {
                Spacer(Modifier.width(3.dp))
                Icon(
                    if (read) Ico.Ticks else Ico.Tick, null, Modifier.size(15.dp),
                    tint = if (read) colors.tickOnBubble else colors.bubbleOutInk,
                )
            }
        }
    }
}

/** A wallpaper's pattern in the doodle colour, for the previews here. */
@Composable
private fun WallpaperPattern(id: String, modifier: Modifier) {
    val ink = colors.doodle.copy(alpha = 0.8f)
    Canvas(modifier) { pattern(id, ink) }
}

private fun DrawScope.pattern(id: String, ink: Color) {
    val u = density
    when (id) {
        "dots" -> {
            val step = 22 * u
            var y = step / 2
            while (y < size.height) { var x = step / 2; while (x < size.width) { drawCircle(ink, 1.5f * u, Offset(x, y)); x += step }; y += step }
        }
        "grid" -> {
            val step = 32 * u
            var x = 0f; while (x < size.width) { drawLine(ink, Offset(x, 0f), Offset(x, size.height), u); x += step }
            var y = 0f; while (y < size.height) { drawLine(ink, Offset(0f, y), Offset(size.width, y), u); y += step }
        }
        "lines" -> {
            val step = 14 * u
            var x = -size.height
            while (x < size.width) { drawLine(ink, Offset(x, size.height), Offset(x + size.height, 0f), u); x += step }
        }
        "waves" -> {
            val w = 40 * u; val h = 14 * u
            var y = h / 2
            while (y < size.height + h) {
                val path = Path().apply {
                    moveTo(-w, y)
                    var x = -w
                    while (x < size.width + w) { relativeQuadraticTo(w / 4, -h / 3, w / 2, 0f); relativeQuadraticTo(w / 4, h / 3, w / 2, 0f); x += w }
                }
                drawPath(path, ink, style = Stroke(u))
                y += h
            }
        }
        "doodles" -> {
            // Small scattered shapes: circles, plus signs and squiggles on a loose grid.
            val step = 36 * u
            var row = 0
            var y = step / 2
            while (y < size.height + step) {
                var x = if (row % 2 == 0) step / 2 else step
                var i = row
                while (x < size.width + step) {
                    when (i % 3) {
                        0 -> drawCircle(ink, 4 * u, Offset(x, y), style = Stroke(1.4f * u))
                        1 -> { drawLine(ink, Offset(x - 4 * u, y), Offset(x + 4 * u, y), 1.4f * u); drawLine(ink, Offset(x, y - 4 * u), Offset(x, y + 4 * u), 1.4f * u) }
                        else -> drawPath(Path().apply { moveTo(x - 6 * u, y); relativeQuadraticTo(3 * u, -5 * u, 6 * u, 0f); relativeQuadraticTo(3 * u, 5 * u, 6 * u, 0f) }, ink, style = Stroke(1.4f * u))
                    }
                    x += step; i++
                }
                y += step; row++
            }
        }
    }
}
