package io.github.engineerdilnawaz.landrop.ui

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.media.MediaRecorder
import android.os.Build
import android.os.SystemClock
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutLinearInEasing
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.spring
import androidx.compose.foundation.Canvas
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import kotlinx.coroutines.delay
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlin.math.roundToInt

/** Shorter than this is a slip of the thumb, not a voice note. */
private const val SHORTEST_MS = 700L
/** A voice note stops and sends itself at this length. */
private const val LONGEST_MS = 15 * 60_000L

/** One voice note being recorded: AAC in an .m4a, mono, in the cache until it's sent (the chat keeps its own copy). */
internal class VoiceRecorder(private val context: Context) {
    private var recorder: MediaRecorder? = null
    private var file: File? = null
    private var startedAt = 0L

    private var pausedAt = 0L
    val paused get() = pausedAt != 0L
    val elapsed get() = if (recorder == null) 0L else (if (paused) pausedAt else SystemClock.elapsedRealtime()) - startedAt

    /** Holds the recording; [resume] carries on in the same file, the pause left out of its length. */
    fun pause() { if (recorder != null && !paused && runCatching { recorder!!.pause() }.isSuccess) pausedAt = SystemClock.elapsedRealtime() }
    fun resume() { if (paused && runCatching { recorder!!.resume() }.isSuccess) { startedAt += SystemClock.elapsedRealtime() - pausedAt; pausedAt = 0L } }

    fun start(): Boolean {
        val dir = File(context.cacheDir, "voice").apply { mkdirs() }
        // Earlier recordings were copied into their chats long ago; one kept as a draft stays until it's sent or thrown away.
        val kept = Drafts.voice.values.map { it.file }.toSet()
        dir.listFiles()?.filter { it.lastModified() < System.currentTimeMillis() - 3_600_000 && it !in kept }?.forEach { it.delete() }
        val f = File(dir, "Voice " + SimpleDateFormat("yyyy-MM-dd 'at' HH.mm.ss", Locale.US).format(Date()) + ".m4a")
        @Suppress("DEPRECATION")
        val r = if (Build.VERSION.SDK_INT >= 31) MediaRecorder(context) else MediaRecorder()
        return runCatching {
            r.setAudioSource(MediaRecorder.AudioSource.MIC)
            r.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4)
            r.setAudioEncoder(MediaRecorder.AudioEncoder.AAC)
            r.setAudioChannels(1)
            r.setAudioSamplingRate(44_100)
            r.setAudioEncodingBitRate(64_000)
            r.setOutputFile(f.path)
            r.prepare()
            r.start()
            recorder = r; file = f; startedAt = SystemClock.elapsedRealtime(); pausedAt = 0L
        }.onFailure { r.release(); f.delete() }.isSuccess
    }

    /** How loud it is now, 0 to 1, leaning up so speech shows. */
    fun level(): Float = (recorder?.maxAmplitude ?: 0).let { kotlin.math.sqrt(it / 32767f).coerceIn(0f, 1f) }

    /** Done: the file and how long it is, or null when it was too short or didn't record. */
    fun stop(): Pair<File, Long>? {
        val r = recorder ?: return null
        val ms = elapsed
        val ok = runCatching { r.stop() }.isSuccess
        r.release()
        recorder = null
        pausedAt = 0L
        val f = file.also { file = null } ?: return null
        return if (ok && ms >= SHORTEST_MS && f.length() > 0) f to ms else { f.delete(); null }
    }

    fun cancel() {
        recorder?.let { runCatching { it.stop() }; it.release() }
        recorder = null
        file?.delete()
        file = null
    }
}

/** A voice note kept from when its chat was left mid-recording: the file, its length, its loudness as bars. */
data class VoiceDraft(val file: File, val ms: Long, val bars: List<Float>)

/** Let go sooner than this and the mic was tapped: recording carries on hands-free rather than sending. */
private const val TAP_MS = 350L

/** How many bars a kept voice note's waveform has. */
private const val DRAFT_BARS = 36

