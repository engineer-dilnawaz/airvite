package io.github.engineerdilnawaz.landrop.ui

import io.github.engineerdilnawaz.landrop.core.SEND_WAY_SETTING
import io.github.engineerdilnawaz.landrop.core.SEND_WAY_SWITCH_SETTING
import io.github.engineerdilnawaz.landrop.core.PREVIEW_SIZE_SETTING
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Spacer
import androidx.compose.ui.draw.scale
import androidx.compose.ui.res.painterResource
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
import io.github.engineerdilnawaz.landrop.core.Message
import io.github.engineerdilnawaz.landrop.core.Node
import kotlinx.coroutines.launch
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.spring
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import kotlinx.coroutines.delay

// Appearance (theme, colour, text size, wallpaper) and Chats (typing, files, pairing): two settings pages.

/**
 * The Appearance page's live chat preview, kept above the choices so it stays in sight: real chat bubbles on the chosen
 * wallpaper, in the chosen theme, colour and size. They play in on arrival, and again whenever the theme, colour or
 * size changes: the other person types, their message lands, then yours pop in one by one.
 */
@Composable
fun AppearancePreview() {
    val look = LocalLook.current
    val at = remember {
        java.util.Calendar.getInstance().apply { set(java.util.Calendar.HOUR_OF_DAY, 9); set(java.util.Calendar.MINUTE, 41); set(java.util.Calendar.SECOND, 0) }.timeInMillis
    }
    val theirs = remember { Message("preview-1", "preview", "them", "Sam", at, "Did the photos come through? 📸", null, true) }
    val first = remember { Message("preview-2", "preview", "self", "You", at + 60_000, "All of them, thanks!", null, true) }
    val second = remember { Message("preview-3", "preview", "self", "You", at + 61_000, "See you at 5", null, true) }
    var step by remember { mutableIntStateOf(0) }
    LaunchedEffect(look.accent, look.textSize, look.theme) {
        step = 0
        delay(200); step = 1
        delay(1000); step = 2
        delay(450); step = 3
        delay(350); step = 4
    }
    Box(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp).clip(squircle(28.dp)).background(colors.wall)) {
        WallpaperPattern(look.wallpaper, Modifier.matchParentSize())
        // Every bubble keeps its place while hidden, so the card never jumps as they arrive.
        Column(Modifier.fillMaxWidth().padding(vertical = 10.dp)) {
            Box {
                Appear(step >= 2, TransformOrigin(0f, 1f)) { PreviewBubble(theirs, true, true, at) }
                if (step == 1) TypingBubble(null, start = 12.dp)
            }
            Appear(step >= 3, TransformOrigin(1f, 1f)) { PreviewBubble(first, true, false, first.createdAt) }
            Appear(step >= 4, TransformOrigin(1f, 1f)) { PreviewBubble(second, false, true, first.createdAt) }
        }
        // Only to look at: touches stop here.
        Box(Modifier.matchParentSize().clickable(interactionSource = null, indication = null) {})
    }
}

/** Pops its content in, from `origin`, once `shown`; until then it holds its place unseen. */
@Composable
private fun Appear(shown: Boolean, origin: TransformOrigin, content: @Composable () -> Unit) {
    val v by animateFloatAsState(if (shown) 1f else 0f, if (shown) spring(0.55f, 380f) else snap(), label = "appear")
    Box(Modifier.graphicsLayer { alpha = v.coerceIn(0f, 1f); scaleX = 0.6f + 0.4f * v; scaleY = 0.6f + 0.4f * v; transformOrigin = origin }) { content() }
}

/** A message in the preview, drawn by the chat's own bubble so it sits exactly as it does in a chat. */
@Composable
private fun PreviewBubble(m: Message, first: Boolean, last: Boolean, theyRead: Long) = ChatBubble(
    m = m, theyRead = theyRead, first = first, last = last, pinned = false, picked = false, picking = false,
    highlighted = false, query = "", animate = false, onReply = {}, onPick = {}, onQuote = {}, copyable = false,
)

