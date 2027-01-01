package io.github.engineerdilnawaz.landrop.core

import java.util.concurrent.Executors
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.asCoroutineDispatcher
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The phone keeps a laptop as Here or Away by the same rules the laptops use (apps/lan-server/test/peer-directory.test.ts). */
class PeersTest {
    private val home = "http://192.168.1.20:4545"
    private val office = "http://10.0.0.7:4545"
    private val john = Peer("j".repeat(32), "John", routes = listOf(Route(home, "home", "bonjour", 0)), lastSeenAt = 0, state = PeerState.Here)

    // ---------- The rules ----------

    @Test
    fun staysHereWhenACheckFailsBeforeTheGracePeriod() {
        assertEquals(PeerState.Here, checkFailed(john, home, "no answer", PEER_GRACE_MS - 1, network = "home").state)
    }

    @Test
    fun isAwayOnlyOnceQuietForTheGracePeriodAndTheCheckFailsWhereItLastAnswered() {
        assertEquals(PeerState.Away, checkFailed(john, home, "no answer", PEER_GRACE_MS, network = "home").state)
        // Failing somewhere it never answered proves nothing, however long it's been quiet.
        val two = john.copy(routes = john.routes + Route(office, "home", "inbound", 0))
        assertEquals(PeerState.Here, checkFailed(two, office, "no answer", PEER_GRACE_MS * 10, network = "home").state)
    }

    @Test
    fun triesThisWiFisAddressFirstWhateverWorkedLastElsewhere() {
        val routes = listOf(Route(office, "office", "bonjour", 5, workedAt = 9), Route(home, "home", "bonjour", 1))
        assertEquals(home, ordered(routes, "home").first().url)
        assertEquals(office, ordered(routes, "office").first().url)
    }

    /**
     * After a switch of Wi-Fi or a hotspot, a device can have an address that worked and a new one that never has, on
     * the same network. Comparing the two crashed the app at every start (saved addresses are sorted again), until its
     * data was cleared: the one that worked comes first instead.
     */
    @Test
    fun anAddressThatWorkedComesBeforeOneThatNeverHasOnTheSameWiFi() {
        val routes = listOf(Route(home, "home", "bonjour", 5), Route(office, "home", "bonjour", 1, workedAt = 9))
        assertEquals(office, ordered(routes, "home").first().url)
    }

    @Test
    fun aPeerHeardLatelyIsNotReachingAndStillShowsHereWhileReached() {
        assertEquals(PeerState.Here, trying(john.copy(lastSeenAt = 100), 200).state)
        val reaching = trying(john, PEER_GRACE_MS)
        assertEquals(PeerState.Reaching, reaching.state)
        assertTrue(shownHere(reaching))
    }

    // ---------- The directory, with a short grace period ----------

    // "Offline" alone leaves the person guessing what to do. The reason under the name points the right way: move to
    // the same Wi-Fi, open LANDrop on it, or know that this Wi-Fi is what's in the way.
    @Test
    fun saysWhyItsOffline() {
        val worked = john.copy(routes = listOf(Route(home, "home", "bonjour", 0, workedAt = 0)))
        assertEquals(AwayReason.Quiet, awayReason(worked, "home", 10_000))
        assertEquals(AwayReason.Elsewhere, awayReason(worked, "office", 10_000))
        // Heard of here but never reached here: not on this Wi-Fi, as far as anyone knows.
        assertEquals(AwayReason.Elsewhere, awayReason(john, "home", 10_000))
        val nearby = worked.copy(routes = worked.routes + Route(office, "home", "bluetooth", 5_000))
        assertEquals(AwayReason.Nearby, awayReason(nearby, "home", 5_000 + NEARBY_MS - 1))
        assertEquals(AwayReason.Quiet, awayReason(nearby, "home", 5_000 + NEARBY_MS))
    }

    private val grace = 300L
    private val thread = Executors.newSingleThreadExecutor().asCoroutineDispatcher()
    private val scope = CoroutineScope(SupervisorJob() + thread)
    @After fun stop() { scope.cancel(); thread.close() }

    private class Memory(paired: List<String>) : PeerStore {
        val kept = mutableMapOf<String, List<Route>>()
        private val devices = paired.associateWith { PairedDevice(it, "John", "B".repeat(87), null, null, false, null, 0) }
        override fun paired() = devices.values.toList()
        override fun byId(id: String) = devices[id]
        override fun routes(id: String) = kept[id].orEmpty()
        override fun keepRoutes(id: String, routes: List<Route>) { kept[id] = routes }
    }

    private fun health(id: String) = Health(ok = true, protocolVersion = PROTOCOL_VERSION, id = id, name = "John")

