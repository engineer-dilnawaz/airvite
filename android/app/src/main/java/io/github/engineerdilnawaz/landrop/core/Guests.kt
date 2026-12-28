package io.github.engineerdilnawaz.landrop.core

import android.content.Context
import io.github.engineerdilnawaz.landrop.crypto.GuestCrypto
import io.github.engineerdilnawaz.landrop.crypto.PairCrypto
import io.ktor.http.ContentType
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.http.content.OutgoingContent
import io.ktor.http.headersOf
import io.ktor.http.withCharset
import io.ktor.server.application.ApplicationCall
import io.ktor.server.response.header
import io.ktor.server.response.respond
import io.ktor.server.response.respondBytes
import io.ktor.server.websocket.DefaultWebSocketServerSession
import io.ktor.utils.io.ByteWriteChannel
import io.ktor.utils.io.jvm.javaio.toOutputStream
import io.ktor.websocket.Frame
import io.ktor.websocket.close
import io.ktor.websocket.readBytes
import io.ktor.websocket.readText
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.flow.updateAndGet
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.sync.withPermit
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonObject
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicInteger

/**
 * Someone this phone hosts in a browser on its Wi-Fi: their id, the secrets their browser keeps (`token`, and `key`, the
 * 32-byte guest key their channel is sealed with, base64url), and when last here. `removed`: the owner removed them;
 * their secrets are forgotten (blank), their chat stays until cleared.
 */
@Serializable data class HostedGuest(val id: String, val token: String, val name: String, val ua: String, val lastSeen: Long, val removed: Boolean = false, val key: String = "")

/** An issue a guest filed from their page: its DevLog id, title and when, and its repo folder once known. */
@Serializable data class GuestIssue(val id: String, val title: String, val at: Long, val folder: String? = null)

/** The chat with a guest this phone hosts. */
fun guestChatId(guestId: String) = "guest:$guestId"
fun isGuestChat(chatId: String) = chatId.startsWith("guest:")
/** A guest's album as this phone keeps it: their page's id for it, made unique to them, as albums are grouped by id alone. */
fun guestAlbumId(guestId: String, id: String) = "guest:$guestId:$id"

/**
 * Guests: a browser on this Wi-Fi that joined from the QR code under Devices → Invite a guest, chatting with this phone
 * alone over a websocket (the wire contract in docs/superpowers/specs/2026-12-27-guest-v0-contract.md). Encrypted and
 * authenticated end to end (GuestCrypto, ChaCha20-Poly1305): the QR carries an invite key after `#` that never reaches
 * this phone's server in any form; every frame after the handshake, the pass and every file body are sealed. Plain (and
 * unauthenticated, nothing is signed): the page, the app's APK, the handshake's random values, ephemeral public keys and
 * routing ids, `denied`/`removed`, sizes and timing. Each connection's keys take a fresh ECDH secret (wire v2), so a
 * recording doesn't open with an invite or guest key learnt later; file bodies are sealed with a random file key made
 * per connection and sent only in its sealed welcome (wire v3), so they don't either. Files are never copied:
 * this phone's stay where they were picked and the browser reads them by range; the guest's stay in their browser and
 * this phone pulls the bytes it needs over the socket, a megabyte at a time.
 */
