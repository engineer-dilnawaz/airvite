package io.github.engineerdilnawaz.landrop.ui

import io.github.engineerdilnawaz.landrop.core.SEND_WAY_SETTING
import io.github.engineerdilnawaz.landrop.core.SEND_WAY_SWITCH_SETTING
import io.github.engineerdilnawaz.landrop.core.copied
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.graphics.graphicsLayer
import java.util.Date
import java.util.Locale
import java.text.SimpleDateFormat
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.derivedStateOf
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.foundation.gestures.animateScrollBy
import androidx.compose.animation.core.FastOutSlowInEasing
import io.github.engineerdilnawaz.landrop.core.pairChatId
import io.github.engineerdilnawaz.landrop.core.Group
import io.github.engineerdilnawaz.landrop.core.Groups
import io.github.engineerdilnawaz.landrop.core.isGroupId
import io.github.engineerdilnawaz.landrop.core.PeerError
import androidx.compose.animation.animateContentSize
import kotlinx.coroutines.delay
import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.runtime.snapshotFlow
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.paging.LoadState
import androidx.paging.compose.collectAsLazyPagingItems
import androidx.paging.compose.itemContentType
import androidx.paging.compose.itemKey
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.engineerdilnawaz.landrop.LanDropApp
import io.github.engineerdilnawaz.landrop.BuildConfig
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.input.pointer.pointerInput
import io.github.engineerdilnawaz.landrop.core.LOUNGE_CHAT_ID
import io.github.engineerdilnawaz.landrop.core.MINE_CHAT_ID
import io.github.engineerdilnawaz.landrop.core.LOUNGE_NAME
import io.github.engineerdilnawaz.landrop.core.loungeOn
import io.github.engineerdilnawaz.landrop.core.loungeNetworkLabel
import androidx.lifecycle.compose.currentStateAsState
import io.github.engineerdilnawaz.landrop.core.Message
import io.github.engineerdilnawaz.landrop.core.isGuestChat
import io.github.engineerdilnawaz.landrop.core.Paired
import kotlinx.coroutines.launch

/**
 * What the chat's pages hold now, as drawn: at most what Paging keeps (ChatPages), read only where a sheet that needs
 * it is open or something's tapped, never as the list scrolls. `stored` is every message, oldest first.
 */
internal class Loaded(val stored: List<Message>, val folded: Folded) {
    val messages get() = folded.messages
    val attachments get() = folded.attachments
    val byId by lazy { stored.associateBy { it.id } }
}

/** A new run starts with another sender, another day, or after a quarter of an hour's quiet. */
private fun sameRun(a: Message, b: Message) =
    a.senderId == b.senderId && chatSameDay(a.createdAt, b.createdAt) && kotlin.math.abs(a.createdAt - b.createdAt) <= 15 * 60_000L

/** How long "X joined" stays under the Lounge's header. */
private const val JOINED_SHOWN_MS = 4_000L

/** A Lounge file no longer shared and never fetched here: what Hide expired files leaves out. */
internal fun expiredElsewhere(m: Message) = m.attachment?.let { it.holder != null && it.ended && !it.ready } == true

/** What a confirm sheet is asking. */
internal enum class Ask { Clear, Unpair, Remove, DeleteGroup, RemoveGuest }

/** A Wi-Fi's filter chip in the Lounge: its id, what it's called, and whether this phone is on it now. */
internal data class NetChip(val id: String, val label: String, val here: Boolean)

