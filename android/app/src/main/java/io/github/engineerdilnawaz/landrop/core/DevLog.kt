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
import io.ktor.client.request.post
import io.ktor.client.request.setBody
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import java.io.File
import java.util.UUID

/** Where Developer mode's issues go: the website's store, which only the owner can read back. */
private const val REPORT_URL = "https://landdrop.vercel.app/api/devreport"
private const val TAG = "LANDropDev"
/** How much log each issue keeps: the end of it, where the trouble is. */
private const val LOG_KEEP = 400_000

/** One problem written down in Developer mode: a title, what happened point by point, screenshots and the log then. */
@Serializable
data class DevIssue(val id: String, val title: String, val points: List<String>, val shots: List<String>, val at: Long, val sent: Boolean = false)

@Serializable
private data class DevReport(
    val title: String, val points: List<String>, val shots: List<String>, val log: String, val at: Long,
    val version: String, val device: String, val android: String,
)

/**
 * Developer mode, for testing on a real phone: while it's on, this app's own log is kept in a file (with notes of every
 * network change and screen opened), a crash is written down before the app goes, and issues written with the floating
 * button are kept with the log of that moment until they're sent. Off, nothing is recorded and the files are deleted.
 */
object DevLog {
    private lateinit var dir: File
    private var logcat: Process? = null
    private var watcher: ConnectivityManager.NetworkCallback? = null
    private var crashes: Thread.UncaughtExceptionHandler? = null
    private val _issues = MutableStateFlow<List<DevIssue>>(emptyList())
    val issues: StateFlow<List<DevIssue>> = _issues
    private val _on = MutableStateFlow(false)
    val on: StateFlow<Boolean> = _on

    private val issuesFile get() = File(dir, "issues.json")
    fun shot(name: String) = File(dir, "shots/$name")
    private fun logOf(id: String) = File(dir, "logs/$id.log")

    @Synchronized
    fun start(context: Context) {
        dir = File(context.filesDir, "devlog").apply { mkdirs() }
        if (_on.value) return
        _on.value = true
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

    /** A note in the log, for things the code doesn't log on its own (screens opened). */
    fun note(text: String) { if (_on.value) Log.i(TAG, text) }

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
            override fun onAvailable(network: Network) { Log.i(TAG, "network $network available") }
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

    /** A new issue, kept with the log as it is now. */
    fun write(title: String, points: List<String>, shots: List<String>) {
        val id = UUID.randomUUID().toString()
        Log.i(TAG, "issue written: $title")
        logOf(id).writeText(logNow())
        add(DevIssue(id, title, points, shots, System.currentTimeMillis()))
    }

    fun edit(issue: DevIssue) = save(_issues.value.map { if (it.id == issue.id) issue else it })

    fun delete(issue: DevIssue) {
        issue.shots.forEach { shot(it).delete() }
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

    /** Sends every issue not sent yet, one at a time. Returns how many went, and words for a toast if any didn't. */
    suspend fun send(): Pair<Int, String?> {
        var sent = 0
        for (issue in _issues.value.filter { !it.sent }) {
            val report = DevReport(
                issue.title, issue.points,
                issue.shots.mapNotNull { name -> shot(name).takeIf { it.exists() }?.let { Base64.encodeToString(it.readBytes(), Base64.NO_WRAP) } },
                logOf(issue.id).takeIf { it.exists() }?.readText().orEmpty(), issue.at,
                BuildConfig.VERSION_NAME, "${Build.MANUFACTURER} ${Build.MODEL}", Build.VERSION.RELEASE,
            )
            val failed = runCatching {
                val res = Net.client.post(REPORT_URL) {
                    timeout { requestTimeoutMillis = 60_000; connectTimeoutMillis = 10_000 }
                    setBody(Net.body(wire.encodeToString(DevReport.serializer(), report)))
                }
                when (res.status.value) {
                    in 200..299 -> null
                    429 -> "Sent a lot already. Try again in a minute."
                    else -> "Could not send (${res.status.value}). Try again later."
                }
            }.getOrElse { "Could not send. Check this phone's internet." }
            if (failed != null) return sent to failed
            edit(issue.copy(sent = true))
            sent++
        }
        return sent to null
    }

    /** Sent issues are cleared off the phone; the website keeps them. */
    fun clearSent() = _issues.value.filter { it.sent }.forEach { delete(it) }
}
