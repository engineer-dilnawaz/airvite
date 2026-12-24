package io.github.engineerdilnawaz.landrop.core

import io.ktor.http.ContentType
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.http.content.OutgoingContent
import io.ktor.http.headersOf
import io.ktor.server.application.call
import io.ktor.server.cio.CIO
import io.ktor.server.engine.EmbeddedServer
import io.ktor.server.engine.embeddedServer
import io.ktor.server.response.respond
import io.ktor.server.response.respondBytes
import io.ktor.server.routing.get
import io.ktor.server.routing.routing
import io.ktor.utils.io.ByteWriteChannel
import io.ktor.utils.io.jvm.javaio.toOutputStream
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/**
 * Plays files streamed to this phone: Android's players can't open sealed pieces, so they read from here, on this
 * phone alone (127.0.0.1, behind a secret made at each start), and each range they ask for is fetched from the
 * sender, checked and handed over as plain bytes. Only the video player keeps what it has read, until the app next
 * starts (MediaViewer's StreamCache); a file only stays for good with Save a copy.
 */
class StreamProxy(private val paired: Paired, private val store: Store) {
    private var server: EmbeddedServer<*, *>? = null
    private val secret = ByteArray(16).also(java.security.SecureRandom()::nextBytes).joinToString("") { "%02x".format(it) }
    @Volatile private var port = 0
    // Its own lane: hundreds of tiles asking at once wait their turn here, not in the threads everything else shares.
    private val serving = Dispatchers.IO.limitedParallelism(STREAMS_AT_ONCE)

    suspend fun start() {
        val s = embeddedServer(CIO, port = 0, host = "127.0.0.1") {
            routing {
                // A streamed photo's or video's small picture, made by its sender's computer; 404 where it can't be (the
                // caller reads the file itself then).
                get("/t/{secret}/{id}/{px}") {
                    val id = call.parameters["id"].orEmpty()
                    val px = call.parameters["px"]?.toIntOrNull()
                    val jpeg = if (call.parameters["secret"] == secret && px != null) withContext(serving) { runCatching { paired.thumbnail(id, px) }.getOrNull() } else null
                    if (jpeg == null) return@get call.respond(HttpStatusCode.NotFound)
                    call.respondBytes(jpeg, ContentType.Image.JPEG)
                }
                get("/s/{secret}/{id}") {
                    val id = call.parameters["id"].orEmpty()
                    val a = if (call.parameters["secret"] == secret) withContext(Dispatchers.IO) { store.message(id) }?.attachment?.takeIf { it.live } else null
                    if (a == null) return@get call.respond(HttpStatusCode.NotFound)
                    val size = a.size
                    // An empty file: nothing to read from its sender.
                    if (size == 0L) return@get call.respondBytes(ByteArray(0), runCatching { ContentType.parse(a.mimeType) }.getOrDefault(ContentType.Application.OctetStream))
                    // One range, as players ask: "bytes=a-b" or "bytes=a-"; none is the whole file.
                    val asked = call.request.headers[HttpHeaders.Range]?.let { Regex("""bytes=(\d*)-(\d*)""").matchEntire(it.trim()) }
                    val first = asked?.groupValues?.get(1)?.toLongOrNull() ?: 0L
                    val last = (asked?.groupValues?.get(2)?.toLongOrNull() ?: (size - 1)).coerceAtMost(size - 1)
                    if (first > last || first >= size) {
                        return@get call.respond(object : OutgoingContent.NoContent() {
                            override val status = HttpStatusCode.RequestedRangeNotSatisfiable
                            override val headers = headersOf(HttpHeaders.ContentRange, "bytes */$size")
                        })
                    }
                    val type = runCatching { ContentType.parse(a.mimeType) }.getOrDefault(ContentType.Application.OctetStream)
                    call.respond(object : OutgoingContent.WriteChannelContent() {
                        override val status = if (asked != null) HttpStatusCode.PartialContent else HttpStatusCode.OK
                        override val contentType = type
                        override val contentLength = last - first + 1
                        override val headers = headersOf(
                            HttpHeaders.AcceptRanges to listOf("bytes"),
                            *(if (asked != null) arrayOf(HttpHeaders.ContentRange to listOf("bytes $first-$last/$size")) else emptyArray()),
                        )
                        override suspend fun writeTo(channel: ByteWriteChannel) = withContext(serving) {
                            val out = channel.toOutputStream()
                            val piece = io.github.engineerdilnawaz.landrop.crypto.PairCrypto.STREAM_PIECE.toLong()
                            var from = first / piece
                            val to = last / piece
                            // A few pieces at a time, so a player that stops reading (a seek, say) stops the fetching too.
                            while (from <= to) {
                                val batchTo = minOf(to, from + STREAM_BATCH - 1)
                                paired.streamPieces(id, from, batchTo) { i, bytes ->
                                    val at = i * piece
                                    val start = maxOf(first, at) - at
                                    val end = minOf(last + 1, at + bytes.size) - at
                                    if (end > start) out.write(bytes, start.toInt(), (end - start).toInt())
                                }
                                from = batchTo + 1
                            }
                            out.flush()
                        }
                    })
                }
            }
        }
        s.startSuspend(wait = false)
        server = s
        port = s.engine.resolvedConnectors().first().port
    }

    fun stop() = server?.stop(200, 500)

    /** Where a player reads a file streamed to this phone; null until started. */
    fun url(messageId: String): String? = port.takeIf { it > 0 }?.let { "http://127.0.0.1:$it/s/$secret/$messageId" }

    /** Where a grid reads a streamed file's small picture, made by its sender's computer; null until started. */
    fun thumbUrl(messageId: String, px: Int): String? = port.takeIf { it > 0 }?.let { "http://127.0.0.1:$it/t/$secret/$messageId/$px" }
}

/** Streamed files served to this phone's players and previews at once; the rest wait their turn. */
private const val STREAMS_AT_ONCE = 8