/** One paired chat: its messages over the wallpaper, search, picking, and the composer. */
@Composable
fun ChatScreen(app: LanDropApp, chatId: String, go: Go) {
    val node = app.node
    val toaster = LocalToaster.current
    val scope = rememberCoroutineScope()
    val context = androidx.compose.ui.platform.LocalContext.current
    // A guest this phone hosts in a browser on its Wi-Fi (core/Guests.kt): no typing, and no files screen.
    val hostedId = remember(chatId) { if (isGuestChat(chatId)) chatId.removePrefix("guest:") else null }
    val hosted = hostedId != null
    val guestId = hostedId
    val relayed = hosted
    val deviceId = guestId ?: chatId.removePrefix("pair:")
    // The Wi-Fi Lounge: no device of its own, open to everyone here, texts only, and deleting is for this phone alone.
    val lounge = chatId == LOUNGE_CHAT_ID
    // The chat with yourself: kept on this phone, files and all, and never sent anywhere.
    val mine = chatId == MINE_CHAT_ID
    // A group of paired devices: each message says who wrote it, and what's said goes to every member this phone is
    // paired with, sealed for each (see core/Groups.kt). No typing or history yet.
    val inGroup = isGroupId(chatId)
    val many = lounge || mine || inGroup
    // The chat's rows, a page at a time as they're scrolled to (see ChatPages), kept while its info is open so coming
    // back shows them at once. Its pairing and history notes sit between them; in a group, who its creator removed
    // (none in the Lounge or the chat with yourself).
    val pager = androidx.lifecycle.viewmodel.compose.viewModel(key = "chat:$chatId") {
        ChatPages(node.store, chatId, lounge, notesOf = if (inGroup) chatId else if (many) null else deviceId)
    }
    val device = keptQuery(node, pager.seen, "device", null, chatId) { if (many || relayed) null else node.store.byId(deviceId) }
    val group = keptQuery(node, pager.seen, "group", null as Group?, chatId) { if (inGroup) node.store.group(chatId) else null }
    val selfId = remember { node.store.identity.id }
    // Who's in it, for the header: the others by name, then you.
    val groupLine = keptQuery(node, pager.seen, "groupLine", "", chatId) {
        val g = if (inGroup) node.store.group(chatId) else null
        g?.let { (it.members.filter { m -> m != selfId }.map { m -> Groups.nameOf(it, m, node.store::byId) } + "You").joinToString(", ") }.orEmpty()
    }
    // This phone left: what was said stays to read, and nothing more can be sent.
    val leftGroup = group != null && !group.has(selfId)
    // Out because its creator removed this phone: who did, for the footer.
    val removedBy = keptQuery(node, pager.seen, "removedBy", null as String?, chatId) { if (inGroup) node.paired.removedBy(chatId) else null }
    val items = pager.rows.collectAsLazyPagingItems()
    val loads = items.loadState
    // Nothing shows until the first page is in, so the chat opens already at its newest message. Once in, it stays in:
    // a reload of an empty chat (its first message coming) never blanks the screen meanwhile.
    val wasIn = pager.wasIn
    if (items.itemCount > 0 || (loads.refresh is LoadState.NotLoading && loads.append.endOfPaginationReached)) wasIn[0] = true
    val inYet = wasIn[0]
    // How much of the chat is held, for Developer mode's monitor card.
    androidx.compose.runtime.SideEffect { io.github.engineerdilnawaz.landrop.core.DevMetrics.chat(items.itemCount) }
    DisposableEffect(chatId) { onDispose { io.github.engineerdilnawaz.landrop.core.DevMetrics.chat(null) } }
    /** The newest message held, at the bottom: the chat's newest once [newestLoaded]. */
    val newest = (0 until minOf(2, items.itemCount)).firstNotNullOfOrNull { (items.peek(it) as? ChatItem.Msg)?.shown }
    /** Whether any message is held: a chat with none shows the invitation to say hi. */
    val anyMessage = newest != null || (0 until items.itemCount).any { items.peek(it) is ChatItem.Msg }
    // Each change reloads the pages, and while it does the newest end isn't known: what it was stays until it's done.
    val atNewest = pager.atNewest
    if (loads.refresh is LoadState.NotLoading && loads.prepend is LoadState.NotLoading) atNewest[0] = loads.prepend.endOfPaginationReached
    /** Whether the newest is loaded: after jumping back to an old message, newer pages load as you scroll down. */
    val newestLoaded = atNewest[0]
    // A page that couldn't be read (the database busy a moment) is read again shortly, never left blank.
    val failed = listOf(loads.refresh, loads.append, loads.prepend).any { it is LoadState.Error }
    LaunchedEffect(failed) { if (failed) { kotlinx.coroutines.delay(1000); items.retry() } }
    // The Lounge's Hide expired files (its info's setting): its pages are read without them.
    val hideExpired = keptQuery(node, pager.seen, "hideExpired", false, chatId) { lounge && node.store.switch("lounge_hide_expired", false) }
    val version by node.store.changes.collectAsStateWithLifecycle()
    // The Lounge across Wi-Fis: one chip per Wi-Fi it has messages from (the one this phone is on marked), All first.
    // The pick is remembered; read with the page, so the chat never opens on All and then jumps to the pick.
    val loungeWifi = node.loungeWifi.collectAsStateWithLifecycle().value.takeIf { lounge }
    val netChips = keptQuery(node, pager.seen, "netChips", emptyList<NetChip>(), chatId, loungeWifi) {
        loungeWifi?.networks.orEmpty().map { NetChip(it, loungeNetworkLabel(it, node.store.networkName(it)), it == loungeWifi?.here) }
    }
    val netFilter = loungeWifi?.shown
    // The Lounge's pages are read for its filter: from when it's known, and again from the newest each time it changes.
    LaunchedEffect(loungeWifi, hideExpired) { loungeWifi?.let { pager.show(it.shown, hideExpired) } }
    /**
     * On All Wi-Fis, a message from a Wi-Fi other than the one this phone is on: only to read, as on the laptops. A reply,
     * reaction or delete for it would go to whoever is on this Wi-Fi, not to those it was said to.
     */
    fun elsewhere(m: Message): Boolean {
        val here = netChips.firstOrNull { it.here }?.id ?: return false
        return lounge && netFilter == null && m.network != null && m.network != here
    }
    val pickingNetState = remember { mutableStateOf(false) }
    var pickingNet by pickingNetState
    /** Offline with All picked and more than one Wi-Fi to choose from: which one the words in the box wait for. */
    val choosingNetState = remember { mutableStateOf(false) }
    var choosingNet by choosingNetState
    /** Which Wi-Fi a Lounge message goes to: the one picked above, else this one, else the only one there's been. */
    fun loungeTo(): String? = netFilter ?: node.loungeNetwork() ?: netChips.singleOrNull()?.id
    /** Said for a Wi-Fi this phone isn't on: it waits, and the toast says where it'll go. */
    fun toldWaiting(to: String) {
        if (to != node.loungeNetwork()) toaster.show("It goes when you're back on ${netChips.firstOrNull { it.id == to }?.label ?: "that Wi-Fi"}")
    }
    /** Words for the Lounge, where they can go now or wait to; with nowhere to go yet, which Wi-Fi is asked first. */
    fun loungeSay(words: String, replyToId: String? = null): Boolean {
        val to = loungeTo() ?: run {
            if (netChips.isEmpty()) toaster.show("Join a Wi-Fi to talk in the Lounge", alert = true) else choosingNet = true
            return false
        }
        node.lounge.say(words, replyToId, network = to)
        toldWaiting(to)
        return true
    }
    val theyRead = keptQuery(node, pager.seen, "theyRead", 0L, chatId) { if (inGroup) node.paired.groupReadUpTo(chatId) else node.store.readUpTo(chatId, deviceId) }
    val pinnedChats = query(node, emptyList()) { node.store.list("pinned_chats") }
    val pinnedIds = keptQuery(node, pager.seen, "pinnedIds", emptyList<String>(), chatId) { node.store.list("pinned_messages:$chatId") }
    val others = query(node, emptyList(), chatId) { node.store.paired().filter { it.id != deviceId && !it.unpaired } }
    val lastByChat = keptQuery(node, pager.seen, "lastByChat", emptyMap(), chatId) { node.store.lastMessages() }
    val forwardOrder = query(node, emptyList(), chatId) { forwardedTo(node.store) }
    // Forward lists the Wi-Fi Lounge and the groups this phone is still in too, this chat aside.
    val forwardGroups = query(node, emptyList(), chatId) {
        listOf(ForwardGroup(LOUNGE_CHAT_ID, "Wi-Fi Lounge", lounge = true)).filter { it.chatId != chatId && node.store.loungeOn() } +
            node.store.groups().filter { it.id != chatId && it.has(node.store.identity.id) }.map { ForwardGroup(it.id, it.name, it.icon) }
    }
    val asked = keptQuery(node, pager.seen, "asked", null, chatId) { node.paired.asked(deviceId) }
    val theyAsk = node.paired.asks.collectAsStateWithLifecycle().value[deviceId]
    val answeringState = remember { mutableStateOf(false) }
    var answering by answeringState
    val heard by node.peers.here.collectAsStateWithLifecycle()
    val offline by node.peers.offline.collectAsStateWithLifecycle()
    val typing by node.paired.typing.collectAsStateWithLifecycle()
    val hostedGuest = keptQuery(node, pager.seen, "hostedGuest", null, chatId) { node.guests.guest(chatId) }
    val liveGuests by node.guests.live.collectAsStateWithLifecycle()
    val hostedOnline = hostedId != null && hostedId in liveGuests
    val name = when {
        lounge -> LOUNGE_NAME
        mine -> MINE_NAME
        inGroup -> group?.name.orEmpty()
        hosted -> hostedGuest?.name ?: lastByChat[chatId]?.takeIf { it.senderId == deviceId }?.senderName ?: "Guest"
        else -> device?.name.orEmpty()
    }
    val unpaired = device?.unpaired == true
    // Not restored from the last visit: a chat always opens at its newest message. Kept while it's in the back stack, so
    // coming back from its info or a picture finds it where it was.
    val list = androidx.compose.runtime.saveable.rememberSaveable(chatId, saver = chatListSaver) { chatListState() }
    // How tall the floating composer is, so the messages leave room for it. Read only as things are measured and
    // placed, never as the screen is composed: the composer growing a line moves them without recomposing the chat.
    var footer by remember { mutableStateOf(0) }
    val density = LocalDensity.current
    val listPadding = remember(density, chatId) {
        object : PaddingValues {
            // Clear of the dome while a notice bar hangs one under the header (ChatBanners' domedChats).
            override fun calculateTopPadding() = 4.dp + if (domedChats[chatId] == true) DOME_ROOM else 0.dp
            override fun calculateBottomPadding() = 8.dp + with(density) { footer.toDp() }
            override fun calculateLeftPadding(layoutDirection: androidx.compose.ui.unit.LayoutDirection) = 0.dp
            override fun calculateRightPadding(layoutDirection: androidx.compose.ui.unit.LayoutDirection) = 0.dp
        }
    }
    // The paste pill's share of it: the newest-messages arrow stays by the message box, beside the centred pill.
    val pasteStripState = remember { mutableStateOf(0) }
    var pasteStrip by pasteStripState
    val opened = remember { System.currentTimeMillis() }
    // Nothing shows until the page and the device are both in, so the chat opens once, already at its newest message,
    // instead of growing and sliding down as each arrives.
    val ready = inYet && (many || relayed || device != null)
    // What's on its way, and whether they're here: a file that hasn't come yet waits for them.
    val progress by node.paired.progress.collectAsStateWithLifecycle()
    val here = if (hosted) hostedOnline else heard.containsKey(deviceId)
    // Where each Lounge file's sender is now, so a video plays straight from them.
    val port by node.port.collectAsStateWithLifecycle()
    // Debug builds: the test device that's "here" is served by this phone itself (see Seed).
    val holders = remember(lounge, heard, port) {
        if (!lounge) emptyMap() else heard.mapValues { it.value.url } +
            (if (io.github.engineerdilnawaz.landrop.BuildConfig.DEBUG && port > 0) mapOf(io.github.engineerdilnawaz.landrop.core.Seed.HERE to "http://127.0.0.1:$port") else emptyMap())
    }
    // Whose devices are here: a file streamed to this phone plays from its sender only then.
    val present = if (hostedOnline) heard.keys + hostedId!! else heard.keys
    // Your own streamed files they saved a copy of: no longer streaming from here.
    val kept = keptQuery(node, pager.seen, "kept", emptyMap(), chatId) { node.store.kept() }
    fun attachFor(m: Message) =
        attachOf(m, node.store::file, progress[m.id], here, holders::get, { id -> if (m.senderId in present) node.streamUrl(id) else null }, kept = m.id in kept, previewAt = node.previews::at, smallAt = node::thumbUrl)
    /**
     * A big album's whole, read when it's opened: the page holds only what its bubble draws. Given `first`, its first
     * screenful goes there before the rest is read, so its grid shows as soon at ten thousand as at ten.
     */
    suspend fun wholeAlbum(a: Attach.Album, first: ((Attach.Album) -> Unit)? = null): Attach.Album {
        val id = a.albumId?.takeIf { a.partial } ?: return a
        suspend fun folded(ms: List<io.github.engineerdilnawaz.landrop.core.Message>) = withContext(Dispatchers.Default) {
            fold(ms, progressOf = progress::get, attachOf = ::attachFor).attachments.values.filterIsInstance<Attach.Album>().maxByOrNull { it.count }
        }
        val head = if (first == null) emptyList() else withContext(Dispatchers.IO) { node.store.albumMessages(id, limit = ALBUM_FIRST) }
        // As big, as far sent and as stopped as the whole, which its bubble already knows.
        if (first != null) folded(head)?.let { first(it.copy(sending = a.sending, count = a.count, streams = a.streams, stoppedStreams = a.stoppedStreams, here = a.here)) }
        val rest = withContext(Dispatchers.IO) { node.store.albumMessages(id, from = head.size) }
        return folded(head + rest) ?: a
    }
    /** A row's messages as drawn, with what its file and what it quotes look like now: made as it's drawn. */
    fun drawn(row: ChatItem.Msg) = fold(row.messages, row.rests, progress::get, ::attachFor) to row.quoted?.let(::attachFor)
    /** What the pages hold, as drawn: made only when read (a sheet open, a tap), and again as pages come while it is. */
    val loaded = remember(progress, here, holders, present, kept) {
        derivedStateOf {
            val rows = items.itemSnapshotList.items.filterIsInstance<ChatItem.Msg>().asReversed()
            val stored = rows.flatMap { it.messages }
            Loaded(stored, fold(stored, rows.fold(emptyMap()) { all, r -> all + r.rests }, progress::get, ::attachFor))
        }
    }
    // A photo or video not here yet (a Lounge file on its sender's device, or one streamed here) gets a sharp preview,
    // as wide as the screen, made once from the file while its sender is here: for the rows drawn.
    fun needsPreview(row: ChatItem.Msg) = row.messages.any { m -> m.attachment?.let { !it.removed && !it.ready } == true }
    fun makePreviews(row: ChatItem.Msg) {
        for (m in row.messages) {
            val a = m.attachment?.takeIf { !it.removed && !it.ready } ?: continue
            val url = when {
                a.holder != null && !a.ended && !a.stopped -> holders[a.holder]?.let { it + io.github.engineerdilnawaz.landrop.core.Routes.loungeFile(m.id) }
                a.live && !a.stopped && m.senderId != "self" && m.senderId in present -> node.streamUrl(m.id)
                else -> null
            } ?: continue
            // A Lounge file's holder serves its picture at a size; a stream's sender doesn't.
            val holder = if (a.holder != null && !a.ended && !a.stopped) holders[a.holder] else null
            val thumb = holder?.let { at -> { px: Int -> at + io.github.engineerdilnawaz.landrop.core.Routes.loungeThumb(m.id, px.toString()) } }
            node.previews.make(m.id, url, a.mimeType, a.size, a.ratio, thumb)
        }
    }
    // The keyboard goes away before anything else takes the screen, and comes up when a reply is started.
    val focus = LocalFocusManager.current
    val composerFocus = remember { FocusRequester() }
    /** The composer's emoji picker, open in the keyboard's place: it goes with the keyboard. */
    val emojiOpenState = remember { mutableStateOf(false) }
    fun calm() { focus.clearFocus(); emojiOpenState.value = false }

    val draftState = remember(chatId) { mutableStateOf("") }
    var draft by draftState
    val replyToState = remember { mutableStateOf<Message?>(null) }
    var replyTo by replyToState
    /** One of your own texts being changed: its words are in the box, and sending saves them instead. */
    val editingState = remember { mutableStateOf<Message?>(null) }
    var editing by editingState
    // The message being replied to was deleted (for you, or by everyone): there's nothing left to quote. Read from the
    // store, as its page may be let go while you scroll.
    val replyGone = query(node, false, chatId, replyTo?.id) { replyTo?.let { r -> node.store.message(r.id)?.deleted != false } == true }
    LaunchedEffect(replyGone) { if (replyGone) replyTo = null }
    val pickedState = remember { mutableStateOf(emptySet<String>()) }
    var picked by pickedState
    val searchingState = remember { mutableStateOf(false) }
    var searching by searchingState
    // What's typed in the search box, and what was last searched for: results come only when you search.
    val typedState = remember { mutableStateOf("") }
    var typed by typedState
    val searchState = remember { mutableStateOf("") }
    var search by searchState
    val matchState = remember { mutableIntStateOf(0) }
    var match by matchState
    var flash by remember { mutableStateOf<String?>(null) }
    val menuState = remember { mutableStateOf(false) }
    var menu by menuState
    val securityCodeState = remember { mutableStateOf(false) }
    var securityCode by securityCodeState
    val groupInfoState = remember { mutableStateOf(false) }
    var groupInfo by groupInfoState
    val actionsState = remember { mutableStateOf(false) }
    var actions by actionsState
    /** Copy in the header: the picked words are copied, or saved as a .txt to attach where pasting that much isn't allowed. */
    val copyingState = remember { mutableStateOf(false) }
    var copying by copyingState
    // The message swiped left: its actions open straight away, without picking (marking) it.
    val swipedState = remember { mutableStateOf<String?>(null) }
    var swiped by swipedState
    val attachState = remember { mutableStateOf(false) }
    var attach by attachState
    /** The + sheet was opened from Add more in the picked grid, where Clipboard isn't offered. */
    val attachMoreState = remember { mutableStateOf(false) }
    var attachMore by attachMoreState
    /** The Clipboard picker, full screen, from the composer's +. */
    val clipPickingState = remember { mutableStateOf(false) }
    var clipPicking by clipPickingState
    val cameraState = remember { mutableStateOf(false) }
    var camera by cameraState
    // A copy made moments ago is offered for pasting while you type. Only what kind it is gets looked at (which
    // shows no "pasted" notice); the copy itself is read when you tap to paste it.
    val system = remember { context.getSystemService(android.content.ClipboardManager::class.java) }
    val composerFocusedState = remember { mutableStateOf(false) }
    var composerFocused by composerFocusedState
    val offerState = remember { mutableStateOf<String?>(null) }
    var offer by offerState
    var offerAt by remember { mutableLongStateOf(0L) }
    fun checkClip() {
        val d = runCatching { system?.primaryClipDescription }.getOrNull()
        val at = d?.timestamp ?: 0L
        offerAt = at
        offer = when {
            d == null || at == PasteOffer.handled || System.currentTimeMillis() - at > 3 * 60_000 -> null
            d.hasMimeType("image/gif") -> "gif"
            d.hasMimeType("image/*") -> "image"
            d.hasMimeType("text/*") -> "text"
            else -> null
        }
    }
    DisposableEffect(system) {
        val listener = android.content.ClipboardManager.OnPrimaryClipChangedListener { checkClip() }
        system?.addPrimaryClipChangedListener(listener)
        onDispose { system?.removePrimaryClipChangedListener(listener) }
    }
    LaunchedEffect(composerFocused) { if (composerFocused) checkClip() }
    // Back from copying in another app (or the bubble opened over it): look again. Android lets only the window in
    // focus see the clipboard, so it's when the window gets focus, not when it resumes.
    val windowFocused = androidx.compose.ui.platform.LocalWindowInfo.current.isWindowFocused
    LaunchedEffect(windowFocused) { if (windowFocused) checkClip() }
    // A copied picture is offered only when it can be opened. Reading it is what Android announces as a paste, so
    // it's looked at only while you're typing here, once per copy.
    LaunchedEffect(offer, composerFocused) {
        if (!composerFocused || (offer != "image" && offer != "gif")) return@LaunchedEffect
        val uri = runCatching { system?.primaryClip?.getItemAt(0)?.uri }.getOrNull()
        // Some apps (Chrome) don't let others open what they copy; then there's nothing to offer here, and the
        // keyboard's own clipboard, which can, is the way to paste it.
        val readable = uri != null && withContext(Dispatchers.IO) { runCatching { context.contentResolver.openInputStream(uri)?.close() }.isSuccess }
        if (!readable) { PasteOffer.handled = system?.primaryClipDescription?.timestamp ?: 0L; offer = null }
    }
    // Picked to send, shown over the composer until sent or removed.
    val trayState = remember(chatId) { mutableStateOf(Drafts.tray[chatId].orEmpty()) }
    var tray by trayState
    // Forwarded here from another chat: its files in the tray and its words in the message box, ready to send.
    LaunchedEffect(chatId, forwarding[chatId]) {
        forwarding.remove(chatId)?.let { (picks, words) ->
            tray = tray + picks
            if (words.isNotEmpty()) draft = if (draft.isBlank()) words else draft + "\n" + words
        }
    }
    // Whether files here may stream (only between phones that play streams).
    val streams = query(node, false, chatId) { node.paired.canStream(chatId) }
    // Copy or stream what's picked: as chosen in the tray, else Send files as in Settings. With the switch hidden, always
    // Send files as.
    val sendWay = query(node, false) { node.store.setting(SEND_WAY_SETTING) == "stream" }
    val showWay = query(node, true) { node.store.switch(SEND_WAY_SWITCH_SETTING, true) }
    var streamChoice by remember(chatId) { mutableStateOf(Drafts.stream[chatId]) }
    val streamTray = streamChoice?.takeIf { showWay } ?: sendWay
    val chooseWay = { on: Boolean -> streamChoice = on }
    // Picked files still being read: the tray shows their places meanwhile.
    var reading by remember { mutableStateOf<Int?>(null) }
    val pickers = rememberPickers(onPicked = { tray = tray + it }, onFail = { toaster.show(it, alert = true) }, onReading = { reading = it })
    /** Everything picked, full screen, from the tray's View all; it closes once nothing's left. */
    val trayAllState = remember(chatId) { mutableStateOf(false) }
    var trayAll by trayAllState
    /** The picked item shown full screen from the tray. */
    val trayViewingState = remember(chatId) { mutableStateOf<Int?>(null) }
    var trayViewing by trayViewingState
    LaunchedEffect(tray.isEmpty()) { if (tray.isEmpty()) { trayAll = false; streamChoice = null } }
    // Drafts: what's picked and how it goes kept for when you're back; what's typed kept in the store, a moment after
    // you stop typing and as you leave. Never the words of a message being edited.
    LaunchedEffect(tray, streamChoice) {
        if (tray.isEmpty()) { Drafts.tray.remove(chatId); Drafts.stream.remove(chatId) }
        else { Drafts.tray[chatId] = tray; streamChoice?.let { Drafts.stream[chatId] = it } ?: Drafts.stream.remove(chatId) }
    }
    ChatDraftEffects(node, chatId, many, draftState, editingState, tray)
    // The offered copy as the Copied history noted it (just after it was copied): what it says, or its picture.
    val offerNoted = query(node, null as io.github.engineerdilnawaz.landrop.core.Copied?, offer, offerAt) {
        node.store.copied().firstOrNull()?.takeIf { offer != null && it.at >= offerAt && (it.image != null) == (offer != "text") }
    }
    /** A copied picture open full screen from the offer above the message box. */
    val copyViewingState = remember { mutableStateOf<MediaItem?>(null) }
    var copyViewing by copyViewingState
    fun pasteOffer() {
        val clip = system?.primaryClip ?: return
        PasteOffer.handled = system.primaryClipDescription?.timestamp ?: 0L
        val item = clip.getItemAt(0)
        if (offer == "image" || offer == "gif") item.uri?.let(pickers.adopt)
        else item.coerceToText(context)?.toString()?.takeIf { it.isNotBlank() }?.let { draft = if (draft.isBlank()) it else "$draft $it" }
        offer = null
    }
    /** The copy offered above the message box, put in the message: the words the Copied history noted, so the clipboard
     * isn't read for them; a picture with what's picked. */
    fun pasteCopy(words: String?) {
        if (words == null) return pasteOffer()
        PasteOffer.handled = offerAt
        draft = if (draft.isBlank()) words else "$draft $words"
        offer = null
    }
    val infoState = remember { mutableStateOf<Message?>(null) }
    var info by infoState
    /** Your own Lounge file, asked to be removed for everyone: confirmed in a sheet first. */
    val unsharingState = remember { mutableStateOf<String?>(null) }
    var unsharing by unsharingState
    /** How far past the newest message the list is pulled up, for a voice note; and each time it's held long enough. */
    var pulled by remember { mutableFloatStateOf(0f) }
    var pullStarts by remember { mutableIntStateOf(0) }
    /** Your own file others play or fetch from this phone: streamed in a chat, offered in the Lounge. Null if it isn't. */
    fun ownShared(m: Message?) = m?.takeIf { it.senderId == "self" && !it.deleted }?.attachment
        ?.takeIf { !it.removed && if (lounge) it.holder == null else it.live }
    /** Stops sharing those, or shares them again, as either kind is. */
    fun setShared(ids: List<String>, stop: Boolean) {
        if (lounge) ids.forEach { id -> if (stop) node.lounge.stopSharing(id) else node.lounge.shareAgain(id) }
        else node.paired.shareStreaming(ids, stop)
        toaster.show(if (stop) "Stopped sharing" else "Shared again")
    }
    val askState = remember { mutableStateOf<Ask?>(null) }
    var ask by askState
    val snippetState = remember { mutableStateOf<Snippet?>(null) }
    var snippet by snippetState
    // What's open full screen over the chat: photos and videos, an album's grid, or a PDF.
    val mediaState = remember { mutableStateOf<Pair<List<MediaItem>, Int>?>(null) }
    var media by mediaState
    /** One of an album's photos or videos, full screen among the rest; one its sender stopped sharing stays shut. */
    fun openAlbumItem(items: List<MediaItem>, i: Int) {
        val item = items.getOrNull(i)?.takeIf { !it.stopped } ?: return
        val open = items.filterNot { it.stopped }
        media = open to open.indexOf(item)
    }
    /** A file streamed to this phone, its sheet open: play it, or Save a copy. */
    val streamedState = remember { mutableStateOf<Pair<Message, Attach.File>?>(null) }
    var streamed by streamedState
    fun playStreamed(m: Message, a: Attach.File) {
        val at = m.attachment
        media = listOf(MediaItem(m.id, m.id.hashCode(), at?.ratio ?: (16f / 10f), at?.seconds ?: 0, false, whoSent(m.senderId, m.senderName), m.createdAt, a.name, a.stream, at?.thumb, sharp = a.preview, size = at?.size ?: 0)) to 0
    }
    // An album open as a page: who sent it and its message, read live so a stop or a share again shows as it happens.
    val albumState = remember { mutableStateOf<Pair<String, String>?>(null) }
    var album by albumState
    val pdfState = remember { mutableStateOf<String?>(null) }
    var pdf by pdfState
    val pdfUriState = remember { mutableStateOf<String?>(null) }
    var pdfUri by pdfUriState
    // A text, code, table or zip file open over the chat: its name, where it is, and how it's shown.
    val previewState = remember { mutableStateOf<Triple<String, String, Preview>?>(null) }
    var preview by previewState
    /** The file shown is only picked to send: it's on this phone already, so no Save or Share. */
    val previewingPickedState = remember { mutableStateOf(false) }
    var previewingPicked by previewingPickedState
    val folderState = remember { mutableStateOf<Attach.Folder?>(null) }
    var folder by folderState
    // A file LANDrop can't show, tapped: it asks before anything is copied.
    val cantShowState = remember { mutableStateOf<Pair<Message, Attach.File>?>(null) }
    var cantShow by cantShowState
    val audioState = remember { mutableStateOf<Pair<Message, Attach.Audio>?>(null) }
    var audio by audioState
    // A song or recording on its sender's phone plays from them full screen, as a video does, rather than asking to save it.
    fun listenStreamed(m: Message, a: Attach.File): Boolean {
        val stream = a.stream?.takeIf { m.attachment?.mimeType?.startsWith("audio/") == true } ?: return false
        audio = m to Attach.Audio(a.name, m.attachment?.seconds ?: 0, a.size, stream)
        return true
    }
    // The keyboard comes up only when you tap the message box or the search field, never by itself.
    fun startReply(m: Message?) { calm(); replyTo = m }

    // Open on screen, with the app in front: its messages are read, and need no notification.
    LifecycleResumeEffect(chatId) {
        app.openChat = chatId
        onPauseOrDispose { if (app.openChat == chatId) app.openChat = null }
    }
    // A new message at the bottom: follow it if you're already there or sent it. Older pages coming in don't move
    // anything, and the first page needs no scroll: the list starts at its newest.
    val newestId = newest?.id
    /** When the newest message seen came: the newest pages read again (after being let go, or a jump back) aren't new. */
    var newestSeenAt by remember(chatId) { mutableStateOf<Long?>(null) }
    // Whether the newest message was on screen before anything newer arrived: the list keeps its place on what it
    // showed, so after newer ones land it no longer looks like the bottom, and this remembers that it was.
    var wasAtEnd by remember(chatId) { mutableStateOf(true) }
    LaunchedEffect(list) { snapshotFlow { list.firstVisibleItemIndex <= 1 }.collect { wasAtEnd = it } }
    LaunchedEffect(newestId) {
        val newest = newest ?: return@LaunchedEffect
        val was = newestSeenAt
        newestSeenAt = maxOf(was ?: newest.createdAt, newest.createdAt)
        if (was != null && newest.createdAt > was && newestLoaded && (wasAtEnd || newest.senderId == "self")) {
            // Just opened (the rest of the chat landing a moment late): snap, so it opens at the newest. Later: glide.
            if (System.currentTimeMillis() - opened < 2000) list.scrollToItem(0) else list.animateScrollToItem(0)
        }
    }
    // Read up to the newest from them, by when it was sent: one that was held up arrives sent before what's already
    // here (your own reply since), so it isn't the newest in the chat, but it's still read once it's on screen.
    val newestTheirs = remember(items.itemSnapshotList) {
        items.itemSnapshotList.items.maxOfOrNull { (it as? ChatItem.Msg)?.shown?.takeIf { m -> m.senderId != "self" }?.createdAt ?: 0L }
    }
    LaunchedEffect(newestTheirs) {
        if (newestTheirs == null) return@LaunchedEffect
        if (lounge) node.lounge.read() else node.paired.read(chatId)
    }

    // In the Lounge, others' messages on screen with the app in front are said to be seen (gathered, once each): their
    // sender sees who in Message info. Albums count for every photo in them.
    val resumed = androidx.lifecycle.compose.LocalLifecycleOwner.current.lifecycle.currentStateAsState().value
        .isAtLeast(androidx.lifecycle.Lifecycle.State.RESUMED)
    LaunchedEffect(list, resumed) {
        if (!lounge || !resumed) return@LaunchedEffect
        snapshotFlow {
            list.layoutInfo.visibleItemsInfo.flatMap { v ->
                // What's drawn can still hold rows the list has just lost (a delete, a new page): only rows still in it.
                (v.index.takeIf { it < items.itemCount }?.let(items::peek) as? ChatItem.Msg)?.takeIf { it.shown.senderId != "self" && !it.shown.deleted }?.ids.orEmpty()
            }
        }.collect { ids -> node.lounge.seen(ids) }
    }
    // A note landing below the newest message (a history request answered, say) comes into view if you were at the bottom.
    val bottom = if (items.itemCount > 0) items.peek(0) else null
    LaunchedEffect(bottom?.key) { if (bottom is ChatItem.Gap && bottom.events.isNotEmpty() && wasAtEnd) list.animateScrollToItem(0) }
    // Search looks in the whole chat in the database, not just what's loaded: how many match (counted up to SEARCH_CAP),
    // and the one shown, the newest first, stepped from one to the next by the arrows.
    var matchCount by remember { mutableStateOf<Int?>(null) }
    var hit by remember { mutableStateOf<io.github.engineerdilnawaz.landrop.core.Store.SearchHit?>(null) }
    // Read from the store: the pinned message's page may not be loaded, or let go while you scroll.
    val pinnedMessage = keptQuery(node, pager.seen, "pinnedMessage", null as Message?, chatId, pinnedIds) { pinnedIds.asReversed().firstNotNullOfOrNull { node.store.message(it) } }

    /** Brings a message into the middle of the list and flashes it, first loading back far enough if it's older. */
    var pendingJump by remember { mutableStateOf<String?>(null) }
    fun jumpTo(id: String) {
        // Where it is now: a page coming in moves everything, so it's looked up again at each step, by its key.
        fun where() = items.itemSnapshotList.indexOfFirst { it?.key == id || (it as? ChatItem.Msg)?.bubbles?.any { b -> b.messages.any { m -> m.id == id } } == true }
        val i = where()
        if (i < 0) {
            pendingJump = id
            scope.launch {
                // Not loaded: the pages start again around it.
                val at = withContext(Dispatchers.IO) { node.store.bubbleAt(id) }
                if (at == null) { pendingJump = null; toaster.show("That message isn't on this phone", alert = true) }
                else pager.startAt(at)
            }
            return
        }
        // Its pages were just read around it: it's put straight in its place, before the list moves anywhere.
        val landing = pendingJump == id
        // The row it's drawn in: an album, or a photo with its words, is one row under its first message.
        val key = items.itemSnapshotList[i]?.key ?: id
        pendingJump = null
        if (landing) scope.launch {
            list.scrollToItem(where().takeIf { it >= 0 } ?: return@launch, -list.layoutInfo.viewportSize.height / 3)
            flash = null
            flash = key
        } else scope.launch {
            // It glides into place a third of the way down. From off screen it first lands most of a screen short of
            // there, on the side you're coming from, so the glide is always short, eased, and in the right direction.
            val height = list.layoutInfo.viewportSize.height
            val spot = height / 3
            if (list.layoutInfo.visibleItemsInfo.none { it.key == key }) {
                val at = where().takeIf { it >= 0 } ?: return@launch
                val older = at > list.firstVisibleItemIndex
                list.scrollToItem(at, -spot + if (older) -height * 6 / 10 else height * 6 / 10)
            }
            val seen = list.layoutInfo.visibleItemsInfo.firstOrNull { it.key == key }
            if (seen != null) list.animateScrollBy((seen.offset - spot).toFloat(), tween(560, easing = FastOutSlowInEasing))
            else where().takeIf { it >= 0 }?.let { list.animateScrollToItem(it, -spot) }
            flash = null
            flash = key
        }
    }
    // Others' edits not yet looked at: the pill takes you to each in turn, oldest first, and the one it took you to
    // flashes and fades, as any message jumped to does.
    val unseenEdits = keptQuery(node, pager.seen, "unseenEdits", emptyList<Pair<String, Long>>(), chatId) { node.store.unseenEdits(chatId) }
    fun nextEdit() {
        val (id, at) = unseenEdits.firstOrNull() ?: return
        calm()
        scope.launch(Dispatchers.IO) { node.store.markEditSeen(id, at) }
        jumpTo(id)
    }
    // Streams they stopped sharing or shared again, not yet looked at: a pill of its own, the same way.
    val unseenStreams = keptQuery(node, pager.seen, "unseenStreams", emptyList<io.github.engineerdilnawaz.landrop.core.Store.StreamNews>(), chatId) { node.store.unseenStreamNews(chatId) }
    fun nextStream() {
        val first = unseenStreams.firstOrNull() ?: return
        calm()
        // Its whole bubble is looked at: an album is one.
        val bubble = unseenStreams.filter { it.bubble == first.bubble }.map { it.id }
        scope.launch(Dispatchers.IO) { node.store.markStreamNewsSeen(bubble) }
        jumpTo(first.id)
    }
    // Both stacked with the offer over the message box, the newest on top.
    val editIcon = Ico.Edit
    val streamIcon = Ico.Stream
    val stackNotes = remember(unseenEdits, unseenStreams, editIcon, streamIcon) {
        listOfNotNull(
            unseenEdits.takeIf { it.isNotEmpty() }?.let { e ->
                StackNote("edits", e.maxOf { it.second }, editIcon, if (e.size == 1) "1 message edited" else "${e.size.grouped()} messages edited", ::nextEdit) {
                    val all = e; scope.launch(Dispatchers.IO) { node.store.markEditsSeen(all) }
                }
            },
            unseenStreams.takeIf { it.isNotEmpty() }?.let { n ->
                StackNote("streams", 0L, streamIcon, streamNewsText(n), ::nextStream) {
                    val all = n.map { it.id }; scope.launch(Dispatchers.IO) { node.store.markStreamNewsSeen(all) }
                }
            },
        )
    }
    LaunchedEffect(pendingJump, items.itemSnapshotList) {
        pendingJump?.takeIf { id -> items.itemSnapshotList.any { it?.key == id || (it as? ChatItem.Msg)?.bubbles?.any { b -> b.messages.any { m -> m.id == id } } == true } }?.let(::jumpTo)
    }
    LaunchedEffect(search) {
        hit = null; matchCount = null; match = 0
        if (search.isBlank()) return@LaunchedEffect
        val (count, first) = withContext(Dispatchers.IO) {
            val n = node.store.searchCount(chatId, search)
            n to (if (n == 0) null else node.store.searchStep(chatId, search, null, older = true, dense = n >= io.github.engineerdilnawaz.landrop.core.SEARCH_CAP))
        }
        matchCount = if (first == null) 0 else count
        hit = first
        first?.let { jumpTo(it.id) }
    }
    /** The next match older or newer than the one shown; past the last, the count is known exactly. */
    fun stepMatch(older: Boolean) {
        val from = hit ?: return
        val q = search
        scope.launch {
            val next = withContext(Dispatchers.IO) {
                node.store.searchStep(chatId, q, from, older, dense = (matchCount ?: 0) >= io.github.engineerdilnawaz.landrop.core.SEARCH_CAP)
            }
            if (q != search) return@launch
            if (next == null) { if (older) matchCount = match + 1; return@launch }
            hit = next
            match += if (older) 1 else -1
            jumpTo(next.id)
        }
    }
    // Opened from a notification: to its message, as a quote's jump does, or with their history question open.
    LaunchedEffect(go.landing) {
        when (val l = go.landing) {
            is Landing.Message -> if (l.chatId == chatId) { go.landing = null; jumpTo(l.id) }
            is Landing.Ask -> if (l.chatId == chatId) { go.landing = null; if (theyAsk != null) answering = true }
            else -> {}
        }
    }

    fun togglePick(id: String) { calm(); picked = if (id in picked) picked - id else picked + id }

    // Reactions: the bar over a held bubble, who reacted (from a bubble's chips), and the whole picker from the bar's ➕.
    val reactBar = remember { ReactBar() }
    var reactionsOf by remember { mutableStateOf<Message?>(null) }
    var reactMore by remember { mutableStateOf<Message?>(null) }
    /** Whether this phone's person can react to `m` here: not deleted, and a chat that can still hear it. */
    fun canReact(m: Message) = !m.deleted && !unpaired && !leftGroup && hostedGuest?.removed != true && !elsewhere(m) &&
        io.github.engineerdilnawaz.landrop.core.chatMembers(chatId) == null
    fun react(m: Message, chosen: String) = node.react(m, io.github.engineerdilnawaz.landrop.core.pickedReaction(m.reactions.firstOrNull { it.by == "self" }?.emoji, chosen))
    fun togglePinChat() {
        val on = chatId in pinnedChats
        if (!on && pinnedChats.size >= 2) { toaster.show("You can pin up to 2 chats. Unpin one first.", alert = true); return }
        node.scope.launch { node.store.setList("pinned_chats", if (on) pinnedChats - chatId else pinnedChats + chatId) }
    }
    fun togglePinMessage(id: String) {
        node.scope.launch { node.store.setList("pinned_messages:$chatId", if (id in pinnedIds) pinnedIds - id else pinnedIds + id) }
    }
    val soon = { what: String -> toaster.show("$what is coming soon") }
    val notYet = { toaster.show("That file isn't on this phone yet") }
    fun chatMedia() = loaded.value.let { mediaOf(it.messages, it.attachments) }
    // Saving: photos and videos go to the Gallery's LANDrop album, other files to Downloads; what's on this phone is
    // copied there, what's still only on the other device comes later.
    fun save(a: Attach, name: String? = null) {
        if (a is Attach.Photo || a is Attach.Video) {
            val video = a is Attach.Video
            val uri = (a as? Attach.Photo)?.uri ?: (a as? Attach.Video)?.uri
            if (uri == null) { notYet(); return }
            val fileName = name ?: if (video) "Video.mp4" else "Photo.jpg"
            scope.launch { if (saveToGallery(context, uri, fileName, video)) toaster.show("Saved to Gallery") else toaster.show("Couldn't save to Gallery", alert = true) }
            return
        }
        val (uri, fileName) = when (a) {
            is Attach.File -> a.uri to a.name
            is Attach.Audio -> a.asset to a.name
            else -> null to ""
        }
        if (uri == null) { notYet(); return }
        scope.launch {
            if (saveToDownloads(context, uri, fileName)) toaster.show("Saved $fileName to Downloads")
            else toaster.show("Couldn't save $fileName", alert = true)
        }
    }
    /**
     * A file LANDrop can't show: the first tap saves it to Downloads, every tap after opens that copy in the app for
     * its kind (an APK in the installer), unless it's been deleted from there since.
     */
    fun openOrDownload(m: Message, a: Attach.File) {
        val uri = a.uri ?: return notYet()
        val mime = android.webkit.MimeTypeMap.getSingleton().getMimeTypeFromExtension(a.name.substringAfterLast('.', "").lowercase())
            ?: node.store.message(m.id)?.attachment?.mimeType
        val open = { at: String -> openOutside(context, at, mime) { toaster.show(it, alert = true) } }
        scope.launch {
            val kept = node.store.setting("downloaded:${m.id}")?.takeIf { at ->
                kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
                    runCatching { context.contentResolver.openFileDescriptor(android.net.Uri.parse(at), "r")?.use { true } }.getOrNull() == true
                }
            }
            if (kept != null) return@launch open(kept)
            val saved = downloadTo(context, uri, a.name)?.toString() ?: return@launch toaster.show("Couldn't save ${a.name}", alert = true)
            node.save { store.setSetting("downloaded:${m.id}", saved) }
            toaster.show("Saved ${a.name} to Downloads", action = "Open") { open(saved) }
        }
    }
    // A picture goes on the clipboard under a proper name, so any app can paste it.
    fun putPictureOnClipboard(m: Message, uri: String) {
        val a = node.store.message(m.id)?.attachment
        scope.launch {
            if (copyPicture(context, m.id, uri, a?.mimeType, a?.name)) { node.paired.copied(m); toaster.show("Picture copied") }
            else toaster.show("Couldn't copy that picture", alert = true)
        }
    }
    /** A picked file LANDrop can show, shown as a received one would be, but with no Save: it's on this phone already. */
    fun previewPicked(p: Picked, kind: Preview) {
        previewingPicked = true
        if (kind == Preview.Pdf) { pdf = p.name; pdfUri = p.uri } else preview = Triple(p.name, p.uri, kind)
    }
    /**
     * A face in the Lounge, tapped: like a laptop, it opens your chat with them; a LANDrop nearby you're not paired with
     * asks to connect; anyone else joined a laptop's LANDrop in a browser, which the phone can't reach.
     */
    val browserGuestState = remember { mutableStateOf<Message?>(null) }
    var browserGuest by browserGuestState
    fun openSender(m: Message) {
        if (m.senderId == "self") return
        scope.launch {
            val pairedWith = withContext(Dispatchers.IO) { node.store.paired() }.any { it.id == m.senderId && !it.unpaired }
            when {
                pairedWith -> go.chat(pairChatId(m.senderId))
                node.peers.here.value.containsKey(m.senderId) ->
                    try { node.pairing.start(m.senderId) } catch (e: PeerError) { toaster.show(e.message, alert = true) }
                else -> browserGuest = m
            }
        }
    }
    // @mentions here: the group's members or whoever has spoken in the Lounge. A tap opens your chat with someone
    // you're paired with; anyone else shows who they are, to connect, and the groups you share.
    val groupPeople = query(node, emptyList<Mentionable>(), chatId, group) {
        group?.let { g -> g.members.filter { it != selfId }.map { Mentionable(it, Groups.nameOf(g, it, node.store::byId)) } }.orEmpty()
    }
    // In the Lounge, whoever said something in what's held.
    val loungePeople = remember(lounge, items.itemSnapshotList) {
        if (!lounge) emptyList() else items.itemSnapshotList.items.mapNotNull { (it as? ChatItem.Msg)?.shown?.takeIf { m -> m.senderId != "self" } }
            .associate { it.senderId to it.senderName }.map { Mentionable(it.key, it.value) }
    }
    val selfName = remember { runCatching { node.selfName() }.getOrDefault("") }
    var person by remember { mutableStateOf<Mentionable?>(null) }
    // A tapped name two or more here share: who they are, to pick one.
    var choosing by remember { mutableStateOf<List<Mentionable>?>(null) }
    fun openMentioned(who: Mentionable) {
        scope.launch {
            val pairedWith = withContext(Dispatchers.IO) { runCatching { node.store.paired() }.getOrDefault(emptyList()) }.any { it.id == who.id && !it.unpaired }
            if (pairedWith) go.chat(pairChatId(who.id)) else person = who
        }
    }
    val mentions = remember(groupPeople, loungePeople, selfName) {
        if (!lounge && !inGroup) null else {
            val here = if (lounge) loungePeople else groupPeople
            Mentions(here, selfName) { who ->
                val same = here.filter { sameName(it.name, who.name) }
                if (same.size > 1) choosing = same else openMentioned(who)
            }
        }
    }
    choosing?.let { same -> MentionChooser(same, onPick = { choosing = null; openMentioned(it) }) { choosing = null } }
    reactMore?.let { m -> ReactionPickerSheet(onPick = { react(m, it) }, onDismiss = { reactMore = null }) }
    reactionsOf?.let { m ->
        // Each reactor's name, read off the screen's thread once for the sheet.
        val names by androidx.compose.runtime.produceState(emptyMap<String, String>(), m) {
            value = withContext(Dispatchers.IO) {
                m.reactions.associate { r ->
                    r.by to when {
                        r.by == "self" -> "You"
                        r.by == "guest" -> hostedGuest?.name ?: name
                        lounge -> node.store.loungeName(r.by) ?: "Someone on the Wi-Fi"
                        inGroup -> group?.names?.get(r.by) ?: node.store.byId(r.by)?.name ?: "Someone"
                        else -> device?.name ?: name
                    }
                }
            }
        }
        ReactionsSheet(m, names, onRemove = if (canReact(m)) ({ node.react(m, null) }) else null, onDismiss = { reactionsOf = null })
    }
    person?.let { who -> PersonSheet(node, who, go, onConnect = {
        person = null
        scope.launch { try { node.pairing.start(who.id) } catch (e: PeerError) { toaster.show(e.message, alert = true) } }
    }) { person = null } }
    // Who came into the Lounge while it's open, each said under the header for a few seconds, one at a time. Those here
    // already when it opened aren't news; the Lounge leaves out reconnects and this phone itself.
    val joining = remember(chatId) { mutableStateListOf<io.github.engineerdilnawaz.landrop.core.Seen>() }
    LaunchedEffect(chatId) {
        if (lounge) node.lounge.joined.collect { who -> if (joining.none { it.id == who.id }) joining.add(who) }
    }
    val showing = joining.firstOrNull()
    LaunchedEffect(showing) {
        if (showing == null) return@LaunchedEffect
        delay(JOINED_SHOWN_MS)
        joining.remove(showing)
    }
    val openWhenHere = remember { mutableStateListOf<String>() }
    // Files looked at from their sender's device, and how far each has come in.
    val peeks = remember { androidx.compose.runtime.mutableStateMapOf<String, Float>() }
    /** Keeps a copy here of a file on its sender's device: a stream's saved, a Lounge file's downloaded. */
    fun keep(m: Message, a: Attach.File) {
        if (a.streamed) { node.paired.keepStreamed(m.id); toaster.show("Saving a copy") } else { node.lounge.want(m.id); toaster.show("Downloading") }
    }
    /** Opens a file on its sender's device in LANDrop's own viewer, read whole into the cache first, kept nowhere. */
    fun peek(m: Message, a: Attach.File, kind: Preview) {
        val url = a.stream ?: return
        if (m.id in peeks) return
        peeks[m.id] = 0f
        scope.launch {
            val got = runCatching { peekFile(context, url, m.id, a.name, a.size) { peeks[m.id] = it } }
            peeks.remove(m.id)
            got.onSuccess { f ->
                val uri = android.net.Uri.fromFile(f).toString()
                // Not kept here: Save and Share in the viewer would make it so; the card's button does that.
                previewingPicked = true
                if (kind == Preview.Pdf) { pdf = a.name; pdfUri = uri } else preview = Triple(a.name, uri, kind)
            }.onFailure { toaster.show("Couldn't open it from ${m.senderName}", alert = true) }
        }
    }
    fun openAttachment(m: Message, a: Attach) {
        // Streamed to this phone: a video plays from its sender straight away (Save a copy is in the player); anything
        // else opens its sheet, to save a copy.
        if (a is Attach.File && a.streamed) {
            if (a.state == FileState.Sending) return
            // Stopped by its sender: nothing to open until they share it again.
            if (m.attachment?.stopped == true) return toaster.show("${m.senderName} stopped sharing it")
            if (a.video && a.stream != null) return playStreamed(m, a)
            if (listenStreamed(m, a)) return
            // A photo opens full screen, read from its sender.
            if (a.stream != null && isPhotoName(a.name)) {
                val at = m.attachment
                media = listOf(MediaItem(m.id, m.id.hashCode(), at?.ratio ?: (4f / 3f), null, a.name.endsWith(".gif", true), whoSent(m.senderId, m.senderName), m.createdAt, a.name, a.stream, at?.thumb, sharp = a.preview)) to 0
                return
            }
            // A PDF, text or table opens from them to look at; anything else asks to save a copy.
            if (a.stream != null) previewOf(a.name)?.let { return peek(m, a, it) }
            streamed = m to a
            return
        }
        // A Lounge video whose sender is here plays straight from them; anything else on its sender's LANDrop is
        // fetched, now or once they're back, and opens by itself when it comes while this chat is open.
        if (a is Attach.File && a.state == FileState.Remote) {
            if (a.video && a.stream != null) {
                val at = m.attachment
                media = listOf(MediaItem(m.id, m.id.hashCode(), at?.ratio ?: (16f / 10f), at?.seconds ?: 0, false, whoSent(m.senderId, m.senderName), m.createdAt, a.name, a.stream, at?.thumb, sharp = a.preview, size = at?.size ?: 0)) to 0
                return
            }
            if (listenStreamed(m, a)) return
            // A photo is fetched and opens once here; a PDF, text or table opens from them to look at; anything else asks.
            if (!a.video && isPhotoName(a.name)) {
                if (a.download) node.lounge.want(m.id)
                if (a.stream != null) openWhenHere += m.id
                return
            }
            if (a.stream != null) previewOf(a.name)?.let { return peek(m, a, it) }
            streamed = m to a
            return
        }
        // An album with Lounge photos still to fetch: the tap fetches them; opened once they're here.
        if (a is Attach.Album && a.fetch.isNotEmpty()) { scope.launch { wholeAlbum(a).fetch.forEach(node.lounge::want) }; return }
        when (a) {
            is Attach.Photo, is Attach.Video -> chatMedia().let { all -> media = all to all.indexOfFirst { it.key == m.id }.coerceAtLeast(0) }
            is Attach.Album -> whoSent(m.senderId, m.senderName).let { from -> album = from to m.id }
            is Attach.Audio -> audio = m to a
            is Attach.Folder -> if (a.uri != null) folder = a
            // What LANDrop can show opens here; anything else asks first: another app, or Downloads.
            is Attach.File -> when (val kind = previewOf(a.name)) {
                Preview.Pdf -> if (a.uri != null) { previewingPicked = false; pdf = a.name; pdfUri = a.uri } else notYet()
                null -> if (a.uri != null) cantShow = m to a else notYet()
                else -> if (a.uri != null) { previewingPicked = false; preview = Triple(a.name, a.uri, kind) } else notYet()
            }
            else -> Unit
        }
    }
    // Fetched while the chat is open: it opens, as the tap asked.
    LaunchedEffect(version, progress) {
        for (id in openWhenHere.toList()) {
            val m = withContext(Dispatchers.IO) { node.store.message(id) } ?: continue
            val came = attachFor(m)?.takeIf { it is Attach.Photo || it is Attach.Video || (it is Attach.File && it.state == FileState.Ready) } ?: continue
            openWhenHere -= id
            openAttachment(m, came)
        }
    }
    var historyChoice by remember { mutableStateOf(false) }
    val askHistory = {
        if (unpaired) toaster.show("You're no longer paired with $name. Pair again to ask.", alert = true)
        else historyChoice = true
    }
    if (answering && theyAsk != null) HistoryAnswer(theyAsk, { answering = false }) { allow ->
        answering = false
        node.paired.answerHistory(theyAsk.deviceId, theyAsk.requestId, allow)
        toaster.show(if (allow) "Sending your history to $name" else "Declined")
    }
    if (historyChoice) HistoryChoice(name, { historyChoice = false }) { files ->
        historyChoice = false
        node.paired.askHistory(chatId, files)
        toaster.show("Asked $name. Nothing comes until they allow it.")
    }

    val forwardState = remember { mutableStateOf(false) }
    var forward by forwardState
    LaunchedEffect(actions, forward, ask, info) {
        if (swiped != null && !actions && !forward && ask == null && info == null) swiped = null
    }

    BackHandler(picked.isNotEmpty() || searching) {
        if (picked.isNotEmpty()) picked = emptySet() else { searching = false; search = ""; typed = "" }
    }
    // The bar is for the one message it was opened over: picking more, or none, closes it.
    LaunchedEffect(picked) { reactBar.target?.let { if (picked != setOf(it.message.id)) reactBar.close() } }

    // One audio at a time in this chat; leaving the chat stops it.
    val player = rememberPlayer(chatId)
    // The playing one scrolled out of sight: a small player floats over the messages to pause it or go back to it. One
    // of an album's songs has no player in its bubble (its first's id is the album's row), so it floats there too.
    val offScreen by remember(player) {
        derivedStateOf {
            player.current?.let { id -> list.layoutInfo.visibleItemsInfo.none { it.key == id && it.index < items.itemCount && (items.peek(it.index) as? ChatItem.Msg)?.shown?.albumId == null } } == true
        }
    }

    // Scrolled up from the newest: a button back down, counting what arrived from them since.
    val atBottom by remember(newestLoaded) { derivedStateOf { newestLoaded && list.firstVisibleItemIndex <= 1 } }
    // Back to the newest from pages opened further back: they start again from the newest, then the list goes there.
    var toNewest by remember { mutableStateOf(false) }
    LaunchedEffect(newestLoaded, toNewest) { if (newestLoaded && toNewest) { list.scrollToItem(0); toNewest = false } }
    // Your own sent while you're further back than the pages reach: back to the newest to see it go, as when they do.
    val lastHere = lastByChat[chatId]
    var lastHereId by remember(chatId) { mutableStateOf<String?>(null) }
    LaunchedEffect(lastHere?.id) {
        val was = lastHereId
        lastHereId = lastHere?.id
        if (was != null && lastHere?.senderId == "self" && !newestLoaded) { toNewest = true; pager.startAt(null) }
    }
    var seenUpTo by remember(chatId) { mutableStateOf(Long.MAX_VALUE) }
    LaunchedEffect(atBottom, newestId) { if (atBottom) newest?.let { seenUpTo = it.createdAt } }
    // Counted in the store: the newest pages may have been let go while you're further back.
    val newBelow = query(node, 0, chatId, atBottom, seenUpTo) { if (atBottom || seenUpTo == Long.MAX_VALUE) 0 else node.store.fromOthersAfter(chatId, seenUpTo) }
    // The day of the topmost message on screen, unless that's already a day label.
    val floatingDay by remember {
        derivedStateOf {
            list.layoutInfo.visibleItemsInfo.lastOrNull()?.index?.takeIf { it < items.itemCount }?.let { (items.peek(it) as? ChatItem.Msg)?.shown?.createdAt }
        }
    }
    var showDay by remember { mutableStateOf(false) }
    LaunchedEffect(list.isScrollInProgress) { if (list.isScrollInProgress) showDay = true else { delay(1200); showDay = false } }
    // The list moving under it (a new message, a jump) closes the reaction bar.
    LaunchedEffect(list.isScrollInProgress) { if (list.isScrollInProgress) reactBar.close() }

    // Read only by the clocks of messages waiting to send: the list itself never recomposes as sends start and stop.
    val sendingNow = node.paired.sendingNow.collectAsStateWithLifecycle()
    // One clock for the whole chat, moved on every 10 s: a waiting message turns stuck (Send again) within that of a minute.
    val minuteNow = remember { androidx.compose.runtime.mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(Unit) { while (true) { delay(10_000); minuteNow.longValue = System.currentTimeMillis() } }
    val restore = rememberRestore(node)
    // Off the main thread, and again as what the phone said it can do changes.
    val canCall = query(node, false, chatId) { node.paired.canCall(chatId) }
    val callMic = rememberCallMic()
    // The header's call button, and a tap on a call's row in the chat.
    val callBack: (() -> Unit)? = if (canCall) ({
        callMic {
            val calls = callsOf(node)
            if (calls == null) toaster.show("Calls aren't ready yet", alert = true)
            else if (!calls.start(deviceId)) toaster.show("You're already on a call")
        }
    }) else null
    CompositionLocalProvider(LocalPlayer provides player, LocalMentions provides mentions, LocalReactBar provides reactBar, LocalSendingNow provides sendingNow, LocalMinuteNow provides minuteNow) {
    Box(Modifier.fillMaxSize()) {
        ChatWallpaper(LocalLook.current.wallpaper, Modifier.fillMaxSize())
        Column(Modifier.fillMaxSize()) {
            ChatHeaderState(
                node = node,
                chatId = chatId,
                go = go,
                name = name,
                lounge = lounge,
                mine = mine,
                many = many,
                inGroup = inGroup,
                unpaired = unpaired,
                device = device,
                deviceId = deviceId,
                heard = heard,
                offline = offline,
                typing = typing,
                group = group,
                groupLine = groupLine,
                pinnedIds = pinnedIds,
                loaded = loaded,
                matchCount = matchCount,
                stepMatch = ::stepMatch,
                picked = pickedState,
                copying = copyingState,
                forward = forwardState,
                actions = actionsState,
                searching = searchingState,
                typed = typedState,
                search = searchState,
                match = matchState,
                groupInfo = groupInfoState,
                menu = menuState,
                calm = ::calm,
                togglePinMessage = ::togglePinMessage,
                onCall = callBack,
            ).ChatHeader()

            ChatBannersState(
                node = node,
                chatId = chatId,
                go = go,
                name = name,
                lounge = lounge,
                many = many,
                relayed = relayed,
                unpaired = unpaired,
                deviceId = deviceId,
                heard = heard,
                offline = offline,
                joining = joining,
                theyAsk = theyAsk,
                asked = asked,
                pinnedMessage = pinnedMessage,
                pinnedAttach = remember(pinnedMessage, progress, here, kept) { pinnedMessage?.let(::attachFor) },
                picked = picked,
                searching = searching,
                netChips = netChips,
                netFilter = netFilter,
                toaster = toaster,
                answering = answeringState,
                pickingNet = pickingNetState,
                choosingNet = choosingNetState,
                draft = draftState,
                replyTo = replyToState,
                calm = ::calm,
                openMentioned = ::openMentioned,
                togglePinMessage = ::togglePinMessage,
                jumpTo = ::jumpTo,
                toldWaiting = ::toldWaiting,
            ).ChatBanners()

            // At the newest message, pulled on past it and held: a voice note starts recording, hands-free.
            val canPullVoice = !unpaired && !leftGroup && editing == null && picked.isEmpty()
            val pullRoom = with(LocalDensity.current) { PULL_VOICE_DP.dp.toPx() }
            // A pull that began with the keyboard or the emoji picker up only puts them away: it never records.
            val pullHeld = remember { booleanArrayOf(false) }
            val imeNow = androidx.compose.foundation.layout.WindowInsets.ime
            val pullVoice = remember(pullRoom) {
                object : androidx.compose.ui.input.nestedscroll.NestedScrollConnection {
                    override fun onPostScroll(consumed: androidx.compose.ui.geometry.Offset, available: androidx.compose.ui.geometry.Offset, source: androidx.compose.ui.input.nestedscroll.NestedScrollSource): androidx.compose.ui.geometry.Offset {
                        if (!canPullVoice || pullHeld[0] || source != androidx.compose.ui.input.nestedscroll.NestedScrollSource.UserInput || list.canScrollBackward) return androidx.compose.ui.geometry.Offset.Zero
                        // The finger going up past the newest message (the list runs bottom up) pulls; going back down lets go.
                        if (available.y < 0f || pulled > 0f) {
                            pulled = (pulled - available.y).coerceIn(0f, pullRoom * 1.15f)
                            return androidx.compose.ui.geometry.Offset(0f, available.y)
                        }
                        return androidx.compose.ui.geometry.Offset.Zero
                    }
                    override fun onPreScroll(available: androidx.compose.ui.geometry.Offset, source: androidx.compose.ui.input.nestedscroll.NestedScrollSource): androidx.compose.ui.geometry.Offset {
                        // Pulling back down first unwinds the pull, before the list moves.
                        if (pulled > 0f && available.y > 0f && source == androidx.compose.ui.input.nestedscroll.NestedScrollSource.UserInput) {
                            val take = minOf(available.y, pulled); pulled -= take
                            return androidx.compose.ui.geometry.Offset(0f, take)
                        }
                        return androidx.compose.ui.geometry.Offset.Zero
                    }
                    override suspend fun onPreFling(available: androidx.compose.ui.unit.Velocity): androidx.compose.ui.unit.Velocity {
                        // Let go: it's off, unless it already started.
                        pulled = 0f
                        return androidx.compose.ui.unit.Velocity.Zero
                    }
                }
            }
            // Followed at once while pulled; eased back down once let go.
            val rise by androidx.compose.animation.core.animateFloatAsState(
                pulled, if (pulled > 0f) androidx.compose.animation.core.snap() else androidx.compose.animation.core.spring(0.75f, 400f), label = "pull",
            )
            Box(Modifier.weight(1f).fillMaxWidth().clipToBounds().nestedScroll(pullVoice)) {
            LazyColumn(
                // A tap on the wallpaper between messages puts the keyboard away; taps on messages are theirs.
                // Any touch on the messages (a tap, a hold, a swipe, a scroll) puts the keyboard away first.
                // Pulled for a voice note: the messages rise with the finger, leaving room under them for the hint.
                Modifier.fillMaxSize().graphicsLayer { translationY = -rise }.pointerInput(Unit) {
                    awaitEachGesture {
                        awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
                        pullHeld[0] = imeNow.getBottom(this) > 0 || emojiOpenState.value
                        calm()
                    }
                },
                state = list,
                reverseLayout = true,
                // A short chat starts at the top, the card just under the header; a long one fills up from the bottom.
                verticalArrangement = Arrangement.Top,
                contentPadding = listPadding,
            ) {
                items(items.itemCount, key = items.itemKey { it.key }, contentType = items.itemContentType { it::class }) { i ->
                    // Read by index, so Paging reads the next page by what's drawn.
                    when (val row = items[i]) {
                        is ChatItem.Msg -> {
                            val m = row.shown
                            // The messages either side, past the notes or day between: a run is drawn as one.
                            fun near(step: Int) = (items.peek(i + step) as? ChatItem.Msg ?: (i + 2 * step).takeIf { it in 0 until items.itemCount }?.let { items.peek(it) as? ChatItem.Msg }?.takeIf { items.peek(i + step) is ChatItem.Gap })?.shown
                            val older = if (i + 1 < items.itemCount) near(1) else null
                            val newer = if (i > 0) near(-1) else null
                            val first = older == null || !sameRun(older, m)
                            val last = newer == null || !sameRun(m, newer)
                            val (f, quotedAttach) = remember(row, progress, here, holders, present, kept) { drawn(row) }
                            // Only a row with a file still to come: a text row starts nothing.
                            if (needsPreview(row)) LaunchedEffect(row, holders, present) { makePreviews(row) }
                            val attach = f.attachments[m.id]
                            // A call's row: a tap calls back, a hold offers Delete for me alone.
                            if (m.call != null) CallBubble(m, first, onCall = callBack, onHold = { if (picked.isEmpty()) { calm(); swiped = m.id; ask = Ask.Remove } }) { ChatFace(m, many, name, device?.face ?: deviceId, deviceId, ::openSender) }
                            else if (m.deleted || m.attachment?.removed == true) DeletedBubble(m, first, f.members[m.id]?.size ?: 1) { ChatFace(m, many, name, device?.face ?: deviceId, deviceId, ::openSender) } else ChatBubble(
                                m = m,
                                theyRead = theyRead,
                                first = first,
                                last = last,
                                pinned = m.id in pinnedIds,
                                picked = m.id in picked,
                                picking = picked.isNotEmpty(),
                                highlighted = flash == m.id,
                                query = if (searching) search else "",
                                animate = m.createdAt > opened,
                                // Unpaired, there's nowhere to reply, so a swipe right does nothing.
                                onReply = { if (!unpaired && !elsewhere(m)) startReply(m) },
                                onPick = { if (!elsewhere(m)) togglePick(m.id) },
                                onActions = { if (!elsewhere(m)) { calm(); swiped = m.id; actions = true } },
                                failed = false,
                                // Paired chats and groups: what waits there is in the outbox, and Restore can help it go.
                                stuckable = !lounge && !mine && !hosted && !unpaired,
                                onRetry = {
                                    calm()
                                    when {
                                        m.attachment?.status == "failed" -> node.scope.launch {
                                            node.paired.retryFile(m.id).join()
                                            if (node.store.message(m.id)?.attachment?.status == "failed") toaster.show("Couldn't read that file. Send it again", alert = true)
                                        }
                                        // Refused: once more, in case that device was updated.
                                        m.refused -> scope.launch {
                                            val again = node.paired.sendAgain(m.id).await()
                                            if (again.isNotEmpty()) toaster.show("${again.distinct().joinToString(" and ")} couldn't take this message", alert = true)
                                        }
                                        // Waiting over a minute: sent to at once, and Restore connection for it (blockers asked first).
                                        else -> scope.launch { restore(node.paired.tryNow(m.id).await().singleOrNull()) }
                                    }
                                },
                                onQuote = { calm(); jumpTo(it) },
                                // Being read from its sender to look at: its ring shows how far.
                                attach = peeks[m.id]?.let { p -> (attach as? Attach.File)?.copy(state = FileState.Sending, progress = p) } ?: attach,
                                onKeep = { (attach as? Attach.File)?.let { keep(m, it) } },
                                onSoon = { calm(); soon(it) },
                                onSnippet = { calm(); snippet = it },
                                onOpen = { calm(); attach?.let { a -> openAttachment(m, a) } },
                                quote = row.quoted?.let { o -> previewOf(o, quotedAttach) to quotedAttach },
                                onOpenItem = { n -> calm(); (attach as? Attach.Album)?.let { a -> scope.launch { openAlbumItem(albumItems(m, wholeAlbum(a), whoSent(m.senderId, m.senderName)), n) } } },
                                // Your own streamed file, an album opened up: stopped when all of it is; Stop sharing and Share
                                // again right on it.
                                streamStopped = if (m.senderId != "self") null else row.messages.mapNotNull(::ownShared).takeIf { it.isNotEmpty() }?.all { it.ended },
                                onStreamSharing = { stop -> setShared(f.expand(listOf(m.id)), stop) },
                                onSave = {
                                    calm()
                                    // Streamed to this phone: a copy is saved from its sender.
                                    if (m.attachment?.live == true && m.senderId != "self") { node.paired.keepStreamed(m.id); toaster.show("Saving a copy") }
                                    else attach?.let { save(it, m.attachment?.name) }
                                },
                                onCopyPicture = (attach as? Attach.Photo)?.uri?.let { uri -> { calm(); putPictureOnClipboard(m, uri) } },
                                onCopied = { node.paired.copied(m) },
                                onCopyChoice = { calm(); swiped = m.id; copying = true },
                                avatar = { ChatFace(m, many, name, device?.face ?: deviceId, deviceId, ::openSender) },
                                sender = if (many) m.senderName else null,
                                // In a group, they turn once every member this phone reaches has it, and has read it.
                                // In the Lounge only while one waits for its Wi-Fi: its clock.
                                ticks = !many || inGroup || (lounge && !m.delivered),
                                onHold = { at -> if (picked.isEmpty() && at != null && canReact(m)) reactBar.open(ReactTarget(m, at, m.senderId == "self")) },
                                onReactions = { calm(); reactionsOf = m },
                            )
                        }
                        // Over a message: the card at the top of the chat, its day, then the notes said just before it;
                        // in a chat with no messages, the invitation to say hi under the notes.
                        is ChatItem.Gap -> Column(Modifier.fillMaxWidth()) {
                            if (row.top) if (lounge) LoungeScopeCard() else if (mine) MineScopeCard() else if (inGroup) GroupScopeCard(node.store.group(chatId)?.members.orEmpty().filter { node.paired.cantDoGroups(it) }.mapNotNull { node.store.byId(it)?.name }) { calm(); groupInfo = true } else if (hosted) GuestScopeCard(name) else ScopeCard(
                                name, waiting = asked != null, canAsk = anyMessage && !unpaired, onAsk = askHistory,
                                onStop = { node.paired.stopWaiting(chatId); toaster.show("Stopped waiting for $name") },
                            )
                            row.day?.let { DayChip(it) }
                            if (row.events.isNotEmpty()) EventChips(row.events, name)
                            if (row.hi && !unpaired) SayHi(lounge, mine, name, Modifier.fillMaxWidth().padding(vertical = 24.dp)) { calm(); if (lounge) loungeSay("👋") else node.paired.sendText(chatId, "👋") }
                        }
                        null -> Unit
                    }
                }
            }

            // Nothing said yet: a quiet nudge in the middle, with a wave to start it; below the notes when there are some.
            if (ready && !anyMessage && !unpaired && (bottom as? ChatItem.Gap)?.hi != true) SayHi(
                lounge, mine, name, Modifier.align(Alignment.Center).padding(vertical = 24.dp),
            ) { calm(); if (lounge) loungeSay("👋") else node.paired.sendText(chatId, "👋") }

            // While scrolling, the day of the topmost message floats at the top, clear of the header's dome (24dp), then fades once you stop.
            androidx.compose.animation.AnimatedVisibility(
                showDay && floatingDay != null, Modifier.align(Alignment.TopCenter),
                enter = fadeIn(tween(150)), exit = fadeOut(tween(300)),
            ) { floatingDay?.let { DayChip(it, top = 32.dp) } }

            // Pulled past the newest message: an arrow stretches up with the pull, and once it's all the way, held a
            // moment, a voice note starts. Let go before then and it's gone.
            val stretch = (rise / pullRoom).coerceIn(0f, 1f)
            val armed = stretch >= 1f
            val haptics = androidx.compose.ui.platform.LocalHapticFeedback.current
            val held = remember { androidx.compose.animation.core.Animatable(0f) }
            LaunchedEffect(armed) {
                if (!armed) { held.snapTo(0f); return@LaunchedEffect }
                haptics.performHapticFeedback(androidx.compose.ui.hapticfeedback.HapticFeedbackType.GestureThresholdActivate)
                held.animateTo(1f, tween(PULL_VOICE_HOLD_MS, easing = androidx.compose.animation.core.LinearEasing))
                pulled = 0f
                pullStarts++
            }
            // In the room the risen messages leave, between them and the composer.
            if (rise > 1f) PullVoiceHint(
                stretch, held.value,
                Modifier.align(Alignment.BottomCenter).fillMaxWidth()
                    .padding(bottom = 8.dp).offset { androidx.compose.ui.unit.IntOffset(0, -footer) }
                    .height(with(LocalDensity.current) { rise.toDp() }),
            )

            // Bottom right, over the messages: the playing audio once it's out of sight, then the way back to the newest.
            Column(Modifier.align(Alignment.BottomEnd).padding(end = 12.dp, bottom = 4.dp).offset { androidx.compose.ui.unit.IntOffset(0, -(footer - pasteStrip).coerceAtLeast(0)) }, horizontalAlignment = Alignment.End) {
                androidx.compose.animation.AnimatedVisibility(
                    offScreen,
                    enter = fadeIn(tween(200)) + scaleIn(tween(200), initialScale = 0.9f), exit = fadeOut(tween(160)) + scaleOut(tween(160), targetScale = 0.9f),
                ) { MiniPlayer(player, Modifier.padding(bottom = 10.dp)) }
                androidx.compose.animation.AnimatedVisibility(
                    !atBottom,
                    enter = fadeIn(tween(200)) + scaleIn(tween(200), initialScale = 0.8f), exit = fadeOut(tween(160)) + scaleOut(tween(160), targetScale = 0.8f),
                ) {
                    ToNewest(newBelow) {
                        calm()
                        if (!newestLoaded) { toNewest = true; pager.startAt(null) }
                        else scope.launch {
                            // From far up, land near the bottom first, then glide the rest.
                            if (list.firstVisibleItemIndex > 30) list.scrollToItem(12)
                            list.animateScrollToItem(0)
                        }
                    }
                }
            }

            // Floating over the messages like the tab bar: they scroll on behind it, and it measures itself so the
            // newest one still clears it.
            // A soft dark fade under it, so the messages passing behind read as behind.
            Column(
                Modifier.align(Alignment.BottomCenter).fillMaxWidth().onSizeChanged { footer = it.height }
                    .background(if (colors.dark) Brush.verticalGradient(0f to Color.Transparent, 0.35f to colors.app.copy(alpha = 0.8f), 1f to colors.app.copy(alpha = 0.95f))
                        else Brush.verticalGradient(0f to Color.Transparent, 0.35f to Color.Black.copy(alpha = 0.18f), 1f to Color.Black.copy(alpha = 0.3f))),
            ) {
                AnimatedVisibility(chatId in typing, enter = fadeIn(), exit = fadeOut()) { TypingBubble(typing[chatId]?.draft, picked = typing[chatId]?.picked) }

                if (unpaired) UnpairedFooter(name) { go.back(); go.tab(Tab.Devices) }
                else if (leftGroup) LeftGroupFooter(removedBy) { ask = Ask.DeleteGroup }
                else if (hostedGuest?.removed == true) GuestRemovedFooter(name)
                else {
                ChatComposerState(
                    node = node,
                    chatId = chatId,
                    name = name,
                    lounge = lounge,
                    context = context,
                    scope = scope,
                    toaster = toaster,
                    pullStarts = pullStarts,
                    offerAt = offerAt,
                    offerNoted = offerNoted,
                    reading = reading,
                    streams = streams,
                    showWay = showWay,
                    streamTray = streamTray,
                    pickers = pickers,
                    system = system,
                    attachFor = ::attachFor,
                    composerFocus = composerFocus,
                    draft = draftState,
                    replyTo = replyToState,
                    editing = editingState,
                    tray = trayState,
                    trayAll = trayAllState,
                    trayViewing = trayViewingState,
                    composerFocused = composerFocusedState,
                    offer = offerState,
                    pasteStrip = pasteStripState,
                    copyViewing = copyViewingState,
                    attach = attachState,
                    attachMore = attachMoreState,
                    emojiOpen = emojiOpenState,
                    calm = ::calm,
                    chooseWay = chooseWay,
                    pasteCopy = ::pasteCopy,
                    stackNotes = stackNotes,
                    pasteOffer = ::pasteOffer,
                    previewPicked = ::previewPicked,
                    jumpTo = ::jumpTo,
                    loungeTo = ::loungeTo,
                    loungeSay = { words, replyToId -> loungeSay(words, replyToId) },
                ).ChatComposer()
                }
            }

            // Over the messages and the message box (the header stays usable for what's picked): the reaction bar.
            ReactionOverlay(
                reactBar,
                current = reactBar.target?.message?.reactions?.firstOrNull { it.by == "self" }?.emoji,
                onPick = { e -> reactBar.target?.message?.let { react(it, e) }; picked = emptySet() },
                onMore = { reactMore = reactBar.target?.message; picked = emptySet() },
            )
            }
        }
    }

    }

    ChatSheetsState(
        node = node,
        chatId = chatId,
        go = go,
        name = name,
        lounge = lounge,
        mine = mine,
        many = many,
        relayed = relayed,
        inGroup = inGroup,
        unpaired = unpaired,
        leftGroup = leftGroup,
        device = device,
        deviceId = deviceId,
        pinnedChats = pinnedChats,
        offer = offer,
        system = system,
        loaded = loaded,
        version = version,
        theyRead = theyRead,
        kept = kept,
        player = player,
        others = others,
        lastByChat = lastByChat,
        forwardGroups = forwardGroups,
        forwardOrder = forwardOrder,
        streams = streams,
        showWay = showWay,
        streamTray = streamTray,
        pickers = pickers,
        toaster = toaster,
        scope = scope,
        context = context,
        menu = menuState,
        groupInfo = groupInfoState,
        securityCode = securityCodeState,
        copying = copyingState,
        actions = actionsState,
        forward = forwardState,
        swiped = swipedState,
        picked = pickedState,
        info = infoState,
        unsharing = unsharingState,
        ask = askState,
        attach = attachState,
        attachMore = attachMoreState,
        camera = cameraState,
        clipPicking = clipPickingState,
        browserGuest = browserGuestState,
        album = albumState,
        snippet = snippetState,
        preview = previewState,
        previewingPicked = previewingPickedState,
        pdf = pdfState,
        pdfUri = pdfUriState,
        streamed = streamedState,
        media = mediaState,
        copyViewing = copyViewingState,
        folder = folderState,
        cantShow = cantShowState,
        audio = audioState,
        replyTo = replyToState,
        editing = editingState,
        draft = draftState,
        tray = trayState,
        trayAll = trayAllState,
        trayViewing = trayViewingState,
        calm = ::calm,
        startReply = ::startReply,
        togglePinChat = ::togglePinChat,
        startSearch = { searching = true },
        askHistory = askHistory,
        attachFor = ::attachFor,
        wholeAlbum = { a, first -> wholeAlbum(a, first) },
        ownShared = { id -> ownShared(loaded.value.byId[id]) },
        setShared = ::setShared,
        openAttachment = ::openAttachment,
        openAlbumItem = ::openAlbumItem,
        playStreamed = ::playStreamed,
        senderHere = { id -> id in present || (!many && here) },
        keep = ::keep,
        openOrDownload = ::openOrDownload,
        previewPicked = ::previewPicked,
        notYet = notYet,
        chooseWay = chooseWay,
    ).ChatSheets()
}

