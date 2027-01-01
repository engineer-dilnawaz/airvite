package io.github.engineerdilnawaz.landrop.core

import io.github.engineerdilnawaz.landrop.crypto.PairCrypto
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch

/**
 * The phone's peer directory, as the laptops keep theirs (apps/lan-server/src/peers.ts): every other LANDrop by who it
 * is, with each address it was found at, and whether it's here. Here the moment anything reaches it; away only once it
 * has been quiet for the grace period and a check fails where it last answered, so one missed Bonjour announcement
 * changes nothing. Paired devices' addresses are kept across restarts and tried again quietly while they're away;
 * a LANDrop never paired with is forgotten once it's gone.
 */

/** How long another LANDrop may go unheard before a failed check makes it away. */
const val PEER_GRACE_MS = 25_000L
/** One that's away is tried again at its addresses on this Wi-Fi, waiting longer each time. */
val RETRY_AWAY_MS = listOf(15_000L, 30_000L, 60_000L, 120_000L, 300_000L)
private const val PROBE_TIMEOUT_MS = 1_500L
private const val ROUTES_TRIED = 3

/** Where a LANDrop was found: `network` is the Wi-Fi it was found on, `source` how. */
data class Route(val url: String, val network: String, val source: String, val seenAt: Long, val workedAt: Long? = null)

enum class PeerState { Here, Reaching, Away }

data class Peer(
    val id: String,
    val name: String,
    val v: Int = 0,
    val face: String? = null,
    val photo: Long? = null,
    val routes: List<Route> = emptyList(),
    val lastSeenAt: Long? = null,
    val lastReachedAt: Long? = null,
    val lastError: String? = null,
    val state: PeerState = PeerState.Away,
    /** When `state` last changed. */
    val since: Long = 0,
    /** While reaching: what it was before, which is what's shown until the check ends. */
    val was: PeerState? = null,
)

// ---------- The rules, apart from any clock or network, so they can be tested as they are ----------

/** Best first: those found on `network` (this Wi-Fi), then the last to work, then the last heard of. */
fun ordered(routes: List<Route>, network: String?): List<Route> =
    routes.sortedWith(compareByDescending<Route> { it.network == network }.thenByDescending { it.workedAt ?: 0L }.thenByDescending { it.seenAt })

/** The route a failed check must fail at before the peer can be away. */
fun lastKnownGood(peer: Peer, network: String?): Route? = ordered(peer.routes, network).firstOrNull()

private fun Peer.moved(to: PeerState, now: Long) = if (state == to) this else copy(state = to, since = now, was = null)

/** Something says it's there (an announcement, a request from it): here at once. */
fun heard(peer: Peer, now: Long): Peer = peer.moved(PeerState.Here, now).copy(lastSeenAt = now)

/** A request to it at `url` worked: here at once, and that route (the one on `network`) goes to the top. */
fun reached(peer: Peer, url: String, now: Long, network: String?): Peer {
    val routes = peer.routes.map { if (it.url == url && (network == null || it.network == network)) it.copy(workedAt = now) else it }
    return heard(peer, now).copy(routes = routes, lastReachedAt = now, lastError = null)
}

/** Whether it has gone unheard for the whole grace period. */
fun silent(peer: Peer, now: Long, graceMs: Long = PEER_GRACE_MS) = now - (peer.lastSeenAt ?: 0) >= graceMs

/** A check is starting. Only one that's away, or here but silent, is "reaching": a peer heard lately stays here. */
fun trying(peer: Peer, now: Long, graceMs: Long = PEER_GRACE_MS): Peer =
    if (peer.state == PeerState.Reaching || (peer.state == PeerState.Here && !silent(peer, now, graceMs))) peer
    else peer.copy(state = PeerState.Reaching, since = now, was = peer.state)

