package io.github.engineerdilnawaz.landrop.crypto

import java.io.InputStream
import java.io.OutputStream
import java.math.BigInteger
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.PrivateKey
import java.security.SecureRandom
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import java.security.spec.ECPrivateKeySpec
import javax.crypto.Cipher
import javax.crypto.KeyAgreement
import javax.crypto.spec.IvParameterSpec
import javax.crypto.spec.SecretKeySpec

/**
 * The browser-guest channel's crypto ("airvite-guest/1"): packages/protocol/src/guest-crypto.ts, byte for byte, which
 * the guest page runs. packages/protocol/fixtures/guest-vectors.json holds what that code makes, and GuestCryptoTest
 * checks this against it.
 *
 * ENCRYPTED AND AUTHENTICATED (AEAD, ChaCha20-Poly1305): every websocket frame after the handshake both ways (JSON and
 * pull answers), the hello's box (name, user agent, a returning guest's token), the welcome, and every body served
 * under /g/file and /g/shot. PLAIN: the page, /g/app.apk, the host's `hi` (its random value and ephemeral public key),
 * the hello's routing fields (version, the guest's random value and ephemeral public key, the public invite id or the
 * guest id), `denied`/`removed` answers to a hello, the per-session ticket header on file requests, and sizes and
 * timing. Nothing is signed: the plain parts are unauthenticated.
 *
 * Forward secrecy (wire v2): each connection's keys also take an ephemeral P-256 ECDH secret, fresh per connection and
 * forgotten after, so a recording can't be opened by someone who later learns the invite or guest key. P-256, not
 * X25519: the platform's X25519 needs API 33 and this app runs from 29; its P-256 ECDH is what pairing uses. File
 * bodies too (wire v3): they're sealed with a random file key made per connection and sent only in the sealed welcome,
 * never with the guest key.
 *
 * ChaCha20-Poly1305 (RFC 8439, 12-byte nonce) rather than XChaCha20: it's what Android's own crypto has (API 28+), and
 * every key here is fresh per connection and direction, or per file response, with counter nonces, so the short nonce
 * is never random.
 */
object GuestCrypto {
    const val VERSION = 3
    /** An ephemeral public key on the wire: an uncompressed P-256 point. */
    const val POINT = 65
    /** Plaintext bytes in one sealed chunk of a file body; sealed, it's this plus the 16-byte tag. */
    const val CHUNK = 64 * 1024
    const val TAG = 16
    /** The random value a file body starts with, its key derived from it. */
    const val SALT = 32
    const val FRAME_JSON: Byte = 1
    const val FRAME_PULL: Byte = 2
    private const val LABEL = "airvite-guest/1 "
    private val random = SecureRandom()

    fun random(n: Int): ByteArray = ByteArray(n).also(random::nextBytes)

    private fun derive(ikm: ByteArray, salt: ByteArray, what: String) = PairCrypto.hkdf(ikm, salt, (LABEL + what).toByteArray())

    /** A connection's ephemeral key pair: `secret` never leaves this phone, `pub` (uncompressed) goes in `hi`. */
    class Ephemeral(val secret: PrivateKey, val pub: ByteArray)

    fun ephemeral(): Ephemeral {
        val pair = KeyPairGenerator.getInstance("EC").apply { initialize(ECGenParameterSpec("secp256r1"), random) }.generateKeyPair()
        return Ephemeral(pair.private, PairCrypto.unb64(PairCrypto.rawPublicKey(pair.public as ECPublicKey)))
    }

    /** A fixed secret scalar as a key (the shared test vectors). */
    internal fun secretOf(scalar: ByteArray): PrivateKey =
        KeyFactory.getInstance("EC").generatePrivate(ECPrivateKeySpec(BigInteger(1, scalar), PairCrypto.curve))

    /** The ECDH secret (the shared point's x, 32 bytes); throws on anything but an uncompressed point on the curve. */
    fun agree(secret: PrivateKey, theirPub: ByteArray): ByteArray {
        require(theirPub.size == POINT && theirPub[0] == 4.toByte()) { "Bad ephemeral key" }
        return KeyAgreement.getInstance("ECDH").run {
            init(secret)
            doPhase(PairCrypto.publicKeyOf(PairCrypto.b64(theirPub)), true)
            generateSecret()
        }.also { require(it.size == 32) { "Bad shared secret" } }
    }

    /**
     * One connection's keys, guest-to-host then host-to-guest: from the invite key (new guest) or guest key (returning)
     * with this connection's ECDH secret `shared`, salted with both random values and both ephemeral public keys.
     */
    fun sessionKeys(base: ByteArray, serverRandom: ByteArray, clientRandom: ByteArray, hostPub: ByteArray, guestPub: ByteArray, shared: ByteArray): Pair<ByteArray, ByteArray> {
        require(base.size == 32 && serverRandom.size == 32 && clientRandom.size == 32 && shared.size == 32) { "Bad key or random value" }
        require(hostPub.size == POINT && guestPub.size == POINT) { "Bad ephemeral key" }
        val ikm = base + shared
        val salt = serverRandom + clientRandom + hostPub + guestPub
        return derive(ikm, salt, "g2h") to derive(ikm, salt, "h2g")
    }

    /** Byte 0 is 1 on a body's last chunk, else 0; bytes 4–11 the counter, big-endian. */
    fun nonce(counter: Long, last: Boolean = false): ByteArray {
        require(counter >= 0)
        val n = ByteArray(12)
        n[0] = if (last) 1 else 0
        for (i in 0 until 8) n[4 + i] = (counter ushr (56 - 8 * i)).toByte()
        return n
    }

