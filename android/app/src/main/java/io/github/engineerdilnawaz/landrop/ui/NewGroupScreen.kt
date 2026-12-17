package io.github.engineerdilnawaz.landrop.ui

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.togetherWith
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.github.engineerdilnawaz.landrop.core.PairedDevice

private const val MAX_GROUP_NAME = 64

/**
 * A new group, full screen, in the laptops' two steps: pick its devices (only they see what's shared there), then give
 * it an icon and a name with a preview. Who you've picked rides along the top, a tap to take one out. Created, it's
 * kept here and told to each device picked (see core/Groups.kt).
 */
@Composable
fun NewGroupScreen(
    devices: List<PairedDevice>, online: Set<String>, onFindDevices: () -> Unit, onDismiss: () -> Unit,
    /** Devices that refused a group before (laptops can't join phone groups yet): shown, but not picked. */
    cantJoin: Set<String> = emptySet(),
    onCreate: (name: String, icon: String, members: List<PairedDevice>) -> Unit,
) {
    var details by rememberSaveable { mutableStateOf(false) }
    BackHandler { if (details) details = false else onDismiss() }
    var name by rememberSaveable { mutableStateOf("") }
    var chosenIcon by rememberSaveable { mutableStateOf<String?>(null) }
    var q by rememberSaveable { mutableStateOf("") }
    val picked = remember { mutableStateListOf<String>() }
    // A second tap while the screen closes would make the group twice.
    var made by remember { mutableStateOf(false) }
    // Online first, then by name; the search narrows by name.
    val sorted = remember(devices, online) { devices.sortedWith(compareBy<PairedDevice> { it.id !in online }.thenBy { it.name.lowercase() }) }
    val shown = remember(sorted, q) { sorted.filter { q.isBlank() || it.name.contains(q.trim(), ignoreCase = true) } }
    val chosen = picked.mapNotNull { id -> devices.firstOrNull { it.id == id } }
    fun toggle(id: String) { if (id in picked) picked.remove(id) else picked.add(id) }
    // With no name typed, the group is named after who's in it; the icon follows the name until one is chosen.
    val fallback = fallbackGroupName(chosen.map { it.name })
    val finalName = name.trim().ifEmpty { fallback }
    val icon = chosenIcon ?: iconForName(finalName)?.id ?: GROUP_ICONS[0].id

    Column(Modifier.fillMaxSize().background(colors.panel).clickable(interactionSource = null, indication = null) {}.imePadding()) {
        if (!details) {
            Header(
                "New group",
                subtitle = if (picked.isEmpty()) "Pick who's in it. Only they see what's shared." else "${picked.size} of ${devices.size} picked",
                back = onDismiss,
            )

            // Who's in so far: faces that pop in as they're picked, each with a small cross to take it out.
            AnimatedVisibility(chosen.isNotEmpty(), enter = expandVertically() + fadeIn(), exit = shrinkVertically() + fadeOut()) {
                LazyRow(contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp)) {
                    items(chosen, key = { it.id }) { d ->
                        Column(
                            Modifier.animateItem().width(68.dp).clip(Squircle(14.dp)).clickable { picked.remove(d.id) }.padding(vertical = 4.dp),
                            horizontalAlignment = Alignment.CenterHorizontally,
                        ) {
                            Box {
                                Avatar(d.name, d.face ?: d.id, 48.dp, deviceId = d.id)
                                Box(
                                    Modifier.align(Alignment.BottomEnd).offset(x = 4.dp, y = 2.dp).size(20.dp).clip(CircleShape).background(colors.panel).padding(2.dp)
                                        .clip(CircleShape).background(colors.muted),
                                    contentAlignment = Alignment.Center,
                                ) { Icon(Ico.Close, "Take out ${d.name}", Modifier.size(11.dp), tint = colors.panel) }
                            }
                            Spacer(Modifier.height(4.dp))
                            Text(d.name, fontSize = 11.5.sp, color = colors.muted, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(horizontal = 2.dp))
                        }
                    }
                }
            }

            if (devices.size > 6) SearchField(q, { q = it }, "Search devices", Modifier.padding(start = 16.dp, end = 16.dp, top = 4.dp, bottom = 4.dp))
            LazyColumn(Modifier.weight(1f), contentPadding = PaddingValues(vertical = 4.dp)) {
                when {
                    devices.isEmpty() -> item { EmptyState(EmptyKind.Devices, "No other devices yet", "Pair one with the QR code first, then make a group with it.", "Find devices", onFindDevices) }
                    shown.isEmpty() -> item { EmptyState(EmptyKind.Search, "No one called “${q.trim()}”", "Try another name.") }
                    else -> shown.forEachIndexed { i, d ->
                        val here = d.id in online
                        if (i == 0 || (shown[i - 1].id in online) != here) item(key = "label-$here") {
                            Text(
                                if (here) "ONLINE NOW" else "AWAY", Modifier.padding(start = 20.dp, end = 20.dp, top = 12.dp, bottom = 6.dp),
                                fontSize = 12.sp, fontWeight = FontWeight.SemiBold, letterSpacing = 0.8.sp, color = colors.muted,
                            )
                        }
                        item(key = d.id) { MemberRow(d, here, d.id in picked, d.id in cantJoin) { toggle(d.id) } }
                    }
                }
            }

            if (devices.isNotEmpty()) {
                Box(Modifier.fillMaxWidth().background(colors.panel).padding(horizontal = 16.dp, vertical = 12.dp).navigationBarsPadding()) {
                    FilledAction("Next", Modifier.fillMaxWidth(), enabled = picked.isNotEmpty()) { details = true }
                }
            }
        } else {
            Header("Name and icon", back = { details = false })
            Column(Modifier.weight(1f).verticalScroll(rememberScrollState())) {
                // The group as it will look: its icon, popping when it changes, beside its name.
                Row(Modifier.padding(horizontal = 16.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                    AnimatedContent(icon, transitionSpec = { scaleIn(initialScale = 0.8f) + fadeIn() togetherWith fadeOut() }, label = "icon") {
                        GroupIconArt(it, Modifier.size(84.dp))
                    }
                    Spacer(Modifier.width(14.dp))
                    Column(Modifier.weight(1f)) {
                        SettingsField(name, { name = it.take(MAX_GROUP_NAME) }, fallback)
                        Text(
                            "You and " + if (chosen.size == 1) chosen[0].name else "${chosen.size} devices",
                            Modifier.padding(start = 4.dp, top = 6.dp), fontSize = 13.sp, color = colors.muted, maxLines = 1, overflow = TextOverflow.Ellipsis,
                        )
                    }
                }
                GroupLabel(if (chosenIcon == null && iconForName(finalName) != null) "Icon · suggested from the name" else "Icon")
                Column(Modifier.padding(horizontal = 12.dp)) {
                    for (row in GROUP_ICONS.chunked(5)) {
                        Row(Modifier.fillMaxWidth()) {
                            for (g in row) {
                                val on = g.id == icon
                                Column(
                                    Modifier.weight(1f).clip(Squircle(16.dp)).background(if (on) colors.chipOn else Color.Transparent)
                                        .clickable { chosenIcon = g.id }.padding(vertical = 8.dp),
                                    horizontalAlignment = Alignment.CenterHorizontally,
                                ) {
                                    GroupIconArt(g.id, Modifier.size(52.dp))
                                    Spacer(Modifier.height(4.dp))
                                    Text(g.label, fontSize = 11.5.sp, color = if (on) colors.chipOnInk else colors.muted, maxLines = 1)
                                }
                            }
                            repeat(5 - row.size) { Spacer(Modifier.weight(1f)) }
                        }
                    }
                }
                Spacer(Modifier.height(8.dp))
            }
            Box(Modifier.fillMaxWidth().background(colors.panel).padding(horizontal = 16.dp, vertical = 12.dp).navigationBarsPadding()) {
                FilledAction("Create group", Modifier.fillMaxWidth(), enabled = !made) { made = true; onCreate(finalName, icon, chosen) }
            }
        }
    }
}

