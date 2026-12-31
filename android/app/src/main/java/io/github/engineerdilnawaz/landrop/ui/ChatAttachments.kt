package io.github.engineerdilnawaz.landrop.ui

import coil3.request.allowHardware
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.asComposeRenderEffect

import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.asImageBitmap
import io.github.engineerdilnawaz.landrop.core.Message
import androidx.compose.runtime.Stable
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.runtime.withFrameMillis
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.animation.core.animateFloat
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.Dialog
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.collectAsState
import coil3.toBitmap
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.blur
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.abs
import kotlin.math.sin
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext

/**
 * What a message carries besides its words, drawn as the laptop draws it: photos and videos fill the bubble, voice
 * sits in it like text, files and folders are cards. Only the debug samples carry these until sending files is built.
 */
sealed interface Attach {
    /** `seed` picks the placeholder picture; `ratio` is width over height. */
    /** `streamed`: this phone's own, played from here by the others rather than copied to them. */
    /** `stopped`: your own streamed one you stopped sharing. */
    data class Photo(val seed: Int, val ratio: Float = 4f / 3f, val gif: Boolean = false, val uri: String? = null, val streamed: Boolean = false, val stopped: Boolean = false,
                     /** A GIF, or a WebP that may be an animated sticker: it plays where it's shown, unless stopped. */
                     val moves: Boolean = gif,
                     /** Its small preview kept with the message, shown if its file is gone. */
                     val thumb: String? = null) : Attach
    data class Video(val seed: Int, val seconds: Int, val uri: String? = null, val ratio: Float = 16f / 10f, val streamed: Boolean = false, val stopped: Boolean = false) : Attach
    data class Voice(val seconds: Int) : Attach
    /** A song or recording sent as a file: it plays in the chat, with its name. `asset` is a real sound to play (debug samples). */
    data class Audio(val name: String, val seconds: Int, val size: Long, val asset: String? = null) : Attach
    /** `note` says more of where it is (a Lounge file); `download` offers to fetch it here. */
    data class File(val name: String, val size: Long, val state: FileState = FileState.Ready, val progress: Float = 0f, val uri: String? = null,
                    val note: String? = null, val download: Boolean = false,
                    /** A photo's or video's small preview from its sender, until it's here. */
                    val thumb: String? = null, val video: Boolean = false,
                    /** Where its sender, here now, serves it: a video plays from there without being fetched first. */
                    val stream: String? = null,
                    /** Streamed to this phone: it stays with its sender, played from them; Save a copy keeps it here. */
                    val streamed: Boolean = false,
                    /** A Wi-Fi Lounge file still on its sender's device: shown as streamed is, Download fetches it. */
                    val held: Boolean = false,
                    /** A sharp preview made here (see Previews), shown over the small one once it's loaded. */
                    val preview: String? = null,
                    /** Streamed to this phone, and its sender stopped sharing it: nothing of it to show or play. */
                    val unshared: Boolean = false,
                    /** Streamed to this phone: its small picture, made by its sender's computer, for a grid's tile. */
                    val small: String? = null) : Attach
    data class Folder(val name: String, val files: Int, val size: Long, val uri: String? = null) : Attach
    /**
     * Photos, videos and files sent together, as tiles; `sending` is the whole batch's progress while it goes. `fetch`
     * is the Wi-Fi Lounge ones still on their sender's device, `fetchSize` their bytes: the album offers to download them.
     */
    data class Album(
        val tiles: List<Tile>, val sending: Float? = null, val fetch: List<String> = emptyList(), val fetchSize: Long = 0,
        /** How many it holds: more than `tiles` for a big one, read only as far as its bubble draws (see Store.bubbles). */
        val count: Int = tiles.size,
        /** How many are streamed, and how many of those their sender stopped. */
        val streams: Int = tiles.count { it.streamed },
        val stoppedStreams: Int = tiles.count { it.streamed && it.stopped },
        /** Its pick's id, to read the whole of a big one. */
        val albumId: String? = null,
        /** How many of it are here: fewer than `count` while the rest are still arriving. */
        val here: Int = count,
    ) : Attach {
        /** Only what its bubble draws: the rest is read when it's opened. */
        val partial get() = count > tiles.size
    }
}

/** One of an album's tiles: a photo, a video (`seconds` long), or a file's card (`file` is its name). */
data class Tile(val seed: Int, val seconds: Int? = null, val file: String? = null, val uri: String? = null,
                /** A photo's or video's small preview from its sender, until it's here. */
                val thumb: String? = null,
                /** Streamed to this phone: where it's read from its sender while they're here. */
                val stream: String? = null,
                /** Streamed, not copied: kept on its sender's phone, yours or theirs. */
                val streamed: Boolean = false,
                /** A sharp preview made here (see Previews), shown over the small one once it's loaded. */
                val preview: String? = null,
                /** Your own streamed one you stopped sharing. */
                val stopped: Boolean = false,
                /** The message it came in, for a photo or video. */
                val message: String? = null,
                /** "gif" or "webp" (a sticker) for one that moves: it plays full screen. */
                val moving: String? = null,
                /** Streamed to this phone: its small picture, made by its sender's computer, for a grid's tile. */
                val small: String? = null) {
    val picture get() = file == null
}

/** Ready to open; still on its way (with progress); stopped part way; or its sender went away while streaming it. */
/** Remote: a Wi-Fi Lounge file kept on its sender's LANDrop, fetched here on asking. */
enum class FileState { Ready, Sending, Failed, Offline, Remote }

/**
 * A message in one line, for the chat list, the pinned bar and quotes: what it carries, named (a file by its name),
 * then its words. What kind it is shows as previewIcon beside it, never as an emoji.
 */
fun previewOf(m: Message, a: Attach?): String {
    if (m.deleted) return if (m.senderId == "self") "You deleted this message" else "This message was deleted"
    m.attachment?.takeIf { it.removed }?.let { return "${removedWhat(it)} removed from this phone" }
    m.call?.let { return it.preview }
    val what = when (a) {
        is Attach.Photo -> if (a.gif) "GIF" else "Photo"
        is Attach.Video -> "Video (${clock(a.seconds)})"
        is Attach.Album -> "Album · ${a.count.grouped()} items"
        is Attach.Voice -> "Voice message (${clock(a.seconds)})"
        is Attach.Audio -> if (isVoiceName(a.name)) "Voice message" + (a.seconds.takeIf { it > 0 }?.let { " (${clock(it)})" } ?: "") else a.name
        // A photo or video not here (streamed, or a Lounge one) reads as one: its file name is often a long id.
        is Attach.File -> when {
            a.video -> "Video" + (m.attachment?.seconds?.let { " (${clock(it)})" } ?: "")
            isPhotoName(a.name) -> "Photo"
            else -> a.name
        }
        is Attach.Folder -> a.name
        null -> null
    }
    val text = m.text.orEmpty().trim()
    return when {
        what == null -> text.ifEmpty { "Message" }
        // A photo with words reads as its words; a file keeps its name first.
        text.isEmpty() -> what
        a is Attach.Photo || a is Attach.Video || a is Attach.Album -> text
        else -> "$what · $text"
    }
}

/** The mark that goes before previewOf: deleted, a call, or what the message carries; none for words alone. */
@androidx.compose.runtime.Composable
fun previewIcon(m: Message, a: Attach?): androidx.compose.ui.graphics.vector.ImageVector? =
    if (m.deleted || m.attachment?.removed == true) Ico.Deleted else if (m.call != null) Ico.Call else quotedIcon(a)

/** What an attachment is, as a mark: a photo, video, voice and so on; none without one. */
@androidx.compose.runtime.Composable
fun quotedIcon(a: Attach?): androidx.compose.ui.graphics.vector.ImageVector? = when {
    a is Attach.Photo || a is Attach.Album -> Ico.Gallery
    a is Attach.Video -> Ico.Video
    a is Attach.Voice -> Ico.Mic
    a is Attach.Audio && isVoiceName(a.name) -> Ico.Mic
    a is Attach.Audio -> Ico.Music
    a is Attach.File && a.video -> Ico.Video
    a is Attach.File && isPhotoName(a.name) -> Ico.Gallery
    a is Attach.File -> Ico.Document
    a is Attach.Folder -> Ico.Folder
    else -> null
}

/** Photos, videos and albums fill the bubble edge to edge; the rest sit inside its padding. */
val Attach.media get() = this is Attach.Photo || this is Attach.Video || this is Attach.Album