/** Where a voice note is: not being recorded, held down, or locked to carry on hands-free. */
enum class VoicePhase { Idle, Holding, Locked }

/** A voice note on its way: the recorder, what the bar draws (time, loudness, where the thumb has slid), and its end. */
class VoiceState internal constructor(context: Context, private val onDone: (File, Long) -> Unit, private val onShort: () -> Unit) {
    private val recorder = VoiceRecorder(context)
    var phase by mutableStateOf(VoicePhase.Idle); private set
    var elapsed by mutableLongStateOf(0L); private set
    /** Recent loudness, oldest first, for the bars. */
    val levels = mutableStateListOf<Float>()
    /** All of its loudness, for a kept draft's waveform. */
    private val heard = ArrayList<Float>()
    var slideX by mutableFloatStateOf(0f)
    var slideY by mutableFloatStateOf(0f)
    /** Just locked: the padlock snaps shut and pops before it goes. */
    var justLocked by mutableStateOf(false)
    /** Just thrown away: the bin takes the mic in place of the bar. */
    var binning by mutableStateOf(false)

    fun start(): Boolean {
        if (!recorder.start()) return false
        levels.clear(); heard.clear(); elapsed = 0; slideX = 0f; slideY = 0f; justLocked = false; binning = false
        phase = VoicePhase.Holding
        return true
    }

    fun lock() { if (phase == VoicePhase.Holding) { phase = VoicePhase.Locked; justLocked = true } }

    /** You threw it away (slid off or the bin): gone, with the bin to show it. */
    fun throwAway() { if (phase == VoicePhase.Idle) return; cancel(); binning = true }

    fun tick() {
        elapsed = recorder.elapsed
        levels += recorder.level()
        heard += levels.last()
        if (levels.size > 60) levels.removeAt(0)
        if (elapsed >= LONGEST_MS) send()
    }

    fun send() {
        if (phase == VoicePhase.Idle) return
        phase = VoicePhase.Idle
        recorder.stop()?.let { (f, ms) -> onDone(f, ms) } ?: onShort()
    }

    fun cancel() {
        if (phase == VoicePhase.Idle) return
        phase = VoicePhase.Idle
        recorder.cancel()
    }

    /** Stopped to keep, not sent: what's been recorded so far, if it's long enough to be one. */
    fun keep(): VoiceDraft? {
        if (phase == VoicePhase.Idle) return null
        phase = VoicePhase.Idle
        val (f, ms) = recorder.stop() ?: return null
        // Its loudness in DRAFT_BARS even steps, each the loudest within it.
        val n = heard.size.coerceAtLeast(1)
        val bars = List(DRAFT_BARS) { i -> heard.subList(i * n / DRAFT_BARS, ((i + 1) * n / DRAFT_BARS).coerceAtLeast(i * n / DRAFT_BARS + 1).coerceAtMost(heard.size)).maxOrNull() ?: 0f }
        return VoiceDraft(f, ms, bars)
    }
}

/** A voice note's state for this chat; one being recorded when the chat closes is kept as its draft. */
@Composable
fun rememberVoice(chatId: String, onDone: (File, Long) -> Unit): VoiceState {
    val context = LocalContext.current
    val toaster = LocalToaster.current
    val done by rememberUpdatedState(onDone)
    val voice = remember { VoiceState(context, { f, ms -> done(f, ms) }, { toaster.show("Hold to record, let go to send") }) }
    LaunchedEffect(voice.phase) {
        while (voice.phase != VoicePhase.Idle) { voice.tick(); delay(100) }
    }
    DisposableEffect(voice) { onDispose { voice.keep()?.let { Drafts.voice[chatId] = it } } }
    return voice
}

private fun clock(ms: Long): String = (ms / 1000).let { "%d:%02d".format(it / 60, it % 60) }

/**
 * The mic, where Send is while there's nothing typed: tap to record hands-free, or hold to record and let go to send;
 * slide left to throw it away, slide up to lock it and carry on hands-free. Locked, it's the send button.
 */
