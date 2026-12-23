package io.github.engineerdilnawaz.landrop.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.github.engineerdilnawaz.landrop.core.Avatars
import java.time.LocalDate

// The avatar collection and name ideas for Edit profile, as on the laptops (apps/web/app/avatars.tsx, device-name.ts).

private val KIND_FILTERS = listOf(null to "All", "birds" to "Birds", "wild" to "Wild", "home" to "Pets & farm", "water" to "Water")
/** Other things people search for to find a kind. */
private val KIND_WORDS = mapOf("birds" to "birds feathers", "wild" to "wild jungle safari forest", "home" to "pets farm home", "water" to "water sea ocean river")

private fun kindOf(id: String) = Avatars.KINDS.entries.first { id in it.value }.key
private fun label(id: String) = id.replaceFirstChar { it.uppercase() }

/** The avatars of one kind (or all) whose name or kind has the search in it. */
private fun findAvatars(query: String, kind: String?) = avatarChoices.filter { (id, _) ->
    val k = kindOf(id)
    (kind == null || k == kind) && (query.isBlank() || "$id ${KIND_FILTERS.first { it.first == k }.second} ${KIND_WORDS[k]}".lowercase().contains(query.trim().lowercase()))
}

private fun hashOf(text: String): Long {
    var hash = 0L
    for (c in text) hash = (hash * 31 + c.code) and 0xFFFFFFFFL
    return hash
}

/**
 * A few avatars to offer without opening the whole collection: any the name mentions ("Fox's phone"), the one this
 * phone has by default, then a handful that change each day so the rest of the collection gets seen.
 */
fun suggestedAvatars(count: Int, name: String, seed: String): List<String> {
    val words = Regex("\\p{L}+").findAll(name.lowercase()).map { it.value }.toSet()
    val picks = LinkedHashSet<String>()
    avatarChoices.forEach { (id, _) -> if (id in words) picks += id }
    picks += avatarChoices[faceIndex(seed)].first
    val today = LocalDate.now().toString() + seed
    avatarChoices.sortedBy { hashOf(today + it.first) }.forEach { picks += it.first }
    return picks.take(count)
}

private val MOODS = listOf("Swift", "Sunny", "Brave", "Calm", "Clever", "Lucky", "Cosy", "Bright", "Jolly", "Breezy", "Mighty", "Gentle")
private val DEVICE_WORDS = Regex("iphone|ipad|mac|pc|android|galaxy|pixel|chromebook|device|laptop|phone|tablet|xiaomi|huawei|samsung", RegexOption.IGNORE_CASE)

/**
 * Names to offer: this phone's own name, the owner's name with it ("Sara's Pixel 8"), and playful ones from the
 * avatar ("Swift Fox"). The owner is read from the current name when it has one; a new `round` deals new playful ones.
 */
fun nameIdeas(current: String, device: String, animal: String, round: Int): List<String> {
    val owner = Regex("^(\\p{L}+)['’]s\\b").find(current)?.groupValues?.get(1)
        ?: if (!DEVICE_WORDS.containsMatchIn(current) && MOODS.none { current.startsWith("$it ") }) Regex("^\\p{L}{2,}").find(current)?.value else null
    fun mood(i: Int) = MOODS[(round * 2 + i) % MOODS.size]
    return listOfNotNull(device, owner?.let { "$it’s $device" }, "${mood(0)} $animal", "${mood(1)} $animal", owner?.let { "$it the $animal" })
        .distinct().filter { it != current }
}

/** The whole collection, full screen: search it from the header, or narrow it to a kind. */
@Composable
fun AvatarBrowser(chosen: String?, onPick: (String) -> Unit, onClose: () -> Unit) {
    var query by remember { mutableStateOf("") }
    var kind by remember { mutableStateOf<String?>(null) }
    BackHandler(onBack = onClose)
    val shown = findAvatars(query, kind)

    Column(Modifier.fillMaxSize().background(colors.panel)) {
        Row(
            Modifier.fillMaxWidth().statusBarsPadding().height(64.dp).padding(start = 4.dp, end = 16.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            IconButton(onClick = onClose) { Icon(Ico.Back, "Back", tint = colors.foreground) }
            SearchField(query, { query = it }, "Search ${avatarChoices.size.grouped()} avatars", Modifier.weight(1f))
        }
        Row(
            Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp).padding(bottom = 8.dp),
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            for ((id, text) in KIND_FILTERS) FilterChip(text, kind == id) { kind = id }
        }
        if (shown.isEmpty()) {
            Text(
                "No avatars match “${query.trim()}”.", Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 64.dp),
                fontSize = 15.sp, color = colors.muted, textAlign = TextAlign.Center,
            )
        } else {
            LazyVerticalGrid(
                GridCells.Adaptive(84.dp), Modifier.fillMaxSize().navigationBarsPadding(),
                contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp),
            ) {
                items(shown, key = { it.first }) { (id, res) ->
                    Column(
                        Modifier.clip(Squircle(16.dp)).background(if (id == chosen) colors.chipOn else colors.panel)
                            .clickable { onPick(id) }.padding(vertical = 10.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                    ) {
                        Image(painterResource(res), label(id), Modifier.size(60.dp).clip(CircleShape))
                        Spacer(Modifier.height(6.dp))
                        Text(label(id), fontSize = 12.sp, color = if (id == chosen) colors.chipOnInk else colors.muted)
                    }
                }
            }
        }
    }
}