/** "Sam and you", "Sam, Alex and you", "Sam, Alex and 3 more", as the laptops name an unnamed group. */
private fun fallbackGroupName(names: List<String>): String {
    val short = names.map { it.split(' ', '·').first() }
    return when {
        names.size > 2 -> "${short[0]}, ${short[1]} and ${names.size - 2} more"
        short.isNotEmpty() -> short.joinToString(", ") + " and you"
        else -> "New group"
    }.take(MAX_GROUP_NAME)
}

/** A device to pick: its face, name and when it was last here, and a round tick that fills when it's in. */
@Composable
private fun MemberRow(d: PairedDevice, online: Boolean, on: Boolean, cantJoin: Boolean = false, onClick: () -> Unit) {
    val fill by animateColorAsState(if (on) colors.accentFill else colors.muted.copy(alpha = 0.25f), label = "pick")
    val tick by animateFloatAsState(if (on) 1f else 0f, label = "tick")
    Row(
        Modifier.fillMaxWidth().clickable(enabled = !cantJoin, onClick = onClick).alpha(if (cantJoin) 0.5f else 1f).padding(horizontal = 16.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Avatar(d.name, d.face ?: d.id, 48.dp, deviceId = d.id)
        Spacer(Modifier.width(14.dp))
        Column(Modifier.weight(1f)) {
            Text(d.name, fontSize = 16.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(if (cantJoin) "Can't join groups yet" else if (d.unpaired) "Unpaired" else lastSeen(online, d.lastSeen), fontSize = 13.5.sp, color = colors.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        Spacer(Modifier.width(12.dp))
        Box(Modifier.size(26.dp).clip(CircleShape).background(fill), contentAlignment = Alignment.Center) {
            Icon(Ico.Tick, null, Modifier.size(16.dp).graphicsLayer { scaleX = tick; scaleY = tick; alpha = tick }, tint = Color.White)
        }
    }
}
