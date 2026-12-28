package io.github.engineerdilnawaz.landrop.core

import io.github.engineerdilnawaz.landrop.crypto.GuestCrypto
import io.github.engineerdilnawaz.landrop.crypto.PairCrypto
import java.io.File
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * A guest's pass (from our site's cookie, one per browser and per host, sealed by the site to this phone's key) lets a browser that lost its saved login back
 * into its own chat without the owner being asked. Only its hash is kept; a removed guest's is forgotten, so it never
 * reopens their chat; and a pass nobody has is someone new, never a past guest's chat. Same rules as the laptop's.
 */
class GuestPassTest {
    private val pass = "P".repeat(43)
    private val known = HostedGuest("a".repeat(32), "t", "Cousin", "iPhone", lastSeen = 100, key = "k", pass = Guests.passHash(pass)!!)
    private val noPass = HostedGuest("b".repeat(32), "t2", "Friend", "Android", lastSeen = 300, key = "k2")
    private val removed = HostedGuest("c".repeat(32), "", "Gone", "Mac", lastSeen = 500, removed = true, pass = Guests.passHash("R".repeat(43))!!)

    @Test
    fun keepsOnlyAWholePassAndOnlyItsHash() {
        val h = Guests.passHash(pass)!!
        assertEquals(43, h.length)
        assertNotEquals(pass, h)
        assertEquals(h, Guests.passHash(pass))
        assertNull(Guests.passHash("short"))
        assertNull(Guests.passHash(null))
        // The laptop keeps the same hash (SHA-256, base64url), so a guest's record means the same on both.
        assertEquals("DwBzhbb51LfusnSGBa_hqYSgo7-j8BTQnip4TOnlzRo", Guests.passHash("A".repeat(43)))
    }

    @Test
    fun aKnownPassIsLetStraightInAndANewOneAsksOnlyAboutGuestsWithoutOne() {
        val all = listOf(known, noPass, removed)
        assertEquals(Guests.Join(known = known.id), Guests.whoJoins(all, known.pass, emptySet(), 0))
        assertNull(Guests.whoJoins(all, removed.pass, emptySet(), 0).known)
        assertEquals(listOf(noPass.id), Guests.whoJoins(all, Guests.passHash("N".repeat(43)), emptySet(), 0).ask.map { it.id })
        assertEquals(listOf(noPass.id, known.id), Guests.whoJoins(all, null, emptySet(), 0).ask.map { it.id })
        assertEquals(Guests.Join(), Guests.whoJoins(all, Guests.passHash("N".repeat(43)), emptySet(), Guests.MAX_ASKS))
    }

    @Test
    fun aPassIsKeptOnWhoeverItIsAndFindsThemAgain() {
        val h = Guests.passHash("N".repeat(43))
        val (kept, fresh) = Guests.settled(listOf(known), null, "ua", "New", 1, "n".repeat(32), "t", "k", h)
        assertEquals(h, fresh.pass)
        val (_, again) = Guests.settled(kept, null, "ua", "Other", 2, "x".repeat(32), "t3", "k3", h)
        assertEquals(fresh.id, again.id)
        assertEquals("t3", again.token)
    }

    @Test
    fun theSiteLinkCarriesTheInviteAndThisPhonesKeyAfterTheHashOnly() {
        val i = "A".repeat(22)
        val k = "B".repeat(43)
        val g = "G".repeat(87)
        assertEquals("https://airvite.vercel.app/g#h=192.168.0.5:4545&i=$i&k=$k&g=$g", Guests.siteLink("http://192.168.0.5:4545/g#i=$i&k=$k", g))
        assertNull(Guests.siteLink("http://192.168.0.5:4545/elsewhere", g))
    }

    /**
     * The site seals the pass (WebCrypto) to this phone's identity key with the address and invite it's for; the phone
     * opens the same bytes as the laptop (shared vector), and takes the pass only for its own address and that invite, so
     * a pass a stranger's page received (from a link with their address) and passed on opens nothing here.
     */
    @Test
    fun opensTheSharedSealedPassOnlyForItsOwnAddressAndInvite() {
        val v = Json.parseToJsonElement(File("../../packages/protocol/fixtures/guest-pass-vectors.json").readText()).jsonObject
        fun str(k: String) = v[k]!!.jsonPrimitive.content
        val secret = GuestCrypto.secretOf(str("hostSecret").chunked(2).map { it.toInt(16).toByte() }.toByteArray())
        val pub = PairCrypto.unb64(str("hostPub"))
        val plain = Json.parseToJsonElement(str("plain")).jsonObject
        val i = plain["i"]!!.jsonPrimitive.content
        val h = plain["h"]!!.jsonPrimitive.content
        val sealed = str("sealed")
        assertEquals(Guests.passHash(plain["p"]!!.jsonPrimitive.content), Guests.sealedPass(sealed, secret, pub, i, listOf(h)))
        assertNull(Guests.sealedPass(sealed, secret, pub, i, listOf("192.168.0.6:4545")))
        assertNull(Guests.sealedPass(sealed, secret, pub, "B".repeat(22), listOf(h)))
        assertNull(Guests.sealedPass(sealed.dropLast(2) + "AA", secret, pub, i, listOf(h)))
        assertNull(Guests.sealedPass(plain["p"]!!.jsonPrimitive.content, secret, pub, i, listOf(h)))
        // Another phone's key doesn't open it.
        assertNull(Guests.sealedPass(sealed, GuestCrypto.ephemeral().secret, pub, i, listOf(h)))
    }
}