/** Beside a message: in the Lounge the face of whoever wrote it, elsewhere the one device of the chat. */
@Composable
private fun ChatFace(m: Message, many: Boolean, name: String, seed: String, deviceId: String, onSender: (Message) -> Unit) {
    if (many) Box(Modifier.clip(CircleShape).clickable { onSender(m) }) { Avatar(m.senderName, m.senderId, 32.dp, deviceId = m.senderId) }
    else Avatar(name, seed, 32.dp, deviceId = deviceId)
}

/** The other side is typing: their live draft as it grows, or three dots that rise and fall in turn. */
@Composable
internal fun TypingBubble(draft: String?, start: androidx.compose.ui.unit.Dp = 50.dp, picked: String? = null) {
    if (!draft.isNullOrBlank() || picked != null) {
        Column(
            Modifier.padding(start = start, end = 48.dp, bottom = 6.dp).clip(Squircle(6.dp, 20.dp, 20.dp, 20.dp)).background(colors.bubbleIn)
                .animateContentSize().padding(horizontal = 12.dp, vertical = 8.dp),
        ) {
            if (!draft.isNullOrBlank()) {
                // Two lines at most, the newest: what's being typed now stays in sight, and earlier lines go up out of it.
                val twoLines = with(androidx.compose.ui.platform.LocalDensity.current) { (chatText.lineHeight * 2).toDp() }
                Box(Modifier.heightIn(max = twoLines).clipToBounds()) {
                    Text(draft, Modifier.wrapContentHeight(Alignment.Bottom, unbounded = true), style = chatText, color = colors.muted)
                }
            }
            // What they've picked to send with it, as the header says it.
            if (picked != null) Text(picked, fontSize = 13.sp, lineHeight = 20.sp, fontWeight = FontWeight.SemiBold, color = colors.accent)
        }
        return
    }
    val t = rememberInfiniteTransition(label = "typing")
    val phase by t.animateFloat(0f, 3f, infiniteRepeatable(tween(1050, easing = LinearEasing), RepeatMode.Restart), label = "dots")
    Row(Modifier.padding(start = start, bottom = 6.dp).clip(Squircle(6.dp, 20.dp, 20.dp, 20.dp)).background(colors.bubbleIn).padding(horizontal = 16.dp, vertical = 14.dp)) {
        for (i in 0..2) {
            val lift = (1f - kotlin.math.abs(phase - i - 0.5f).coerceAtMost(1f))
            Box(Modifier.padding(horizontal = 2.5.dp).offset(y = (-3 * lift).dp).size(7.dp).clip(CircleShape).background(colors.accent.copy(alpha = 0.45f + 0.55f * lift)))
        }
    }
}

