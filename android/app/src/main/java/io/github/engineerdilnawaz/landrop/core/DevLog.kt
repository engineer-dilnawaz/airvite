package io.github.engineerdilnawaz.landrop.core

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.ConnectivityManager
import android.net.LinkProperties
import android.net.Network
import android.net.NetworkCapabilities
import android.os.Build
import android.util.Base64
import android.util.Log
import io.github.engineerdilnawaz.landrop.BuildConfig
import io.ktor.client.plugins.timeout
import io.ktor.client.request.get
import io.ktor.client.request.post
import io.ktor.client.request.setBody
import io.ktor.client.statement.bodyAsText
import io.ktor.client.statement.readRawBytes
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.put
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import java.io.File
import java.util.UUID

/** Where Developer mode's issues go: the website's store, which only the owner can read back. */
private const val TAG = "LANDropDev"
/** A screenshot name that's a path in the repo rather than a file on this phone. */
const val REMOTE = "repo:"
/** The website's function that commits issues to GitHub: it holds the token, so phones need none. */
private const val ISSUES_URL = "https://airvite.vercel.app/api/devissue"
/** How much log each issue keeps: the end of it, where the trouble is. */
private const val LOG_KEEP = 400_000
/**
 * The most log.txt may be as sent, in bytes: the website takes files up to 1,200,000 characters of base64 (900,000
 * bytes). LOG_KEEP counts characters, and a busy phone's log (a Samsung's, its names and emoji) came out bigger in
 * bytes, so the website refused the issue as not looking right, again on every try.
 */
private const val LOG_MAX_BYTES = 850_000
/**
 * What one issue's files may add up to. The website takes 4.5 MB a request and each file goes as base64, a third
 * bigger, so this leaves room for that and the log.
 */
private const val ISSUE_MAX_BYTES = 3_200_000L
/** A screen recording's most, after it's shrunk. The website takes a little more, for base64. */
const val VIDEO_MAX_BYTES = 2_000_000L

/** One problem written down in Developer mode: a title, what happened point by point, screenshots and the log then. */
@Serializable
data class DevIssue(
    val id: String, val title: String, val points: List<String>, val shots: List<String>, val at: Long,
    val uploaded: Boolean = false,
    /** Its folder in the GitHub repo, once it's been uploaded. */
    val folder: String? = null,
    /** The phone it was written on, for issues read back from the repo; null for this phone's own. */
    val device: String? = null,
    /** What the owner marked it in the repo once looked at ("fixed", "partly" or "closed"), in which release, and how. */
    val status: String? = null,
    val fixedIn: String? = null,
    val fixNote: String? = null,
    /** Its screen recording, if it has one: a file on this phone, or a [REMOTE] path in the repo. */
    val video: String? = null,
    /** "Android", "Mac" or "Windows", for issues read back from the repo; null for this phone's own. */
    val platform: String? = null,
    /** Filed by a guest in a browser through this phone: their words and pictures only, sent whether or not Developer mode is on. */
    val guest: Boolean = false,
)

/**
 * The few words an issue's fix is shown with: "Fixed · next release", "Fixed · v0.2.19", "Partly fixed", "Closed".
 * Null when it hasn't been marked, or is marked something this version doesn't know.
 */
fun fixLabel(status: String?, fixedIn: String?): String? = when (status) {
    "fixed" -> {
        val release = fixedIn?.replace("(not out yet)", "")?.trim().orEmpty()
        if (release.isEmpty()) "Fixed" else "Fixed · $release"
    }
    "partly" -> "Partly fixed"
    "closed" -> "Closed"
    else -> null
}

/** What each issue's folder says about it, so any phone reading the repo can list it. */
@Serializable
private data class DevIssueFile(
    val id: String, val title: String, val points: List<String>, val shots: Int, val at: Long, val device: String, val android: String, val version: String,
    /** The screen recording's size in bytes, 0 when there's none. */
    val video: Long = 0,
    /** The device's LANDrop name, for telling whose issue it is; `device` is its model. */
    val name: String? = null,
    /** Set by AirVite Test (-PtestApp, the beta). */
    val test: Boolean? = null,
)

