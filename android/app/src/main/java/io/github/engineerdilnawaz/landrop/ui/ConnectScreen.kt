package io.github.engineerdilnawaz.landrop.ui

import io.github.engineerdilnawaz.landrop.core.copyText
import android.Manifest
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.camera.core.FocusMeteringAction
import androidx.camera.core.ImageAnalysis
import androidx.camera.view.PreviewView
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import android.graphics.Bitmap
import android.graphics.Matrix
import android.graphics.RectF
import androidx.camera.core.ImageProxy
import androidx.camera.view.CameraController
import androidx.camera.view.LifecycleCameraController
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.foundation.Image
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.asAndroidPath
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import kotlinx.coroutines.delay
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.graphics.drawscope.withTransform
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.sin
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathFillType
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.google.zxing.BarcodeFormat
import com.google.zxing.EncodeHintType
import com.google.zxing.qrcode.QRCodeWriter
import com.google.zxing.qrcode.decoder.ErrorCorrectionLevel
import io.github.engineerdilnawaz.landrop.core.Node
import io.github.engineerdilnawaz.landrop.core.PeerError
import io.github.engineerdilnawaz.landrop.core.decodeQr
import io.github.engineerdilnawaz.landrop.core.decodeQrPixels
import io.github.engineerdilnawaz.landrop.core.isGuestInvite
import io.github.engineerdilnawaz.landrop.core.isShareLink
import io.github.engineerdilnawaz.landrop.core.landropAddress
import io.github.engineerdilnawaz.landrop.core.pairChatId
import java.io.File
import java.util.concurrent.Executors
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * Connecting by QR code, both ways. My code shows this phone's code and address for another device to scan; Scan reads
 * another's code with the camera (or from a picture in the gallery), shows who it is, then pairs (or opens the chat when
 * they're already paired).
 */
@Composable
fun ConnectScreen(node: Node, go: Go, start: String = "code") {
    val toaster = LocalToaster.current
    var part by rememberSaveable { mutableStateOf(start) }

    fun found(id: String) {
        go.back()
        if (node.store.paired().any { it.id == id && !it.unpaired }) return go.chat(pairChatId(id))
        // The pairing sheet takes it from here, over whichever screen is open.
        node.scope.launch {
            try {
                node.pairing.start(id)
            } catch (e: PeerError) {
                toaster.show(e.message ?: "Pairing didn’t start", alert = true)
            }
        }
    }

    Column(Modifier.fillMaxSize().background(colors.panel)) {
        Header("Connect", back = { go.back() })
        Tabs(listOf(TabItem("code", "My code", icon = Ico.Grid), TabItem("scan", "Scan", icon = Ico.Scan)), part, Modifier.padding(start = 8.dp, end = 8.dp, bottom = 8.dp)) { part = it }
        Box(Modifier.weight(1f).fillMaxWidth().navigationBarsPadding().swipeTabs(listOf("code", "scan"), part) { part = it }) {
            if (part == "code") MyCode(node) else ScanCode(node, ::found)
        }
    }
}