/** No longer paired: the history stays, the composer gives way to the way back. */
@Composable
private fun UnpairedFooter(name: String, onPairAgain: () -> Unit) {
    Column(
        Modifier.fillMaxWidth().background(colors.panel).navigationBarsPadding().padding(start = 24.dp, end = 24.dp, top = 18.dp, bottom = 14.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Icon(Ico.LinkOff, null, Modifier.size(16.dp), tint = colors.muted)
            Spacer(Modifier.width(6.dp))
            Text("No longer paired", fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground)
        }
        Spacer(Modifier.height(4.dp))
        Text(
            "Your messages with $name stay here. Pair again to keep talking.",
            fontSize = 13.sp, lineHeight = 18.sp, color = colors.muted, textAlign = TextAlign.Center, maxLines = 3, overflow = TextOverflow.Ellipsis,
        )
        Spacer(Modifier.height(12.dp))
        FilledAction("Connect again", Modifier.fillMaxWidth(), onClick = onPairAgain)
    }
}

/** Where you'd write, with a browser guest this phone removed: their chat stays to read, and nothing more goes to them. */
@Composable
private fun GuestRemovedFooter(name: String) {
    Text(
        "$name was removed",
        Modifier.fillMaxWidth().background(colors.panel).navigationBarsPadding().padding(start = 24.dp, end = 24.dp, top = 18.dp, bottom = 14.dp),
        fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground, textAlign = TextAlign.Center, maxLines = 2, overflow = TextOverflow.Ellipsis,
    )
}

