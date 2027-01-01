package io.github.engineerdilnawaz.landrop.core

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageInfo
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.content.ContextCompat
import io.github.engineerdilnawaz.landrop.BuildConfig
import io.ktor.client.plugins.timeout
import io.ktor.client.request.get
import io.ktor.client.request.head
import io.ktor.client.request.header
import io.ktor.client.statement.bodyAsText
import io.ktor.client.request.prepareGet
import io.ktor.client.statement.bodyAsChannel
import io.ktor.http.contentLength
import io.ktor.http.isSuccess
import io.ktor.utils.io.jvm.javaio.toInputStream
import java.io.File
import java.security.MessageDigest
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable

/**
 * Updating the app from a laptop nearby. Every laptop's LANDrop serves the Android app it was released with at
 * /LANDrop.apk, and beside it /LANDrop-version.json with that app's build number (release.yml puts both in), so a
 * laptop with a newer LANDrop can hand it over without the internet.
 */

/**
 * A newer app: its build number, the version people see, where it's from (a laptop's name, or GitHub), the app's
 * address and its release notes' (What's new as JSON, see apps/web/scripts/release-notes.mts) when they're known.
 * `github`: set only where an offer is made from GitHub's releases, so only those are fetched following redirects;
 * never decided by `from`, which a laptop here names itself and could call "GitHub".
 */
data class Offer(val versionCode: Int, val version: String, val from: String, val apk: String, val notes: String? = null, val github: Boolean = false)

/** What an offer from the internet says it's from. */
const val GITHUB = "GitHub"

/**
 * The offer to show: the highest build newer than this one. Build numbers, not version names, decide: they're what
 * Android itself compares, and it refuses to install a lower one. On a tie a laptop here wins over GitHub: it's quicker,
 * and needs no internet.
 */
fun best(offers: List<Offer>, mine: Int): Offer? =
    offers.filter { it.versionCode > mine }.maxWithOrNull(compareBy<Offer>({ it.versionCode }, { it.from != GITHUB }))

/** One release's notes, as What's new on the laptops has them. */
/** `on`: "android" or "laptop" when it's new in only that app; the phone shows its own and those new in both. */
@Serializable data class NoteFeature(val title: String, val description: String, val tryIt: String, val on: String? = null)
/** `required`: a hard update, which an older app must take before it's used again (set on the release in What's new). */
@Serializable data class ReleaseNotes(val version: String, val features: List<NoteFeature>, val required: Boolean = false)

private fun allNotes(json: String): List<ReleaseNotes>? =
    runCatching { wire.decodeFromString(kotlinx.serialization.builtins.ListSerializer(ReleaseNotes.serializer()), json) }.getOrNull()

/** A version's notes from What's new as JSON; none when it isn't there or can't be read. */
fun notesFor(json: String, version: String): ReleaseNotes? =
    allNotes(json)?.firstOrNull { it.version == version }?.let { r -> r.copy(features = r.features.filter { it.on != "laptop" }) }

/**
 * Whether updating from build `mine` to build `to` is a hard update: any release after this one, up to the offered
 * one, says it's required. Skipping several releases still catches one in the middle that was.
 */
fun requiredBetween(json: String, mine: Int, to: Int): Boolean =
    allNotes(json).orEmpty().any { r -> r.required && (buildOf(r.version) ?: 0).let { it in (mine + 1)..to } }

/** What an offer comes with: its notes, and whether it must be taken. */
data class Details(val notes: ReleaseNotes?, val required: Boolean)

/** The build number in a release's tag: "v0.2.20" is 20, as release.yml makes both from one run number. */
fun buildOf(tag: String): Int? = Regex("""^v?\d+\.\d+\.(\d+)$""").find(tag.trim())?.groupValues?.get(1)?.toIntOrNull()

/** A beta's build number, from its tag: "v0.2.27-beta.12" is 12, as beta.yml makes both from one run number. */
fun betaBuildOf(tag: String): Int? = Regex("""^v?\d+\.\d+\.\d+-beta\.(\d+)$""").find(tag.trim())?.groupValues?.get(1)?.toIntOrNull()

