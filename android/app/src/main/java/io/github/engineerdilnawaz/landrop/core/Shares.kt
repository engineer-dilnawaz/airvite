package io.github.engineerdilnawaz.landrop.core

import android.content.Context
import io.github.engineerdilnawaz.landrop.crypto.GuestCrypto
import io.github.engineerdilnawaz.landrop.crypto.PairCrypto
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.server.application.ApplicationCall
import io.ktor.server.response.respond
import io.ktor.server.websocket.DefaultWebSocketServerSession
import io.ktor.websocket.Frame
import io.ktor.websocket.close
import io.ktor.websocket.readBytes
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonObject
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean

/** One file of a share link: its id (16 chars, like message ids), what the page is told of it, and where it's read from (a content URI, never copied). */
data class ShareFile(val id: String, val name: String, val size: Long, val mime: String, val ratio: Float?, val seconds: Int?, val uri: String)

/**
 * A share link (guest contract, "Share links"): `key` is the 32-byte share key (b64u) that sits in the link after `#`
 * and opens its viewers' hellos; `until` null = until stopped. `files` may hold only the first file (lists), `fileCount` how many it has.
 */
data class Share(
    val id: String, val key: String, val text: String, val files: List<ShareFile>, val isPrivate: Boolean, val until: Long?,
    val createdAt: Long, val stoppedAt: Long? = null, val fileCount: Int = files.size,
    /** How long it was given when made or last changed (one of [Shares.EXPIRY_MS]); null = until stopped. */
    val lasts: Long? = until?.let { it - createdAt },
)

/** Someone asking to open a private link: `who` = their pass hash, or a per-connection id when they came without one. */
data class ShareRequest(val shareId: String, val who: String, val name: String, val ua: String, val state: String, val at: Long)

/** Someone shown a link ("Opened by"): their name (null for views kept before names were), browser and when. */
data class ShareViewer(val who: String, val name: String?, val ua: String, val at: Long?)

/** A share link as the list shows it: its first four files, its views and its waiting requests. */
data class ShareSummary(val share: Share, val views: Int, val pending: Int)

/**
 * Share links: a read-only bundle (text + files) anyone on the Wi-Fi opens from a link or QR, served from this phone
 * over the guest channel (same handshake, same sealing, same file reads as [Guests]; wire contract in
 * docs/superpowers/specs/2026-12-27-guest-v0-contract.md, "Share links"). The share key is in the link after `#` and
 * never reaches this phone's server; every frame after the handshake and every file body is sealed (ChaCha20-Poly1305:
 * encrypted and authenticated, meaning only that someone holding the key sealed it). Nothing here is signed. Plain
 * (neither encrypted nor signed): the hello's routing fields (the share id), `denied`, the ticket header, sizes and
 * timing, and a `/g/plain` download the viewer asked for. Files are never copied: they're read where they were picked,
 * through persisted read grants, and a file whose grant is gone reads as 404.
 */