/**
 * Developer mode, for testing on a real phone: while it's on, this app's own log is kept in a file (with notes of every
 * network change and screen opened), a crash is written down before the app goes, and issues written with the floating
 * button are kept with the log of that moment and uploaded to a GitHub repo as they're saved. Off, nothing is recorded
 * and the files on the phone are deleted; what's in GitHub stays.
 */
object DevLog {
    /** The first two lines of an issue's log.txt (version, device, id, since when; the network and port now), set by the app. */
    var header: (onSince: Long?) -> String = { "" }
    /** When Developer mode was turned on this run. */
    private var onSince: Long? = null
    /** This phone's LANDrop name, set by the app: each issue carries it, so the developer can filter by device. */
    var name: () -> String? = { null }
    private lateinit var dir: File
    private var logcat: Process? = null
    private var watcher: ConnectivityManager.NetworkCallback? = null
    private var crashes: Thread.UncaughtExceptionHandler? = null
    private val _issues = MutableStateFlow<List<DevIssue>>(emptyList())
    val issues: StateFlow<List<DevIssue>> = _issues
    private val _on = MutableStateFlow(false)
    val on: StateFlow<Boolean> = _on
    /** The issue uploading now, and what stopped the last upload. */
    private val _uploading = MutableStateFlow<String?>(null)
    val uploading: StateFlow<String?> = _uploading
    private val _problem = MutableStateFlow<String?>(null)
    val problem: StateFlow<String?> = _problem
    private val uploads = CoroutineScope(SupervisorJob() + Dispatchers.IO + Survive)
    private val busy = Mutex()
    /** Every issue in the repo, from every phone, as last read. */
    private val _shared = MutableStateFlow<List<DevIssue>>(emptyList())
    val shared: StateFlow<List<DevIssue>> = _shared
    /** A folder's web address on GitHub: LANDrop's repo, on the branch kept for issues. */
    fun webLink(folder: String) = "https://github.com/engineer-dilnawaz/airvite/tree/dev-issues/$folder"

    private val issuesFile get() = File(dir, "issues.json")
    fun shot(name: String) = File(dir, "shots/$name")
    fun video(name: String) = File(dir, "videos/$name")
    private fun logOf(id: String) = File(dir, "logs/$id.log")

    @Synchronized
    fun start(context: Context) {
        dir = File(context.filesDir, "devlog").apply { mkdirs() }
        if (_on.value) return
        _on.value = true
        onSince = System.currentTimeMillis()
        Journal.add("Developer mode turned on", up = false)
        File(dir, "shots").mkdirs()
        File(dir, "logs").mkdirs()
        _issues.value = runCatching { wire.decodeFromString(ListSerializer(DevIssue.serializer()), issuesFile.readText()) }.getOrDefault(emptyList())
        val sessions = File(dir, "sessions").apply { mkdirs() }
        // The last three runs are kept: the one before this may have ended in the crash being looked into.
        sessions.listFiles()?.sortedByDescending { it.name }?.drop(2)?.forEach { it.deleteRecursively() }
        val session = File(sessions, "${System.currentTimeMillis()}").apply { mkdirs() }
        logcat = runCatching {
            ProcessBuilder("logcat", "-v", "threadtime", "--pid", "${android.os.Process.myPid()}", "-f", File(session, "log").path, "-r", "2048", "-n", "2")
                .redirectErrorStream(true).start()
        }.onFailure { Log.w(TAG, "No log recorder", it) }.getOrNull()
        crashedBefore()
        watchCrashes()
        watchNetwork(context)
        uploadPending()
        Log.i(TAG, "Developer mode on: ${BuildConfig.VERSION_NAME} on ${Build.MANUFACTURER} ${Build.MODEL}, Android ${Build.VERSION.RELEASE}")
    }