@Composable
fun MicButton(voice: VoiceState) {
    val context = LocalContext.current
    val toaster = LocalToaster.current
    val haptics = LocalHapticFeedback.current
    val density = androidx.compose.ui.platform.LocalDensity.current
    val cancelPx = with(density) { 110.dp.toPx() }
    val lockPx = with(density) { 90.dp.toPx() }
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        toaster.show(if (granted) "Now tap the mic to record" else "AirVite needs the microphone to record voice notes", alert = !granted)
    }
    val holding = voice.phase == VoicePhase.Holding
    val locked = voice.phase == VoicePhase.Locked
    val grow by animateFloatAsState(if (holding) 1.25f else 1f, tween(160), label = "mic")
    Box(contentAlignment = Alignment.Center) {
        // Slide up to lock: shown above the mic while it's held, rising with the thumb.
        // In a popup, as the composer clips what's drawn outside it.
        if (holding || voice.justLocked) androidx.compose.ui.window.Popup(
            alignment = Alignment.BottomCenter,
            offset = androidx.compose.ui.unit.IntOffset(0, with(density) { -56.dp.roundToPx() }),
            properties = androidx.compose.ui.window.PopupProperties(focusable = false, clippingEnabled = false),
        ) {
            // Room above for it to rise into.
            Box(Modifier.height(120.dp), contentAlignment = Alignment.BottomCenter) { LockPill(voice, lockPx) }
        }
        // The touch is taken by a box that stays put; only the drawn button inside follows the thumb, so the
        // slide is measured in place and not shortened by the button moving under it.
        Box(
            Modifier.size(44.dp)
                .pointerInput(voice) {
                    awaitEachGesture {
                        val down = awaitFirstDown()
                        // Locked: this is the send button.
                        if (voice.phase == VoicePhase.Locked) { haptics.performHapticFeedback(HapticFeedbackType.Confirm); voice.send(); return@awaitEachGesture }
                        if (ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
                            ask.launch(Manifest.permission.RECORD_AUDIO); return@awaitEachGesture
                        }
                        if (!voice.start()) { toaster.show("Couldn't start recording", alert = true); return@awaitEachGesture }
                        haptics.performHapticFeedback(HapticFeedbackType.LongPress)
                        var upAt = down.uptimeMillis
                        while (true) {
                            val change = awaitPointerEvent().changes.firstOrNull { it.id == down.id } ?: break
                            // From where it went down, the letting-go included: a fast slide can end in that same event.
                            val dx = change.position.x - down.position.x
                            val dy = change.position.y - down.position.y
                            change.consume()
                            if (voice.phase == VoicePhase.Holding) {
                                voice.slideX = dx.coerceAtMost(0f); voice.slideY = dy.coerceAtMost(0f)
                                if (dx < -cancelPx) { voice.throwAway(); haptics.performHapticFeedback(HapticFeedbackType.Reject) }
                                else if (dy < -lockPx) { voice.lock(); haptics.performHapticFeedback(HapticFeedbackType.GestureThresholdActivate) }
                            }
                            if (!change.pressed) { upAt = change.uptimeMillis; break }
                        }
                        // A tap, not a hold: it carries on hands-free, as if locked, with the bin and Send to end it.
                        if (voice.phase == VoicePhase.Holding) { if (upAt - down.uptimeMillis < TAP_MS) voice.lock() else { haptics.performHapticFeedback(HapticFeedbackType.Confirm); voice.send() } }
                    }
                },
            contentAlignment = Alignment.Center,
        ) {
            Box(
                Modifier.matchParentSize().graphicsLayer { scaleX = grow; scaleY = grow; translationX = if (holding) voice.slideX else 0f }
                    .clip(CircleShape).background(colors.accentFill),
            )
            if (locked) Icon(Ico.SendBold, "Send voice note", Modifier.size(20.dp).offset(x = 1.dp), tint = Color.White)
            else Icon(Ico.Mic, "Record a voice note", Modifier.size(22.dp).graphicsLayer { scaleX = grow; scaleY = grow; translationX = if (holding) voice.slideX else 0f }, tint = Color.White)
        }
    }
}

