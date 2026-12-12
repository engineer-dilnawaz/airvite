package io.github.engineerdilnawaz.landrop.core

import io.github.engineerdilnawaz.landrop.crypto.PairCrypto
import kotlinx.serialization.Serializable

/**
 * What a paired device nearby says of itself over Bluetooth: enough to reach it on the Wi-Fi. A phone that can open
 * a direct Wi-Fi link says so (`d`), and gives its name and passphrase (`link`) when asked to open one.
 */
@Serializable
data class NearbyInfo(val id: String, val name: String, val v: Int, val urls: List<String>, val d: Boolean? = null, val link: LinkInfo? = null)

/** A Wi-Fi Direct group just opened for one paired phone: its network name and passphrase, never the same twice. */
@Serializable
data class LinkInfo(val name: String, val pass: String)

/**
 * The Bluetooth handshake, the same as the laptops' (apps/lan-server/src/bluetooth.ts): one looking for paired
 * devices that are away reads a fresh challenge, and writes 8 bytes per device it's looking for, each from their
 * shared key and that challenge. Only the device a hint was made for can tell it from noise, and answers that one
 * with its addresses, sealed under their shared key. Anyone else gets nothing.
 */
object Handshake {
    private const val VERSION: Byte = 1
    /** A hello that also asks the device to open a direct link: only ever written to one that said it can. */
    private const val VERSION_LINK: Byte = 2
    const val CHALLENGE_BYTES = 16
    private const val HINT_BYTES = 8
    /** A hello stays in one Bluetooth write: anyone paired with more is looked for 20 at a time. */
    const val MAX_HINTS = 20
    private val ADDRESS = Regex("^http://[0-9a-zA-Z.:\\[\\]-]+$")
    /** A Wi-Fi Direct network's name always starts "DIRECT-" and two letters or digits. */
    private val LINK_NAME = Regex("^DIRECT-[A-Za-z0-9]{2}-[A-Za-z0-9]{1,24}$")

    /** What to write to a device that gave `challenge`, to find any of `wanted`; `link` also asks it to open a link. */
    fun hello(challenge: ByteArray, wanted: List<ByteArray>, link: Boolean = false): ByteArray =
        wanted.take(MAX_HINTS).fold(byteArrayOf(if (link) VERSION_LINK else VERSION)) { all, key -> all + PairCrypto.bluetoothHint(key, challenge) }

    /**
     * This device's answer to `hello`: its addresses for the paired device the hello is from, or nothing. Asked for a
     * direct link, `link` opens one for that device (by its shared key) and its name and passphrase go in the answer,
     * sealed like the rest, so only that device learns them.
     */
    fun answer(challenge: ByteArray, hello: ByteArray, paired: List<ByteArray>, self: NearbyInfo, link: (ByteArray) -> LinkInfo? = { null }): ByteArray {
        if (challenge.size != CHALLENGE_BYTES || hello.isEmpty() || (hello[0] != VERSION && hello[0] != VERSION_LINK)) return ByteArray(0)
        val hints = (1..hello.size - HINT_BYTES step HINT_BYTES).take(MAX_HINTS)
            .map { PairCrypto.hex(hello.copyOfRange(it, it + HINT_BYTES)) }.toSet()
        val key = paired.firstOrNull { PairCrypto.hex(PairCrypto.bluetoothHint(it, challenge)) in hints } ?: return ByteArray(0)
        val said = if (hello[0] == VERSION_LINK) self.copy(link = link(key)) else self
        return PairCrypto.unb64(PairCrypto.seal(key, wire.encodeToString(NearbyInfo.serializer(), said).toByteArray(), PairCrypto.bluetoothLabel(challenge)))
    }

    /** Which of `wanted` (id to shared key) answered, and what it said; null for nothing, or anything else. */
    fun opened(reply: ByteArray, challenge: ByteArray, wanted: List<Pair<String, ByteArray>>): NearbyInfo? {
        if (reply.isEmpty() || challenge.size != CHALLENGE_BYTES) return null
        for ((id, key) in wanted) {
            val info = try {
                wire.decodeFromString(NearbyInfo.serializer(), String(PairCrypto.open(key, PairCrypto.b64(reply), PairCrypto.bluetoothLabel(challenge))))
            } catch (_: Exception) {
                continue
            }
            // Sealed under this pairing's key, so it's this device: one saying it's another is ignored.
            val sane = info.id == id && info.name.isNotBlank() && info.name.length <= 64 && info.urls.size <= 4 && info.urls.all(ADDRESS::matches) &&
                info.link.let { it == null || (LINK_NAME.matches(it.name) && it.pass.length in 8..63) }
            return info.takeIf { sane }
        }
        return null
    }
}
