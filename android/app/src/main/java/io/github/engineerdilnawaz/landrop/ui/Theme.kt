package io.github.engineerdilnawaz.landrop.ui

import androidx.compose.material3.LocalRippleConfiguration
import androidx.core.view.WindowCompat
import androidx.compose.ui.platform.LocalView
import androidx.compose.runtime.SideEffect
import android.app.Activity
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.unit.sp

/** LANDrop's own colours (apps/web/app/globals.css), so the phone looks like the same app as the laptop. */
@Immutable
data class LanDropColors(
    val dark: Boolean,
    val app: Color,
    val panel: Color,
    val bar: Color,
    val field: Color,
    val foreground: Color,
    val muted: Color,
    val divider: Color,
    val wall: Color,
    val doodle: Color,
    val bubbleIn: Color,
    val bubbleOut: Color,
    val bubbleOutInk: Color,
    val chipOn: Color,
    val chipOnInk: Color,
    val danger: Color,
    val banner: Color,
    val bannerInk: Color,
    val accent: Color,
    /** White on it is 4.5:1 or more: buttons and badges. */
    val accentFill: Color,
    val link: Color,
    val readMore: Color,
    /** Read ticks: the laptop's #53bdeb, in both themes. */
    val tick: Color,
    /**
     * Read ticks and Read more inside your own solid bubble, where #53bdeb would vanish: a pale sky, 3.5:1 or more on
     * every accent (nothing set apart from white reaches 4.5:1 on them; white itself only just does).
     */
    val tickOnBubble: Color = Color(0xFFB5EAFF),
    /**
     * An @mentioned name in message text: violet, the laptop's --mention, whatever the accent. 4.5:1 or more on both
     * bubbles with every accent; in your own solid bubble in light it's a pale violet, as nothing darker reaches that.
     */
    val mention: Color = if (dark) Color(0xFFD8CCFF) else Color(0xFF5B3CC4),
    val mentionOnBubble: Color = if (dark) Color(0xFFD8CCFF) else Color(0xFFEDE7FF),
    /**
     * A stream's icon in your own solid bubble, where online and danger drop under 2:1: pale green and pale red, 3:1
     * or more on every accent, light and dark.
     */
    val onlineOnBubble: Color = Color(0xFF86EFAC),
    val dangerOnBubble: Color = Color(0xFFFCA5A5),
    /** The online dot: green whatever the accent, since green is what "online" looks like everywhere. 3:1 on the panel. */
    val online: Color = if (dark) Color(0xFF22C55E) else Color(0xFF16A34A),
    /** The dot while connecting: orange, 3:1 on the panel. */
    val connecting: Color = if (dark) Color(0xFFFB923C) else Color(0xFFEA580C),
)

/** An accent from Settings → Chats → Appearance: accent, accent fill, bubble out, chip on, chip-on ink; light then dark. */
class Accent(val id: String, val label: String, val swatch: Color, val light: List<Long>, val dark: List<Long>)

val accents = listOf(
    // The app icon's two colours (AppIcon.kt): its green and its purple.
    Accent("green", "Green", Color(0xFF10B981), listOf(0xFF059669, 0xFF04855D, 0xFFD9F7D2, 0xFFD9F7D2, 0xFF047857), listOf(0xFF059669, 0xFF04855D, 0xFF0A5C48, 0xFF0D4A39, 0xFF6EE7B7)),
    Accent("purple", "Purple", Color(0xFF7C3AED), listOf(0xFF7C3AED, 0xFF7C3AED, 0xFFEDE9FE, 0xFFEDE9FE, 0xFF5B21B6), listOf(0xFFA78BFA, 0xFF7C3AED, 0xFF4C2A93, 0xFF2E1F5C, 0xFFC4B5FD)),
)

private fun colorsFor(dark: Boolean, accent: Accent): LanDropColors {
    val a = (if (dark) accent.dark else accent.light).map(::Color)
    return if (dark) LanDropColors(
        dark = true, app = Color(0xFF0D1215), panel = Color(0xFF141B20), bar = Color(0xFF1D262C), field = Color(0xFF27323A),
        foreground = Color(0xFFE7ECEF), muted = Color(0xFF93A1AA), divider = Color(0xFF26313A), wall = Color(0xFF0E1418),
        doodle = Color(0xFF172026), bubbleIn = Color(0xFF202B31), bubbleOut = a[2], bubbleOutInk = Color(0xFFE9EEF0),
        chipOn = a[3], chipOnInk = a[4], danger = Color(0xFFF87171), banner = Color(0xFF422006), bannerInk = Color(0xFFFDE68A),
        accent = a[0], accentFill = a[1], link = Color(0xFF53BDEB), readMore = Color(0xFF9DDCF8), tick = Color(0xFF53BDEB),
    ) else LanDropColors(
        dark = false, app = Color(0xFFE4E8EC), panel = Color(0xFFFBFCFC), bar = Color(0xFFF0F2F5), field = Color(0xFFECEFF2),
        foreground = Color(0xFF18222A), muted = Color(0xFF566570), divider = Color(0xFFE1E6EA), wall = Color(0xFFEFEAE2),
        doodle = Color(0xFFE3DCCF), bubbleIn = Color(0xFFFFFFFF), bubbleOut = androidx.compose.ui.graphics.lerp(a[1], Color(0xFF1F2A30), 0.22f), bubbleOutInk = Color.White,
        chipOn = a[3], chipOnInk = a[4], danger = Color(0xFFC81E1E), banner = Color(0xFFFBF3C6), bannerInk = Color(0xFF713F12),
        accent = a[0], accentFill = a[1], link = Color(0xFF027EB5), readMore = Color(0xFF02679F), tick = Color(0xFF53BDEB),
    )
}

