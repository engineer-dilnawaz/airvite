package io.github.engineerdilnawaz.landrop.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * A mention travels as plain "@Name" in the words, so recognising it is all the phone has: the wrong person tapped, or
 * an email address read as a mention, would send someone to the wrong chat.
 */
class MentionsTest {
    private val sam = Mentionable("a", "Sam")
    private val samLee = Mentionable("b", "Sam Lee")

    @Test
    fun theLongestKnownNameWinsSoSamLeeIsNotReadAsSam() {
        val found = findMentions("hi @Sam Lee and @sam", listOf(sam, samLee), "Me")
        assertEquals(listOf("b", "a"), found.map { it.who?.id })
        assertEquals(3..10, found[0].range)
    }

    @Test
    fun anAtInsideAWordOrBeforeAnUnknownNameIsNotAMention() {
        assertTrue(findMentions("mail sam@Sam.com or @Samuel", listOf(sam), "Me").isEmpty())
    }

    @Test
    fun aMentionOfThisPhonesOwnerIsMarkedAsYou() {
        assertTrue(mentionsMe("ping @Brave Panda!", "Brave Panda"))
        assertFalse(mentionsMe("Brave Panda without the at", "Brave Panda"))
    }

    @Test
    fun suggestionsFollowWhatIsTypedAfterTheAtUpToTheCursor() {
        assertEquals("Sa", mentionTyped("hello @Sa", 9))
        assertEquals("", mentionTyped("@", 1))
        assertNull(mentionTyped("mail sam@x", 10))
        assertNull(mentionTyped("@sam\nmore", 9))
    }
}
