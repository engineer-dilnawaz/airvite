package io.github.engineerdilnawaz.landrop.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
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
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.engineerdilnawaz.landrop.core.Groups
import io.github.engineerdilnawaz.landrop.core.Node
import io.github.engineerdilnawaz.landrop.core.PairedDevice

/** One member as group info lists them: this phone's own pairing with them, if any, and whether they can join. */
private data class Member(val id: String, val name: String, val device: PairedDevice?, val cant: Boolean)

/**
 * A group's info, full screen over its chat, like the laptops' group info: its icon and name, who's in it, and Rename,
 * Add devices, Media and files and Leave. Members this phone isn't paired with are listed as such: what's said here
 * doesn't reach them from this phone, nor theirs this phone.
 */
@Composable
fun GroupInfoScreen(node: Node, groupId: String, onFiles: () -> Unit, onOpenChat: (String) -> Unit, onLeft: () -> Unit, onDismiss: () -> Unit) {
    BackHandler(onBack = onDismiss)
    val toaster = LocalToaster.current
    val selfId = remember { node.store.identity.id }
    val selfName = query(node, "You") { node.store.name() ?: "You" }
    val group = query(node, null, groupId) { node.store.group(groupId) }
    // Only in a group whose id came from this phone's key: one made before then has nobody who can remove anyone.
    val canRemove = query(node, false, groupId) { node.paired.canRemoveFrom(groupId) }
    val members = query(node, emptyList(), groupId) {
        val g = node.store.group(groupId) ?: return@query emptyList()
        g.members.filter { it != selfId }.map { id ->
            val d = node.store.byId(id)
            Member(id, Groups.nameOf(g, id, node.store::byId), d, d != null && node.paired.cantDoGroups(id))
        }.sortedWith(compareBy<Member> { it.device == null }.thenBy { it.name.lowercase() })
    }
    val addable = query(node, emptyList(), groupId) {
        val g = node.store.group(groupId)
        node.store.paired().filter { !it.unpaired && g?.has(it.id) == false }
    }
    val heard by node.peers.here.collectAsStateWithLifecycle()
    var renaming by remember { mutableStateOf(false) }
    var adding by remember { mutableStateOf(false) }
    var leaving by remember { mutableStateOf(false) }
    // The member whose removal is being confirmed: only the group's creator removes anyone.
    var removing by remember { mutableStateOf<Member?>(null) }
    var choosingIcon by remember { mutableStateOf(false) }
    val name = group?.name.orEmpty()

    Column(Modifier.fillMaxSize().background(colors.panel).clickable(interactionSource = null, indication = null) {}) {
        Header("Group info", back = onDismiss)
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).navigationBarsPadding()) {
            // One left can still look, but changes nothing.
            val member = group?.has(selfId) == true
            val creator = member && group?.createdBy == selfId && canRemove
            Column(Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 12.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                // Tapped, its icons open under it to pick another, as on the laptops; the pen says it can be changed.
                Box(Modifier.clip(CircleShape).clickable(enabled = member, onClickLabel = "Change the group's icon") { choosingIcon = !choosingIcon }) {
                    GroupIconArt(group?.icon, Modifier.size(96.dp))
                    if (member) Box(
                        Modifier.align(Alignment.BottomEnd).size(32.dp).clip(CircleShape).background(colors.panel).padding(3.dp)
                            .clip(CircleShape).background(colors.accentFill),
                        contentAlignment = Alignment.Center,
                    ) { Icon(Ico.Edit, null, Modifier.size(14.dp), tint = Color.White) }
                }
                androidx.compose.animation.AnimatedVisibility(choosingIcon && member) {
                    Column {
                        Spacer(Modifier.height(16.dp))
                        GroupIconGrid(group?.icon) { id ->
                            choosingIcon = false
                            node.paired.updateGroup(groupId, icon = id)
                        }
                    }
                }
                Spacer(Modifier.height(12.dp))
                Text(name, fontSize = 22.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground, textAlign = TextAlign.Center, maxLines = 2, overflow = TextOverflow.Ellipsis)
                Spacer(Modifier.height(2.dp))
                Text("Group · ${(members.size + 1).grouped()} devices", fontSize = 14.sp, color = colors.muted)
            }
            if (member) SheetItem("Rename", Ico.Edit) { renaming = true }
            if (member) SheetItem("Add devices", Ico.Add) { adding = true }
            SheetItem("Media and files", Ico.Gallery, onClick = onFiles)

            GroupLabel("${(members.size + 1).grouped()} MEMBERS", Modifier.padding(top = 16.dp))
            MemberRow(selfName, selfId, selfId, "You", onClick = null, selfAvatar = node)
            for (m in members) {
                val status = when {
                    m.device == null -> "Not paired with this phone"
                    m.device.unpaired -> "Unpaired"
                    m.cant -> "Can't join groups yet"
                    else -> lastSeen(heard.containsKey(m.id), m.device.lastSeen)
                }
                MemberRow(
                    m.name, m.device?.face ?: m.id, m.id, status, onClick = m.device?.takeIf { !it.unpaired }?.let { d -> { onOpenChat(d.id) } },
                    trailing = if (creator) ({ TextAction("Remove", color = colors.danger) { removing = m } }) else null,
                )
            }
            // Said plainly, so no one thinks a message reached someone it can't: each two members talk over their own pairing.
            if (members.any { it.device == null || it.device.unpaired || it.cant }) Text(
                "What's said here goes from each device to the others it's paired with, sealed for each. Members not paired with this phone don't get your messages from it, nor you theirs; a laptop or an older AirVite can't join groups yet.",
                Modifier.padding(horizontal = 24.dp, vertical = 8.dp), fontSize = 13.sp, lineHeight = 18.sp, color = colors.muted,
            )
            Spacer(Modifier.height(12.dp))
            if (member) SheetItem("Leave group", Ico.LinkOff, danger = true) { leaving = true }
            Spacer(Modifier.height(24.dp))
        }
    }

    if (renaming) {
        var text by remember { mutableStateOf(name) }
        Sheet({ renaming = false }, "Rename group") {
            SettingsField(text, { text = it.take(Groups.MAX_NAME) }, name, Modifier.padding(horizontal = 16.dp), max = Groups.MAX_NAME)
            Spacer(Modifier.height(12.dp))
            SheetButtons("Save", enabled = text.isNotBlank(), onCancel = { renaming = false }) {
                renaming = false
                node.paired.updateGroup(groupId, name = text)
            }
        }
    }
    if (adding) Sheet({ adding = false }, "Add devices", "They see what's said from now on, not before.") {
        if (addable.isEmpty()) Text(
            "Every device paired with this phone is in this group already.",
            Modifier.padding(horizontal = 24.dp, vertical = 12.dp), fontSize = 14.sp, color = colors.muted,
        )
        for (d in addable) MemberRow(d.name, d.face ?: d.id, d.id, lastSeen(heard.containsKey(d.id), d.lastSeen), onClick = {
            adding = false
            node.paired.addToGroup(groupId, listOf(d))
            toaster.show("Added ${d.name}")
        })
        Spacer(Modifier.height(12.dp))
    }
    removing?.let { m ->
        ChatConfirmSheet(
            "Remove ${m.name}?", "They stop getting this group's messages and files. What was said stays on their device until they delete it.", "Remove",
            onDismiss = { removing = null },
        ) { node.paired.removeFromGroup(groupId, m.id) }
    }
    if (leaving) ChatConfirmSheet(
        "Leave $name?", "You stop sending and getting its messages. What was said stays on this phone until you delete it.", "Leave",
        onDismiss = { leaving = false },
    ) {
        node.paired.leaveGroup(groupId)
        onLeft()
    }
}

/** A member: face, name and how they're doing; a tap opens your own chat with them, when there is one. */
@Composable
fun MemberRow(name: String, seed: String, deviceId: String, status: String, onClick: (() -> Unit)?, selfAvatar: Node? = null, trailing: (@Composable () -> Unit)? = null) {
    Row(
        Modifier.fillMaxWidth().then(if (onClick != null) Modifier.clickable(onClick = onClick) else Modifier).padding(horizontal = 16.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (selfAvatar != null) SelfAvatar(selfAvatar, 44.dp) else Avatar(name, seed, 44.dp, deviceId = deviceId)
        Spacer(Modifier.width(14.dp))
        Column(Modifier.weight(1f)) {
            Text(name, fontSize = 15.5.sp, fontWeight = FontWeight.Medium, color = colors.foreground, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(status, fontSize = 13.sp, color = colors.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        trailing?.invoke()
    }
}
