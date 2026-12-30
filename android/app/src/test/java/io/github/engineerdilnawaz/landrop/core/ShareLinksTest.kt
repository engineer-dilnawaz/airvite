package io.github.engineerdilnawaz.landrop.core

import io.github.engineerdilnawaz.landrop.crypto.GuestCrypto
import io.github.engineerdilnawaz.landrop.crypto.PairCrypto
import java.io.File
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * A share link hands a read-only bundle to whoever opens it, so who gets in is the whole of its security: a public link
 * shows to anyone holding it; a private one only to whom the owner allowed, decided by the browser (its pass) and never
 * by the name it types; a stopped or expired link opens nothing; and a viewer of one link can never read another's files.
 * Same rules as the laptop's.
 */
class ShareLinksTest {
    private val now = 1_000_000L
    private val photo = ShareFile("f".repeat(16), "beach.jpg", 1000, "image/jpeg", 1.5f, null, "content://a/1")
    private val doc = ShareFile("g".repeat(16), "notes.pdf", 2000, "application/pdf", null, null, "content://a/2")
    private val public = Share("A".repeat(22), "K".repeat(43), "Hi", listOf(photo), isPrivate = false, until = now + 3_600_000, createdAt = now - 1)
    private val private = public.copy(id = "B".repeat(22), isPrivate = true, files = listOf(doc))
    private val host = "Pixel"
    private fun request(state: String, name: String = "Sam") = ShareRequest(private.id, "pass-hash", name, "iPhone", state, now - 10)

    @Test
    fun aPublicLinkIsShownToAnyoneHoldingIt() {
        assertEquals(Shares.Answer.Shared, Shares.decide(public, true, now, null, null, 0, host))
        // Even past MAX_PENDING: waiting only concerns private links.
        assertEquals(Shares.Answer.Shared, Shares.decide(public, true, now, null, null, Shares.MAX_PENDING, host))
    }

    // Nothing is shown before the owner says so, and Allow is what lets that same browser in, now or next time.
    @Test
    fun aPrivateLinkWaitsForTheOwnerThenShowsOnceAllowed() {
        assertEquals(Shares.Answer.Waiting, Shares.decide(private, true, now, null, "Sam", 0, host))
        // Asking again while still waiting waits on (its request refreshed), not counted against the limit.
        assertEquals(Shares.Answer.Waiting, Shares.decide(private, true, now, request(Shares.PENDING), "Sam", Shares.MAX_PENDING, host))
        assertEquals(Shares.Answer.Shared, Shares.decide(private, true, now, request(Shares.ALLOWED), "Sam", 0, host))
        // Allowed is about the browser: it needn't type its name again.
        assertEquals(Shares.Answer.Shared, Shares.decide(private, true, now, request(Shares.ALLOWED), null, 0, host))
    }

    // A rejected browser can't get in by typing a different name: the decision is by who (pass hash), not by name.
    @Test
    fun aRejectedBrowserStaysRefusedWhateverNameItGives() {
        val refused = Shares.Answer.Refused("Pixel didn't let you in.")
        assertEquals(refused, Shares.decide(private, true, now, request(Shares.REJECTED), "Sam", 0, host))
        assertEquals(refused, Shares.decide(private, true, now, request(Shares.REJECTED, name = "Sam"), "Totally someone else", 0, host))
    }

    @Test
    fun aPrivateLinkNeedsANameAndKeepsAtMostTwentyWaiting() {
        assertEquals(Shares.Answer.Refused(Shares.NO_NAME), Shares.decide(private, true, now, null, null, 0, host))
        assertEquals(20, Shares.MAX_PENDING)
        assertEquals(Shares.Answer.Waiting, Shares.decide(private, true, now, null, "Sam", Shares.MAX_PENDING - 1, host))
        assertEquals(Shares.Answer.Refused(Shares.TOO_MANY), Shares.decide(private, true, now, null, "Sam", Shares.MAX_PENDING, host))
        // A name is kept as typed but cleaned: no control characters, trimmed, 1–64 characters.
        assertEquals("Sam", Shares.viewerName("  Sa\u0000m \n"))
        assertNull(Shares.viewerName("   "))
        assertNull(Shares.viewerName("x".repeat(65)))
    }