/** The release a version's notes are under: a beta (0.2.27-beta.12) has its release's (0.2.27). */
fun notesVersion(version: String): String = version.substringBefore("-beta.")

@Serializable data class GhAsset(val name: String, @kotlinx.serialization.SerialName("browser_download_url") val url: String)
@Serializable data class GhRelease(
    @kotlinx.serialization.SerialName("tag_name") val tag: String,
    val assets: List<GhAsset> = emptyList(),
    val prerelease: Boolean = false,
    val draft: Boolean = false,
)

/** AirVite Test's app, which each beta pre-release carries beside the laptops' AirVite Test installers. */
const val TEST_APK = "AirVite-Test.apk"

/**
 * AirVite Test's update: the newest beta pre-release with its app (GitHub lists newest first). A release for everyone
 * carries AirVite's app, another package Android wouldn't install over this one, so it's never offered.
 */
fun newestBeta(releases: List<GhRelease>): Offer? = releases.firstNotNullOfOrNull { r ->
    val apk = r.assets.firstOrNull { it.name == TEST_APK }?.url
    val code = betaBuildOf(r.tag)
    if (!r.prerelease || r.draft || apk == null || code == null) null
    else Offer(code, r.tag.removePrefix("v"), GITHUB, apk, r.assets.firstOrNull { it.name == "whats-new.json" }?.url, github = true)
}

@Serializable private data class ApkVersion(val versionCode: Int)

private const val APK_PATH = "/LANDrop.apk"
private const val VERSION_PATH = "/LANDrop-version.json"
/** What's new as JSON, which a laptop serves from its web app's files. */
private const val NOTES_PATH = "/whats-new.json"
/** The newest release, read without signing in; GitHub allows a phone 60 such reads an hour. Never a pre-release. */
private const val LATEST_RELEASE = "https://api.github.com/repos/engineer-dilnawaz/airvite/releases/latest"
/** The newest releases, pre-releases too, for AirVite Test to find the newest beta in. */
private const val RECENT_RELEASES = "https://api.github.com/repos/engineer-dilnawaz/airvite/releases?per_page=30"
/** A laptop's Get LANDrop page (apps/lan-server/src/installers.ts): every installer it has, no internet needed. */
private const val GET_PATH = "/get"
/** Where LANDrop is when no laptop here has the page. */
private const val RELEASES_PAGE = "https://github.com/engineer-dilnawaz/airvite/releases/latest"
/** Far bigger than LANDrop's app ever is: a laptop sending more isn't sending LANDrop, and it won't fill the phone. */
private const val MAX_APK_BYTES = 300L * 1024 * 1024
/** How long Update waits on Android's installer to show before it can be tapped again. */
private const val INSTALLER_WAIT_MS = 30_000L

object Updates {
    private val _progress = MutableStateFlow<Float?>(null)
    /**
     * How far the update being got is (0 to 1, or -1 when the size isn't known); null when none is. One at a time,
     * whether About or the update sheet asked: it stays at 1 from the download's end until Android's installer has shown.
     */
    val progress: StateFlow<Float?> = _progress
    /** The build whose app the cache holds, downloaded and not installed yet; 0 when it holds none. */
    @Volatile private var downloadedCode = 0

    /**
     * Asks every LANDrop here whether it serves a newer app, and GitHub for the newest release, all at once; phones
     * serve none, so they just say no, and without the internet GitHub just doesn't answer.
     */
    suspend fun check(here: Collection<Seen>): Offer? = coroutineScope {
        // AirVite Test only takes betas, which no laptop serves: laptops hand phones AirVite's own app.
        if (BuildConfig.TEST_APP) return@coroutineScope best(listOfNotNull(beta()), BuildConfig.VERSION_CODE)
        val github = async { latest() }
        (here.distinctBy { it.url }.map { async { ask(it) } }.awaitAll() + github.await()).filterNotNull().let { best(it, BuildConfig.VERSION_CODE) }
    }