/** This phone's code on a card with its face, name and address, and one wide button to share the address. */
@Composable
private fun MyCode(node: Node) {
    val toaster = LocalToaster.current
    val context = LocalContext.current
    val wifi = remember { node.address() }
    // Giving out a hotspot while on a Wi-Fi: devices on the hotspot need its own address, so both codes are offered.
    val hotspot = remember { node.hotspotUrl() }
    var onHotspot by remember { mutableStateOf(false) }
    val url = if (onHotspot && hotspot != null) hotspot else wifi
    val name = query(node, "") { node.selfName() }
    var copied by rememberCopied()
    fun copy() {
        copyText(context, url ?: return, "AirVite address")
        copied = true
        toaster.show("Address copied")
    }
    if (url == null) {
        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            EmptyState(EmptyKind.Devices, "Not on a Wi-Fi", "Join a Wi-Fi and this phone’s code shows here, for another device to scan.")
        }
        return
    }
    // A short window (the bubble, or with the mobile data notice up) scrolls the whole tab; a tall one keeps Share address
    // at the bottom, after the words, never over them.
    BoxWithConstraints(Modifier.fillMaxSize()) {
    Column(
        Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).heightIn(min = maxHeight).padding(horizontal = 16.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Spacer(Modifier.height(4.dp))
        if (hotspot != null) {
            HotspotSwitch(onHotspot) { onHotspot = it }
            Spacer(Modifier.height(10.dp))
        }
        Column(
            Modifier.fillMaxWidth().clip(Squircle(32.dp)).background(colors.field).padding(start = 20.dp, end = 20.dp, top = 28.dp, bottom = 20.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            // Always dark on white, the way every camera reads a code best, in either theme.
            Box(Modifier.size(260.dp).clip(Squircle(28.dp)).background(Color.White).padding(12.dp)) {
                QrCode(url, Modifier.fillMaxSize())
            }
            Spacer(Modifier.height(20.dp))
            Text(name, fontSize = 20.sp, fontWeight = FontWeight.Bold, color = colors.foreground, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Spacer(Modifier.height(6.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                Pulse(10.dp)
                Spacer(Modifier.width(6.dp))
                Text(if (onHotspot && hotspot != null) "Visible on this phone’s hotspot" else "Visible on this Wi-Fi", fontSize = 13.5.sp, color = colors.accent)
            }
            Spacer(Modifier.height(20.dp))
            Row(
                Modifier.fillMaxWidth().height(48.dp).clip(Pill).background(colors.panel).clickable(onClick = ::copy).padding(start = 18.dp, end = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(url, Modifier.weight(1f), fontSize = 15.sp, color = colors.foreground, maxLines = 1, overflow = TextOverflow.Ellipsis)
                IconButton(onClick = ::copy) { CopyTick(copied, 20.dp, colors.foreground) }
            }
        }
        Spacer(Modifier.height(10.dp))
        // The code as a picture: kept in the Gallery, or sent to someone to scan later.
        val scope = rememberCoroutineScope()
        val accent = colors.accentFill
        fun picture(then: suspend (File) -> Unit) = scope.launch {
            val file = withContext(Dispatchers.IO) { runCatching { codePicture(context, url, name, accent) }.getOrNull() }
            if (file == null) toaster.show("Couldn’t make the picture", alert = true) else then(file)
        }
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            CodeAction(Ico.Download, "Save to Gallery", Modifier.weight(1f)) {
                picture { file ->
                    val saved = saveToGallery(context, Uri.fromFile(file).toString(), file.name, video = false)
                    toaster.show(if (saved) "Saved to Gallery" else "Couldn’t save to Gallery", alert = !saved)
                }
            }
            CodeAction(Ico.Share, "Share code", Modifier.weight(1f)) {
                picture { file ->
                    runCatching {
                        val shared = androidx.core.content.FileProvider.getUriForFile(context, "${context.packageName}.files", file)
                        val send = Intent(Intent.ACTION_SEND).setType("image/png").putExtra(Intent.EXTRA_STREAM, shared).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                        context.startActivity(Intent.createChooser(send, "Share this phone’s code"))
                    }.onFailure { toaster.show("Couldn’t share the code", alert = true) }
                }
            }
        }
        Spacer(Modifier.height(14.dp))
        Text("Another device scans this code, or types the address in AirVite’s Join with a link.", Modifier.fillMaxWidth().padding(horizontal = 4.dp), fontSize = 13.5.sp, color = colors.muted)
        Spacer(Modifier.weight(1f).heightIn(min = 14.dp))
        Row(
            Modifier.padding(bottom = 12.dp).fillMaxWidth().height(54.dp).clip(Pill).background(colors.accentFill).clickable {
                copy()
                context.startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, url), "Share this phone’s address"))
            },
            horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(Ico.Share, null, Modifier.size(20.dp), tint = Color.White)
            Spacer(Modifier.width(10.dp))
            Text("Share address", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = Color.White)
        }
    }
    }
}

/**
 * A phone on a Wi-Fi that also gives out a hotspot: which network's code shows, as the Mac's join window offers.
 * Devices on the hotspot can reach this phone only at its hotspot address.
 */
@Composable
internal fun HotspotSwitch(onHotspot: Boolean, onChange: (Boolean) -> Unit) {
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        FilterChip("Your Wi-Fi", !onHotspot) { onChange(false) }
        FilterChip("This phone’s hotspot", onHotspot) { onChange(true) }
    }
}

