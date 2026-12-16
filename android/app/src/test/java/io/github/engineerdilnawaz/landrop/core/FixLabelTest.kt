package io.github.engineerdilnawaz.landrop.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * The owner marks issues in the repo by hand, and testers read the list to know what to try again. A wrong or
 * invented label would send them testing something that isn't out yet, so only the known states show anything.
 */
class FixLabelTest {
    @Test fun fixedSaysWhichRelease() {
        // What the repo actually holds for a fix that hasn't shipped: the bracket is noise on a small chip.
        assertEquals("Fixed · next release", fixLabel("fixed", "next release (not out yet)"))
        assertEquals("Fixed · v0.2.19", fixLabel("fixed", "v0.2.19"))
    }

    @Test fun fixedWithoutAReleaseIsJustFixed() {
        assertEquals("Fixed", fixLabel("fixed", ""))
        assertEquals("Fixed", fixLabel("fixed", null))
    }

    @Test fun partlyAndClosed() {
        assertEquals("Partly fixed", fixLabel("partly", "next release (not out yet)"))
        assertEquals("Closed", fixLabel("closed", null))
    }

    @Test fun unmarkedOrUnknownShowsNothing() {
        assertNull(fixLabel(null, null))
        assertNull(fixLabel("wontfix", "v0.2.19"))
    }
}