    /** Android's provider calls it "ChaCha20/Poly1305/NoPadding", a desktop JVM (the unit tests) "ChaCha20-Poly1305". */
    private val transformation: String by lazy {
        listOf("ChaCha20/Poly1305/NoPadding", "ChaCha20-Poly1305").first { runCatching { Cipher.getInstance(it) }.isSuccess }
    }

    private fun cipher(mode: Int, key: ByteArray, counter: Long, last: Boolean) =
        Cipher.getInstance(transformation).apply { init(mode, SecretKeySpec(key, "ChaCha20"), IvParameterSpec(nonce(counter, last))) }

    fun seal(key: ByteArray, counter: Long, plain: ByteArray, last: Boolean = false, from: Int = 0, length: Int = plain.size): ByteArray =
        cipher(Cipher.ENCRYPT_MODE, key, counter, last).doFinal(plain, from, length)

    /** Throws when it doesn't open: wrong key, counter or last mark, or any byte changed. */
    fun open(key: ByteArray, counter: Long, sealed: ByteArray, last: Boolean = false): ByteArray =
        cipher(Cipher.DECRYPT_MODE, key, counter, last).doFinal(sealed)

    sealed interface Opened
    class Json(val text: String) : Opened
    class Pull(val req: Int, val payload: ByteArray) : Opened

    /**
     * One direction of one connection, strictly in order: the counter is the nonce and is never sent, so a frame
     * replayed, dropped or reordered fails to open. Whoever seals must send each frame in the order sealed.
     */
    class Frames(private val key: ByteArray) {
        private var counter = 0L

        fun sealJson(text: String): ByteArray = seal(key, counter++, byteArrayOf(FRAME_JSON) + text.toByteArray())

        /** A pull answer: the 4-byte big-endian req, then the bytes. */
        fun sealPull(req: Int, payload: ByteArray): ByteArray =
            seal(key, counter++, byteArrayOf(FRAME_PULL, (req ushr 24).toByte(), (req ushr 16).toByte(), (req ushr 8).toByte(), req.toByte()) + payload)

        /** Throws when it doesn't open as the next frame, or isn't a known kind: the connection must then end. */
        fun open(sealed: ByteArray): Opened {
            val plain = open(key, counter, sealed)
            counter++
            return when {
                plain.isNotEmpty() && plain[0] == FRAME_JSON -> Json(Charsets.UTF_8.newDecoder().decode(java.nio.ByteBuffer.wrap(plain, 1, plain.size - 1)).toString())
                plain.size >= 5 && plain[0] == FRAME_PULL -> Pull(java.nio.ByteBuffer.wrap(plain, 1, 4).int, plain.copyOfRange(5, plain.size))
                else -> throw IllegalArgumentException("Unknown frame")
            }
        }
    }

    // ---------- File bodies ----------

    /**
     * A body's key, from its connection's `fileKey` (random, per connection, sent only in the sealed welcome; never the
     * guest key). `what`: "file:<msgId>", "thumb:<msgId>:<px>" or "shot:<issueId>:<n>"; the salt is the body's own, fresh
     * each time.
     */
    fun bodyKey(fileKey: ByteArray, salt: ByteArray, what: String): ByteArray {
        require(fileKey.size == 32 && salt.size == SALT) { "Bad key or salt" }
        return derive(fileKey, salt, what)
    }

    fun chunkCount(size: Long): Long = maxOf(1L, (size + CHUNK - 1) / CHUNK)

    /** The whole chunks covering plaintext bytes [start, end]: first and last chunk, and the bytes they hold. Null past the end. */
    data class Span(val first: Long, val last: Long, val from: Long, val to: Long)

    fun chunkSpan(size: Long, start: Long, end: Long): Span? {
        val lastChunk = chunkCount(size) - 1
        if (start < 0 || start > end || (size > 0 && start >= size) || (size == 0L && start > 0)) return null
        val first = start / CHUNK
        val last = minOf(lastChunk, minOf(end, maxOf(0L, size - 1)) / CHUNK)
        return Span(first, last, first * CHUNK, minOf(size, (last + 1) * CHUNK) - 1)
    }

    fun sealedLength(size: Long, first: Long, last: Long): Long {
        var n = SALT.toLong()
        for (i in first..last) n += minOf(CHUNK.toLong(), size - i * CHUNK) + TAG
        return n
    }

    /**
     * Writes chunks [first, last] of a body of `size`, sealed: its fresh salt, then each chunk and its tag, the body's
     * final chunk marked last. `input` must already be at chunk `first`'s first byte.
     */
    fun writeBody(input: InputStream, out: OutputStream, fileKey: ByteArray, what: String, size: Long, first: Long, last: Long, salt: ByteArray = random(SALT)) {
        val key = bodyKey(fileKey, salt, what)
        val total = chunkCount(size)
        out.write(salt)
        val buf = ByteArray(CHUNK)
        for (i in first..last) {
            val want = minOf(CHUNK.toLong(), size - i * CHUNK).toInt()
            var got = 0
            while (got < want) {
                val n = input.read(buf, got, want - got)
                if (n < 0) throw java.io.EOFException("File shorter than it said")
                got += n
            }
            out.write(seal(key, i, buf, i == total - 1, 0, want))
        }
        out.flush()
    }

    /** A small body (a picture made for the page), sealed whole. */
    fun sealBody(fileKey: ByteArray, what: String, plain: ByteArray, salt: ByteArray = random(SALT)): ByteArray {
        val out = java.io.ByteArrayOutputStream(plain.size + SALT + TAG * chunkCount(plain.size.toLong()).toInt())
        writeBody(plain.inputStream(), out, fileKey, what, plain.size.toLong(), 0, chunkCount(plain.size.toLong()) - 1, salt)
        return out.toByteArray()
    }
}