/** A small action under the code card: its icon and words on a field pill. */
@Composable
internal fun CodeAction(icon: androidx.compose.ui.graphics.vector.ImageVector, text: String, modifier: Modifier, onClick: () -> Unit) {
    Row(
        modifier.height(44.dp).clip(Pill).background(colors.field).clickable(onClick = onClick).padding(horizontal = 12.dp),
        horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(icon, null, Modifier.size(18.dp), tint = colors.foreground)
        Spacer(Modifier.width(8.dp))
        Text(text, fontSize = 14.sp, fontWeight = FontWeight.Medium, color = colors.foreground, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

/**
 * This phone's code as a picture, drawn the way [QrCode] draws it, with its name underneath, on white so any camera
 * reads it. Written as a PNG in the cache's share folder, for the Gallery or the share sheet. Off the main thread.
 */
internal fun codePicture(context: android.content.Context, url: String, name: String, accent: Color): File {
    val matrix = QRCodeWriter().encode(url, BarcodeFormat.QR_CODE, 0, 0, mapOf(EncodeHintType.MARGIN to 0, EncodeHintType.ERROR_CORRECTION to ErrorCorrectionLevel.H))
    val n = matrix.width
    val width = 1080
    val cell = width.toFloat() / (n + 8)
    val height = (width + cell * 7).toInt()
    val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
    val canvas = android.graphics.Canvas(bitmap)
    canvas.drawColor(android.graphics.Color.WHITE)
    val ink = android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG).apply { color = QrInk.toArgb() }
    val tint = android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG).apply { color = accent.toArgb() }
    // Four modules of white all round.
    fun x(c: Float) = (c + 4) * cell
    val eyes = listOf(0 to 0, 0 to n - 7, n - 7 to 0)
    fun inEye(r: Int, c: Int) = eyes.any { (er, ec) -> r in er until er + 7 && c in ec until ec + 7 }
    val hole = (n * 0.11f).toInt() * 2 + 1
    val start = (n - hole) / 2f
    fun inHole(r: Int, c: Int) = r >= start - 0.5f && r < start + hole + 0.5f && c >= start - 0.5f && c < start + hole + 0.5f
    for (r in 0 until n) for (c in 0 until n) {
        if (matrix[c, r] && !inEye(r, c) && !inHole(r, c)) canvas.drawCircle(x(c + 0.5f), x(r + 0.5f), 0.42f * cell, ink)
    }
    val ring = android.graphics.Paint(tint).apply { style = android.graphics.Paint.Style.STROKE; strokeWidth = cell }
    for ((er, ec) in eyes) {
        canvas.drawRoundRect(RectF(x(ec + 0.5f), x(er + 0.5f), x(ec + 6.5f), x(er + 6.5f)), 1.8f * cell, 1.8f * cell, ring)
        canvas.drawRoundRect(RectF(x(ec + 2f), x(er + 2f), x(ec + 5f), x(er + 5f)), 0.9f * cell, 0.9f * cell, tint)
    }
    // AirVite's mark in the middle, as on screen.
    val side = (hole - 1) * cell
    val origin = x(start + 0.5f)
    canvas.drawRoundRect(RectF(origin, origin, origin + side, origin + side), side / 4, side / 4, tint)
    canvas.save()
    canvas.translate(origin, origin)
    canvas.scale(side / 24, side / 24)
    for ((d, width) in markStrokes) {
        val line = android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG).apply {
            color = android.graphics.Color.WHITE; style = android.graphics.Paint.Style.STROKE; strokeWidth = width
            strokeCap = android.graphics.Paint.Cap.ROUND; strokeJoin = android.graphics.Paint.Join.ROUND
        }
        canvas.drawPath(PathParser().parsePathString(d).toPath().asAndroidPath(), line)
    }
    canvas.restore()
    // The name under the code, cut short to fit.
    val words = android.text.TextPaint(android.graphics.Paint.ANTI_ALIAS_FLAG).apply {
        color = QrInk.toArgb(); textSize = cell * 3f; typeface = android.graphics.Typeface.DEFAULT_BOLD; textAlign = android.graphics.Paint.Align.CENTER
    }
    val shown = android.text.TextUtils.ellipsize(name, words, width - cell * 8, android.text.TextUtils.TruncateAt.END).toString()
    canvas.drawText(shown, width / 2f, x(n.toFloat()) + cell * 6f, words)
    val dir = File(File(context.cacheDir, "share"), "code").apply { mkdirs() }
    val file = File(dir, "${name.replace(Regex("[\\\\/:*?\"<>|]"), "").ifBlank { "AirVite" }} AirVite code.png")
    file.outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    bitmap.recycle()
    return file
}

/** Where the scanning square sits in a camera box of [w] by [h]: 70% of the shorter side, centred, [lift] above middle. */
private fun finderRect(w: Float, h: Float, lift: Float): Rect {
    val side = minOf(w, h) * 0.7f
    val left = (w - side) / 2
    val top = (h - side) / 2 - lift
    return Rect(left, top, left + side, top + side)
}

/** Who a scanned code belongs to, once it has answered: shown on the result sheet before anything happens. */
private data class Scanned(val id: String, val name: String, val seed: String, val host: String)

/**
 * The QR code in a picture from the gallery, read off the main thread, with the picture to hold on screen. Big photos
 * are read at most 1600 pixels a side, which keeps a code sharp and the phone quick. Null text when none was found.
 */
private suspend fun qrInPicture(context: android.content.Context, uri: Uri): Pair<String?, Bitmap?> = withContext(Dispatchers.IO) {
    runCatching {
        val source = android.graphics.ImageDecoder.createSource(context.contentResolver, uri)
        val bitmap = android.graphics.ImageDecoder.decodeBitmap(source) { decoder, info, _ ->
            decoder.allocator = android.graphics.ImageDecoder.ALLOCATOR_SOFTWARE
            val side = maxOf(info.size.width, info.size.height)
            if (side > 1600) decoder.setTargetSize(info.size.width * 1600 / side, info.size.height * 1600 / side)
        }
        val pixels = IntArray(bitmap.width * bitmap.height).also { bitmap.getPixels(it, 0, bitmap.width, 0, 0, bitmap.width, bitmap.height) }
        decodeQrPixels(pixels, bitmap.width, bitmap.height) to bitmap
    }.getOrDefault(null to null)
}

/**
 * The camera, filling the page, reading QR codes inside the square only, or a picture picked from the gallery. A
 * LANDrop's code is captured first: the picture holds still with the square lit, then it connects and a sheet shows
 * who it is, to pair or chat with or not. Anything else is said so and it goes on.
 */
