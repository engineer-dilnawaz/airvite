package io.github.engineerdilnawaz.landrop.ui

import androidx.compose.foundation.Image
import androidx.compose.ui.res.painterResource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.runtime.rememberUpdatedState
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.compose.runtime.remember
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import io.github.engineerdilnawaz.landrop.LanDropApp
import io.github.engineerdilnawaz.landrop.R
import io.github.engineerdilnawaz.landrop.core.Node
import java.text.DateFormat
import java.util.Calendar
import java.util.Date
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/**
 * Reads from the store off the main thread, again whenever it changes: screens never wait on the database. Each read
 * finishes before the next starts, changes meanwhile folding into one more: restarting on every change left a screen
 * blank while files kept arriving faster than one read took.
 */
@Composable
fun <T> query(node: Node, initial: T, vararg keys: Any?, read: () -> T): T {
    val latest by rememberUpdatedState(read)
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    return produceState(initial, lifecycle, *keys) {
        lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) {
            node.store.changes.collect { value = withContext(Dispatchers.IO) { latest() } }
        }
    }.value
}

/**
 * As [query], starting from what it last read for this screen: [kept] lives as long as the screen is in the back stack,
 * so coming back from one opened over it (a chat's info, say) shows it as it was at once, not blank and then filled in.
 */
@Composable
fun <T> keptQuery(node: Node, kept: MutableMap<String, Any?>, name: String, initial: T, vararg keys: Any?, read: () -> T): T {
    @Suppress("UNCHECKED_CAST")
    val value = query(node, if (kept.containsKey(name)) kept[name] as T else initial, *keys, read = read)
    androidx.compose.runtime.SideEffect { kept[name] = value }
    return value
}

/** The avatars, in apps/web/app/avatars.tsx's order: a seed picks the same one there and here. */
private val faces = listOf(
    R.drawable.avatar_panda, R.drawable.avatar_fox, R.drawable.avatar_cat, R.drawable.avatar_deer, R.drawable.avatar_dog,
    R.drawable.avatar_bear, R.drawable.avatar_rabbit, R.drawable.avatar_koala, R.drawable.avatar_tiger, R.drawable.avatar_lion,
    R.drawable.avatar_pig, R.drawable.avatar_frog, R.drawable.avatar_monkey, R.drawable.avatar_owl, R.drawable.avatar_penguin,
    R.drawable.avatar_chick, R.drawable.avatar_hamster, R.drawable.avatar_elephant, R.drawable.avatar_wolf, R.drawable.avatar_raccoon,
)

/** defaultAvatar() from avatars.tsx: a 31-based hash of the seed's UTF-16 units, kept to 32 bits. */
internal fun faceIndex(seed: String): Int {
    var hash = 0L
    for (c in seed) hash = (hash * 31 + c.code) and 0xFFFFFFFFL
    return (hash % faces.size).toInt()
}

/**
 * A device's face: its photo when it has one (kept from when it was last heard, given its `deviceId`), otherwise
 * the animal its seed picks, the same one laptops draw for it.
 */
@Composable
fun Avatar(name: String, seed: String, size: Dp = 48.dp, modifier: Modifier = Modifier, deviceId: String? = null) {
    val photo = deviceId?.let { photoOf(it) }
    if (photo != null) Image(photo, name, modifier.size(size).clip(CircleShape), contentScale = ContentScale.Crop)
    else Image(painterResource(faces[faceIndex(seed)]), name, modifier.size(size).clip(CircleShape))
}

/** A device's photo, as Node keeps them; null while it has none. */
@Composable
private fun photoOf(deviceId: String): ImageBitmap? {
    val photos by (LocalContext.current.applicationContext as LanDropApp).node.avatars.photos.collectAsStateWithLifecycle()
    val photo = photos[deviceId]
    return remember(photo) { photo?.asImageBitmap() }
}

/** Today: the time. This week: the day. Older: the date. */
fun shortTime(at: Long): String {
    val then = Calendar.getInstance().apply { timeInMillis = at }
    val now = Calendar.getInstance()
    return when {
        then.get(Calendar.YEAR) == now.get(Calendar.YEAR) && then.get(Calendar.DAY_OF_YEAR) == now.get(Calendar.DAY_OF_YEAR) ->
            DateFormat.getTimeInstance(DateFormat.SHORT).format(Date(at))
        now.timeInMillis - at < 6 * 24 * 3600 * 1000L -> java.text.SimpleDateFormat("EEE", java.util.Locale.getDefault()).format(Date(at))
        else -> DateFormat.getDateInstance(DateFormat.SHORT).format(Date(at))
    }
}

fun clockTime(at: Long): String = DateFormat.getTimeInstance(DateFormat.SHORT).format(Date(at))

/** The words for why a pairing stopped. */
fun failedReason(reason: String, name: String): String = when (reason) {
    "declined" -> "$name declined."
    "mismatch" -> "The codes didn't match, so nothing was paired."
    "tries" -> "Too many wrong codes. Start again to get a new one."
    "expired" -> "Nobody answered in time."
    "cancelled" -> "Pairing was cancelled."
    "outdated" -> "That device needs the latest AirVite. Update it there, then try again."
    "unreachable" -> "$name stopped answering. Check AirVite is open there and you're on the same Wi-Fi."
    else -> "Pairing stopped."
}

@Composable
fun SectionLabel(text: String, modifier: Modifier = Modifier) =
    Text(text.uppercase(), modifier = modifier, style = MaterialTheme.typography.labelMedium, color = colors.muted, letterSpacing = 0.8.sp)

/**
 * A profile picture over everything, as big as the screen allows; a tap or Back closes it. With [onChange] (your own
 * photo) a header on top closes it and changes the photo from its corner, as WhatsApp's does.
 */
@Composable
fun FullAvatar(onDismiss: () -> Unit, title: String = "", onChange: (() -> Unit)? = null, picture: @Composable (Dp) -> Unit) {
    androidx.compose.ui.window.Dialog(onDismiss, androidx.compose.ui.window.DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        // Black under the status and navigation bars too, with light icons on it whatever the theme.
        val view = androidx.compose.ui.platform.LocalView.current
        androidx.compose.runtime.SideEffect {
            (view.parent as? androidx.compose.ui.window.DialogWindowProvider)?.window?.let {
                androidx.core.view.WindowCompat.getInsetsController(it, view).apply { isAppearanceLightStatusBars = false; isAppearanceLightNavigationBars = false }
            }
        }
        androidx.compose.foundation.layout.BoxWithConstraints(
            Modifier.fillMaxSize().background(Color.Black).clickable(interactionSource = null, indication = null, onClick = onDismiss),
            contentAlignment = Alignment.Center,
        ) {
            picture(minOf(maxWidth, maxHeight) - 32.dp)
            if (onChange != null) androidx.compose.foundation.layout.Row(
                Modifier.align(Alignment.TopCenter).fillMaxWidth().statusBarsPadding().padding(4.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                androidx.compose.material3.IconButton(onClick = onDismiss) { androidx.compose.material3.Icon(Ico.Back, "Close", tint = Color.White) }
                Text(title, Modifier.weight(1f), color = Color.White, fontSize = 18.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis)
                androidx.compose.material3.IconButton(onClick = onChange) { androidx.compose.material3.Icon(Ico.Camera, "Change photo", tint = Color.White) }
            }
        }
    }
}
