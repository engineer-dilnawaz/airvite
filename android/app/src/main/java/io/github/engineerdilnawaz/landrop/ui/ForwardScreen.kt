package io.github.engineerdilnawaz.landrop.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.github.engineerdilnawaz.landrop.core.Message
import io.github.engineerdilnawaz.landrop.core.PairedDevice
import io.github.engineerdilnawaz.landrop.core.pairChatId

/**
 * Where to forward, full screen: a search that filters as you type, chats and groups side by side, the chats you talk
 * in most recently on top and everyone else below in name order. One tap forwards.
 */
@Composable
fun ForwardScreen(
    count: Int, chats: List<PairedDevice>, last: Map<String, Message>, onDismiss: () -> Unit,
    title: String = if (count == 1) "Forward to" else "Forward $count messages to",
    /** The Groups tab: the Wi-Fi Lounge and your groups, to forward to as well; none where they can't take it. */
    groups: List<ForwardGroup> = emptyList(), onGroup: (ForwardGroup) -> Unit = {},
    onPick: (PairedDevice) -> Unit,
) {
    BackHandler(onBack = onDismiss)
    var q by rememberSaveable { mutableStateOf("") }
    var tab by rememberSaveable { mutableStateOf("chats") }
    val lastOf = { d: PairedDevice -> last[pairChatId(d.id)] }
    val shown = remember(chats, q) { chats.filter { q.isBlank() || it.name.contains(q.trim(), ignoreCase = true) } }
    val recent = remember(shown, last) { shown.filter { lastOf(it) != null }.sortedByDescending { lastOf(it)!!.createdAt }.take(4) }
    val rest = remember(shown, recent) { (shown - recent.toSet()).sortedBy { it.name.lowercase() } }

    Column(Modifier.fillMaxSize().background(colors.panel).clickable(interactionSource = null, indication = null) {}) {
        Header(title, back = onDismiss)
        Column(Modifier.background(colors.panel).padding(start = 16.dp, end = 16.dp)) {
            SearchField(q, { q = it }, "Search by name")
            Spacer(Modifier.padding(top = 4.dp))
            Tabs(listOf(TabItem("chats", "Chats", chats.size, Ico.Chats), TabItem("groups", "Groups", groups.size, Ico.People)), tab) { tab = it }
        }
        val swipe = Modifier.swipeTabs(listOf("chats", "groups"), tab) { tab = it }
        if (tab == "groups") {
            val found = groups.filter { q.isBlank() || it.name.contains(q.trim(), ignoreCase = true) }
            LazyColumn(Modifier.fillMaxSize().then(swipe).imePadding(), contentPadding = PaddingValues(bottom = 8.dp)) {
                when {
                    groups.isEmpty() -> item { EmptyState(EmptyKind.Groups, "No groups yet", "Groups you make will show here, ready to forward to.") }
                    found.isEmpty() -> item { EmptyState(EmptyKind.Search, "No group called \"${q.trim()}\"", "Try another name.") }
                    else -> items(found, key = { it.chatId }) { g ->
                        ForwardRow(g.name, last[g.chatId], { if (g.lounge) LoungeMark(48.dp) else GroupIconArt(g.icon, Modifier.size(48.dp)) }) { onGroup(g) }
                    }
                }
                item { Spacer(Modifier.navigationBarsPadding()) }
            }
            return@Column
        }
        LazyColumn(Modifier.fillMaxSize().then(swipe).imePadding(), contentPadding = PaddingValues(bottom = 8.dp)) {
            when {
                chats.isEmpty() -> item { EmptyState(EmptyKind.Private, "No other chats yet", "Pair another device and it shows up here.") }
                shown.isEmpty() -> item { EmptyState(EmptyKind.Search, "No one called \"${q.trim()}\"", "Try another name.") }
                q.isNotBlank() -> items(shown.sortedBy { it.name.lowercase() }, key = { it.id }) { ForwardRow(it.name, lastOf(it), { Avatar(it.name, it.face ?: it.id, 48.dp, deviceId = it.id) }) { onPick(it) } }
                else -> {
                    if (recent.isNotEmpty()) {
                        item { ForwardLabel("Recent") }
                        items(recent, key = { "r" + it.id }) { ForwardRow(it.name, lastOf(it), { Avatar(it.name, it.face ?: it.id, 48.dp, deviceId = it.id) }) { onPick(it) } }
                    }
                    if (rest.isNotEmpty()) {
                        item { ForwardLabel(if (recent.isEmpty()) "All chats" else "Other chats") }
                        items(rest, key = { it.id }) { ForwardRow(it.name, lastOf(it), { Avatar(it.name, it.face ?: it.id, 48.dp, deviceId = it.id) }) { onPick(it) } }
                    }
                }
            }
            item { Spacer(Modifier.navigationBarsPadding()) }
        }
    }
}

@Composable
private fun ForwardLabel(text: String) = Text(
    text.uppercase(), Modifier.padding(start = 20.dp, end = 20.dp, top = 18.dp, bottom = 6.dp),
    fontSize = 12.sp, fontWeight = FontWeight.SemiBold, letterSpacing = 0.8.sp, color = colors.muted,
)

@Composable
private fun ForwardRow(name: String, last: Message?, avatar: @Composable () -> Unit, onClick: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().clickable(interactionSource = null, indication = null, onClick = onClick).padding(horizontal = 16.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        avatar()
        Spacer(Modifier.width(14.dp))
        Column(Modifier.weight(1f)) {
            Text(name, fontSize = 16.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(
                last?.let { (if (it.senderId == "self") "You: " else "") + (it.text?.lineSequence()?.firstOrNull() ?: "Attachment") } ?: "No messages yet",
                fontSize = 14.sp, color = colors.muted, maxLines = 1, overflow = TextOverflow.Ellipsis,
            )
        }
        if (last != null) {
            Spacer(Modifier.width(12.dp))
            Text(listTime(last.createdAt), fontSize = 12.sp, color = colors.muted)
        }
    }
}

/** A group to forward to: the Wi-Fi Lounge, or one of yours. */
data class ForwardGroup(val chatId: String, val name: String, val icon: String? = null, val lounge: Boolean = false)