    /** Off: recording stops and everything it kept is deleted, issues not yet sent among them. */
    @Synchronized
    fun stop(context: Context) {
        if (!::dir.isInitialized) dir = File(context.filesDir, "devlog")
        _on.value = false
        logcat?.destroy()
        logcat = null
        watcher?.let { runCatching { context.getSystemService(ConnectivityManager::class.java).unregisterNetworkCallback(it) } }
        watcher = null
        crashes?.let { Thread.setDefaultUncaughtExceptionHandler(it) }
        crashes = null
        dir.deleteRecursively()
        _issues.value = emptyList()
    }

    /** Errors already written up this run, by their first lines: the same one again isn't repeated. */
    private val recoveredSeen = java.util.concurrent.ConcurrentHashMap.newKeySet<String>()

    /** An error the app caught and carried on from: with Developer mode on, it becomes an issue, once per kind a run. */
    fun recovered(error: Throwable) {
        if (!_on.value) return
        val stack = Log.getStackTraceString(error).lines()
        if (!recoveredSeen.add(stack.take(3).joinToString("|"))) return
        val id = UUID.randomUUID().toString()
        logOf(id).writeText(JournalBook.withJournal(logNow(), Journal.lines(), java.time.ZoneId.systemDefault()) + "\n\n--- recovered from ---\n" + stack.joinToString("\n"))
        add(DevIssue(id, "Recovered: ${stack.firstOrNull()?.take(110) ?: "unknown"}", listOf("Caught by the app, which kept running") + stack.take(8).map { it.trim() }, emptyList(), System.currentTimeMillis()))
        uploadPending()
    }

    /**
     * A note, for things the code doesn't log on its own (screens opened): kept always in the journal (here only, never
     * uploaded), so an issue written later carries it even if Developer mode was off then; in this log too while it's on.
     */
    fun note(text: String) = Journal.add(text, up = false)

    /** Before the app goes, what crashed it is written down, as the recorder may not get to it. */
    private fun watchCrashes() {
        val previous = Thread.getDefaultUncaughtExceptionHandler()
        crashes = previous
        Thread.setDefaultUncaughtExceptionHandler { thread, error ->
            runCatching { File(dir, "crash.txt").writeText("${System.currentTimeMillis()}\non thread ${thread.name}\n${Log.getStackTraceString(error)}") }
            previous?.uncaughtException(thread, error)
        }
    }

    /** The last run crashed: it's turned into an issue with the crash and that run's log, ready to send. */
    private fun crashedBefore() {
        val crash = File(dir, "crash.txt").takeIf { it.exists() } ?: return
        val lines = crash.readLines()
        val at = lines.firstOrNull()?.toLongOrNull() ?: crash.lastModified()
        val stack = lines.drop(1)
        val cause = stack.getOrNull(1)?.take(120) ?: "unknown"
        val runs = File(dir, "sessions").listFiles()?.sortedByDescending { it.name }.orEmpty()
        val log = runs.firstOrNull()?.let { logText(it) }.orEmpty()
        val id = UUID.randomUUID().toString()
        logOf(id).writeText(log.takeLast(LOG_KEEP) + "\n\n--- crash ---\n" + stack.joinToString("\n"))
        add(DevIssue(id, "Crashed: $cause", listOf("Written down by Developer mode as the app crashed") + stack.take(8).map { it.trim() }, emptyList(), at))
        crash.delete()
    }

