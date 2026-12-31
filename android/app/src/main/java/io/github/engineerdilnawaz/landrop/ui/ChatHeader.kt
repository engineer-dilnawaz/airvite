package io.github.engineerdilnawaz.landrop.ui

import androidx.lifecycle.compose.collectAsStateWithLifecycle

import androidx.compose.ui.graphics.graphicsLayer
import io.github.engineerdilnawaz.landrop.core.Group
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.github.engineerdilnawaz.landrop.core.LOUNGE_CHAT_ID
import io.github.engineerdilnawaz.landrop.core.Message
import io.github.engineerdilnawaz.landrop.core.Paired
import androidx.compose.runtime.MutableState

/**
 * What the chat's header (ChatHeader) reads, changes and does, handed down from ChatScreen as it is: its state stays
 * remembered there, so picking and searching start and end exactly as they did.
 */
internal class ChatHeaderState(
    val node: io.github.engineerdilnawaz.landrop.core.Node,
    val chatId: String,
    val go: Go,
    val name: String,
    val lounge: Boolean,
    val mine: Boolean,
    val many: Boolean,
    val inGroup: Boolean,
    val unpaired: Boolean,
    val device: io.github.engineerdilnawaz.landrop.core.PairedDevice?,
    val deviceId: String,
    val heard: Map<String, io.github.engineerdilnawaz.landrop.core.Seen>,
    val offline: Map<String, io.github.engineerdilnawaz.landrop.core.Offline>,
    val typing: Map<String, io.github.engineerdilnawaz.landrop.core.Paired.Typist>,
    val group: io.github.engineerdilnawaz.landrop.core.Group?,
    val groupLine: String,
    val pinnedIds: List<String>,
    /** What the pages hold (see Loaded): read only while messages are picked. */
    val loaded: androidx.compose.runtime.State<Loaded>,
    /** How many match the search, up to SEARCH_CAP; null while it's being looked for. */
    val matchCount: Int?,
    val stepMatch: (older: Boolean) -> Unit,
    picked: MutableState<Set<String>>,
    copying: MutableState<Boolean>,
    forward: MutableState<Boolean>,
    actions: MutableState<Boolean>,
    searching: MutableState<Boolean>,
    typed: MutableState<String>,
    search: MutableState<String>,
    match: androidx.compose.runtime.MutableIntState,
    groupInfo: MutableState<Boolean>,
    menu: MutableState<Boolean>,
    val calm: () -> Unit,
    val togglePinMessage: (String) -> Unit,
    /** Call them; null when this chat can't call (only a 1:1 chat with a paired phone that takes calls can). */
    val onCall: (() -> Unit)? = null,
) {
    var picked by picked
    var copying by copying
    var forward by forward
    var actions by actions
    var searching by searching
    var typed by typed
    var search by search
    var match by match
    var groupInfo by groupInfo
    var menu by menu
}

