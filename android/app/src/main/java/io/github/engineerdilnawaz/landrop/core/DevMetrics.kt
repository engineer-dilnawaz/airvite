package io.github.engineerdilnawaz.landrop.core

import android.os.Debug
import android.os.SystemClock
import android.system.Os
import android.system.OsConstants
import android.view.Window
import androidx.metrics.performance.JankStats
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.withContext
import java.io.File

/**
 * The performance monitor's live numbers, for its card (DevMonitor): read only while [track] runs, that is while the
 * card is shown; otherwise nothing is collected and the calls from the app return at once.
 */
object DevMetrics {
    private val _shown = MutableStateFlow(false)
    /** Whether the monitor card is on: its own switch in Settings, apart from Developer mode's issue button. */
    val shown: StateFlow<Boolean> = _shown
    fun show(on: Boolean) { _shown.value = on }

    /** One second's numbers: frames (from JankStats; janky ones since shown), memory and CPU (the process's own; CPU of every core together, so 100 is all busy), GCs since shown, and the open chat's pages. */
    data class Snapshot(
        val fps: Int, val frameMs: Float, val worstFrameMs: Float, val janky: Int,
        val memoryMb: Int, val cpuPercent: Int, val cores: Int, val gcs: Long,
        /** How long the card has been showing, in seconds: GCs are judged per minute of it. */
        val seconds: Int,
        /** The open chat's rows held in memory (messages, and the notes and days between them); null with no chat open. */
        val rows: Int?,
        /** The last and slowest chat page read since shown (ChatSource.load); null before the first. */
        val pageMs: Long?, val worstPageMs: Long?,
    )

    private val _now = MutableStateFlow<Snapshot?>(null)
    /** The latest second's numbers, once a second while tracking; null otherwise. */
    val now: StateFlow<Snapshot?> = _now

    @Volatile private var tracking = false
    @Volatile private var rows: Int? = null
    @Volatile private var pageMs: Long? = null
    @Volatile private var worstPageMs: Long? = null

    // Frames since the last second, from JankStats' own thread.
    private val lock = Any()
    private var frames = 0
    private var frameNanos = 0L
    private var worstFrameNanos = 0L
    private var janky = 0

    private class Frames(val count: Int, val nanos: Long, val worstNanos: Long, val janky: Int)

    /** This second's frames, and the janky ones since shown; the next second's start from none. */
    private fun takeFrames(): Frames = synchronized(lock) {
        Frames(frames, frameNanos, worstFrameNanos, janky).also { frames = 0; frameNanos = 0; worstFrameNanos = 0 }
    }

    /** The open chat's rows held, or null as it closes. */
    fun chat(rows: Int?) {
        if (!tracking) return
        this.rows = rows
    }

    /** A chat page was read in `ms`. */
    fun pageLoaded(ms: Long) {
        if (!tracking) return
        pageMs = ms
        worstPageMs = maxOf(worstPageMs ?: 0L, ms)
    }

    /** Collects until cancelled: frames on `window`, and once a second the rest. Called on the main thread. */
    suspend fun track(window: Window) {
        val jank = JankStats.createAndTrack(window) { frame ->
            synchronized(lock) {
                frames++
                frameNanos += frame.frameDurationUiNanos
                worstFrameNanos = maxOf(worstFrameNanos, frame.frameDurationUiNanos)
                if (frame.isJank) janky++
            }
        }
        tracking = true
        try {
            withContext(Dispatchers.Default) {
                val ticksPerSecond = Os.sysconf(OsConstants._SC_CLK_TCK)
                val cores = Runtime.getRuntime().availableProcessors()
                val gcsBefore = gcCount()
                var cpuWas = cpuTicks()
                var wallWas = SystemClock.elapsedRealtime()
                val shownAt = wallWas
                var memoryMb = memoryMb()
                var second = 0
                while (true) {
                    delay(1_000)
                    val cpu = cpuTicks()
                    val wall = SystemClock.elapsedRealtime()
                    val elapsedMs = (wall - wallWas).coerceAtLeast(1)
                    // The process's CPU time over the wall time that passed, on every core together.
                    val cpuPercent = ((cpu - cpuWas) * 1_000 * 100 / ticksPerSecond / elapsedMs / cores).toInt()
                    cpuWas = cpu
                    wallWas = wall
                    // Reading memory takes a while: every other second is enough.
                    if (++second % 2 == 0) memoryMb = memoryMb()
                    val f = takeFrames()
                    _now.value = Snapshot(
                        fps = (f.count * 1_000L / elapsedMs).toInt(), frameMs = if (f.count == 0) 0f else f.nanos / f.count / 1e6f, worstFrameMs = f.worstNanos / 1e6f,
                        janky = f.janky, memoryMb = memoryMb, cpuPercent = cpuPercent, cores = cores, gcs = gcCount() - gcsBefore,
                        seconds = ((wall - shownAt) / 1_000).toInt(),
                        rows = rows, pageMs = pageMs, worstPageMs = worstPageMs,
                    )
                }
            }
        } finally {
            jank.isTrackingEnabled = false
            tracking = false
            synchronized(lock) { frames = 0; frameNanos = 0; worstFrameNanos = 0; janky = 0 }
            rows = null; pageMs = null; worstPageMs = null
            _now.value = null
        }
    }

    /** The process's CPU time so far, user and system, in clock ticks: fields 14 and 15 of /proc/self/stat. */
    private fun cpuTicks(): Long {
        val stat = File("/proc/self/stat").readText()
        // Its name, in brackets, may hold spaces: the fields are counted from after it, where field 3 is.
        val fields = stat.substring(stat.lastIndexOf(')') + 2).split(' ')
        return fields[14 - 3].toLong() + fields[15 - 3].toLong()
    }

    private fun memoryMb(): Int = Debug.MemoryInfo().also(Debug::getMemoryInfo).totalPss / 1024

    private fun gcCount(): Long = Debug.getRuntimeStat("art.gc.gc-count")?.toLongOrNull() ?: 0L
}