    // Stopping or the end passing must close the link to everyone, even someone allowed before.
    @Test
    fun aStoppedOrExpiredLinkOpensNothing() {
        val stopped = public.copy(stoppedAt = now - 5)
        assertEquals(Shares.Answer.Denied(Shares.STOPPED), Shares.decide(stopped, true, now, null, null, 0, host))
        assertEquals(Shares.Answer.Denied(Shares.STOPPED), Shares.decide(private.copy(stoppedAt = now - 5), true, now, request(Shares.ALLOWED), "Sam", 0, host))
        val expired = public.copy(until = now - 1)
        assertEquals(Shares.Answer.Denied(Shares.EXPIRED), Shares.decide(expired, true, now, null, null, 0, host))
        assertEquals(Shares.Answer.Denied(Shares.EXPIRED), Shares.decide(private.copy(until = now - 1), true, now, request(Shares.ALLOWED), "Sam", 0, host))
        // Its files stop with it.
        assertNull(Shares.fileFor(stopped, stopped.id, photo.id, now))
        assertNull(Shares.fileFor(expired, expired.id, photo.id, now))
        // Until stopped: no end.
        assertEquals(Shares.Answer.Shared, Shares.decide(public.copy(until = null), true, Long.MAX_VALUE, null, null, 0, host))
    }

    // The share id is public (in the hello, plain): only the share key, which never reaches this phone, opens it.
    @Test
    fun anUnknownLinkOrABoxThatDoesntOpenIsInvalid() {
        assertEquals(Shares.Answer.Denied(Shares.INVALID), Shares.decide(null, false, now, null, "Sam", 0, host))
        assertEquals(Shares.Answer.Denied(Shares.INVALID), Shares.decide(public, false, now, null, null, 0, host))
        // Even a stopped one says no more than invalid to someone without its key.
        assertEquals(Shares.Answer.Denied(Shares.INVALID), Shares.decide(public.copy(stoppedAt = 1), false, now, null, null, 0, host))
    }

    /**
     * A sealed pass names the share it was made for (`i` = the share id): one made for another share (or an invite) is
     * ignored, so that browser is just this connection, never someone the owner already allowed elsewhere.
     */
    @Test
    fun aSealedPassForAnotherShareIsIgnored() {
        val v = Json.parseToJsonElement(File("../../packages/protocol/fixtures/guest-pass-vectors.json").readText()).jsonObject
        fun str(k: String) = v[k]!!.jsonPrimitive.content
        val secret = GuestCrypto.secretOf(str("hostSecret").chunked(2).map { it.toInt(16).toByte() }.toByteArray())
        val pub = PairCrypto.unb64(str("hostPub"))
        val plain = Json.parseToJsonElement(str("plain")).jsonObject
        val sealedFor = plain["i"]!!.jsonPrimitive.content
        val h = plain["h"]!!.jsonPrimitive.content
        assertNotNull(Guests.sealedPass(str("sealed"), secret, pub, sealedFor, listOf(h)))
        // The fixture was sealed for share id "AAAA…": any other share id opens nothing.
        assertNull(Guests.sealedPass(str("sealed"), secret, pub, "C".repeat(22), listOf(h)))
    }

    // A viewer's ticket belongs to one share: asking it for another share's file id finds nothing (404).
    @Test
    fun anotherSharesFileIsNotFound() {
        assertEquals(photo, Shares.fileFor(public, public.id, photo.id, now))
        assertNull(Shares.fileFor(public, private.id, photo.id, now))
        assertNull(Shares.fileFor(private, private.id, photo.id, now))
        assertNull(Shares.fileFor(null, public.id, photo.id, now))
    }

    // The key only ever sits after `#`, so neither the site nor any server sees it; `m=p` only tells the page to ask a name.
    @Test
    fun linksCarryTheKeyOnlyAfterTheHash() {
        val g = "G".repeat(87)
        assertEquals(
            "https://airvite.vercel.app/s#h=192.168.0.5:4545&s=${public.id}&k=${public.key}&g=$g",
            Shares.siteLink("192.168.0.5:4545", public.id, public.key, g, false),
        )
        assertEquals("http://192.168.0.5:4545/g#s=${private.id}&k=${private.key}&m=p", Shares.directLink("192.168.0.5:4545", private.id, private.key, true))
        assertTrue(Shares.siteLink("10.0.0.2:4545", private.id, private.key, g, true).endsWith("&m=p"))
    }

