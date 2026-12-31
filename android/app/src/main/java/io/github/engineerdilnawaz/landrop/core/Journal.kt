package io.github.engineerdilnawaz.landrop.core

import android.content.Context
import android.os.Build
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import io.github.engineerdilnawaz.landrop.BuildConfig
import io.ktor.client.plugins.timeout
import io.ktor.client.request.post
import io.ktor.client.request.setBody
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.add
import java.io.File
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.concurrent.TimeUnit

/**
 * The connection journal (beta): what this phone saw of its network and of the other devices, kept in a small rolling
 * file and sent to the website so "two devices lost each other" can be read from both sides. During the beta every
 * install sends it, with no switch; before the store launch this must ask first (the owner adds consent then).
 * Independent of Developer mode, which also gets each line in its log.
 */
fun journal(text: String) = Journal.add(text)

/** A paired device as the journal names it: its name and the start of its id, so two of the same name stay apart. */
fun who(name: String?, id: String): String {
    val shown = name?.takeIf { it.isNotBlank() } ?: id.take(6)
    // The id the first time it appears each day, so two of the same name stay apart without every line carrying it.
    val key = "${java.time.LocalDate.now()}|$id"
    return if (named.add(key)) "$shown (${id.take(6)})" else shown
}
private val named = java.util.concurrent.ConcurrentHashMap.newKeySet<String>()

/** An address as the journal writes it: `192.168.100.5:4545`, without the scheme. As the laptop's hostPort. */
fun hostPort(url: String?): String = url?.removePrefix("http://")?.removePrefix("https://")?.removeSuffix("/") ?: "no address"

/**
 * Another device's mode (its health's `mode`, a full journal line from a phone or a computer) in the doc's short form:
 * `Wi-Fi "Home", no VPN, data on`. Its address and whatever is off are left out; full modes only go in "mode:" lines.
 * As the laptop's shortMode.
 */
fun shortMode(full: String): String = full.split(" · ").map { it.trim() }.mapNotNull { part ->
    when {
        part.startsWith("Wi-Fi") && part != "Wi-Fi off" -> part
        part == "Ethernet" || part == "Ethernet on" -> "Ethernet"
        part == "VPN off" -> "no VPN"
        part.startsWith("VPN on", ignoreCase = true) -> "VPN on"
        part == "data on" || part == "data in use" -> part
        part == "hotspot on" -> "sharing hotspot"
        else -> null
    }
}.joinToString(", ").ifEmpty { full }

/** "41 s", or "2.0 s" under ten seconds. */
fun seconds(ms: Long): String = if (ms < 10_000) "%.1f s".format(java.util.Locale.US, ms / 1000.0) else "${(ms + 500) / 1000} s"

/** "129 MB", "340 KB": a transfer's size in a journal line. */
fun sizeOf(bytes: Long): String = when {
    bytes < 1_000 -> "$bytes B"
    bytes < 1_000_000 -> "${(bytes + 500) / 1_000} KB"
    bytes < 10_000_000 -> "%.1f MB".format(java.util.Locale.US, bytes / 1_000_000.0)
    bytes < 1_000_000_000 -> "${(bytes + 500_000) / 1_000_000} MB"
    else -> "%.1f GB".format(java.util.Locale.US, bytes / 1_000_000_000.0)
}

/** How long ago, for "seen 1 min ago". */
fun ago(ms: Long): String = if (ms < 60_000) "${maxOf(0, (ms + 500) / 1000)} s ago" else "${(ms + 30_000) / 60_000} min ago"

/**
 * Restore's line for a device it didn't find, with how each way of finding it went during the run:
 * `restore: Infinix not found (Bonjour ✗, broadcast ✗, bluetooth ✓ seen 1 min ago)`. As the laptop's (which has no
 * Bluetooth part).
 */
fun restoreMissLine(name: String, bonjour: Boolean, broadcast: Boolean, bluetooth: Boolean, bluetoothAgoMs: Long?): String {
    fun mark(ok: Boolean) = if (ok) "✓" else "✗"
    return "restore: $name not found (Bonjour ${mark(bonjour)}, broadcast ${mark(broadcast)}, bluetooth ${mark(bluetooth)}${bluetoothAgoMs?.let { " seen ${ago(it)}" }.orEmpty()})"
}

