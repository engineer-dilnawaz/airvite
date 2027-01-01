package io.github.engineerdilnawaz.landrop.core

import io.ktor.client.HttpClient
import io.ktor.client.engine.okhttp.OkHttp
import io.ktor.client.plugins.HttpTimeout
import io.ktor.client.plugins.timeout
import io.ktor.client.request.get
import io.ktor.client.request.headers
import io.ktor.client.request.post
import io.ktor.client.request.prepareGet
import io.ktor.client.statement.bodyAsChannel
import io.ktor.utils.io.jvm.javaio.toInputStream
import io.ktor.utils.io.readUTF8Line
import io.ktor.client.request.setBody
import io.ktor.client.statement.HttpResponse
import io.ktor.client.statement.bodyAsText
import io.ktor.http.ContentType
import io.ktor.http.content.ByteArrayContent
import io.ktor.http.isSuccess
import kotlinx.serialization.KSerializer

/** A LANDrop answered with an error: its status, and its message for people. */
class PeerError(val status: Int, override val message: String, val headers: Map<String, String> = emptyMap()) : Exception(message)

/** What a paired device answered a signed request with: its status, its receipt, and its time if it refused the time. */
data class SignedAnswer(val status: Int, val receipt: String?, val time: String?)

/** Talking to other LANDrops: JSON in, JSON out, each step with its own time limit. */
/** The receiving device's signature that it got a request: see PairCrypto.deliveryReceipt. */
const val RECEIPT_HEADER = "x-landrop-receipt"
/** A device's own time, when it refused a request as signed too far from it: see PairCrypto.toldTime. */
const val TIME_HEADER = "x-landrop-time"

object Net {
    /** On the test side of the Wi-Fi: the AirVite Test app and dev builds, which never meet the real AirVite. */
    val TEST_NETWORK = io.github.engineerdilnawaz.landrop.BuildConfig.TEST_APP || io.github.engineerdilnawaz.landrop.BuildConfig.DEBUG

    val client = HttpClient(OkHttp) {
        engine {
            preconfigured = okhttp3.OkHttpClient.Builder()
                .socketFactory(LocalRoute.sockets)
                // OkHttp holds back a sixth request to one device until another ends; a Lounge follow and a few files
                // from the same laptop can run longer than that, so the limits are CIO's, which this client used before.
                .dispatcher(okhttp3.Dispatcher().apply { maxRequests = 1000; maxRequestsPerHost = 100 })
                // Another device's redirect is never followed: a hostile one could point this phone at its own
                // localhost or the rest of the Wi-Fi. A 3xx comes back as a refusal.
                .followRedirects(false).followSslRedirects(false)
                .build()
        }
        followRedirects = false
        install(HttpTimeout)
        expectSuccess = false
    }

    /** For our own website and GitHub only, which may redirect (release files do): never for another device. */
    val web = client.config { followRedirects = true }

    /** Sent as bytes so the content type goes exactly as given: a signature covers the body as it is. */
    fun body(text: String, type: String = "application/json") = ByteArrayContent(text.encodeToByteArray(), ContentType.parse(type))

    private suspend fun failed(res: HttpResponse): Nothing {
        val message = runCatching { wire.decodeFromString(ErrorBody.serializer(), res.bodyAsText()).message }.getOrNull() ?: "That AirVite refused"
        throw PeerError(res.status.value, message)
    }

    /** POSTs `body` and returns the answer, or null for 204; throws PeerError when refused. */
    suspend fun <T> post(url: String, path: String, body: String, answer: KSerializer<T>?, timeoutMs: Long = 8_000): T? {
        val res = client.post(url + path) {
            timeout { requestTimeoutMillis = timeoutMs; connectTimeoutMillis = timeoutMs }
            setBody(body(body))
        }
        if (!res.status.isSuccess()) failed(res)
        return if (answer == null || res.status.value == 204) null else wire.decodeFromString(answer, res.bodyAsText())
    }

    /** GETs `path` and reads the answer; throws PeerError when refused. */
    suspend fun <T> get(url: String, path: String, answer: KSerializer<T>, timeoutMs: Long = 8_000): T {
        val res = client.get(url + path) {
            timeout { requestTimeoutMillis = timeoutMs; connectTimeoutMillis = timeoutMs }
        }
        if (!res.status.isSuccess()) failed(res)
        return wire.decodeFromString(answer, res.bodyAsText())
    }

    /**
     * Follows a stream of server-sent events, giving `onLine` each line as it comes, until the other side ends it
     * or the caller stops. Never times out: a quiet stream is still open.
     */
    suspend fun follow(url: String, path: String, onLine: suspend (String) -> Unit) {
        client.prepareGet(url + path) {
            timeout { connectTimeoutMillis = 8_000; socketTimeoutMillis = Long.MAX_VALUE; requestTimeoutMillis = Long.MAX_VALUE }
        }.execute { res ->
            if (!res.status.isSuccess()) throw PeerError(res.status.value, "Refused")
            val channel = res.bodyAsChannel()
            while (!channel.isClosedForRead) onLine(channel.readUTF8Line() ?: break)
        }
    }

