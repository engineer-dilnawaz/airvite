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
    fun twoWithTheSameNameAreOnePlainAtNameWithNoIdSoATapAsksWhichOne() {
        val first = Mentionable("3f2a-01", "Sam")
        val second = Mentionable("9c1d-02", "sam")
        val people = listOf(first, second, samLee)
        val found = findMentions("@Sam and @sam!", people, "Me")
        assertEquals(listOf(0..3, 9..12), found.map { it.range })
        // Both are that name; the chooser lists every one of them.
        assertEquals(listOf("3f2a-01", "9c1d-02"), people.filter { sameName(it.name, found[0].who!!.name) }.map { it.id })
        // An old id suffix is just words after the name.
        assertEquals(0..3, findMentions("@Sam (3f2a)", people, "Me").single().range)
    }

    @Test
    fun aNameCutShortIsPlainWordsSoAMentionBackspacedIntoIsNoMention() {
        val mac = Mentionable("m", "Dilnawaz's Macbook Pro")
        // Only the full name, ending the word, is a mention.
        assertTrue(findMentions("@Dilnawaz's Mac", listOf(mac), "Me").isEmpty())
        assertTrue(findMentions("@Dilnawaz's Macbook Pr", listOf(mac), "Me").isEmpty())
        assertTrue(findMentions("@Dilnawaz's Macbook Prox", listOf(mac), "Me").isEmpty())
        assertEquals(listOf(3..25), findMentions("hi @Dilnawaz's Macbook Pro!", listOf(mac), "Me").map { it.range })
        // A shorter name here matches only where it is said in full, and never takes a cut-short longer one's place.
        val short = Mentionable("d", "Dilnawaz")
        assertEquals("m", findMentions("@Dilnawaz's Macbook Pro", listOf(mac, short), "Me").single().who?.id)
        assertTrue(findMentions("@Dilnaw", listOf(mac, short), "Me").isEmpty())
        assertEquals("d", findMentions("@Dilnawaz hi", listOf(mac, short), "Me").single().who?.id)
        // Your own name cut short isn't you either.
        assertFalse(mentionsMe("@Brave Pand", "Brave Panda"))
    }

    @Test
    fun suggestionsFollowWhatIsTypedAfterTheAtUpToTheCursor() {
        assertEquals("Sa", mentionTyped("hello @Sa", 9))
        assertEquals("", mentionTyped("@", 1))
        assertNull(mentionTyped("mail sam@x", 10))
        assertNull(mentionTyped("@sam\nmore", 9))
    }
}