    private fun directory(store: PeerStore, answers: () -> Boolean, probes: MutableList<String> = mutableListOf(), retryMs: List<Long> = listOf(100, 200)) =
        PeerDirectory(store, scope, network = { "home" }, probe = { url, _ -> probes += url; if (answers()) health(john.id) else null }, graceMs = grace, retryMs = retryMs)

    private fun <T> onLoop(block: suspend () -> T): T = runBlocking { withContext(thread) { block() } }

    @Test
    fun oneMissedAnnouncementDoesNotMakeJohnAway() {
        val d = directory(Memory(listOf(john.id)), answers = { true })
        onLoop { d.sighted(Seen(john.id, "John", home, PROTOCOL_VERSION, null)) }
        // Bonjour loses him, though he's still there and answers.
        onLoop { d.quiet(john.id) }
        runBlocking { delay(grace * 3) }
        assertTrue(john.id in d.here.value)
    }

    @Test
    fun johnIsAwayOnceQuietAndUnansweringKeepsHisAddressAndIsFoundBackWithoutBonjour() {
        var answering = false
        val store = Memory(listOf(john.id))
        val d = directory(store, answers = { answering })
        onLoop { d.sighted(Seen(john.id, "John", home, PROTOCOL_VERSION, null)); d.quiet(john.id) }
        runBlocking { delay(grace / 2) }
        assertTrue("still here inside the grace period", john.id in d.here.value)
        runBlocking { delay(grace + 200) }
        assertFalse(john.id in d.here.value)
        assertEquals(listOf(home), store.kept[john.id]!!.map { it.url })
        // Back, with nothing announced: a quiet retry finds him.
        answering = true
        runBlocking { delay(500) }
        assertTrue(john.id in d.here.value)
    }

    // The phone moved to another Wi-Fi (or off Wi-Fi): John was heard a moment ago, but on the last one. He mustn't show
    // online through the grace period when he isn't reachable here; if he answers here, he stays online.
    @Test
    fun onANetworkChangeOneHeardOnTheLastOneIsOfflineAtOnceUnlessItAnswersHere() {
        var answering = false
        val d = directory(Memory(listOf(john.id)), answers = { answering })
        onLoop { d.sighted(Seen(john.id, "John", home, PROTOCOL_VERSION, null)) }
        runBlocking { delay(50) }
        onLoop { d.networkChanged() }
        assertFalse("not online the moment the network changes", john.id in d.here.value)
        runBlocking { delay(grace / 4) }
        assertFalse("still not online well inside the grace period", john.id in d.here.value)
        // He answers here after all: the retries find him.
        answering = true
        runBlocking { delay(grace) }
        assertTrue("found again once he answers here", john.id in d.here.value)
        // Another change while he's online here and still answering: online again after the check.
        onLoop { d.networkChanged() }
        runBlocking { delay(grace / 4) }
        assertTrue(john.id in d.here.value)
    }

    // Without Bonjour nothing says when it leaves: an address typed in, or a Wi-Fi where Bonjour isn't heard.
    @Test
    fun oneFoundWithoutBonjourIsAwayOnceItStopsAnswering() {
        var answering = true
        val d = directory(Memory(listOf(john.id)), answers = { answering })
        onLoop { d.sighted(Seen(john.id, "John", home, PROTOCOL_VERSION, null), "manual") }
        runBlocking { delay(grace * 2) }
        assertTrue("still here while it answers", john.id in d.here.value)
        answering = false
        runBlocking { delay(grace * 3) }
        assertFalse(john.id in d.here.value)
    }

    @Test
    fun aLANDropNeverPairedWithIsForgottenOnceGoneAndNotTriedAgain() {
        val probes = mutableListOf<String>()
        val store = Memory(emptyList())
        val d = directory(store, answers = { false }, probes)
        onLoop { d.sighted(Seen(john.id, "Someone", office, PROTOCOL_VERSION, null)); d.quiet(john.id) }
        runBlocking { delay(grace + 200) }
        assertNull(onLoop { d.get(john.id) })
        assertTrue(store.kept.isEmpty())
        probes.clear()
        runBlocking { delay(500) }
        assertEquals(emptyList<String>(), probes)
    }

    /**
     * A phone whose Bonjour hears no one lists the others from the Wi-Fi's answer instead. Nothing says when one of
     * them leaves, so it must drop off by not answering, or the list would fill with devices long gone.
     */
    @Test
    fun aLANDropNeverPairedWithFoundByBroadcastIsListedWhileItAnswersAndForgottenOnceGone() {
        var answering = true
        val probes = mutableListOf<String>()
        val store = Memory(emptyList())
        val d = directory(store, answers = { answering }, probes)
        onLoop { d.sighted(Seen(john.id, "Someone", office, PROTOCOL_VERSION, null), "broadcast") }
        runBlocking { delay(grace * 2) }
        assertTrue("listed while it answers", john.id in d.here.value)
        answering = false
        runBlocking { delay(grace * 3) }
        assertNull(onLoop { d.get(john.id) })
        assertTrue(store.kept.isEmpty())
        probes.clear()
        runBlocking { delay(500) }
        assertEquals(emptyList<String>(), probes)
    }

