package io.github.engineerdilnawaz.landrop.ui

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.foundation.layout.navigationBarsPadding
import android.Manifest
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.Preview
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.LocalLifecycleOwner
import io.github.engineerdilnawaz.landrop.core.decodeQr
import io.github.engineerdilnawaz.landrop.core.landropAddress
import java.util.concurrent.Executors
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Intent
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.geometry.Size
import com.google.zxing.BarcodeFormat
import com.google.zxing.EncodeHintType
import com.google.zxing.qrcode.QRCodeWriter
import com.google.zxing.qrcode.decoder.ErrorCorrectionLevel
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.foundation.lazy.itemsIndexed
import io.github.engineerdilnawaz.landrop.core.Seen
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.engineerdilnawaz.landrop.R
import io.github.engineerdilnawaz.landrop.core.Bluetooth
import io.github.engineerdilnawaz.landrop.core.Node
import io.github.engineerdilnawaz.landrop.core.PairView
import io.github.engineerdilnawaz.landrop.core.PeerError
import io.github.engineerdilnawaz.landrop.core.pairChatId
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * Devices, in one list: online first (paired ones to chat with, and LANDrops on this Wi-Fi to pair with, tagged "not on
 * AirVite"), then offline, with how this phone shows to them and a way in by link when they can't see each other.
 */
@Composable
fun DevicesScreen(node: Node, incoming: List<PairView>, go: Go, modifier: Modifier) {
    val toaster = LocalToaster.current
    val heard by node.peers.here.collectAsStateWithLifecycle()
    val offline by node.peers.offline.collectAsStateWithLifecycle()
    // One removed from the list is left out until the two pair again; meanwhile it can show under Nearby to pair with.
    var search by rememberSaveable { mutableStateOf("") }
    val q = search.trim()
    val all = query(node, emptyList()) { node.store.paired() }.filterNot { it.removed }
    val pairedIds = all.map { it.id }.toSet()
    val paired = all.filter { nameMatches(it.name, q) }
    // Online, paired or not, as one group by name (then id, so equal names never swap). Built once per change of who's
    // here, the search or the paired list, not on every frame; presence itself already waits out a missed beat
    // (PEER_GRACE_MS), so rows don't hop between Online and Offline.
    val nearby = remember(heard, all, q) { heard.values.filter { it.id !in pairedIds && nameMatches(it.name, q) } }
    // Each a paired device (PairedDevice) or one not on AirVite yet (Seen).
    val online: List<Any> = remember(heard, all, q) {
        (paired.filter { heard.containsKey(it.id) } + nearby).sortedWith(compareBy({ listedName(it).lowercase() }, { listedId(it) }))
    }
    val gone = paired.filter { !heard.containsKey(it.id) }.sortedByDescending { it.lastSeen ?: 0L }
    // Not seen for days: folded away at the foot, so the ones in use stay in view.
    val lately = System.currentTimeMillis() - NOT_SEEN_LATELY_MS
    val away = gone.filter { (it.lastSeen ?: it.pairedAt) >= lately }
    val old = gone - away.toSet()
    var showOld by rememberSaveable { mutableStateOf(false) }
    var removing by remember { mutableStateOf<io.github.engineerdilnawaz.landrop.core.PairedDevice?>(null) }
    var joining by remember { mutableStateOf(false) }
    // The + at the top: the ways to reach someone who isn't found by itself (a guest invite, a link); Scan sits beside it.
    var connecting by remember { mutableStateOf(false) }
    // Guests this phone hosts in a browser (core/Guests.kt), online while their socket is open.
    var inviting by remember { mutableStateOf(false) }
    val restore = rememberRestore(node)
    val restoring by node.restoreRunning.collectAsStateWithLifecycle()
    val liveGuests by node.guests.live.collectAsStateWithLifecycle()
    val hosted = query(node, emptyList()) { node.guests.list() }.filter { nameMatches(it.name, q) }
        .sortedWith(compareByDescending<io.github.engineerdilnawaz.landrop.core.HostedGuest> { it.id in liveGuests }.thenByDescending { it.lastSeen })

    fun pair(deviceId: String) {
        node.scope.launch {
            try {
                node.pairing.start(deviceId)
            } catch (e: PeerError) {
                // As on the laptops: said in the toast, not left in the list.
                toaster.show(e.message ?: "Couldn't connect", alert = true)
            }
        }
    }

    // No one at all yet: nothing to search, so the search field waits until there is.
    val nobody = all.isEmpty() && heard.values.none { it.id !in pairedIds } && query(node, emptyList()) { node.guests.list() }.isEmpty()
    Box(modifier.fillMaxSize()) {
    Column(Modifier.fillMaxSize().background(colors.panel)) {
        NetworkHeader(node) {
            IconButton(onClick = { connecting = true }) { Icon(Ico.Add, "Connect a device", tint = colors.foreground) }
            IconButton(onClick = go::connect) { Icon(Ico.Scan, "Scan a QR code", tint = colors.foreground) }
        }
        // The search stays put; the list scrolls under it.
        HidingBarList(Modifier.weight(1f), sticky = true, bar = {
            if (!nobody || q.isNotEmpty()) SearchField(search, { search = it }, "Search devices", Modifier.padding(horizontal = 16.dp).padding(bottom = 8.dp))
        }) {
            val list = androidx.compose.foundation.lazy.rememberLazyListState()
            ToTopOnRetap(go, Tab.Devices) { list.animateScrollToItem(0) }
            // Pulled down, in either tab: looks for devices again, turning at least a moment so it's seen to.
            var refreshing by remember { mutableStateOf(false) }
            val pull = androidx.compose.material3.pulltorefresh.rememberPullToRefreshState()
            // Pulled far enough to look again: a tick as it catches, before letting go.
            val pullHaptics = androidx.compose.ui.platform.LocalHapticFeedback.current
            LaunchedEffect(pull) {
                androidx.compose.runtime.snapshotFlow { pull.distanceFraction >= 1f }.collect { caught ->
                    if (caught && !refreshing) pullHaptics.performHapticFeedback(androidx.compose.ui.hapticfeedback.HapticFeedbackType.GestureThresholdActivate)
                }
            }
            val scope = androidx.compose.runtime.rememberCoroutineScope()
            // Opened from a notification: that request's card, or that device's row brought into view and flashed.
            var lit by remember { mutableStateOf<String?>(null) }
            LaunchedEffect(go.landing, q, all, heard) {
                val l = go.landing
                if (l is Landing.Request) {
                    go.landing = null
                    scope.launch { list.animateScrollToItem(incoming.indexOfFirst { it.requestId == l.requestId }.coerceAtLeast(0)) }
                }
                if (l !is Landing.Device) return@LaunchedEffect
                // A search could hide it: cleared first, and this runs again on the whole list.
                if (q.isNotEmpty()) { search = ""; return@LaunchedEffect }
                // The request cards and the Bluetooth card come first.
                var index = incoming.size + 1
                val sections = listOf(online.map(::listedId), away.map { it.id }, old.map { it.id })
                if (sections.any { l.id in it }) {
                    if (l.id in old.map { it.id }) showOld = true
                    for (group in sections) {
                        if (group.isEmpty()) continue
                        index++ // its label
                        val at = group.indexOf(l.id)
                        if (at >= 0) { index += at; break }
                        index += group.size
                    }
                } else return@LaunchedEffect // not listed yet: tried again as devices load, until it's dropped below
                go.landing = null
                // Not tied to this effect, which starts over whenever a device comes or goes.
                scope.launch {
                    // The rows are laid out before scrolling to one of them.
                    kotlinx.coroutines.withTimeoutOrNull(1_000) { androidx.compose.runtime.snapshotFlow { list.layoutInfo.totalItemsCount }.first { it > index } }
                    list.animateScrollToItem(index)
                    lit = null
                    lit = l.id
                }
            }
            // A device that never shows up isn't waited for: Devices just stays as it opened.
            LaunchedEffect(go.landing) {
                val l = go.landing as? Landing.Device ?: return@LaunchedEffect
                kotlinx.coroutines.delay(3_000)
                if (go.landing == l) go.landing = null
            }
            androidx.compose.material3.pulltorefresh.PullToRefreshBox(
                refreshing,
                onRefresh = {
                    refreshing = true
                    scope.launch {
                        val started = System.currentTimeMillis()
                        runCatching { node.lookAgain() }
                        kotlinx.coroutines.delay((800 - (System.currentTimeMillis() - started)).coerceAtLeast(0))
                        refreshing = false
                    }
                },
                Modifier.fillMaxSize(),
                state = pull,
                indicator = {
                    // Flat: no shadow under the circle.
                    androidx.compose.material3.pulltorefresh.PullToRefreshDefaults.IndicatorBox(
                        state = pull, isRefreshing = refreshing, modifier = Modifier.align(Alignment.TopCenter),
                        containerColor = colors.bar, elevation = 0.dp,
                    ) {
                        if (refreshing) androidx.compose.material3.CircularProgressIndicator(Modifier.size(22.dp), color = colors.accent, strokeWidth = 2.5.dp)
                        else androidx.compose.material3.CircularProgressIndicator(
                            progress = { pull.distanceFraction }, modifier = Modifier.size(22.dp), color = colors.accent, strokeWidth = 2.5.dp,
                        )
                    }
                },
            ) {
            // Room under the last row for the Share files & text button too.
            LazyColumn(Modifier.fillMaxSize(), state = list, contentPadding = PaddingValues(bottom = BarSpace + 64.dp)) {
                items(incoming, key = { it.requestId }) { IncomingCard(node, it) }
                item(key = "bluetooth") { BluetoothCard(node) }
                if (q.isNotEmpty() && paired.isEmpty() && nearby.isEmpty() && hosted.isEmpty()) item(key = "none") {
                    EmptyState(EmptyKind.Search, "No devices found", "Nothing matches “$q”. Try a different name.")
                } else if (paired.isEmpty() && nearby.isEmpty() && hosted.isEmpty() && q.isEmpty()) item(key = "looking") { Looking { inviting = true } }
                for ((title, group) in listOf<Pair<String, List<Any>>>("Online" to online, "Offline" to away, "Not seen lately" to old)) {
                    if (group.isEmpty()) continue
                    val folded = group === old
                    item(key = title) {
                        if (folded && q.isEmpty()) FoldLabel(title, group.size, showOld) { showOld = !showOld } else GroupLabel(title, group.size)
                    }
                    // Paired devices offline that were here lately: one tap finds them again and sends what's waiting.
                    if (group === away && away.any { !it.unpaired }) item(key = "restore") {
                        Row(Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                            Text("Not connecting?", Modifier.weight(1f), color = colors.muted, fontSize = 14.sp)
                            ChipAction(if (restoring) "Restoring…" else "Restore connection") { if (!restoring) restore(null) }
                        }
                    }
                    // A search opens the fold, so what it found is in view.
                    if (folded && !showOld && q.isEmpty()) continue
                    itemsIndexed(group, key = { _, d -> if (d is Seen) "n" + d.id else "p" + listedId(d) }) { i, d ->
                        if (d is Seen) {
                            // On this Wi-Fi but not paired: Connect pairs with it.
                            DeviceRow(d.name, d.face ?: d.id, d.id, true, "Available", divider = i < group.lastIndex, lit = lit == d.id, tag = "not on AirVite") {
                                Box(Modifier.height(36.dp).clip(Pill).background(colors.accentFill).clickable { pair(d.id) }.padding(horizontal = 18.dp), contentAlignment = Alignment.Center) {
                                    Text("Connect", color = Color.White, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
                                }
                            }
                            return@itemsIndexed
                        }
                        if (d !is io.github.engineerdilnawaz.landrop.core.PairedDevice) return@itemsIndexed
                        val online = heard.containsKey(d.id)
                        DeviceRow(
                            d.name, d.face ?: d.id, d.id, online,
                            if (d.unpaired) "Unpaired" else if (online) "Online" else offlineStatus(offline[d.id], d.lastSeen).replaceFirstChar { it.uppercase() },
                            divider = i < group.lastIndex, away = !d.unpaired, lit = lit == d.id,
                            onClick = { go.chat(pairChatId(d.id)) },
                            onHold = { removing = d },
                        ) {
                            if (d.unpaired && online) ChipAction("Connect again") { pair(d.id) }
                            else RoundIcon(Ico.Chats, "Message ${d.name}") { go.chat(pairChatId(d.id)) }
                        }
                    }
                }
                if (hosted.isNotEmpty()) {
                    item(key = "guests") { GroupLabel("Guests", hosted.size) }
                    itemsIndexed(hosted, key = { _, g -> "h" + g.id }) { i, g ->
                        val chatId = io.github.engineerdilnawaz.landrop.core.guestChatId(g.id)
                        val online = g.id in liveGuests
                        DeviceRow(
                            g.name, g.id, g.id, online,
                            if (online) "Online · in a browser" else "In a browser · last seen ${lastHere(g.lastSeen)}",
                            divider = i < hosted.lastIndex, away = true,
                            onClick = { go.chat(chatId) },
                        ) { RoundIcon(Ico.Chats, "Message ${g.name}") { go.chat(chatId) } }
                    }
                }
            }
            }
        }
    }
    // Share link, the way to hand files and text to anyone here: always in reach, above the tab bar.
    ShareLinkButton(Modifier.align(Alignment.BottomEnd).navigationBarsPadding().padding(end = 16.dp, bottom = 92.dp), go::shares)
    }

    if (connecting) Sheet({ connecting = false }, "Connect") {
        SheetItem("Invite a guest", Ico.User, hint = "Chat with someone's phone browser, no app needed") { connecting = false; inviting = true }
        SheetItem("Join with a link", Ico.Link, hint = "Use the link under someone's QR code") { connecting = false; joining = true }
        SheetItem("Restore connection", Ico.Refresh, enabled = !restoring, hint = "Find your devices again and send what's waiting") { connecting = false; restore(null) }
    }

    if (joining) JoinSheet(node) { joining = false }
    if (inviting) InviteSheet(node) { inviting = false }
    removing?.let { d ->
        Sheet({ removing = null }, "Remove ${d.name}?", "It leaves this list and is unpaired. Your chat stays in Chats. To talk again, pair again.") {
            Column(Modifier.padding(horizontal = 24.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                BigButton("Remove", danger = true) { node.paired.remove(d.id); removing = null }
                BigButton("Cancel", secondary = true) { removing = null }
            }
        }
    }
}

/** A row of the online group: a paired device, or one on this Wi-Fi not on AirVite yet. */
private fun listedId(d: Any) = if (d is Seen) d.id else (d as io.github.engineerdilnawaz.landrop.core.PairedDevice).id
private fun listedName(d: Any) = if (d is Seen) d.name else (d as io.github.engineerdilnawaz.landrop.core.PairedDevice).name

/** Paired devices not heard from for this long go under Not seen lately, folded. */
private const val NOT_SEEN_LATELY_MS = 2 * 24 * 60 * 60_000L

/** A group's label that folds it away or opens it, with a chevron. */
@Composable
private fun FoldLabel(text: String, count: Int, open: Boolean, onClick: () -> Unit) {
    val turn by androidx.compose.animation.core.animateFloatAsState(if (open) 180f else 0f, label = "fold")
    Row(
        Modifier.fillMaxWidth().clickable(onClick = onClick).padding(start = 20.dp, end = 16.dp, top = 18.dp, bottom = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text("$text · ${count.grouped()}", Modifier.weight(1f), fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = colors.muted)
        Icon(Ico.ArrowDown, if (open) "Hide" else "Show", Modifier.size(18.dp).rotate(turn), tint = colors.muted)
    }
}


@Composable
private fun GroupLabel(text: String, count: Int) = Text(
    "$text · ${count.grouped()}", Modifier.fillMaxWidth().padding(start = 20.dp, top = 18.dp, bottom = 6.dp),
    fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = colors.muted,
)

/** A round field-coloured button with one icon, for a row's quick action. */
@Composable
private fun RoundIcon(icon: ImageVector, label: String, onClick: () -> Unit) {
    Box(Modifier.size(40.dp).clip(CircleShape).background(colors.field).clickable(onClick = onClick), contentAlignment = Alignment.Center) {
        Icon(icon, label, Modifier.size(20.dp), tint = colors.foreground)
    }
}

/** One device: its face with a green dot when it's here, its name, where it is, and one action on the right. */
@Composable
private fun DeviceRow(name: String, seed: String, deviceId: String, online: Boolean, status: String, divider: Boolean, away: Boolean = false, lit: Boolean = false, tag: String? = null, onClick: (() -> Unit)? = null, onHold: (() -> Unit)? = null, action: @Composable () -> Unit) {
    val haptics = androidx.compose.ui.platform.LocalHapticFeedback.current
    // Flashed and faded when a notification brings you to it, as a message jumped to in a chat is.
    val flash = remember { androidx.compose.animation.core.Animatable(0f) }
    LaunchedEffect(lit) { if (lit) { flash.snapTo(1f); flash.animateTo(0f, tween(1400)) } }
    Column {
        Row(
            Modifier.fillMaxWidth().background(colors.accent.copy(alpha = 0.18f * flash.value)).let {
                if (onClick != null) it.combinedClickable(
                    onLongClick = onHold?.let { hold -> { haptics.performHapticFeedback(androidx.compose.ui.hapticfeedback.HapticFeedbackType.LongPress); hold() } },
                    onClick = onClick,
                ) else it
            }.padding(start = 20.dp, end = 16.dp, top = 12.dp, bottom = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            OnlineAvatar(name, seed, deviceId, online, 52.dp, away = away)
            Spacer(Modifier.width(16.dp))
            Column(Modifier.weight(1f)) {
                Text(name, fontSize = 16.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Spacer(Modifier.height(2.dp))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(status, Modifier.weight(1f, fill = false), fontSize = 13.5.sp, color = if (online) colors.accent else colors.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    // A small flat tag after the status, muted on the field tone: 5.2:1 light, 4.9:1 dark.
                    if (tag != null) {
                        Spacer(Modifier.width(6.dp))
                        Text(tag, Modifier.clip(Pill).background(colors.field).padding(horizontal = 7.dp, vertical = 1.dp), fontSize = 12.sp, color = colors.muted, maxLines = 1)
                    }
                }
            }
            Spacer(Modifier.width(12.dp))
            action()
        }
        // A hairline from where the words start, between rows but not after a group's last.
        if (divider) Box(Modifier.fillMaxWidth().padding(start = 88.dp, end = 16.dp).height(1.dp).background(colors.divider))
    }
}

/**
 * A browser joining as a guest with only a fresh invite (its saved login lost), while this phone has past guests: is it
 * one of them? Shown over whatever screen is open. Only the owner's tap gives it a past guest's chat; "No, someone new"
 * lets it in as someone new. Closing this decides nothing: the guest waits, and the question stays in Chats and the
 * notification until it's answered.
 */
@Composable
fun GuestAskSheet(node: Node) {
    val asks by node.guests.asks.collectAsStateWithLifecycle()
    val ask = asks.firstOrNull { it.open } ?: return
    androidx.compose.runtime.key(ask.id) {
        Sheet({ node.guests.close(ask.id) }, "A guest is joining", "Is this someone you've chatted with before?") {
            androidx.compose.foundation.lazy.LazyColumn(Modifier.fillMaxWidth().heightIn(max = 380.dp)) {
                itemsIndexed(ask.past, key = { _, g -> g.id }) { i, g ->
                    DeviceRow(
                        g.name, g.id, g.id, false, "In a browser · last seen ${lastHere(g.lastSeen)}",
                        divider = i < ask.past.lastIndex, away = true, onClick = { node.guests.answer(ask.id, g.id) },
                    ) {}
                }
            }
            Row(Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 12.dp), horizontalArrangement = Arrangement.End) {
                FilledAction("No, someone new") { node.guests.answer(ask.id, null) }
            }
        }
    }
}

/**
 * The screen's title is the network this phone is on, so someone who can't see a device can tell at a glance whether
 * they're on the same one. The Wi-Fi's name needs the location permission (Android counts it as location), so it's
 * asked only when tapped.
 */
@Composable
private fun NetworkHeader(node: Node, actions: @Composable androidx.compose.foundation.layout.RowScope.() -> Unit) {
    val context = androidx.compose.ui.platform.LocalContext.current
    val state by node.net.state.collectAsStateWithLifecycle()
    fun allowed() = androidx.core.content.ContextCompat.checkSelfPermission(context, android.Manifest.permission.ACCESS_FINE_LOCATION) == android.content.pm.PackageManager.PERMISSION_GRANTED
    fun locationOn() = runCatching { androidx.core.location.LocationManagerCompat.isLocationEnabled(context.getSystemService(android.location.LocationManager::class.java)) }.getOrDefault(true)
    var granted by remember { mutableStateOf(allowed()) }
    var asked by remember { mutableStateOf(false) }
    // Back from Settings (Location turned on, or the permission allowed there): looked at again.
    var back by remember { mutableStateOf(0) }
    androidx.lifecycle.compose.LifecycleResumeEffect(Unit) { granted = allowed(); back++; onPauseOrDispose {} }
    val ask = androidx.activity.compose.rememberLauncherForActivityResult(androidx.activity.result.contract.ActivityResultContracts.RequestPermission()) { granted = it; asked = true }
    val hotspot = remember(state, back) { node.net.onHotspot() }
    val name = remember(state, granted, back) { if (granted) node.net.wifiName() else null }
    val (text, hint) = when {
        state == io.github.engineerdilnawaz.landrop.core.NetWatch.Net.Switching -> "Switching…" to null
        state == io.github.engineerdilnawaz.landrop.core.NetWatch.Net.Data -> "Mobile data" to null
        state != io.github.engineerdilnawaz.landrop.core.NetWatch.Net.Local -> "Not on Wi-Fi" to null
        hotspot -> "Your hotspot" to null
        name != null -> name to null
        !granted -> "Wi-Fi" to "Tap to show its name"
        !locationOn() -> "Wi-Fi" to "Turn on Location to show its name"
        else -> "Wi-Fi" to null
    }
    fun open(action: String, app: Boolean = false) = runCatching {
        context.startActivity(android.content.Intent(action).apply { if (app) data = android.net.Uri.fromParts("package", context.packageName, null) })
    }
    val onTap: (() -> Unit)? = when {
        hint == null -> null
        !granted -> {
            {
                val activity = context as? android.app.Activity
                // Turned down before for good: Android no longer asks, so the app's page in Settings is where it's allowed.
                if (asked && activity != null && !androidx.core.app.ActivityCompat.shouldShowRequestPermissionRationale(activity, android.Manifest.permission.ACCESS_FINE_LOCATION)) {
                    open(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS, app = true)
                } else runCatching { ask.launch(android.Manifest.permission.ACCESS_FINE_LOCATION) }
            }
        }
        else -> { { open(android.provider.Settings.ACTION_LOCATION_SOURCE_SETTINGS) } }
    }
    // As the app's Header, with the network's name for its title and a Wi-Fi mark before it.
    // A long name: a size smaller over two lines, never three; one that still doesn't fit gets a chevron for the whole name.
    var long by remember(text) { mutableStateOf(false) }
    var cut by remember(text) { mutableStateOf(false) }
    var whole by remember { mutableStateOf(false) }
    Row(
        Modifier.fillMaxWidth().background(colors.panel).statusBarsPadding().heightIn(min = 64.dp).padding(start = 16.dp, end = 8.dp, top = 6.dp, bottom = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Row(
            Modifier.weight(1f).clip(Squircle(12.dp)).let { if (onTap != null) it.clickable(onClick = onTap) else it },
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(if (state == io.github.engineerdilnawaz.landrop.core.NetWatch.Net.Data) Ico.Mobile else Ico.Wifi, null, Modifier.size(22.dp), tint = if (state == io.github.engineerdilnawaz.landrop.core.NetWatch.Net.Local) colors.chipOnInk else colors.muted)
            Spacer(Modifier.width(10.dp))
            Column(Modifier.weight(1f, fill = false)) {
                // The accent's ink, not the accent itself: at least 5.3:1 on the panel for every accent in both themes.
                val ink = if (state == io.github.engineerdilnawaz.landrop.core.NetWatch.Net.Local) colors.chipOnInk else colors.foreground
                Text(
                    text, fontSize = if (long) 17.sp else 22.sp, lineHeight = if (long) 21.sp else 28.sp, fontWeight = FontWeight.Bold, color = ink,
                    maxLines = if (long) 2 else 1, overflow = TextOverflow.Ellipsis,
                    onTextLayout = { if (it.hasVisualOverflow) { if (!long) long = true else cut = true } },
                )
                if (hint != null) Text(hint, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = colors.chipOnInk, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            if (cut) Box(Modifier.size(32.dp).clip(CircleShape).clickable { whole = true }, contentAlignment = Alignment.Center) {
                Icon(Ico.ArrowDown, "Show the whole name", Modifier.size(18.dp), tint = colors.muted)
            }
        }
        actions()
    }
    if (whole) Sheet({ whole = false }, "Wi-Fi network") {
        Text(text, Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 12.dp), fontSize = 17.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground)
    }
}

/** A dot with a ring that keeps spreading out of it, softly: something is live. */
@Composable
internal fun Pulse(size: androidx.compose.ui.unit.Dp) {
    val transition = rememberInfiniteTransition(label = "pulse")
    val p by transition.animateFloat(0f, 1f, infiniteRepeatable(tween(1800, easing = LinearEasing), RepeatMode.Restart), label = "ring")
    val accent = colors.accent
    Canvas(Modifier.size(size)) {
        val r = this.size.minDimension / 2
        drawCircle(accent.copy(alpha = 0.35f * (1f - p)), radius = r * (0.45f + 0.55f * p))
        drawCircle(accent, radius = r * 0.45f)
    }
}

/** An address that could be on this Wi-Fi: an IPv4 address or a host name, maybe with a port. */
private val addressPattern = Regex("^(https?://)?([a-zA-Z0-9-]+(\\.[a-zA-Z0-9-]+)*)(:\\d{1,5})?/?$")

/** Join a LANDrop by its link or address, for a Wi-Fi where devices can't find each other by themselves. */
@Composable
private fun JoinSheet(node: Node, close: () -> Unit) {
    var address by remember { mutableStateOf("") }
    var error by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val context = androidx.compose.ui.platform.LocalContext.current

    fun join() {
        val typed = address.trim()
        if (!addressPattern.matches(typed)) {
            error = "That isn’t an address on this Wi-Fi. It looks like 192.168.0.42 or http://192.168.0.42:4545."
            return
        }
        // What's wrong stays put while it checks: clearing it here would hide it and show it again on every Join.
        busy = true
        scope.launch {
            val id = withContext(Dispatchers.IO) { runCatching { node.addByAddress(typed) }.getOrNull() }
            busy = false
            // Only another device that answered closes the sheet; this phone answers its own link too.
            when (id) {
                null -> error = "No AirVite answered there. Check the address, that AirVite is open on that device, and that both are on the same Wi-Fi."
                node.store.identity.id -> error = "That’s this phone’s own link. Paste the other device’s."
                else -> close()
            }
        }
    }
    fun type(key: String) { if (!busy && address.length < 64) { address += key; error = null } }
    fun paste() {
        val clip = runCatching {
            context.getSystemService(android.content.ClipboardManager::class.java)?.primaryClip?.getItemAt(0)?.coerceToText(context)?.toString()
        }.getOrNull()?.trim()?.removePrefix("http://")?.take(64)
        // Only an address goes in; anything else copied is left out, and said so.
        if (clip.isNullOrEmpty()) error = "Nothing to paste. Copy the link under the other device’s QR code first."
        else if (!addressPattern.matches(clip) || clip.startsWith("https://")) error = "What’s copied isn’t an AirVite link. Copy the link under the other device’s QR code."
        else { address = clip; error = null }
    }

    Sheet(onDismiss = close, title = "Join with a link", subtitle = "On the other device, open AirVite’s QR code and copy the link under it, or read out the address.") {
        // LANDrop's own keypad types here, so the field takes no phone keyboard: just what it shows, and where the next key goes.
        val blink = rememberInfiniteTransition(label = "caret").animateFloat(1f, 0f, infiniteRepeatable(tween(530, easing = LinearEasing), RepeatMode.Reverse), label = "caret")
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 8.dp).height(52.dp).clip(Squircle(16.dp)).background(colors.field).padding(horizontal = 14.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text("http://", color = colors.muted, fontSize = 16.sp)
            Text(address, color = colors.foreground, fontSize = 16.sp, maxLines = 1, overflow = TextOverflow.StartEllipsis)
            Box(Modifier.padding(start = 1.dp).size(width = 2.dp, height = 20.dp).graphicsLayer { alpha = if (blink.value > 0.5f) 1f else 0f }.background(colors.accent))
            if (address.isEmpty()) Text("192.168.0.42:4545", Modifier.padding(start = 2.dp), color = colors.muted.copy(alpha = 0.6f), fontSize = 16.sp)
        }
        // One line under the field, the hint or what's wrong: it fades and resizes smoothly only when its text changes,
        // so pressing Join again with the same problem doesn't replay it, and the sheet never jumps.
        AnimatedContent(error, Modifier.fillMaxWidth(), transitionSpec = { fadeIn() togetherWith fadeOut() }, label = "join-note") { problem ->
            Text(
                problem ?: "The port is 4545 unless the other device shows another.",
                Modifier.padding(horizontal = 24.dp, vertical = 4.dp), color = if (problem != null) colors.danger else colors.muted, fontSize = 13.sp,
            )
        }
        Spacer(Modifier.height(8.dp))
        Column(Modifier.padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            for (row in listOf(listOf("1", "2", "3"), listOf("4", "5", "6"), listOf("7", "8", "9"))) {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    for (k in row) PadKey(Modifier.weight(1f), onClick = { type(k) }) { Text(k, fontSize = 22.sp, color = colors.foreground) }
                    when (row[0]) {
                        "1" -> PadKey(Modifier.weight(1f), label = "Delete", onLongClick = { address = ""; error = null }, onClick = { address = address.dropLast(1); error = null }) {
                            Icon(Ico.Backspace, null, Modifier.size(24.dp), tint = colors.foreground)
                        }
                        "4" -> PadKey(Modifier.weight(1f), onClick = { type(":") }) { Text(":", fontSize = 22.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground) }
                        else -> PadKey(Modifier.weight(1f), onClick = { type(".") }) { Text(".", fontSize = 22.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground) }
                    }
                }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                PadKey(Modifier.weight(1f), label = "Paste", onClick = ::paste) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Icon(Ico.Paste, null, Modifier.size(20.dp), tint = colors.foreground)
                        Spacer(Modifier.width(6.dp))
                        Text("Paste", fontSize = 15.sp, fontWeight = FontWeight.Medium, color = colors.foreground)
                    }
                }
                PadKey(Modifier.weight(1f), onClick = { type("0") }) { Text("0", fontSize = 22.sp, color = colors.foreground) }
                PadKey(Modifier.weight(2f), fill = colors.accentFill, enabled = address.isNotBlank() && !busy, onClick = ::join) {
                    Text(if (busy) "Checking…" else "Join", fontSize = 16.sp, fontWeight = FontWeight.SemiBold, color = Color.White)
                }
            }
        }
        Spacer(Modifier.height(12.dp))
    }
}

/** One key of LANDrop's own keypad: field-coloured (or `fill`), rounded, the same height as every other. */
@OptIn(androidx.compose.foundation.ExperimentalFoundationApi::class)
@Composable
private fun PadKey(
    modifier: Modifier, label: String? = null, fill: Color = colors.field, enabled: Boolean = true,
    onLongClick: (() -> Unit)? = null, onClick: () -> Unit, content: @Composable () -> Unit,
) {
    Box(
        modifier.height(54.dp).clip(Squircle(16.dp)).background(if (enabled) fill else fill.copy(alpha = 0.45f))
            .combinedClickable(enabled = enabled, onClickLabel = label, onLongClick = onLongClick, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) { content() }
}

/**
 * No one here yet: devices go slowly round AirVite's name (the opening's), steadily and upright, while it keeps looking (still when
 * animations are off), with what to do on the other device and a guest invite for one without the app.
 */
@Composable
private fun Looking(onInvite: () -> Unit) {
    val still = rememberReduceMotion()
    val turn = if (still) 0f else {
        val transition = rememberInfiniteTransition(label = "orbit")
        transition.animateFloat(0f, 360f, infiniteRepeatable(tween(40_000, easing = LinearEasing), RepeatMode.Restart), label = "turn").value
    }
    val icons = colors.accent.copy(alpha = 0.45f)
    Column(Modifier.fillMaxWidth().padding(horizontal = 24.dp).padding(top = 32.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Box(Modifier.size(230.dp), contentAlignment = Alignment.Center) {
            for ((i, icon) in listOf(Ico.Monitor, Ico.Mobile, Ico.Devices, Ico.Mobile).withIndex()) {
                Icon(
                    icon, null,
                    Modifier.graphicsLayer {
                        val a = Math.toRadians((turn + i * 90f).toDouble())
                        val r = 98.dp.toPx()
                        translationX = (r * kotlin.math.sin(a)).toFloat()
                        translationY = (-r * kotlin.math.cos(a)).toFloat()
                    }.size(26.dp),
                    tint = icons,
                )
            }
            SplashName(Modifier.width(104.dp))
        }
        Spacer(Modifier.height(20.dp))
        Text("No one nearby yet", fontSize = 18.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground)
        Spacer(Modifier.height(6.dp))
        Text("Devices with AirVite open on this Wi-Fi appear here on their own.", fontSize = 13.5.sp, color = colors.muted, textAlign = TextAlign.Center)
        Spacer(Modifier.height(20.dp))
        Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            for ((n, step) in listOf("Open AirVite on the other phone or laptop", "Make sure it's on the same Wi-Fi").withIndex()) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Box(Modifier.size(24.dp).clip(CircleShape).background(colors.accent.copy(alpha = 0.12f)), contentAlignment = Alignment.Center) {
                        Text("${n + 1}", fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = colors.accent)
                    }
                    Spacer(Modifier.width(12.dp))
                    Text(step, fontSize = 13.5.sp, color = colors.foreground)
                }
            }
        }
        Spacer(Modifier.height(18.dp))
        Text(
            "No app on it? Invite them as a guest →", Modifier.clip(Pill).clickable(onClick = onInvite).padding(horizontal = 12.dp, vertical = 8.dp),
            fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = colors.accent,
        )
    }
}

/**
 * AirVite's name as the opening ends (intro_green / intro_purple, and the guest page's splash-mark.tsx): the A and the
 * V crossed in the app icon's light-to-deep sweep, the A's Wi-Fi arc, and "ir", "ite" in the theme's tinted ink. Still.
 */
@Composable
private fun SplashName(modifier: Modifier) {
    val context = androidx.compose.ui.platform.LocalContext.current
    val purple = remember { io.github.engineerdilnawaz.landrop.AppIcon.current(context) == io.github.engineerdilnawaz.landrop.AppIcon.PURPLE }
    val sweep = if (purple) listOf(Color(0xFF8B9CFF), Color(0xFF7C3AED), Color(0xFF5B21B6)) else listOf(Color(0xFF5EEAB0), Color(0xFF10B981), Color(0xFF047857))
    val ink = colors.chipOnInk
    val paths = remember {
        val parse = { d: String -> androidx.compose.ui.graphics.vector.PathParser().parsePathString(d).toPath() }
        object {
            val a = parse("M5,47 L23,5 L41,47")
            val v = parse("M76,5 L94,47 L112,5")
            val bar = parse("M14,36 Q23,28 32,36")
            val strokes = listOf("M51,29 L51,47", "M59,29 L59,47", "M59,37 Q60,29 69,29.5", "M115,29 L115,47", "M123,19 L123,42 Q123,47 128.5,47", "M119,29 L128,29",
                "M134,38 L151,38 Q151,29 142.5,29 Q134,29 134,38 Q134,47 143,47 Q148.5,47 150.5,44").map(parse)
            val dots = listOf("M47.4,19 a3.6,3.6 0 1,0 7.2,0 a3.6,3.6 0 1,0 -7.2,0", "M111.4,19 a3.6,3.6 0 1,0 7.2,0 a3.6,3.6 0 1,0 -7.2,0").map(parse)
        }
    }
    Canvas(modifier.aspectRatio(155f / 52f)) {
        val k = size.width / 155f
        scale(k, k, pivot = Offset.Zero) {
            val round = { w: Float -> Stroke(w, cap = androidx.compose.ui.graphics.StrokeCap.Round, join = androidx.compose.ui.graphics.StrokeJoin.Round) }
            // Each mark in its own space, as on the icon, so the A and the V carry the same sweep.
            val sweepAt = { x: Float -> androidx.compose.ui.graphics.Brush.linearGradient(sweep, Offset(x, 0f), Offset(x + 46f, 52f)) }
            drawPath(paths.a, sweepAt(0f), style = round(9f))
            drawPath(paths.bar, sweepAt(0f), style = round(6f))
            for (p in paths.strokes) drawPath(p, ink, style = round(6.5f))
            for (p in paths.dots) drawPath(p, ink)
            drawPath(paths.v, sweepAt(71f), style = round(9f))
        }
    }
}

/** The green Share files & text button (a share link), floating at the foot of Devices. */
@Composable
private fun ShareLinkButton(modifier: Modifier, onClick: () -> Unit) {
    Row(
        modifier.height(52.dp).clip(Squircle(18.dp)).background(colors.accentFill).clickable(onClick = onClick).padding(horizontal = 18.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(Ico.Share, null, Modifier.size(22.dp), tint = Color.White)
        Spacer(Modifier.width(8.dp))
        Text("Share files & text", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = Color.White)
    }
}

/**
 * Bluetooth finds paired devices nearby where the Wi-Fi hides them. While "Nearby devices" isn't allowed, or
 * Bluetooth is off, this says what it's for and asks, once tapped. Nothing shows where it can't help.
 */
@Composable
private fun BluetoothCard(node: Node) {
    val state by node.bluetooth.state.collectAsStateWithLifecycle()
    val blocked by node.discovery.blocked.collectAsStateWithLifecycle()
    val activity = androidx.compose.ui.platform.LocalContext.current as? android.app.Activity
    // Refused for good: asking again shows nothing, so the button opens LANDrop's page in Settings instead.
    var refused by remember { mutableStateOf(false) }
    // Back from Settings (or Bluetooth's own toggle): whatever changed there shows at once.
    androidx.lifecycle.compose.LifecycleResumeEffect(Unit) {
        node.nearbyAllowed()
        onPauseOrDispose {}
    }
    val turnOn = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { node.bluetooth.start() }
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { granted ->
        node.nearbyAllowed()
        if (granted.values.all { it }) {
            if (node.bluetooth.canAskOn()) runCatching { turnOn.launch(android.content.Intent(android.bluetooth.BluetoothAdapter.ACTION_REQUEST_ENABLE)) }
        } else {
            refused = activity != null && Bluetooth.PERMISSIONS.none { activity.shouldShowRequestPermissionRationale(it) }
        }
    }
    val (title, body, action) = when {
        // Worse than Bluetooth alone: nothing on the Wi-Fi is found either.
        blocked -> Triple(
            "AirVite can't find devices on this Wi-Fi",
            "Android needs Nearby devices for AirVite to find the devices on your Wi-Fi, and the ones you've paired with over Bluetooth. It's never used to tell where you are.",
            if (refused) "Open settings" else "Allow",
        )
        state == Bluetooth.State.NotAllowed -> Triple(
            "Find your devices on any Wi-Fi",
            "Allow Nearby devices, and AirVite finds the devices you've paired with when they're close by, even where the Wi-Fi hides them. It's never used to tell where you are.",
            if (refused) "Open settings" else "Allow",
        )
        state == Bluetooth.State.Off -> Triple(
            "Bluetooth is off",
            "Turn it on, and AirVite finds the devices you've paired with when they're close by, even where the Wi-Fi hides them.",
            "Turn on",
        )
        else -> return
    }
    Row(
        Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 6.dp).clip(Squircle(18.dp)).background(colors.banner)
            .padding(start = 12.dp, end = 12.dp, top = 12.dp, bottom = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.padding(end = 12.dp).size(38.dp).clip(CircleShape).background(colors.bannerInk.copy(alpha = 0.15f)), contentAlignment = Alignment.Center) {
            Icon(Ico.Bluetooth, null, Modifier.size(20.dp), tint = colors.bannerInk)
        }
        Column(Modifier.weight(1f).padding(end = 10.dp)) {
            Text(title, color = colors.bannerInk, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
            Text(body, color = colors.bannerInk, fontSize = 13.sp, lineHeight = 18.sp)
        }
        Text(
            action,
            Modifier.clip(Squircle(16.dp)).background(colors.bannerInk).clickable {
                when {
                    !blocked && state == Bluetooth.State.Off -> if (node.bluetooth.canAskOn()) runCatching { turnOn.launch(android.content.Intent(android.bluetooth.BluetoothAdapter.ACTION_REQUEST_ENABLE)) }
                    refused -> activity?.startActivity(android.content.Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", activity.packageName, null)))
                    else -> ask.launch(Bluetooth.PERMISSIONS)
                }
            }.padding(horizontal = 14.dp, vertical = 7.dp),
            color = colors.banner, fontSize = 13.sp, fontWeight = FontWeight.Medium,
        )
    }
}

/**
 * Invite a guest: a QR code any browser on this Wi-Fi opens to chat with this phone, no app needed. A fresh invite each
 * time it opens, good for ten minutes. Plain, not encrypted: said under the code.
 */
@Composable
private fun InviteSheet(node: Node, close: () -> Unit) {
    val context = androidx.compose.ui.platform.LocalContext.current
    val toaster = LocalToaster.current
    val invite = remember { node.guests.invite() }
    // Giving out a hotspot while on a Wi-Fi: the same invite at the hotspot's address too, for a guest on the hotspot.
    val wifi = remember { node.address() }
    val hotspot = remember { node.hotspotUrl() }
    var onHotspot by remember { mutableStateOf(false) }
    val direct = if (onHotspot && hotspot != null && wifi != null) invite?.replaceFirst(wifi, hotspot) else invite
    // The usual code goes through our site for a second, so a returning guest gets their chat back without asking;
    // the offline one goes straight to this phone, for a guest without internet.
    var offline by remember { mutableStateOf(false) }
    val link = direct?.let { if (offline) it else node.guests.siteLink(it) }
    Sheet(onDismiss = close, title = "Invite a guest", subtitle = "Scan with any phone or computer on this Wi-Fi. They chat with this phone in their browser, sealed end to end. The code works for 10 minutes.") {
        Column(Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 8.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            if (link == null) {
                Text("Join a Wi-Fi first: guests reach this phone over it.", fontSize = 15.sp, color = colors.muted)
            } else {
                if (hotspot != null && wifi != null && invite?.startsWith(wifi) == true) {
                    HotspotSwitch(onHotspot) { onHotspot = it }
                    Spacer(Modifier.height(12.dp))
                }
                // Always dark on white, the way every camera reads a code best, in either theme.
                Box(Modifier.size(240.dp).clip(Squircle(28.dp)).background(Color.White).padding(12.dp)) { QrCode(link, Modifier.fillMaxSize()) }
                Spacer(Modifier.height(14.dp))
                Text(link, fontSize = 13.sp, color = colors.muted, textAlign = androidx.compose.ui.text.style.TextAlign.Center)
                Spacer(Modifier.height(4.dp))
                Text(
                    if (offline) "Show the usual code" else "Guest has no internet? Show the offline code",
                    Modifier.clip(Pill).clickable { offline = !offline }.padding(horizontal = 12.dp, vertical = 6.dp),
                    fontSize = 13.sp, fontWeight = FontWeight.Medium, color = colors.foreground,
                )
                Spacer(Modifier.height(14.dp))
                // The invite as a picture, drawn as the join code's picture is: for the Gallery or the share sheet.
                val name = query(node, "") { node.selfName() }
                val scope = rememberCoroutineScope()
                val accent = colors.accentFill
                fun picture(then: suspend (java.io.File) -> Unit) = scope.launch {
                    val file = withContext(Dispatchers.IO) { runCatching { codePicture(context, link, name, accent) }.getOrNull() }
                    if (file == null) toaster.show("Couldn’t make the picture", alert = true) else then(file)
                }
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    CodeAction(Ico.Download, "Save image", Modifier.weight(1f)) {
                        picture { file ->
                            val saved = saveToGallery(context, Uri.fromFile(file).toString(), file.name, video = false)
                            toaster.show(if (saved) "Saved to Gallery" else "Couldn’t save to Gallery", alert = !saved)
                        }
                    }
                    CodeAction(Ico.Share, "Share", Modifier.weight(1f)) {
                        picture { file ->
                            runCatching {
                                val shared = androidx.core.content.FileProvider.getUriForFile(context, "${context.packageName}.files", file)
                                val send = Intent(Intent.ACTION_SEND).setType("image/png").putExtra(Intent.EXTRA_STREAM, shared)
                                    .putExtra(Intent.EXTRA_TEXT, link).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                                context.startActivity(Intent.createChooser(send, "Share the guest invite"))
                            }.onFailure { toaster.show("Couldn’t share the invite", alert = true) }
                        }
                    }
                }
                Spacer(Modifier.height(8.dp))
                BigButton("Copy link", secondary = true) {
                    io.github.engineerdilnawaz.landrop.core.copyText(context, link, "AirVite guest invite")
                    toaster.show("Link copied")
                }
            }
            Spacer(Modifier.height(12.dp))
        }
    }
}