    /** The newest release on GitHub, when it has the Android app. */
    private suspend fun latest(): Offer? = runCatching {
        val res = Net.web.get(LATEST_RELEASE) {
            header("Accept", "application/vnd.github+json")
            timeout { requestTimeoutMillis = 8_000; connectTimeoutMillis = 5_000 }
        }
        if (!res.status.isSuccess()) return null
        val release = wire.decodeFromString(GhRelease.serializer(), res.bodyAsText())
        val code = buildOf(release.tag) ?: return null
        // AirVite.apk; LANDrop.apk as releases before the rename named it (still attached, for the apps from then).
        val apk = (release.assets.firstOrNull { it.name == "AirVite.apk" } ?: release.assets.firstOrNull { it.name == "LANDrop.apk" })?.url ?: return null
        Offer(code, release.tag.removePrefix("v"), GITHUB, apk, release.assets.firstOrNull { it.name == "whats-new.json" }?.url, github = true)
    }.getOrNull()

    /** The newest beta pre-release on GitHub with AirVite Test's app. */
    private suspend fun beta(): Offer? = runCatching {
        val res = Net.web.get(RECENT_RELEASES) {
            header("Accept", "application/vnd.github+json")
            timeout { requestTimeoutMillis = 8_000; connectTimeoutMillis = 5_000 }
        }
        if (!res.status.isSuccess()) return null
        newestBeta(wire.decodeFromString(kotlinx.serialization.builtins.ListSerializer(GhRelease.serializer()), res.bodyAsText()))
    }.getOrNull()

    /** An offer's notes for its version, and whether it's a hard update, from where it's from; neither when they can't be had. */
    suspend fun details(offer: Offer): Details = offer.notes?.let { url ->
        runCatching {
            val res = (if (offer.github) Net.web else Net.client).get(url) { timeout { requestTimeoutMillis = 8_000 } }
            if (!res.status.isSuccess()) return@runCatching null
            val json = res.bodyAsText()
            // A beta's build numbers aren't releases', so a beta is never a hard update.
            Details(notesFor(json, notesVersion(offer.version)), !BuildConfig.TEST_APP && requiredBetween(json, BuildConfig.VERSION_CODE, offer.versionCode))
        }.getOrNull()
    } ?: Details(null, false)

    /** This version's own notes, which come with the app; a local build (0.0.0) shows the newest, to see how they look. */
    fun mine(context: Context): ReleaseNotes? {
        val json = runCatching { context.assets.open("whats-new.json").bufferedReader().use { it.readText() } }.getOrNull() ?: return null
        return notesFor(json, notesVersion(BuildConfig.VERSION_NAME))
            ?: if (BuildConfig.VERSION_NAME == "0.0.0") runCatching { wire.decodeFromString(kotlinx.serialization.builtins.ListSerializer(ReleaseNotes.serializer()), json).firstOrNull() }.getOrNull() else null
    }

    /**
     * The link to share LANDrop with: a laptop here's Get LANDrop page, which works without the internet, else GitHub.
     * Each LANDrop here is asked at once; phones and laptops from before the page say no.
     */
    suspend fun sharePage(here: Collection<Seen>): String = coroutineScope {
        here.distinctBy { it.url }.map { seen ->
            async {
                val ok = runCatching { Net.client.head(seen.url + GET_PATH) { timeout { requestTimeoutMillis = 2_000 } }.status.isSuccess() }.getOrDefault(false)
                if (ok) seen.url + GET_PATH else null
            }
        }.awaitAll().firstNotNullOfOrNull { it } ?: RELEASES_PAGE
    }

    private suspend fun ask(seen: Seen): Offer? = runCatching {
        val code = Net.get(seen.url, VERSION_PATH, ApkVersion.serializer(), timeoutMs = 3_000).versionCode
        // The laptop's own version is the app's (both come from one release); an older laptop may not say it.
        val name = Net.health(seen.url)?.version ?: "build $code"
        Offer(code, name, seen.name, seen.url + APK_PATH, seen.url + NOTES_PATH)
    }.getOrNull()

