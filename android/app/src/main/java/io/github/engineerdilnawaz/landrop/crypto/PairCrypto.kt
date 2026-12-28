package io.github.engineerdilnawaz.landrop.crypto

import java.math.BigInteger
import java.security.AlgorithmParameters
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.MessageDigest
import java.security.PrivateKey
import java.security.PublicKey
import java.security.SecureRandom
import java.security.Signature
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import java.security.spec.ECParameterSpec
import java.security.spec.ECPoint
import java.security.spec.ECPublicKeySpec
import java.security.spec.PKCS8EncodedKeySpec
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.KeyAgreement
import javax.crypto.Mac
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/**
 * The laptops' pairing crypto (apps/lan-server/src/pair-crypto.ts), byte for byte: every value here must come out the
 * same as there, or a phone and a laptop can't pair. packages/protocol/fixtures/crypto-vectors.json holds what the
 * laptops' code makes, and the tests check this against it.
 */
object PairCrypto {
    private val random = SecureRandom()
    internal val curve: ECParameterSpec by lazy {
        AlgorithmParameters.getInstance("EC").apply { init(ECGenParameterSpec("secp256r1")) }.getParameterSpec(ECParameterSpec::class.java)
    }

    fun b64(bytes: ByteArray): String = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes)
    fun unb64(text: String): ByteArray = Base64.getUrlDecoder().decode(text)
    fun hex(bytes: ByteArray): String = bytes.joinToString("") { "%02x".format(it) }
    fun sha256(bytes: ByteArray): ByteArray = MessageDigest.getInstance("SHA-256").digest(bytes)

    /** Lengths go in too, so no two different lists of parts hash alike. A length counts UTF-16 units, as JavaScript's does. */
    private fun framed(parts: List<String>): ByteArray = parts.joinToString("") { "${it.length}:$it" }.toByteArray()
    fun hash(vararg parts: String): ByteArray = sha256(framed(parts.toList()))
    private fun hmac(key: ByteArray, data: ByteArray): ByteArray =
        Mac.getInstance("HmacSHA256").run { init(SecretKeySpec(key, "HmacSHA256")); doFinal(data) }

    /** HKDF-SHA256 (RFC 5869) for up to 32 bytes, as Node's hkdfSync: an empty salt is 32 zero bytes. */
    fun hkdf(ikm: ByteArray, salt: ByteArray, info: ByteArray, length: Int = 32): ByteArray {
        require(length <= 32)
        val prk = hmac(if (salt.isEmpty()) ByteArray(32) else salt, ikm)
        return hmac(prk, info + byteArrayOf(1)).copyOf(length)
    }

    // ---------- Identity ----------

    /** A device's long-term P-256 key pair. `publicKey` is the uncompressed point, base64url; `privateKey` is PKCS#8. */
    class Identity(val privateKeyBytes: ByteArray, val publicKey: String) {
        val id: String = deviceIdOf(publicKey)
        val privateKey: PrivateKey = KeyFactory.getInstance("EC").generatePrivate(PKCS8EncodedKeySpec(privateKeyBytes))
        /** The key this device vouches for its own messages with: only it can work it out. */
        val ownMessageKey: ByteArray by lazy { hkdf(privateKeyBytes, ByteArray(0), "landrop-own-message".toByteArray()) }
    }

    fun newIdentity(): Identity {
        val pair = KeyPairGenerator.getInstance("EC").apply { initialize(ECGenParameterSpec("secp256r1"), random) }.generateKeyPair()
        return Identity(pair.private.encoded, rawPublicKey(pair.public as ECPublicKey))
    }

    /** A device's id: the start of its public key's SHA-256, so nobody can claim an id without its key. */
    fun deviceIdOf(publicKey: String): String = hex(sha256(unb64(publicKey))).substring(0, 32)

    private fun fixed32(n: BigInteger): ByteArray {
        val bytes = n.toByteArray()
        return when {
            bytes.size == 32 -> bytes
            bytes.size > 32 -> bytes.copyOfRange(bytes.size - 32, bytes.size)
            else -> ByteArray(32 - bytes.size) + bytes
        }
    }

    internal fun rawPublicKey(key: ECPublicKey): String = b64(byteArrayOf(4) + fixed32(key.w.affineX) + fixed32(key.w.affineY))

    internal fun publicKeyOf(publicKey: String): PublicKey {
        val raw = unb64(publicKey)
        require(raw.size == 65 && raw[0] == 4.toByte()) { "Not an uncompressed P-256 point" }
        val point = ECPoint(BigInteger(1, raw.copyOfRange(1, 33)), BigInteger(1, raw.copyOfRange(33, 65)))
        return KeyFactory.getInstance("EC").generatePublic(ECPublicKeySpec(point, curve))
    }

    // ---------- Pairing codes ----------

    /** A pairing side's random value: 16 bytes, base64url. */
    fun nonce(): String = b64(ByteArray(16).also(random::nextBytes))

    /** Binds the asked side to its random value before it sees the asker's. */
    fun commit(publicKey: String, value: String): String = b64(hash("landrop-commit", publicKey, value))

    /** The 6 digits both people check: from both keys and both random values, asker first. */
    fun digits(askerKey: String, askedKey: String, askerNonce: String, askedNonce: String): String {
        val h = hash("landrop-digits", askerKey, askedKey, askerNonce, askedNonce)
        val first = ((h[0].toLong() and 0xFF) shl 24) or ((h[1].toLong() and 0xFF) shl 16) or ((h[2].toLong() and 0xFF) shl 8) or (h[3].toLong() and 0xFF)
        return (first % 1_000_000).toString().padStart(6, '0')
    }

    /**
     * The security code two paired devices can compare at any time: twelve digits from both keys, in either order, as
     * the laptops work it out. A device in the middle when they paired would have given each a different key.
     */
    fun securityCode(keyA: String, keyB: String): String {
        val (first, second) = listOf(keyA, keyB).sorted()
        val h = hash("landrop-security-code", first, second)
        return listOf(0, 4, 8).joinToString("") { at ->
            val n = ((h[at].toLong() and 0xFF) shl 24) or ((h[at + 1].toLong() and 0xFF) shl 16) or ((h[at + 2].toLong() and 0xFF) shl 8) or (h[at + 3].toLong() and 0xFF)
            (n % 10_000).toString().padStart(4, '0')
        }
    }

    /** One round of proving a typed code: binds one bit of it to this side's random value (the HMAC key is the value's text). */
    fun passkeyCommit(value: String, requestId: String, round: Int, committerKey: String, otherKey: String, bit: Int): String =
        b64(hmac(value.toByteArray(), framed(listOf("landrop-passkey", requestId, round.toString(), committerKey, otherKey, bit.toString()))))

    /** This device's word that it sent a message, which only it can check. */
    fun vouch(key: ByteArray, id: String, createdAt: Long, text: String?, sha256: String?): String =
        b64(hmac(key, framed(listOf(id, createdAt.toString(), text ?: "", sha256 ?: ""))))

    // ---------- Signed requests ----------

    private fun signedBytes(method: String, path: String, body: String, at: Long, nonce: String): ByteArray =
        hash("landrop-request", method.uppercase(), path, hex(hash(body)), at.toString(), nonce)

    fun sign(identity: Identity, method: String, path: String, body: String, at: Long, nonce: String): String {
        val der = Signature.getInstance("SHA256withECDSA").run {
            initSign(identity.privateKey)
            update(signedBytes(method, path, body, at, nonce))
            sign()
        }
        return b64(derToRaw(der))
    }

    fun verify(publicKey: String, method: String, path: String, body: String, at: Long, nonce: String, signature: String): Boolean = try {
        Signature.getInstance("SHA256withECDSA").run {
            initVerify(publicKeyOf(publicKey))
            update(signedBytes(method, path, body, at, nonce))
            verify(rawToDer(unb64(signature)))
        }
    } catch (e: Exception) {
        false
    }

    // ---------- Signed Wi-Fi Lounge cards, as on the laptops (pair-crypto.ts) ----------

    /**
     * The exact bytes a Lounge card's signature covers, as the laptops' loungeSignedBytes: each field 0x00 when absent,
     * or 0x01, its UTF-8 length as 4 bytes big-endian, then its UTF-8 bytes. Which fields, in which order, is
     * LoungeMessage.signedFields (Lounge.kt).
     */
    fun loungeSignedBytes(fields: List<String?>): ByteArray {
        val out = java.io.ByteArrayOutputStream()
        for (f in fields) {
            if (f == null) { out.write(0); continue }
            val bytes = f.toByteArray(Charsets.UTF_8)
            out.write(1)
            out.write(java.nio.ByteBuffer.allocate(4).putInt(bytes.size).array())
            out.write(bytes)
        }
        return out.toByteArray()
    }

    /** ECDSA P-256 SHA-256 over `bytes`, r‖s, base64url: a Lounge card's `sig`. */
    fun signLounge(identity: Identity, bytes: ByteArray): String {
        val der = Signature.getInstance("SHA256withECDSA").run {
            initSign(identity.privateKey)
            update(bytes)
            sign()
        }
        return b64(derToRaw(der))
    }

    fun loungeSignatureValid(publicKey: String, bytes: ByteArray, signature: String): Boolean = try {
        Signature.getInstance("SHA256withECDSA").run {
            initVerify(publicKeyOf(publicKey))
            update(bytes)
            verify(rawToDer(unb64(signature)))
        }
    } catch (e: Exception) {
        false
    }

    // ---------- Groups of paired devices, as on the laptops (pair-crypto.ts) ----------

    /**
     * A group's id made from its creator's public key and a random salt: "grp:" + the first 16 bytes of
     * hash("landrop-group", key, salt), in hex. Whoever shows a key and salt that make the id is the one who made it.
     */
    fun groupIdOf(creatorKey: String, salt: String): String = "grp:" + hex(hash("landrop-group", creatorKey, salt).copyOf(16))

    /** Whether `creatorKey` and `salt` made group `groupId`: its creator is then deviceIdOf(creatorKey). */
    fun groupCreatorProven(groupId: String, creatorKey: String?, salt: String?): Boolean = try {
        creatorKey != null && salt != null && unb64(creatorKey).firstOrNull() == 4.toByte() && groupIdOf(creatorKey, salt) == groupId
    } catch (e: Exception) {
        false
    }

    /** The creator's signature that it removed `member` from `groupId` at `at`: signed, not encrypted. */
    fun signGroupRemoval(identity: Identity, groupId: String, member: String, at: Long): String {
        val der = Signature.getInstance("SHA256withECDSA").run {
            initSign(identity.privateKey)
            update(hash("landrop-group-remove", groupId, member, at.toString()))
            sign()
        }
        return b64(derToRaw(der))
    }

    fun groupRemovalValid(creatorKey: String, groupId: String, member: String, at: Long, sig: String?): Boolean = try {
        sig != null && Signature.getInstance("SHA256withECDSA").run {
            initVerify(publicKeyOf(creatorKey))
            update(hash("landrop-group-remove", groupId, member, at.toString()))
            verify(rawToDer(unb64(sig)))
        }
    } catch (e: Exception) {
        false
    }

    // ---------- Proving who answers, as on the laptops (pair-crypto.ts) ----------

    /** This device's answer to a health check's challenge: its signature over the challenge and its id. */
    fun proveHealth(identity: Identity, challenge: String): String {
        val der = Signature.getInstance("SHA256withECDSA").run {
            initSign(identity.privateKey)
            update(hash("landrop-health", challenge, identity.id))
            sign()
        }
        return b64(derToRaw(der))
    }

    fun healthProven(publicKey: String, id: String, challenge: String, proof: String): Boolean = try {
        Signature.getInstance("SHA256withECDSA").run {
            initVerify(publicKeyOf(publicKey))
            update(hash("landrop-health", challenge, id))
            verify(rawToDer(unb64(proof)))
        }
    } catch (e: Exception) {
        false
    }

    /** A paired device's word that it got the request with `nonce`: only the two of them can make it. */
    fun deliveryReceipt(key: ByteArray, nonce: String): String = b64(hmac(key, "landrop-receipt".toByteArray() + nonce.toByteArray()).copyOf(16))

    fun receiptValid(key: ByteArray, nonce: String, receipt: String?): Boolean =
        receipt != null && java.security.MessageDigest.isEqual(deliveryReceipt(key, nonce).toByteArray(), receipt.toByteArray())

    /**
     * A paired device's own time, told to one whose request it refused as too far off: "time.mac", where only the two
     * of them can make the mac, bound to the refused request's nonce, as on the laptops (pair-crypto.ts).
     */
    fun toldTime(key: ByteArray, time: Long, nonce: String): String =
        "$time." + b64(hmac(key, "landrop-time".toByteArray() + time.toString().toByteArray() + nonce.toByteArray()).copyOf(16))

    /** The time in a `toldTime` header, if it's really from that device for that request. */
    fun timeTold(key: ByteArray, header: String?, nonce: String): Long? {
        val time = header?.substringBefore(".")?.toLongOrNull() ?: return null
        return time.takeIf { java.security.MessageDigest.isEqual(toldTime(key, time, nonce).toByteArray(), header.toByteArray()) }
    }

    /** The headers that prove a request comes from this device. */
    fun signedHeaders(identity: Identity, method: String, path: String, body: String, at: Long = System.currentTimeMillis()): Map<String, String> {
        val once = nonce()
        return mapOf(
            "authorization" to "Peer ${identity.id}",
            "x-landrop-at" to at.toString(),
            "x-landrop-nonce" to once,
            "x-landrop-sig" to sign(identity, method, path, body, at, once),
        )
    }

    // The laptops send signatures as r‖s (IEEE P1363); Java's are DER.
    private fun derToRaw(der: ByteArray): ByteArray {
        var i = 2
        if (der[1].toInt() and 0x80 != 0) i += der[1].toInt() and 0x7F
        fun next(): BigInteger {
            check(der[i] == 0x02.toByte())
            val len = der[i + 1].toInt()
            val n = BigInteger(1, der.copyOfRange(i + 2, i + 2 + len))
            i += 2 + len
            return n
        }
        return fixed32(next()) + fixed32(next())
    }

    private fun rawToDer(raw: ByteArray): ByteArray {
        require(raw.size == 64)
        fun int(bytes: ByteArray): ByteArray {
            val trimmed = BigInteger(1, bytes).toByteArray()
            return byteArrayOf(0x02, trimmed.size.toByte()) + trimmed
        }
        val body = int(raw.copyOfRange(0, 32)) + int(raw.copyOfRange(32, 64))
        return byteArrayOf(0x30, body.size.toByte()) + body
    }

    // ---------- Sealing: only the two paired devices can read what they send ----------

    /** The AES-256 key two paired devices share: ECDH, then HKDF tied to both public keys. */
    fun sharedKey(identity: Identity, theirPublicKey: String): ByteArray {
        val secret = KeyAgreement.getInstance("ECDH").run {
            init(identity.privateKey)
            doPhase(publicKeyOf(theirPublicKey), true)
            generateSecret()
        }
        val pair = listOf(identity.publicKey, theirPublicKey).sorted().joinToString(".")
        return hkdf(secret, "landrop-pair-v1".toByteArray(), pair.toByteArray())
    }

    private const val TAG_BITS = 128

    /**
     * What a paired device writes over Bluetooth to say who it is, to the one device that can tell: 8 bytes from their
     * shared key and the challenge that device just gave. To anyone else it's noise, and it's never the same twice.
     */
    fun bluetoothHint(key: ByteArray, challenge: ByteArray): ByteArray =
        hmac(key, "landrop-ble-hello".toByteArray() + challenge).copyOf(8)

    /** What a Bluetooth answer is sealed under: tied to its challenge, so an old answer can't be played again. */
    fun bluetoothLabel(challenge: ByteArray): String = "landrop-ble:${hex(challenge)}"

    /** AES-256-GCM under a fresh 12-byte IV: IV, ciphertext and tag, base64url. Opening it under another label fails. */
    fun seal(key: ByteArray, plain: ByteArray, label: String): String {
        val iv = ByteArray(12).also(random::nextBytes)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply {
            init(Cipher.ENCRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(TAG_BITS, iv))
            updateAAD(label.toByteArray())
        }
        return b64(iv + cipher.doFinal(plain))
    }

    /** Opens what `seal` made; throws if the key or label is wrong or any byte was changed. */
    fun open(key: ByteArray, sealed: String, label: String): ByteArray {
        val bytes = unb64(sealed)
        require(bytes.size >= 12 + 16) { "Too short to be sealed" }
        val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply {
            init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(TAG_BITS, bytes, 0, 12))
            updateAAD(label.toByteArray())
        }
        return cipher.doFinal(bytes, 12, bytes.size - 12)
    }

    // ---------- Files: sealed in 64 KB pieces, so they stream without being held in memory ----------

    private const val PIECE = 64 * 1024
    private const val TAG = 16
    private fun pieces(size: Long) = maxOf(1L, (size + PIECE - 1) / PIECE)
    private fun pieceIv(start: ByteArray, i: Long) = ByteArray(12).also {
        start.copyInto(it)
        for (b in 0 until 4) it[8 + b] = (i shr (24 - 8 * b)).toByte()
    }
    private fun pieceCipher(mode: Int, key: ByteArray, start: ByteArray, label: String, i: Long, last: Boolean) =
        Cipher.getInstance("AES/GCM/NoPadding").apply {
            init(mode, SecretKeySpec(key, "AES"), GCMParameterSpec(TAG_BITS, pieceIv(start, i)))
            updateAAD("$label:$i:${if (last) 1 else 0}".toByteArray())
        }

    /** How many bytes a file of `size` bytes is once sealed. */
    fun sealedSize(size: Long): Long = 8 + size + TAG * pieces(size)

    /**
     * Seals the `size` bytes of `input` into `output` as the laptops' sealStream does: a random 8-byte start, then each
     * piece with the IV start‖piece number and the label "<label>:<piece>:<1 if last, else 0>". `onBytes` hears each
     * piece's plain length as it goes.
     */
    fun sealFile(key: ByteArray, label: String, size: Long, input: java.io.InputStream, output: java.io.OutputStream, onBytes: (Int) -> Unit = {}) {
        val start = ByteArray(8).also(random::nextBytes)
        output.write(start)
        val count = pieces(size)
        val buffer = ByteArray(PIECE)
        for (i in 0 until count) {
            val length = if (i == count - 1) (size - (count - 1) * PIECE).toInt() else PIECE
            java.io.DataInputStream(input).readFully(buffer, 0, length)
            output.write(pieceCipher(Cipher.ENCRYPT_MODE, key, start, label, i, i == count - 1).doFinal(buffer, 0, length))
            onBytes(length)
        }
    }

    // ---------- Streams: any run of a file's pieces, sealed as asked, so a video plays and jumps from its sender ----------

    /** The bytes in each piece of a streamed file: a range is asked for in whole pieces. */
    const val STREAM_PIECE = PIECE

    /** How many pieces a file of `size` bytes has. */
    fun pieceCount(size: Long): Long = pieces(size)

    private fun pieceLength(size: Long, i: Long) = if (i == pieces(size) - 1) (size - i * PIECE).toInt() else PIECE

    /** How many bytes pieces [from, to] of a file of `size` bytes are once sealed. */
    fun sealedPiecesSize(size: Long, from: Long, to: Long): Long =
        8 + (from..to).sumOf { pieceLength(size, it).toLong() + TAG }

    /**
     * Seals pieces [from, to] of a file of `size` bytes, read from `input` (at piece `from`), as sealFile seals them: a
     * fresh random 8-byte start, then each piece with the IV start‖its number and the label "<label>:<number>:<1 if the
     * file's last, else 0>". Its number and the file's end are in what's checked, so no piece can be moved, swapped
     * for another file's or the stream cut short unnoticed.
     */
    fun sealPieces(key: ByteArray, label: String, size: Long, from: Long, to: Long, input: java.io.InputStream, output: java.io.OutputStream) {
        require(from in 0..to && to < pieces(size)) { "No such pieces" }
        val start = ByteArray(8).also(random::nextBytes)
        output.write(start)
        val buffer = ByteArray(PIECE)
        val data = java.io.DataInputStream(input)
        for (i in from..to) {
            val length = pieceLength(size, i)
            data.readFully(buffer, 0, length)
            output.write(pieceCipher(Cipher.ENCRYPT_MODE, key, start, label, i, i == pieces(size) - 1).doFinal(buffer, 0, length))
        }
    }

    /**
     * Opens what sealPieces made for pieces [from, to], handing each piece's plain bytes to `onPiece` as it's checked;
     * throws if anything is missing, extra or changed.
     */
    fun openPieces(key: ByteArray, label: String, size: Long, from: Long, to: Long, input: java.io.InputStream, onPiece: (Long, ByteArray) -> Unit) {
        require(from in 0..to && to < pieces(size)) { "No such pieces" }
        val data = java.io.DataInputStream(input)
        val start = ByteArray(8).also(data::readFully)
        val buffer = ByteArray(PIECE + TAG)
        for (i in from..to) {
            val length = pieceLength(size, i) + TAG
            data.readFully(buffer, 0, length)
            onPiece(i, pieceCipher(Cipher.DECRYPT_MODE, key, start, label, i, i == pieces(size) - 1).doFinal(buffer, 0, length))
        }
        if (data.read() != -1) throw java.io.IOException("More bytes than the pieces have")
    }

    /** Opens what sealFile (or a laptop's sealStream) made for a file of `size` bytes; throws if anything is missing, extra or changed. */
    fun openFile(key: ByteArray, label: String, size: Long, input: java.io.InputStream, output: java.io.OutputStream, onBytes: (Int) -> Unit = {}) {
        val data = java.io.DataInputStream(input)
        val start = ByteArray(8).also(data::readFully)
        val count = pieces(size)
        val buffer = ByteArray(PIECE + TAG)
        for (i in 0 until count) {
            val length = (if (i == count - 1) (size - (count - 1) * PIECE).toInt() else PIECE) + TAG
            data.readFully(buffer, 0, length)
            output.write(pieceCipher(Cipher.DECRYPT_MODE, key, start, label, i, i == count - 1).doFinal(buffer, 0, length))
            onBytes(length - TAG)
        }
        if (data.read() != -1) throw java.io.IOException("More bytes than the file has")
    }
}