/** A check failed at `url`. Away only when it has been silent for the grace period and `url` is its last known-good route. */
fun checkFailed(peer: Peer, url: String, reason: String, now: Long, graceMs: Long = PEER_GRACE_MS, network: String? = null): Peer {
    val failed = peer.copy(lastError = reason)
    if (silent(peer, now, graceMs) && lastKnownGood(peer, network)?.url == url) return failed.moved(PeerState.Away, now)
    if (peer.state == PeerState.Reaching) return failed.moved(peer.was ?: PeerState.Away, now)
    return failed
}

/** Whether the screens show it here: while it's being reached, what it was until then. */
fun shownHere(peer: Peer) = peer.state == PeerState.Here || (peer.state == PeerState.Reaching && peer.was == PeerState.Here)

/**
 * Why a paired device is offline, as far as this phone can tell, as on the laptops: last reached on another Wi-Fi (or
 * never on this one); heard over Bluetooth just now, so it's nearby, yet this Wi-Fi doesn't connect them; or it was on
 * this Wi-Fi and stopped answering, as when LANDrop is closed on it or it's asleep.
 */
enum class AwayReason { Elsewhere, Nearby, Quiet }

/** One the screens show offline: being connected to for more than a moment, or not, and why. */
data class Offline(val connecting: Boolean, val why: AwayReason)

/** Heard over Bluetooth this recently, one that's offline is nearby. */
const val NEARBY_MS = 5 * 60_000L
/** "Connecting" shows only once trying has lasted this long, so a quick reconnect never flashes it. */
const val CONNECTING_SHOWN_AFTER_MS = 1_000L

fun awayReason(peer: Peer, network: String?, now: Long): AwayReason {
    if (peer.routes.any { it.source == "bluetooth" && now - it.seenAt < NEARBY_MS }) return AwayReason.Nearby
    val lastWorked = peer.routes.filter { it.workedAt != null }.maxByOrNull { it.workedAt!! }
    return if (lastWorked != null && lastWorked.network == network) AwayReason.Quiet else AwayReason.Elsewhere
}

/**
 * Whether an address the Wi-Fi gave for a paired device (a broadcast's answer) is worth checking: when it isn't here, or
 * when it is but at another address. A device shown here only because it keeps calling this phone is kept at the port
 * it was last reached on; once it comes back on another port (after a restart), that one refuses, and the answer with
 * its real port was thrown away for being "here" already, so nothing ever reached it again.
 */
fun worthTrying(paired: Boolean, hereAt: String?, url: String): Boolean = paired && hereAt != url

// ---------- The directory ----------

/** What the directory keeps of paired devices: the Store, or a stand-in in tests. */
interface PeerStore {
    fun paired(): List<PairedDevice>
    fun byId(id: String): PairedDevice?
    fun routes(id: String): List<Route>
    fun keepRoutes(id: String, routes: List<Route>)
    /**
     * It has proved who it is when checked, and signed for what it received: from then on, an address that answers
     * as it without proof is someone else, and a delivery without its receipt didn't reach it.
     */
    fun proves(id: String): Boolean = false
    fun markProves(id: String) {}
    /** This phone's own id: never one of the others, whichever way it's heard of. */
    fun selfId(): String? = null
}

/**
 * Runs on `scope`, one step at a time, as the rest of the phone's LANDrop does. `probe` asks a LANDrop's health route;
 * `network` names the Wi-Fi the phone is on now.
 */
