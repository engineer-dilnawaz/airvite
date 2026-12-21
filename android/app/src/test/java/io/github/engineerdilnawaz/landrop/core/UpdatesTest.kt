package io.github.engineerdilnawaz.landrop.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * About offers an update only when a laptop nearby has a newer app. Offering the same or an older build would send
 * people through a download Android then refuses to install, and with several laptops the newest one is the one to take.
 */
class UpdatesTest {
    private fun offer(code: Int, from: String = "Mac") = Offer(code, "0.2.$code", from, "http://10.0.0.$code:4545")

    @Test fun noOfferWhenNothingIsNewer() {
        // The laptop released with this very phone app, and one still on an older release.
        assertNull(best(listOf(offer(19), offer(17)), mine = 19))
        assertNull(best(emptyList(), mine = 19))
    }

    @Test fun theNewestLaptopWins() {
        assertEquals(offer(22, "Studio"), best(listOf(offer(20, "Mac"), offer(22, "Studio"), offer(18, "Old PC")), mine = 19))
    }

    @Test fun buildNumbersDecideNotVersionNames() {
        // Android compares build numbers; a name that sorts higher as text ("0.2.9" vs "0.2.10") must not fool it.
        val misleading = Offer(9, "0.2.9", "Mac", "http://a")
        val real = Offer(10, "0.2.10", "PC", "http://b")
        assertEquals(real, best(listOf(misleading, real), mine = 8))
    }

    @Test fun aLaptopHereWinsATieWithGitHub() {
        // Both have the same release: the laptop is quicker and needs no internet.
        val github = Offer(22, "0.2.22", GITHUB, "https://github.com/x/LANDrop.apk")
        assertEquals(offer(22, "Studio"), best(listOf(github, offer(22, "Studio")), mine = 19))
        // GitHub still wins when it has the newer one.
        assertEquals(github, best(listOf(offer(21, "Studio"), github), mine = 19))
    }

    @Test fun aReleaseTagGivesItsBuildNumber() {
        // release.yml tags v0.2.<run> and builds the app with versionCode <run>: the tag is how GitHub's release is compared.
        assertEquals(20, buildOf("v0.2.20"))
        assertEquals(7, buildOf("0.2.7"))
        assertNull(buildOf("v0.2.20-beta"))
        assertNull(buildOf("nightly"))
    }

    @Test fun notesAreThoseOfTheVersionAsked() {
        val json = """[{"version":"0.2.20","features":[{"title":"A","description":"a","tryIt":"t"}]},{"version":"0.2.19","features":[]}]"""
        assertEquals("A", notesFor(json, "0.2.20")!!.features.single().title)
        assertTrue(notesFor(json, "0.2.19")!!.features.isEmpty())
        // A version without notes, or a file that isn't What's new, shows none rather than another version's.
        assertNull(notesFor(json, "0.2.18"))
        assertNull(notesFor("not json", "0.2.20"))
    }

    @Test fun thePhoneLeavesOutWhatsNewOnlyOnLaptops() {
        // Each app shows what's new in it: a laptop-only change would send people looking for it on the phone.
        val json = """[{"version":"0.2.21","features":[{"title":"Both","description":"","tryIt":""},{"title":"Phone","description":"","tryIt":"","on":"android"},{"title":"Laptop","description":"","tryIt":"","on":"laptop"}]}]"""
        assertEquals(listOf("Both", "Phone"), notesFor(json, "0.2.21")!!.features.map { it.title })
    }

    @Test fun aRequiredReleaseInBetweenMakesItAHardUpdate() {
        // From 18 to 22, skipping 20, which older apps can't work past: the update must be taken.
        val json = """[{"version":"0.2.22","features":[]},{"version":"0.2.20","required":true,"features":[]},{"version":"0.2.17","required":true,"features":[]}]"""
        assertTrue(requiredBetween(json, mine = 18, to = 22))
        // Already past it, or the required one is older than this app: a soft update.
        assertEquals(false, requiredBetween(json, mine = 20, to = 22))
        assertEquals(false, requiredBetween("""[{"version":"0.2.22","features":[]}]""", mine = 18, to = 22))
    }

    @Test fun theBetaOnlyEverTakesABeta() {
        // AirVite Test sees releases for everyone too. Their app is AirVite, another package, which Android would refuse
        // to install over the beta: only the newest beta pre-release carrying AirVite Test's app is ever offered.
        fun asset(name: String) = GhAsset(name, "https://github.com/x/$name")
        val releases = listOf(
            GhRelease("v0.2.27", listOf(asset("LANDrop.apk"))),
            GhRelease("v0.2.28-beta.13", listOf(asset("AirVite-Test-mac-arm64.dmg")), prerelease = true),
            GhRelease("v0.2.27-beta.12", listOf(asset(TEST_APK), asset("whats-new.json")), prerelease = true),
            GhRelease("v0.2.27-beta.11", listOf(asset(TEST_APK)), prerelease = true),
        )
        val beta = newestBeta(releases)!!
        assertEquals(12, beta.versionCode)
        assertEquals("0.2.27-beta.12", beta.version)
        assertEquals("https://github.com/x/$TEST_APK", beta.apk)
        assertNull(newestBeta(listOf(GhRelease("v0.2.27-beta.9", listOf(asset(TEST_APK)), prerelease = false))))
        // Its notes are its release's.
        assertEquals("0.2.27", notesVersion(beta.version))
        assertNull(betaBuildOf("v0.2.27"))
    }
}