/** The chat's header: the picking bar while messages are picked, the search bar while searching, else the chat's own bar. */
@Composable
internal fun ChatHeaderState.ChatHeader() {
    val hosted = io.github.engineerdilnawaz.landrop.core.isGuestChat(chatId)
    val hostedOnline = hosted && chatId.removePrefix("guest:") in node.guests.live.collectAsStateWithLifecycle().value
    when {
        picked.isNotEmpty() -> PickingBar(
            count = picked.size,
            pinned = picked.size == 1 && picked.first() in pinnedIds,
            onCancel = { picked = emptySet() },
            onPin = if (picked.size == 1) ({ togglePinMessage(picked.first()); picked = emptySet() }) else null,
            onCopy = if (loaded.value.messages.any { it.id in picked && !it.text.isNullOrEmpty() }) ({ calm(); copying = true }) else null,
            onForward = { calm(); forward = true },
            onMore = { calm(); actions = true },
        )
        searching -> SearchBar(
            typed, { typed = it; if (it.trim() != search) { search = ""; match = 0 } },
            searched = search.isNotBlank(),
            onSearch = { calm(); match = 0; search = typed.trim() },
            status = when (val n = matchCount) {
                null -> null
                0 -> "No results"
                else -> "${(match + 1).grouped()} of " + if (n >= io.github.engineerdilnawaz.landrop.core.SEARCH_CAP) "${(io.github.engineerdilnawaz.landrop.core.SEARCH_CAP - 1).grouped()}+" else n.grouped()
            },
            // Past the count's cap, on until a step finds none older (then the count is known).
            canOlder = matchCount?.let { it >= io.github.engineerdilnawaz.landrop.core.SEARCH_CAP || match < it - 1 } == true, canNewer = match > 0,
            onOlder = { calm(); stepMatch(true) }, onNewer = { calm(); stepMatch(false) },
            onClose = { calm(); searching = false; search = ""; typed = "" },
        )
        else -> ChatBar(
            name = name, seed = if (lounge) LOUNGE_CHAT_ID else device?.face ?: deviceId, deviceId = deviceId,
            here = !many && (if (hosted) hostedOnline else heard.containsKey(deviceId)), unpaired = unpaired, lounge = lounge, self = if (mine) node else null,
            groupIcon = if (inGroup) group?.icon ?: GROUP_ICONS[0].id else null,
            status = when {
                // However many are here, the Lounge is the whole Wi-Fi, so that's what it says.
                lounge -> "Everyone on this Wi-Fi"
                mine -> "Message yourself"
                inGroup -> typing[chatId]?.let { t -> t.who?.let { if (t.recording) "$it is recording audio…" else "$it is typing…" } } ?: groupLine
                hosted -> if (hostedOnline) "online · guest in a browser" else "guest in a browser · offline"
                chatId in typing -> if (typing[chatId]?.recording == true) "recording audio…" else typing[chatId]?.picked ?: "typing…"
                unpaired -> "Unpaired"
                heard.containsKey(deviceId) -> "online"
                else -> offlineStatus(offline[deviceId], device?.lastSeen)
            },
            typing = (!many || inGroup) && chatId in typing,
            onBack = { calm(); go.back() },
            // A guest's chat has no info page yet.
            onTitle = { calm(); if (inGroup) groupInfo = true else if (!hosted) go.files(chatId) },
            onCall = onCall?.let { call -> { calm(); call() } },
            onMore = { calm(); menu = true },
        )
    }
}