    /** Every change of network, so a log shows what the phone was on when something went wrong. */
    private fun watchNetwork(context: Context) {
        val manager = context.getSystemService(ConnectivityManager::class.java)
        val seen = java.util.concurrent.ConcurrentHashMap<String, String>()
        val callback = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) { Log.i(TAG, "network $network available"); uploadPending() }
            override fun onLost(network: Network) { Log.i(TAG, "network $network lost") }
            override fun onCapabilitiesChanged(network: Network, caps: NetworkCapabilities) {
                val kind = when {
                    caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> "wifi"
                    caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) -> "mobile"
                    caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN) -> "vpn"
                    else -> "other"
                }
                // Signal strength changes this every few seconds: only a change of kind or internet is noted.
                val now = "$kind, internet ${caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)}"
                if (seen.put(network.toString(), now) != now) Log.i(TAG, "network $network is $now")
            }
            override fun onLinkPropertiesChanged(network: Network, link: LinkProperties) {
                Log.i(TAG, "network $network ${link.interfaceName}: ${link.linkAddresses.joinToString()}")
            }
        }
        runCatching { manager.registerDefaultNetworkCallback(callback) }.onSuccess { watcher = callback }
    }

    /** A run's log, oldest part first. */
    private fun logText(session: File): String =
        session.listFiles()?.filter { it.name.startsWith("log") }?.sortedByDescending { it.name }?.joinToString("") { it.readText() }.orEmpty()

    /** This run's log so far, with the end of the run before it when this one has only just started. */
    private fun logNow(): String {
        val runs = File(dir, "sessions").listFiles()?.sortedByDescending { it.name }.orEmpty()
        val now = runs.firstOrNull()?.let { logText(it) }.orEmpty()
        val before = runs.getOrNull(1)?.takeIf { now.length < LOG_KEEP / 2 }?.let { "--- previous run ---\n" + logText(it).takeLast(LOG_KEEP / 2) + "\n--- this run ---\n" }.orEmpty()
        // The file is written in blocks, so its last few seconds come straight from the system's log.
        val latest = runCatching {
            ProcessBuilder("logcat", "-d", "-v", "threadtime", "-t", "500", "--pid", "${android.os.Process.myPid()}").start().inputStream.bufferedReader().readText()
        }.getOrDefault("")
        return (before + now).takeLast(LOG_KEEP - latest.length.coerceAtMost(LOG_KEEP / 4)) + "\n--- latest 500 lines ---\n" + latest.takeLast(LOG_KEEP / 4)
    }

    /** A new issue, kept with the log as it is now. Returns its id. */
    /**
     * Ready to keep a guest's report with Developer mode off: its folder, and the issues already kept there. Nothing is
     * recorded about this phone.
     */
    @Synchronized
    fun ready(context: Context) {
        if (!::dir.isInitialized) dir = File(context.filesDir, "devlog")
        File(dir, "shots").mkdirs()
        if (!_on.value && _issues.value.isEmpty()) _issues.value = runCatching { wire.decodeFromString(ListSerializer(DevIssue.serializer()), issuesFile.readText()) }.getOrDefault(emptyList())
    }

    /**
     * A guest's report: their words and screenshots, without this phone's log. Kept and uploaded only while Developer
     * mode is on (Guests checks before calling), as the laptop drops them otherwise.
     */
    fun writeGuest(context: Context, title: String, points: List<String>, shots: List<String>): String {
        ready(context)
        val id = UUID.randomUUID().toString()
        add(DevIssue(id, title, points, shots, System.currentTimeMillis(), guest = true))
        uploadPending()
        return id
    }

    fun write(title: String, points: List<String>, shots: List<String>, video: String?): String {
        val id = UUID.randomUUID().toString()
        Log.i(TAG, "issue written: $title")
        logOf(id).writeText(runCatching { header(onSince) }.getOrDefault("") + "\n\n" + JournalBook.withJournal(logNow(), Journal.lines(), java.time.ZoneId.systemDefault()))
        add(DevIssue(id, title, points, shots, System.currentTimeMillis(), video = video))
        uploadPending()
        return id
    }

    /** Saved changes to an issue go up again, into the same folder. */
    fun change(issue: DevIssue) {
        edit(issue.copy(uploaded = false))
        uploadPending()
    }

    private fun edit(issue: DevIssue) = save(_issues.value.map { if (it.id == issue.id) issue else it })

    fun delete(issue: DevIssue) {
        issue.shots.forEach { shot(it).delete() }
        issue.video?.let { video(it).delete() }
        logOf(issue.id).delete()
        save(_issues.value.filter { it.id != issue.id })
    }

    private fun add(issue: DevIssue) = save(listOf(issue) + _issues.value)

    @Synchronized
    private fun save(list: List<DevIssue>) {
        _issues.value = list
        issuesFile.writeText(wire.encodeToString(ListSerializer(DevIssue.serializer()), list))
    }

    /** A screenshot, made small enough to send: at most 1280 on its long side, as a JPEG. Returns its name. */
    fun keepShot(bitmap: Bitmap): String {
        val scale = 1280f / maxOf(bitmap.width, bitmap.height)
        val small = if (scale < 1f) Bitmap.createScaledBitmap(bitmap, (bitmap.width * scale).toInt(), (bitmap.height * scale).toInt(), true) else bitmap
        val name = "${UUID.randomUUID()}.jpg"
        shot(name).outputStream().use { small.compress(Bitmap.CompressFormat.JPEG, 70, it) }
        return name
    }

    /** A picture from the gallery, made small the same way. */
    fun keepShot(context: Context, uri: android.net.Uri): String? = runCatching {
        context.contentResolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it) }?.let { keepShot(it) }
    }.getOrNull()

    /**
     * How many more bytes these screenshots and recording leave for the issue, with its log counted at its most;
     * below 0 it's too big for the website to take.
     */
    fun room(shots: List<String>, video: String?): Long =
        ISSUE_MAX_BYTES - LOG_KEEP - shots.sumOf { shot(it).length() } - (video?.let { video(it).length() } ?: 0L)

    /** Uploads every issue not in GitHub yet, one at a time; one that can't go waits for the next save or network. */
    fun uploadPending() {
        // With Developer mode off, nothing goes, guests' reports included: they wait until it's on again.
        if (!_on.value) return
        uploads.launch {
            busy.withLock {
                for (issue in _issues.value.filter { !it.uploaded && _on.value }) {
                    _uploading.value = issue.id
                    val folder = issue.folder ?: folderFor(issue)
                    val problem = runCatching { upload(folder, files(issue), "${if (issue.folder == null) "New" else "Updated"} issue: ${issue.title}") }
                        .getOrElse { "Couldn't reach the internet. It uploads when the phone is back online." }
                    _uploading.value = null
                    _problem.value = problem
                    if (problem != null) { Log.i(TAG, "upload failed: $problem"); return@withLock }
                    // Edited while it went: the newer words go next time round.
                    _issues.value.firstOrNull { it.id == issue.id }?.let { now -> edit(now.copy(uploaded = now == issue, folder = folder)) }
                }
                if (_on.value) readShared()
            }
        }
    }

    /** An issue's own folder, named once by its first title so it stays put when it's edited. */
    private fun folderFor(issue: DevIssue): String {
        val day = java.text.SimpleDateFormat("yyyy-MM-dd-HHmm", java.util.Locale.US).format(java.util.Date(issue.at))
        val slug = issue.title.lowercase().replace(Regex("[^a-z0-9]+"), "-").trim('-').take(40)
        return "dev-issues/$day-$slug-${issue.id.take(6)}"
    }

    /** What goes into the folder: the issue to read on GitHub, its log, and its screenshots. */
    private fun files(issue: DevIssue): Map<String, ByteArray> {
        val shots = issue.shots.filter { shot(it).exists() }
        val recording = issue.video?.let { video(it) }?.takeIf { it.exists() }
        val about = DevIssueFile(
            issue.id, issue.title, issue.points, shots.size, issue.at, "${Build.MANUFACTURER} ${Build.MODEL}", Build.VERSION.RELEASE, BuildConfig.VERSION_NAME,
            video = recording?.length() ?: 0,
            name = runCatching { name() }.getOrNull()?.takeIf { it.isNotBlank() },
            test = if (BuildConfig.TEST_APP) true else null,
        )
        val stamp = java.text.SimpleDateFormat("d MMM yyyy, h:mm a", java.util.Locale.US).format(java.util.Date(issue.at))
        val md = buildString {
            appendLine("# ${issue.title}")
            appendLine()
            appendLine("**Status:** to discuss  ")
            appendLine("$stamp · ${if (BuildConfig.TEST_APP) "AirVite Test" else "AirVite"} ${BuildConfig.VERSION_NAME} · ${listOfNotNull(about.name, "${Build.MANUFACTURER} ${Build.MODEL}").joinToString(" · ")} · Android ${Build.VERSION.RELEASE}")
            appendLine()
            issue.points.forEach { appendLine("- $it") }
            appendLine()
            shots.indices.forEach { appendLine("<img src=\"shot-${it + 1}.jpg\" width=\"280\">") }
            appendLine()
            if (recording != null) {
                appendLine("[Screen recording](video-1.mp4)")
                appendLine()
            }
            if (!issue.guest) appendLine("[The app's log when this was written](log.txt)")
        }
        return buildMap {
            put("issue.md", md.encodeToByteArray())
            put("issue.json", wire.encodeToString(DevIssueFile.serializer(), about).encodeToByteArray())
            if (!issue.guest) put("log.txt", newestBytes(logOf(issue.id).takeIf { it.exists() }?.readText().orEmpty(), LOG_MAX_BYTES))
            shots.forEachIndexed { i, name -> put("shot-${i + 1}.jpg", shot(name).readBytes()) }
            recording?.let { put("video-1.mp4", it.readBytes()) }
        }
    }

    /** While the issues are being read again: the Refresh button turns. */
    private val _refreshing = MutableStateFlow(false)
    val refreshing: StateFlow<Boolean> = _refreshing

    /** Reads every issue in the repo again: each folder's issue.json, newest first. */
    fun refresh() {
        if (!_on.value || _refreshing.value) return
        _refreshing.value = true
        uploads.launch {
            // At least a turn, so a quick answer still shows it happened.
            val started = System.currentTimeMillis()
            try { readShared() } finally {
                kotlinx.coroutines.delay((600 - (System.currentTimeMillis() - started)).coerceAtLeast(0))
                _refreshing.value = false
            }
        }
    }

    private suspend fun readShared() {
        runCatching {
            val res = Net.web.get(ISSUES_URL) { timeout { requestTimeoutMillis = 30_000; connectTimeoutMillis = 10_000 } }
            if (res.status.value != 200) return
            val items = (Json.parseToJsonElement(res.bodyAsText()) as JsonObject)["items"] as JsonArray
            _shared.value = items.mapNotNull { item ->
                val folder = ((item as JsonObject)["folder"] as? JsonPrimitive)?.contentOrNull ?: return@mapNotNull null
                val f = runCatching { wire.decodeFromJsonElement(DevIssueFile.serializer(), item) }.getOrNull() ?: return@mapNotNull null
                // Added by the owner once it's looked at; read one by one, so an odd value only loses itself.
                fun text(key: String) = (item[key] as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull?.takeIf { it.isNotBlank() }
                DevIssue(
                    f.id, f.title, f.points, (1..f.shots).map { "$REMOTE$folder/shot-$it.jpg" }, f.at, uploaded = true, folder = folder, device = f.name ?: f.device,
                    status = text("status"), fixedIn = text("fixedIn"), fixNote = text("fixNote"),
                    video = if (f.video > 0) "$REMOTE$folder/video-1.mp4" else null,
                    // A laptop's model reads "Mac …" or "Windows PC"; a phone's is its maker and model.
                    platform = when { f.device.startsWith("Mac") -> "Mac"; f.device.startsWith("Windows") -> "Windows"; else -> "Android" },
                )
            }.sortedByDescending { it.at }
            // This phone's own copies of issues the repo now has go: the repo's copy carries the status added there.
            val there = _shared.value.mapTo(HashSet()) { it.id }
            _issues.value.filter { it.uploaded && it.id in there }.forEach(::delete)
        }.onFailure { Log.i(TAG, "couldn't read the issues: ${it.message}") }
    }

    /** Sends one issue's folder to the website, which commits it. Null when done, otherwise words saying why not. */
    private suspend fun upload(folder: String, files: Map<String, ByteArray>, message: String): String? {
        val body = buildJsonObject {
            put("folder", folder)
            put("message", message)
            put("files", buildJsonObject { files.forEach { (name, bytes) -> put(name, Base64.encodeToString(bytes, Base64.NO_WRAP)) } })
        }.toString()
        // Over what the website takes it would only be turned away, again and again.
        if (body.length > 4_400_000) return "This issue is too big to send. Edit it and take out a screenshot or the screen recording."
        val res = Net.web.post(ISSUES_URL) {
            timeout { requestTimeoutMillis = 90_000; connectTimeoutMillis = 10_000 }
            setBody(Net.body(body))
        }
        if (res.status.value == 200) return null
        val said = runCatching { ((Json.parseToJsonElement(res.bodyAsText()) as JsonObject)["message"] as JsonPrimitive).contentOrNull }.getOrNull()
        return (said ?: "The website answered ${res.status.value}.") + " It tries again on the next save."
    }

    /** A screen recording's file: this phone's own, or the repo's, fetched once and kept in the cache. */
    suspend fun videoFile(context: Context, name: String): File? =
        if (name.startsWith(REMOTE)) shotFile(context, name) else video(name).takeIf { it.exists() }

    /** A screenshot's file: this phone's own, or one from the repo, fetched once and kept in the cache. */
    suspend fun shotFile(context: Context, name: String): File? {
        if (!name.startsWith(REMOTE)) return shot(name).takeIf { it.exists() }
        val path = name.removePrefix(REMOTE)
        val file = File(context.cacheDir, "devshots/${path.replace('/', '_')}")
        if (file.exists()) return file
        val bytes = runCatching {
            val res = Net.web.get(ISSUES_URL) { url { parameters.append("file", path) }; timeout { requestTimeoutMillis = 30_000 } }
            if (res.status.value == 200) res.readRawBytes() else null
        }.getOrNull() ?: return null
        file.parentFile?.mkdirs()
        file.writeBytes(bytes)
        return file
    }

    /** Issues in GitHub are cleared off this phone; GitHub keeps them. */
    fun clearUploaded() = _issues.value.filter { it.uploaded }.forEach { delete(it) }
}