/** How this phone looks, from Settings: none of it is sent anywhere. */
@Immutable
data class Look(
    /** "system", "light" or "dark". */
    val theme: String = "system",
    val accent: String = "green",
    /** "small", "medium" or "large". */
    val textSize: String = "medium",
    /** "plain", "doodles", "dots", "grid", "lines" or "waves". */
    val wallpaper: String = "doodles",
)

val LocalColors = staticCompositionLocalOf { colorsFor(false, accents[0]) }
val LocalLook = staticCompositionLocalOf { Look() }
val colors: LanDropColors @Composable get() = LocalColors.current

/** The size of chat text, from Settings → Chats → Text size (14.5 / 13 / 17 on the laptop). */
val chatText: TextStyle
    @Composable get() = when (LocalLook.current.textSize) {
        // The laptop's sizes (globals.css --chat-text and --chat-leading).
        "small" -> TextStyle(fontSize = 13.sp, lineHeight = 18.sp)
        "large" -> TextStyle(fontSize = 17.sp, lineHeight = 23.sp)
        else -> TextStyle(fontSize = 14.5.sp, lineHeight = 20.sp)
    }

@OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class)
@Composable
fun LanDropTheme(look: Look = Look(), content: @Composable () -> Unit) {
    val dark = when (look.theme) { "light" -> false; "dark" -> true; else -> isSystemInDarkTheme() }
    val c = colorsFor(dark, accents.firstOrNull { it.id == look.accent } ?: accents[0])
    val base = if (dark) darkColorScheme() else lightColorScheme()
    // Flat: surfaces are the panel and field colours, with no tinted elevation.
    val scheme = base.copy(
        primary = c.accentFill, onPrimary = Color.White, primaryContainer = c.chipOn, onPrimaryContainer = c.chipOnInk,
        secondary = c.accent, secondaryContainer = c.chipOn, onSecondaryContainer = c.chipOnInk,
        background = c.panel, onBackground = c.foreground, surface = c.panel, onSurface = c.foreground,
        surfaceVariant = c.field, onSurfaceVariant = c.muted, surfaceTint = Color.Transparent,
        surfaceContainerLowest = c.panel, surfaceContainerLow = c.panel, surfaceContainer = c.bar,
        surfaceContainerHigh = c.bar, surfaceContainerHighest = c.field, outline = c.divider, outlineVariant = c.divider,
        error = c.danger, inverseSurface = c.foreground, inverseOnSurface = c.panel,
    )
    // The status and navigation bar icons follow the app's theme, not the phone's: dark on light, light on dark.
    val view = LocalView.current
    if (!view.isInEditMode) SideEffect {
        val window = (view.context as? Activity)?.window ?: return@SideEffect
        WindowCompat.getInsetsController(window, view).run {
            isAppearanceLightStatusBars = !dark
            isAppearanceLightNavigationBars = !dark
        }
    }
    // One haptics for the whole app, played on the vibrator so every phone feels them (AppHaptics).
    val appContext = androidx.compose.ui.platform.LocalContext.current.applicationContext
    val haptics = remember(appContext) { AppHaptics(appContext) }
    CompositionLocalProvider(LocalColors provides c, LocalLook provides look, androidx.compose.ui.platform.LocalHapticFeedback provides haptics) {
        MaterialTheme(colorScheme = scheme, typography = Typography()) {
            // No press effect anywhere: taps act without a ripple or highlight.
            CompositionLocalProvider(LocalRippleConfiguration provides null, content = content)
        }
    }
}


/** This phone's look, as saved by Settings. */
fun io.github.engineerdilnawaz.landrop.core.Store.look() = Look(
    theme = setting("theme") ?: "system",
    accent = setting("accent") ?: "green",
    textSize = setting("text_size") ?: "medium",
    wallpaper = setting("wallpaper") ?: "doodles",
)