class PeerDirectory(
    private val store: PeerStore,
    private val scope: CoroutineScope,
    private val network: () -> String,
    private val probe: suspend (url: String, challenge: String) -> Health? = { url, challenge -> Net.health(url, PROBE_TIMEOUT_MS, challenge) },
    /** A paired device answered as itself, with what its health says (whether it can join groups, say). */
    private val onHealth: (id: String, health: Health) -> Unit = { _, _ -> },
    private val graceMs: Long = PEER_GRACE_MS,
    private val retryMs: List<Long> = RETRY_AWAY_MS,
    private val now: () -> Long = System::currentTimeMillis,
) {
    private val peers = mutableMapOf<String, Peer>()
    private val timers = mutableMapOf<String, Job>()
    private val checking = mutableSetOf<String>()
    private val retries = mutableMapOf<String, Int>()
    /** Those Bonjour lists now: it says when one goes, so nothing else needs to check them. */
    private val listed = mutableSetOf<String>()
    private val _here = MutableStateFlow<Map<String, Seen>>(emptyMap())
    /** The LANDrops shown here now, by id, each with where to reach it: what every screen reads. */
    val here: StateFlow<Map<String, Seen>> = _here
    private val _offline = MutableStateFlow<Map<String, Offline>>(emptyMap())
    /** Those not shown here, by id: whether they're being connected to, and why they're offline. */
    val offline: StateFlow<Map<String, Offline>> = _offline
    private var connectingShown: Job? = null

    /** Takes in the paired devices kept from before: each away until it's reached again. */
    fun load() {
        val at = now()
        for (d in store.paired()) {
            // Before there was a directory only the last address was kept: it becomes the first route.
            val routes = store.routes(d.id).ifEmpty { listOfNotNull(d.url?.let { Route(it, "unknown", "remembered", d.lastSeen ?: at) }) }
            peers[d.id] = Peer(d.id, d.name, face = d.face, routes = routes, lastSeenAt = d.lastSeen, since = at)
        }
    }

    fun get(id: String): Peer? = peers[id]

    /** Bonjour (or an address typed in) says it's at `seen.url` now, and how it describes itself. */
    fun sighted(seen: Seen, source: String = "bonjour") {
        val at = now()
        if (source == "bonjour") listed += seen.id
        val peer = routed(seen.id, seen.url, source, seen.name, at)
        set(heard(peer.copy(name = seen.name, v = seen.v, face = seen.face ?: peer.face, photo = seen.photo), at))
        // Being heard of at an address isn't the same as reaching it there: find out, so the route can rank by that.
        scope.launch { verify(seen.id, seen.url) }
    }

    /** Bonjour lost track of it. Changes nothing until the grace period has passed. */
    fun quiet(id: String) {
        listed -= id
        if (id in peers) checkAt(id, now() + graceMs)
    }

    /** It sent a request from `address`: it's here, and may be reached there on the port it was last reached at. */
    fun heardFrom(id: String, address: String) {
        val best = url(id) ?: return
        val uri = java.net.URI(best)
        if (uri.host == address) return set(heard(peers[id]!!, now()))
        val url = "http://$address:${uri.port}"
        set(heard(routed(id, url, "inbound", null, now()), now()))
        scope.launch { verify(id, url) }
    }

    /**
     * Another paired device says it's reached at `url`. Unverified: kept as a route only once it proves itself
     * there, so a wrong or stale hint, or an impostor, leaves nothing behind.
     */
    /** Whether `id` answers at `url` and proves it's that device, when it has before. */
    suspend fun proves(id: String, url: String): Boolean = answer(url, id) is Health

    suspend fun hinted(id: String, url: String, source: String = "gossip") {
        if (id !in peers) return
        val answer = answer(url, id)
        if (answer is Health && id in peers) set(reached(described(routed(id, url, source, null, now()), answer), url, now(), network()))
    }

    /** A request to it at `url` worked (a delivery, a pairing). */
    fun worked(id: String, url: String, source: String, name: String? = null) {
        val at = now()
        set(reached(routed(id, url, source, name, at), url, at, network()))
    }

    /** A request to it failed. Not a reason to call it away: that takes a check, once the grace period has passed. */
    fun failed(id: String, reason: String) {
        val peer = peers[id] ?: return
        set(peer.copy(lastError = reason))
        if (peer.state != PeerState.Away) checkAt(id, maxOf(now(), (peer.lastSeenAt ?: 0) + graceMs))
    }

    /** Tries each one that's away at its remembered routes, without waiting for anyone to announce it. */
    fun reconnect() {
        for (peer in peers.values.toList()) if (peer.state == PeerState.Away && peer.routes.isNotEmpty()) scope.launch { check(peer.id) }
    }

    /**
     * The phone is on another network now, or none: what was heard on the last one says nothing about this one. Each
     * one shown here is checked again at once, and shows as connecting until it answers here, instead of staying
     * online through the grace period.
     */
    fun networkChanged() {
        listed.clear()
        val at = now()
        for (peer in peers.values.toList()) {
            if (!shownHere(peer)) continue
            timers.remove(peer.id)?.cancel()
            if (peer.routes.isEmpty()) { set(peer.copy(state = PeerState.Away, since = at, was = null)); continue }
            set(peer.copy(state = PeerState.Reaching, since = at, was = PeerState.Away))
            scope.launch { check(peer.id) }
        }
    }

    /**
     * Restore connection: what this phone believed about who's here is dropped and every paired device is checked again
     * now at its routes (the health challenge is the handshake), with retries starting over from the shortest wait.
     */
    fun restore() {
        retries.clear()
        // Who was away is read before anyone is checked: a device shown here whose check ends at once (no answer) is
        // away by the time a second look would run, and would be checked twice.
        val away = peers.values.filter { it.state == PeerState.Away && it.routes.isNotEmpty() }.map { it.id }
        networkChanged()
        for (id in away) scope.launch { check(id) }
    }

    /** Its best route on this Wi-Fi. */
    fun url(id: String): String? = peers[id]?.let { lastKnownGood(it, network())?.url }

    /**
     * Checks it at its best routes: here if any answers; away if it has been silent and its last known-good route
     * doesn't. A quiet check is a retry of one that's away, which nobody asked for.
     */
    suspend fun check(id: String, quiet: Boolean = false) {
        val start = peers[id] ?: return
        if (id in checking) return
        if (quiet && start.state != PeerState.Away) return
        val at = now()
        // Heard of since this check was planned: not due yet.
        if (start.state == PeerState.Here && !silent(start, at, graceMs)) return checkAt(id, (start.lastSeenAt ?: 0) + graceMs)
        val net = network()
        val routes = ordered(start.routes, net).take(ROUTES_TRIED)
        if (routes.isEmpty()) return
        checking += id
        try {
            if (!quiet) trying(start, at, graceMs).takeIf { it !== start }?.let(::set)
            val answers = routes.map { r -> scope.async { answer(r.url, id) } }.awaitAll()
            val latest = peers[id] ?: return
            val i = answers.indexOfFirst { it is Health }
            if (i >= 0) {
                val health = answers[i] as Health
                val worked = routes[i]
                // One that answered at an address found on another Wi-Fi is reachable there on this one too.
                set(reached(described(routed(id, worked.url, worked.source, null, now()), health), worked.url, now(), net))
            } else {
                set(checkFailed(latest, routes[0].url, answers[0] as String, now(), graceMs, net))
            }
        } finally {
            checking -= id
        }
        if (peers[id]?.state == PeerState.Away) retryLater(id)
    }

    /**
     * Its health if it answers at `url` as itself, else why not. A paired device is asked to prove it by signing a
     * fresh challenge with the key it paired with; once it has, an answer that only claims its id is someone else's.
     * (One that never has is on an older LANDrop, and is taken at its word.)
     */
    private suspend fun answer(url: String, id: String): Any {
        val challenge = PairCrypto.nonce()
        val health = probe(url, challenge) ?: return "couldn't connect"
        if (health.id != id) return "another AirVite answers there"
        val device = store.byId(id) ?: return health
        val proof = health.proof ?: return if (store.proves(id)) "didn't prove who it is" else health.also { onHealth(id, it) }
        if (!PairCrypto.healthProven(device.publicKey, id, challenge, proof)) return "didn't prove who it is"
        if (!store.proves(id)) store.markProves(id)
        onHealth(id, health)
        return health
    }

    /** Plans the next quiet try of one that's away, if it has an address on this Wi-Fi to try. */
    private fun retryLater(id: String) {
        val peer = peers[id] ?: return
        val net = network()
        if (peer.routes.none { it.network == net }) return
        val tries = retries[id] ?: 0
        retries[id] = tries + 1
        checkAt(id, now() + retryMs[minOf(tries, retryMs.size - 1)], quiet = true)
    }

    private suspend fun verify(id: String, url: String) {
        val answer = answer(url, id)
        val peer = peers[id] ?: return
        if (answer is Health) set(reached(described(peer, answer), url, now(), network())) else failed(id, answer as String)
    }

    /**
     * The peer as its health answer describes it. Its photo version comes only from here and Bonjour, so one reached
     * first by its own request (Bonjour failing on this phone) would keep its default face until a later check.
     */
    private fun described(peer: Peer, health: Health): Peer =
        peer.copy(name = health.name ?: peer.name, v = health.protocolVersion, face = health.face ?: peer.face, photo = health.avatarAt)

    /** The peer, known now at `url` (found by `source` if that's new); one not known yet is added. */
    private fun routed(id: String, url: String, source: String, name: String?, at: Long): Peer {
        val peer = peers[id] ?: Peer(id, name ?: "", since = at)
        val net = network()
        val known = peer.routes.any { it.url == url && it.network == net }
        val routes = if (known) peer.routes.map { if (it.url == url && it.network == net) it.copy(seenAt = at) else it }
        else peer.routes + Route(url, net, source, at)
        return peer.copy(routes = routes)
    }

    private fun set(peer: Peer) {
        // This phone, answering at its own address on a Wi-Fi it came back to, or named by another device.
        if (peer.id == store.selfId()) return
        peers[peer.id] = peer
        val paired = store.byId(peer.id) != null
        if (paired) store.keepRoutes(peer.id, peer.routes)
        // Away is decided: nothing left to check until something new about it plans another (or a quiet retry).
        if (peer.state == PeerState.Away) timers.remove(peer.id)?.cancel()
        // Back: the next time it's away, retries start again from the shortest wait.
        if (peer.state == PeerState.Here) retries -= peer.id
        // A LANDrop never paired with is forgotten once it's gone, rather than kept and tried again forever.
        if (peer.state == PeerState.Away && !paired) {
            peers -= peer.id
            retries -= peer.id
        }
        // Here without Bonjour to say when it goes (an address typed in, one found again by its remembered address,
        // a Wi-Fi where Bonjour isn't heard): checked again once each grace period, or it would stay here forever.
        if (peer.state == PeerState.Here && peer.id !in listed && peer.id !in timers) checkAt(peer.id, (peer.lastSeenAt ?: now()) + graceMs)
        publish()
    }

    private fun publish() {
        val net = network()
        _here.value = peers.values.filter(::shownHere).mapNotNull { p ->
            lastKnownGood(p, net)?.let { p.id to Seen(p.id, p.name, it.url, p.v, p.face, p.photo) }
        }.toMap()
        val at = now()
        val trying = { p: Peer -> p.state == PeerState.Reaching }
        _offline.value = peers.values.filterNot(::shownHere).associate { p ->
            p.id to Offline(trying(p) && at - p.since >= CONNECTING_SHOWN_AFTER_MS, awayReason(p, net, at))
        }
        // One being tried shows "connecting" once that has lasted a moment: told then, if it's still trying.
        val soonest = peers.values.filter { trying(it) && !shownHere(it) && at - it.since < CONNECTING_SHOWN_AFTER_MS }.minOfOrNull { it.since }
        if (soonest != null && connectingShown?.isActive != true) {
            connectingShown = scope.launch { delay(soonest + CONNECTING_SHOWN_AFTER_MS - at); publish() }
        }
    }

    private fun checkAt(id: String, at: Long, quiet: Boolean = false) {
        timers.remove(id)?.cancel()
        timers[id] = scope.launch {
            delay(maxOf(0, at - now()))
            timers.remove(id)
            check(id, quiet)
        }
    }
}