/** The attachment itself, inside its bubble. `ink` is the bubble's text colour, `name` who sent it. */
@Composable
fun AttachView(id: String, a: Attach, mine: Boolean, ink: Color, name: String, onOpen: () -> Unit, onSoon: (String) -> Unit, whole: Boolean = false, onItem: ((Int) -> Unit)? = null, onKeep: () -> Unit = {}) {
    // `whole`: a tall photo or video at its own shape, not cut to the chat's.
    val tallest = if (whole) 0f else 0.8f
    when (a) {
        is Attach.Photo -> Picture(a.seed, a.ratio, Modifier.bubbleTap(onClick = onOpen), tallest = tallest, uri = a.uri, gif = a.moves && !a.stopped, kept = a.thumb, owner = id) {
            if (a.gif) Badge("GIF", Modifier.align(Alignment.TopStart).padding(8.dp))
        }
        is Attach.Video -> Picture(a.seed, a.ratio, Modifier.bubbleTap(onClick = onOpen), tallest = tallest, uri = a.uri, owner = id) {
            Box(Modifier.align(Alignment.Center).size(54.dp).clip(CircleShape).background(Color.Black.copy(alpha = 0.45f)), contentAlignment = Alignment.Center) {
                PlayMark(playing = false, Color.White, 22.dp)
            }
            // Only the play mark: no length over the picture.
        }
        is Attach.Album -> AlbumTiles(a, mine, name, onOpen, onItem)
        is Attach.Voice -> VoiceNote(id, a.seconds, mine, ink)
        is Attach.Audio -> AudioCard(id, a, mine, ink, onOpen)
        is Attach.File -> FileCard(a, mine, ink, name, onOpen, onKeep)
        is Attach.Folder -> FolderCard(a, ink, onOpen, onSoon)
    }
}

/**
 * A placeholder picture: a soft sky-to-ground gradient picked by `seed`, with a hill line, standing in for a photo.
 * A null `ratio` fills whatever size it's given.
 */
@Composable
internal fun Picture(
    seed: Int, ratio: Float?, modifier: Modifier = Modifier, shape: androidx.compose.ui.graphics.Shape = Squircle(16.dp), tallest: Float = 0.8f,
    uri: String? = null,
    gif: Boolean = false,
    /** Its small preview kept with the message: shown in its place once its file can't be read, as full screen does. */
    kept: String? = null,
    /** Read instead when `uri` can't be (a small picture its sender couldn't make). */
    fallback: String? = null,
    /** Kept on this phone under this name (see rememberStill), so it shows at once next time. */
    keep: String? = null,
    /** How wide it's read: a grid's tile needs far fewer pixels than a bubble as wide as the screen. */
    px: Int = 1080,
    /** Whose picture it is (see rememberStill). */
    owner: Any? = null,
    overlay: @Composable androidx.compose.foundation.layout.BoxScope.() -> Unit = {},
) {
    val (top, bottom) = pictureColours[abs(seed) % pictureColours.size]
    // A real picture loads on the soft field colour, not the bold stand-in, so nothing flashes before it shows.
    val fill = if (uri != null) Modifier.background(colors.field) else Modifier.background(Brush.verticalGradient(listOf(Color(top), Color(bottom))))
    Box(modifier.then(if (ratio == null) Modifier else Modifier.fillMaxWidth().aspectRatio(ratio.coerceAtLeast(tallest))).clip(shape).then(fill)) {
        if (uri == null) Canvas(Modifier.fillMaxSize()) {
            val hill = Path().apply {
                moveTo(0f, size.height * 0.72f)
                var x = 0f
                while (x <= size.width) {
                    lineTo(x, size.height * (0.7f + 0.06f * sin((x / size.width) * 6f + seed).toFloat()))
                    x += size.width / 24f
                }
                lineTo(size.width, size.height * (0.7f + 0.06f * sin(6f + seed).toFloat()))
                lineTo(size.width, size.height); lineTo(0f, size.height); close()
            }
            drawPath(hill, Color.Black.copy(alpha = 0.18f))
            drawCircle(Color.White.copy(alpha = 0.55f), radius = size.minDimension * 0.08f, center = Offset(size.width * 0.78f, size.height * 0.26f))
        }
        // A real photo or video picked on this phone: its picture over the placeholder, which shows while it loads.
        if (uri != null) {
            // A GIF plays, in a loop, right in the bubble; anything else shows its picture.
            val moving = if (gif) rememberAnimated(uri) else null
            val still = if (moving == null) rememberStill(uri, px, keep = keep, fallback = fallback, owner = owner) else null
            when {
                moving != null -> Animated(moving, Modifier.fillMaxSize())
                still?.bitmap != null -> androidx.compose.foundation.Image(still.bitmap, null, Modifier.fillMaxSize(), contentScale = androidx.compose.ui.layout.ContentScale.Crop)
                // Its file is gone (deleted, or the app's storage cleared): said, instead of loading for ever.
                still?.missing == true -> rememberPreview(kept)?.let {
                    androidx.compose.foundation.Image(it, null, Modifier.fillMaxSize(), contentScale = androidx.compose.ui.layout.ContentScale.Crop)
                } ?: PictureMissing()
                // Here, but in a form this phone can't draw: its picture icon, never "Not found".
                still?.unreadable == true -> rememberPreview(kept)?.let {
                    androidx.compose.foundation.Image(it, null, Modifier.fillMaxSize(), contentScale = androidx.compose.ui.layout.ContentScale.Crop)
                } ?: Icon(Ico.Gallery, null, Modifier.align(Alignment.Center).size(24.dp), tint = colors.muted)
                else -> PictureLoading()
            }
        }
        overlay()
    }
}

/** While a picture loads: a gentle light sweeping across the field colour, with a small picture icon in the middle. */
@Composable
internal fun androidx.compose.foundation.layout.BoxScope.PictureLoading() {
    val sweep by androidx.compose.animation.core.rememberInfiniteTransition(label = "loading")
        .animateFloat(-1f, 2f, androidx.compose.animation.core.infiniteRepeatable(tween(1400, easing = LinearEasing)), label = "sweep")
    val glow = if (colors.dark) Color.White.copy(alpha = 0.06f) else Color.White.copy(alpha = 0.5f)
    Canvas(Modifier.matchParentSize()) {
        val x = size.width * sweep
        drawRect(Brush.linearGradient(listOf(Color.Transparent, glow, Color.Transparent), start = Offset(x - size.width / 2, 0f), end = Offset(x + size.width / 2, size.height)))
    }
    Icon(Ico.Gallery, null, Modifier.align(Alignment.Center).size(28.dp), tint = colors.muted.copy(alpha = 0.5f))
}

/** A picture whose file can't be read any more: its place, still, with the picture icon and a word saying so. */
@Composable
internal fun androidx.compose.foundation.layout.BoxScope.PictureMissing() {
    Column(Modifier.align(Alignment.Center), horizontalAlignment = Alignment.CenterHorizontally) {
        Icon(Ico.Gallery, null, Modifier.size(24.dp), tint = colors.muted)
        Spacer(Modifier.height(4.dp))
        Text("Not found", fontSize = 12.sp, color = colors.muted)
    }
}

/**
 * A photo or video with nothing of it here and nothing to read (stopped or away with no preview): its place on the field
 * colour, still, with the picture icon; a video's play mark, drawn over it, says it instead.
 */
@Composable
internal fun androidx.compose.foundation.layout.BoxScope.PictureAway(video: Boolean = false) {
    Box(Modifier.matchParentSize().background(colors.field))
    if (!video) Icon(Ico.Gallery, null, Modifier.align(Alignment.Center).size(24.dp), tint = colors.muted)
}

private val pictureColours = listOf(
    0xFF9BD3F5 to 0xFF2F80ED, 0xFFFFD29D to 0xFFE76F51, 0xFFB8F0C8 to 0xFF2A9D8F,
    0xFFD9C2FF to 0xFF6D28D9, 0xFFFFC2D1 to 0xFFDB2777, 0xFFCDE7B0 to 0xFF4D7C0F,
)

/** A small dark label over a picture: GIF, an album's count. */
@Composable
internal fun Badge(text: String, modifier: Modifier) = Text(
    text, modifier.clip(Pill).background(Color.Black.copy(alpha = 0.5f)).padding(horizontal = 8.dp, vertical = 3.dp),
    fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold, color = Color.White,
)

/**
 * Up to four tiles, pictures first, as the laptop lays them out: two side by side, three with the first running down
 * the left, four in a square. More shows "+N" over the last; while the batch sends, one ring over it shows how far.
 */