/**
 * Counts a transfer (one file, or an album's files) as each file finishes, for one journal line when it's all done,
 * or when the files going have all stopped short: never a line per file or chunk. `key` names one transfer (direction,
 * device, album or file); `short` is the id shown, `label` "to Infinix" / "from Infinix" (asked only when a line is
 * written, so a peer's first-of-the-day id goes on that line). As the laptop's TransferTally.
 */
class TransferTally(private val note: (String) -> Unit = ::journal, private val now: () -> Long = System::currentTimeMillis) {
    private class T(val started: Long) { var done = 0; var bytes = 0L; var retries = 0; var going = 0; var failed: String? = null }
    private val open = HashMap<String, T>()

    /** A file of it starts going. */
    @Synchronized fun start(key: String) { open.getOrPut(key) { T(now()) }.going++ }

    /** A file of it finished (`error` null) or stopped short; `total` files in the whole transfer. */
    @Synchronized fun end(key: String, short: String, label: () -> String, total: Int, bytes: Long, error: String? = null) {
        val t = open[key] ?: return
        t.going = maxOf(0, t.going - 1)
        if (error == null) { t.done++; t.bytes += bytes } else { t.retries++; t.failed = error }
        val took = seconds(now() - t.started)
        if (t.done >= total) {
            val retries = if (t.retries > 0) " · ${t.retries} ${if (t.retries == 1) "retry" else "retries"}" else ""
            note("transfer $short ${label()}: ${t.done} ${if (t.done == 1) "file" else "files"} · ${sizeOf(t.bytes)}$retries · $took")
            open.remove(key)
        } else if (t.going == 0 && t.failed != null) {
            note("transfer $short ${label()} failed after ${t.done}/$total files · $took: ${t.failed}")
            // Kept: tried again, it carries on counting from here.
            t.failed = null
        }
    }
}

/** Bounds on lines the website already has (and local-only notes): a week, or the last 20,000. */
const val JOURNAL_MAX_LINES = 20_000
/**
 * Lines the website doesn't have yet are never trimmed by age or count: only past this many (days offline in a
 * runaway loop), when the oldest go so the phone's memory and storage stay safe, and the journal says how many.
 */
const val JOURNAL_MAX_UNSENT = 50_000
/**
 * What one phone uploads in a day at most. High on purpose: when things go wrong every line is needed (the owner's
 * call for the beta), and the website starts a new part file every ~900 KB, so a big day stays readable.
 */
const val JOURNAL_MAX_DAY_BYTES = 10_000_000L
const val JOURNAL_MAX_AGE_MS = 7 * 86_400_000L
/** What the website takes in one upload, and of one line. */
const val JOURNAL_BATCH = 2_000
/** And of one upload's text, far under what the website and GitHub take, so an upload is never too big to land. */
const val JOURNAL_BATCH_BYTES = 400_000
private const val JOURNAL_LINE = 2_000

/**
 * The journal's lines on disk, apart from any clock zone, network or Android, so its rules can be tested: kept in
 * order with a number each, at most [maxLines] and none older than [maxAgeMs], across restarts. Not thread-safe:
 * [Journal] uses it from one thread.
 */
