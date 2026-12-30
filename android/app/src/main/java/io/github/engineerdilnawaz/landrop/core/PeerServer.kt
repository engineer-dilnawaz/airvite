package io.github.engineerdilnawaz.landrop.core

import io.ktor.http.ContentType
import io.ktor.http.HttpStatusCode
import io.ktor.http.content.OutgoingContent
import io.ktor.utils.io.ByteWriteChannel
import io.ktor.utils.io.jvm.javaio.toOutputStream
import io.ktor.server.application.ApplicationCall
import io.ktor.server.cio.CIO
import io.ktor.server.engine.EmbeddedServer
import io.ktor.server.engine.connector
import io.ktor.server.engine.embeddedServer
import io.ktor.server.plugins.origin
import io.ktor.server.request.httpMethod
import io.ktor.server.request.path
import io.ktor.server.request.receive
import io.ktor.server.response.respond
import io.ktor.server.response.header
import io.ktor.server.response.respondBytes
import io.ktor.server.response.respondText
import io.ktor.server.routing.get
import io.ktor.server.routing.post
import io.ktor.server.routing.routing
import io.ktor.server.application.install
import io.ktor.server.websocket.WebSockets
import io.ktor.server.websocket.webSocket
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.KSerializer
import kotlinx.serialization.SerializationException

/**
 * What other LANDrops call on this phone: the same routes a laptop answers for pairing and paired chats. Each
 * request is handled on `loop`, one step at a time, as the laptops' server handles them.
 */
