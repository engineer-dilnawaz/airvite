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
import io.ktor.client.request.header
import io.ktor.client.request.request
import io.ktor.client.request.setBody
import io.ktor.client.statement.bodyAsText
import io.ktor.client.statement.readRawBytes
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import io.ktor.http.HttpMethod
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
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
private const val GITHUB_API = "https://api.github.com"
/** Where issues go unless Settings says otherwise: LANDrop's own repo, which is public. */
const val DEV_REPO = "engineer-dilnawaz/landrop"
/** Issues live on their own branch: never on the one a push to releases, and out of the code's way. */
private const val BRANCH = "dev-issues"
/** How much log each issue keeps: the end of it, where the trouble is. */
private const val LOG_KEEP = 400_000

/** One problem written down in Developer mode: a title, what happened point by point, screenshots and the log then. */
@Serializable
data class DevIssue(
    val id: String, val title: String, val points: List<String>, val shots: List<String>, val at: Long,
    val uploaded: Boolean = false,
    /** Its folder in the GitHub repo, once it's been uploaded. */
    val folder: String? = null,
    /** The phone it was written on, for issues read back from the repo; null for this phone's own. */
    val device: String? = null,
)

/** What each issue's folder says about it, so any phone reading the repo can list it. */
@Serializable
private data class DevIssueFile(val id: String, val title: String, val points: List<String>, val shots: Int, val at: Long, val device: String, val android: String, val version: String)