class Shares(
    private val context: Context,
    private val store: Store,
    private val scope: CoroutineScope,
    private val loop: CoroutineDispatcher,
    private val guests: Guests,
    private val selfName: () -> String,
    /** This phone's address on the Wi-Fi, like http://192.168.0.42:4545; null with none. */
    private val address: () -> String?,
    /** Its address on the hotspot it gives out, when there's one besides [address]. */
    private val hotspot: () -> String? = { null },
    /** Someone asks to open a private link (a notification on "Share requests"). */
    private val onRequest: (Share, ShareRequest) -> Unit = { _, _ -> },
    /** A request was answered: its notification goes. */
    private val onAnswered: (String, String) -> Unit = { _, _ -> },
) {
    /**
     * A viewer's connection after its handshake: its share, who it is, and whether it's been shown the share (only then
     * do its ticket's file reads work). `told`: it was answered `waiting`, so an Allow may now send it `shared`.
     */
    private class Conn(val session: Guests.Session, val shareId: String, val who: String, val name: String?, val ua: String) {
        val shared = AtomicBoolean(false)
        @Volatile var told = false
        /** Its end while it's open: told `stopped`, then closed; started again when the end changes. */
        @Volatile var ender: Job? = null
    }
    /** Open viewers' connections, by their ticket. */
    private val conns = ConcurrentHashMap<String, Conn>()
    /** One-use plain download links (/g/plain/<token>) a viewer asked for over their sealed socket. */
    private data class Plain(val ticket: String, val fileId: String, val until: Long)
    private val plains = ConcurrentHashMap<String, Plain>()
    /** Files taken out of a live link ("share id/file id"), so a read of one still going is cut off mid-body. */
    private val removed = ConcurrentHashMap.newKeySet<String>()

    /**
     * A viewer's socket, from its hello (`s` = the share id; `box` sealed with keys from the share key) to its end. As
     * for a guest: anything wrong ends this socket alone, and Guests.serve closes it.
     */
    suspend fun serve(s: DefaultWebSocketServerSession, hello: JsonObject, serverRandom: ByteArray, eph: GuestCrypto.Ephemeral, named: (String) -> Unit = {}) {
        suspend fun deny(why: String) = s.send(Frame.Text(buildJsonObject { put("t", "denied"); put("why", why) }.toString()))
        if (hello["v"]?.jsonPrimitive?.longOrNull != GuestCrypto.VERSION.toLong()) return deny(Guests.OUT_OF_DATE)
        val shareId = hello.str("s").orEmpty()
        val share = withContext(loop) { runCatching { store.share(shareId) }.getOrNull() }
        val opened = share?.let { sh -> runCatching { PairCrypto.unb64(sh.key) }.getOrNull()?.let { guests.opener(hello, serverRandom, eph)?.invoke(it) } }
        val inner = opened?.first
        val ua = inner?.str("ua").orEmpty().take(400)
        val name = viewerName(inner?.str("name"))
        // What the connection journal calls this viewer ("Chrome on Android" without a name), once its box is open.
        if (opened != null) named(viewerTitle(name, ua))
        // Its guest pass, when it came through the site sealed to this phone, for one of its addresses and this share:
        // the same browser is then the same `who` each time (its decision kept); else this connection alone.
        val own = listOfNotNull(address(), hotspot()).map { it.removePrefix("http://") }
        val pass = inner?.let { Guests.sealedPass(it.str("pass"), store.identity.privateKey, PairCrypto.unb64(store.identity.publicKey), shareId, own) }
        val who = pass ?: ("c:" + PairCrypto.b64(GuestCrypto.random(12)))
        val mine = opened?.let { (_, inbound, h2g) -> Guests.Session(s, inbound, h2g, PairCrypto.b64(GuestCrypto.random(32)), GuestCrypto.random(32)) }
        val conn = mine?.let { Conn(it, shareId, who, name, ua) }
        // Decided, kept and (when it's let in or waits) made an open connection in one step on the loop, where the
        // owner's answers run too, so an answer never misses it.
        val answer = withContext(loop) {
            val now = System.currentTimeMillis()
            val known = share?.let { store.shareRequest(it.id, who) }
            val a = decide(share, opened != null, now, known, name, share?.let { store.pendingShareRequests(it.id) } ?: 0, selfName())
            when (a) {
                is Answer.Waiting -> {
                    // Back without a name while already asking: still asking under the name it had.
                    val r = ShareRequest(shareId, who, name ?: known!!.name, ua, PENDING, now)
                    store.putShareRequest(r)
                    conns[conn!!.session.ticket] = conn
                    scope.launch { runCatching { onRequest(share!!, r) } }
                }
                is Answer.Shared -> {
                    store.addShareView(shareId, who, name ?: known?.name ?: browserName(ua), ua, now)
                    conns[conn!!.session.ticket] = conn
                }
                else -> {}
            }
            a
        }
        when (answer) {
            is Answer.Denied -> return deny(answer.why)
            is Answer.Refused -> {
                runCatching { mine!!.send(refused(answer.why)) }
                return
            }
            is Answer.Waiting -> {
                mine!!.send(waiting())
                conn!!.told = true
                // Allowed between being kept and `waiting` reaching them: let in now.
                withContext(loop) { store.shareRequest(shareId, who) }?.takeIf { it.state == ALLOWED }?.let { show(conn, shareId) }
            }
            is Answer.Shared -> show(conn!!, shareId)
        }
        val session = mine ?: return
        val me = conn ?: return
        val ping = s.launch {
            while (true) {
                delay(PING_MS)
                session.send("""{"t":"ping"}""")
            }
        }
        try {
            for (frame in s.incoming) when (frame) {
                is Frame.Binary -> {
                    // Opened in order, always, so the counters stay in step; heard only once it's been shown the share.
                    val o = session.inbound.open(frame.readBytes())
                    if (o is GuestCrypto.Json && me.shared.get()) heard(me, wire.parseToJsonElement(o.text).jsonObject)
                }
                is Frame.Text -> throw IllegalArgumentException("Plain frame after the handshake")
                else -> {}
            }
        } finally {
            ping.cancel()
            me.ender?.cancel()
            conns.remove(session.ticket, me)
            plains.values.removeIf { it.ticket == session.ticket }
        }
    }

    /** The share, sealed, with this connection's ticket and file key; and its end, if it has one, while it's open. */
    private suspend fun show(conn: Conn, shareId: String) {
        if (!conn.shared.compareAndSet(false, true)) return
        sendShared(conn, withContext(loop) { store.share(shareId) })
    }

    /**
     * `shared` to a connection already shown the share, again, after the owner changed it (its end, its files, who can
     * open it): the same ticket and file key, so the page replaces what it shows in place.
     */
    private fun reshow(shareId: String) {
        val share = store.share(shareId)
        // Checked again as it goes: one moved back to waiting meanwhile isn't shown it.
        for (c in conns.values.filter { it.shareId == shareId && it.shared.get() }) scope.launch { runCatching { if (c.shared.get()) sendShared(c, share) } }
    }

    private suspend fun sendShared(conn: Conn, share: Share?) {
        if (share == null || !live(share, System.currentTimeMillis())) {
            runCatching { conn.session.send("""{"t":"stopped"}""") }
            runCatching { conn.session.s.close() }
            return
        }
        conn.session.send(buildJsonObject {
            put("t", "shared"); put("ticket", conn.session.ticket); put("fileKey", PairCrypto.b64(conn.session.fileKey))
            putJsonObject("host") {
                put("name", selfName())
                put("face", store.identity.id)
                runCatching { java.io.File(context.applicationInfo.sourceDir).length() }.getOrNull()?.takeIf { it > 0 }?.let { put("apkSize", it) }
            }
            putJsonObject("share") {
                put("id", share.id); put("text", share.text)
                put("files", buildJsonArray {
                    for (f in share.files) add(buildJsonObject {
                        put("id", f.id); put("name", f.name); put("size", f.size); put("mime", f.mime)
                        f.ratio?.let { put("ratio", it) }
                        f.seconds?.let { put("seconds", it) }
                    })
                })
                if (share.until != null) put("until", share.until) else put("until", JsonNull)
                put("private", share.isPrivate)
            }
        }.toString())
        // Its end while it's open: told `stopped`, then closed. Gone with the socket; a changed end replaces it.
        conn.ender?.cancel()
        conn.ender = share.until?.let { until ->
            conn.session.s.launch {
                delay((until - System.currentTimeMillis()).coerceAtLeast(0))
                runCatching { conn.session.send("""{"t":"stopped"}""") }
                runCatching { conn.session.s.close() }
            }
        }
    }

    /** What a viewer shown the share may ask: a plain link for a big file on an iPhone, or a guest invite. Anything else is ignored. */
    private suspend fun heard(conn: Conn, o: JsonObject) {
        when (o.str("t")) {
            // UNENCRYPTED once used: asked for only over this sealed socket, for a file of this share at least
            // PLAIN_MIN_BYTES, after the viewer said yes on their page.
            "plain" -> {
                val id = o.str("id").orEmpty()
                val f = withContext(loop) { servedFile(conn.shareId, id) }
                if (f == null || f.size < Guests.PLAIN_MIN_BYTES) {
                    conn.session.send(buildJsonObject { put("t", "plain"); put("id", id); put("why", "This file can't be saved that way.") }.toString())
                    return
                }
                val now = System.currentTimeMillis()
                plains.values.removeIf { it.until < now }
                val token = PairCrypto.b64(GuestCrypto.random(32))
                plains[token] = Plain(conn.session.ticket, id, now + Guests.PLAIN_MS)
                conn.session.send(buildJsonObject { put("t", "plain"); put("id", id); put("token", token) }.toString())
            }
            // "Join as guest": a guest invite as Devices → Invite a guest makes, at the address this viewer reached.
            "join" -> {
                val direct = guests.invite() ?: return
                val host = conn.session.s.call.request.headers[HttpHeaders.Host]
                val wifi = address()
                val spot = hotspot()
                val at = if (spot != null && wifi != null && host != null && spot.removePrefix("http://") == host) direct.replaceFirst(wifi, spot) else direct
                conn.session.send(buildJsonObject { put("t", "invite"); put("url", guests.siteLink(at)) }.toString())
            }
            else -> {}
        }
    }

    /** The owner allows or rejects a request: kept, and sent to every open connection of that `who`. For this share only. */
    fun answer(shareId: String, who: String, allow: Boolean) {
        scope.launch(loop) {
            runCatching {
                if (!store.setShareRequestState(shareId, who, if (allow) ALLOWED else REJECTED)) return@runCatching
                runCatching { onAnswered(shareId, who) }
                val waiting = conns.values.filter { it.shareId == shareId && it.who == who && it.told && !it.shared.get() }
                if (allow && waiting.isNotEmpty()) store.addShareView(shareId, who, store.shareRequest(shareId, who)?.name ?: browserName(waiting[0].ua), waiting[0].ua, System.currentTimeMillis())
                for (c in waiting) scope.launch {
                    if (allow) runCatching { show(c, shareId) }
                    else {
                        runCatching { c.session.send(refused("${selfName()} didn't let you in.")) }
                        runCatching { c.session.s.close() }
                    }
                }
            }.onFailure { android.util.Log.w("Shares", "answer", it) }
        }
    }

    /**
     * A new share link: its files' read grants kept (never copied), then the link kept. Throws [IllegalStateException]
     * with a sentence to show when it can't be made. Off the main thread.
     */
    suspend fun create(text: String, files: List<ShareFile>, isPrivate: Boolean, lasts: Long?): Share = withContext(Dispatchers.IO) {
        val words = text.trim().take(MAX_TEXT_LENGTH)
        check(words.isNotEmpty() || files.isNotEmpty()) { "Add a file or a message first." }
        check(files.size <= MAX_FILES) { "A link can hold at most $MAX_FILES files." }
        holdGrants(files)
        val share = fresh(words, files, isPrivate, lasts, System.currentTimeMillis())
        withContext(loop) { store.addShare(share) }
        share
    }

    /**
     * Files' read grants kept (never copied), as for a new link. Throws [IllegalStateException] with a sentence to show
     * when Android would have to drop others to keep them.
     */
    private fun holdGrants(files: List<ShareFile>) {
        val resolver = context.contentResolver
        // Android keeps at most MAX_GRANTS files readable past a restart for each app, and drops the oldest past that
        // (maybe one a chat still streams): refused rather than squeezing others out.
        val held = runCatching { resolver.persistedUriPermissions.map { it.uri.toString() }.toSet() }.getOrDefault(emptySet())
        val fresh = files.map { it.uri }.distinct().count { it !in held }
        check(held.size + fresh <= MAX_GRANTS) { "Android lets AirVite keep at most $MAX_GRANTS files shared. Delete an old link or pick fewer files." }
        // A file shared into the app by another app may not offer a lasting grant: it then reads only until the app restarts.
        for (f in files) runCatching { resolver.takePersistableUriPermission(android.net.Uri.parse(f.uri), android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION) }
    }

    // ---------- Changing a live link (contract, "Share link editing") ----------

    /**
     * Who can open a live link changed. Public → private: every viewer shown it who isn't already allowed must ask
     * ([mustAsk]): a pending request kept (named as in their hello, else by their browser), sealed `waiting`, their
     * ticket's reads refused from now (a read going on is cut off), and the owner told as for any request. Private →
     * public: everyone waiting is let in and each of their open connections gets `shared`.
     */
    fun setPrivate(shareId: String, isPrivate: Boolean) {
        scope.launch(loop) {
            runCatching {
                val share = store.share(shareId, files = false)?.takeIf { live(it, System.currentTimeMillis()) && it.isPrivate != isPrivate } ?: return@runCatching
                if (!store.setSharePrivate(shareId, isPrivate)) return@runCatching
                val now = System.currentTimeMillis()
                val open = conns.values.filter { it.shareId == shareId }
                if (isPrivate) {
                    val shown = open.filter { it.shared.get() }
                    val asking = mustAsk(shown.map { it.who }) { store.shareRequest(shareId, it)?.state == ALLOWED }
                    for (who in asking) {
                        val mine = shown.filter { it.who == who }
                        val first = mine.first()
                        val r = ShareRequest(shareId, who, first.name ?: deviceName(first.ua), first.ua, PENDING, now)
                        store.putShareRequest(r)
                        for (c in mine) {
                            c.shared.set(false)
                            c.told = true
                            c.ender?.cancel()
                            plains.values.removeIf { it.ticket == c.session.ticket }
                            scope.launch { runCatching { c.session.send(waiting()) } }
                        }
                        scope.launch { runCatching { onRequest(share.copy(isPrivate = true), r) } }
                    }
                } else {
                    val let = store.allowPendingShareRequests(shareId)
                    for (who in let) runCatching { onAnswered(shareId, who) }
                    for (c in open.filter { !it.shared.get() && it.told && it.who in let }) {
                        store.addShareView(shareId, c.who, store.shareRequest(shareId, c.who)?.name ?: browserName(c.ua), c.ua, now)
                        scope.launch { runCatching { show(c, shareId) } }
                    }
                }
            }.onFailure { android.util.Log.w("Shares", "setPrivate", it) }
        }
    }

    /** How long a live link lasts changed: its new end counts from now ([relast]); open viewers get a fresh `shared`. */
    fun setLasts(shareId: String, lasts: Long?) {
        scope.launch(loop) {
            runCatching {
                val share = store.share(shareId, files = false)?.takeIf { live(it, System.currentTimeMillis()) } ?: return@runCatching
                val changed = relast(share, lasts, System.currentTimeMillis())
                if (store.setShareUntil(shareId, changed.until, changed.lasts)) reshow(shareId)
            }.onFailure { android.util.Log.w("Shares", "setLasts", it) }
        }
    }

    /**
     * A file taken out of a link: reads of it 404 at once and one going on is cut off ([cutOff]); open viewers get a
     * fresh `shared` without it. Refused for the last file of a link without text ([canRemove]). Its read grant is
     * given back when nothing else reads it.
     */
    fun removeFile(shareId: String, fileId: String) {
        scope.launch(loop) {
            runCatching {
                val uri = store.removeShareFile(shareId, fileId) ?: return@runCatching
                removed += "$shareId/$fileId"
                plains.values.removeIf { p -> p.fileId == fileId && conns[p.ticket]?.shareId == shareId }
                reshow(shareId)
                if (uri !in store.unsentSources() + store.shareSources()) withContext(Dispatchers.IO) {
                    runCatching { context.contentResolver.releasePersistableUriPermission(android.net.Uri.parse(uri), android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION) }
                    keptFile(context, uri)?.delete()
                }
            }.onFailure { android.util.Log.w("Shares", "removeFile", it) }
        }
    }

    /**
     * More files put in a live link by its owner: read where they are, never copied (as at creation: one made here comes
     * already kept by [keepMade]), after the ones it has; open viewers get a fresh `shared` with them. Throws
     * [IllegalStateException] with a sentence to show when they can't be added ([addProblem]); anything kept for them
     * then goes. Off the main thread.
     */
    suspend fun addFiles(shareId: String, files: List<ShareFile>): Unit = withContext(Dispatchers.IO) {
        try {
            val share = withContext(loop) { store.share(shareId, files = false) }
            addProblem(share, files.size, System.currentTimeMillis())?.let { throw IllegalStateException(it) }
            holdGrants(files)
            withContext(loop) {
                check(store.addShareFiles(shareId, files)) { "This link has ended." }
                reshow(shareId)
            }
        } catch (e: Throwable) {
            // Made here for this link only (a fresh name each), so nothing else reads them.
            for (f in files) keptFile(context, f.uri)?.delete()
            throw e
        }
    }

    /**
     * Use again, for a stopped or expired link: a NEW link (new id, key and address) with the same text, the files of it
     * that can still be read, the same privacy and the same length counted from now. The old one stays ended. Throws
     * [IllegalStateException] with a sentence to show when nothing of it can be shared any more. Off the main thread.
     */
    suspend fun again(shareId: String): Share {
        val old = withContext(loop) { store.share(shareId) } ?: throw IllegalStateException("This link is gone.")
        val files = old.files.filter { readable(it.uri) }.map { it.copy(id = PairCrypto.b64(GuestCrypto.random(12))) }
        check(old.text.isNotBlank() || files.isNotEmpty()) { "Its files can't be read any more." }
        return create(old.text, files, old.isPrivate, old.lasts)
    }

    /** The owner stops a link: its open viewers are told `stopped` and closed, and its files read as 404 from now. */
    fun stop(shareId: String) {
        scope.launch(loop) {
            runCatching { store.stopShare(shareId, System.currentTimeMillis()) }.onFailure { android.util.Log.w("Shares", "stop", it) }
            ended(shareId)
        }
    }

    /** A link deleted for good (stopped first if it wasn't): its files' read grants are given back unless something else still reads them. */
    fun delete(shareId: String) {
        scope.launch(loop) {
            runCatching {
                store.stopShare(shareId, System.currentTimeMillis())
                ended(shareId)
                val uris = store.deleteShare(shareId)
                val needed = store.unsentSources() + store.shareSources()
                withContext(Dispatchers.IO) {
                    for (u in uris.toSet() - needed) {
                    runCatching { context.contentResolver.releasePersistableUriPermission(android.net.Uri.parse(u), android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION) }
                    // One made here for it (keepMade) goes with it.
                    keptFile(context, u)?.delete()
                }
                }
            }.onFailure { android.util.Log.w("Shares", "delete", it) }
        }
    }

    private fun ended(shareId: String) {
        for (c in conns.values.filter { it.shareId == shareId }) {
            conns.remove(c.session.ticket, c)
            plains.values.removeIf { it.ticket == c.session.ticket }
            scope.launch {
                runCatching { c.session.send("""{"t":"stopped"}""") }
                runCatching { c.session.s.close() }
            }
        }
    }

    /** The link to give out for a share at this phone's Wi-Fi (or hotspot) address: through the site, or `offline` straight here. Null without an address. */
    fun link(share: Share, atHotspot: Boolean, offline: Boolean): String? {
        val wifi = address()
        val at = (if (atHotspot) hotspot() ?: wifi else wifi) ?: return null
        val direct = directLink(at.removePrefix("http://"), share.id, share.key, share.isPrivate)
        return if (offline) direct else siteLink(at.removePrefix("http://"), share.id, share.key, store.identity.publicKey, share.isPrivate)
    }

    // ---------- HTTP ----------

    /** Whether a file read's ticket is one of a viewer's (so this answers it, not Guests). */
    fun owns(call: ApplicationCall): Boolean = conns.containsKey(call.request.headers[Guests.TICKET_HEADER].orEmpty())

    /**
     * One of a share's files, to a viewer shown that share, sealed with their connection's file key exactly as a
     * guest's host files are (/g/file, ?size=, Range). 401 for a ticket not shown a share yet; 404 for a file of
     * another share, a stopped or expired share, or a file that can't be read any more (its grant lost, deleted).
     */
    suspend fun file(call: ApplicationCall) {
        val conn = conns[call.request.headers[Guests.TICKET_HEADER].orEmpty()]?.takeIf { it.shared.get() } ?: return call.respond(HttpStatusCode.Unauthorized)
        val id = call.parameters["id"].orEmpty()
        val f = withContext(loop) { servedFile(conn.shareId, id) }
            ?: return call.respond(HttpStatusCode.NotFound)
        if (!readable(f.uri)) return call.respond(HttpStatusCode.NotFound)
        val ticket = conn.session.ticket
        guests.sealedFile(call, conn.session.fileKey, f.id, f.mime, f.size, null, f.uri, alive = { stillReads(ticket, conn, id) })
    }

    /** Whether a read going on may go on: its connection still open and shown the share, and the file still in it. */
    private fun stillReads(ticket: String, conn: Conn, fileId: String) =
        conns[ticket] === conn && conn.shared.get() && "${conn.shareId}/$fileId" !in removed

    /** A plain link a viewer asked for: once, within PLAIN_MS, while their connection lasts and the share is live. False when it isn't one of ours. */
    suspend fun plain(call: ApplicationCall, token: String): Boolean {
        val p = plains.remove(token) ?: return false
        val conn = conns[p.ticket]?.takeIf { it.shared.get() && p.until >= System.currentTimeMillis() }
        val f = conn?.let { c -> withContext(loop) { servedFile(c.shareId, p.fileId) } }
            ?.takeIf { it.size >= Guests.PLAIN_MIN_BYTES && readable(it.uri) }
        if (f == null) call.respond(HttpStatusCode.NotFound) else guests.plainFile(call, f.name, f.mime, f.size, null, f.uri, alive = { stillReads(p.ticket, conn, p.fileId) })
        return true
    }

    /** The file `fileId` of the share a connection views, while that share is live ([fileFor]); on the loop. */
    private fun servedFile(shareId: String, fileId: String): ShareFile? {
        val share = store.share(shareId, files = false) ?: return null
        return fileFor(share.copy(files = listOfNotNull(store.shareFile(shareId, fileId))), shareId, fileId, System.currentTimeMillis())
    }

    /** Whether a file can still be read through its grant. */
    private suspend fun readable(uri: String): Boolean = withContext(Dispatchers.IO) {
        runCatching { context.contentResolver.openFileDescriptor(android.net.Uri.parse(uri), "r")?.use { true } }.getOrNull() == true
    }

    private fun waiting() = buildJsonObject { put("t", "waiting"); putJsonObject("host") { put("name", selfName()) } }.toString()

    private fun refused(why: String) = buildJsonObject { put("t", "refused"); put("why", why) }.toString()

    private fun JsonObject.str(key: String) = runCatching { this[key]?.jsonPrimitive?.contentOrNull }.getOrNull()

    /** How a share hello is answered: plain `denied`, sealed `shared` (a view), sealed `refused` then closed, or sealed `waiting` (a request kept). */
    sealed interface Answer {
        data class Denied(val why: String) : Answer
        data object Shared : Answer
        data class Refused(val why: String) : Answer
        data object Waiting : Answer
    }

    companion object {
        /** As the protocol's SHARE_EXPIRY_MS: how long a link can last, the first the default; null = until stopped. */
        val EXPIRY_MS: List<Long?> = listOf(24 * 3_600_000L, 3_600_000L, 7 * 24 * 3_600_000L, null)
        /** As SHARE_MAX_FILES. */
        const val MAX_FILES = 500
        /** As SHARE_MAX_PENDING: requests waiting at once per private link. */
        const val MAX_PENDING = 20
        /** Files Android keeps readable past a restart for each app. */
        const val MAX_GRANTS = 512
        const val PENDING = "pending"
        const val ALLOWED = "allowed"
        const val REJECTED = "rejected"
        const val INVALID = "This link isn't valid. Ask for a new one."
        const val STOPPED = "This link was stopped."
        const val EXPIRED = "This link has expired."
        const val NO_NAME = "Type your name to ask for this link."
        const val TOO_MANY = "Too many people are waiting. Try again later."
        private const val PING_MS = 20_000L

        /** Whether a share is still served at `now`: not stopped, not past its end. */
        /**
         * A photo or video taken here, or a voice note recorded here, sits in the cache, which Android may clear, and a
         * Clipboard picture may be removed from the Copied list: kept
         * in the app's own files for as long as the link is (deleted with it), and its address there returned. Anything
         * picked from elsewhere is read where it is, as ever: its address comes back as it was.
         */
        fun keepMade(context: android.content.Context, uri: String, name: String): String {
            val authority = "content://${context.packageName}.files/"
            if (listOf("camera/", "voice/", "copied/").none { uri.startsWith(authority + it) }) return uri
            val dir = java.io.File(context.filesDir, "shared").apply { mkdirs() }
            val file = java.io.File(dir, "${java.util.UUID.randomUUID()}-${name.replace(Regex("[/\\\\]"), "_").takeLast(80)}")
            context.contentResolver.openInputStream(android.net.Uri.parse(uri))!!.use { i -> file.outputStream().use { i.copyTo(it) } }
            return androidx.core.content.FileProvider.getUriForFile(context, "${context.packageName}.files", file).toString()
        }

        /** The file behind an address keepMade gave, or null for anything else. */
        fun keptFile(context: android.content.Context, uri: String): java.io.File? {
            val prefix = "content://${context.packageName}.files/shared/"
            if (!uri.startsWith(prefix)) return null
            val name = android.net.Uri.decode(uri.removePrefix(prefix))
            return java.io.File(java.io.File(context.filesDir, "shared"), name).takeIf { !name.contains('/') && !name.contains("..") }
        }

        /** A new link's own: a new id and key, its end counted from `now`. */
        fun fresh(text: String, files: List<ShareFile>, isPrivate: Boolean, lasts: Long?, now: Long): Share =
            Share(PairCrypto.b64(GuestCrypto.random(16)), PairCrypto.b64(GuestCrypto.random(32)), text, files, isPrivate, lasts?.let { now + it }, now, lasts = lasts)

        /** A link given a new length: its end counts from `now`, not from when it was made. */
        fun relast(share: Share, lasts: Long?, now: Long): Share = share.copy(until = lasts?.let { now + it }, lasts = lasts)

        /** Public → private: which of the viewers shown it (by who) must ask now: everyone not already allowed. */
        fun mustAsk(shown: Collection<String>, allowed: (String) -> Boolean): Set<String> = shown.filterNot(allowed).toSet()

        /** Why `adding` more files can't go in a link now, or null when they can: it must be live and stay within MAX_FILES. */
        fun addProblem(share: Share?, adding: Int, now: Long): String? = when {
            share == null || !live(share, now) -> "This link has ended."
            adding <= 0 -> "Pick something to add."
            share.fileCount + adding > MAX_FILES -> "A link can hold at most $MAX_FILES files."
            else -> null
        }

        /** Whether a file may be taken out of a link: a link keeps its text or at least one file. */
        fun canRemove(share: Share): Boolean = share.text.isNotBlank() || share.fileCount > 1

        /**
         * A browser by what it is and runs on, from its user agent, for someone shown a link who gave no name: "Chrome on
         * Android", "Safari on iPhone"; just one of them when only one is known; else "Browser". As the laptop's browserName.
         */
        fun browserName(ua: String): String {
            val device = when {
                ua.contains("iPad") -> "iPad"
                ua.contains("iPhone") -> "iPhone"
                ua.contains("Android") -> "Android"
                ua.contains("Macintosh") || ua.contains("Mac OS") -> "Mac"
                ua.contains("Windows") -> "Windows"
                ua.contains("CrOS") -> "Chromebook"
                ua.contains("Linux") -> "Linux"
                else -> null
            }
            // Order matters: Edge, Opera and Samsung Internet also claim to be Chrome, and Chrome claims Safari.
            val browser = when {
                Regex("""Edg(e|A|iOS)?/""").containsMatchIn(ua) -> "Edge"
                ua.contains("OPR/") || ua.contains("OPT/") -> "Opera"
                ua.contains("SamsungBrowser/") -> "Samsung Internet"
                ua.contains("Firefox/") || ua.contains("FxiOS") -> "Firefox"
                ua.contains("Chrome/") || ua.contains("CriOS") -> "Chrome"
                ua.contains("Safari/") -> "Safari"
                else -> null
            }
            return when {
                browser != null && device != null -> "$browser on $device"
                else -> browser ?: device ?: "Browser"
            }
        }

        /** What older versions kept as the name of someone who gave none: shown by their browser instead now. */
        private val OLD_FALLBACKS = setOf("Browser", "iPhone", "iPad", "Android", "Mac", "Windows", "Linux", "Computer")

        /** Who opened a link, as "Opened by" names them: the name they gave, else their browser ([browserName]). */
        fun viewerTitle(name: String?, ua: String): String = name?.takeUnless { it.isBlank() || it in OLD_FALLBACKS } ?: browserName(ua)

        /** A browser's name from its user agent, for someone who gave none: "iPhone", "Android", "Mac", "Windows", else "Browser". */
        fun deviceName(ua: String): String = Guests.nameFor(ua).removeSuffix(" guest").let { if (it == "Guest") "Browser" else it }

        /**
         * A file read that ends the moment `alive` says no: the next read throws, so the response is destroyed mid-body
         * (a file taken out of its link, a viewer moved back to waiting, a link stopped).
         */
        fun cutOff(input: java.io.InputStream, alive: () -> Boolean): java.io.InputStream = object : java.io.FilterInputStream(input) {
            private fun check() { if (!alive()) throw java.io.IOException("No longer shared") }
            override fun read(): Int { check(); return super.read() }
            override fun read(b: ByteArray, off: Int, len: Int): Int { check(); return super.read(b, off, len) }
            override fun skip(n: Long): Long { check(); return super.skip(n) }
        }

        fun live(share: Share, now: Long): Boolean = share.stoppedAt == null && (share.until == null || now <= share.until)

        /** One of `share`'s files a viewer of `viewing` may read: only its own share's, only while it's live. */
        fun fileFor(share: Share?, viewing: String, fileId: String, now: Long): ShareFile? =
            share?.takeIf { it.id == viewing && live(it, now) }?.files?.firstOrNull { it.id == fileId }

        /** What a private link's viewer typed, as kept: no control characters, trimmed, 1–64 characters; else none. */
        fun viewerName(raw: String?): String? = raw?.filterNot { it.isISOControl() }?.trim()?.takeIf { it.length in 1..Guests.MAX_NAME }

        /**
         * How a share hello is answered (contract order): a box that didn't open (`opened`) or no such share is
         * invalid; then stopped; then expired; a public link is shown; a private one by who asked: allowed is shown,
         * rejected is refused (whatever name it gives now), no name is asked for one, a request already waiting waits
         * on, and past [MAX_PENDING] waiting nobody new is kept.
         */
        fun decide(share: Share?, opened: Boolean, now: Long, request: ShareRequest?, name: String?, pending: Int, host: String): Answer = when {
            share == null || !opened -> Answer.Denied(INVALID)
            share.stoppedAt != null -> Answer.Denied(STOPPED)
            share.until != null && now > share.until -> Answer.Denied(EXPIRED)
            !share.isPrivate -> Answer.Shared
            request?.state == ALLOWED -> Answer.Shared
            request?.state == REJECTED -> Answer.Refused("$host didn't let you in.")
            // Already asked (moved to waiting when the link went private, reloading its old public link with no name):
            // its request answers it, rather than being asked for a name again.
            request?.state == PENDING -> Answer.Waiting
            name == null -> Answer.Refused(NO_NAME)
            pending >= MAX_PENDING -> Answer.Refused(TOO_MANY)
            else -> Answer.Waiting
        }

        /** The link for the QR, Copy and Share: through the site, which adds the viewer's pass and moves on to [directLink]. */
        fun siteLink(at: String, id: String, key: String, hostKey: String, isPrivate: Boolean): String =
            "${Guests.GUEST_SITE}/s#h=$at&s=$id&k=$key&g=$hostKey" + if (isPrivate) "&m=p" else ""

        /** The offline code: straight to this phone, for a viewer without internet. */
        fun directLink(at: String, id: String, key: String, isPrivate: Boolean): String =
            "http://$at/g#s=$id&k=$key" + if (isPrivate) "&m=p" else ""

        /** A share's title in lists: its first file's name, "+N more", or the start of its text. */
        fun title(share: Share): String = when {
            share.fileCount == 0 || share.files.isEmpty() -> share.text.lineSequence().firstOrNull { it.isNotBlank() }?.trim()?.take(80) ?: "Link"
            share.fileCount == 1 -> share.files[0].name
            else -> "${share.files[0].name} +${share.fileCount - 1} more"
        }

        /** "ends in 23 h", "ends in 40 min", "ends in 6 days"; null for one that lasts until stopped. */
        fun endsIn(until: Long?, now: Long): String? {
            until ?: return null
            val left = (until - now).coerceAtLeast(0)
            val min = left / 60_000
            return when {
                min < 60 -> "ends in ${maxOf(1, min)} min"
                min < 48 * 60 -> "ends in ${(min + 59) / 60} h"
                else -> "ends in ${(min + 24 * 60 - 1) / (24 * 60)} days"
            }
        }
    }
}