@Composable
private fun AlbumTiles(a: Attach.Album, mine: Boolean, name: String, onOpen: () -> Unit, onItem: ((Int) -> Unit)? = null) {
    val tiles = a.tiles.sortedBy { !it.picture }
    val shown = tiles.take(4)
    val more = a.count - shown.size
    val gap = 3.dp
    @Composable
    // A photo or video opens on its own (pictures come first, so its place here is its place among them); the +more
    // one, a file, or any while it's still going, opens the whole album.
    fun Cell(i: Int, modifier: Modifier) = Box(modifier.bubbleTap {
        // Stopped by its sender: nothing of it opens, the album's page neither, as on the laptops. Your own still does.
        if (!mine && shown[i].stopped) return@bubbleTap
        if (onItem != null && a.sending == null && shown[i].picture && !(i == shown.lastIndex && more > 0)) onItem(i) else onOpen()
    }) {
        val counted = i == shown.lastIndex && more > 0
        // Each stopped one greyed on its own, under the "+N", which stays sharp, as on the laptops.
        AlbumTile(shown[i], Modifier.matchParentSize().stoppedBlur(shown[i].stopped), quiet = a.sending != null, counted = counted)
        if (counted) Box(Modifier.matchParentSize().clip(TileShape).background(Color.Black.copy(alpha = 0.5f)), contentAlignment = Alignment.Center) {
                Text("+${more.grouped()}", fontSize = 26.sp, fontWeight = FontWeight.SemiBold, color = Color.White)
            }
    }
    Box(Modifier.fillMaxWidth()) {
        when (shown.size) {
            1 -> Cell(0, Modifier.fillMaxWidth().aspectRatio(1f))
            2 -> Row(horizontalArrangement = Arrangement.spacedBy(gap)) {
                Cell(0, Modifier.weight(1f).aspectRatio(0.8f)); Cell(1, Modifier.weight(1f).aspectRatio(0.8f))
            }
            3 -> Row(Modifier.fillMaxWidth().aspectRatio(1f), horizontalArrangement = Arrangement.spacedBy(gap)) {
                Cell(0, Modifier.weight(1f).fillMaxSize())
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(gap)) {
                    Cell(1, Modifier.weight(1f).fillMaxWidth()); Cell(2, Modifier.weight(1f).fillMaxWidth())
                }
            }
            else -> Column(verticalArrangement = Arrangement.spacedBy(gap)) {
                for (r in 0..1) Row(horizontalArrangement = Arrangement.spacedBy(gap)) {
                    Cell(r * 2, Modifier.weight(1f).aspectRatio(1f)); Cell(r * 2 + 1, Modifier.weight(1f).aspectRatio(1f))
                }
            }
        }
        // Lounge photos still on their sender's device: one tap fetches them all, as in a chat app.
        if (a.sending == null && a.fetch.isNotEmpty()) Row(
            Modifier.align(Alignment.Center).clip(Pill).background(Color.Black.copy(alpha = 0.55f)).padding(start = 12.dp, end = 16.dp, top = 9.dp, bottom = 9.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(Ico.ArrowDown, null, Modifier.size(18.dp), tint = Color.White)
            Spacer(Modifier.width(6.dp))
            Text("${a.fetch.size.grouped()} · ${bytes(a.fetchSize)}", fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = Color.White)
        }
        a.sending?.let { f ->
            Box(Modifier.matchParentSize().clip(TileShape).background(Color.Black.copy(alpha = 0.3f)))
            SendingRing(f, Modifier.align(Alignment.Center), size = 60.dp)
            // Only the sender's says so: on the receiving side the ring alone shows it coming in.
            if (mine) Badge("Sending · ${(f * 100).toInt()}%", Modifier.align(Alignment.BottomStart).padding(8.dp))
        }
    }
}

private val TileShape = Squircle(14.dp)

/**
 * A file in an album: only its type, in its colour, on a wash of that colour; its name and size show when it's opened.
 * A name with no plain extension ("notes", "a.me(work)") says FILE.
 */
@Composable
internal fun FileTypeTile(name: String, modifier: Modifier, counted: Boolean = false) {
    val ext = fileExt(name)
    Box(modifier.background(extColour(ext).copy(alpha = 0.16f)), contentAlignment = Alignment.Center) {
        if (ext == "ZIP") return@Box ZipIcon(56.dp)
        Box(Modifier.size(56.dp).clip(Squircle(16.dp)).background(extColour(ext)), contentAlignment = Alignment.Center) {
            // Under "+N" the count says it instead.
            if (!counted) Text(ext, fontSize = 13.sp, fontWeight = FontWeight.Bold, color = Color.White)
        }
    }
}

/** As the laptops' extension(): up to four after a dot that isn't the first, else FILE. */
internal fun fileExt(name: String) =
    name.substringAfterLast('.', "").takeIf { name.lastIndexOf('.') > 0 && it.length in 1..4 && it.all(Char::isLetterOrDigit) }?.uppercase() ?: "FILE"

/** A photo, a video with its play mark, or a file as its coloured type and name. */
@Composable
private fun AlbumTile(t: Tile, modifier: Modifier, quiet: Boolean = false, counted: Boolean = false) {
    if (t.file != null) return FileTypeTile(t.file, modifier.clip(TileShape), counted)
    Box(modifier.clip(TileShape)) {
        // Not here: its sender's preview, or a streamed photo that came without one, read from them.
        val sharpRead = if (t.uri == null) t.preview?.let { rememberStill(it) } else null
        var streamRead: Still? = null
        val preview = if (t.uri == null) sharpRead?.bitmap ?: rememberPreview(t.thumb) ?: t.stream?.takeIf { t.seconds == null }?.let { s -> rememberStill(s, 720).also { streamRead = it }.bitmap } else null
        // Something of it still being read; once every read has ended with nothing, its place stays still.
        val reading = preview != null || sharpRead?.loading == true || streamRead?.loading == true
        // A streamed photo that came without its preview gets one kept, once it's drawn: only those on screen, never a
        // whole chat's at once, which ran the phone out of memory.
        if (t.uri == null && t.thumb == null && t.stream != null && t.seconds == null) t.message?.let { id ->
            val node = (androidx.compose.ui.platform.LocalContext.current.applicationContext as io.github.engineerdilnawaz.landrop.LanDropApp).node
            LaunchedEffect(id) { node.paired.previewStreamed(id) }
        }
        if (preview != null && SlowPictures.shown(t.message ?: "${t.seed}")) androidx.compose.foundation.Image(preview, null, Modifier.matchParentSize(), contentScale = androidx.compose.ui.layout.ContentScale.Crop)
        // Its picture still being read from its sender: the light sweeping across its place, as the album's page has.
        else if (t.uri == null && reading) Box(Modifier.matchParentSize().background(colors.field)) { PictureLoading() }
        // Nothing of it here and nothing to read: stopped or away with no preview, or a streamed video that came
        // without one. Its place, still, never the light sweeping for ever.
        else if (t.uri == null) PictureAway(video = t.seconds != null)
        else Picture(t.seed, null, Modifier.matchParentSize(), shape = TileShape, uri = t.uri, kept = t.thumb, owner = t.message)
        // A GIF or sticker plays over its still once it's read, as a lone one does in its bubble.
        if (t.moving != null && !t.stopped) (t.uri ?: t.stream)?.let { src -> rememberAnimated(src)?.let { Animated(it, Modifier.matchParentSize()) } }
        t.seconds?.takeUnless { quiet }?.let {
            Box(Modifier.align(Alignment.Center).size(40.dp).clip(CircleShape).background(Color.Black.copy(alpha = 0.45f)), contentAlignment = Alignment.Center) {
                PlayMark(playing = false, Color.White, 16.dp)
            }
        }
    }
}

/**
 * Sending: a frosted circle with a ring that fills smoothly and a ✕ in the middle, like WhatsApp's. On pictures it
 * floats over them; on a file's tile it sits in place of the type.
 */
@Composable
fun SendingRing(fraction: Float, modifier: Modifier = Modifier, size: androidx.compose.ui.unit.Dp = 52.dp, wash: Boolean = true) {
    // It moves only as bytes do: a file waiting its turn shows the still ring, as the laptops' does.
    val f by androidx.compose.animation.core.animateFloatAsState(fraction.coerceIn(0f, 1f), tween(450), label = "sending")
    Box(
        modifier.size(size).clip(CircleShape).then(if (wash) Modifier.background(Color.Black.copy(alpha = 0.45f)) else Modifier),
        contentAlignment = Alignment.Center,
    ) {
        Canvas(Modifier.size(size - 10.dp)) {
            val stroke = androidx.compose.ui.graphics.drawscope.Stroke(2.5.dp.toPx(), cap = androidx.compose.ui.graphics.StrokeCap.Round)
            drawArc(Color.White.copy(alpha = 0.22f), 0f, 360f, false, style = stroke)
            if (f > 0f) drawArc(Color.White, -90f, 360f * f, false, style = stroke)
        }
        Icon(Ico.Close, "Cancel", Modifier.size(size * 0.34f), tint = Color.White)
    }
}