/**
 * Developer mode, for testing on a real phone: while it's on, this app's own log is kept in a file (with notes of every
 * network change and screen opened), a crash is written down before the app goes, and issues written with the floating
 * button are kept with the log of that moment and uploaded to a GitHub repo as they're saved. Off, nothing is recorded
 * and the files on the phone are deleted; what's in GitHub stays.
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
    /** The issue uploading now, and what stopped the last upload. */
    private val _uploading = MutableStateFlow<String?>(null)
    val uploading: StateFlow<String?> = _uploading
    private val _problem = MutableStateFlow<String?>(null)
    val problem: StateFlow<String?> = _problem
    private val uploads = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val busy = Mutex()
    /** Every issue in the repo, from every phone, as last read. */
    private val _shared = MutableStateFlow<List<DevIssue>>(emptyList())
    val shared: StateFlow<List<DevIssue>> = _shared
    /** The repo's web address for a folder, to open it on GitHub. */
    fun webLink(folder: String): String? = github().first?.trim()?.takeIf { it.isNotEmpty() }?.let { "https://github.com/$it/tree/$BRANCH/$folder" }
    private fun hub(): GitHub? = github().let { (r, t) -> if (r.isNullOrBlank() || t.isNullOrBlank()) null else GitHub(r.trim(), t.trim()) }
    /** The repo ("owner/name") and token from Settings → Developer mode. */
    private var github: () -> Pair<String?, String?> = { null to null }

    private val issuesFile get() = File(dir, "issues.json")
    fun shot(name: String) = File(dir, "shots/$name")
    private fun logOf(id: String) = File(dir, "logs/$id.log")

    @Synchronized
    fun start(context: Context, store: Store) {
        github = { (store.setting("dev_repo")?.takeIf { it.isNotBlank() } ?: DEV_REPO) to store.setting("dev_token") }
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

    /** A new issue, kept with the log as it is now. */
    fun write(title: String, points: List<String>, shots: List<String>) {
        val id = UUID.randomUUID().toString()
        Log.i(TAG, "issue written: $title")
        logOf(id).writeText(logNow())
        add(DevIssue(id, title, points, shots, System.currentTimeMillis()))
        uploadPending()
    }

    /** Saved changes to an issue go up again, into the same folder. */
    fun change(issue: DevIssue) {
        edit(issue.copy(uploaded = false))
        uploadPending()
    }

    private fun edit(issue: DevIssue) = save(_issues.value.map { if (it.id == issue.id) issue else it })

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

    /** Uploads every issue not in GitHub yet, one at a time; one that can't go waits for the next save or network. */
    fun uploadPending() {
        if (!_on.value) return
        uploads.launch {
            busy.withLock {
                val (repo, token) = github()
                if (repo.isNullOrBlank() || token.isNullOrBlank()) { _problem.value = "Add the GitHub repo and token in Settings → Developer mode to upload."; return@withLock }
                for (issue in _issues.value.filter { !it.uploaded }) {
                    _uploading.value = issue.id
                    val folder = issue.folder ?: folderFor(issue)
                    val problem = runCatching { GitHub(repo.trim(), token.trim()).put(folder, files(issue), "${if (issue.folder == null) "New" else "Updated"} issue: ${issue.title}") }
                        .getOrElse { "Couldn't reach GitHub. It uploads when the phone is back online." }
                    _uploading.value = null
                    _problem.value = problem
                    if (problem != null) { Log.i(TAG, "upload failed: $problem"); return@withLock }
                    // Edited while it went: the newer words go next time round.
                    _issues.value.firstOrNull { it.id == issue.id }?.let { now -> edit(now.copy(uploaded = now == issue, folder = folder)) }
                }
                readShared()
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
        val about = DevIssueFile(issue.id, issue.title, issue.points, shots.size, issue.at, "${Build.MANUFACTURER} ${Build.MODEL}", Build.VERSION.RELEASE, BuildConfig.VERSION_NAME)
        val stamp = java.text.SimpleDateFormat("d MMM yyyy, h:mm a", java.util.Locale.US).format(java.util.Date(issue.at))
        val md = buildString {
            appendLine("# ${issue.title}")
            appendLine()
            appendLine("**Status:** to discuss  ")
            appendLine("$stamp · LANDrop ${BuildConfig.VERSION_NAME} · ${Build.MANUFACTURER} ${Build.MODEL} · Android ${Build.VERSION.RELEASE}")
            appendLine()
            issue.points.forEach { appendLine("- $it") }
            appendLine()
            shots.indices.forEach { appendLine("<img src=\"shot-${it + 1}.jpg\" width=\"280\">") }
            appendLine()
            appendLine("[The app's log when this was written](log.txt)")
        }
        return buildMap {
            put("issue.md", md.encodeToByteArray())
            put("issue.json", wire.encodeToString(DevIssueFile.serializer(), about).encodeToByteArray())
            put("log.txt", (logOf(issue.id).takeIf { it.exists() }?.readText().orEmpty()).encodeToByteArray())
            shots.forEachIndexed { i, name -> put("shot-${i + 1}.jpg", shot(name).readBytes()) }
        }
    }

    /** Reads every issue in the repo again: each folder's issue.json, newest first. */
    fun refresh() { if (_on.value) uploads.launch { readShared() } }

    private suspend fun readShared() {
        val hub = hub() ?: return
        runCatching {
            val folders = hub.issueFolders() ?: return
            _shared.value = coroutineScope {
                folders.map { folder -> async { hub.raw("$folder/issue.json")?.let { runCatching { wire.decodeFromString(DevIssueFile.serializer(), it.decodeToString()) }.getOrNull() }?.let { folder to it } } }
                    .awaitAll().filterNotNull()
                    .map { (folder, f) -> DevIssue(f.id, f.title, f.points, (1..f.shots).map { "$REMOTE$folder/shot-$it.jpg" }, f.at, uploaded = true, folder = folder, device = f.device) }
                    .sortedByDescending { it.at }
            }
        }.onFailure { Log.i(TAG, "couldn't read the repo: ${it.message}") }
    }

    /** A screenshot's file: this phone's own, or one from the repo, fetched once and kept in the cache. */
    suspend fun shotFile(context: Context, name: String): File? {
        if (!name.startsWith(REMOTE)) return shot(name).takeIf { it.exists() }
        val path = name.removePrefix(REMOTE)
        val file = File(context.cacheDir, "devshots/${path.replace('/', '_')}")
        if (file.exists()) return file
        val bytes = runCatching { hub()?.raw(path) }.getOrNull() ?: return null
        file.parentFile?.mkdirs()
        file.writeBytes(bytes)
        return file
    }

    /** Issues in GitHub are cleared off this phone; GitHub keeps them. */
    fun clearUploaded() = _issues.value.filter { it.uploaded }.forEach { delete(it) }
}

/**
 * Writes a folder into a GitHub repo as one commit, through GitHub's own API: the files given are added or replaced,
 * and any other file already in that folder is removed. Returns null when it's done, or words saying what went wrong.
 */
private class GitHub(private val repo: String, private val token: String) {
    private suspend fun call(method: HttpMethod, path: String, body: JsonObject? = null): Pair<Int, JsonElement?> {
        val res = Net.client.request("$GITHUB_API/repos/$repo$path") {
            this.method = method
            header("Authorization", "Bearer $token")
            header("Accept", "application/vnd.github+json")
            header("X-GitHub-Api-Version", "2022-11-28")
            timeout { requestTimeoutMillis = 60_000; connectTimeoutMillis = 10_000 }
            if (body != null) setBody(Net.body(body.toString()))
        }
        return res.status.value to runCatching { Json.parseToJsonElement(res.bodyAsText()) }.getOrNull()
    }

    /** A file's bytes from the default branch, or null. */
    suspend fun raw(path: String): ByteArray? {
        val res = Net.client.request("$GITHUB_API/repos/$repo/contents/$path?ref=$BRANCH") {
            header("Authorization", "Bearer $token")
            header("Accept", "application/vnd.github.raw+json")
            timeout { requestTimeoutMillis = 30_000; connectTimeoutMillis = 10_000 }
        }
        return if (res.status.value == 200) res.readRawBytes() else null
    }

    /** The folders under dev-issues/, or null if the repo can't be read. */
    suspend fun issueFolders(): List<String>? {
        val (s, list) = call(HttpMethod.Get, "/contents/dev-issues?ref=$BRANCH")
        if (s == 404) return emptyList()
        if (s != 200) return null
        return (list as? JsonArray)?.filter { it.at("type") == "dir" }?.mapNotNull { it.at("path") }
    }

    private fun JsonElement?.at(vararg keys: String): String? {
        var e = this
        for (k in keys) e = (e as? JsonObject)?.get(k)
        return (e as? JsonPrimitive)?.contentOrNull
    }

    private fun refused(status: Int): String = when (status) {
        401 -> "GitHub refused the token. Check it in Settings → Developer mode."
        403 -> "The token can't write to that repo. It needs Contents: read and write."
        404 -> "GitHub can't find that repo with this token."
        409 -> "The repo is empty. Add a README on GitHub first."
        else -> "GitHub answered $status. It tries again on the next save."
    }

    suspend fun put(folder: String, files: Map<String, ByteArray>, message: String): String? {
        val branch = BRANCH
        // Twice: someone else's commit landing in between only means starting from theirs.
        repeat(2) {
            var (hs, head) = call(HttpMethod.Get, "/git/ref/heads/$branch")
            // The first issue starts the branch, from the repo's default branch.
            if (hs == 404) {
                val (rs, info) = call(HttpMethod.Get, "")
                if (rs != 200) return refused(rs)
                val (ds, from) = call(HttpMethod.Get, "/git/ref/heads/${info.at("default_branch") ?: "main"}")
                if (ds != 200) return refused(ds)
                val (ns, made) = call(HttpMethod.Post, "/git/refs", buildJsonObject { put("ref", "refs/heads/$branch"); put("sha", from.at("object", "sha")) })
                if (ns != 201 && ns != 422) return refused(ns)
                hs = 200
                head = if (ns == 201) made else call(HttpMethod.Get, "/git/ref/heads/$branch").second
            }
            if (hs != 200) return refused(hs)
            val parent = head.at("object", "sha") ?: return "GitHub's answer was unexpected."
            val (cs, commit) = call(HttpMethod.Get, "/git/commits/$parent")
            if (cs != 200) return refused(cs)
            val base = commit.at("tree", "sha") ?: return "GitHub's answer was unexpected."
            val (ls, listing) = call(HttpMethod.Get, "/contents/$folder?ref=$branch")
            val old = if (ls == 200) (listing as? JsonArray)?.mapNotNull { it.at("name") }.orEmpty() else emptyList()
            val entries = buildJsonArray {
                for ((name, bytes) in files) {
                    val (bs, blob) = call(HttpMethod.Post, "/git/blobs", buildJsonObject {
                        put("content", Base64.encodeToString(bytes, Base64.NO_WRAP))
                        put("encoding", "base64")
                    })
                    if (bs != 201) return refused(bs)
                    add(buildJsonObject { put("path", "$folder/$name"); put("mode", "100644"); put("type", "blob"); put("sha", blob.at("sha")) })
                }
                for (name in old - files.keys) add(buildJsonObject { put("path", "$folder/$name"); put("mode", "100644"); put("type", "blob"); put("sha", JsonNull) })
            }
            val (ts, tree) = call(HttpMethod.Post, "/git/trees", buildJsonObject { put("base_tree", base); put("tree", entries) })
            if (ts != 201) return refused(ts)
            val (ns, made) = call(HttpMethod.Post, "/git/commits", buildJsonObject {
                put("message", message)
                put("tree", tree.at("sha"))
                put("parents", buildJsonArray { add(JsonPrimitive(parent)) })
            })
            if (ns != 201) return refused(ns)
            val (us, _) = call(HttpMethod.Patch, "/git/refs/heads/$branch", buildJsonObject { put("sha", made.at("sha")) })
            if (us == 200) return null
            if (us != 422) return refused(us)
        }
        return "GitHub was busy. It tries again on the next save."
    }
}