/** Where you'd write, in a group you left or were removed from (by `removedBy`): said plainly, with the way to delete it. */
@Composable
private fun LeftGroupFooter(removedBy: String?, onDelete: () -> Unit) {
    Column(
        Modifier.fillMaxWidth().background(colors.panel).navigationBarsPadding().padding(start = 24.dp, end = 24.dp, top = 18.dp, bottom = 14.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Text(if (removedBy != null) "$removedBy removed you" else "You left this group", fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground)
        Spacer(Modifier.height(4.dp))
        Text(
            "You can't send or get messages here. What was said stays until you delete it.",
            fontSize = 13.sp, lineHeight = 18.sp, color = colors.muted, textAlign = TextAlign.Center, maxLines = 3, overflow = TextOverflow.Ellipsis,
        )
        Spacer(Modifier.height(12.dp))
        BigButton("Delete chat", danger = true, onClick = onDelete)
    }
}

/** The playing audio, floating small over the messages: pause or play (a ring shows how far it's got), and close to stop. */
@Composable
private fun MiniPlayer(player: Player, modifier: Modifier = Modifier) {
    val id = player.current ?: return
    val progress = player.at(id)
    val ring = colors.accentFill
    Row(modifier.clip(Pill).background(colors.panel).padding(4.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(
            Modifier.size(36.dp).clip(CircleShape).clickable(interactionSource = null, indication = null) { player.toggle(id, player.title, 0) },
            contentAlignment = Alignment.Center,
        ) {
            androidx.compose.foundation.Canvas(Modifier.size(32.dp)) {
                val pen = androidx.compose.ui.graphics.drawscope.Stroke(2.5.dp.toPx(), cap = androidx.compose.ui.graphics.StrokeCap.Round)
                drawArc(ring.copy(alpha = 0.2f), 0f, 360f, false, style = pen)
                drawArc(ring, -90f, 360f * progress, false, style = pen)
            }
            PlayMark(player.playing, ring, 12.dp)
        }
        Box(
            Modifier.size(36.dp).clip(CircleShape).clickable(interactionSource = null, indication = null) { player.stop() },
            contentAlignment = Alignment.Center,
        ) { Icon(Ico.Close, "Stop", Modifier.size(18.dp), tint = colors.muted) }
    }
}

/** When a device was last here, short enough for the header: "5 min ago", "at 3:45 PM", "yesterday", "17 Nov". */
internal fun lastHere(at: Long): String {
    val minutes = (System.currentTimeMillis() - at) / 60_000
    return when {
        minutes < 1 -> "just now"
        minutes < 60 -> "$minutes min ago"
        chatSameDay(at, System.currentTimeMillis()) -> "at ${chatTime(at)}"
        chatSameDay(at, System.currentTimeMillis() - 86_400_000L) -> "yesterday"
        else -> SimpleDateFormat("d MMM", Locale.getDefault()).format(Date(at))
    }
}

/** Back to the newest message, with how many came from them while you were scrolled up; or, up, back to the top. */
@Composable
/** `solid`: on the accent, for a list of rows the panel-coloured one would disappear into. */
internal fun ToNewest(count: Int, up: Boolean = false, solid: Boolean = false, onClick: () -> Unit) {
    Box {
        Box(
            Modifier.padding(top = 6.dp, end = 2.dp).size(42.dp).clip(CircleShape).background(if (solid) colors.accentFill else colors.panel)
                .clickable(interactionSource = null, indication = null, onClick = onClick),
            contentAlignment = Alignment.Center,
        ) { Icon(if (up) Ico.ArrowUp else Ico.ArrowDown, if (up) "Back to the top" else "Newest messages", Modifier.size(20.dp), tint = if (solid) Color.White else colors.foreground) }
        if (count > 0) Box(Modifier.align(Alignment.TopEnd)) { CountBadge(count) }
    }
}

/** The copy last pasted or put aside (its clipboard time), in any chat: it isn't offered again until something new is copied. */
internal object PasteOffer {
    var handled = 0L
}

/** Nothing said yet: a wave, "No messages yet", and a button that says hi. */
@Composable
private fun SayHi(lounge: Boolean, mine: Boolean, name: String, modifier: Modifier, onWave: () -> Unit) {
    Column(modifier, horizontalAlignment = Alignment.CenterHorizontally) {
        Text("👋", fontSize = 48.sp)
        Spacer(Modifier.height(12.dp))
        Text("No messages yet", fontSize = 16.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground)
        Spacer(Modifier.height(4.dp))
        Text(
            if (lounge) "Say hi to everyone on this Wi-Fi" else if (mine) "Keep notes, links and files for yourself. They stay on this phone." else "Say hi to $name",
            Modifier.padding(horizontal = 40.dp),
            fontSize = 14.sp, color = colors.muted, textAlign = TextAlign.Center, maxLines = 2, overflow = TextOverflow.Ellipsis,
        )
        Spacer(Modifier.height(16.dp))
        if (!mine) Text(
            "Say hi 👋",
            Modifier.clip(Pill).background(colors.chipOn).clickable(onClick = onWave).padding(horizontal = 20.dp, vertical = 10.dp),
            fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = colors.chipOnInk,
        )
    }
}

/**
 * What Forward and the share sheet hand to the chat they open: the files for its composer and the words for its message
 * box, by chat. Observed, so a chat already open takes them too.
 */
internal val forwarding = androidx.compose.runtime.mutableStateMapOf<String, Pair<List<Picked>, String>>()

/** How far past the newest message the list is pulled for a voice note, and how long it's then held. */
private const val PULL_VOICE_DP = 190
private const val PULL_VOICE_HOLD_MS = 650
/** An album's first screenful and the grid's read-ahead past it, read before the rest of a big one. */
private const val ALBUM_FIRST = 60

/**
 * The pull for a voice note, in the room under the risen messages: the words at the foot, a mic above them, and an
 * arrow's shaft between that grows as the pull does. Once it's all the way, a ring fills round the mic while it's held.
 */
@Composable
private fun PullVoiceHint(stretch: Float, held: Float, modifier: Modifier) {
    val ink = colors.foreground
    Column(modifier.clipToBounds(), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Bottom) {
        Box(Modifier.size(52.dp).graphicsLayer { alpha = stretch }, contentAlignment = Alignment.Center) {
            Box(Modifier.size(46.dp).clip(CircleShape).background(if (held > 0f) colors.accentFill else colors.bar), contentAlignment = Alignment.Center) {
                Icon(Ico.Mic, null, Modifier.size(22.dp), tint = if (held > 0f) Color.White else ink)
            }
            if (held > 0f) androidx.compose.material3.CircularProgressIndicator(
                progress = { held }, modifier = Modifier.size(52.dp), color = colors.accent, strokeWidth = 3.dp, trackColor = Color.Transparent,
            )
        }
        // The arrow: a chevron under the mic and its shaft, taking whatever room the pull has made.
        Icon(Ico.ArrowUp, null, Modifier.size(18.dp).graphicsLayer { alpha = stretch }, tint = ink.copy(alpha = 0.6f))
        Box(Modifier.weight(1f, fill = false).width(3.dp).fillMaxHeight().clip(Pill).background(ink.copy(alpha = 0.2f + 0.3f * stretch)))
        Spacer(Modifier.height(8.dp))
        Text(
            if (stretch < 1f) "Pull up to record a voice note" else "Hold for a voice message",
            Modifier.graphicsLayer { alpha = stretch }.clip(Pill).background(colors.bar).padding(horizontal = 14.dp, vertical = 7.dp),
            fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = ink,
        )
    }
}

/** Streams stopped or shared again, as the pill and its notification say it: "3 media stream off", "…on", or "off/on" for both; counted by bubble, an album is one. */
fun streamNewsText(news: List<io.github.engineerdilnawaz.landrop.core.Store.StreamNews>): String {
    val bubbles = news.associate { it.bubble to it.stopped }
    val off = bubbles.values.count { it }
    val on = bubbles.size - off
    return "${bubbles.size.grouped()} media stream ${if (off > 0 && on > 0) "off/on" else if (off > 0) "off" else "on"}"
}

/**
 * The chat's list state, made ready a row or two ahead as it scrolls. The default (a cache window) kept rows made at
 * their old places when a page was let go and read them there, so Paging traded pages back and forth: 71 page reads and
 * ~1,500 rows made in 15 flings, instead of 11 and ~40.
 */
@OptIn(androidx.compose.foundation.ExperimentalFoundationApi::class)
private fun chatListState(index: Int = 0, offset: Int = 0) =
    androidx.compose.foundation.lazy.LazyListState(index, offset, androidx.compose.foundation.lazy.LazyListPrefetchStrategy())

/** Where the chat's list was, kept as [chatListState] keeps its prefetching (LazyListState.Saver would drop it). */
private val chatListSaver = androidx.compose.runtime.saveable.listSaver<androidx.compose.foundation.lazy.LazyListState, Int>(
    save = { listOf(it.firstVisibleItemIndex, it.firstVisibleItemScrollOffset) },
    restore = { chatListState(it[0], it[1]) },
)