    /**
     * Gets the offered app and hands it to Android's installer, telling `failed` why not, in words for people, when it's
     * refused. Ignored while another is being got; an app already downloaded for it isn't downloaded again, so coming
     * back from the installer without installing just opens it again. Throws when it can't be got.
     */
    suspend fun update(context: Context, offer: Offer, failed: (String) -> Unit) {
        if (!_progress.compareAndSet(null, 0f)) return
        var handedOver = false
        try {
            val file = File(context.cacheDir, "update/AirVite.apk").takeIf { downloadedCode == offer.versionCode && it.isFile }
                ?: download(context, offer) { _progress.value = it }
            _progress.value = 1f
            val refused = verify(context, file)
            if (refused != null) {
                downloadedCode = 0
                file.parentFile?.deleteRecursively()
                failed(refused)
                return
            }
            install(context, file, failed)
            handedOver = true
            // Android always answers; should it ever not, Update comes back rather than staying on Installing… for good.
            android.os.Handler(android.os.Looper.getMainLooper()).postDelayed({ _progress.compareAndSet(1f, null) }, INSTALLER_WAIT_MS)
        } finally {
            // Once handed over, the installer's answer ends it (see install).
            if (!handedOver) _progress.value = null
        }
    }

    /**
     * Downloads the offered app into the cache, telling `progress` how far along it is (0 to 1, or -1 when the laptop
     * doesn't say how big it is). Off the main thread; stops at once when the caller is cancelled. Throws on failure.
     */
    suspend fun download(context: Context, offer: Offer, progress: (Float) -> Unit): File = withContext(Dispatchers.IO) {
        downloadedCode = 0
        val dir = File(context.cacheDir, "update").apply { deleteRecursively(); mkdirs() }
        val file = File(dir, "AirVite.apk")
        (if (offer.github) Net.web else Net.client).prepareGet(offer.apk) {
            timeout { connectTimeoutMillis = 8_000; socketTimeoutMillis = 30_000; requestTimeoutMillis = Long.MAX_VALUE }
        }.execute { res ->
            if (!res.status.isSuccess()) throw PeerError(res.status.value, "${offer.from} didn't send the update")
            val total = res.contentLength() ?: -1L
            if (total > MAX_APK_BYTES) throw IllegalStateException("too big")
            res.bodyAsChannel().toInputStream().use { input ->
                file.outputStream().use { out ->
                    val buffer = ByteArray(64 * 1024)
                    var done = 0L
                    var shown = -1
                    while (true) {
                        ensureActive()
                        val n = input.read(buffer)
                        if (n < 0) break
                        out.write(buffer, 0, n)
                        done += n
                        if (done > MAX_APK_BYTES) throw IllegalStateException("too big")
                        // Only whole percents, so the screen isn't asked to redraw for every 64 KB.
                        val percent = if (total > 0) (done * 100 / total).toInt() else -1
                        if (percent != shown) { shown = percent; progress(if (total > 0) percent / 100f else -1f) }
                    }
                }
            }
        }
        downloadedCode = offer.versionCode
        file
    }

    /**
     * Whether the downloaded file is a newer LANDrop made by whoever made this one: null when it is, else why not, in
     * words for people. Its package name must be ours, its build higher, and every certificate it's signed with one
     * this installed app is signed with, so a laptop (or anyone answering as one) can't hand over another app.
     */
    fun verify(context: Context, file: File): String? = runCatching {
        val pm = context.packageManager
        val info = archive(pm, file.path, PackageManager.GET_SIGNING_CERTIFICATES) ?: return "That download isn't a working app"
        if (info.packageName != context.packageName) return "That download isn't AirVite"
        if (info.longVersionCode <= BuildConfig.VERSION_CODE) return "That download isn't newer than this version"
        // Some Android versions leave a file's signing info out; the older way still reads it.
        @Suppress("DEPRECATION")
        val signers = info.signingInfo?.apkContentsSigners?.toList()
            ?: archive(pm, file.path, PackageManager.GET_SIGNATURES)?.signatures?.toList().orEmpty()
        if (signers.isEmpty()) return "Couldn't tell who made that download"
        val ours = signers.all { pm.hasSigningCertificate(context.packageName, sha256(it.toByteArray()), PackageManager.CERT_INPUT_SHA256) }
        if (!ours) return "That update is signed differently from this app, so it wasn't installed"
        null
    }.getOrElse { "Couldn't check that download" }