class PeerServer(
    private val loop: CoroutineDispatcher,
    private val pairing: Pairing,
    private val paired: Paired,
    private val lounge: Lounge,
    /** This device's health; asked with a challenge, signed to prove it's this device. */
    private val health: (challenge: String?) -> Health,
    private val photo: () -> Photo?,
    /** Browsers this phone hosts as guests: their page, socket and files (see Guests). */
    private val guests: Guests,
) {
    private var server: EmbeddedServer<*, *>? = null

    /**
     * Starts on LANDrop's usual port if it's free, else on the one it had last time (`last`), so the devices that know
     * it still reach it where they knew it; any port otherwise. Returns the port.
     *
     * The port is taken even while connections from the last run are still closing (TIME_WAIT, about a minute after the
     * app ends or crashes): without that, Android refuses the usual port then, this phone came back on a random one, and
     * every paired device kept calling the old one, its messages on the clock, until something announced the new one.
     */
    suspend fun start(last: Int? = null, same: Int? = null): Int {
        // Restore connection asks for the port it had (`same`) first, so the devices that know it keep reaching it.
        val ports = listOfNotNull(same?.takeIf { it in 1024..65535 }, DEFAULT_PORT, last?.takeIf { it in 1024..65535 }, 0).distinct()
        for (port in ports) {
            try {
                val s = embeddedServer(CIO, configure = {
                    connector { this.port = port; host = "0.0.0.0" }
                    reuseAddress = true
                }) {
                    install(WebSockets) { maxFrameSize = MAX_GUEST_FRAME }
                    routing { routes() }
                }
                s.startSuspend(wait = false)
                server = s
                return s.engine.resolvedConnectors().first().port.also {
                    journal(if (it != DEFAULT_PORT) "port $DEFAULT_PORT busy · server on port $it" else "server on port $it")
                    if (it != DEFAULT_PORT) journal("⚠ server not on its usual port $DEFAULT_PORT: paired devices may call the old one")
                }
            } catch (e: Exception) {
                if (port == 0) throw e
                journal("server can't take port $port: ${e.message}")
            }
        }
        error("unreachable")
    }

    fun stop() {
        journal("server stopping")
        server?.stop(500, 1000)
        server = null
    }

    private val ApplicationCall.address get() = request.origin.remoteAddress.removePrefix("::ffff:")

    private suspend fun ApplicationCall.text() = receive<ByteArray>().decodeToString()

    /** Runs `handle` on the loop, answering its result as JSON (or 204), a PeerError as its status and message. */
    private suspend fun <T> ApplicationCall.answer(out: KSerializer<T>?, handle: suspend () -> T) {
        try {
            val result = withContext(loop) { handle() }
            if (out == null || result == null) respond(HttpStatusCode.NoContent)
            else respondText(wire.encodeToString(out, result), ContentType.Application.Json)
        } catch (e: PeerError) {
            e.headers.forEach { (k, v) -> response.headers.append(k, v) }
            respondText(wire.encodeToString(ErrorBody.serializer(), ErrorBody(e.message)), ContentType.Application.Json, HttpStatusCode.fromValue(e.status))
        } catch (e: SerializationException) {
            respondText(wire.encodeToString(ErrorBody.serializer(), ErrorBody("Invalid request")), ContentType.Application.Json, HttpStatusCode.BadRequest)
        } catch (e: IllegalArgumentException) {
            respondText(wire.encodeToString(ErrorBody.serializer(), ErrorBody("Invalid request")), ContentType.Application.Json, HttpStatusCode.BadRequest)
        }
    }

    /** A guest route that fails answers 500, never more. */
    private suspend fun ApplicationCall.guestRoute(handle: suspend ApplicationCall.() -> Unit) {
        try {
            handle()
        } catch (e: Exception) {
            android.util.Log.w("PeerServer", "guest route", e)
            runCatching { respond(HttpStatusCode.InternalServerError) }
        }
    }

    private fun <T> parse(s: KSerializer<T>, text: String) = wire.decodeFromString(s, text)

    private fun io.ktor.server.routing.Route.routes() {
        // A guest's browser: its page, its socket, this phone's files in its chat, and this app to install.
        get("/g") { call.guestRoute { guests.page(this) } }
        webSocket("/g/ws") { guests.serve(this) }
        get("/g/file/{id}") { call.guestRoute { guests.file(this) } }
        get("/g/app.apk") { call.guestRoute { guests.apk(this) } }
        get("/g/shot/{issue}/{n}") { call.guestRoute { guests.shot(this) } }
        get("/g/plain/{token}") { call.guestRoute { guests.plain(this) } }
        get(Routes.HEALTH) {
            val challenge = call.request.queryParameters["challenge"]?.takeIf { it.length in 16..64 }
            call.respondText(wire.encodeToString(Health.serializer(), health(challenge)), ContentType.Application.Json)
        }
        // This phone's photo, the face others show next to its name. None: they draw its default face.
        get(Routes.PEER_AVATAR) {
            val own = withContext(Dispatchers.IO) { photo() } ?: return@get call.respond(HttpStatusCode.NotFound)
            call.response.header("x-content-type-options", "nosniff")
            call.response.header("cache-control", "no-store")
            call.respondBytes(own.bytes, ContentType.parse(own.type))
        }
        // The Wi-Fi Lounge is open to anyone on this Wi-Fi, as the Lounge itself is: texts only, each one checked,
        // and none of them speaking for this phone.
        post(Routes.LOUNGE) {
            val body = call.text()
            call.answer<Unit>(null) {
                if (body.length > 1024 * 1024) throw PeerError(413, "Too much at once")
                val given = parse(LoungeMessages.serializer(), body)
                lounge.receive(given.messages)
                lounge.heardReactions(given.reactions)
            }
        }
        // Who saw which Lounge messages: kept only for this phone's own, and only ever in the Lounge.
        post(Routes.LOUNGE_SEEN) {
            val body = call.text()
            call.answer<Unit>(null) {
                if (body.length > 256 * 1024) throw PeerError(413, "Too much at once")
                lounge.heardSeen(parse(LoungeSeen.serializer(), body).seen)
            }
        }
        get(Routes.LOUNGE) {
            val since = call.request.queryParameters["since"]?.toLongOrNull() ?: 0L
            val files = call.request.queryParameters["files"] != null
            call.answer(LoungeMessages.serializer()) { lounge.kept(since, files) }
        }
        // A file shared in the Lounge from this phone, to any LANDrop that asks while it's offered: always as a download,
        // from the byte asked for, so a fetch cut short carries on.
        get(Routes.loungeFile("{id}")) {
            val file = try {
                withContext(loop) { lounge.servable(call.parameters["id"].orEmpty()) }
            } catch (e: Exception) {
                return@get call.answer<Unit>(null) { throw e }
            }
            val total = file.length()
            val from = call.request.headers["range"]?.let { Regex("^bytes=(\\d+)-$").find(it)?.groupValues?.get(1)?.toLongOrNull() }?.takeIf { it < total } ?: 0L
            call.response.header("accept-ranges", "bytes")
            call.response.header("cache-control", "no-store")
            if (from > 0) call.response.header("content-range", "bytes $from-${total - 1}/$total")
            call.respond(object : OutgoingContent.WriteChannelContent() {
                override val contentType = ContentType.Application.OctetStream
                override val contentLength = total - from
                override val status = if (from > 0) HttpStatusCode.PartialContent else HttpStatusCode.OK
                override suspend fun writeTo(channel: ByteWriteChannel) {
                    withContext(Dispatchers.IO) {
                        file.inputStream().use { inp -> inp.skip(from); channel.toOutputStream().use { inp.copyTo(it, 64 * 1024) } }
                    }
                }
            })
        }
        // A picture of one of this phone's own Lounge photos or videos, offered as its file is, at a grid tile's or
        // bubble's size: another LANDrop shows it from a few KB instead of reading the whole file.
        get(Routes.loungeThumb("{id}", "{size}")) {
            val jpeg = try {
                val px = call.parameters["size"]?.toIntOrNull()?.takeIf { it in LOUNGE_THUMB_SIZES } ?: throw PeerError(404, "No thumbnail")
                val (file, mime) = withContext(loop) { lounge.servableMedia(call.parameters["id"].orEmpty()) }
                lounge.thumb(call.parameters["id"].orEmpty(), file, mime, px) ?: throw PeerError(404, "No thumbnail")
            } catch (e: Exception) {
                return@get call.answer<Unit>(null) { throw e }
            }
            call.response.header("cache-control", "private, max-age=31536000, immutable")
            call.response.header("x-content-type-options", "nosniff")
            call.respondBytes(jpeg, ContentType.Image.JPEG)
        }
        post(Routes.PAIR_INCOMING) {
            val body = call.text()
            try {
                val start = parse(PairStart.serializer(), body)
                // Only from an AirVite that answers back as the same kind of build (test or real): pairing needs it to anyway.
                if (Net.health("http://${call.address}:${start.port}", 3_000) == null) throw PeerError(403, "Not reachable as an AirVite of this kind")
                withContext(loop) { pairing.incoming(start, call.address) }
                call.respondText("{}", ContentType.Application.Json, HttpStatusCode.Accepted)
            } catch (e: Exception) {
                call.answer<Unit>(null) { throw e }
            }
        }
        post(Routes.PAIR_COMMIT) { val b = call.text(); call.answer(PairReveal.serializer()) { pairing.commit(parse(PairCommit.serializer(), b), call.address) } }
        post(Routes.PAIR_REVEAL) { val b = call.text(); call.answer<Unit>(null) { pairing.reveal(parse(PairReveal.serializer(), b), call.address) } }
        post(Routes.PAIR_CONFIRM) { val b = call.text(); call.answer<Unit>(null) { pairing.confirm(parse(PairConfirm.serializer(), b), call.address) } }
        post(Routes.PAIR_PASSKEY_COMMIT) { val b = call.text(); call.answer(PasskeyCommitted.serializer()) { pairing.passkeyCommit(parse(PasskeyCommit.serializer(), b), call.address) } }
        post(Routes.PAIR_PASSKEY_REVEAL) { val b = call.text(); call.answer(PasskeyAnswer.serializer()) { pairing.passkeyReveal(parse(PasskeyReveal.serializer(), b), call.address) } }
        post(Routes.PAIR_CANCEL) { val b = call.text(); call.answer<Unit>(null) { pairing.cancelled(parse(PairCancel.serializer(), b), call.address) } }
        post(Routes.PEER_EVENTS) {
            val body = call.text()
            val headers = call.request.headers
            val request = SignedRequest(call.request.httpMethod.value, call.request.path(), body, { headers[it] }, call.address)
            // Signed for once it's known to come from a paired device, whether it's heard or refused for what it says.
            call.answer<Unit>(null) { paired.receive(request) { receipt -> call.response.headers.append(RECEIPT_HEADER, receipt) } }
        }
        post(Routes.PEER_STREAMS_STATE) {
            val body = call.text()
            val headers = call.request.headers
            val request = SignedRequest(call.request.httpMethod.value, call.request.path(), body, { headers[it] }, call.address)
            call.answer(Sealed.serializer()) { paired.streamsState(request) }
        }
        // A page of a history this phone allowed, for the device it was allowed to.
        get(Routes.peerHistoryPage("{requestId}", "{cursor}")) {
            val headers = call.request.headers
            val request = SignedRequest(call.request.httpMethod.value, call.request.path(), "", { headers[it] }, call.address)
            val requestId = call.parameters["requestId"].orEmpty()
            val cursor = call.parameters["cursor"].orEmpty()
            call.answer(Sealed.serializer()) { withContext(Dispatchers.IO) { paired.historyPage(request, requestId, cursor) } }
        }
        post(Routes.PEER_WHERE) {
            val body = call.text()
            val headers = call.request.headers
            val request = SignedRequest(call.request.httpMethod.value, call.request.path(), body, { headers[it] }, call.address)
            call.answer(Sealed.serializer()) { paired.where(request) }
        }
        // A picture this phone shared through the clipboard, sealed for the paired device asking.
        get(Routes.peerClip("{id}")) {
            val headers = call.request.headers
            val request = SignedRequest(call.request.httpMethod.value, call.request.path(), "", { headers[it] }, call.address)
            val id = call.parameters["id"].orEmpty()
            val served = try {
                withContext(loop) { paired.servedClip(request, id) }
            } catch (e: Exception) {
                return@get call.answer<Unit>(null) { throw e }
            }
            call.respond(object : OutgoingContent.WriteChannelContent() {
                override val contentType = ContentType.Application.OctetStream
                override val contentLength = served.length
                override suspend fun writeTo(channel: ByteWriteChannel) {
                    withContext(Dispatchers.IO) { channel.toOutputStream().use { served.write(it) } }
                }
            })
        }
        // Pieces of one of this phone's streamed files, sealed for the paired device asking.
        get(Routes.peerStream("{id}", "{from}", "{to}")) {
            val headers = call.request.headers
            val request = SignedRequest(call.request.httpMethod.value, call.request.path(), "", { headers[it] }, call.address)
            val served = try {
                val from = call.parameters["from"]?.toLongOrNull() ?: throw PeerError(400, "Which pieces?")
                val to = call.parameters["to"]?.toLongOrNull() ?: throw PeerError(400, "Which pieces?")
                withContext(loop) { paired.servedStream(request, call.parameters["id"].orEmpty(), from, to) }
            } catch (e: Exception) {
                return@get call.answer<Unit>(null) { throw e }
            }
            call.respond(object : OutgoingContent.WriteChannelContent() {
                override val contentType = ContentType.Application.OctetStream
                override val contentLength = served.length
                override suspend fun writeTo(channel: ByteWriteChannel) {
                    withContext(Dispatchers.IO) { channel.toOutputStream().use { served.write(it) } }
                }
            })
        }
        // The picture of one of this phone's streamed photos or videos, sealed for the paired device asking.
        get(Routes.peerThumb("{id}", "{size}")) {
            val headers = call.request.headers
            val request = SignedRequest(call.request.httpMethod.value, call.request.path(), "", { headers[it] }, call.address)
            val sealed = try {
                val px = call.parameters["size"]?.toIntOrNull() ?: throw PeerError(404, "No thumbnail")
                val ask = withContext(loop) { paired.askedThumb(request, call.parameters["id"].orEmpty(), px) }
                paired.sealedThumb(ask)
            } catch (e: Exception) {
                return@get call.answer<Unit>(null) { throw e }
            }
            call.respondText(sealed, ContentType.Text.Plain)
        }
        // The bytes of a file of the chat with the paired device asking, sealed for it, once it's all here.
        get(Routes.peerFile("{id}")) {
            val headers = call.request.headers
            val request = SignedRequest(call.request.httpMethod.value, call.request.path(), "", { headers[it] }, call.address)
            val id = call.parameters["id"].orEmpty()
            val served = try {
                withContext(loop) { paired.servedFile(request, id) }
            } catch (e: Exception) {
                return@get call.answer<Unit>(null) { throw e }
            }
            call.respond(object : OutgoingContent.WriteChannelContent() {
                override val contentType = ContentType.Application.OctetStream
                override val contentLength = served.length
                override suspend fun writeTo(channel: ByteWriteChannel) {
                    withContext(Dispatchers.IO) { channel.toOutputStream().use { served.write(it) } }
                }
            })
        }
    }

    companion object {
        const val DEFAULT_PORT = 4545
        /** A guest's binary frames are at most 256 KB, with their 4-byte header. */
        private const val MAX_GUEST_FRAME = 4 * 1024 * 1024L
    }
}
