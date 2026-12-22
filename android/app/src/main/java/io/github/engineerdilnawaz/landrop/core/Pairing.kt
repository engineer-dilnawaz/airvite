package io.github.engineerdilnawaz.landrop.core

import io.github.engineerdilnawaz.landrop.crypto.PairCrypto
import java.security.SecureRandom
import java.util.UUID
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.serialization.encodeToString

/** What the screen shows of one pairing. */
data class PairView(
    val requestId: String,
    /** The other device's id, as far as it's known: its circle is drawn from it, as everywhere else. */
    val deviceId: String,
    val name: String,
    val mode: String,
    val asker: Boolean,
    val stage: Stage,
) {
    sealed interface Stage {
        /** Asked: waiting for the other person to allow. */
        data object Waiting : Stage
        /** Someone asks to pair: Allow or Decline. */
        data object Incoming : Stage
        /** Allowed here, keys being swapped. */
        data object Connecting : Stage
        /** Compare: both check `digits`. Type: the asker shows `digits`, the asked types them (digits null). */
        data class Code(val digits: String?, val triesLeft: Int? = null, val checking: Boolean = false, val confirmed: Boolean = false) : Stage
        data class Failed(val reason: String) : Stage
        data class Done(val deviceId: String) : Stage
    }
}

/**
 * Pairing with another LANDrop the way Bluetooth does, exactly as apps/lan-server/src/pairing.ts does it, so a phone
 * pairs with a laptop or another phone either way round. Compare mode: both work out the same 6 digits from both
 * keys and both random values, and both people check them. Type mode: the asker shows a random code; the asked
 * person types it, and their LANDrop proves it knows the code one bit at a time over 20 rounds. Ask mode (AirDrop's
 * way, the default): compare mode without the check, so accepting is all it takes; the security code in the chat's
 * menu is there for anyone who wants to check later. It travels as compare with `ask` set, as the laptops send it.
 *
 * Everything runs on `scope`, one step at a time (as Node's event loop does), so no two steps touch a pairing at once.
 */
