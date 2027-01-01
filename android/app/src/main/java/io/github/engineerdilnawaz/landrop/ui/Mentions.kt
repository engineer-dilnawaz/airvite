package io.github.engineerdilnawaz.landrop.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.material3.Text
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.engineerdilnawaz.landrop.core.LOUNGE_CHAT_ID
import io.github.engineerdilnawaz.landrop.core.loungeOn
import io.github.engineerdilnawaz.landrop.core.Node
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/**
 * @mentions in a group or the Wi-Fi Lounge. A mention travels as plain "@Name" in the words, so laptops and older apps
 * just show it; this phone knows it as one by the names of the people in that chat.
 */
data class Mentionable(val id: String, val name: String)

/** Who can be mentioned in the open chat, this phone's own name (its mentions stand out), and what a tap on one does. */
class Mentions(val people: List<Mentionable>, val selfName: String, val onTap: (Mentionable) -> Unit)

/** Set by a group's or the Lounge's chat; null elsewhere, where "@" is just a character. */
val LocalMentions = staticCompositionLocalOf<Mentions?> { null }

/** One mention in some words: where it sits (the "@" included) and who. `self` is this phone's own name. */
data class Found(val range: IntRange, val who: Mentionable?, val self: Boolean)

/** Whether two names are the same name, as a mention reads them: the case and the spaces around don't count. */
fun sameName(a: String, b: String) = a.trim().equals(b.trim(), ignoreCase = true)

/**
 * The mentions in `text`: "@" at the start or after a space, then a known name in full, ending the word. Longer names
 * are matched first, so "@Sam Lee" isn't read as "@Sam"; a name cut short ("@Sam Le") is no mention, just words. With
 * two people of the same name, `who` is the first; a tap then asks which one (see `sameName`).
 */
fun findMentions(text: String, people: List<Mentionable>, selfName: String): List<Found> {
    if ('@' !in text) return emptyList()
    val names = (people.map { it.name to it } + (selfName to null))
        .filter { it.first.isNotBlank() && !it.first.startsWith(' ') }.sortedByDescending { it.first.length }
    val found = mutableListOf<Found>()
    var i = text.indexOf('@')
    while (i >= 0) {
        val starts = i == 0 || text[i - 1].isWhitespace()
        val hit = if (starts) names.firstOrNull { (name, _) ->
            text.regionMatches(i + 1, name, 0, name.length, ignoreCase = true) &&
                (i + 1 + name.length == text.length || !text[i + 1 + name.length].isLetterOrDigit())
        } else null
        if (hit != null) {
            val end = i + hit.first.length
            found += Found(i..end, hit.second, self = hit.second == null)
            i = text.indexOf('@', end + 1)
        } else i = text.indexOf('@', i + 1)
    }
    return found
}

/** Whether these words mention this phone's owner, so it notifies even in a quiet chat. */
fun mentionsMe(text: String?, selfName: String) = !text.isNullOrBlank() && findMentions(text, emptyList(), selfName).any { it.self }

/** The name being typed after "@" right before the cursor, or null: "@" at the start or after a space, one line, short. */
fun mentionTyped(text: String, cursor: Int): String? {
    if (cursor !in 1..text.length) return null
    val at = text.lastIndexOf('@', cursor - 1)
    if (at < 0 || (at > 0 && !text[at - 1].isWhitespace())) return null
    val typed = text.substring(at + 1, cursor)
    return typed.takeIf { it.length <= 30 && '\n' !in it && '@' !in it && !it.startsWith(' ') }
}

/** Two or more in the chat with the name that was tapped: which one, by their picture. */
@Composable
fun MentionChooser(people: List<Mentionable>, onPick: (Mentionable) -> Unit, onDismiss: () -> Unit) {
    Sheet(onDismiss = onDismiss, title = "Which one?") {
        for (who in people) Row(
            Modifier.fillMaxWidth().clickable { onPick(who) }.padding(horizontal = 24.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Avatar(who.name, who.id, 36.dp, deviceId = who.id)
            Spacer(Modifier.width(16.dp))
            Text(who.name, fontSize = 15.sp, color = colors.foreground, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}

/**
 * Someone mentioned whom this phone isn't paired with: who they are, Connect while they're on this Wi-Fi, and the
 * groups you're both in (the Wi-Fi Lounge among them once they've spoken there), each a tap away.
 */
@Composable
fun PersonSheet(node: Node, who: Mentionable, go: Go, onConnect: () -> Unit, onDismiss: () -> Unit) {
    val heard by node.peers.here.collectAsStateWithLifecycle()
    val here = heard.containsKey(who.id)
    var common by remember(who.id) { mutableStateOf<List<Pair<String, String>>?>(null) }
    LaunchedEffect(who.id) {
        common = runCatching {
            withContext(Dispatchers.IO) {
                val lounge = node.store.loungeOn() && node.store.hasMessageFrom(LOUNGE_CHAT_ID, who.id)
                (if (lounge) listOf(LOUNGE_CHAT_ID to "Wi-Fi Lounge") else emptyList()) +
                    node.store.groups().filter { it.has(who.id) && it.has(node.store.identity.id) }.map { it.id to it.name }
            }
        }.getOrDefault(emptyList())
    }
    Sheet(onDismiss = onDismiss) {
        Column(Modifier.fillMaxWidth().padding(horizontal = 24.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Avatar(who.name, who.id, size = 72.dp, deviceId = who.id)
            Spacer(Modifier.height(12.dp))
            Text(who.name, fontSize = 20.sp, fontWeight = androidx.compose.ui.text.font.FontWeight.SemiBold, color = colors.foreground)
            Text(if (here) "On this Wi-Fi now" else "Not on this Wi-Fi now", fontSize = 13.5.sp, color = colors.muted)
            Spacer(Modifier.height(16.dp))
        }
        val shared = common.orEmpty()
        if (shared.isNotEmpty()) {
            Text(
                "GROUPS IN COMMON", Modifier.padding(horizontal = 24.dp, vertical = 6.dp),
                fontSize = 12.sp, fontWeight = androidx.compose.ui.text.font.FontWeight.SemiBold, color = colors.muted,
            )
            for ((id, name) in shared) SheetItem(name) { onDismiss(); go.chat(id) }
        }
        Column(Modifier.padding(horizontal = 24.dp, vertical = 12.dp)) {
            if (here) BigButton("Connect", onClick = onConnect)
            else Text("You can connect once they're on the same Wi-Fi as you.", fontSize = 13.sp, color = colors.muted)
        }
    }
}