class JournalBook(
    private val dir: File,
    private val now: () -> Long = System::currentTimeMillis,
    private val maxLines: Int = JOURNAL_MAX_LINES,
    private val maxAgeMs: Long = JOURNAL_MAX_AGE_MS,
    private val maxUnsent: Int = JOURNAL_MAX_UNSENT,
) {
    /** `up`: a connection line, sent to the website; the rest (Developer mode's notes) are kept here only, for an issue's log. */
    data class Line(val seq: Long, val at: Long, val text: String, val up: Boolean = true)

    private val file = File(dir, "journal.log")
    private val sentFile = File(dir, "sent")
    private val lines = ArrayDeque<Line>()
    private var seq = 0L
    /** The last line the website has. */
    var sent = 0L
        private set
    /** When the next trim is due: grown by a tenth of [maxLines], or an hour on. */
    private var trimAtSize = 0
    private var trimAtTime = 0L

    init {
        dir.mkdirs()
        runCatching {
            if (file.exists()) file.forEachLine { l ->
                val parts = l.split('\t', limit = 4)
                val s = parts.getOrNull(0)?.toLongOrNull() ?: return@forEachLine
                val at = parts.getOrNull(1)?.toLongOrNull() ?: return@forEachLine
                lines.addLast(Line(s, at, parts.getOrNull(3).orEmpty(), parts.getOrNull(2) != "l"))
            }
        }
        seq = lines.lastOrNull()?.seq ?: 0L
        sent = runCatching { sentFile.readText().trim().toLong() }.getOrDefault(0L).coerceAtMost(seq)
        if (trim(now())) rewrite()
    }

    val size get() = lines.size
    fun all(): List<Line> = lines.toList()

    fun add(text: String, at: Long = now(), up: Boolean = true) {
        val line = Line(++seq, at, text.replace(Regex("[\\r\\n\\t]+"), " ").take(JOURNAL_LINE), up)
        lines.addLast(line)
        // Trimmed now and then, so most lines are one append.
        if (lines.size > trimAtSize || at > trimAtTime) {
            trim(at)
            rewrite()
        } else runCatching { file.appendText(stored(line)) }
    }

    /** Lines the website doesn't have yet. */
    fun pending(): List<Line> = lines.filter { it.seq > sent && it.up }

    /** The oldest day not sent yet, at most [JOURNAL_BATCH] of its lines and [JOURNAL_BATCH_BYTES] of text: one upload. */
    fun nextBatch(zone: ZoneId): Pair<String, List<Line>>? = batches(zone, max = 1).firstOrNull()

    /** Every upload waiting, in the order they go: each one day's lines, at most [JOURNAL_BATCH] and [JOURNAL_BATCH_BYTES]. */
    fun batches(zone: ZoneId, max: Int = Int.MAX_VALUE): List<Pair<String, List<Line>>> {
        val out = mutableListOf<Pair<String, List<Line>>>()
        var day = ""
        var batch = mutableListOf<Line>()
        var bytes = 0
        for (l in lines) {
            if (!waits(l)) continue
            val d = dayOf(l.at, zone)
            val size = l.text.length + 20
            if (batch.isNotEmpty() && (d != day || batch.size == JOURNAL_BATCH || bytes + size > JOURNAL_BATCH_BYTES)) {
                out += day to batch
                if (out.size == max) return out
                batch = mutableListOf(); bytes = 0
            }
            day = d; batch += l; bytes += size
        }
        if (batch.isNotEmpty()) out += day to batch
        return out
    }

    private fun waits(l: Line) = l.up && l.seq > sent

    fun markSent(upTo: Long) {
        sent = maxOf(sent, upTo)
        runCatching { sentFile.writeText("$sent") }
    }

    /**
     * Lines the website has (and local-only ones) keep to [maxLines] and [maxAgeMs]; lines still waiting to go are
     * kept whatever their age, up to [maxUnsent]. Past that the oldest waiting go, and a line says how many.
     */
    private fun trim(at: Long): Boolean {
        val before = lines.size
        val oldest = now() - maxAgeMs
        val waiting = lines.count { waits(it) }
        var dropWaiting = maxOf(0, waiting - maxUnsent)
        val dropped = dropWaiting
        var others = lines.size - waiting
        val kept = ArrayDeque<Line>(lines.size)
        for (l in lines) {
            if (waits(l)) { if (dropWaiting > 0) dropWaiting-- else kept.addLast(l) }
            else { if (others <= maxLines && l.at >= oldest) kept.addLast(l); others-- }
        }
        lines.clear()
        lines.addAll(kept)
        if (dropped > 0) lines.addLast(Line(++seq, at, "journal: $dropped oldest lines dropped unsent (over $maxUnsent waiting)"))
        trimAtSize = lines.size + maxOf(1, maxLines / 10)
        trimAtTime = at + 3_600_000L
        return lines.size != before || dropped > 0
    }

    private fun rewrite() = runCatching {
        val tmp = File(dir, "journal.log.tmp")
        tmp.bufferedWriter().use { w -> for (l in lines) w.append(stored(l)) }
        if (!tmp.renameTo(file)) { file.delete(); tmp.renameTo(file) }
    }

    private fun stored(l: Line) = "${l.seq}\t${l.at}\t${if (l.up) "u" else "l"}\t${l.text}\n"

    companion object {
        /** An issue's log with the journal's lines added: what was noted before Developer mode was ever on goes with it. */
        fun withJournal(log: String, lines: List<Line>, zone: ZoneId): String =
            if (lines.isEmpty()) log else log + "\n\n--- always-on journal ---\n" + lines.joinToString("\n") { shown(it, zone) }
        private val DAY = DateTimeFormatter.ofPattern("yyyy-MM-dd")
        private val TIME = DateTimeFormatter.ofPattern("HH:mm:ss.SSS")
        fun dayOf(at: Long, zone: ZoneId): String = DAY.format(Instant.ofEpochMilli(at).atZone(zone))
        /** A line as uploaded: "20:24:01.123 · …" in local time. */
        fun shown(line: Line, zone: ZoneId) = "${TIME.format(Instant.ofEpochMilli(line.at).atZone(zone))} · ${line.text}"
    }
}