    @Test
    fun aLinkIsListedByWhatItHolds() {
        assertEquals("beach.jpg", Shares.title(public))
        assertEquals("beach.jpg +2 more", Shares.title(public.copy(fileCount = 3)))
        assertEquals("Wifi password", Shares.title(public.copy(files = emptyList(), text = "\nWifi password\nis below")))
        assertEquals("ends in 23 h", Shares.endsIn(now + 23 * 3_600_000L - 5, now))
        assertEquals("ends in 7 days", Shares.endsIn(now + 7 * 24 * 3_600_000L, now))
        assertNull(Shares.endsIn(null, now))
        assertEquals(listOf(24 * 3_600_000L, 3_600_000L, 7 * 24 * 3_600_000L, null), Shares.EXPIRY_MS)
    }

    // ---------- Editing a live link (contract, "Share link editing") ----------

    // Making a public link private must not leave strangers already in reading on: everyone shown it who isn't
    // allowed has to ask again (once per browser, however many tabs), and someone already allowed stays in.
    @Test
    fun goingPrivateMakesEveryoneNotAllowedAskAgain() {
        assertEquals(setOf("stranger"), Shares.mustAsk(listOf("allowed", "stranger", "stranger")) { it == "allowed" })
        assertEquals(emptySet<String>(), Shares.mustAsk(listOf("allowed")) { true })
    }

    // A viewer moved back to waiting (or a file taken out, or the link stopped) must stop getting bytes at once, even
    // mid-download: the read in progress fails, which destroys the response, rather than finishing the file.
    @Test
    fun aReadInProgressEndsTheMomentItsNoLongerAllowed() {
        var allowed = true
        val input = Shares.cutOff(java.io.ByteArrayInputStream(ByteArray(10)), { allowed })
        assertEquals(4, input.read(ByteArray(4)))
        allowed = false
        assertThrows(java.io.IOException::class.java) { input.read(ByteArray(4)) }
        assertThrows(java.io.IOException::class.java) { input.read() }
    }

    // A removed file is out of the share's list, so a viewer asking for it by id gets nothing (404), while the rest
    // still read. And a link must keep something to show: the last file of a link without a note can't go.
    @Test
    fun aRemovedFileIsRefusedButALinkKeepsSomethingToShow() {
        val both = public.copy(text = "", files = listOf(photo, doc), fileCount = 2)
        val after = both.copy(files = listOf(doc), fileCount = 1)
        assertNull(Shares.fileFor(after, after.id, photo.id, now))
        assertEquals(doc, Shares.fileFor(after, after.id, doc.id, now))
        assertTrue(Shares.canRemove(both))
        assertFalse(Shares.canRemove(after))
        // With a note, even its last file can go: the note is still there to show.
        assertTrue(Shares.canRemove(after.copy(text = "Wifi password")))
    }

    // A new length counts from when it's changed: giving a link made 10 hours ago "1 hour" must not end it at once.
    @Test
    fun aNewLengthCountsFromNow() {
        val old = public.copy(createdAt = now - 10 * 3_600_000L, until = now + 14 * 3_600_000L)
        val hour = Shares.relast(old, 3_600_000L, now)
        assertEquals(now + 3_600_000L, hour.until)
        assertEquals(3_600_000L, hour.lasts)
        assertTrue(Shares.live(hour, now + 3_599_000L))
        val forever = Shares.relast(old, null, now)
        assertNull(forever.until)
        assertTrue(Shares.live(forever, Long.MAX_VALUE))
        // A link from before lengths were kept lasts as long as it was given.
        assertEquals(24 * 3_600_000L, Share(old.id, old.key, "", listOf(photo), false, old.until, old.createdAt).lasts)
    }

