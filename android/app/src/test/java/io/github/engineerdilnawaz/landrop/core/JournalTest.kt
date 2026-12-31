package io.github.engineerdilnawaz.landrop.core

import java.io.File
import java.nio.file.Files
import java.time.ZoneId
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The connection journal is how "two devices lost each other" gets diagnosed from both sides during the beta. It must
 * stay small on the phone whatever happens, survive the app being killed (the drop we need to read about is often
 * just before a crash or a restart), and be gentle with the website and the person's data.
 */
class JournalTest {
    private val utc = ZoneId.of("UTC")
    private fun dir(): File = Files.createTempDirectory("journal").toFile()
    private val day = 86_400_000L

    // When things go wrong every line is needed: a line the website doesn't have yet is never trimmed, however old or
    // however many (a phone offline for days keeps all of them); only lines already uploaded keep to the bounds.
    @Test
    fun neverTrimsALineBeforeItsUploaded() {
        var now = 10 * day
        val b = JournalBook(dir(), now = { now }, maxLines = 50)
        repeat(120) { b.add("line $it") }
        now += JOURNAL_MAX_AGE_MS + day
        b.add("much later")
        assertEquals(121, b.pending().size)
        assertEquals("line 0", b.pending().first().text)
    }

    // A phone left running for weeks must never grow the file without end: what's uploaded keeps to the bounds.
    @Test
    fun keepsOnlyTheNewestUploadedLinesAndNoneOlderThanAWeek() {
        var now = 10 * day
        val b = JournalBook(dir(), now = { now }, maxLines = 50)
        repeat(120) { b.add("line $it"); b.markSent(b.all().last().seq) }
        assertTrue("bounded to about the most", b.size <= 55)
        assertEquals("line 119", b.all().last().text)
        now += JOURNAL_MAX_AGE_MS + day
        b.add("much later")
        assertEquals(listOf("much later"), b.all().map { it.text })
    }

    // Days offline in a runaway loop must not fill the phone: past the ceiling the oldest waiting lines go, and the
    // journal says so, never silently.
    @Test
    fun pastTheCeilingTheOldestWaitingLinesGoAndItSaysSo() {
        val b = JournalBook(dir(), now = { day }, maxLines = 50, maxUnsent = 200)
        repeat(300) { b.add("line $it") }
        assertTrue(b.pending().size <= 206)
        assertTrue(b.pending().any { it.text.startsWith("journal: ") && it.text.contains("dropped unsent") })
        assertEquals("the newest are kept", "line 299", b.pending().last { it.text.startsWith("line") }.text)
    }

    // The lines before a restart (a crash, the system killing the app) are the ones that explain it.
    @Test
    fun survivesARestartWithWhatWasAlreadySent() {
        val d = dir()
        val first = JournalBook(d, now = { day })
        repeat(5) { first.add("before $it") }
        first.markSent(first.all()[2].seq)
        val again = JournalBook(d, now = { day })
        assertEquals(5, again.size)
        assertEquals(listOf("before 3", "before 4"), again.pending().map { it.text })
        again.add("after")
        assertEquals("numbers keep counting up, so nothing is sent twice", again.all()[4].seq + 1, again.all().last().seq)
    }

    @Test
    fun anOverfullFileIsTrimmedWhenOpened() {
        val d = dir()
        val big = JournalBook(d, now = { day }, maxLines = 1_000)
        repeat(1_000) { big.add("x$it") }
        big.markSent(big.all().last().seq)
        assertEquals(100, JournalBook(d, now = { day }, maxLines = 100).size)
    }

    // The website keeps one file a day: an upload never mixes two days, and never goes over what it takes.
    @Test
    fun aBatchIsOneDayAndAtMostWhatTheWebsiteTakes() {
        var now = 3 * day
        val b = JournalBook(dir(), now = { now }, maxLines = 10_000)
        repeat(JOURNAL_BATCH + 10) { b.add("a") }
        now += day
        b.add("next day")
        val (d1, first) = b.nextBatch(utc)!!
        assertEquals("1970-01-04", d1)
        assertEquals(JOURNAL_BATCH, first.size)
        b.markSent(first.last().seq)
        assertEquals(10, b.nextBatch(utc)!!.second.size)
        b.markSent(b.nextBatch(utc)!!.second.last().seq)
        assertEquals("1970-01-05" to listOf("next day"), b.nextBatch(utc)!!.let { it.first to it.second.map { l -> l.text } })
    }