class Guests(
    private val context: Context,
    private val store: Store,
    private val scope: CoroutineScope,
    private val loop: CoroutineDispatcher,
    private val selfName: () -> String,
    /** This phone's address on the Wi-Fi, like http://192.168.0.42:4545; null with none. */
    private val address: () -> String?,
    private val onMessage: (Message) -> Unit,
    /** Someone is waiting to be let in ([asks] not empty) or no one is any more: a notification while the app isn't on screen. */
    private val onAsking: (Boolean) -> Unit = {},
) {
    /** An invite: its key (in the QR after `#`, never sent here) and until when it can be joined with. */
    private class Invite(val key: ByteArray, val until: Long)
    /** Invites, by their public id. */
    private val joins = ConcurrentHashMap<String, Invite>()

    /**
     * A guest's connection after its handshake: frames opened in order with the guest-to-host key, and sealed and sent
     * one at a time with the host-to-guest key (sealing order must be sending order, so the counters match). `ticket`:
     * what the page shows for its /g/file and /g/shot reads while this connection lasts; `fileKey`: what every file
     * body for this connection is sealed with, sent only in the sealed welcome and forgotten with the connection.
     */
    private class Session(val s: DefaultWebSocketServerSession, val inbound: GuestCrypto.Frames, h2g: ByteArray, val ticket: String, val fileKey: ByteArray) {
        private val outbound = GuestCrypto.Frames(h2g)
        private val lock = Mutex()
        suspend fun send(json: String) = lock.withLock { s.send(Frame.Binary(true, outbound.sealJson(json))) }
    }
    private val sockets = ConcurrentHashMap<String, Session>()
    /** Live connections' tickets: guest id and that connection's file key, by ticket. Gone with the connection. */
    private val tickets = ConcurrentHashMap<String, Pair<String, ByteArray>>()
    private val _live = MutableStateFlow<Set<String>>(emptySet())
    /** The guests whose browser is connected now. */
    val live: StateFlow<Set<String>> = _live

    /**
     * A browser joining with only a fresh invite (its saved login lost: storage cleared, Safari's 7-day wipe, another
     * browser) while this phone has past guests: the owner says whether it's one of them, [past], newest first. `name`:
     * what it'd be called as someone new.
     */
    data class GuestAsk(val id: String, val name: String, val past: List<HostedGuest>, val until: Long)
    private val _asks = MutableStateFlow<List<GuestAsk>>(emptyList())
    /** Browsers waiting for the owner's answer, oldest first: the sheet asks about the first. */
    val asks: StateFlow<List<GuestAsk>> = _asks
    /** Asks open now, at most [MAX_ASKS]: read and changed on the loop only. */
    private var asking = 0
    /** Each waiting browser's answer: a past guest's id, or [NEW]. */
    private val answers = ConcurrentHashMap<String, kotlinx.coroutines.CompletableDeferred<String>>()

    /** The owner's answer to [asks]: `guestId` a past guest whose chat this browser carries on, or null for someone new. */
    fun answer(askId: String, guestId: String?) {
        answers[askId]?.complete(guestId ?: NEW)
    }

    private class Pull(val guestId: String, val answers: Channel<ByteArray>, val id: String = "")
    private val pulls = ConcurrentHashMap<Int, Pull>()
    private val reqs = AtomicInteger(0)

    /**
     * Every guest kept, removed ones too (their chats stay until cleared); null when the list is there but can't be read,
     * which is then kept aside once ([KEPT_BROKEN]) and logged.
     */
    private fun read(): List<HostedGuest>? {
        val raw = store.setting(KEPT)
        parsedGuests(raw)?.let { return it }
        if (raw != null && store.setting(KEPT_BROKEN) == null) {
            store.setSetting(KEPT_BROKEN, raw)
            android.util.Log.e("Guests", "the guest list can't be read; it's kept aside and no guest can join until it's fixed")
        }
        return null
    }

    /** Every guest kept, removed ones too (their chats stay until cleared); none while the list can't be read. */
    fun all(): List<HostedGuest> = read().orEmpty()

    /** The guests this phone still hosts: not removed. */
    fun list(): List<HostedGuest> = all().filter { !it.removed }

    /** The guest a chat is with; null for any other chat, or one no longer kept. */
    fun guest(chatId: String): HostedGuest? =
        if (!isGuestChat(chatId)) null else chatId.removePrefix("guest:").let { id -> all().firstOrNull { it.id == id } }

    /** Written on the loop only, so two changes never overwrite each other. Never over a list that can't be read (fails closed). */
    private fun keep(guests: List<HostedGuest>) {
        if (read() == null) return
        store.setSetting(KEPT, wire.encodeToString(guests))
    }

    /**
     * A fresh invite, joinable for ten minutes and as often as needed meanwhile; null without a Wi-Fi address. `i` is
     * its public id; `k`, its 32-byte key, sits after `#`, so the browser never sends it anywhere.
     */
    fun invite(): String? {
        val at = address() ?: return null
        val now = System.currentTimeMillis()
        joins.entries.removeIf { it.value.until < now }
        val id = PairCrypto.b64(random(16))
        val key = random(32)
        joins[id] = Invite(key, now + JOIN_MS)
        android.util.Log.i("AirViteGuest", "invite $id")
        return "$at/g#i=$id&k=${PairCrypto.b64(key)}"
    }

    private class Denied(val why: String) : Exception(why)
    /** A hello from a guest the owner removed: told so, with who ended it. */
    private class Removed : Exception()

    /**
     * The owner removes a guest: their secret is forgotten so their saved credentials stop working, their page is told
     * `removed` and its socket closed, and they leave Devices' Guests. Their chat stays in Chats until cleared.
     */
    fun remove(guestId: String) {
        scope.launch(loop) {
            val all = all()
            if (all.none { it.id == guestId }) return@launch
            keep(all.map { if (it.id == guestId) it.copy(token = "", key = "", removed = true) else it })
            sockets.remove(guestId)?.let { session ->
                tickets.remove(session.ticket)
                _live.update { it - guestId }
                for (p in pulls.values) if (p.guestId == guestId) p.answers.close(PeerError(503, "Not here"))
                scope.launch {
                    runCatching { session.send(removedFrame()) }
                    runCatching { session.s.close() }
                }
            }
        }
    }

    /** A guest's chat was cleared on this phone: their page empties too, now if they're here. */
    fun cleared(chatId: String) {
        if (!isGuestChat(chatId)) return
        val s = sockets[chatId.removePrefix("guest:")] ?: return
        scope.launch { runCatching { s.send("""{"t":"cleared"}""") } }
    }

    private fun removedFrame() = buildJsonObject { put("t", "removed"); putJsonObject("host") { put("name", selfName()) } }.toString()

    /**
     * A guest let in: who, whether new, and their connection's guest-to-host frames (past the hello's box) and
     * host-to-guest key. No guest yet, and `joining` instead, when the owner is asked first who it is.
     */
    private class Admitted(val guest: HostedGuest?, val isNew: Boolean, val inbound: GuestCrypto.Frames, val h2g: ByteArray, val joining: Joining? = null)
    /** A browser with a fresh invite, waiting on the owner: its user agent, what it'd be called, and the past guests it may be. */
    private class Joining(val ua: String, val name: String, val past: List<HostedGuest>)

    /**
     * The guest a hello is from: one known by its id whose box opens with their guest key and holds their token, or a
     * new one whose box opens with a live invite's key. `serverRandom`: this connection's, sent in `hi`.
     */
    private fun admit(hello: JsonObject, serverRandom: ByteArray, eph: GuestCrypto.Ephemeral): Admitted {
        val now = System.currentTimeMillis()
        if (hello["v"]?.jsonPrimitive?.longOrNull != GuestCrypto.VERSION.toLong()) throw Denied(OUT_OF_DATE)
        val clientRandom = runCatching { PairCrypto.unb64(hello.str("r")!!) }.getOrNull()?.takeIf { it.size == 32 } ?: throw Denied(UNKNOWN)
        val box = runCatching { PairCrypto.unb64(hello.str("box")!!) }.getOrNull() ?: throw Denied(UNKNOWN)
        val guestPub = runCatching { PairCrypto.unb64(hello.str("e")!!) }.getOrNull() ?: throw Denied(UNKNOWN)
        // Throws on anything but a point on the curve.
        val shared = runCatching { GuestCrypto.agree(eph.secret, guestPub) }.getOrNull() ?: throw Denied(UNKNOWN)
        /** The box opened with keys from `base`, as the connection's first guest-to-host frame; null when it doesn't. */
        fun opened(base: ByteArray): Triple<JsonObject, GuestCrypto.Frames, ByteArray>? = runCatching {
            val (g2h, h2g) = GuestCrypto.sessionKeys(base, serverRandom, clientRandom, eph.pub, guestPub, shared)
            val inbound = GuestCrypto.Frames(g2h)
            Triple(obj((inbound.open(box) as GuestCrypto.Json).text), inbound, h2g)
        }.getOrNull()
        // An unreadable guest list: nobody joins (fail closed), rather than a write that forgets every guest.
        val all = read() ?: throw Denied(LIST_BROKEN)
        val id = hello.str("g")
        if (id != null) {
            // Removed: their secrets are forgotten, so they're known by their id alone, only to be told it's over.
            if (all.any { it.id == id && it.removed }) throw Removed()
            val known = all.firstOrNull { !it.removed && it.id == id && it.key.isNotEmpty() && it.token.isNotEmpty() } ?: throw Denied(UNKNOWN)
            val (inner, inbound, h2g) = opened(PairCrypto.unb64(known.key)) ?: throw Denied(UNKNOWN)
            val token = inner.str("token").orEmpty()
            if (!java.security.MessageDigest.isEqual(known.token.toByteArray(), token.toByteArray())) throw Denied(UNKNOWN)
            val ua = inner.str("ua").orEmpty().take(400)
            val now2 = known.copy(ua = ua.ifEmpty { known.ua }, lastSeen = now)
            keep(all.map { if (it.id == id) now2 else it })
            return Admitted(now2, false, inbound, h2g)
        }
        val invite = hello.str("i")?.let { joins[it] }?.takeIf { it.until >= now }
            ?: throw Denied(if (hello.str("i") != null) "This invite has expired. Ask for a new QR code." else UNKNOWN)
        val (inner, inbound, h2g) = opened(invite.key) ?: throw Denied("This invite can't be used. Ask for a new QR code.")
        val ua = inner.str("ua").orEmpty().take(400)
        val name = inner.str("name")?.trim()?.take(40)?.takeIf { it.isNotEmpty() } ?: nameFor(ua)
        // Past guests not here now: it may be one of them, whose saved login this browser lost. Only the owner can say.
        val past = pastGuests(all, sockets.keys)
        // At most MAX_ASKS asks at once (taken here, on the loop; given back when the ask ends): past that, someone new,
        // as an unanswered ask would be, so no one queues.
        if (asksOwner(past, asking)) {
            asking++
            return Admitted(null, true, inbound, h2g, Joining(ua, name, past))
        }
        val (kept, guest) = settled(all, null, ua, name, now, hex(random(16)), PairCrypto.b64(random(32)), PairCrypto.b64(random(32)))
        keep(kept)
        return Admitted(guest, true, inbound, h2g)
    }

    /**
     * The owner is asked who a joining browser is, while its page says it's waiting: up to [ASK_MS], then it's someone
     * new. Null when the browser left meanwhile. Picked, a past guest is handed to this browser with a new key and token
     * (their old ones stop working) and their history; anyone else is a new guest.
     */
    private suspend fun asked(s: DefaultWebSocketServerSession, mine: Session, j: Joining): HostedGuest? {
        val id = hex(random(16))
        val answer = kotlinx.coroutines.CompletableDeferred<String>()
        answers[id] = answer
        val choice = try {
            mine.send(buildJsonObject { put("t", "wait"); putJsonObject("host") { put("name", selfName()) } }.toString())
            _asks.update { it + GuestAsk(id, j.name, j.past, System.currentTimeMillis() + ASK_MS) }
            onAsking(true)
            withTimeoutOrNull(ASK_MS) {
                var got: String? = null
                while (got == null) {
                    got = kotlinx.coroutines.selects.select<String?> {
                        answer.onAwait { it }
                        s.closeReason.onAwait { GONE }
                        // Whatever the page says meanwhile doesn't count (as on the laptop), but it's opened in order so
                        // the counters stay in step, and anything that doesn't open, or a plain frame, ends the socket.
                        s.incoming.onReceiveCatching { r ->
                            when (val f = r.getOrNull()) {
                                null -> GONE
                                is Frame.Binary -> { mine.inbound.open(f.readBytes()); null }
                                is Frame.Text -> throw IllegalArgumentException("Plain frame after the handshake")
                                else -> null
                            }
                        }
                    }
                }
                got
            } ?: NEW
        } finally {
            answers.remove(id)
            withContext(loop + kotlinx.coroutines.NonCancellable) { asking-- }
            val left = _asks.updateAndGet { list -> list.filter { it.id != id } }
            if (left.isEmpty()) onAsking(false)
        }
        if (choice == GONE) return null
        return withContext(loop) {
            val (kept, guest) = settled(all(), choice.takeIf { it != NEW }, j.ua, j.name, System.currentTimeMillis(), hex(random(16)), PairCrypto.b64(random(32)), PairCrypto.b64(random(32)))
            keep(kept)
            guest
        }
    }

    /**
     * One guest's socket, from its handshake to its end. This phone says `hi` with a fresh random value; the hello
     * answers with the guest's and a sealed box; from then on every frame both ways is sealed (binary), and a plain one,
     * or one that doesn't open as the next, closes it. Anything wrong closes this socket, and only it.
     */
    suspend fun serve(s: DefaultWebSocketServerSession) {
        var me: HostedGuest? = null
        var session: Session? = null
        try {
            val serverRandom = random(32)
            // This connection's ephemeral ECDH key: its secret is forgotten when this call ends.
            val eph = GuestCrypto.ephemeral()
            s.send(Frame.Text(buildJsonObject { put("t", "hi"); put("v", GuestCrypto.VERSION); put("r", PairCrypto.b64(serverRandom)); put("e", PairCrypto.b64(eph.pub)) }.toString()))
            val first = withTimeoutOrNull(HELLO_MS) { s.incoming.receive() } as? Frame.Text ?: return
            val hello = obj(first.readText())
            if (hello.str("t") != "hello") return
            val admitted = try {
                withContext(loop) { admit(hello, serverRandom, eph) }
            } catch (e: Denied) {
                s.send(Frame.Text(buildJsonObject { put("t", "denied"); put("why", e.why) }.toString()))
                return
            } catch (e: Removed) {
                s.send(Frame.Text(removedFrame()))
                return
            }
            val mine = Session(s, admitted.inbound, admitted.h2g, PairCrypto.b64(random(32)), random(32))
            val guest = admitted.guest ?: asked(s, mine, admitted.joining!!) ?: return
            // On the loop, as remove() is: a guest removed since they were let in (while asked, say) isn't made live.
            val old = withContext(loop) {
                if (all().none { it.id == guest.id && !it.removed }) return@withContext null
                me = guest
                session = mine
                tickets[mine.ticket] = guest.id to mine.fileKey
                _live.update { it + guest.id }
                // The same guest in a second tab: the newest one is theirs, the older one ends.
                listOf(sockets.put(guest.id, mine))
            }
            if (old == null) {
                runCatching { mine.send(removedFrame()) }
                return
            }
            old.firstOrNull()?.let { o ->
                tickets.remove(o.ticket)
                runCatching { o.s.close() }
            }
            // A new guest's key, or a past one's new key, handed to this browser: the only time it travels.
            welcome(mine, guest, admitted.isNew)
            val ping = s.launch {
                while (true) {
                    delay(PING_MS)
                    mine.send("""{"t":"ping"}""")
                }
            }
            try {
                for (frame in s.incoming) when (frame) {
                    is Frame.Binary -> {
                        val o = mine.inbound.open(frame.readBytes())
                        // Removed (or replaced by a newer tab) meanwhile: nothing more it says counts.
                        if (sockets[guest.id] !== mine) continue
                        when (o) {
                            is GuestCrypto.Json -> heard(mine, guest, obj(o.text))
                            is GuestCrypto.Pull -> answered(guest.id, o.req, o.payload)
                        }
                    }
                    is Frame.Text -> throw IllegalArgumentException("Plain frame after the handshake")
                    else -> {}
                }
            } finally {
                ping.cancel()
            }
        } catch (e: Exception) {
            android.util.Log.w("Guests", "socket closed", e)
        } finally {
            val guest = me
            val mine = session
            if (mine != null) tickets.remove(mine.ticket)
            if (guest != null && mine != null && sockets.remove(guest.id, mine)) {
                _live.update { it - guest.id }
                for (p in pulls.values) if (p.guestId == guest.id) p.answers.close(PeerError(503, "Not here"))
                scope.launch(loop) { runCatching { seen(guest.id) } }
            }
            runCatching { s.close() }
        }
    }

    /** When a guest was last here, kept as their socket ends. */
    private fun seen(guestId: String) {
        val all = all()
        if (all.any { it.id == guestId && !it.removed }) keep(all.map { if (it.id == guestId) it.copy(lastSeen = System.currentTimeMillis()) else it })
    }

    /** Sealed: their id, token and this connection's ticket and file key, and a new guest's key, which only their browser keeps. */
    private suspend fun welcome(s: Session, guest: HostedGuest, isNew: Boolean) {
        val chatId = guestChatId(guest.id)
        // Deleted for everyone ones too, shown as "This message was deleted".
        val history = withContext(Dispatchers.IO) { store.recent(chatId, HISTORY) }
        // Each album's size and every message's place in it, its ids read once: its messages need not all be in the history.
        val albums = withContext(Dispatchers.IO) {
            val places = HashMap<String, Map<String, Int>>()
            history.mapNotNull { m ->
                val id = m.albumId ?: return@mapNotNull null
                runCatching {
                    val all = places.getOrPut(id) { store.albumIds(id).withIndex().associate { (i, v) -> v to i } }
                    val i = all[m.id] ?: return@runCatching null
                    val count = maxOf(m.albumCount ?: 0, all.size)
                    if (count > 1) m.id to (count to i) else null
                }.getOrNull()
            }.toMap()
        }
        s.send(buildJsonObject {
            put("t", "welcome"); put("guestId", guest.id); put("token", guest.token); put("name", guest.name); put("ticket", s.ticket)
            put("fileKey", PairCrypto.b64(s.fileKey))
            if (isNew) put("key", guest.key)
            putJsonObject("host") {
                put("name", selfName())
                // The app a guest on Android installs from /g/app.apk: its size, for the install sheet.
                runCatching { java.io.File(context.applicationInfo.sourceDir).length() }.getOrNull()?.takeIf { it > 0 }?.let { put("apkSize", it) }
            }
            put("history", buildJsonArray { for (m in history) add(msg(m, albums[m.id])) })
        }.toString())
        // What this phone said while they were away has reached them now.
        withContext(loop) { for (m in history) if (m.senderId == "self" && !m.delivered) store.markDelivered(m.id) }
    }

    private suspend fun heard(s: Session, guest: HostedGuest, o: JsonObject) {
        val chatId = guestChatId(guest.id)
        val now = System.currentTimeMillis()
        // A reply: the message it answers, in this chat, quoted as the phone's own replies are.
        suspend fun quoted(): ReplyTo? = o.str("replyTo")?.takeIf { ID.matches(it) }?.let { id ->
            withContext(loop) { store.message(id) }?.takeIf { it.chatId == chatId && !it.deleted }
                ?.let { ReplyTo(it.id, it.senderId, it.senderName, (it.text ?: "📄 Attachment").take(120)) }
        }
        when (o.str("t")) {
            "send" -> {
                val text = o.str("text")?.take(MAX_TEXT_LENGTH)?.takeIf { it.isNotBlank() } ?: return
                said(s, Message(idOf(o), chatId, guest.id, guest.name, now, text, quoted(), delivered = true))
            }
            "offer" -> {
                val file = o["file"]?.jsonObject ?: throw IllegalArgumentException("No file")
                val name = file.str("name")?.take(255)?.takeIf { it.isNotBlank() } ?: "File"
                val size = file["size"]?.jsonPrimitive?.longOrNull?.takeIf { it >= 0 } ?: throw IllegalArgumentException("No size")
                val mime = file.str("mime")?.take(255)?.takeIf { it.contains('/') } ?: "application/octet-stream"
                // A photo's or video's small preview from the browser, its shape and length, so it's drawn as one, as a
                // paired phone's stream is; anything off, and it's left out.
                val thumb = runCatching { validThumb(file.str("thumb"), MAX_STREAM_THUMB_LENGTH) }.getOrNull()
                val ratio = file["ratio"]?.jsonPrimitive?.doubleOrNull?.toFloat()?.takeIf { it in 0.1f..10f }
                val seconds = file["seconds"]?.jsonPrimitive?.longOrNull?.takeIf { it in 0..1_000_000 }?.toInt()
                // Sent with others: one album, its full count shown at once. Anything off about it, and it's a file alone.
                val album = runCatching {
                    val a = o["album"]?.jsonObject ?: return@runCatching null
                    val id = a.str("id")?.takeIf { ID.matches(it) } ?: return@runCatching null
                    val count = a["count"]?.jsonPrimitive?.longOrNull?.takeIf { it in 2..MAX_ALBUM }?.toInt() ?: return@runCatching null
                    val index = a["index"]?.jsonPrimitive?.longOrNull?.takeIf { it in 0L until count.toLong() }?.toInt() ?: return@runCatching null
                    Triple(guestAlbumId(guest.id, id), count, index)
                }.getOrNull()
                // The same file offered again after a refresh: its stream carries on instead of staying stopped.
                // Only their own: never the phone's own stopped file, which /g/file would then serve again.
                withContext(loop) {
                    store.message(idOf(o))?.takeIf { mayResume(it, chatId, guest.id, size) }?.let { old ->
                        store.setAttachment(old.id, old.attachment!!.copy(stopped = false))
                    }
                }
                said(
                    s,
                    Message(idOf(o), chatId, guest.id, guest.name, now, null, quoted(), delivered = true, attachment = Attachment(name, size, mime, null, "live", ratio = ratio, seconds = seconds, thumb = thumb), albumId = album?.first, albumCount = album?.second),
                    album?.let { it.second to it.third },
                )
            }
            "edit", "delete" -> {
                val id = idOf(o)
                val edit = o.str("t") == "edit"
                val words = if (edit) o.str("text")?.take(MAX_TEXT_LENGTH) else null
                val old = withContext(loop) { store.message(id) }
                // Refused (not theirs, too old, nothing left to say): their page is shown it as it is here, undoing its change.
                if (!mayChange(old, chatId, guest.id, now, edit) || (edit && words.isNullOrBlank())) {
                    old?.takeIf { it.chatId == chatId }?.let { s.send(buildJsonObject { put("t", "msg"); put("msg", msg(it)) }.toString()) }
                    return
                }
                val changed = withContext(loop) {
                    if (edit) {
                        if (words != old!!.text) store.editMessage(id, words!!, now)
                    } else {
                        // A file of theirs deleted: it's no longer read from their page.
                        for (p in pulls.values) if (p.guestId == guest.id && p.id == id) p.answers.close(PeerError(410, "No longer shared"))
                        store.deleteMessage(id)
                    }
                    store.message(id)
                } ?: return
                s.send(buildJsonObject { put("t", "msg"); put("msg", msg(changed)) }.toString())
            }
            "seen" -> withContext(loop) { store.markRead(chatId, guest.id, now) }
            "report" -> report(s, guest, o.str("text").orEmpty(), o["shots"])
            "issues" -> issues(s, guest)
            "gone" -> o["req"]?.jsonPrimitive?.longOrNull?.toInt()?.let { req -> pulls[req]?.takeIf { it.guestId == guest.id }?.answers?.close(PeerError(410, "No longer shared")) }
            else -> {}
        }
    }

    /** A guest's message: kept, echoed back as the contract says, and notified once. */
    private suspend fun said(s: Session, m: Message, album: Pair<Int, Int>? = null) {
        val kept = withContext(loop) {
            if (store.addMessage(m)) onMessage(m)
            store.message(m.id)?.takeIf { it.chatId == m.chatId }
        } ?: return
        s.send(buildJsonObject { put("t", "msg"); put("msg", msg(kept, album.takeIf { kept.albumId != null })) }.toString())
    }

    /** A guest's developer-log issue, filed as this phone's own. */
    /** When each guest's reports were filed, this run: for [reportAllowed]. Changed on the loop only. */
    private val reported = HashMap<String, List<Long>>()

    private suspend fun report(s: Session, guest: HostedGuest, text: String, shotsJson: kotlinx.serialization.json.JsonElement?) {
        if (text.isBlank()) return
        // Kept and uploaded only while the owner's Developer mode is on, as on the laptop; dropped otherwise.
        val allowed = withContext(loop) {
            val now = System.currentTimeMillis()
            val times = reported[guest.id].orEmpty().filter { now - it < DAY_MS }
            val taken = reportTaken(DevLog.on.value, times, now)
            reported[guest.id] = taken ?: times
            taken != null
        }
        if (!allowed) return
        val title = "Guest: " + text.lineSequence().first().take(80)
        val id = withContext(Dispatchers.IO) {
            runCatching {
                DevLog.ready(context)
                // Up to 5 base64 JPEGs; a bad or oversized one is skipped, never fails the report.
                val shots = runCatching { shotsJson?.jsonArray }.getOrNull().orEmpty().take(MAX_REPORT_SHOTS).mapNotNull { el ->
                    runCatching {
                        val b64 = el.jsonPrimitive.contentOrNull ?: return@runCatching null
                        if (b64.length > MAX_REPORT_SHOT_BYTES / 3 * 4 + 4) return@runCatching null
                        val bytes = android.util.Base64.decode(b64, android.util.Base64.DEFAULT)
                        if (bytes.size > MAX_REPORT_SHOT_BYTES) return@runCatching null
                        android.graphics.BitmapFactory.decodeByteArray(bytes, 0, bytes.size)?.let { DevLog.keepShot(it) }
                    }.getOrNull()
                }
                DevLog.writeGuest(context, title, listOf(text.take(20_000), guest.ua), shots)
            }.onFailure { android.util.Log.w("Guests", "report", it) }.getOrNull()
        } ?: return
        runCatching {
            withContext(loop) {
                val all = filed()
                val mine = (listOf(GuestIssue(id, title, System.currentTimeMillis())) + all[guest.id].orEmpty()).take(MAX_GUEST_ISSUES)
                store.setSetting(FILED, wire.encodeToString(all + (guest.id to mine)))
            }
        }.onFailure { android.util.Log.w("Guests", "report kept", it) }
        runCatching { s.send(buildJsonObject { put("t", "reported"); put("id", id) }.toString()) }
    }

    /** The issues each guest filed, newest first: by guest id. */
    private fun filed(): Map<String, List<GuestIssue>> =
        store.setting(FILED)?.let { runCatching { wire.decodeFromString<Map<String, List<GuestIssue>>>(it) }.getOrNull() }.orEmpty()

    /**
     * A guest's own issues, newest first, as this phone knows them now: its own copy until uploaded, then the repo's,
     * which carries the status. A fresh read of the repo is started for next time; the socket never waits on it.
     */
    private suspend fun issues(s: Session, guest: HostedGuest) {
        val list = runCatching {
            runCatching { DevLog.refresh() }
            withContext(loop) {
                val all = filed()
                val mine = all[guest.id].orEmpty()
                val known = (DevLog.shared.value + DevLog.issues.value).associateBy { it.id }
                // A folder learnt is kept, so its link outlives this phone's own copy.
                val now = mine.map { g -> known[g.id]?.folder?.takeIf { it != g.folder }?.let { g.copy(folder = it) } ?: g }
                if (now != mine) runCatching { store.setSetting(FILED, wire.encodeToString(all + (guest.id to now))) }
                now.sortedByDescending { it.at }.map { g -> g to known[g.id] }
            }
        }.onFailure { android.util.Log.w("Guests", "issues", it) }.getOrNull().orEmpty()
        runCatching {
            s.send(buildJsonObject {
                put("t", "issues")
                put("list", buildJsonArray {
                    for ((g, i) in list) add(buildJsonObject {
                        put("id", g.id)
                        put("title", i?.title ?: g.title)
                        put("points", buildJsonArray { for (p in i?.points.orEmpty()) add(kotlinx.serialization.json.JsonPrimitive(p)) })
                        put("at", i?.at ?: g.at)
                        // How many screenshots: the page reads each, small, from /g/shot/<id>/<n>.
                        put("shots", i?.shots?.size ?: 0)
                        val folder = i?.folder ?: g.folder
                        val uploaded = i?.uploaded == true || folder != null
                        put("uploaded", uploaded)
                        i?.status?.let { put("status", it) }
                        i?.fixedIn?.let { put("fixedIn", it) }
                        if (uploaded && folder != null) put("link", DevLog.webLink(folder))
                    })
                })
            }.toString())
        }
    }

    /**
     * One of this phone's own messages in a guest's chat: to them now if they're here, else with the history when they
     * come. `album`: its album's size and its place in it, for a file sent with others.
     */
    fun sent(m: Message, album: Pair<Int, Int>? = null) {
        if (!isGuestChat(m.chatId)) return
        val s = sockets[m.chatId.removePrefix("guest:")] ?: return
        scope.launch {
            runCatching { s.send(buildJsonObject { put("t", "msg"); put("msg", msg(m, album.takeIf { m.albumId != null })) }.toString()) }
                .onSuccess { withContext(loop) { store.markDelivered(m.id) } }
        }
    }

    /**
     * Pieces [from, to] of a file a guest offered, pulled from their browser a megabyte at a time; each piece's bytes
     * go to `onPiece`, as Paired.streamPieces gives a paired phone's. PeerError 503 while they're away, 410 once their
     * browser can't read it any more.
     */
    suspend fun pieces(messageId: String, from: Long, to: Long, onPiece: (Long, ByteArray) -> Unit) {
        val m = withContext(loop) { store.message(messageId) }
        val a = m?.attachment?.takeIf { it.live && m.senderId != "self" && isGuestChat(m.chatId) } ?: throw PeerError(404, "No such file")
        if (a.stopped) throw PeerError(410, "No longer shared")
        val s = sockets[m.senderId] ?: throw PeerError(503, "Not here")
        val piece = PairCrypto.STREAM_PIECE.toLong()
        var i = from
        while (i <= to) {
            val last = minOf(to, i + PULL_PIECES - 1)
            val start = i * piece
            val end = minOf(a.size, (last + 1) * piece) - 1
            if (start > end) break
            val bytes = pull(s, m.senderId, messageId, start, end)
            for (k in i..last) {
                val at = ((k - i) * piece).toInt()
                if (at >= bytes.size) break
                onPiece(k, bytes.copyOfRange(at, minOf(bytes.size, at + piece.toInt())))
            }
            i = last + 1
        }
    }

    private suspend fun pull(s: Session, guestId: String, id: String, start: Long, end: Long): ByteArray {
        val req = reqs.incrementAndGet() and Int.MAX_VALUE
        val answers = Channel<ByteArray>(Channel.UNLIMITED)
        pulls[req] = Pull(guestId, answers, id)
        val want = end - start + 1
        try {
            try {
                s.send(buildJsonObject { put("t", "pull"); put("req", req); put("id", id); put("start", start); put("end", end) }.toString())
            } catch (e: Exception) {
                throw PeerError(503, "Not here")
            }
            val out = java.io.ByteArrayOutputStream(want.toInt())
            while (true) {
                val chunk = withTimeoutOrNull(PULL_WAIT_MS) { answers.receive() } ?: throw PeerError(503, "Not answering")
                if (chunk.isEmpty()) break
                out.write(chunk)
                if (out.size() > want) throw PeerError(502, "Too much")
            }
            if (out.size().toLong() != want) throw PeerError(503, "Cut short")
            return out.toByteArray()
        } finally {
            pulls.remove(req)
        }
    }

    /** A sealed pull answer, opened: that pull's next bytes; none ends it. */
    private fun answered(guestId: String, req: Int, payload: ByteArray) {
        pulls[req]?.takeIf { it.guestId == guestId }?.answers?.trySend(payload)
    }

    // ---------- HTTP ----------

    /** The guest page (a few MB of text), gzipped once: it doesn't change while the app runs. */
    @Volatile private var pageGzip: ByteArray? = null

    /** The guest page. */
    suspend fun page(call: ApplicationCall) {
        val gzip = call.request.headers[HttpHeaders.AcceptEncoding].orEmpty().contains("gzip")
        val bytes = withContext(Dispatchers.IO) {
            runCatching {
                if (!gzip) return@runCatching context.assets.open("guest/guest.html").use { it.readBytes() }
                pageGzip ?: java.io.ByteArrayOutputStream().also { out ->
                    java.util.zip.GZIPOutputStream(out).use { z -> context.assets.open("guest/guest.html").use { it.copyTo(z) } }
                }.toByteArray().also { pageGzip = it }
            }.getOrNull()
        } ?: return call.respond(HttpStatusCode.NotFound)
        call.response.header(HttpHeaders.CacheControl, "no-store")
        if (gzip) call.response.header(HttpHeaders.ContentEncoding, "gzip")
        call.response.header(HttpHeaders.Vary, HttpHeaders.AcceptEncoding)
        call.respondBytes(bytes, ContentType.Text.Html.withCharset(Charsets.UTF_8))
    }

    // A few pictures at a time: an album's grid asks for many at once, and each decodes a photo or a video's frame.
    private val thumbTurns = kotlinx.coroutines.sync.Semaphore(3)

    /**
     * The guest a file read is from: by the ticket header their page got in its sealed welcome (opaque, random, alive
     * only while their connection is), with that connection's file key; null for none. A ticket rather than the token: it reveals
     * nothing lasting, dies with the connection, and needs no clock shared with the browser. Seeing it on the Wi-Fi only
     * gets someone sealed bytes they can't open.
     */
    private fun ticketed(call: ApplicationCall): Pair<HostedGuest, ByteArray>? {
        val ticket = call.request.headers[TICKET_HEADER].orEmpty()
        val (id, fileKey) = tickets[ticket] ?: return null
        val guest = list().firstOrNull { it.id == id && it.key.isNotEmpty() } ?: return null
        return guest to fileKey
    }

    /**
     * One of this phone's own files in a guest's chat, to that guest alone, sealed (GuestCrypto: a fresh salt, then
     * 64 KB chunks), by range of whole chunks. Sent as plain octets, no name: its type and name are in the sealed chat.
     */
    suspend fun file(call: ApplicationCall) {
        val id = call.parameters["id"].orEmpty()
        val found = withContext(loop) {
            val (guest, key) = ticketed(call) ?: return@withContext HttpStatusCode.Unauthorized
            val m = store.message(id)?.takeIf { it.chatId == guestChatId(guest.id) && it.senderId == "self" && !it.deleted }
            m?.attachment?.takeIf { !it.removed && !(it.live && it.stopped) && (it.ready || it.source != null) }?.let { Triple(m, it, key) } ?: HttpStatusCode.NotFound
        }
        if (found is HttpStatusCode) return call.respond(found)
        @Suppress("UNCHECKED_CAST") val (m, a, key) = found as Triple<Message, Attachment, ByteArray>
        val file = if (a.ready) store.file(m.id) else null
        // `?size=`: a photo's or video's picture at a bubble's or grid tile's size, a few KB instead of the whole file.
        call.request.queryParameters["size"]?.let { size ->
            val px = size.toIntOrNull()?.takeIf { it in THUMB_SIZES && isMedia(a.mimeType) } ?: return call.respond(HttpStatusCode.NotFound)
            val source = file?.let { android.net.Uri.fromFile(it) } ?: android.net.Uri.parse(a.source)
            val jpeg = thumbTurns.withPermit {
                withContext(Dispatchers.IO) {
                    pickedPicture(context, source, a.mimeType, px)?.let { bitmap ->
                        try {
                            java.io.ByteArrayOutputStream().also { bitmap.compress(android.graphics.Bitmap.CompressFormat.JPEG, 80, it) }.toByteArray()
                        } finally { bitmap.recycle() }
                    }
                }
            } ?: return call.respond(HttpStatusCode.NotFound)
            call.response.header(HttpHeaders.CacheControl, "no-store")
            return call.respondBytes(GuestCrypto.sealBody(key, "thumb:${m.id}:$px", jpeg), ContentType.Application.OctetStream)
        }
        sealedRanged(call, if (file != null) file.length() else a.size, key, "file:${m.id}") {
            file?.inputStream() ?: context.contentResolver.openInputStream(android.net.Uri.parse(a.source))
                ?: throw java.io.FileNotFoundException(a.source)
        }
    }

    /**
     * A screenshot of one of the guest's own issues, small (at most [SHOT_PX] on its long side), sealed as a file body:
     * `/g/shot/<issue>/<n>` with the ticket header. Only that guest's issues; 401 for a bad ticket, 404 for anything else.
     */
    suspend fun shot(call: ApplicationCall) {
        val issueId = call.parameters["issue"].orEmpty()
        val n = call.parameters["n"]?.toIntOrNull() ?: return call.respond(HttpStatusCode.NotFound)
        val found: Any = withContext(loop) {
            val (guest, key) = ticketed(call) ?: return@withContext HttpStatusCode.Unauthorized
            if (filed()[guest.id].orEmpty().none { it.id == issueId }) return@withContext HttpStatusCode.NotFound
            (DevLog.issues.value + DevLog.shared.value).firstOrNull { it.id == issueId }?.shots?.getOrNull(n)?.let { it to key } ?: HttpStatusCode.NotFound
        }
        if (found is HttpStatusCode) return call.respond(found)
        @Suppress("UNCHECKED_CAST") val (name, key) = found as Pair<String, ByteArray>
        val jpeg = thumbTurns.withPermit {
            withContext(Dispatchers.IO) {
                runCatching { DevLog.shotFile(context, name)?.let { small(it, SHOT_PX) } }.getOrNull()
            }
        } ?: return call.respond(HttpStatusCode.NotFound)
        call.response.header(HttpHeaders.CacheControl, "no-store")
        call.respondBytes(GuestCrypto.sealBody(key, "shot:$issueId:$n", jpeg), ContentType.Application.OctetStream)
    }

    /** A picture file as a JPEG at most `px` on its long side, decoded no bigger than needed. */
    private fun small(file: java.io.File, px: Int): ByteArray? {
        val bounds = android.graphics.BitmapFactory.Options().apply { inJustDecodeBounds = true }
        android.graphics.BitmapFactory.decodeFile(file.path, bounds)
        val long = maxOf(bounds.outWidth, bounds.outHeight).takeIf { it > 0 } ?: return null
        var sample = 1
        while (long / (sample * 2) >= px) sample *= 2
        val decoded = android.graphics.BitmapFactory.decodeFile(file.path, android.graphics.BitmapFactory.Options().apply { inSampleSize = sample }) ?: return null
        val scale = px.toFloat() / maxOf(decoded.width, decoded.height)
        val bitmap = if (scale < 1f) android.graphics.Bitmap.createScaledBitmap(decoded, maxOf(1, (decoded.width * scale).toInt()), maxOf(1, (decoded.height * scale).toInt()), true) else decoded
        return try {
            java.io.ByteArrayOutputStream().also { bitmap.compress(android.graphics.Bitmap.CompressFormat.JPEG, 80, it) }.toByteArray()
        } finally {
            if (bitmap !== decoded) bitmap.recycle()
            decoded.recycle()
        }
    }

    /** This app, as installed, for a guest on Android to install it. */
    suspend fun apk(call: ApplicationCall) {
        val file = java.io.File(context.applicationInfo.sourceDir)
        ranged(call, file.length(), ContentType.parse("application/vnd.android.package-archive"), "attachment; filename=\"AirVite.apk\"") { file.inputStream() }
    }

    /** `open`'s bytes, all of them or the one range asked for. */
    private suspend fun ranged(call: ApplicationCall, size: Long, type: ContentType, disposition: String, open: () -> java.io.InputStream) {
        if (size <= 0L) return call.respondBytes(ByteArray(0), type)
        val asked = call.request.headers[HttpHeaders.Range]?.let { Regex("""bytes=(\d*)-(\d*)""").matchEntire(it.trim()) }
        val a = asked?.groupValues?.get(1)?.toLongOrNull()
        val b = asked?.groupValues?.get(2)?.toLongOrNull()
        // "bytes=-n": the last n.
        val first = if (asked != null && a == null && b != null) maxOf(0L, size - b) else a ?: 0L
        val last = if (asked != null && a == null) size - 1 else (b ?: (size - 1)).coerceAtMost(size - 1)
        if (first > last || first >= size) {
            return call.respond(object : OutgoingContent.NoContent() {
                override val status = HttpStatusCode.RequestedRangeNotSatisfiable
                override val headers = headersOf(HttpHeaders.ContentRange, "bytes */$size")
            })
        }
        call.respond(object : OutgoingContent.WriteChannelContent() {
            override val status = if (asked != null) HttpStatusCode.PartialContent else HttpStatusCode.OK
            override val contentType = type
            override val contentLength = last - first + 1
            override val headers = headersOf(
                HttpHeaders.AcceptRanges to listOf("bytes"),
                HttpHeaders.CacheControl to listOf("no-store"),
                HttpHeaders.ContentDisposition to listOf(disposition),
                *(if (asked != null) arrayOf(HttpHeaders.ContentRange to listOf("bytes $first-$last/$size")) else emptyArray()),
            )
            override suspend fun writeTo(channel: ByteWriteChannel) = withContext(Dispatchers.IO) {
                open().use { inp ->
                    var skip = first
                    while (skip > 0) {
                        val n = inp.skip(skip)
                        if (n <= 0) { if (inp.read() < 0) return@use; skip-- } else skip -= n
                    }
                    val out = channel.toOutputStream()
                    val buf = ByteArray(64 * 1024)
                    var left = last - first + 1
                    while (left > 0) {
                        val n = inp.read(buf, 0, minOf(buf.size.toLong(), left).toInt())
                        if (n < 0) break
                        out.write(buf, 0, n)
                        left -= n
                    }
                    out.flush()
                }
            }
        })
    }

    /**
     * `open`'s bytes sealed for a guest (GuestCrypto file body): all of them, or the whole 64 KB chunks covering the one
     * range asked for, with Content-Range giving the plaintext bytes those chunks hold.
     */
    private suspend fun sealedRanged(call: ApplicationCall, size: Long, key: ByteArray, what: String, open: () -> java.io.InputStream) {
        val asked = call.request.headers[HttpHeaders.Range]?.let { Regex("""bytes=(\d+)-(\d*)""").matchEntire(it.trim()) }?.takeIf { size > 0 }
        val span = if (asked == null) GuestCrypto.Span(0, GuestCrypto.chunkCount(size) - 1, 0, size - 1)
        else GuestCrypto.chunkSpan(size, asked.groupValues[1].toLong(), asked.groupValues[2].toLongOrNull() ?: (size - 1))
        if (span == null) {
            return call.respond(object : OutgoingContent.NoContent() {
                override val status = HttpStatusCode.RequestedRangeNotSatisfiable
                override val headers = headersOf(HttpHeaders.ContentRange, "bytes */$size")
            })
        }
        call.respond(object : OutgoingContent.WriteChannelContent() {
            override val status = if (asked != null) HttpStatusCode.PartialContent else HttpStatusCode.OK
            override val contentType = ContentType.Application.OctetStream
            override val contentLength = GuestCrypto.sealedLength(size, span.first, span.last)
            override val headers = headersOf(
                HttpHeaders.AcceptRanges to listOf("bytes"),
                HttpHeaders.CacheControl to listOf("no-store"),
                *(if (asked != null) arrayOf(HttpHeaders.ContentRange to listOf("bytes ${span.from}-${span.to}/$size")) else emptyArray()),
            )
            override suspend fun writeTo(channel: ByteWriteChannel) = withContext(Dispatchers.IO) {
                open().use { inp ->
                    var skip = span.from
                    while (skip > 0) {
                        val n = inp.skip(skip)
                        if (n <= 0) { if (inp.read() < 0) throw java.io.EOFException("File shorter than it said"); skip-- } else skip -= n
                    }
                    GuestCrypto.writeBody(inp, channel.toOutputStream(), key, what, size, span.first, span.last)
                }
            }
        })
    }

    /** A message as the guest's page reads it; `album`: its album's size and its place in it, when it's in one. */
    private fun msg(m: Message, album: Pair<Int, Int>? = null) = buildJsonObject {
        put("id", m.id)
        put("from", if (m.senderId == "self") "host" else "guest")
        m.text?.let { put("text", it) }
        // Changed by its sender, when; deleted for everyone: only who and when are left, shown as "This message was deleted".
        if (m.deleted) put("deleted", true) else m.editedAt?.let { put("edited", it) }
        // What it answers: its id, whose it was and a line of it, so the page quotes it even when it's not loaded there.
        m.replyTo?.let { r ->
            putJsonObject("replyTo") {
                put("id", r.id)
                put("from", if (r.senderId == "self") "host" else "guest")
                put("preview", r.preview)
            }
        }
        m.attachment?.let { a ->
            putJsonObject("file") {
                put("name", a.name); put("size", a.size); put("mime", a.mimeType)
                // Its shape and length, so its bubble is drawn at its size before its picture comes (/g/file?size=).
                a.ratio?.let { put("ratio", it) }
                a.seconds?.let { put("seconds", it) }
            }
        }
        val albumId = m.albumId
        if (album != null && albumId != null) putJsonObject("album") {
            // A guest's own album goes back with the id their page gave it.
            put("id", albumId.substringAfter(":").substringAfter(":").takeIf { albumId.startsWith("guest:") } ?: albumId)
            put("count", album.first); put("index", album.second)
        }
        put("at", m.createdAt)
    }

    private fun idOf(o: JsonObject) = o.str("id")?.takeIf { ID.matches(it) } ?: throw IllegalArgumentException("Bad id")

    private fun obj(text: String): JsonObject = wire.parseToJsonElement(text).jsonObject

    private fun JsonObject.str(key: String) = runCatching { this[key]?.jsonPrimitive?.contentOrNull }.getOrNull()

    private fun random(n: Int) = ByteArray(n).also(java.security.SecureRandom()::nextBytes)
    private fun hex(b: ByteArray) = b.joinToString("") { "%02x".format(it) }

    companion object {
        private const val KEPT = "hosted_guests"
        /** The guest list as it was the first time it couldn't be read: kept aside, never overwritten. */
        private const val KEPT_BROKEN = "hosted_guests_unreadable"
        private const val LIST_BROKEN = "This phone can't read its guest list right now, so nobody can join. Try again later."
        /** How long a joining browser waits for the owner to say who it is before it's let in as someone new. */
        const val ASK_MS = 60_000L
        private const val NEW = "new"
        private const val GONE = "gone"

        /**
         * Whether a guest may edit (`edit`) or delete for everyone a message in their chat: only their own, still there,
         * within DELETE_FOR_EVERYONE_MS of sending, and to edit, words without a file. As the laptop's guests.ts mayChange.
         */
        fun mayChange(m: Message?, chatId: String, guestId: String, now: Long, edit: Boolean): Boolean {
            if (m == null || m.chatId != chatId || m.senderId != guestId || m.deleted) return false
            if (now - m.createdAt > DELETE_FOR_EVERYONE_MS) return false
            return !edit || (m.text != null && m.attachment == null)
        }

        /**
         * Whether a guest's offer of a message already kept may share it again (un-stop it): only their own file in their
         * chat, still there, stopped, the same size. As the laptop's guests.ts mayResume.
         */
        fun mayResume(old: Message?, chatId: String, guestId: String, size: Long): Boolean {
            if (old == null || old.chatId != chatId || old.senderId != guestId || old.deleted) return false
            val a = old.attachment ?: return false
            return a.live && a.stopped && a.size == size
        }

        /** A guest's developer reports: at most this many an hour and a day. As the laptop's. */
        const val REPORTS_PER_HOUR = 5
        const val REPORTS_PER_DAY = 20
        private const val DAY_MS = 86_400_000L

        /** Whether a guest who filed reports at `times` may file one more at `now`. As the laptop's reportAllowed. */
        fun reportAllowed(times: List<Long>, now: Long): Boolean {
            val day = times.filter { now - it < DAY_MS }
            return day.size < REPORTS_PER_DAY && day.count { now - it < 3_600_000L } < REPORTS_PER_HOUR
        }

        /**
         * A guest's report at `now`, given their earlier ones at `times`: the times to keep once it's taken, or null when
         * it's dropped (Developer mode off, or over [reportAllowed]); a dropped one never counts against them.
         */
        fun reportTaken(devMode: Boolean, times: List<Long>, now: Long): List<Long>? =
            if (devMode && reportAllowed(times, now)) times + now else null

        /** Browsers the owner may be asked about at once; past that, a joiner is let in as someone new. As the laptop's. */
        const val MAX_ASKS = 3

        /** Whether the owner is asked who a joining browser is: only with past guests to pick from, and under [MAX_ASKS] open asks. */
        fun asksOwner(past: List<HostedGuest>, asking: Int): Boolean = past.isNotEmpty() && asking < MAX_ASKS

        /** The kept guest list from its saved text: none saved is an empty list; text that can't be read is null (fail closed). */
        fun parsedGuests(raw: String?): List<HostedGuest>? =
            if (raw == null) emptyList() else runCatching { wire.decodeFromString<List<HostedGuest>>(raw) }.getOrNull()

        /** Who a browser joining with only an invite may be: guests not removed, with a login, and not here now; newest first. */
        fun pastGuests(all: List<HostedGuest>, here: Set<String>): List<HostedGuest> =
            all.filter { !it.removed && it.key.isNotEmpty() && it.token.isNotEmpty() && it.id !in here }.sortedByDescending { it.lastSeen }

        /**
         * The guests kept once a joining browser is let in, and who it is: the past guest `pick` (still kept, not removed)
         * with the new `token` and `key`, so the old ones stop opening; otherwise someone new, `id`, with them.
         */
        fun settled(all: List<HostedGuest>, pick: String?, ua: String, name: String, now: Long, id: String, token: String, key: String): Pair<List<HostedGuest>, HostedGuest> {
            val old = pick?.let { p -> all.firstOrNull { it.id == p && !it.removed } }
            if (old != null) {
                val back = old.copy(token = token, key = key, ua = ua.ifEmpty { old.ua }, lastSeen = now)
                return all.map { if (it.id == old.id) back else it } to back
            }
            val guest = HostedGuest(id, token, name, ua, now, key = key)
            return all + guest to guest
        }
        private const val FILED = "guest_issues"
        private const val MAX_GUEST_ISSUES = 200
        private const val JOIN_MS = 10 * 60_000L
        /** The header a guest's page shows its ticket in on /g/file and /g/shot reads. */
        const val TICKET_HEADER = "X-AirVite-Ticket"
        private const val UNKNOWN = "This phone doesn't know this browser any more. Ask for a new QR code."
        private const val OUT_OF_DATE = "This page is out of date. Reload it to keep chatting."
        private const val HELLO_MS = 15_000L
        private const val PING_MS = 20_000L
        private const val PULL_WAIT_MS = 20_000L
        /** Pieces a pull asks for at once: 16 of 64 KB, the contract's megabyte. */
        private const val PULL_PIECES = 16L
        private const val HISTORY = 200
        /** The most files one album of a guest's holds. */
        private const val MAX_ALBUM = 10_000L
        private const val MAX_REPORT_SHOTS = 5
        private const val MAX_REPORT_SHOT_BYTES = 600 * 1024
        /** A guest's issue screenshot's long side, as their Issues list shows it. */
        private const val SHOT_PX = 320
        private val ID = Regex("^[A-Za-z0-9_-]{8,64}$")
        /** The picture sizes the page asks for: a grid tile's, and a bubble's (protocol GRID_THUMB_PX, BUBBLE_THUMB_STEPS). */
        private val THUMB_SIZES = setOf(480, 720, 1080, 1440)

        /** What a guest is called before they say: what their browser runs on. */
        fun nameFor(ua: String): String = when {
            ua.contains("iPhone") || ua.contains("iPad") -> "iPhone guest"
            ua.contains("Android") -> "Android guest"
            ua.contains("Macintosh") || ua.contains("Mac OS") -> "Mac guest"
            ua.contains("Windows") -> "Windows guest"
            else -> "Guest"
        }
    }
}
