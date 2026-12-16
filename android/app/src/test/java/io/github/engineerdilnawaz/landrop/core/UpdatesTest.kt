package io.github.engineerdilnawaz.landrop.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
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
}