@Composable
private fun ScanCode(node: Node, onFound: (String) -> Unit) {
    val context = LocalContext.current
    val toaster = LocalToaster.current
    val scope = rememberCoroutineScope()
    var granted by remember { mutableStateOf(ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) }
    var asked by remember { mutableStateOf(false) }
    // Bumped on every refusal, so the button below is worked out again even when nothing else changed.
    var refusals by remember { mutableIntStateOf(0) }
    var settingsSheet by remember { mutableStateOf(false) }
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted = it; asked = true; if (!it) refusals++ }
    LaunchedEffect(Unit) { if (!granted) ask.launch(Manifest.permission.CAMERA) }
    var fromSettings by remember { mutableStateOf(false) }
    // Back from the app's settings with the camera allowed: the picture starts without another tap. Set to "Ask every
    // time" there, Android still says no until asked, so it's asked once.
    LifecycleResumeEffect(Unit) {
        granted = ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED
        if (fromSettings && !granted) runCatching { ask.launch(Manifest.permission.CAMERA) }
        fromSettings = false
        onPauseOrDispose {}
    }
    fun openSettings() {
        fromSettings = true
        runCatching { context.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", context.packageName, null))) }
    }
    if (settingsSheet) Sheet(
        onDismiss = { settingsSheet = false }, title = "Allow the camera",
        subtitle = "Scanning needs the camera, and Android won't ask again. Turn it on in AirVite's settings, under Permissions.",
    ) {
        Column(Modifier.padding(horizontal = 24.dp, vertical = 12.dp)) {
            BigButton("Open Settings") { settingsSheet = false; openSettings() }
            Spacer(Modifier.height(10.dp))
            BigButton("Cancel", secondary = true) { settingsSheet = false }
        }
    }

    // The held picture while a captured code is being joined; null while the camera is live.
    var still by remember { mutableStateOf<ImageBitmap?>(null) }
    var captured by remember { mutableStateOf(false) }
    // A picture from the gallery is shown whole rather than filling the box like the camera's.
    var fromGallery by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf<String?>(null) }
    var problem by remember { mutableStateOf<String?>(null) }
    var result by remember { mutableStateOf<Scanned?>(null) }
    // The camera reads a code many times a second: the same one is tried again only after a pause.
    var last by remember { mutableStateOf("" to 0L) }
    // A guest invite caught: its link, picture and whether it came from the gallery, while asked whether to pair instead.
    var invite by remember { mutableStateOf<Triple<String, Bitmap?, Boolean>?>(null) }

    // Without the camera the pill over the picture isn't there, and a picture from the gallery is answered once, so
    // either says it in the app's toast instead; the live camera keeps it on its pill while it goes on looking.
    fun fail(message: String, picked: Boolean = false) {
        if (!granted || picked) {
            problem = null
            toaster.show(message, alert = true)
        } else problem = message
    }

    fun resume() {
        result = null
        still = null
        fromGallery = false
        captured = false
        // The camera may still be on the same code: a moment's grace before it's caught again.
        last = last.first to System.currentTimeMillis()
    }

    fun join(address: String, picture: Bitmap?, picked: Boolean) {
        problem = null
        if (picked) toaster.show("AirVite code found")
        captured = true
        fromGallery = picked
        still = picture?.asImageBitmap()
        scope.launch {
            // A beat to see what was caught before it connects.
            delay(700)
            val host = address.substringAfter("://")
            busy = host
            val id = withContext(Dispatchers.IO) { runCatching { node.addByAddress(address) }.getOrNull() }
            busy = null
            when (id) {
                null -> fail("No AirVite answered at $host", picked)
                node.store.identity.id -> fail("That’s this phone’s own code", picked)
                else -> {
                    val seen = node.peers.here.value[id]
                    result = Scanned(id, seen?.name ?: host, seen?.face ?: id, host)
                    return@launch
                }
            }
            // Didn't work: back to the live picture to try again.
            resume()
        }
    }

    fun read(text: String, picture: Bitmap?, picked: Boolean = false) {
        val now = System.currentTimeMillis()
        if (captured || (!picked && text == last.first && now - last.second < 3_000)) return
        last = text to now
        // A share link is for a browser: it opens there, as it would from the camera app.
        if (isShareLink(text)) {
            val opened = runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, android.net.Uri.parse(text.trim())).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }.isSuccess
            if (!opened) fail("No browser to open that share link", picked)
            return
        }
        // A guest invite is a browser’s way in: held, with a way to pair with the device that made it instead.
        if (isGuestInvite(text)) {
            problem = null
            captured = true
            invite = Triple(text, picture, picked)
            return
        }
        val address = landropAddress(text) ?: return fail("That’s not an AirVite code", picked)
        join(address, picture, picked)
    }

    val gallery = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
        if (uri == null || captured) return@rememberLauncherForActivityResult
        scope.launch {
            val (text, picture) = qrInPicture(context, uri)
            if (text == null) fail("No QR code in that picture", picked = true) else read(text, picture, picked = true)
        }
    }

    invite?.let { (text, picture, picked) ->
        fun cancel() { invite = null; resume() }
        Sheet(onDismiss = ::cancel, title = "That’s a guest invite", subtitle = "It’s for a browser. You can pair with the device that made it instead.") {
            Column(Modifier.padding(horizontal = 24.dp, vertical = 12.dp)) {
                BigButton("Pair instead") {
                    invite = null
                    captured = false
                    // The invite's link starts with its maker's own address, the same one its join code carries.
                    landropAddress(text)?.let { join(it, picture, picked) } ?: resume()
                }
                Spacer(Modifier.height(10.dp))
                BigButton("Cancel", secondary = true, onClick = ::cancel)
            }
        }
    }

    result?.let { found ->
        val paired = node.store.paired().any { it.id == found.id && !it.unpaired }
        Sheet(onDismiss = ::resume) {
            Column(Modifier.fillMaxWidth().padding(start = 24.dp, end = 24.dp, bottom = 12.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                Avatar(found.name, found.seed, 80.dp, deviceId = found.id)
                Spacer(Modifier.height(14.dp))
                Text(found.name, fontSize = 20.sp, fontWeight = FontWeight.Bold, color = colors.foreground, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Spacer(Modifier.height(4.dp))
                Text(if (paired) "Paired · ${found.host}" else found.host, fontSize = 14.sp, color = colors.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Spacer(Modifier.height(24.dp))
                BigButton(if (paired) "Chat now" else "Pair") { result = null; onFound(found.id) }
                Spacer(Modifier.height(10.dp))
                BigButton("Cancel", secondary = true, onClick = ::resume)
            }
        }
    }

    // In a short window the tab scrolls, and the camera keeps room enough to scan rather than squeezing to nothing.
    BoxWithConstraints(Modifier.fillMaxSize()) {
    Column(
        Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).heightIn(min = maxOf(maxHeight, 460.dp))
            .padding(start = 16.dp, end = 16.dp, bottom = 12.dp),
    ) {
        Box(Modifier.weight(1f).fillMaxWidth().clip(Squircle(32.dp)).background(if (granted || still != null) Color.Black else colors.field), contentAlignment = Alignment.Center) {
            if (granted || still != null) {
                val lift = with(LocalDensity.current) { 24.dp.toPx() }
                // The camera's picture is on screen: only then does the line sweep, so it never scans a blank square.
                var cameraOn by remember { mutableStateOf(false) }
                if (granted) CameraScanner(lift, paused = captured, onCode = { text, picture -> read(text, picture) }, onStreaming = { cameraOn = it }, modifier = Modifier.fillMaxSize())
                still?.let { Image(it, null, Modifier.fillMaxSize().background(Color.Black), contentScale = if (fromGallery) ContentScale.Fit else ContentScale.Crop) }
                if (!fromGallery) Viewfinder(Modifier.fillMaxSize(), lift, captured, sweeping = cameraOn)
                // What's happening, on a dark pill over the picture so it reads on anything the camera sees.
                Row(
                    Modifier.align(Alignment.BottomCenter).padding(20.dp).clip(Pill).background(Color.Black.copy(alpha = 0.6f)).padding(horizontal = 18.dp, vertical = 11.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    when {
                        busy != null -> {
                            CircularProgressIndicator(Modifier.size(16.dp), color = Color.White, strokeWidth = 2.dp)
                            Spacer(Modifier.width(10.dp))
                            Text("Connecting to $busy…", fontSize = 14.sp, color = Color.White)
                        }
                        captured -> {
                            Icon(Ico.Tick, null, Modifier.size(16.dp), tint = Color.White)
                            Spacer(Modifier.width(8.dp))
                            Text("Code captured", fontSize = 14.sp, color = Color.White)
                        }
                        problem != null -> {
                            Icon(Ico.Danger, null, Modifier.size(16.dp), tint = Color(0xFFFCA5A5))
                            Spacer(Modifier.width(8.dp))
                            Text(problem.orEmpty(), fontSize = 14.sp, color = Color.White)
                        }
                        else -> Text("Fit the QR code inside the square", fontSize = 14.sp, color = Color.White)
                    }
                }
            } else {
                Column(Modifier.padding(32.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                    Box(Modifier.size(96.dp).clip(CircleShape).background(colors.chipOn), contentAlignment = Alignment.Center) {
                        Icon(Ico.Camera, null, Modifier.size(42.dp), tint = colors.chipOnInk)
                    }
                    Spacer(Modifier.height(20.dp))
                    Text("Scan with the camera", fontSize = 18.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground)
                    Spacer(Modifier.height(8.dp))
                    Text("AirVite uses it only while this page is open, to read the other device’s code.", fontSize = 14.sp, color = colors.muted, textAlign = TextAlign.Center)
                    Spacer(Modifier.height(20.dp))
                    // Asked once and turned down: Android won't ask again, so the way on is the app's settings.
                    fun blocked() = asked && (context as? android.app.Activity)?.let { !ActivityCompat.shouldShowRequestPermissionRationale(it, Manifest.permission.CAMERA) } != false
                    key(refusals) {
                        FilledAction(if (blocked()) "Open settings" else "Allow camera") {
                            if (blocked()) settingsSheet = true else ask.launch(Manifest.permission.CAMERA)
                        }
                    }
                }
            }
        }
        Spacer(Modifier.height(14.dp))
        Text(
            "Scan the code on a laptop or phone running AirVite. Both need to be on the same Wi-Fi.",
            Modifier.fillMaxWidth().padding(horizontal = 16.dp), fontSize = 13.5.sp, color = colors.muted, textAlign = TextAlign.Center,
        )
        Spacer(Modifier.height(14.dp))
        // A screenshot of the code, sent over or saved earlier, reads just as well as the camera.
        BigButton("Scan from Gallery", enabled = !captured, secondary = true) {
            runCatching { gallery.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) }
                .onFailure { toaster.show("Couldn’t open the gallery", alert = true) }
        }
    }
    }
}

/**
 * The scanning frame: the picture dimmed outside a rounded square, white rounded corners on it, and a soft accent line
 * sweeping through while it looks. On capture the corners turn accent and draw in, and the square flashes once.
 */
@Composable
private fun Viewfinder(modifier: Modifier, lift: Float, captured: Boolean, sweeping: Boolean) {
    val accent = colors.accent
    val transition = rememberInfiniteTransition(label = "sweep")
    // One turn down and back up. Where the line is and which way its glow trails both come from this one value, so
    // they never disagree: the line eases to a stop at each end, and the glow shrinks to nothing there and grows
    // back on the other side, never jumping across.
    val phase by transition.animateFloat(0f, 1f, infiniteRepeatable(tween(4400, easing = LinearEasing), RepeatMode.Restart), label = "line")
    val snap by animateFloatAsState(if (captured) 1f else 0f, spring(dampingRatio = 0.55f, stiffness = Spring.StiffnessMediumLow), label = "snap")
    val flash = remember { Animatable(0f) }
    LaunchedEffect(captured) {
        if (captured) { flash.snapTo(0.55f); flash.animateTo(0f, tween(450)) }
    }
    val corner = lerp(Color.White, accent, snap.coerceIn(0f, 1f))
    Canvas(modifier) {
        val full = finderRect(size.width, size.height, lift)
        // Captured: the square closes in a little on the code.
        val inset = full.width * 0.04f * snap
        val box = Rect(full.left + inset, full.top + inset, full.right - inset, full.bottom - inset)
        val r = 28.dp.toPx()
        drawPath(
            Path().apply {
                fillType = PathFillType.EvenOdd
                addRect(Rect(Offset.Zero, size))
                addRoundRect(RoundRect(full, CornerRadius(r)))
            },
            Color.Black.copy(alpha = 0.45f + 0.15f * snap),
        )
        if (flash.value > 0f) drawRoundRect(Color.White.copy(alpha = flash.value), full.topLeft, full.size, CornerRadius(r))
        val arm = 40.dp.toPx()
        for ((cx, cy, dx, dy) in listOf(
            listOf(box.left, box.top, 1f, 1f), listOf(box.right, box.top, -1f, 1f),
            listOf(box.left, box.bottom, 1f, -1f), listOf(box.right, box.bottom, -1f, -1f),
        )) {
            drawPath(
                Path().apply {
                    moveTo(cx, cy + dy * arm)
                    lineTo(cx, cy + dy * r)
                    quadraticTo(cx, cy, cx + dx * r, cy)
                    lineTo(cx + dx * arm, cy)
                },
                corner, style = Stroke(5.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round),
            )
        }
        if (!captured && sweeping) {
            val pad = 18.dp.toPx()
            val turn = phase * 2 * PI.toFloat()
            val y = full.top + pad + (full.height - 2 * pad) * (1 - cos(turn)) / 2
            // Above the line while it goes down, below while it goes up, longer the faster the line moves.
            val glow = 40.dp.toPx() * sin(turn)
            if (abs(glow) > 0.5f) drawRect(
                Brush.verticalGradient(listOf(Color.Transparent, accent.copy(alpha = 0.3f)), startY = y - glow, endY = y),
                Offset(full.left + pad, minOf(y, y - glow)), Size(full.width - 2 * pad, abs(glow)),
            )
            drawLine(accent, Offset(full.left + pad, y), Offset(full.right - pad, y), 2.5.dp.toPx(), StrokeCap.Round)
        }
    }
}

/**
 * The back camera's picture. Each frame's brightness goes to the QR reader off the main thread, cropped to the
 * scanning square: CameraX maps the frame onto this view, so the square on screen is exactly what's read. A code
 * found comes with the picture as it was then; while [paused], frames are skipped. A tap focuses on that spot, and
 * reading goes on throughout, so a code that was blurry is caught as soon as it's sharp.
 */
@Composable
private fun CameraScanner(lift: Float, paused: Boolean, onCode: (String, Bitmap?) -> Unit, onStreaming: (Boolean) -> Unit, modifier: Modifier) {
    val context = LocalContext.current
    val owner = LocalLifecycleOwner.current
    val latest by rememberUpdatedState(onCode)
    val hold by rememberUpdatedState(paused)
    // Drawn as part of the page (a TextureView), not a separate surface behind it: the rounded box clips it like
    // anything else, where some phones (Samsung on Android 17) showed a separate surface as a black square.
    val view = remember {
        PreviewView(context).apply {
            scaleType = PreviewView.ScaleType.FILL_CENTER
            implementationMode = PreviewView.ImplementationMode.COMPATIBLE
        }
    }
    // A soft grey shimmer until the camera's first picture is on screen.
    var streaming by remember { mutableStateOf(false) }
    val told by rememberUpdatedState(onStreaming)
    LaunchedEffect(streaming) { told(streaming) }
    var camera by remember { mutableStateOf<LifecycleCameraController?>(null) }
    // Where the last tap was, shown as a soft dot that fades while the camera focuses there.
    var tapped by remember { mutableStateOf<androidx.compose.ui.geometry.Offset?>(null) }
    var taps by remember { mutableIntStateOf(0) }
    val tapFade = remember { androidx.compose.animation.core.Animatable(0f) }
    LaunchedEffect(taps) { if (tapped != null) { tapFade.snapTo(1f); tapFade.animateTo(0f, androidx.compose.animation.core.tween(900)) } }
    DisposableEffect(owner) {
        val stream = androidx.lifecycle.Observer<PreviewView.StreamState> { streaming = it == PreviewView.StreamState.STREAMING }
        view.previewStreamState.observe(owner, stream)
        val reader = Executors.newSingleThreadExecutor()
        val main = ContextCompat.getMainExecutor(context)
        val controller = LifecycleCameraController(context)
        controller.imageAnalysisBackpressureStrategy = ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST
        controller.setEnabledUseCases(CameraController.IMAGE_ANALYSIS)
        controller.setImageAnalysisAnalyzer(reader, object : ImageAnalysis.Analyzer {
            // From the camera sensor's coordinates to this view's, kept up to date by CameraX. It's the sensor's,
            // not the frame's: a phone's sensor is far bigger than the 640x480 frame read here.
            @Volatile var toView: Matrix? = null
            override fun getTargetCoordinateSystem() = ImageAnalysis.COORDINATE_SYSTEM_VIEW_REFERENCED
            override fun updateTransform(matrix: Matrix?) { toView = matrix }
            override fun analyze(image: ImageProxy) {
                image.use {
                    // This view back to the sensor, then the sensor on to this frame's own pixels.
                    val toFrame = Matrix().takeIf { m -> !hold && toView?.invert(m) == true && view.width > 0 } ?: return
                    toFrame.postConcat(image.imageInfo.sensorToBufferTransformMatrix)
                    val square = finderRect(view.width.toFloat(), view.height.toFloat(), lift)
                    val area = RectF(square.left, square.top, square.right, square.bottom).also(toFrame::mapRect)
                    val left = area.left.toInt().coerceIn(0, image.width - 1)
                    val top = area.top.toInt().coerceIn(0, image.height - 1)
                    val right = area.right.toInt().coerceIn(left + 1, image.width)
                    val bottom = area.bottom.toInt().coerceIn(top + 1, image.height)
                    val plane = image.planes[0]
                    val bytes = ByteArray(plane.buffer.remaining()).also { b -> plane.buffer.get(b) }
                    val text = decodeQr(bytes, plane.rowStride, right - left, image.height, left, top, bottom - top) ?: return
                    main.execute { latest(text, view.bitmap) }
                }
            }
        })
        // A camera that won't start leaves the shimmer showing rather than taking the app down.
        runCatching {
            controller.bindToLifecycle(owner)
            view.controller = controller
            camera = controller
        }
        onDispose {
            camera = null
            view.previewStreamState.removeObserver(stream)
            controller.unbind()
            view.controller = null
            reader.shutdown()
        }
    }
    Box(modifier, contentAlignment = Alignment.Center) {
        AndroidView({ view }, Modifier.fillMaxSize())
        // Over the picture, so the tap is ours: focus and exposure move to that spot.
        Box(
            Modifier.fillMaxSize().pointerInput(Unit) {
                detectTapGestures { at ->
                    runCatching {
                        val point = view.meteringPointFactory.createPoint(at.x, at.y)
                        camera?.cameraControl?.startFocusAndMetering(FocusMeteringAction.Builder(point, FocusMeteringAction.FLAG_AF or FocusMeteringAction.FLAG_AE).build())
                        tapped = at
                        taps++
                    }
                }
            },
        ) {
            tapped?.let { at ->
                val r = with(LocalDensity.current) { 28.dp.toPx() }
                androidx.compose.foundation.Canvas(Modifier.fillMaxSize()) { drawCircle(Color.White.copy(alpha = 0.35f * tapFade.value), r, at) }
            }
        }
        if (!streaming) {
            val shimmer by rememberInfiniteTransition(label = "starting")
                .animateFloat(-1f, 2f, infiniteRepeatable(tween(1400, easing = LinearEasing)), label = "shimmer")
            Canvas(Modifier.fillMaxSize()) {
                drawRect(Color(0xFF1C1C1E))
                val x = size.width * shimmer
                drawRect(Brush.linearGradient(listOf(Color.Transparent, Color.White.copy(alpha = 0.08f), Color.Transparent), start = Offset(x - size.width / 2, 0f), end = Offset(x + size.width / 2, size.height)))
            }
        }
    }
}

/** The SVG paths of AirVite's mark (the A, the V and the A's Wi-Fi arc) and their stroke widths, on a 24-unit square. */
private val markStrokes = listOf(
    "M4.5 17.4L8.5 6.6L12.5 17.4" to 2.1f,
    "M11.5 6.6L15.5 17.4L19.5 6.6" to 2.1f,
    "M6.4 13.9Q8.5 12 10.6 13.9" to 1.4f,
)

/** How the code appears, as the laptops' .qr-reveal: quick out of the centre, settling softly. */
private val QrReveal = CubicBezierEasing(0.33f, 1f, 0.68f, 1f)

/** The whole reveal, whatever the code's size. */
private const val QrRevealMs = 420

/**
 * The join code the way the laptops draw it: round near-black dots that ripple in from the centre, rounded corner eyes
 * and AirVite's mark in the middle in the accent. The ripple is one soft-edged circle growing over a single path of all
 * the dots, so every frame costs the same however dense the code. Error correction H leaves room for the mark, which covers far less
 * than the 30% it can recover. With animations off, it's simply there.
 */
@Composable
internal fun QrCode(text: String, modifier: Modifier) {
    val accent = colors.accentFill
    val matrix = remember(text) {
        QRCodeWriter().encode(text, BarcodeFormat.QR_CODE, 0, 0, mapOf(EncodeHintType.MARGIN to 0, EncodeHintType.ERROR_CORRECTION to ErrorCorrectionLevel.H))
    }
    val n = matrix.width
    val eyes = listOf(0 to 0, 0 to n - 7, n - 7 to 0)
    fun inEye(r: Int, c: Int) = eyes.any { (er, ec) -> r in er until er + 7 && c in ec until ec + 7 }
    // An odd-sized clear square in the centre for the mark.
    val hole = (n * 0.11f).toInt() * 2 + 1
    val start = (n - hole) / 2f
    fun inHole(r: Int, c: Int) = r >= start - 0.5f && r < start + hole + 0.5f && c >= start - 0.5f && c < start + hole + 0.5f
    // Every dot in one path, in module units with the two-module margin, built once per code.
    val dots = remember(text) {
        Path().apply {
            for (r in 0 until n) for (c in 0 until n) {
                if (matrix[c, r] && !inEye(r, c) && !inHole(r, c)) addOval(Rect(Offset(c + 2.5f, r + 2.5f), 0.42f))
            }
        }
    }
    val clock = remember(text) { Animatable(0f) }
    LaunchedEffect(text) { clock.animateTo(1f, tween(QrRevealMs, easing = QrReveal)) }
    val mark = remember { markStrokes.map { (d, width) -> PathParser().parsePathString(d).toPath() to width } }

    // The whole code settles in on the layer (no redraw for that); only the dots' mask moves in the draw.
    Canvas(modifier.graphicsLayer {
        val t = clock.value
        alpha = (t / 0.7f).coerceAtMost(1f)
        scaleX = 0.94f + 0.06f * t
        scaleY = scaleX
    }) {
        // The code plus two modules of white all round, as the laptops' viewBox has.
        val cell = size.minDimension / (n + 4)
        fun at(r: Float, c: Float) = Offset((c + 2) * cell, (r + 2) * cell)
        val t = clock.value
        withTransform({ scale(cell, cell, Offset.Zero) }) {
            if (t >= 1f) drawPath(dots, QrInk)
            else {
                // Solid ink out to 75% of the circle, fading to nothing at its edge; at the end it covers every corner.
                val centre = Offset(n / 2f + 2, n / 2f + 2)
                val radius = (t * (n * 0.71f + 1) / 0.75f).coerceAtLeast(0.01f)
                drawPath(dots, Brush.radialGradient(0f to QrInk, 0.75f to QrInk, 1f to Color.Transparent, center = centre, radius = radius))
            }
        }
        for ((er, ec) in eyes) {
            drawRoundRect(accent, at(er + 0.5f, ec + 0.5f), Size(6 * cell, 6 * cell), CornerRadius(1.8f * cell), style = Stroke(cell))
            drawRoundRect(accent, at(er + 2f, ec + 2f), Size(3 * cell, 3 * cell), CornerRadius(0.9f * cell))
        }
        val side = (hole - 1) * cell
        val origin = at(start + 0.5f, start + 0.5f)
        drawRoundRect(accent, origin, Size(side, side), CornerRadius(side / 4))
        withTransform({ translate(origin.x, origin.y); scale(side / 24, side / 24, Offset.Zero) }) {
            for ((path, width) in mark) drawPath(path, Color.White, style = Stroke(width, cap = StrokeCap.Round, join = StrokeJoin.Round))
        }
    }
}

/** The code's dots: near-black, which every camera reads; only the eyes and the mark carry the accent. */
private val QrInk = Color(0xFF111317)