/** Everything about how LANDrop looks on this phone, under the preview: the theme, the accent colour, the text size and the chat wallpaper. */
@Composable
fun AppearancePage(node: Node) {
    val look = LocalLook.current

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

    Card {
        ChoiceRow(
            Ico.Edit, Color(0xFF7C3AED), "Text size", "For messages in every chat.",
            listOf(Choice("small", "Small", "Fits more on screen"), Choice("medium", "Medium", "The usual size"), Choice("large", "Large", "Easier to read")), look.textSize,
        ) { id -> node.save { store.setSetting("text_size", id) } }
    }

    // The home-screen icon, as it looks there: tap one to switch.
    val context = androidx.compose.ui.platform.LocalContext.current
    var icon by remember { mutableStateOf(io.github.engineerdilnawaz.landrop.AppIcon.current(context)) }
    CardSection("App icon", "On your home screen, and the app's colour: buttons, your bubbles and highlights.") {
        Row(horizontalArrangement = Arrangement.spacedBy(16.dp)) {
            for ((id, label, shades) in listOf(
                Triple(io.github.engineerdilnawaz.landrop.AppIcon.GREEN, "Green", listOf(Color(0xFF5EEAB0), Color(0xFF10B981), Color(0xFF047857))),
                Triple(io.github.engineerdilnawaz.landrop.AppIcon.PURPLE, "Purple", listOf(Color(0xFF8B9CFF), Color(0xFF7C3AED), Color(0xFF5B21B6))),
            )) {
                val on = id == icon
                Column(
                    Modifier.clip(squircle(18.dp)).clickable {
                        icon = id
                        io.github.engineerdilnawaz.landrop.AppIcon.set(context, id)
                        // The app and the bubble take the new colour too.
                        node.save { store.setSetting("accent", id); if (store.switch(io.github.engineerdilnawaz.landrop.Floating.SETTING, false)) io.github.engineerdilnawaz.landrop.Floating.refresh(context) }
                    }.padding(6.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    AppIconTile(id, 64.dp) {
                        if (on) Box(
                            Modifier.align(Alignment.BottomEnd).padding(4.dp).size(20.dp).clip(CircleShape).background(Color.White),
                            contentAlignment = Alignment.Center,
                        ) { Icon(Ico.Tick, "Picked", Modifier.size(12.dp), tint = shades[2]) }
                    }
                    Spacer(Modifier.height(6.dp))
                    Text(label, fontSize = 13.sp, fontWeight = if (on) FontWeight.SemiBold else FontWeight.Normal, color = if (on) colors.foreground else colors.muted)
                }
            }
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
        "Only changes how AirVite looks on this phone.",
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
    val live = switchSetting(node, "live_typing", true)

    SwitchCard(
        Ico.Chats, colors.accentFill, "Live typing", live,
        if (live) "See messages as they're typed." else "Others only see that you're typing.",
    ) { on -> node.save { setSwitch("live_typing", on) } }

    // Voice calls, a test for now: both phones need it on. Whatever breaks in a call ends only that call, and goes to
    // the developer; the rest of the app carries on.
    val calls = switchSetting(node, io.github.engineerdilnawaz.landrop.core.CALLS_TEST_SETTING, false)
    val callContext = androidx.compose.ui.platform.LocalContext.current
    val toaster = LocalToaster.current
    SwitchCard(
        Ico.Call, Color(0xFF059669), "Voice calls (test)", calls,
        if (calls) "Call paired phones on this Wi-Fi from a chat's header. Both phones need this on. Still being tested: if a call fails, only the call stops, and what went wrong is sent to us."
        else "Try calling paired phones on this Wi-Fi. Still being tested.",
    ) { on ->
        node.save { setSwitch(io.github.engineerdilnawaz.landrop.core.CALLS_TEST_SETTING, on) }
        // A call coming in with the phone locked opens over the lock screen only if Android allows it (Android 14 on asks).
        if (on && android.os.Build.VERSION.SDK_INT >= 34 && !callContext.getSystemService(android.app.NotificationManager::class.java).canUseFullScreenIntent()) runCatching {
            toaster.show("Allow full screen calls, so a call can show over the lock screen")
            callContext.startActivity(android.content.Intent(android.provider.Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, android.net.Uri.parse("package:${callContext.packageName}")))
        }
    }

    // Floating LANDrop: Android's bubble, which opens the app small over any other.
    val context = androidx.compose.ui.platform.LocalContext.current
    val floating = switchSetting(node, io.github.engineerdilnawaz.landrop.Floating.SETTING, false)
    // Whether Android lets it bubble, looked at again on coming back from its settings.
    var bubbles by remember { mutableStateOf(io.github.engineerdilnawaz.landrop.Floating.allowed(context)) }
    // Whether Android actually put it up as a bubble, looked at a moment after asking.
    var showing by remember { mutableStateOf(io.github.engineerdilnawaz.landrop.Floating.showing(context)) }
    var asked by remember { mutableStateOf(0) }
    val float = { io.github.engineerdilnawaz.landrop.Floating.show(context); asked++ }
    LaunchedEffect(asked) {
        if (asked == 0) return@LaunchedEffect
        kotlinx.coroutines.delay(800)
        showing = io.github.engineerdilnawaz.landrop.Floating.showing(context)
    }
    androidx.lifecycle.compose.LifecycleResumeEffect(Unit) {
        bubbles = io.github.engineerdilnawaz.landrop.Floating.allowed(context)
        if (bubbles && floating) float()
        onPauseOrDispose {}
    }
    // Turning it on asks for what it needs: notifications (a bubble is one) and photos, so a screenshot just taken is
    // offered in a chat. Without photos it still floats; without notifications Android won't show it.
    val ask = androidx.activity.compose.rememberLauncherForActivityResult(androidx.activity.result.contract.ActivityResultContracts.RequestMultiplePermissions()) {
        if (bubbles) float() else io.github.engineerdilnawaz.landrop.Floating.settings(context)
    }
    SwitchCard(
        Ico.Share, Color(0xFF0891B2), "Floating bubble", floating,
        when {
            floating && !bubbles -> "Bubbles are off for AirVite in Android's settings. Turn them on there and it appears."
            floating && !showing -> "Android didn't show the bubble. On Samsung: Settings → Notifications → Advanced settings → " +
                "Floating notifications → Bubbles. Then tap Show bubble."
            floating -> "AirVite floats at the edge of the screen. Tap it to send from any app; drag it to ✕ to put it away, " +
                "and Show bubble brings it back."
            else -> "Send from any app without leaving it, through an AirVite bubble at the edge of the screen."
        },
        actions = if (!floating) null else {
            {
                if (bubbles) CardAction("Show bubble") { float() }
                if (!bubbles || !showing) CardAction("Open settings") {
                    if (!bubbles) io.github.engineerdilnawaz.landrop.Floating.settings(context)
                    else runCatching { context.startActivity(android.content.Intent(android.provider.Settings.ACTION_SETTINGS).addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK)) }
                }
            }
        },
    ) { on ->
        node.save { setSwitch(io.github.engineerdilnawaz.landrop.Floating.SETTING, on) }
        if (on) {
            val wanted = listOfNotNull(android.Manifest.permission.POST_NOTIFICATIONS.takeIf { android.os.Build.VERSION.SDK_INT >= 33 }, Screenshots.permission)
                .filter { context.checkSelfPermission(it) != android.content.pm.PackageManager.PERMISSION_GRANTED }
            if (wanted.isNotEmpty()) ask.launch(wanted.toTypedArray())
            else if (bubbles) float() else io.github.engineerdilnawaz.landrop.Floating.settings(context)
        } else io.github.engineerdilnawaz.landrop.Floating.hide(context)
    }

    GroupLabel("Files")
    Card {
        // Copy or stream, to phones that play streams: what the picked tray's switch starts on, or every file without it.
        val sendWay = query(node, "copy") { if (node.store.setting(SEND_WAY_SETTING) == "stream") "stream" else "copy" }
        ChoiceRow(
            Ico.Stream, Color(0xFF2563EB), "Send files as", "To phones that play streams.",
            listOf(Choice("copy", "Copy", "Theirs to keep"), Choice("stream", "Stream", "Plays from this phone")), sendWay,
        ) { way -> node.save { store.setSetting(SEND_WAY_SETTING, way) } }
        InfoDivider()
        val showWay = switchSetting(node, SEND_WAY_SWITCH_SETTING, true)
        SwitchRow(
            "Show the Copy/Stream switch",
            if (showWay) "Above the message box, to change it for what you're sending." else "Every file goes as Send files as.",
            showWay,
        ) { on -> node.save { setSwitch(SEND_WAY_SWITCH_SETTING, on) } }
        InfoDivider()
        // Previews of photos and videos not here yet: as wide as the screen, or smaller to save space.
        val previewSize = query(node, "sharp") { node.store.setting(PREVIEW_SIZE_SETTING) ?: "sharp" }
        ChoiceRow(
            Ico.Gallery, Color(0xFF7C3AED), "Streamed previews", "Of photos not here yet.",
            listOf(Choice("small", "Small", "Least space"), Choice("medium", "Medium", "Clear in a chat"), Choice("sharp", "Sharp", "Fills the screen")), previewSize,
        ) { size ->
            node.save {
                if (size == "sharp") store.clearSetting(PREVIEW_SIZE_SETTING) else store.setSetting(PREVIEW_SIZE_SETTING, size)
                previews.clear()
            }
        }
        InfoDivider()
        // Auto-clean for chats: files older than this go from this phone; the messages stay and say so.
        val files = query(node, "0") { node.store.setting("files_clean") ?: "0" }
        ChoiceRow(
            Ico.Trash, Color(0xFFEA580C), "Remove old files", "The messages stay.",
            listOf(Choice("0", "Never"), Choice("30", "30 days"), Choice("90", "90 days"), Choice("180", "180 days")), files,
        ) { days ->
            node.save {
                store.setSetting("files_clean", days)
                cleanFiles()
            }
        }
    }

    GroupLabel("Wi-Fi Lounge")
    // Off until turned on: anyone on the Wi-Fi can read and write in it. Either way is asked first, and takes effect at
    // once (Node.setLoungeOn): on follows every AirVite here; off stops, and this phone's copy goes.
    val loungeOn = switchSetting(node, io.github.engineerdilnawaz.landrop.core.LOUNGE_SETTING, false)
    var loungeAsk by remember { mutableStateOf<Boolean?>(null) }
    val switchLounge = { on: Boolean ->
        node.scope.launch {
            runCatching { node.setLoungeOn(on) }
                .onFailure { if (it is kotlinx.coroutines.CancellationException) throw it; android.util.Log.w("Settings", "Wi-Fi Lounge switch", it) }
        }
        Unit
    }
    Card {
        SwitchRow("Wi-Fi Lounge", "A public chat anyone on this Wi-Fi can read and write in", loungeOn) { want -> loungeAsk = want }
        if (loungeOn) {
            InfoDivider()
            // Auto-clean: how long this phone keeps the Wi-Fi Lounge's messages and files.
            val clean = query(node, "0") { node.store.setting("lounge_clean") ?: "0" }
            ChoiceRow(
                Ico.Wifi, Color(0xFF0891B2), "Clean up", "Only on this phone.",
                listOf(Choice("0", "Never"), Choice("1", "1 day"), Choice("7", "7 days"), Choice("30", "30 days")), clean,
            ) { days ->
                node.save {
                    store.setSetting("lounge_clean", days)
                    days.toInt().takeIf { it > 0 }?.let { lounge.clean(System.currentTimeMillis() - it * 86_400_000L) }
                }
            }
        }
    }
    when (loungeAsk) {
        true -> Sheet({ loungeAsk = null }, "Turn on the Wi-Fi Lounge?", "Anyone on this Wi-Fi will be able to read and write in it, and see your name with what you say.") {
            SheetButtons("Continue", onCancel = { loungeAsk = null }, onConfirm = { loungeAsk = null; switchLounge(true) })
        }
        false -> ChatConfirmSheet(
            "Turn off the Wi-Fi Lounge?", "The Lounge and its messages and files on this phone will be removed. Others on the Wi-Fi keep their copies.",
            "Turn off", onDismiss = { loungeAsk = null },
        ) { switchLounge(false) }
        null -> {}
    }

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
internal fun SwitchCard(
    icon: ImageVector, tint: Color, title: String, on: Boolean, hint: String, enabled: Boolean = true,
    actions: (@Composable RowScope.() -> Unit)? = null, onChange: (Boolean) -> Unit,
) {
    val flip = toggleHaptics(onChange)
    Column(
        Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp).clip(squircle(24.dp)).background(colors.bar)
            .clickable(enabled = enabled) { flip(!on) }.alpha(if (enabled) 1f else 0.5f).padding(16.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            TileIcon(icon, tint)
            Spacer(Modifier.width(14.dp))
            Text(title, Modifier.weight(1f), fontSize = 16.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground)
            Switch(
                on, flip, enabled = enabled,
                colors = SwitchDefaults.colors(
                    checkedTrackColor = colors.accent, checkedThumbColor = Color.White, checkedBorderColor = Color.Transparent,
                    uncheckedTrackColor = colors.muted.copy(alpha = 0.35f), uncheckedThumbColor = Color.White, uncheckedBorderColor = Color.Transparent,
                ),
            )
        }
        Text(hint, Modifier.padding(top = 10.dp), fontSize = 13.sp, lineHeight = 19.sp, color = colors.muted)
        if (actions != null) Row(Modifier.padding(top = 12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), content = actions)
    }
}

/** A small action under a setting's words, as a pill in the accent's soft tint. */
@Composable
private fun CardAction(label: String, onClick: () -> Unit) {
    Text(
        label, Modifier.clip(CircleShape).background(colors.chipOn).clickable(onClick = onClick).padding(horizontal = 14.dp, vertical = 8.dp),
        fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = colors.chipOnInk,
    )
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

/** The app's icon in one of its colours (AppIcon.GREEN or PURPLE), as the home screen shows it, at `size`. */
@Composable
internal fun AppIconTile(id: String, size: androidx.compose.ui.unit.Dp, content: @Composable androidx.compose.foundation.layout.BoxScope.() -> Unit = {}) {
    val shades = if (id == io.github.engineerdilnawaz.landrop.AppIcon.PURPLE) listOf(Color(0xFF8B9CFF), Color(0xFF7C3AED), Color(0xFF5B21B6))
        else listOf(Color(0xFF5EEAB0), Color(0xFF10B981), Color(0xFF047857))
    Box(
        Modifier.size(size).clip(squircle(size * 0.28f))
            .background(androidx.compose.ui.graphics.Brush.linearGradient(shades, start = androidx.compose.ui.geometry.Offset.Zero, end = androidx.compose.ui.geometry.Offset.Infinite))
            .background(androidx.compose.ui.graphics.Brush.radialGradient(listOf(Color.White.copy(alpha = 0.35f), Color.Transparent), center = androidx.compose.ui.geometry.Offset(size.value * 0.6f, size.value * 0.25f), radius = size.value * 2f)),
    ) {
        Image(painterResource(io.github.engineerdilnawaz.landrop.R.drawable.ic_launcher_foreground), null, Modifier.matchParentSize().scale(1.15f))
        content()
    }
}