    // Use again must make a different link, never revive the old one: anyone holding the old link or key (stopped for
    // a reason) can't open the new one. It keeps the text, privacy and length, its end counted from now.
    @Test
    fun useAgainMakesANewLinkWithANewKey() {
        val old = private.copy(stoppedAt = now - 5, createdAt = now - 99_000_000L, until = now - 99_000_000L + 7 * 24 * 3_600_000L, lasts = 7 * 24 * 3_600_000L)
        val again = Shares.fresh(old.text, old.files, old.isPrivate, old.lasts, now)
        assertNotEquals(old.id, again.id)
        assertNotEquals(old.key, again.key)
        assertNotEquals(again.key, Shares.fresh(old.text, old.files, old.isPrivate, old.lasts, now).key)
        assertEquals(now + 7 * 24 * 3_600_000L, again.until)
        assertEquals(old.isPrivate, again.isPrivate)
        assertEquals(old.text, again.text)
        assertNull(again.stoppedAt)
        assertTrue(Shares.live(again, now))
        // The old one stays ended: its viewers' hellos are still refused.
        assertEquals(Shares.Answer.Denied(Shares.STOPPED), Shares.decide(old, true, now, request(Shares.ALLOWED), "Sam", 0, host))
    }

    // A viewer moved to waiting when a public link went private reloads its old public link, which never asks a name:
    // it must stay waiting under the request it already has, not be told to type a name. Someone new still must.
    @Test
    fun aMovedViewerReloadingWithNoNameStaysWaiting() {
        assertEquals(Shares.Answer.Waiting, Shares.decide(private, true, now, request(Shares.PENDING), null, 0, host))
        assertEquals(Shares.Answer.Refused(Shares.NO_NAME), Shares.decide(private, true, now, null, null, 0, host))
        assertEquals(Shares.Answer.Shared, Shares.decide(private, true, now, request(Shares.ALLOWED), null, 0, host))
        assertEquals(Shares.Answer.Refused("$host didn't let you in."), Shares.decide(private, true, now, request(Shares.REJECTED), null, 0, host))
    }

    // Adding to a link must never revive an ended one (anyone holding a stopped link stays out) nor pass the most a link
    // holds, counted with what it already has.
    @Test
    fun filesGoInOnlyALiveLinkWithinTheLimit() {
        assertNull(Shares.addProblem(public, 3, now))
        assertEquals("This link has ended.", Shares.addProblem(public.copy(stoppedAt = now - 1), 1, now))
        assertEquals("This link has ended.", Shares.addProblem(public, 1, public.until!! + 1))
        assertEquals("This link has ended.", Shares.addProblem(null, 1, now))
        val nearlyFull = public.copy(fileCount = Shares.MAX_FILES - 2)
        assertNull(Shares.addProblem(nearlyFull, 2, now))
        assertEquals("A link can hold at most ${Shares.MAX_FILES} files.", Shares.addProblem(nearlyFull, 3, now))
        assertEquals("Pick something to add.", Shares.addProblem(public, 0, now))
    }

    // "Opened by" names someone who gave no name by their browser, so two people on the same kind of phone aren't both
    // "Browser"; a name they typed always wins, and the bare device older versions kept as a name reads as their browser.
    @Test
    fun aNamelessViewerIsNamedByTheirBrowser() {
        val androidChrome = "Mozilla/5.0 (Linux; Android 14; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36"
        val iPhoneSafari = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1"
        val samsung = "Mozilla/5.0 (Linux; Android 14; SM-S731B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/27.0 Chrome/125.0.0.0 Mobile Safari/537.36"
        val edge = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0"
        val iPhoneChrome = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0 Mobile/15E148 Safari/604.1"
        assertEquals("Chrome on Android", Shares.browserName(androidChrome))
        assertEquals("Safari on iPhone", Shares.browserName(iPhoneSafari))
        assertEquals("Chrome on iPhone", Shares.browserName(iPhoneChrome))
        assertEquals("Samsung Internet on Android", Shares.browserName(samsung))
        assertEquals("Edge on Windows", Shares.browserName(edge))
        assertEquals("Browser", Shares.browserName(""))
        assertEquals("Sam", Shares.viewerTitle("Sam", androidChrome))
        assertEquals("Chrome on Android", Shares.viewerTitle(null, androidChrome))
        assertEquals("Chrome on Android", Shares.viewerTitle("Android", androidChrome))
        assertEquals("Safari on iPhone", Shares.viewerTitle("Browser", iPhoneSafari))
    }
}