    @Test
    fun remembersWhereAPairedDeviceWasAcrossARestart() {
        val store = Memory(listOf(john.id))
        val first = directory(store, answers = { true })
        onLoop { first.sighted(Seen(john.id, "John", home, PROTOCOL_VERSION, null)) }
        runBlocking { delay(100) }
        val next = directory(store, answers = { true })
        onLoop { next.load(); next.reconnect() }
        runBlocking { delay(100) }
        assertEquals(home, next.here.value[john.id]?.url)
    }

    /**
     * John's app restarted and came back on another port. He keeps calling this phone, so he shows online at the port he
     * was last reached on, which now refuses: every message to him sat on the clock (P1 on v0.2.32). The Wi-Fi's answer
     * with his real port was dropped because he was "here" already. It must be tried, and win once he proves it's him.
     */
    @Test
    fun johnShownHereAtAPortThatNoLongerAnswersIsFoundAtTheOneTheWiFiGives() {
        val moved = "http://192.168.1.20:40000"
        val d = PeerDirectory(Memory(listOf(john.id)), scope, network = { "home" }, probe = { url, _ -> if (url == moved) health(john.id) else null }, graceMs = grace, retryMs = listOf(100, 200))
        onLoop { d.worked(john.id, home, "bonjour") }
        // A request from him: here, at the old port, though nothing answers there now.
        onLoop { d.heardFrom(john.id, "192.168.1.20") }
        assertEquals(home, d.here.value[john.id]?.url)
        // The broadcast's answer: worth trying although he's here, as it's somewhere else.
        assertTrue(worthTrying(paired = true, hereAt = d.here.value[john.id]?.url, url = moved))
        // Later than when the old port last worked, so the newer proof ranks first.
        runBlocking { delay(5) }
        onLoop { d.hinted(john.id, moved, "broadcast") }
        assertEquals(moved, d.here.value[john.id]?.url)
    }

    /**
     * A phone whose Bonjour never hears John (seen on a Huawei) learns of him from his own request or the Wi-Fi's
     * answer. His photo's version is only in his health answer there: dropping it left his default face showing until
     * a check came round, long after the chat had started.
     */
    @Test
    fun johnReachedWithoutBonjourShowsHisPhotoFromTheFirstAnswer() {
        val inbound = "http://192.168.1.30:4545"
        val photo = Health(ok = true, protocolVersion = PROTOCOL_VERSION, id = john.id, name = "John", avatarAt = 7)
        val d = PeerDirectory(Memory(listOf(john.id)), scope, network = { "home" }, probe = { _, _ -> photo }, graceMs = grace, retryMs = listOf(100, 200))
        onLoop { d.worked(john.id, home, "bonjour") }
        onLoop { d.heardFrom(john.id, "192.168.1.30") }
        runBlocking { delay(200) }
        assertEquals(inbound, d.here.value[john.id]?.url)
        assertEquals(7L, d.here.value[john.id]?.photo)
        onLoop { d.hinted(john.id, office, "broadcast") }
        assertEquals(office to 7L, d.here.value[john.id]?.let { it.url to it.photo })
    }

    @Test
    fun theWiFisAnswerIsNotCheckedAgainWhereHeIsAlreadyReachedNorForOneNotPaired() {
        assertFalse(worthTrying(paired = true, hereAt = home, url = home))
        assertTrue(worthTrying(paired = true, hereAt = null, url = home))
        assertFalse(worthTrying(paired = false, hereAt = null, url = home))
    }

    /**
     * Restore connection: John shows here (he called a moment ago), so the normal rules wouldn't check him for a whole
     * grace period. Restore must drop that belief and ask him now, so a stale "here" can't hide that he's unreachable.
     */
    @Test
    fun restoreChecksADeviceShownHereAtOnceInsteadOfTrustingIt() {
        val probes = mutableListOf<String>()
        var answering = true
        // Retries far off: what's counted is restore's own check, not the quiet retry that follows a miss.
        val d = directory(Memory(listOf(john.id)), answers = { answering }, probes, retryMs = listOf(60_000))
        onLoop { d.worked(john.id, home, "bonjour") }
        runBlocking { delay(50) }
        probes.clear()
        answering = false
        onLoop { d.restore() }
        runBlocking { delay(100) }
        assertEquals(listOf(home), probes)
        assertFalse("not shown here while he doesn't answer", john.id in d.here.value)
    }
}