/** A voice message: play, a waveform that fills as it plays, and its length. Plays in place (a stand-in for now). */
@Composable
private fun VoiceNote(id: String, seconds: Int, mine: Boolean, ink: Color) {
    val player = LocalPlayer.current
    val playing = player.isPlaying(id)
    val progress = player.at(id)
    val button = if (mine) ink else colors.accentFill
    val bars = remember(seconds) { List(32) { i -> 0.25f + 0.75f * abs(sin(i * 0.9f + seconds) * sin(i * 0.37f)).toFloat() } }
    Row(Modifier.fillMaxWidth().padding(vertical = 2.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(
            Modifier.size(40.dp).clip(CircleShape).background(button).bubbleTap { player.toggle(id, "Voice message", seconds) },
            contentAlignment = Alignment.Center,
        ) { PlayMark(playing, if (mine) colors.bubbleOut else Color.White, 16.dp) }
        Spacer(Modifier.width(10.dp))
        Column(Modifier.weight(1f)) {
            Canvas(Modifier.fillMaxWidth().height(28.dp)) {
                val gap = size.width / bars.size
                bars.forEachIndexed { i, h ->
                    val on = (i + 0.5f) / bars.size <= progress
                    val bar = size.height * h
                    drawRoundRect(
                        if (on) button else ink.copy(alpha = 0.3f),
                        topLeft = Offset(i * gap + gap * 0.2f, (size.height - bar) / 2),
                        size = Size(gap * 0.6f, bar), cornerRadius = CornerRadius(gap),
                    )
                }
            }
            Text(
                if (progress > 0f) clock((progress * seconds).toInt()) else clock(seconds),
                fontSize = 11.5.sp, color = ink.soft,
            )
        }
    }
}

/**
 * An audio file: play (it plays right here), its name, a waveform that fills as it plays and sways while it does, its
 * time and size, and the speed. Anywhere else on the card opens the full-screen player.
 */
@Composable
private fun AudioCard(id: String, a: Attach.Audio, mine: Boolean, ink: Color, onOpen: () -> Unit) {
    val player = LocalPlayer.current
    val playing = player.isPlaying(id)
    val progress = player.at(id)
    val button = if (mine) ink else colors.accentFill
    val card = if (colors.dark || mine) Color.Black.copy(alpha = 0.08f) else colors.field
    Row(
        Modifier.fillMaxWidth().clip(Squircle(14.dp)).background(card).bubbleTap(onClick = onOpen).padding(10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.size(44.dp).clip(CircleShape).background(button).bubbleTap { player.toggle(id, a.name, a.seconds, a.asset) }, contentAlignment = Alignment.Center) {
            PlayMark(playing, if (mine) colors.bubbleOut else Color.White, 16.dp)
        }
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Text(a.name, fontSize = 14.5.sp, lineHeight = 19.sp, color = ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Wave(a.name, progress, playing, button, ink.copy(alpha = 0.25f), Modifier.fillMaxWidth().height(24.dp).padding(vertical = 2.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                // Its length as read from the sound once played: one streamed here comes without saying.
                val seconds = a.seconds.takeIf { it > 0 } ?: player.length(id, 0)
                val at = if (progress > 0f) "${clock((progress * seconds).toInt())} / " else ""
                Text("$at${clock(seconds)} · ${bytes(a.size)}", Modifier.weight(1f), fontSize = 12.sp, color = ink.soft, maxLines = 1)
                SpeedChip(player.speed(id), ink) { player.nextSpeed(id) }
            }
        }
    }
}

/** 1x, 1.5x or 2x; a tap moves to the next. */
@Composable
internal fun SpeedChip(speed: Float, ink: Color, big: Boolean = false, onClick: () -> Unit) {
    Text(
        speedLabel(speed),
        Modifier.clip(Pill).background(ink.copy(alpha = 0.1f)).bubbleTap(onClick = onClick)
            .padding(horizontal = if (big) 14.dp else 8.dp, vertical = if (big) 8.dp else 2.dp),
        fontSize = if (big) 15.sp else 11.5.sp, fontWeight = FontWeight.SemiBold, color = ink,
    )
}

internal fun speedLabel(speed: Float) = if (speed == 1.5f) "1.5x" else "${speed.toInt()}x"

/**
 * A waveform drawn from `seed`: bars up to `progress` in `on`, the rest in `off`. While playing they sway gently, a wave
 * rolling through them, so it's plain it's live.
 */
@Composable
internal fun Wave(seed: String, progress: Float, playing: Boolean, on: Color, off: Color, modifier: Modifier, count: Int = 40) {
    val bars = remember(seed, count) { List(count) { i -> 0.3f + 0.7f * abs(sin(i * 0.9f + seed.length) * sin(i * 0.37f + seed.hashCode() % 7)).toFloat() } }
    val sway = remember { Animatable(0f) }
    LaunchedEffect(playing) {
        if (playing) while (true) sway.animateTo(sway.value + 6.2832f, tween(1400, easing = LinearEasing))
        else sway.animateTo(0f, tween(300))
    }
    val phase = sway.value
    val live = if (playing) 1f else 0f
    Canvas(modifier) {
        val gap = size.width / count
        bars.forEachIndexed { i, h ->
            val wave = 1f + 0.35f * live * sin(phase - i * 0.45f)
            val bar = (size.height * h * wave).coerceIn(size.height * 0.15f, size.height)
            drawRoundRect(
                if ((i + 0.5f) / count <= progress) on else off,
                topLeft = Offset(i * gap + gap * 0.2f, (size.height - bar) / 2),
                size = Size(gap * 0.6f, bar), cornerRadius = CornerRadius(gap),
            )
        }
    }
}

/**
 * The chat's one player: starting an audio or voice message pauses whichever was playing. Each keeps how far it got.
 * One with a sound behind it really plays (with speed and seeking); the rest run on a stand-in clock until files arrive.
 */
@Stable
class Player(private val context: android.content.Context? = null) {
    var current by mutableStateOf<String?>(null)
        private set
    var title by mutableStateOf("")
        private set
    var playing by mutableStateOf(false)
        private set
    private var seconds = 1
    private val progress = mutableStateMapOf<String, Float>()
    private val speeds = mutableStateMapOf<String, Float>()
    private val sounds = mutableMapOf<String, String>()
    private val lengths = mutableStateMapOf<String, Int>()
    private var media: android.media.MediaPlayer? = null
    private var mediaFor: String? = null

    fun at(id: String) = progress[id] ?: 0f
    /** Where that one plays from, once played: a stream from its sender is an http link, a copy kept here isn't. */
    fun sound(id: String) = sounds[id]
    fun isPlaying(id: String) = playing && current == id

    /** Its length in seconds, as read from the sound once played: one sent without saying gets it then. */
    fun length(id: String, said: Int) = lengths[id] ?: said

    fun toggle(id: String, title: String, seconds: Int, sound: String? = null) {
        sound?.let { sounds[id] = it }
        if (current == id) { playing = !playing; return }
        current = id; this.title = title; this.seconds = seconds.coerceAtLeast(1); playing = true
    }

    /** Each audio has its own speed, kept while the chat is open. */
    fun speed(id: String) = speeds[id] ?: 1f
    fun nextSpeed(id: String) { speeds[id] = when (speed(id)) { 1f -> 1.5f; 1.5f -> 2f; else -> 1f } }

    /** Jumps to a point (0 to 1) of that one, playing or not. */
    fun seek(id: String, to: Float) { progress[id] = to.coerceIn(0f, 0.999f) }

    private fun finish(id: String) { progress.remove(id); playing = false; current = null }

    /** Stops the one playing; it keeps how far it got. */
    fun stop() { playing = false; current = null }

    /** Moves the playing one along in real time; at its end it stops and goes back to the start. */
    suspend fun run() {
        val id = current
        if (id == null || !playing || mediaFor != id) media?.takeIf { it.isPlaying }?.pause()
        if (id == null || !playing) return
        if (at(id) >= 1f) progress[id] = 0f
        val sound = sounds[id]
        if (sound != null && context != null) return play(id, sound, context)
        var last = withFrameMillis { it }
        while (playing && current == id) {
            val now = withFrameMillis { it }
            val next = at(id) + (now - last) * speed(id) / (seconds * 1000f)
            last = now
            if (next >= 1f) return finish(id)
            progress[id] = next
        }
    }

    private suspend fun play(id: String, sound: String, context: android.content.Context) {
        // Off the main thread: one streamed from its sender is read over the network. Gone or unreadable, it just stops.
        val mp = media.takeIf { mediaFor == id } ?: run {
            release()
            val made = android.media.MediaPlayer()
            val ready = withContext(Dispatchers.IO) { runCatching { made.setDataSource(context, android.net.Uri.parse(sound)); made.prepare() }.isSuccess }
            if (!ready) { made.release(); return finish(id) }
            made.also { media = it; mediaFor = id }
        }
        val length = mp.duration.coerceAtLeast(1)
        lengths[id] = length / 1000
        var ended = false
        mp.setOnCompletionListener { ended = true }
        mp.seekTo((at(id) * length).toInt())
        var applied = speed(id)
        mp.playbackParams = mp.playbackParams.setSpeed(applied)
        mp.start()
        var shown = at(id)
        while (playing && current == id) {
            withFrameMillis { }
            if (ended) return finish(id)
            // Moved by a tap or drag on the waveform, or ±10 s: the sound follows.
            if (abs(at(id) - shown) > 0.005f) mp.seekTo((at(id) * length).toInt())
            if (speed(id) != applied) { applied = speed(id); mp.playbackParams = mp.playbackParams.setSpeed(applied) }
            shown = mp.currentPosition / length.toFloat()
            progress[id] = shown
        }
    }

    fun release() { media?.release(); media = null; mediaFor = null }
}

val LocalPlayer = staticCompositionLocalOf { Player() }

/** One screen's player: it plays while the screen shows (one at a time), and stops and lets go of its sound when it closes. */
@Composable
fun rememberPlayer(key: Any? = null): Player {
    val context = androidx.compose.ui.platform.LocalContext.current
    val player = androidx.compose.runtime.remember(key) { Player(context.applicationContext) }
    androidx.compose.runtime.LaunchedEffect(player, player.current, player.playing) { player.run() }
    androidx.compose.runtime.DisposableEffect(player) { onDispose { player.stop(); player.release() } }
    return player
}

/** Play, or pause while it plays. */
@Composable
internal fun PlayMark(playing: Boolean, tint: Color, size: Dp) {
    // The full-screen player's own play and pause, everywhere a video or voice note plays.
    Icon(if (playing) Ico.PauseBold else Ico.PlayBold, null, Modifier.size(size * 1.25f), tint = tint)
}

/** A file: its type in a coloured tile, its name and size, and what state it's in. */
@Composable
private fun FileCard(f: Attach.File, mine: Boolean, ink: Color, name: String, onOpen: () -> Unit, onKeep: () -> Unit) {
    val ext = f.name.substringAfterLast('.', "").uppercase().take(4).ifEmpty { "FILE" }
    // A photo or video not here yet shows as one, from its sender's small preview; a streamed photo that came
    // without one, from the photo itself while its sender is here.
    val streamedPhoto = f.streamed && !f.video && f.thumb == null && f.stream != null && isPhotoName(f.name)
    // Stopped by its sender: its picture stays, softly blurred, with nothing to open; a card only when it has none.
    if (f.unshared) return rememberPreview(f.thumb)?.let { Box(Modifier.stoppedBlur()) { RemoteMedia(f, it, name) {} } } ?: UnsharedCard(f, ink, name)
    // The sharp one made here once it's loaded; the small one until then, so it never shows nothing.
    val sharp = f.preview?.let { rememberThumbnail(it) }
    val preview = sharp ?: if (streamedPhoto) rememberThumbnail(f.stream!!, 720) else rememberPreview(f.thumb)
    if (preview != null) return RemoteMedia(f, preview, name, onOpen)
    // On its sender's device and they aren't here, or no longer offered: quieter, as nothing can be done with it now.
    val away = f.state == FileState.Remote && (f.streamed || f.held) && f.stream == null && f.note?.startsWith("waiting") != true
    // On your own solid bubble a type colour can match the accent and vanish, so the page goes white there.
    val page = if (mine) Color.White else extColour(ext)
    Column(Modifier.fillMaxWidth().graphicsLayer { alpha = if (away) 0.55f else 1f }) {
        Row(
            // On its sender's device, a tap opens it from there (or says why it can't); here, it opens.
            Modifier.fillMaxWidth().bubbleTap(enabled = f.state == FileState.Ready || f.state == FileState.Remote, onClick = onOpen)
                .padding(start = 4.dp, end = 2.dp, top = 6.dp, bottom = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(contentAlignment = Alignment.Center) {
                DocPage(page, if (mine) colors.bubbleOut else Color.White, ext)
                if (f.state == FileState.Sending) SendingRing(f.progress, size = 50.dp, wash = false)
            }
            Spacer(Modifier.width(14.dp))
            Column(Modifier.weight(1f)) {
                Text(f.name, fontSize = 15.sp, lineHeight = 20.sp, fontWeight = FontWeight.SemiBold, color = ink, maxLines = 2, overflow = TextOverflow.Ellipsis)
                Spacer(Modifier.height(2.dp))
                Text(
                    when (f.state) {
                        FileState.Ready, FileState.Remote -> "$ext · ${bytes(f.size)}"
                        // Coming in, nothing's said about it: the ring shows it, once it starts.
                        FileState.Sending -> if (f.progress <= 0f) (if (mine) "${bytes(f.size)} · waiting to send" else bytes(f.size))
                            else "${bytes((f.size * f.progress).toLong())} of ${bytes(f.size)}"
                        FileState.Failed -> "${bytes(f.size)} · didn't finish sending"
                        FileState.Offline -> "${bytes(f.size)} · offline"
                    } + (f.note?.takeIf { f.state != FileState.Sending }?.let { " · " + if (it.startsWith("waiting")) "waiting" else it } ?: ""),
                    // On your own solid bubble only white reads at 4.5:1; the red "!" beside it says it failed.
                    fontSize = 12.5.sp,
                    color = when {
                        f.state != FileState.Failed -> ink.soft
                        !mine -> colors.danger
                        else -> ink
                    },
                    maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
            }
        }
        // On its sender's device and they're here: what can be done with it, said on its buttons. A kind LANDrop
        // shows can be looked at from them (View) or kept here (Save); any other, only kept.
        if (f.download && f.stream != null) Row(
            Modifier.fillMaxWidth().padding(start = 2.dp, end = 2.dp, top = 6.dp, bottom = 2.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            if (previewOf(f.name) != null) FileAction(Ico.Eye, "View", Modifier.weight(1f), ink.copy(alpha = 0.08f), ink, onOpen)
            FileAction(Ico.Download, if (previewOf(f.name) != null) "Save" else "Save a copy", Modifier.weight(1f),
                if (mine) Color.White.copy(alpha = 0.22f) else colors.accentFill, Color.White, onKeep)
        }
        val hint = when {
            f.state == FileState.Remote && f.note?.startsWith("waiting") == true -> "Arrives on its own when $name is back"
            f.state == FileState.Offline -> if (mine) "Stopped streaming while you were offline. Share it again to make it available."
                else "$name went offline. It opens again when they share it again."
            else -> null
        }
        // Said quietly under it, as a note rather than part of the file.
        if (hint != null) Row(
            Modifier.padding(start = 2.dp, end = 2.dp, top = 4.dp, bottom = 2.dp).clip(Squircle(10.dp)).background(ink.copy(alpha = 0.06f))
                .padding(horizontal = 10.dp, vertical = 7.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(Ico.Clock, null, Modifier.size(14.dp), tint = ink.soft)
            Spacer(Modifier.width(7.dp))
            Text(hint, fontSize = 12.sp, lineHeight = 16.sp, color = ink.soft)
        }
    }
}

/** One of a file card's buttons: an icon and a word, filling its share of the row. */
@Composable
private fun FileAction(icon: androidx.compose.ui.graphics.vector.ImageVector, label: String, modifier: Modifier, fill: Color, tint: Color, onClick: () -> Unit) {
    Row(
        modifier.height(38.dp).clip(Pill).background(fill).bubbleTap(onClick = onClick),
        horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(icon, null, Modifier.size(17.dp), tint = tint)
        Spacer(Modifier.width(7.dp))
        Text(label, fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = tint)
    }
}

/** A zip, wherever one shows: a folder zipped shut (res/drawable/zip_folder.xml), as the laptops show it. */
@Composable
internal fun ZipIcon(size: androidx.compose.ui.unit.Dp, modifier: Modifier = Modifier) =
    androidx.compose.foundation.Image(androidx.compose.ui.res.painterResource(io.github.engineerdilnawaz.landrop.R.drawable.zip_folder), "Zip", modifier.size(size))

/** A file's type as a page: its colour, a folded corner, and its extension along the foot; a zip, its folder. */
@Composable
internal fun DocPage(colour: Color, label: Color, ext: String, width: androidx.compose.ui.unit.Dp = 40.dp) {
    if (ext == "ZIP") return Box(Modifier.size(width = width, height = width * 1.25f), contentAlignment = Alignment.Center) { ZipIcon(width) }
    Box(Modifier.size(width = width, height = width * 1.25f)) {
        androidx.compose.foundation.Canvas(Modifier.matchParentSize()) {
            val fold = size.width * 0.34f
            val r = 7.dp.toPx()
            val body = androidx.compose.ui.graphics.Path().apply {
                moveTo(r, 0f)
                lineTo(size.width - fold, 0f)
                lineTo(size.width, fold)
                lineTo(size.width, size.height - r)
                quadraticTo(size.width, size.height, size.width - r, size.height)
                lineTo(r, size.height)
                quadraticTo(0f, size.height, 0f, size.height - r)
                lineTo(0f, r)
                quadraticTo(0f, 0f, r, 0f)
                close()
            }
            drawPath(body, colour)
            val corner = androidx.compose.ui.graphics.Path().apply {
                moveTo(size.width - fold, 0f)
                lineTo(size.width - fold, fold - r * 0.4f)
                quadraticTo(size.width - fold, fold, size.width - fold + r * 0.4f, fold)
                lineTo(size.width, fold)
                close()
            }
            drawPath(corner, Color.Black.copy(alpha = 0.22f))
        }
        Text(
            ext, Modifier.align(Alignment.BottomCenter).padding(bottom = width * 0.15f),
            fontSize = (if (ext.length > 3) 9f else 10f).times(width.value / 40f).sp, fontWeight = FontWeight.Bold, color = label, letterSpacing = 0.3.sp,
        )
    }
}

/**
 * A file streamed to this phone whose sender stopped sharing it: what it was, in their bubble's quiet colours, and who
 * stopped it; it plays again if they share it again. No type tile or size line, so it never reads as a file to open or save.
 */
@Composable
private fun UnsharedCard(f: Attach.File, ink: Color, name: String) {
    val what = if (f.video) "Video" else if (isPhotoName(f.name)) "Photo" else "File"
    Row(Modifier.fillMaxWidth().clip(Squircle(14.dp)).background(ink.copy(alpha = 0.06f)).padding(12.dp), verticalAlignment = Alignment.Top) {
        Box(Modifier.size(44.dp).clip(CircleShape).background(ink.copy(alpha = 0.08f)), contentAlignment = Alignment.Center) {
            Icon(Ico.Unshare, null, Modifier.size(22.dp), tint = ink.soft)
        }
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Text("$what no longer shared", fontSize = 14.5.sp, fontWeight = FontWeight.SemiBold, color = ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(f.name, fontSize = 12.5.sp, color = ink.soft, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Spacer(Modifier.height(4.dp))
            Text("$name stopped sharing it", fontSize = 12.5.sp, lineHeight = 17.sp, color = ink.soft)
        }
    }
}

/**
 * A photo or video not here yet, drawn like one that is: its sender's preview fills the bubble at the shape the
 * picture will have (as Picture: a tall one is cut to 4:5), so nothing moves when it lands, with a ring while it comes.
 * A Lounge one still on its sender's LANDrop: with them here a tap opens it (a video plays straight from them); with
 * them gone it's just the preview, and a tap asks for it once they're back.
 */
@Composable
private fun RemoteMedia(f: Attach.File, preview: ImageBitmap, name: String, onOpen: () -> Unit) {
    val ratio = (preview.width.toFloat() / preview.height.coerceAtLeast(1)).coerceAtLeast(0.8f)
    val fetching = f.state == FileState.Sending
    Box(Modifier.fillMaxWidth().aspectRatio(ratio).clip(Squircle(14.dp)).bubbleTap(enabled = f.download || (!fetching && f.stream != null), onClick = onOpen)) {
        androidx.compose.foundation.Image(preview, null, Modifier.fillMaxSize(), contentScale = androidx.compose.ui.layout.ContentScale.Crop)
        when {
            fetching -> Box(Modifier.align(Alignment.Center).size(54.dp).clip(CircleShape).background(Color.Black.copy(alpha = 0.45f)), contentAlignment = Alignment.Center) {
                SendingRing(f.progress, size = 46.dp, wash = false)
            }
            // A video shows as one, playable or not: where it can be had from is said in the stream strip.
            f.video -> Box(Modifier.align(Alignment.Center).size(54.dp).clip(CircleShape).background(Color.Black.copy(alpha = 0.45f)), contentAlignment = Alignment.Center) {
                PlayMark(playing = false, Color.White, 22.dp)
            }
        }
        // A streamed or Lounge one says where it is in its bubble's stream strip; only a copy cut off on its way says
        // so over its picture. No size: it's no use at a glance.
        if (!fetching && !f.held && !f.streamed && f.stream == null) Badge("$name is offline", Modifier.align(Alignment.BottomStart).padding(8.dp))
    }
}

/** A folder: its icon, name, how many files and how big, and Open folder under it. */
@Composable
private fun FolderCard(f: Attach.Folder, ink: Color, onOpen: () -> Unit, onSoon: (String) -> Unit) {
    val card = Color.Black.copy(alpha = 0.08f)
    Column(Modifier.fillMaxWidth().clip(Squircle(14.dp)).background(card)) {
        Row(Modifier.fillMaxWidth().padding(10.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(44.dp).clip(Squircle(12.dp)).background(if (ink == Color.White) Color.White.copy(alpha = 0.22f) else Color(0xFFF59E0B)), contentAlignment = Alignment.Center) {
                Icon(Ico.Folder, null, Modifier.size(22.dp), tint = Color.White)
            }
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Text(f.name, fontSize = 14.5.sp, color = ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text("${f.files.grouped()} files · ${bytes(f.size)}", fontSize = 12.5.sp, color = ink.soft)
            }
        }
        // A folder picked on this phone opens in LANDrop's folder view; the samples have nothing behind them.
        CardAction("Open folder", ink) { if (f.uri != null) onOpen() else onSoon("Opening folders") }
    }
}

@Composable
private fun CardAction(text: String, ink: Color, onClick: () -> Unit) {
    Box(
        Modifier.fillMaxWidth().padding(start = 8.dp, end = 8.dp, bottom = 8.dp).clip(Squircle(10.dp)).background(ink.copy(alpha = 0.08f))
            .bubbleTap(onClick = onClick).padding(vertical = 9.dp),
        contentAlignment = Alignment.Center,
    ) { Text(text, fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold, color = ink) }
}

internal fun extColour(ext: String) = when (ext) {
    "PDF" -> Color(0xFFE5484D)
    "MP3", "WAV", "M4A", "AAC", "FLAC", "OGG" -> Color(0xFFE76F51)
    "ZIP", "RAR", "7Z" -> Color(0xFF8E4EC6)
    "DMG", "EXE", "APK" -> Color(0xFF3E63DD)
    "MOV", "MP4" -> Color(0xFFD6409F)
    "DOC", "DOCX", "TXT" -> Color(0xFF0090FF)
    "XLS", "XLSX", "CSV" -> Color(0xFF29A383)
    else -> Color(0xFF64748B)
}

fun bytes(n: Long): String = when {
    n >= 1L shl 30 -> "%.1f GB".format(n / (1L shl 30).toDouble())
    n >= 1L shl 20 -> "%.1f MB".format(n / (1L shl 20).toDouble())
    n >= 1L shl 10 -> "%d KB".format(n / (1L shl 10))
    else -> "$n B"
}

/** A length or a place in it: 4:05, and from an hour 1:52:35. */
internal fun clock(seconds: Int) =
    if (seconds >= 3600) "%d:%02d:%02d".format(seconds / 3600, seconds / 60 % 60, seconds % 60) else "%d:%02d".format(seconds / 60, seconds % 60)

/** Code, a curl command, Markdown or JSON in a message, as the laptop spots them. */
/** What a snippet is: it decides how the viewer shows it. */
enum class SnippetKind { Code, Curl, Json, Markdown }

/** A snippet: its short name for the bubble (`label`), the viewer's title, the text, and its language if known. */
data class Snippet(val kind: SnippetKind, val label: String, val title: String, val code: String, val language: String? = null)

/** A fenced block, a curl command, text that parses as a JSON object or array, or Markdown, as on the laptop. */
fun snippetOf(text: String): Snippet? {
    val t = text.replace("\r\n", "\n").trim()
    if (t.startsWith("```") && t.endsWith("```") && t.length > 6) {
        val body = t.removePrefix("```").removeSuffix("```")
        val lang = body.substringBefore('\n').trim().lowercase()
        val code = body.substringAfter('\n').trimEnd()
        if (lang == "md" || lang == "markdown") return Snippet(SnippetKind.Markdown, "Markdown", "Markdown", code, "markdown")
        if (lang == "json") jsonSnippet(code)?.let { return it }
        val name = languageName(lang)
        return Snippet(SnippetKind.Code, name ?: "Code", if (name != null) "$name code" else "Code", code, lang.ifEmpty { null })
    }
    if (t.startsWith("curl ", ignoreCase = true)) return Snippet(SnippetKind.Curl, "cURL", "cURL command", t, "bash")
    jsonSnippet(t)?.let { return it }
    // Markdown takes two lines or more: one line is told at once, without the patterns (every row drawn asks).
    if ('\n' !in t) return null
    val lines = t.lines()
    val signs = markdownSigns.count { it.containsMatchIn(t) }
    if (lines.size >= 2 && (signs >= 2 || (signs >= 1 && lines.size >= 3 && Regex("(?m)^#{1,6}\\s+\\S").containsMatchIn(t)))) {
        return Snippet(SnippetKind.Markdown, "Markdown", "Markdown", t, "markdown")
    }
    return null
}

private fun jsonSnippet(t: String): Snippet? {
    if (!((t.startsWith("{") && t.endsWith("}")) || (t.startsWith("[") && t.endsWith("]")))) return null
    val pretty = runCatching { if (t.startsWith("{")) JSONObject(t).toString(2) else JSONArray(t).toString(2) }.getOrNull() ?: return null
    return Snippet(SnippetKind.Json, "JSON", "JSON", pretty.replace("\\/", "/"), "json")
}

private val markdownSigns = listOf(
    Regex("(?m)^#{1,6}\\s+\\S"), Regex("(?m)^\\s*[-*+]\\s+\\S"), Regex("(?m)^\\s*\\d+\\.\\s+\\S"), Regex("\\*\\*[^*\\n]+\\*\\*"),
    Regex("\\[[^\\]\\n]+]\\([^)\\s]+\\)"), Regex("(?m)^>\\s"), Regex("(?m)^```"), Regex("`[^`\\n]+`"),
)

private fun languageName(id: String): String? = when (id) {
    "kotlin", "kt" -> "Kotlin"; "java" -> "Java"; "swift" -> "Swift"; "js", "javascript", "jsx" -> "JavaScript"
    "ts", "typescript", "tsx" -> "TypeScript"; "py", "python" -> "Python"; "go" -> "Go"; "rust", "rs" -> "Rust"
    "c" -> "C"; "cpp", "c++" -> "C++"; "cs", "csharp" -> "C#"; "rb", "ruby" -> "Ruby"; "php" -> "PHP"
    "sh", "bash", "shell", "zsh" -> "Shell"; "sql" -> "SQL"; "html" -> "HTML"; "css" -> "CSS"; "yaml", "yml" -> "YAML"
    "xml" -> "XML"; "dart" -> "Dart"; "" -> null; else -> id.replaceFirstChar { it.uppercase() }
}

/** A snippet in its bubble: its kind, the first lines in monospace (scrolling sideways), and View for the rest. */
@Composable
fun SnippetView(s: Snippet, ink: Color, onView: () -> Unit) {
    val lines = s.code.lines()
    Column(Modifier.fillMaxWidth().padding(bottom = 4.dp).clip(Squircle(12.dp)).background(Color.Black.copy(alpha = if (colors.dark) 0.25f else 0.06f))) {
        Row(Modifier.fillMaxWidth().padding(start = 12.dp, end = 4.dp, top = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            Text("</> ${s.label}", Modifier.weight(1f), fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = ink.soft)
            Text(
                "View", Modifier.clip(Pill).bubbleTap(onClick = onView).padding(horizontal = 10.dp, vertical = 6.dp),
                fontSize = 12.5.sp, fontWeight = FontWeight.SemiBold, color = if (ink == Color.White) ink else colors.link,
            )
        }
        Text(
            lines.take(8).joinToString("\n") + if (lines.size > 8) "\n…" else "",
            Modifier.horizontalScroll(rememberScrollState()).padding(start = 12.dp, end = 12.dp, bottom = 10.dp),
            fontFamily = FontFamily.Monospace, fontSize = 12.5.sp, lineHeight = 18.sp, color = ink, softWrap = false,
        )
    }
}

/** A GIF or sticker, played by Coil while it's on screen; null while it loads or if it can't be read. */
@Composable
internal fun rememberAnimated(uri: String): androidx.compose.ui.graphics.painter.Painter? {
    val context = androidx.compose.ui.platform.LocalContext.current
    // Big ones are read smaller: a bubble never needs more than this.
    val request = remember(uri) {
        coil3.request.ImageRequest.Builder(context).data(uri).size(720).precision(coil3.size.Precision.INEXACT)
            .decoderFactory(coil3.gif.AnimatedImageDecoder.Factory()).build()
    }
    val painter = coil3.compose.rememberAsyncImagePainter(request)
    val state by painter.state.collectAsState()
    return painter.takeIf { state is coil3.compose.AsyncImagePainter.State.Success }
}

/** Draws a moving image, cropped to fill. */
@Composable
internal fun Animated(p: androidx.compose.ui.graphics.painter.Painter, modifier: Modifier) =
    androidx.compose.foundation.Image(p, null, modifier, contentScale = androidx.compose.ui.layout.ContentScale.Crop)

/**
 * A picture as read for the screen: none while it loads; `missing` once its file is gone (deleted, or no longer shared);
 * `unreadable` when it's there but can't be drawn here, or couldn't be read just now.
 */
internal class Still(val bitmap: ImageBitmap?, val missing: Boolean = false, val unreadable: Boolean = false) {
    /** Still being read: no picture yet, and no word that it can't be had. */
    val loading get() = bitmap == null && !missing && !unreadable
}

/**
 * A photo or video's picture, read by Coil at a screen-friendly size, never larger than it is. One read already, while
 * the app is open (a grid opened again, a bubble scrolled back to), shows at once from Coil's memory.
 */
@Composable
internal fun rememberStill(
    uri: String, px: Int = 1080,
    /** Kept on this phone under this name (a streamed file's small picture), not only in memory: shown at once next time. */
    keep: String? = null,
    /** Read instead when `uri` can't be. */
    fallback: String? = null,
    /** Whose picture it is (a message): a new `uri` for the same one keeps its picture up until the new one reads. */
    owner: Any? = null,
): Still {
    val context = androidx.compose.ui.platform.LocalContext.current
    val loader = coil3.SingletonImageLoader.get(context)
    val key = "$px $uri"
    fun at(px: Int) = loader.memoryCache?.get(coil3.memory.MemoryCache.Key("$px $uri"))?.image?.toBitmap()?.asImageBitmap()
    fun cached() = at(px)
    // Read at another size already (the composer's tile, a bubble, a grid): shown until this one reads, not a loading icon.
    fun other() = STILL_SIZES.firstNotNullOfOrNull { s -> if (s != px) at(s) else null }
    val was = remember { object { var owner: Any? = null } }
    return androidx.compose.runtime.produceState(remember(key) { Still(cached() ?: other()) }, key) {
        // Its own picture, not the one before: the state outlives a change of `uri`. Unless it's the same one's at a new
        // address (your own photo or video once its copy is saved here): that stays, so no loading icon flashes between.
        val same = owner != null && was.owner == owner
        was.owner = owner
        val here = cached()
        value = Still(here ?: value.bitmap.takeIf { same } ?: other())
        if (here != null) return@produceState
        // Scrolled away while it waits its turn or reads, it's let go.
        var r = loader.execute(stillRequest(context, uri, px, key, keep))
        if (r is coil3.request.ErrorResult && fallback != null) r = loader.execute(stillRequest(context, fallback, px, key, null))
        value = when (r) {
            is coil3.request.SuccessResult -> Still(r.image.toBitmap().asImageBitmap())
            is coil3.request.ErrorResult -> if (gone(r.throwable)) Still(null, missing = true) else Still(null, unreadable = true)
        }
    }.value
}

/** The sizes pictures are read at: one already read stands in while another size of it reads. */
private val STILL_SIZES = listOf(1080, 720, 512, io.github.engineerdilnawaz.landrop.core.GRID_THUMB_PX, 160)

private fun stillRequest(context: android.content.Context, data: String, px: Int, key: String, kept: String?) =
    coil3.request.ImageRequest.Builder(context).data(data).size(px).precision(coil3.size.Precision.INEXACT).memoryCacheKey(key)
        .apply { if (kept != null) diskCacheKey(kept).diskCachePolicy(coil3.request.CachePolicy.ENABLED) }.build()

/**
 * Reads a picture into memory before it's drawn, under the key [rememberStill] looks for first: a grid's rows about to
 * scroll in show their pictures on their first frame instead of loading in front of you.
 */
internal fun prefetchStill(context: android.content.Context, uri: String, px: Int) {
    val loader = coil3.SingletonImageLoader.get(context)
    val key = "$px $uri"
    if (loader.memoryCache?.get(coil3.memory.MemoryCache.Key(key)) == null) loader.enqueue(
        stillRequest(context, uri, px, key, null).newBuilder().allowHardware(false).build(),
    )
}

/** Whether a picture couldn't be read because its file is gone: not on this phone, or its sender's says so. */
private fun gone(e: Throwable): Boolean =
    e is java.io.FileNotFoundException || (e is coil3.network.HttpException && e.response.code in setOf(404, 410))

/** A photo or video's picture; null while it loads or if it can't be read. */
@Composable
internal fun rememberThumbnail(uri: String, px: Int = 1080): ImageBitmap? = rememberStill(uri, px).bitmap

/**
 * The small picture a quote of this shows at its end: a photo's or video's, an album's first; null for anything else.
 * A streamed one from its sharp or small preview, never read from its sender for this.
 */
@Composable
internal fun rememberQuotePicture(a: Attach?): ImageBitmap? = when (a) {
    is Attach.Photo -> a.uri?.let { rememberThumbnail(it, 160) }
    is Attach.Video -> a.uri?.let { rememberThumbnail(it, 160) }
    is Attach.File -> if (a.video || isPhotoName(a.name)) a.preview?.let { rememberThumbnail(it, 160) } ?: rememberPreview(a.thumb) else null
    is Attach.Album -> a.tiles.firstOrNull { it.picture }?.let { t -> (t.uri ?: t.preview)?.let { rememberThumbnail(it, 160) } ?: rememberPreview(t.thumb) }
    else -> null
}

/**
 * A sender's small preview of a Lounge or streamed photo or video (a data URL), as a picture; null without one. A
 * chat page's gives only where it is (THUMB_REF), read here as it's drawn: one small row, as the decoding is, so its
 * bubble is its full shape from its first frame instead of growing once it's read.
 */
@Composable
internal fun rememberPreview(thumb: String?): ImageBitmap? {
    val store = (androidx.compose.ui.platform.LocalContext.current.applicationContext as io.github.engineerdilnawaz.landrop.LanDropApp).node.store
    return remember(thumb) {
        val ref = thumb?.takeIf { it.startsWith(io.github.engineerdilnawaz.landrop.core.THUMB_REF) }?.removePrefix(io.github.engineerdilnawaz.landrop.core.THUMB_REF)
        decodePreview(if (ref != null) runCatching { store.thumb(ref) }.getOrNull() else thumb)
    }
}

private fun decodePreview(thumb: String?): ImageBitmap? = thumb?.let { t ->
    runCatching {
        val raw = android.util.Base64.decode(t.substringAfter(','), android.util.Base64.DEFAULT)
        android.graphics.BitmapFactory.decodeByteArray(raw, 0, raw.size)?.asImageBitmap()
    }.getOrNull()
}

/** Secondary words in a bubble: faded in theirs; full white in your own solid one, where any fading drops under 4.5:1. */
private val Color.soft get() = if (this == Color.White) this else copy(alpha = 0.6f)

/** Whether a file's name says it's a photo Android can draw. */
/** A voice note, by its name: this app's recorder's ("Voice 2026-12-19 at 00.18.27.m4a") or the laptops' ("Voice message…"). */
internal fun isVoiceName(name: String) = name.startsWith("Voice message") || Regex("""Voice \d{4}-\d{2}-\d{2} at \d{2}\.\d{2}\.\d{2}\.m4a""").matches(name)

internal fun isPhotoName(name: String) = name.substringAfterLast('.', "").lowercase() in setOf("jpg", "jpeg", "png", "webp", "gif", "heic", "heif", "bmp")

/**
 * What a streamed photo, video or album says at the top of its bubble: just "Stream", as the bubble already shows
 * whose it is; how many of an album, and offline while none of theirs can be read. A Wi-Fi Lounge photo or video still
 * on its sender's device says the same, in every chat alike, and when it's waiting for them to come back. Null for
 * anything not streamed, and for a file's card, which says so in its own line.
 */
fun Attach.streamLabel(mine: Boolean): StreamLabel? = when (this) {
    is Attach.Photo -> streamed.takeIf { it }?.let { if (stopped) StreamLabel("Stream · stopped", StreamState.Stopped) else StreamLabel("Stream") }
    is Attach.Video -> streamed.takeIf { it }?.let { if (stopped) StreamLabel("Stream · stopped", StreamState.Stopped) else StreamLabel("Stream") }
    is Attach.File -> when {
        // Only over its picture: a card says where it is in its own line.
        thumb == null && !(stream != null && isPhotoName(name)) -> null
        held -> when {
            state == FileState.Sending -> StreamLabel("Stream")
            note?.startsWith("waiting") == true -> StreamLabel("Stream · comes when they're back", StreamState.Offline)
            stream == null -> StreamLabel("Stream · offline", StreamState.Offline)
            else -> StreamLabel("Stream")
        }
        streamed && !mine -> when {
            unshared -> StreamLabel("Stream · stopped", StreamState.Stopped)
            stream == null -> StreamLabel("Stream · offline", StreamState.Offline)
            else -> StreamLabel("Stream")
        }
        else -> null
    }
    is Attach.Album -> streams.takeIf { it > 0 && sending == null }?.let { n ->
        val stopped = stoppedStreams
        // Of those here: while the rest arrive it doesn't count up.
        val what = if (n == here) "Stream" else "${n.grouped()} of ${here.grouped()} stream"
        when {
            stopped == n -> StreamLabel("$what · stopped", StreamState.Stopped)
            // Part of it still streams: still green.
            stopped > 0 -> StreamLabel("$what · $stopped stopped")
            !mine && tiles.none { it.streamed && it.stream != null } -> StreamLabel("$what · offline", StreamState.Offline)
            else -> StreamLabel(what)
        }
    }
    else -> null
}

/** Where a stream is: its sender serving it now, out of reach, or stopped by them. Its strip's icon says which by colour. */
enum class StreamState { Live, Offline, Stopped }

/** A stream strip's words and the state they tell. */
data class StreamLabel(val text: String, val state: StreamState = StreamState.Live)

/** A streamed one's strip at the top of its bubble, in the bubble's own colours so it reads over any picture. */
@Composable
fun StreamStrip(stream: StreamLabel, ink: Color, mine: Boolean, modifier: Modifier = Modifier, action: Pair<String, () -> Unit>? = null) =
    Row(modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        val label = stream.text
        // Its icon says the state at a glance: green streaming, grey offline, red stopped by its sender.
        val tone = when (stream.state) {
            StreamState.Stopped -> if (mine) colors.dangerOnBubble else colors.danger
            StreamState.Offline -> if (mine) ink.copy(alpha = 0.6f) else colors.muted
            StreamState.Live -> if (mine) colors.onlineOnBubble else colors.online
        }
        Icon(Ico.Stream, null, Modifier.size(16.dp), tint = tone)
        Spacer(Modifier.width(6.dp))
        // Too long to fit beside its button: it scrolls, so all of it can be read, as the chat's status does.
        Text(label, Modifier.weight(1f).ticker(label), fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = ink, maxLines = 1)
        if (action != null) {
            Spacer(Modifier.width(8.dp))
            Text(
                action.first, Modifier.clip(Pill).background(ink.copy(alpha = 0.14f)).bubbleTap(onClick = action.second).padding(horizontal = 10.dp, vertical = 4.dp),
                fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = ink, maxLines = 1,
            )
        }
    }

/**
 * A stopped stream: softly blurred where it is, so the chat doesn't move and it still reads as what it was. Before
 * Android 12, which can't blur here, faded instead.
 */
@Composable
fun Modifier.stoppedBlur(on: Boolean = true): Modifier {
    // Eased in and out, so a stop or a share again never snaps.
    val amount by androidx.compose.animation.core.animateFloatAsState(if (on) 1f else 0f, tween(300), label = "stopped")
    return if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.S) blur((6 * amount).dp, androidx.compose.ui.draw.BlurredEdgeTreatment.Rectangle)
    else graphicsLayer { alpha = 1f - 0.45f * amount }
}

/**
 * Debug builds only, from Developer mode: each album cell's picture held back a moment after it's read, so how a cell
 * shimmers and its picture replaces it can be watched. Off, and in every other build, nothing waits.
 */
object SlowPictures {
    var on by androidx.compose.runtime.mutableStateOf(false)
    /** Pictures already shown: held back once, the first time, as a real first read would be; never again on scrolling back. */
    private val seen = java.util.Collections.synchronizedSet(HashSet<String>())

    /** Whether the picture `key` names, read, may show: at once, unless this is on and it's its first time. */
    @Composable
    fun shown(key: String): Boolean {
        if (!io.github.engineerdilnawaz.landrop.BuildConfig.DEBUG || !on || key in seen) return true
        return androidx.compose.runtime.produceState(false, key) { kotlinx.coroutines.delay(1500); seen += key; value = true }.value
    }
}