    // Developer mode lists the uploads waiting: each must be exactly what goes next, in the order it goes, or Send now
    // and the list would disagree about what's been sent.
    @Test
    fun theQueueListsTheUploadsInTheOrderTheyGo() {
        var now = 3 * day
        val b = JournalBook(dir(), now = { now }, maxLines = 10_000)
        repeat(JOURNAL_BATCH + 10) { b.add("a") }
        now += day
        repeat(3) { b.add("next day") }
        val queue = b.batches(utc)
        assertEquals(listOf(JOURNAL_BATCH, 10, 3), queue.map { it.second.size })
        assertEquals(listOf("1970-01-04", "1970-01-04", "1970-01-05"), queue.map { it.first })
        for (expected in queue) {
            assertEquals(expected, b.nextBatch(utc))
            b.markSent(expected.second.last().seq)
        }
        assertTrue(b.batches(utc).isEmpty())
    }

    @Test
    fun linesGoUpAsTimeThenWhatHappened() {
        val line = JournalBook.Line(1, 20 * 3_600_000L + 24 * 60_000L + 1_123, "server on port 4545")
        assertEquals("20:24:01.123 · server on port 4545", JournalBook.shown(line, utc))
    }

    // 429 means the website is busy: the lines must stay on the phone, and the phone must not hammer it.
    @Test
    fun keepsTheLinesAndWaitsAfterTheWebsiteSaysLater() = runBlocking {
        var now = day
        val b = JournalBook(dir(), now = { now })
        repeat(3) { b.add("drop $it") }
        val gate = JournalGate()
        val posted = mutableListOf<Int>()
        var answer = 429
        val post: suspend (String, List<String>) -> Int? = { _, lines -> posted += lines.size; answer }
        assertEquals(0, uploadJournal(b, gate, utc, { now }, post))
        assertEquals(3, b.pending().size)
        now += 60_000
        uploadJournal(b, gate, utc, { now }, post)
        assertEquals("not tried again within the quarter hour", 1, posted.size)
        now += 15 * 60_000
        answer = 200
        assertEquals(1, uploadJournal(b, gate, utc, { now }, post))
        assertTrue(b.pending().isEmpty())
    }

    @Test
    fun noAnswerAtAllIsLikeLater() = runBlocking {
        val b = JournalBook(dir(), now = { day })
        b.add("x")
        uploadJournal(b, JournalGate(), utc, { day }) { _, _ -> null }
        assertEquals(1, b.pending().size)
    }

    // A batch the website calls malformed would be refused forever, blocking every later line.
    @Test
    fun aRefusedBatchIsDroppedSoTheRestCanGo() = runBlocking {
        var now = day
        val b = JournalBook(dir(), now = { now })
        b.add("bad")
        now += day
        b.add("good")
        val sent = mutableListOf<String>()
        uploadJournal(b, JournalGate(), utc, { now }) { _, lines -> if (lines.single().endsWith("bad")) 400 else 200.also { sent += lines } }
        assertEquals(1, sent.size)
        assertTrue(b.pending().isEmpty())
    }

    @Test
    fun neverMoreThanThirtyUploadsAnHour() = runBlocking {
        var now = day
        val b = JournalBook(dir(), now = { now }, maxLines = 10_000)
        val gate = JournalGate()
        var posts = 0
        repeat(40) { b.add("x"); uploadJournal(b, gate, utc, { now }) { _, _ -> posts++; 200 }; now += 1_000 }
        assertEquals(30, posts)
        now += 3_600_000
        uploadJournal(b, gate, utc, { now }) { _, _ -> posts++; 200 }
        assertEquals("what waited goes in one batch once the hour has passed", 31, posts)
    }

    @Test
    fun aRunawayDayStopsAtItsCap() = runBlocking {
        val b = JournalBook(dir(), now = { day }, maxLines = 10_000)
        repeat(5_000) { b.add("y".repeat(400)) }
        var bytes = 0
        uploadJournal(b, JournalGate(maxPerHour = 1_000, maxDayBytes = 1_000_000), utc, { day }) { _, lines -> bytes += lines.sumOf { it.length }; 200 }
        assertTrue(bytes <= 1_000_000)
        assertFalse(b.pending().isEmpty())
    }

