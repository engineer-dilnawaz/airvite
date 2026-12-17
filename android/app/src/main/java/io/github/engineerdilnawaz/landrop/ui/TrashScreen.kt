package io.github.engineerdilnawaz.landrop.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.github.engineerdilnawaz.landrop.core.LOUNGE_CHAT_ID
import io.github.engineerdilnawaz.landrop.core.Node
import io.github.engineerdilnawaz.landrop.core.isGroupId
import kotlinx.coroutines.launch

/**
 * A chat's messages deleted for me, kept a while on this phone only: drawn as they were, tap to pick, Restore puts the
 * picked ones back in the chat where they were.
 */
@Composable
fun TrashScreen(node: Node, chatId: String, go: Go) {
    val toaster = LocalToaster.current
    val trashed = query(node, emptyList(), chatId) { node.store.trashed(chatId) }
    var picked by remember { mutableStateOf(emptySet<String>()) }
    val many = chatId == LOUNGE_CHAT_ID || isGroupId(chatId)
    Column(Modifier.fillMaxSize().background(colors.wall).statusBarsPadding().navigationBarsPadding()) {
        Header("Deleted for me", "On this phone only, for 30 days", back = { go.back() })
        if (trashed.isEmpty()) {
            Box(Modifier.weight(1f).fillMaxWidth().padding(32.dp), contentAlignment = Alignment.Center) {
                Text("Nothing here. Messages you delete for yourself wait here for 30 days, so you can put them back.", color = colors.muted, fontSize = 15.sp, textAlign = TextAlign.Center)
            }
            return@Column
        }
        LazyColumn(Modifier.weight(1f), contentPadding = PaddingValues(vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            items(trashed, key = { it.id }) { m ->
                val toggle = { picked = if (m.id in picked) picked - m.id else picked + m.id }
                ChatBubble(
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
                    onPick = toggle,
                    onQuote = {},
                    copyable = false,
                    attach = attachOf(m, node.store::trashFile, null, false),
                    onOpen = toggle,
                    sender = if (many && m.senderId != "self") m.senderName else null,
                )
            }
        }
        Box(Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 12.dp)) {
            BigButton(if (picked.isEmpty()) "Pick messages to restore" else "Restore ${picked.size}", enabled = picked.isNotEmpty()) {
                val ids = picked
                picked = emptySet()
                node.scope.launch {
                    ids.forEach(node.store::restore)
                    toaster.show(if (ids.size == 1) "Message restored" else "${ids.size} messages restored")
                }
            }
        }
    }
}