    private fun archive(pm: PackageManager, path: String, flags: Int): PackageInfo? =
        if (Build.VERSION.SDK_INT >= 33) pm.getPackageArchiveInfo(path, PackageManager.PackageInfoFlags.of(flags.toLong()))
        else @Suppress("DEPRECATION") pm.getPackageArchiveInfo(path, flags)

    private fun sha256(bytes: ByteArray) = MessageDigest.getInstance("SHA-256").digest(bytes)

    /** Android lets this app install others only once "Install unknown apps" is on for it. */
    fun allowed(context: Context) = runCatching { context.packageManager.canRequestPackageInstalls() }.getOrDefault(false)

    /** Where "Install unknown apps" is turned on for LANDrop. */
    fun allowIntent(context: Context) =
        Intent(android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, android.net.Uri.parse("package:${context.packageName}"))

    /**
     * Hands the verified file to Android's installer, which asks the person to confirm. `failed` hears why it didn't
     * install, if it didn't; when it does, Android replaces this app and restarts it, so there's nothing to hear.
     * The installer showing, or failing to, ends the update in `progress`.
     */
    private suspend fun install(context: Context, file: File, failed: (String) -> Unit) {
        val app = context.applicationContext
        val action = "${app.packageName}.UPDATE_STATUS"
        val installer = app.packageManager.packageInstaller
        val id = withContext(Dispatchers.IO) {
            val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL).apply {
                setAppPackageName(app.packageName)
                setSize(file.length())
            }
            val id = installer.createSession(params)
            runCatching {
                installer.openSession(id).use { session ->
                    session.openWrite("AirVite.apk", 0, file.length()).use { out ->
                        file.inputStream().use { it.copyTo(out) }
                        session.fsync(out)
                    }
                }
            }.onFailure { installer.abandonSession(id); throw it }
            id
        }
        val receiver = object : BroadcastReceiver() {
            override fun onReceive(c: Context, intent: Intent) {
                // An earlier session left open (the person went away from its installer) hears this action too.
                if (intent.getIntExtra(PackageInstaller.EXTRA_SESSION_ID, -1) != id) return
                when (val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)) {
                    // Android's own "Do you want to update this app?": shown over LANDrop, which is open.
                    PackageInstaller.STATUS_PENDING_USER_ACTION -> {
                        val confirm = if (Build.VERSION.SDK_INT >= 33) intent.getParcelableExtra(Intent.EXTRA_INTENT, Intent::class.java)
                        else @Suppress("DEPRECATION") intent.getParcelableExtra(Intent.EXTRA_INTENT)
                        runCatching { c.startActivity(confirm!!.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
                            .onFailure { done(c); failed("Couldn't open the installer") }
                        _progress.value = null
                    }
                    PackageInstaller.STATUS_SUCCESS -> done(c)
                    else -> {
                        // Cancelled: the download is kept, so Update opens the installer again without getting it again.
                        done(c, keep = status == PackageInstaller.STATUS_FAILURE_ABORTED)
                        failed(if (status == PackageInstaller.STATUS_FAILURE_ABORTED) "Update cancelled" else "Android didn't install the update")
                    }
                }
            }

            private fun done(c: Context, keep: Boolean = false) {
                runCatching { c.applicationContext.unregisterReceiver(this) }
                if (!keep) { downloadedCode = 0; file.parentFile?.deleteRecursively() }
                _progress.value = null
            }
        }
        ContextCompat.registerReceiver(app, receiver, IntentFilter(action), ContextCompat.RECEIVER_NOT_EXPORTED)
        runCatching {
            // Mutable so the installer can add its answer; aimed at this app alone, as Android requires of that.
            val sender = PendingIntent.getBroadcast(app, id, Intent(action).setPackage(app.packageName), PendingIntent.FLAG_UPDATE_CURRENT or (if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0))
            installer.openSession(id).use { it.commit(sender.intentSender) }
        }.onFailure {
            runCatching { app.unregisterReceiver(receiver) }
            runCatching { installer.abandonSession(id) }
            throw it
        }
    }
}