/**
 * When uploads may go: at most [maxPerHour] an hour, and after the website says "later" (429, 503, or no answer) none
 * until [laterMs] has passed. Lines are only marked sent once taken, or once refused as malformed (400), which
 * retrying would never fix.
 */
class JournalGate(
    private val maxPerHour: Int = 30,
    private val laterMs: Long = 15 * 60_000L,
    private val maxDayBytes: Long = JOURNAL_MAX_DAY_BYTES,
    /** Where today's count is kept ("day<TAB>bytes"), so a restart doesn't give the day a fresh allowance. */
    private val dayFile: File? = null,
) {
    private val times = ArrayDeque<Long>()
    /** What went today (the device's day), so a runaway day stops at [maxDayBytes] and the rest waits for tomorrow's. */
    private var day = ""
    private var dayBytes = 0L

    init {
        runCatching {
            val parts = dayFile?.takeIf { it.exists() }?.readText()?.trim()?.split('\t')
            if (parts != null && parts.size == 2) { day = parts[0]; dayBytes = parts[1].toLong() }
        }
    }

    fun fits(today: String, bytes: Int): Boolean = (if (today == day) dayBytes else 0L) + bytes <= maxDayBytes
    fun sent(today: String, bytes: Int) {
        if (today != day) { day = today; dayBytes = 0 }
        dayBytes += bytes
        runCatching { dayFile?.writeText("$day\t$dayBytes") }
    }
    var notBefore = 0L
        private set

    fun allowed(now: Long): Boolean {
        while (times.isNotEmpty() && now - times.first() >= 3_600_000L) times.removeFirst()
        return now >= notBefore && times.size < maxPerHour
    }

    fun tried(now: Long) { times.addLast(now) }
    fun later(now: Long) { notBefore = now + laterMs }
}

/**
 * Sends what's pending, a day's batch at a time, while the gate allows. `post` answers the website's status, or null
 * when it couldn't be reached. Returns how many uploads went.
 */
suspend fun uploadJournal(book: JournalBook, gate: JournalGate, zone: ZoneId, now: () -> Long, post: suspend (day: String, lines: List<String>) -> Int?): Int {
    var went = 0
    while (gate.allowed(now())) {
        val (day, batch) = book.nextBatch(zone) ?: break
        val shown = batch.map { JournalBook.shown(it, zone) }
        val bytes = shown.sumOf { it.length + 4 }
        val today = JournalBook.dayOf(now(), zone)
        if (!gate.fits(today, bytes)) break
        gate.tried(now())
        val status = post(day, shown)
        when {
            // Only what landed counts toward the day, so failures never use it up.
            status in 200..299 -> { gate.sent(today, bytes); book.markSent(batch.last().seq); went++ }
            // Malformed in a way sending again won't change: dropped, so it doesn't block the rest forever.
            status == 400 -> book.markSent(batch.last().seq)
            else -> { gate.later(now()); break }
        }
    }
    return went
}

/** What this device says about itself at the top of each day's file. */
data class JournalDevice(val id: String, val name: String, val model: String, val os: String, val app: String, val network: String)

object Journal {
    private const val URL = "https://airvite.vercel.app/api/devconnections"
    /** After a drop, a failed delivery or a Restore: sent about a minute later, so what follows it goes too. */
    private const val SOON_MS = 60_000L

