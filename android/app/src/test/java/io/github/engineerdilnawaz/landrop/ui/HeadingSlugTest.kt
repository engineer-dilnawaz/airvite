package io.github.engineerdilnawaz.landrop.ui

import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * A README's table of contents links to its headings by the names GitHub gives them; a different name
 * and the link goes nowhere. The same cases as the laptop's.
 */
class HeadingSlugTest {
    private fun slugs(vararg headings: String): List<String> {
        val seen = mutableMapOf<String, Int>()
        return headings.map { headingSlug(it, seen) }
    }

    @Test
    fun lowercasesDropsPunctuationAndHyphensSpacesAsGitHubDoes() {
        assertEquals(
            listOf("getting-started", "whats-new", "api-v20-beta", "snake_case--kebab-case"),
            slugs("Getting Started", "What's new?", "API: v2.0 (beta)", "snake_case & kebab-case"),
        )
    }

    @Test
    fun keepsLettersFromAnyLanguage() {
        assertEquals(listOf("café-déjà-vu", "привет-мир"), slugs("Café Déjà vu", "Привет мир"))
    }

    @Test
    fun numbersARepeatedHeadingSoEachLinkFindsItsOwn() {
        assertEquals(listOf("usage", "usage-1", "usage-2", "usage-1-1"), slugs("Usage", "Usage", "Usage", "Usage-1"))
    }
}