/** The header: back, who it is and whether they're here, call (a paired phone that takes calls) and the menu, which holds Search. */
@Composable
private fun ChatBar(name: String, seed: String, deviceId: String, here: Boolean, unpaired: Boolean, lounge: Boolean, self: io.github.engineerdilnawaz.landrop.core.Node?, groupIcon: String? = null, status: String?, typing: Boolean, onBack: () -> Unit, onTitle: () -> Unit, onCall: (() -> Unit)?, onMore: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().background(colors.panel).statusBarsPadding().height(64.dp).padding(start = 4.dp, end = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        IconButton(onClick = onBack) { Icon(Ico.Back, "Back", tint = colors.foreground) }
        Row(Modifier.weight(1f).clip(Squircle(14.dp)).clickable(onClick = onTitle).padding(vertical = 6.dp, horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            if (self != null) SelfAvatar(self, 40.dp) else if (lounge) LoungeMark(40.dp) else if (groupIcon != null) GroupIconArt(groupIcon, Modifier.size(40.dp)) else OnlineAvatar(name, seed, deviceId, here, 40.dp, away = !unpaired)
            Spacer(Modifier.width(12.dp))
            Column {
                Text(name, fontSize = 16.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground, maxLines = 1, overflow = TextOverflow.Ellipsis)
                // Too long to fit: it scrolls by slowly three times, then rests, so an idle chat draws nothing.
                if (status != null) Text(
                    status, Modifier.ticker(status),
                    fontSize = 13.sp, color = if (typing) colors.accent else colors.muted, maxLines = 1,
                )
            }
        }
        if (onCall != null) IconButton(onClick = onCall) { Icon(Ico.Call, "Voice call", tint = colors.foreground) }
        IconButton(onClick = onMore) { Icon(Ico.More, "Chat menu", tint = colors.foreground) }
    }
}

/** While picking: how many, pin when it's one, and the rest under ⋮. */
@Composable
private fun PickingBar(count: Int, pinned: Boolean, onCancel: () -> Unit, onPin: (() -> Unit)?, onCopy: (() -> Unit)?, onForward: () -> Unit, onMore: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().background(colors.panel).statusBarsPadding().height(64.dp).padding(horizontal = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        IconButton(onClick = onCancel) { Icon(Ico.Close, "Cancel selection", tint = colors.foreground) }
        Text("${count.grouped()} selected", Modifier.weight(1f).padding(start = 8.dp), fontSize = 17.sp, fontWeight = FontWeight.Medium, color = colors.foreground)
        if (onPin != null) IconButton(onClick = onPin) {
            Icon(Ico.Pin, if (pinned) "Unpin" else "Pin", tint = if (pinned) colors.accent else colors.foreground)
        }
        if (onCopy != null) IconButton(onClick = onCopy) { Icon(Ico.Copy, "Copy", tint = colors.foreground) }
        IconButton(onClick = onForward) { Icon(Ico.Forward, "Forward", tint = colors.foreground) }
        IconButton(onClick = onMore) { Icon(Ico.More, "More actions", tint = colors.foreground) }
    }
}

/** Search in this chat: the field, which match of how many, and steps to older and newer ones. */
@Composable
private fun SearchBar(
    value: String,
    onChange: (String) -> Unit,
    searched: Boolean,
    onSearch: () -> Unit,
    status: String?,
    canOlder: Boolean,
    canNewer: Boolean,
    onOlder: () -> Unit,
    onNewer: () -> Unit,
    onClose: () -> Unit,
) {
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { focus.requestFocus() }
    Row(
        Modifier.fillMaxWidth().background(colors.panel).statusBarsPadding().height(64.dp).padding(start = 4.dp, end = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        IconButton(onClick = onClose) { Icon(Ico.Back, "Close search", tint = colors.foreground) }
        Box(Modifier.weight(1f).height(40.dp).clip(Squircle(16.dp)).background(colors.field).padding(horizontal = 12.dp), contentAlignment = Alignment.CenterStart) {
            if (value.isEmpty()) Text("Search this chat", color = colors.muted, fontSize = 15.sp)
            BasicTextField(
                value, onChange, Modifier.fillMaxWidth().focusRequester(focus), singleLine = true, cursorBrush = SolidColor(colors.accent),
                textStyle = MaterialTheme.typography.bodyLarge.copy(color = colors.foreground, fontSize = 15.sp),
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                keyboardActions = KeyboardActions(onSearch = { if (value.isNotBlank()) onSearch() }),
            )
        }
        // Typing changes nothing on screen; Search finds the matches, then the arrows step through them.
        if (!searched) {
            Spacer(Modifier.width(8.dp))
            val can = value.isNotBlank()
            // Round like the send button, and it wakes the same way as you type.
            val awake by androidx.compose.animation.core.animateFloatAsState(if (can) 1f else 0f, tween(180), label = "search")
            Box(
                Modifier.size(40.dp).graphicsLayer { alpha = 0.4f + 0.6f * awake; scaleX = 0.92f + 0.08f * awake; scaleY = scaleX }
                    .clip(CircleShape).background(colors.accentFill).clickable(enabled = can, onClick = onSearch),
                contentAlignment = Alignment.Center,
            ) { Icon(Ico.Search, "Search", Modifier.size(20.dp), tint = Color.White) }
        } else {
            if (status != null) Text(status, Modifier.padding(start = 10.dp), fontSize = 13.sp, color = colors.muted)
            IconButton(onClick = onOlder, enabled = canOlder) { Icon(Ico.ArrowUp, "Older match", tint = if (canOlder) colors.foreground else colors.muted.copy(alpha = 0.4f)) }
            IconButton(onClick = onNewer, enabled = canNewer) { Icon(Ico.ArrowDown, "Newer match", tint = if (canNewer) colors.foreground else colors.muted.copy(alpha = 0.4f)) }
        }
    }
}