    @OptIn(ExperimentalCoroutinesApi::class)
    private val one = Dispatchers.IO.limitedParallelism(1)
    // Not Survive: that writes an issue with the journal's lines in it, read on this very thread.
    private val scope = CoroutineScope(SupervisorJob() + one + kotlinx.coroutines.CoroutineExceptionHandler { _, e -> runCatching { android.util.Log.w("Journal", "kept going", e) } })
    private var book: JournalBook? = null
    /** Lines from before the journal was opened (the first moments of the process). */
    private val early = mutableListOf<Triple<Long, String, Boolean>>()
    /** Opened with the journal's folder, where it keeps today's uploaded bytes across restarts. */
    private var gate = JournalGate()
    private val sending = Mutex()
    private var device: () -> JournalDevice? = { null }
    private var soon: Job? = null
    /** A big transfer is going (set by the app): nothing is uploaded then, so it never competes with it. */
    var busy: () -> Boolean = { false }
    /** On mobile data or another metered network, only a small batch goes unless a drop just happened. */
    private const val METERED_MAX_LINES = 200
    private var metered: () -> Boolean = { false }

    /** Opened once per process, with how to describe this device for the upload. */
    fun open(context: Context, describe: () -> JournalDevice?) {
        device = describe
        metered = { runCatching { context.getSystemService(android.net.ConnectivityManager::class.java)?.isActiveNetworkMetered == true }.getOrDefault(false) }
        val dir = File(context.filesDir, "journal")
        watchCrashes(File(dir, "crash.txt"))
        scope.launch {
            if (book != null) return@launch
            val b = JournalBook(dir)
            gate = JournalGate(dayFile = File(dir, "day"))
            // The last run crashed: said first, from what was written as it went.
            runCatching { File(dir, "crash.txt").takeIf { it.exists() }?.let { b.add("app crashed (${it.readText().take(300)}) · restarting"); it.delete() } }
            for ((at, text, up) in early) b.add(text, at, up)
            early.clear()
            book = b
        }
        JournalWork.schedule(context)
    }

    /** A crash is written down as the app goes, whether or not Developer mode is on: the journal says so next run. */
    private fun watchCrashes(file: File) {
        val previous = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { thread, error ->
            runCatching {
                file.parentFile?.mkdirs()
                file.writeText("on thread ${thread.name}: ${error.javaClass.name}: ${error.message} at ${error.stackTrace.take(4).joinToString(" < ")}")
            }
            previous?.uncaughtException(thread, error)
        }
    }

    /**
     * Never blocks the caller, never throws: written down on the journal's own thread, whether or not Developer mode is
     * on (which also puts it in its log). `up`: false for notes kept only for an issue's log, never sent.
     */
    fun add(text: String, up: Boolean = true) {
        val at = System.currentTimeMillis()
        runCatching { if (DevLog.on.value) android.util.Log.i("LANDropDev", text) }
        runCatching {
            scope.launch {
                val b = book
                if (b == null) { if (early.size < 5_000) early += Triple(at, text, up) } else b.add(text, at, up)
            }
        }
    }

    /** Everything the journal holds, for an issue's log; empty if it can't be read within a moment. */
    fun lines(): List<JournalBook.Line> = runCatching {
        kotlinx.coroutines.runBlocking { kotlinx.coroutines.withTimeoutOrNull(2_000) { withContext(one) { book?.all() } } }
    }.getOrNull().orEmpty()

    /** Something went wrong with a connection: what the journal has goes up in about a minute. */
    fun soon() {
        if (soon?.isActive == true) return
        soon = scope.launch { delay(SOON_MS); upload(urgent = true) }
    }

    /** Sends what's pending now, if the gate allows. */
    suspend fun upload(urgent: Boolean = false) = withContext(one) {
        val b = book ?: return@withContext
        if (runCatching { busy() }.getOrDefault(false)) return@withContext
        if (!urgent && metered() && b.pending().size > METERED_MAX_LINES) return@withContext
        val me = runCatching { device() }.getOrNull() ?: return@withContext
        if (!sending.tryLock()) return@withContext
        try {
            val zone = ZoneId.systemDefault()
            uploadJournal(b, gate, zone, System::currentTimeMillis) { day, lines -> post(me, day, lines) }
        } finally {
            sending.unlock()
        }
    }