    // A bad hour of failed uploads must not use up the day's allowance, or a bad day's lines would wait a whole day.
    @Test
    fun onlyUploadsThatLandedCountTowardTheDay() = runBlocking {
        val b = JournalBook(dir(), now = { day }, maxLines = 10_000)
        b.add("y".repeat(300))
        val gate = JournalGate(maxPerHour = 1_000, laterMs = 0, maxDayBytes = 600)
        repeat(2) { uploadJournal(b, gate, utc, { day }) { _, _ -> null } }
        assertEquals(1, uploadJournal(b, gate, utc, { day }) { _, _ -> 200 })
        assertTrue(b.pending().isEmpty())
    }

    // A long upload of long lines stays far under what the website and GitHub take in one go.
    @Test
    fun aBatchStaysUnderTheBytesTheWebsiteTakes() {
        val b = JournalBook(dir(), now = { day }, maxLines = 10_000)
        repeat(1_000) { b.add("z".repeat(1_900)) }
        val batch = b.nextBatch(utc)!!.second
        assertTrue(batch.sumOf { it.text.length } <= JOURNAL_BATCH_BYTES)
        assertTrue(batch.size > 100)
    }

    // Restarting the app (or a crash loop) must not hand the day a fresh allowance: what went today is kept on disk.
    @Test
    fun theDaysMegabyteSurvivesARestart() = runBlocking {
        val folder = dir()
        val b = JournalBook(folder, now = { day }, maxLines = 10_000)
        repeat(5_000) { b.add("y".repeat(400)) }
        var bytes = 0
        uploadJournal(b, JournalGate(maxPerHour = 1_000, maxDayBytes = 1_000_000, dayFile = File(folder, "day")), utc, { day }) { _, lines -> bytes += lines.sumOf { it.length }; 200 }
        uploadJournal(b, JournalGate(maxPerHour = 1_000, maxDayBytes = 1_000_000, dayFile = File(folder, "day")), utc, { day }) { _, lines -> bytes += lines.sumOf { it.length }; 200 }
        assertTrue(bytes <= 1_000_000)
        assertFalse(b.pending().isEmpty())
    }

    // Developer mode off: what the app noted is still kept, and goes with a later issue, but only connection lines go up.
    @Test
    fun aNoteMadeWithDeveloperModeOffIsInALaterIssuesLogButNeverUploaded() = runBlocking {
        val b = JournalBook(dir(), now = { day })
        b.add("screen chat pair:abc", up = false)
        b.add("couldn't deliver to Infinix at 192.168.1.5:4545: refused (1 waiting)")
        val log = JournalBook.withJournal("logcat…", b.all(), utc)
        assertTrue(log.contains("screen chat pair:abc"))
        val sent = mutableListOf<String>()
        uploadJournal(b, JournalGate(), utc, { day }) { _, lines -> sent += lines; 200 }
        assertEquals(1, sent.size)
        assertFalse(sent.single().contains("screen"))
    }

    // ---------- Restore connection ----------

    private val home = ConnMode(wifi = true, ssid = "Home", ip = "192.168.100.9", prefix = 24, iface = "wlan0")

    @Test
    fun nothingInTheWayRestoresAtOnce() {
        assertEquals(emptyList<Blocker>(), blockers(home, "Infinix" to "http://192.168.100.5:4545"))
    }

    // These are the usual reasons two devices on "the same Wi-Fi" can't see each other; restoring can't fix them.
    @Test
    fun asksToFixWhatRestoringCantFix() {
        assertEquals(listOf(Blocker.Kind.Vpn), blockers(home.copy(vpn = true)).map { it.kind })
        assertEquals(listOf(Blocker.Kind.NotOnWifi), blockers(ConnMode(data = true, dataInUse = true)).map { it.kind })
        assertTrue(blockers(ConnMode(data = true)).single().text.contains("mobile data"))
        assertEquals(listOf(Blocker.Kind.NoAddress), blockers(home.copy(ip = null)).map { it.kind })
        assertEquals(listOf(Blocker.Kind.DifferentNetworks), blockers(home, "Infinix" to "http://10.42.0.1:4545").map { it.kind })
        // Sharing a hotspot is a local network too.
        assertEquals(emptyList<Blocker>(), blockers(ConnMode(sharing = true, ip = "10.42.0.1", prefix = 24)))
    }

