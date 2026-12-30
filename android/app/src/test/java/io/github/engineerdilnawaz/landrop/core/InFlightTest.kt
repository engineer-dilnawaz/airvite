package io.github.engineerdilnawaz.landrop.core

import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * A waiting message's clock turns only while a send is really under way for it. A group message goes to each member
 * as its own attempt, so the clock must keep turning until the last attempt ends, and stop (not stick) once all have:
 * a clock left turning would claim a send that isn't happening.
 */
class InFlightTest {
    @Test fun turnsOnlyWhileAnAttemptIsUnderWay() {
        val f = InFlight()
        f.start(listOf("a", "b"))
        assertEquals(setOf("a", "b"), f.ids.value)
        f.end(listOf("a", "b"))
        assertEquals(emptySet<String>(), f.ids.value)
    }

    @Test fun aGroupMessageTurnsUntilTheLastMemberIsDone() {
        val f = InFlight()
        f.start(listOf("m")) // to Sara
        f.start(listOf("m")) // to John, at the same time
        f.end(listOf("m"))
        assertEquals(setOf("m"), f.ids.value)
        f.end(listOf("m"))
        assertEquals(emptySet<String>(), f.ids.value)
    }

    @Test fun anExtraEndNeverHidesAnotherSend() {
        // An attempt that ended twice (its finally after it already ended) mustn't stop a different message's clock.
        val f = InFlight()
        f.start(listOf("a")); f.start(listOf("b"))
        f.end(listOf("a")); f.end(listOf("a"))
        assertEquals(setOf("b"), f.ids.value)
    }
}
