package io.github.engineerdilnawaz.landrop.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.github.engineerdilnawaz.landrop.core.LOUNGE_CHAT_ID
import io.github.engineerdilnawaz.landrop.core.LOUNGE_NAME
import io.github.engineerdilnawaz.landrop.core.MINE_CHAT_ID
import io.github.engineerdilnawaz.landrop.core.Node
import io.github.engineerdilnawaz.landrop.core.isGroupId
import kotlinx.coroutines.launch

/**
 * A chat's messages deleted for me, kept a while on this phone only, drawn as the chat draws them (its wallpaper, its
 * bar, albums as grids). Tap picks one, as holding does in the chat; Restore puts the picked back where they were.
 */
@Composable
fun TrashScreen(node: Node, chatId: String, go: Go) {
    val toaster = LocalToaster.current
    val trashed = query(node, emptyList(), chatId) { node.store.trashed(chatId) }
    val chatName = query(node, "", chatId) {
        when {
            chatId == LOUNGE_CHAT_ID -> LOUNGE_NAME
            chatId == MINE_CHAT_ID -> mineName(node)
            isGroupId(chatId) -> node.store.group(chatId)?.name.orEmpty()
            else -> node.store.byId(chatId.removePrefix("pair:"))?.name ?: trashed.firstOrNull { it.senderId != "self" }?.senderName.orEmpty()
        }
    }
    val folded = remember(trashed) { fold(trashed) { attachOf(it, node.store::trashFile, null, false) } }
    var picked by remember { mutableStateOf(emptySet<String>()) }
    val many = chatId == LOUNGE_CHAT_ID || isGroupId(chatId)
    fun toggle(id: String) { picked = if (id in picked) picked - id else picked + id }

    Box(Modifier.fillMaxSize()) {
        ChatWallpaper(LocalLook.current.wallpaper, Modifier.fillMaxSize())
        Column(Modifier.fillMaxSize()) {
            Row(
                Modifier.fillMaxWidth().background(colors.panel).statusBarsPadding().height(64.dp).padding(horizontal = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                if (picked.isEmpty()) {
                    IconButton(onClick = { go.back() }) { Icon(Ico.Back, "Back", tint = colors.foreground) }
                    Column(Modifier.weight(1f).padding(start = 8.dp)) {
                        Text("Deleted for me", fontSize = 16.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground, maxLines = 1)
                        Text(
                            listOf(chatName, "kept 30 days on this phone").filter { it.isNotEmpty() }.joinToString(" · "),
                            fontSize = 13.sp, color = colors.muted, maxLines = 1, overflow = TextOverflow.Ellipsis,
                        )
                    }
                } else {
                    IconButton(onClick = { picked = emptySet() }) { Icon(Ico.Close, "Cancel selection", tint = colors.foreground) }
                    Text("${picked.size} selected", Modifier.weight(1f).padding(start = 8.dp), fontSize = 17.sp, fontWeight = FontWeight.Medium, color = colors.foreground)
                    TextAction("Restore", Modifier.padding(end = 8.dp)) {
                        val ids = folded.expand(picked)
                        picked = emptySet()
                        node.scope.launch {
                            ids.forEach(node.store::restore)
                            toaster.show(if (ids.size == 1) "Message restored" else "${ids.size} messages restored")
                        }
                    }
                }
            }
            if (folded.messages.isEmpty()) {
                Box(Modifier.weight(1f).fillMaxWidth().padding(32.dp), contentAlignment = Alignment.Center) {
                    Text(
                        "Nothing here. Messages you delete for yourself wait here for 30 days, so you can put them back.",
                        color = colors.muted, fontSize = 15.sp, textAlign = TextAlign.Center,
                    )
                }
                return@Column
            }
            LazyColumn(
                Modifier.weight(1f).navigationBarsPadding(),
                contentPadding = PaddingValues(top = 4.dp, bottom = 16.dp),
                verticalArrangement = Arrangement.spacedBy(2.dp),
            ) {
                item(key = "how") {
                    Text(
                        "Tap a message to pick it, then Restore.",
                        Modifier.fillMaxWidth().padding(vertical = 8.dp), color = colors.muted, fontSize = 13.sp, textAlign = TextAlign.Center,
                    )
                }
                folded.messages.forEachIndexed { i, m ->
                    val older = folded.messages.getOrNull(i - 1)
                    if (older == null || !chatSameDay(older.createdAt, m.createdAt)) item(key = "day:${m.id}") { DayChip(m.createdAt) }
                    item(key = m.id) {
                        val face: @Composable () -> Unit = {
                            if (many) Avatar(m.senderName, m.senderId, 32.dp, deviceId = m.senderId)
                            else Avatar(chatName, chatId.removePrefix("pair:"), 32.dp, deviceId = chatId.removePrefix("pair:"))
                        }
                        // A "deleted" note can be put back too: picked like a bubble, its whole row lit.
                        if (m.deleted) Box(
                            Modifier.fillMaxWidth().background(if (m.id in picked) colors.accent.copy(alpha = 0.15f) else androidx.compose.ui.graphics.Color.Transparent)
                                .clickable { toggle(m.id) },
                        ) {
                            DeletedBubble(m, true, face)
                            PickMark(m.id in picked, Modifier.align(if (m.senderId == "self") Alignment.CenterStart else Alignment.CenterEnd).padding(horizontal = 6.dp))
                        } else ChatBubble(
                            m = m,
                            theyRead = 0,
                            first = true,
                            last = true,
                            pinned = false,
                            picked = m.id in picked,
                            picking = true,
                            highlighted = false,
                            query = "",
                            animate = false,
                            onReply = {},
                            onPick = { toggle(m.id) },
                            onQuote = {},
                            copyable = false,
                            attach = folded.attachments[m.id],
                            onOpen = { toggle(m.id) },
                            avatar = face,
                            sender = if (many && m.senderId != "self") m.senderName else null,
                            // As in the chat: in the Lounge nobody answers for the others, so no ticks.
                            ticks = chatId != LOUNGE_CHAT_ID,
                        )
                    }
                }
                item(key = "end") { Spacer(Modifier.height(8.dp).width(1.dp)) }
            }
        }
    }
}