    /** A signed POST of a paired device's news; returns the status. */
    suspend fun postSigned(url: String, path: String, body: String, signed: Map<String, String>, timeoutMs: Long): Int =
        client.post(url + path) {
            timeout { requestTimeoutMillis = timeoutMs; connectTimeoutMillis = timeoutMs }
            headers { signed.forEach { (k, v) -> append(k, v) } }
            setBody(body(body, PEER_CONTENT_TYPE))
        }.status.value

    /** A signed POST: its status, and the receipt the device that got it signed it with, if any. */
    suspend fun postSignedReceipt(url: String, path: String, body: String, signed: Map<String, String>, timeoutMs: Long): SignedAnswer =
        client.post(url + path) {
            timeout { requestTimeoutMillis = timeoutMs; connectTimeoutMillis = timeoutMs }
            headers { signed.forEach { (k, v) -> append(k, v) } }
            setBody(body(body, PEER_CONTENT_TYPE))
        }.let { SignedAnswer(it.status.value, it.headers[RECEIPT_HEADER], it.headers[TIME_HEADER]) }

    /** A signed POST that answers with a body: its status and text. */
    suspend fun postSignedText(url: String, path: String, body: String, signed: Map<String, String>, timeoutMs: Long): Pair<Int, String> =
        client.post(url + path) {
            timeout { requestTimeoutMillis = timeoutMs; connectTimeoutMillis = timeoutMs }
            headers { signed.forEach { (k, v) -> append(k, v) } }
            setBody(body(body, PEER_CONTENT_TYPE))
        }.let { it.status.value to it.bodyAsText() }

    /** A signed GET whose answer is read as a stream by `read`, off the main thread; throws when refused. */
    suspend fun <T> getStream(url: String, path: String, signed: Map<String, String>, read: (java.io.InputStream) -> T): T =
        client.prepareGet(url + path) {
            timeout { connectTimeoutMillis = 8_000; socketTimeoutMillis = 30_000; requestTimeoutMillis = Long.MAX_VALUE }
            headers { signed.forEach { (k, v) -> append(k, v) } }
        }.execute { res ->
            if (!res.status.isSuccess()) throw PeerError(res.status.value, "Refused")
            res.bodyAsChannel().toInputStream().use(read)
        }

    /**
     * A plain GET from byte `from` on, read as a stream by `read` with whether the answer started there (a 206) or from
     * the start; throws PeerError when refused.
     */
    suspend fun <T> getFrom(url: String, path: String, from: Long, read: (resumed: Boolean, java.io.InputStream) -> T): T =
        client.prepareGet(url + path) {
            timeout { connectTimeoutMillis = 8_000; socketTimeoutMillis = 30_000; requestTimeoutMillis = Long.MAX_VALUE }
            if (from > 0) headers { append("range", "bytes=$from-") }
        }.execute { res ->
            if (!res.status.isSuccess()) throw PeerError(res.status.value, "Refused")
            res.bodyAsChannel().toInputStream().use { read(res.status.value == 206, it) }
        }

    /** Whether the LANDrop at `url` still answers, as `id`. */
    suspend fun answersAs(url: String, id: String, timeoutMs: Long = 2_000): Boolean = health(url, timeoutMs)?.id == id

    /**
     * Its health, or null when nothing answers there or what answers is the other kind of build: every way of finding,
     * reaching or pairing with another AirVite checks this, so test builds and real ones never connect.
     */
    suspend fun health(url: String, timeoutMs: Long = 2_000, challenge: String? = null): Health? =
        anyHealth(url, timeoutMs, challenge)?.takeIf(::sameBuild)

    /** Its health whichever kind of build it is. */
    suspend fun anyHealth(url: String, timeoutMs: Long = 2_000, challenge: String? = null): Health? = runCatching {
        val res = client.get(url + Routes.HEALTH + (challenge?.let { "?challenge=$it" } ?: "")) { timeout { requestTimeoutMillis = timeoutMs; connectTimeoutMillis = timeoutMs } }
        wire.decodeFromString(Health.serializer(), res.bodyAsText())
    }.getOrNull()

    /** Whether it's the same kind of build as this app: a test build (Health.test) or a real one. */
    fun sameBuild(health: Health): Boolean = (health.test == true) == TEST_NETWORK
}

/**
 * Up to [max] bytes of the stream, fewer at its end. InputStream.readNBytes does this only from Android 13: on 12 or
 * older it isn't there, and every text preview failed with "Couldn't open".
 */
fun java.io.InputStream.readAtMost(max: Int): ByteArray {
    val out = java.io.ByteArrayOutputStream()
    val buffer = ByteArray(DEFAULT_BUFFER_SIZE)
    while (out.size() < max) {
        val n = read(buffer, 0, minOf(buffer.size, max - out.size()))
        if (n < 0) break
        out.write(buffer, 0, n)
    }
    return out.toByteArray()
}

/** Reads the stream to its end, keeping nothing (OutputStream.nullOutputStream is Android 13 and up only). */
fun java.io.InputStream.drain() {
    val buffer = ByteArray(DEFAULT_BUFFER_SIZE)
    while (read(buffer) >= 0) Unit
}