/** Catches what background work throws, so it's logged (and reported in Developer mode) instead of closing the app. */
val Survive = kotlinx.coroutines.CoroutineExceptionHandler { _, error ->
    runCatching { Log.e("LANDrop", "kept running after an error", error) }
    runCatching { DevLog.recovered(error) }
    Space.noticed(error)
}

/**
 * One step of work that must go on after it (a loop, or a collector of the network's or Bonjour's news): what the step
 * throws is written down as [Survive] does, and the next step still runs. Without it one failure ended the loop for
 * good, and the app stopped reacting to network changes, or stopped sending, until it was restarted.
 */
inline fun keepGoing(step: () -> Unit) {
    try {
        step()
    } catch (e: kotlinx.coroutines.CancellationException) {
        throw e
    } catch (e: Exception) {
        runCatching { Log.e("LANDrop", "kept running after an error", e) }
        runCatching { DevLog.recovered(e) }
        Space.noticed(e)
    }
}

/** The end of `text` as UTF-8, at most `max` bytes: whole characters, the oldest left out first. */
internal fun newestBytes(text: String, max: Int): ByteArray {
    var kept = text
    var bytes = kept.encodeToByteArray()
    while (bytes.size > max) {
        kept = kept.takeLast((kept.length.toLong() * max / bytes.size).toInt().coerceAtMost(kept.length - 1))
        bytes = kept.encodeToByteArray()
    }
    return bytes
}