    @Test
    fun subnets() {
        assertTrue(sameSubnet("192.168.1.9", 24, "192.168.1.200"))
        assertFalse(sameSubnet("192.168.1.9", 24, "192.168.2.9"))
        assertTrue(sameSubnet("10.0.0.5", 8, "10.200.1.1"))
        assertTrue("a name or IPv6 isn't judged", sameSubnet("192.168.1.9", 24, "fe80::1"))
    }

    // Stuck messages to a device that looks reachable are the case Restore fixes; doing it over and over would cut
    // guests and streams for nothing.
    @Test
    fun restoresByItselfOnlyWhenStuckOverAMinuteAndAtMostEveryFiveMinutes() {
        val t = 1_000_000L
        assertFalse(autoRestoreDue(null, true, null, t))
        assertFalse("a minute isn't up", autoRestoreDue(t - 59_000, true, null, t))
        assertTrue(autoRestoreDue(t - 61_000, true, null, t))
        assertFalse("plainly away: waiting is normal", autoRestoreDue(t - 61_000, false, null, t))
        assertFalse("ran 4 minutes ago", autoRestoreDue(t - 600_000, true, t - 240_000, t))
        assertTrue(autoRestoreDue(t - 600_000, true, t - 300_000, t))
    }

    // "here" lines carry the other device's mode short; the full one with its address is only in its own "mode:" lines.
    @Test
    fun anotherDevicesModeIsShortenedPhoneOrComputer() {
        assertEquals("Wi-Fi \"Home-5G\", no VPN, data on", shortMode("Wi-Fi \"Home-5G\" · VPN off · data on · hotspot off · 192.168.100.5/24 (wlan0)"))
        assertEquals("Wi-Fi \"Home-5G\", no VPN", shortMode("Wi-Fi \"Home-5G\" · Ethernet off · VPN off · 192.168.100.4 (en0)"))
    }

    // A Restore that fails must say which way of finding the device failed, or a router blocking Bonjour reads the same
    // as a device that's simply off.
    @Test
    fun restoreSaysHowEachWayOfFindingWent() {
        assertEquals("restore: Infinix not found (Bonjour ✗, broadcast ✗, bluetooth ✓ seen 1 min ago)", restoreMissLine("Infinix", bonjour = false, broadcast = false, bluetooth = true, bluetoothAgoMs = 60_000))
        assertEquals("restore: Infinix not found (Bonjour ✓, broadcast ✗, bluetooth ✗)", restoreMissLine("Infinix", bonjour = true, broadcast = false, bluetooth = false, bluetoothAgoMs = null))
    }

    // An album of 77 files is one line when it's done (counts, never a line per file or chunk), and one when it stalls.
    @Test
    fun aTransferIsOneLineWhenItEndsAndOneWhenItStopsShort() {
        val lines = mutableListOf<String>()
        var now = 0L
        val tally = TransferTally({ lines += it }, { now })
        val label = { "from Infinix" }
        tally.start("a"); tally.start("a")
        now = 2_000
        tally.end("a", "2b91", label, 3, 1_000_000)
        tally.end("a", "2b91", label, 3, 0, "ConnectException: refused")
        assertEquals(listOf("transfer 2b91 from Infinix failed after 1/3 files · 2.0 s: ConnectException: refused"), lines)
        tally.start("a"); tally.start("a")
        now = 41_000
        tally.end("a", "2b91", label, 3, 64_000_000)
        tally.end("a", "2b91", label, 3, 64_000_000)
        assertEquals("transfer 2b91 from Infinix: 3 files · 129 MB · 1 retry · 41 s", lines[1])
    }

    @Test
    fun theModeReadsAsOneLine() {
        assertEquals("Wi-Fi \"Home\" · VPN off · data off · hotspot off · 192.168.100.9/24 (wlan0)", home.summary())
    }
}
