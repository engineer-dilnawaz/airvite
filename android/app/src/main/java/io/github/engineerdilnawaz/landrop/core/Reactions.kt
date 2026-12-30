package io.github.engineerdilnawaz.landrop.core

import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive

/**
 * One person's reaction to a message: who (a paired device's or Lounge sender's id; "self" for this phone's person;
 * "guest" for a browser guest in their chat), the emoji, and when. One per person per message (key message + by): the
 * newest `at` wins, and a removal is kept (as a null emoji in the store) so an older reaction arriving late can't
 * bring it back.
 */
data class Reaction(val by: String, val emoji: String, val at: Long)

/** The quick reactions on a bubble's bar, as the laptops' (then the full picker). */
val QUICK_REACTIONS = listOf("👍", "❤️", "😂", "😮", "😢")

/** The longest reaction the wire takes, in UTF-16 units: one emoji grapheme, a family or a flag with room to spare. */
const val MAX_REACTION_LENGTH = 32

/**
 * Whether `s` is one reaction emoji, as the laptops' isReactionEmoji has it: at most [MAX_REACTION_LENGTH] UTF-16 units
 * and a single emoji, so "👍👍" is two and refused. One emoji is a flag (exactly two regional letters), a keycap (0-9 # *
 * with ⃣), or pictographs joined by U+200D, each perhaps followed by a variation selector, a skin tone and tags
 * (England's, Scotland's, Wales's flags). Words, spaces and control characters are refused. Code points are checked by
 * range, not the regex engine's emoji tables, so the phone and the tests (a plain JVM) decide alike.
 */
fun validReactionEmoji(s: String?): Boolean {
    if (s.isNullOrEmpty() || s.length > MAX_REACTION_LENGTH) return false
    val cps = s.codePoints().toArray()
    // A keycap: one digit, # or *, maybe U+FE0F, then U+20E3.
    if (cps.size in 2..3 && (cps[0].toChar().isDigit() || cps[0] == '#'.code || cps[0] == '*'.code) && cps.last() == 0x20E3 &&
        (cps.size == 2 || cps[1] == 0xFE0F)
    ) return cps[0] < 0x80
    if (cps.any(::isRegional)) return cps.size == 2 && cps.all(::isRegional)
    // Pictographs joined by U+200D; after each, only what dresses it.
    var base = false
    for (cp in cps) {
        when {
            cp == 0x200D -> { if (!base) return false; base = false }
            isPictograph(cp) && !isSkinTone(cp) -> { if (base) return false; base = true }
            !base -> return false
            cp == 0xFE0E || cp == 0xFE0F || isSkinTone(cp) || cp in 0xE0020..0xE007F -> {}
            else -> return false
        }
    }
    return base
}

private fun isRegional(cp: Int) = cp in 0x1F1E6..0x1F1FF
private fun isSkinTone(cp: Int) = cp in 0x1F3FB..0x1F3FF

/** Extended_Pictographic, by its ranges, with the flags' regional letters and skin tones (all inside U+1F000…). */
private fun isPictograph(cp: Int) = cp in 0x1F000..0x1FAFF || cp in 0x1FC00..0x1FFFD || cp in 0x2600..0x27BF ||
    cp in 0x2300..0x23FF || cp in 0x2B00..0x2BFF || cp in 0x2190..0x21FF || cp in 0x25A0..0x25FF || cp in 0x2900..0x297F ||
    cp == 0xA9 || cp == 0xAE || cp == 0x203C || cp == 0x2049 || cp == 0x2122 || cp == 0x2139 || cp == 0x24C2 ||
    cp == 0x3030 || cp == 0x303D || cp == 0x3297 || cp == 0x3299

/** Whether a reaction at `incoming` replaces the one kept at `kept` (none kept: it does). Newest wins; a tie keeps what's here. */
fun reactionIsNewer(kept: Long?, incoming: Long): Boolean = kept == null || incoming > kept

/** What picking `chosen` makes this person's reaction, given theirs now: the same again removes it (null), another replaces it. */
fun pickedReaction(current: String?, chosen: String): String? = if (current == chosen) null else chosen

/** A chip under a bubble: an emoji, how many gave it, and whether this phone's person is among them. */
data class ReactionChip(val emoji: String, val count: Int, val mine: Boolean)

/** A message's reactions as its chips: the most given first, then the earliest. `self`: this phone's person's key. */
fun reactionChips(reactions: List<Reaction>, self: String = "self"): List<ReactionChip> =
    reactions.groupBy { it.emoji }
        .map { (emoji, rs) -> Triple(ReactionChip(emoji, rs.size, rs.any { it.by == self }), rs.size, rs.minOf { it.at }) }
        .sortedWith(compareByDescending<Triple<ReactionChip, Int, Long>> { it.second }.thenBy { it.third })
        .map { it.first }

/** An emoji or null (removed) as the wire carries it: always present, `null` spelled out, as the laptops' schema wants. */
fun reactionJson(emoji: String?): JsonElement = emoji?.let(::JsonPrimitive) ?: JsonNull

/** The emoji a wire reaction carries, or null for a removal (or anything that isn't a string). */
fun reactionOf(e: JsonElement?): String? = (e as? JsonPrimitive)?.takeIf { it.isString }?.content