/**
 * Above the mic while it's held: a padlock whose shackle closes as the thumb slides up, a chevron bobbing to say
 * which way. Locked, it fills, snaps shut with a pop, and goes.
 */
@Composable
private fun LockPill(voice: VoiceState, lockPx: Float) {
    val toLock = if (voice.justLocked) 1f else (-voice.slideY / lockPx).coerceIn(0f, 1f)
    val pop = remember { Animatable(1f) }
    val fade = remember { Animatable(1f) }
    // Snaps shut, overshoots and settles, then fades as the bar takes over.
    LaunchedEffect(voice.justLocked) {
        if (!voice.justLocked) { pop.snapTo(1f); fade.snapTo(1f); return@LaunchedEffect }
        pop.animateTo(1.3f, tween(110))
        pop.animateTo(1f, spring(dampingRatio = 0.35f, stiffness = 600f))
        delay(220)
        fade.animateTo(0f, tween(220))
        voice.justLocked = false
    }
    val bob by rememberInfiniteTransition(label = "bob").animateFloat(0f, 1f, infiniteRepeatable(tween(900)), label = "chevron")
    val shut = toLock >= 1f
    val fill = lerp(colors.panel, colors.accentFill, if (shut) 1f else toLock * 0.35f)
    Column(
        Modifier.offset(y = -(toLock * 28).dp).graphicsLayer { scaleX = pop.value; scaleY = pop.value; alpha = fade.value }
            .clip(RoundedCornerShape(24.dp)).background(fill).padding(horizontal = 12.dp, vertical = 12.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Padlock(open = 1f - toLock, tint = if (shut) Color.White else lerp(colors.muted, colors.accent, toLock), Modifier.size(width = 20.dp, height = 24.dp))
        Spacer(Modifier.height(6.dp))
        Icon(
            Ico.ArrowUp, null,
            Modifier.size(14.dp).offset(y = -(bob * 6).dp).graphicsLayer { alpha = (1f - bob) * (1f - toLock) },
            tint = colors.muted,
        )
    }
}

/** A padlock drawn so its shackle can lift: `open` 0 is shut, 1 is lifted clear of the body. */
@Composable
private fun Padlock(open: Float, tint: Color, modifier: Modifier) = Canvas(modifier) {
    val w = size.width
    val h = size.height
    val stroke = w * 0.13f
    val bodyTop = h * 0.46f
    val left = w * 0.26f
    val right = w * 0.74f
    val r = (right - left) / 2
    val arcY = stroke / 2 + r
    val shackle = Path().apply {
        moveTo(left, bodyTop + stroke)
        lineTo(left, arcY)
        arcTo(Rect(left, arcY - r, right, arcY + r), 180f, 180f, false)
        lineTo(right, bodyTop + stroke)
    }
    // It lifts and swings a little open, as a real one does.
    translate(top = -open * h * 0.2f) {
        rotate(open * 14f, pivot = Offset(left, bodyTop)) { drawPath(shackle, tint, style = Stroke(stroke, cap = StrokeCap.Round)) }
    }
    drawRoundRect(tint, Offset(w * 0.08f, bodyTop), Size(w * 0.84f, h - bodyTop), CornerRadius(w * 0.18f))
}

/** A bin: its lid, hinged at the left, opens as `lid` goes to 1. */
@Composable
private fun Bin(lid: Float, tint: Color, modifier: Modifier) = Canvas(modifier) {
    val w = size.width
    val h = size.height
    drawPath(Path().apply {
        moveTo(w * 0.18f, h * 0.34f); lineTo(w * 0.82f, h * 0.34f); lineTo(w * 0.74f, h); lineTo(w * 0.26f, h); close()
    }, tint)
    rotate(-55f * lid, pivot = Offset(w * 0.1f, h * 0.27f)) {
        drawRoundRect(tint, Offset(w * 0.1f, h * 0.2f), Size(w * 0.8f, h * 0.09f), CornerRadius(h * 0.045f))
        drawRoundRect(tint, Offset(w * 0.38f, h * 0.1f), Size(w * 0.24f, h * 0.12f), CornerRadius(h * 0.04f))
    }
}

/**
 * A thrown-away voice note: the bin's lid opens, the mic hops up and drops in, the lid shuts with a buzz, the bin
 * gives a shake and goes.
 */
@Composable
private fun BinAway(onDone: () -> Unit) {
    val t = remember { Animatable(0f) }
    val haptics = LocalHapticFeedback.current
    val done by rememberUpdatedState(onDone)
    LaunchedEffect(Unit) {
        t.animateTo(0.7f, tween(700, easing = LinearEasing))
        haptics.performHapticFeedback(HapticFeedbackType.LongPress)
        t.animateTo(1f, tween(330, easing = LinearEasing))
        done()
    }
    val v = t.value
    fun part(from: Float, to: Float) = ((v - from) / (to - from)).coerceIn(0f, 1f)
    val lid = if (v < 0.55f) FastOutSlowInEasing.transform(part(0f, 0.2f)) else 1f - FastOutSlowInEasing.transform(part(0.55f, 0.7f))
    val hop = FastOutSlowInEasing.transform(part(0f, 0.25f))
    val drop = FastOutLinearInEasing.transform(part(0.25f, 0.55f))
    val micY = -36f * hop + 44f * drop
    val micScale = 1f - 0.45f * drop
    val shake = if (v in 0.7f..0.86f) kotlin.math.sin(part(0.7f, 0.86f) * 3f * 2f * Math.PI.toFloat()) * 8f else 0f
    val out = 1f - part(0.86f, 1f)
    Box(Modifier.padding(start = 10.dp).size(44.dp).graphicsLayer { alpha = out }, contentAlignment = Alignment.Center) {
        // The mic first, so the bin's body hides it once it's in.
        Icon(Ico.Mic, null, Modifier.size(20.dp).offset(y = micY.dp).graphicsLayer { scaleX = micScale; scaleY = micScale }, tint = colors.danger)
        Bin(lid, colors.danger, Modifier.size(24.dp).offset(y = 2.dp).graphicsLayer { rotationZ = shake })
    }
}

/** In place of + and the words while recording: the time and loudness, and how to throw it away. */
@Composable
fun RecordingBar(voice: VoiceState, modifier: Modifier = Modifier) {
    if (voice.binning) {
        Box(modifier.height(44.dp), contentAlignment = Alignment.CenterStart) { BinAway { voice.binning = false } }
        return
    }
    val pulse by rememberInfiniteTransition(label = "rec").animateFloat(1f, 0.25f, infiniteRepeatable(tween(650), RepeatMode.Reverse), label = "dot")
    Row(modifier.height(44.dp), verticalAlignment = Alignment.CenterVertically) {
        if (voice.phase == VoicePhase.Locked) {
            Box(Modifier.size(44.dp).clip(CircleShape).clickable { voice.throwAway() }, contentAlignment = Alignment.Center) {
                Icon(Ico.Trash, "Throw away", tint = colors.danger)
            }
        } else Spacer(Modifier.width(14.dp))
        Box(Modifier.size(10.dp).graphicsLayer { alpha = pulse }.clip(CircleShape).background(colors.danger))
        Spacer(Modifier.width(10.dp))
        Text(clock(voice.elapsed), fontSize = 16.sp, fontWeight = FontWeight.Medium, color = colors.foreground, modifier = Modifier.width(48.dp))
        if (voice.phase == VoicePhase.Locked) {
            // The last few seconds of loudness, newest on the right.
            Row(Modifier.weight(1f).fillMaxHeight().padding(vertical = 10.dp, horizontal = 8.dp), horizontalArrangement = Arrangement.spacedBy(2.dp, Alignment.End), verticalAlignment = Alignment.CenterVertically) {
                voice.levels.takeLast(40).forEach { l ->
                    Box(Modifier.width(3.dp).height((4 + l * 20).dp).clip(CircleShape).background(colors.accent))
                }
            }
        } else {
            SlideToCancel(voice.slideX, Modifier.weight(1f))
        }
    }
}

/**
 * "Slide to cancel": an arrow nudging left to show the way, and a shine sweeping right to left across the words.
 * Both follow the thumb and fade as it nears the end.
 */
@Composable
private fun SlideToCancel(slideX: Float, modifier: Modifier) {
    val loop = rememberInfiniteTransition(label = "cancel")
    val nudge by loop.animateFloat(0f, 1f, infiniteRepeatable(tween(800, easing = FastOutSlowInEasing), RepeatMode.Reverse), label = "nudge")
    val sweep by loop.animateFloat(1f, -1f, infiniteRepeatable(tween(1600, easing = LinearEasing)), label = "shine")
    val fade = (1f + slideX / 300f).coerceIn(0.15f, 1f)
    val base = colors.muted
    val shine = colors.foreground
    Box(modifier, contentAlignment = Alignment.Center) {
        Row(
            Modifier.graphicsLayer { alpha = fade; translationX = slideX * 0.5f },
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(Ico.Back, null, Modifier.size(20.dp).offset(x = -(nudge * 6).dp), tint = base)
            Spacer(Modifier.width(8.dp))
            var width by remember { mutableFloatStateOf(1f) }
            Text(
                "Slide to cancel",
                Modifier.onSizeChanged { width = it.width.toFloat() },
                style = androidx.compose.ui.text.TextStyle(
                    fontSize = 16.sp, fontWeight = FontWeight.Medium,
                    brush = Brush.linearGradient(
                        0f to base, 0.4f to base, 0.5f to shine, 0.6f to base, 1f to base,
                        start = Offset(width * sweep, 0f), end = Offset(width * (sweep + 1f), 0f),
                    ),
                ),
            )
        }
    }
}

/** A recorded voice note's length for its card: whole seconds, at least one. */
fun voiceSeconds(ms: Long): Int = (ms / 1000f).roundToInt().coerceAtLeast(1)

/**
 * Voice notes recorded one after another (the same recorder settings, so the same AAC track) joined into [out] as one,
 * each carrying on where the last ended: their samples copied as they are, nothing re-encoded. False if it couldn't.
 */
internal fun joinVoice(parts: List<File>, out: File): Boolean = runCatching {
    val muxer = android.media.MediaMuxer(out.path, android.media.MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
    try {
        val buffer = java.nio.ByteBuffer.allocate(1 shl 18)
        val info = android.media.MediaCodec.BufferInfo()
        var track = -1
        var offset = 0L
        for (part in parts) {
            val extractor = android.media.MediaExtractor()
            try {
                extractor.setDataSource(part.path)
                val t = (0 until extractor.trackCount).first { extractor.getTrackFormat(it).getString(android.media.MediaFormat.KEY_MIME)?.startsWith("audio/") == true }
                extractor.selectTrack(t)
                if (track < 0) { track = muxer.addTrack(extractor.getTrackFormat(t)); muxer.start() }
                var last = 0L
                while (true) {
                    val size = extractor.readSampleData(buffer, 0)
                    if (size < 0) break
                    val key = extractor.sampleFlags and android.media.MediaExtractor.SAMPLE_FLAG_SYNC != 0
                    info.set(0, size, offset + extractor.sampleTime, if (key) android.media.MediaCodec.BUFFER_FLAG_KEY_FRAME else 0)
                    muxer.writeSampleData(track, buffer, info)
                    last = extractor.sampleTime
                    extractor.advance()
                }
                // The next one starts a frame after this one's last: 1024 samples at 44.1 kHz.
                offset += last + 23_220
            } finally { extractor.release() }
        }
        muxer.stop()
    } finally { muxer.release() }
}.onFailure { out.delete() }.isSuccess
