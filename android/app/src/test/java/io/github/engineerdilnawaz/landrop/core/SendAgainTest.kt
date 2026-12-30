package io.github.engineerdilnawaz.landrop.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Send again beside your own message: offered once it has waited over a minute (retries go on, but it's likely stuck
 * and Restore connection may help), never while a send is under way for it, never once it's delivered. A message the
 * other device refused is its own state, kept on disk: it isn't waiting (no clock, no automatic retry) and isn't
 * delivered, and it must still read as refused after the app restarts.
 */
class SendAgainTest {
    private val sent = 1_000_000L

    @Test fun aMessageWaitingOverAMinuteGetsSendAgain() {
        assertFalse(stuckWaiting(sent, sent + 30_000, delivered = false, refused = false, sendingNow = false))
        assertFalse(stuckWaiting(sent, sent + STUCK_AFTER_MS, delivered = false, refused = false, sendingNow = false))
        assertTrue(stuckWaiting(sent, sent + STUCK_AFTER_MS + 1, delivered = false, refused = false, sendingNow = false))
    }

    @Test fun notWhileItsBeingSentNorOnceDelivered() {
        val late = sent + 10 * STUCK_AFTER_MS
        // Its clock turns instead: the attempt under way may still get it there.
        assertFalse(stuckWaiting(sent, late, delivered = false, refused = false, sendingNow = true))
        assertFalse(stuckWaiting(sent, late, delivered = true, refused = false, sendingNow = false))
        // Refused has its own Send again and "Couldn't be delivered", not the stuck one.
        assertFalse(stuckWaiting(sent, late, delivered = false, refused = true, sendingNow = false))
    }

    @Test fun refusedIsStoredApartFromWaitingAndDelivered() {
        val waiting = deliveryColumn(delivered = false, refused = false)
        val delivered = deliveryColumn(delivered = true, refused = false)
        val refused = deliveryColumn(delivered = false, refused = true)
        assertEquals(setOf(waiting, delivered, refused).size, 3)
        // Read back after a restart: refused stays refused, never waiting, never delivered.
        assertEquals(false to true, deliveryOf(refused))
        assertEquals(false to false, deliveryOf(waiting))
        assertEquals(true to false, deliveryOf(delivered))
        // Older code and queries treat 0 as waiting (the Lounge's "delivered = 0"): refused must not be 0.
        assertNotEquals(0, refused)
        assertEquals(0, waiting)
    }
}