class Pairing(
    private val store: Store,
    private val scope: CoroutineScope,
    private val heard: (String) -> Seen?,
    private val selfName: () -> String,
    private val port: () -> Int,
    private val onPaired: (PairedDevice) -> Unit,
    private val onIncoming: (PairView) -> Unit,
    private val log: NoteLog,
    /** A request to this phone moved on (paired, declined, ended): its notification says so. */
    private val onAnswered: (requestId: String, deviceId: String, name: String, kind: NoteKind) -> Unit,
) {
    private class P(
        val requestId: String,
        val asker: Boolean,
        val mode: String,
        var otherId: String,
        var otherName: String,
        val otherUrl: String,
        var otherKey: String?,
        val mine: String,
    ) {
        var theirs: String? = null
        var commitment: String? = null
        var ready = false
        var digits: String? = null
        var proofRound = 0
        var proofTheirCommitment: String? = null
        var proofMine: String? = null
        var hasProof = false
        var proving = false
        var allowed = false
        var confirmedHere = false
        var confirmedThere = false
        var triesLeft = TRIES
        var missed = 0
        lateinit var expires: Job
    }

    private val pairings = mutableMapOf<String, P>()
    private val self get() = store.identity
    private val random = SecureRandom()
    private val _views = MutableStateFlow<Map<String, PairView>>(emptyMap())
    /** Every pairing the screen should know about, including ones that just ended (until dismissed). */
    val views: StateFlow<Map<String, PairView>> = _views

    private fun show(p: P, stage: PairView.Stage) =
        _views.update { it + (p.requestId to PairView(p.requestId, p.otherId, p.otherName, p.mode, p.asker, stage)) }

    fun dismiss(requestId: String) = _views.update { it - requestId }

    private suspend fun post(url: String, path: String, body: String) { Net.post<Unit>(url, path, body, null) }

    /** Notifications keeps one entry per request, updated as it goes; a request to this phone updates its notification too. */
    private fun noted(p: P, kind: NoteKind) {
        log.add(p.requestId, kind, p.otherId, p.otherName)
        if (!p.asker && kind != NoteKind.PairRequest) onAnswered(p.requestId, p.otherId, p.otherName, kind)
    }

    private fun end(p: P, reason: String?, tellOther: Boolean) {
        if (reason != null) noted(p, if (reason == "declined" && p.asker) NoteKind.PairRefused else NoteKind.PairEnded)
        p.expires.cancel()
        pairings.remove(p.requestId)
        if (reason != null) show(p, PairView.Stage.Failed(reason)) else _views.update { it - p.requestId }
        if (reason != null && tellOther && reason != "outdated" && reason != "unreachable") {
            scope.launch { runCatching { post(p.otherUrl, Routes.PAIR_CANCEL, wire.encodeToString(PairCancel(p.requestId, reason))) } }
        }
    }

    private fun begin(p: P): P {
        p.expires = scope.launch { delay(EXPIRY_MS); end(p, "expired", true) }
        pairings[p.requestId] = p
        return p
    }

    /** Type mode, on the showing side: a new random code, and the proof starts again from its first round. */
    private fun newPasskey(p: P) {
        p.digits = random.nextInt(1_000_000).toString().padStart(6, '0')
        p.hasProof = true
        p.proofRound = 0
        p.proofTheirCommitment = null
        p.proofMine = null
        show(p, PairView.Stage.Code(p.digits, p.triesLeft.takeIf { it < TRIES }))
    }

    private fun showCode(p: P) {
        p.ready = true
        // Accepting was the whole of it: no code to check now.
        if (p.mode == "ask") {
            scope.launch { confirmHere(p, true) }
            return
        }
        if (p.mode == "type") {
            if (p.asker) newPasskey(p) else show(p, PairView.Stage.Code(null))
            return
        }
        val (askerKey, askedKey) = if (p.asker) self.publicKey to p.otherKey!! else p.otherKey!! to self.publicKey
        val (askerNonce, askedNonce) = if (p.asker) p.mine to p.theirs!! else p.theirs!! to p.mine
        p.digits = PairCrypto.digits(askerKey, askedKey, askerNonce, askedNonce)
        show(p, PairView.Stage.Code(p.digits))
    }

    private fun bitOf(code: Int, round: Int) = (code shr round) and 1

    /** Type mode, on the typing side: proves this side was given the other's code, bit by bit. */
    private suspend fun prove(p: P, code: Int) {
        val (myKey, theirKey) = self.publicKey to p.otherKey!!
        for (round in 0 until PASSKEY_ROUNDS) {
            if (!pairings.containsKey(p.requestId)) return
            val bit = bitOf(code, round)
            val mine = PairCrypto.nonce()
            val theirCommitment: String
            val answer: PasskeyAnswer
            try {
                theirCommitment = Net.post(
                    p.otherUrl, Routes.PAIR_PASSKEY_COMMIT,
                    wire.encodeToString(PasskeyCommit(p.requestId, round, PairCrypto.passkeyCommit(mine, p.requestId, round, myKey, theirKey, bit))),
                    PasskeyCommitted.serializer(),
                )!!.commitment
                answer = Net.post(p.otherUrl, Routes.PAIR_PASSKEY_REVEAL, wire.encodeToString(PasskeyReveal(p.requestId, round, mine)), PasskeyAnswer.serializer())!!
            } catch (e: Exception) {
                return end(p, "unreachable", false)
            }
            if (answer.wrong == true) {
                p.triesLeft = answer.triesLeft ?: 0
                if (p.triesLeft <= 0) end(p, "tries", false) else show(p, PairView.Stage.Code(null, p.triesLeft))
                return
            }
            // The other side committed before this side revealed: a match means it holds the same code, not a guess.
            if (PairCrypto.passkeyCommit(answer.nonce ?: "", p.requestId, round, theirKey, myKey, bit) != theirCommitment) return end(p, "mismatch", true)
        }
        p.confirmedThere = true
        confirmHere(p, true)
    }

    /** Keeps the other device once both people confirmed. */
    private fun finishIfBoth(p: P) {
        if (!p.confirmedHere || !p.confirmedThere || !pairings.containsKey(p.requestId)) return
        end(p, null, false)
        store.add(p.otherId, p.otherName, p.otherKey!!, p.otherUrl)
        noted(p, NoteKind.Paired)
        show(p, PairView.Stage.Done(p.otherId))
        onPaired(store.byId(p.otherId)!!)
    }

    private suspend fun confirmHere(p: P, ok: Boolean) {
        if (!ok) return end(p, "mismatch", true)
        p.confirmedHere = true
        (_views.value[p.requestId]?.stage as? PairView.Stage.Code)?.let { show(p, it.copy(confirmed = true, checking = false)) }
        try {
            post(p.otherUrl, Routes.PAIR_CONFIRM, wire.encodeToString(PairConfirm(p.requestId, true)))
        } catch (e: Exception) {
            return end(p, "unreachable", false)
        }
        finishIfBoth(p)
    }

    /** A request from another LANDrop must come from the device this pairing is with. */
    private fun fromOther(address: String, requestId: String): P {
        val p = pairings[requestId]
        if (p == null || !sameAddress(hostOf(p.otherUrl), address)) throw PeerError(404, "No such pairing")
        return p
    }

    /** A device that quit, slept or left the Wi-Fi mid-way ends its pairings here too. */
    fun watch() = scope.launch {
        while (isActive) {
            delay(WATCH_MS)
            for (p in pairings.values.toList()) {
                val ok = Net.answersAs(p.otherUrl, p.otherId, WATCH_MS)
                p.missed = if (ok) 0 else p.missed + 1
                if (p.missed >= 2 && pairings.containsKey(p.requestId)) end(p, "unreachable", false)
            }
        }
    }

    // ---------- From this phone's screen ----------

    /** Asks the device heard as `deviceId` to pair. Throws PeerError with a message for people when it can't. */
    // Always just asks for now: the setting to type or compare a code is hidden (SettingsLook.kt). With it back, the
    // default is store.pairMode() again.
    suspend fun start(deviceId: String, mode: String = "ask"): String {
        // That device already asked and its request waits here: open it rather than asking back.
        pairings.values.firstOrNull { it.otherId == deviceId && !it.asker && !it.allowed }?.let {
            show(it, PairView.Stage.Incoming)
            return it.requestId
        }
        val other = heard(deviceId) ?: throw PeerError(404, "That device isn't on this Wi-Fi now. Check AirVite is open there.")
        if (other.v < PROTOCOL_VERSION) throw PeerError(426, OUTDATED)
        val p = begin(P(UUID.randomUUID().toString(), true, mode, other.id, other.name, other.url, null, PairCrypto.nonce()))
        show(p, PairView.Stage.Waiting)
        noted(p, NoteKind.PairAsked)
        try {
            post(other.url, Routes.PAIR_INCOMING, wire.encodeToString(PairStart(p.requestId, self.id, selfName(), self.publicKey, PROTOCOL_VERSION, if (mode == "ask") "compare" else mode, port(), ask = true.takeIf { mode == "ask" }, kind = "phone")))
        } catch (e: Exception) {
            noted(p, NoteKind.PairEnded)
            end(p, null, false)
            if (e is PeerError && e.status == 426) throw e
            throw PeerError(504, "That device didn't answer. Check AirVite is open there and try again.")
        }
        return p.requestId
    }

    suspend fun allow(requestId: String, allow: Boolean) {
        val p = pairings[requestId] ?: return
        if (p.asker || p.allowed) return
        if (!allow) {
            noted(p, NoteKind.PairDeclined)
            end(p, null, false)
            scope.launch { runCatching { post(p.otherUrl, Routes.PAIR_CANCEL, wire.encodeToString(PairCancel(p.requestId, "declined"))) } }
            return
        }
        p.allowed = true
        show(p, PairView.Stage.Connecting)
        try {
            val reveal = Net.post(
                p.otherUrl, Routes.PAIR_COMMIT,
                wire.encodeToString(PairCommit(p.requestId, self.id, selfName(), self.publicKey, PairCrypto.commit(self.publicKey, p.mine), kind = "phone")),
                PairReveal.serializer(),
            )!!
            p.theirs = reveal.nonce
            post(p.otherUrl, Routes.PAIR_REVEAL, wire.encodeToString(PairReveal(p.requestId, p.mine)))
        } catch (e: Exception) {
            return end(p, "unreachable", false)
        }
        showCode(p)
    }

    /** Compare mode: this person says whether the digits match. */
    suspend fun match(requestId: String, ok: Boolean) {
        val p = pairings[requestId] ?: return
        if (!p.ready || p.mode != "compare") return
        confirmHere(p, ok)
    }

    /** Type mode, on the asked side: the digits this person typed. */
    suspend fun typed(requestId: String, digits: String) {
        val p = pairings[requestId] ?: return
        if (!p.ready || p.mode != "type" || p.asker || p.proving) return
        p.proving = true
        show(p, PairView.Stage.Code(null, p.triesLeft.takeIf { it < TRIES }, checking = true))
        try {
            prove(p, digits.toInt())
        } finally {
            p.proving = false
        }
    }

    /** This person stopped it: the other side hears so. */
    fun cancel(requestId: String) {
        pairings[requestId]?.let { end(it, "cancelled", true) }
        dismiss(requestId)
    }

    // ---------- From the other LANDrop (PeerServer calls these, on `scope`) ----------

    fun incoming(start: PairStart, address: String) {
        if (start.v < PROTOCOL_VERSION) throw PeerError(426, OUTDATED)
        if (PairCrypto.deviceIdOf(start.publicKey) != start.fromId) throw PeerError(400, "That id isn't this key's")
        if (pairings.values.any { it.otherId == start.fromId }) throw PeerError(409, "Already answering a request from that device")
        val mode = if (start.ask == true && start.mode == "compare") "ask" else start.mode
        val p = begin(P(start.requestId, false, mode, start.fromId, start.name, "http://$address:${start.port}", start.publicKey, PairCrypto.nonce()))
        show(p, PairView.Stage.Incoming)
        noted(p, NoteKind.PairRequest)
        onIncoming(_views.value[p.requestId]!!)
    }

    /** The asked device allowed: keep its key and commitment, and reveal this side's value. */
    fun commit(c: PairCommit, address: String): PairReveal {
        val p = fromOther(address, c.requestId)
        if (!p.asker || p.commitment != null) throw PeerError(409, "Out of turn")
        if (c.fromId != p.otherId || PairCrypto.deviceIdOf(c.publicKey) != c.fromId) {
            end(p, "mismatch", false)
            throw PeerError(400, "That isn't the device that was asked")
        }
        p.otherKey = c.publicKey
        p.otherName = c.name
        p.commitment = c.commitment
        return PairReveal(p.requestId, p.mine)
    }

    /** The asked device reveals its value: it must be the one it committed to before seeing this side's. */
    fun reveal(r: PairReveal, address: String) {
        val p = fromOther(address, r.requestId)
        if (!p.asker || p.commitment == null || p.theirs != null) throw PeerError(409, "Out of turn")
        if (PairCrypto.commit(p.otherKey!!, r.nonce) != p.commitment) return end(p, "mismatch", true)
        p.theirs = r.nonce
        showCode(p)
    }

    fun confirm(c: PairConfirm, address: String) {
        val p = fromOther(address, c.requestId)
        if (!p.ready) throw PeerError(409, "Out of turn")
        if (!c.ok) return end(p, "mismatch", false)
        p.confirmedThere = true
        finishIfBoth(p)
    }

    fun passkeyCommit(c: PasskeyCommit, address: String): PasskeyCommitted {
        val p = fromOther(address, c.requestId)
        if (!p.asker || !p.hasProof || p.proofTheirCommitment != null || c.round != p.proofRound) throw PeerError(409, "Out of turn")
        p.proofTheirCommitment = c.commitment
        p.proofMine = PairCrypto.nonce()
        val bit = bitOf(p.digits!!.toInt(), c.round)
        return PasskeyCommitted(PairCrypto.passkeyCommit(p.proofMine!!, p.requestId, c.round, self.publicKey, p.otherKey!!, bit))
    }

    fun passkeyReveal(r: PasskeyReveal, address: String): PasskeyAnswer {
        val p = fromOther(address, r.requestId)
        if (!p.asker || p.proofTheirCommitment == null || r.round != p.proofRound) throw PeerError(409, "Out of turn")
        val bit = bitOf(p.digits!!.toInt(), r.round)
        if (PairCrypto.passkeyCommit(r.nonce, p.requestId, r.round, p.otherKey!!, self.publicKey, bit) != p.proofTheirCommitment) {
            p.triesLeft--
            if (p.triesLeft <= 0) end(p, "tries", false) else newPasskey(p)
            return PasskeyAnswer(wrong = true, triesLeft = p.triesLeft)
        }
        val mine = p.proofMine!!
        p.proofRound = r.round + 1
        p.proofTheirCommitment = null
        if (r.round == PASSKEY_ROUNDS - 1) {
            p.confirmedHere = true
            finishIfBoth(p)
        }
        return PasskeyAnswer(nonce = mine)
    }

    fun cancelled(c: PairCancel, address: String) {
        val p = pairings[c.requestId] ?: return
        fromOther(address, c.requestId)
        end(p, c.reason ?: "cancelled", false)
    }

    companion object {
        private const val EXPIRY_MS = 10 * 60 * 1000L
        private const val TRIES = 3
        private const val WATCH_MS = 2_000L
    }
}

fun hostOf(url: String): String = java.net.URI(url).host

/**
 * Whether a request from `address` comes from `host`. In a debug build a loopback address counts too: an emulator
 * reaches the computer it runs on through a forwarded port, so requests arrive from 127.0.0.1.
 */
fun sameAddress(host: String, address: String): Boolean =
    host == address || (io.github.engineerdilnawaz.landrop.BuildConfig.DEBUG && isLoopback(address))

fun isLoopback(address: String) = address == "127.0.0.1" || address == "::1" || address.startsWith("127.")