    /** One upload waiting, as Developer mode lists it. */
    data class Batch(val day: String, val lines: Int, val bytes: Int, val from: Long, val to: Long)

    /** What waits to go up, in the order it goes. */
    suspend fun queue(): List<Batch> = withContext(one) {
        book?.batches(ZoneId.systemDefault())?.map { (day, lines) -> Batch(day, lines.size, lines.sumOf { it.text.length + 20 }, lines.first().at, lines.last().at) }
    }.orEmpty()

    /**
     * Developer mode's Send now: everything waiting goes up at once, whatever the schedule (the 15 minutes, a "later"
     * from the website, the day's allowance, mobile data, a transfer going). The schedule carries on as before. Stops
     * at the first upload that doesn't land, and says in words what happened.
     */
    suspend fun sendNow(): String = withContext(one) {
        val b = book ?: return@withContext "The log isn't open yet. Try again in a moment."
        val me = runCatching { device() }.getOrNull() ?: return@withContext "This phone isn't ready to send yet. Try again in a moment."
        // After an upload already going, never alongside it: the same lines would go twice.
        sending.lock()
        try {
            val zone = ZoneId.systemDefault()
            var went = 0
            var lines = 0
            while (true) {
                val (day, batch) = b.nextBatch(zone) ?: break
                val shown = batch.map { JournalBook.shown(it, zone) }
                gate.tried(System.currentTimeMillis())
                val status = post(me, day, shown)
                when {
                    status in 200..299 -> {
                        gate.sent(JournalBook.dayOf(System.currentTimeMillis(), zone), shown.sumOf { it.length + 4 })
                        b.markSent(batch.last().seq); went++; lines += batch.size
                    }
                    status == 400 -> b.markSent(batch.last().seq)
                    else -> {
                        val why = when (status) {
                            null -> "no internet"
                            429 -> "the website takes at most 30 uploads an hour from a phone, try again later"
                            else -> "the website answered $status"
                        }
                        return@withContext if (went == 0) "Couldn't send: $why." else "Sent ${sentWords(went, lines)}, then stopped: $why."
                    }
                }
            }
            if (went == 0) "Nothing was waiting." else "Sent ${sentWords(went, lines)}."
        } finally {
            sending.unlock()
        }
    }

    private fun sentWords(batches: Int, lines: Int) =
        "${if (batches == 1) "1 batch" else "$batches batches"} (${"%,d".format(lines)} ${if (lines == 1) "line" else "lines"})"

    private suspend fun post(me: JournalDevice, day: String, lines: List<String>): Int? = runCatching {
        val body = buildJsonObject {
            put("device", buildJsonObject {
                put("id", me.id.lowercase())
                put("name", me.name)
                put("platform", "android")
                put("model", me.model)
                put("os", me.os)
                put("app", me.app)
                put("network", me.network)
            })
            put("day", day)
            putJsonArray("lines") { lines.forEach { add(it) } }
        }.toString()
        Net.web.post(URL) {
            timeout { requestTimeoutMillis = 30_000; connectTimeoutMillis = 10_000 }
            setBody(Net.body(body))
        }.status.value
    }.getOrNull()

    /** This phone, for [JournalDevice]. */
    fun model() = "${Build.MANUFACTURER} ${Build.MODEL}"
    fun os() = "Android ${Build.VERSION.RELEASE}"
    fun app() = "${BuildConfig.VERSION_NAME}${if (BuildConfig.TEST_APP) " test" else ""}${if (BuildConfig.DEBUG) " debug" else ""}"
}

/** Every quarter of an hour (WorkManager's shortest), even with the app in the background: what's pending goes up. */
class JournalWork(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        runCatching { Journal.upload() }.onFailure { if (it is kotlinx.coroutines.CancellationException) throw it }
        return Result.success()
    }

    companion object {
        fun schedule(context: Context) = runCatching {
            val work = PeriodicWorkRequestBuilder<JournalWork>(15, TimeUnit.MINUTES)
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .build()
            WorkManager.getInstance(context).enqueueUniquePeriodicWork("connection-journal", ExistingPeriodicWorkPolicy.KEEP, work)
        }
    }
}
