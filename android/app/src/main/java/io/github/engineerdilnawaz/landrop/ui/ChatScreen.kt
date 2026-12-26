package io.github.engineerdilnawaz.landrop.ui

import io.github.engineerdilnawaz.landrop.core.SEND_WAY_SETTING
import io.github.engineerdilnawaz.landrop.core.SEND_WAY_SWITCH_SETTING
import io.github.engineerdilnawaz.landrop.core.copyText
import io.github.engineerdilnawaz.landrop.core.copied
import androidx.compose.foundation.content.contentReceiver
import androidx.compose.foundation.content.hasMediaType
import androidx.compose.foundation.content.consume
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.layout.layout
import androidx.compose.ui.unit.Constraints
import androidx.compose.foundation.verticalScroll
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.animation.shrinkVertically
import androidx.compose.animation.expandVertically
import io.github.engineerdilnawaz.landrop.crypto.PairCrypto
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import java.util.Date
import java.util.Locale
import java.text.SimpleDateFormat
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.derivedStateOf
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.foundation.layout.widthIn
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
import androidx.compose.runtime.rememberUpdatedState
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
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.MarqueeSpacing
import androidx.compose.foundation.basicMarquee
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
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
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.runtime.produceState
import androidx.compose.runtime.saveable.rememberSaveable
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
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import androidx.paging.LoadState
import androidx.paging.compose.collectAsLazyPagingItems
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.engineerdilnawaz.landrop.LanDropApp
import io.github.engineerdilnawaz.landrop.BuildConfig
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.foundation.gestures.detectTapGestures
import io.github.engineerdilnawaz.landrop.core.DELETE_FOR_EVERYONE_MS
import io.github.engineerdilnawaz.landrop.core.LOUNGE_CHAT_ID
import io.github.engineerdilnawaz.landrop.core.MINE_CHAT_ID
import io.github.engineerdilnawaz.landrop.core.MAX_TEXT_LENGTH
import io.github.engineerdilnawaz.landrop.core.LOUNGE_NAME
import io.github.engineerdilnawaz.landrop.core.LOUNGE_ALL_NETWORKS
import io.github.engineerdilnawaz.landrop.core.loungeFilter
import io.github.engineerdilnawaz.landrop.core.loungeNetworkLabel
import androidx.compose.foundation.horizontalScroll
import androidx.lifecycle.compose.currentStateAsState
import androidx.compose.foundation.rememberScrollState
import io.github.engineerdilnawaz.landrop.core.Message
import io.github.engineerdilnawaz.landrop.core.Paired
import kotlinx.coroutines.launch

/**
 * A row of the message list, newest first: a message with its place in its run, a day chip, the notes between two
 * messages (oldest first), the invitation to say hi under notes in a chat with no messages, or the card at the top.
 */
private sealed interface Line {
    val key: String
    class Msg(val m: Message, val first: Boolean, val last: Boolean) : Line { override val key = m.id }
    class Day(val at: Long, id: String) : Line { override val key = "day:$id" }
    class Event(val es: List<io.github.engineerdilnawaz.landrop.core.ChatEvent>) : Line { override val key = "event:${es.last().kind}:${es.last().at}" }
    object Hi : Line { override val key = "hi" }
    object Scope : Line { override val key = "scope" }
}

/** A new run starts with another sender, another day, or after a quarter of an hour's quiet. */
private fun sameRun(a: Message, b: Message) =
    a.senderId == b.senderId && chatSameDay(a.createdAt, b.createdAt) && kotlin.math.abs(a.createdAt - b.createdAt) <= 15 * 60_000L

/** Stands for "not read yet" where null already means "none". */


/** Each pairing, unpairing and history request sits just before the first message after it, as on the laptops. */
private fun lines(newestFirst: List<Message>, allLoaded: Boolean, events: List<io.github.engineerdilnawaz.landrop.core.ChatEvent>): List<Line> = buildList {
    var next = events.size - 1
    // Notes with no message between them are one row, so a run of them can fold into one line.
    fun eventsAfter(at: Long) {
        val run = mutableListOf<io.github.engineerdilnawaz.landrop.core.ChatEvent>()
        while (next >= 0 && events[next].at > at) run.add(0, events[next--])
        if (run.isNotEmpty()) add(Line.Event(run))
    }
    for ((i, m) in newestFirst.withIndex()) {
        val newer = newestFirst.getOrNull(i - 1)
        val older = newestFirst.getOrNull(i + 1)
        if (i == 0) eventsAfter(m.createdAt)
        add(Line.Msg(m, first = older == null || !sameRun(older, m), last = newer == null || !sameRun(m, newer)))
        // Older events wait until every message is read, so they never land in the wrong place.
        if (older != null || allLoaded) eventsAfter(older?.createdAt ?: Long.MIN_VALUE)
        if (older == null || !chatSameDay(older.createdAt, m.createdAt)) add(Line.Day(m.createdAt, m.id))
    }
    if (newestFirst.isEmpty() && allLoaded) {
        eventsAfter(Long.MIN_VALUE)
        // Under the notes, not over them.
        if (isNotEmpty()) add(0, Line.Hi)
    }
    if (allLoaded) add(Line.Scope)
}

/** How long "X joined" stays under the Lounge's header. */
private const val JOINED_SHOWN_MS = 4_000L

/** A Lounge file no longer shared and never fetched here: what Hide expired files leaves out. */
internal fun expiredElsewhere(m: Message) = m.attachment?.let { it.holder != null && it.ended && !it.ready } == true

/** What a confirm sheet is asking. */
private enum class Ask { Clear, Unpair, Remove, DeleteGroup }

/** A Wi-Fi's filter chip in the Lounge: its id, what it's called, and whether this phone is on it now. */
private data class NetChip(val id: String, val label: String, val here: Boolean)

/** One paired chat: its messages over the wallpaper, search, picking, and the composer. */
@Composable
fun ChatScreen(app: LanDropApp, chatId: String, go: Go) {
    val node = app.node
    val toaster = LocalToaster.current
    val scope = rememberCoroutineScope()
    val context = androidx.compose.ui.platform.LocalContext.current
    // A chat with someone using LANDrop in a browser on a paired laptop, which that laptop passes on: not end-to-end
    // encrypted, and for now no typing, edits or deleting for both.
    val guestId = remember(chatId) { node.paired.guestIn(chatId) }
    val relayed = guestId != null
    val deviceId = guestId ?: chatId.removePrefix("pair:")
    // The Wi-Fi Lounge: no device of its own, open to everyone here, texts only, and deleting is for this phone alone.
    val lounge = chatId == LOUNGE_CHAT_ID
    // The chat with yourself: kept on this phone, files and all, and never sent anywhere.
    val mine = chatId == MINE_CHAT_ID
    // A group of paired devices: each message says who wrote it, and what's said goes to every member this phone is
    // paired with, sealed for each (see core/Groups.kt). No typing or history yet.
    val inGroup = isGroupId(chatId)
    val many = lounge || mine || inGroup
    val device = query(node, null, chatId) { if (many || relayed) null else node.store.byId(deviceId) }
    val group = query(node, null as Group?, chatId) { if (inGroup) node.store.group(chatId) else null }
    val selfId = remember { node.store.identity.id }
    // Who's in it, for the header: the others by name, then you.
    val groupLine = query(node, "", chatId) {
        val g = if (inGroup) node.store.group(chatId) else null
        g?.let { (it.members.filter { m -> m != selfId }.map { m -> Groups.nameOf(it, m, node.store::byId) } + "You").joinToString(", ") }.orEmpty()
    }
    // This phone left: what was said stays to read, and nothing more can be sent.
    val leftGroup = group != null && !group.has(selfId)
    // The chat's bubbles, a page at a time as they're scrolled to (see ChatPages), kept while its info is open so coming
    // back shows them at once. Null until the first page is in, so the chat opens already at its newest message.
    val pager = androidx.lifecycle.viewmodel.compose.viewModel(key = "chat:$chatId") {
        ChatPages(node.store, chatId) { if (lounge) loungeFilter(node.store.setting("lounge_network"), node.store.loungeNetworks(), node.loungeNetwork()) else null }
    }
    val pageItems = pager.pages.collectAsLazyPagingItems()
    val snapshot = pageItems.itemSnapshotList
    val loads = pageItems.loadState
    // Once in, it stays in: a reload of an empty chat (its first message coming) never blanks the screen meanwhile.
    val wasIn = remember(chatId) { booleanArrayOf(false) }
    if (snapshot.isNotEmpty() || (loads.refresh is LoadState.NotLoading && loads.append.endOfPaginationReached)) wasIn[0] = true
    val inYet = wasIn[0]
    val page = remember(snapshot, inYet) { if (!inYet) null else snapshot.items.asReversed().flatMap { it.messages } }
    /** The big albums loaded, held only as far as their bubbles draw. */
    val rests = remember(snapshot) { snapshot.items.mapNotNull { b -> b.rest?.let { b.key to it } }.toMap() }
    /** Which loaded bubble each message is in: drawing it tells Paging where you are. */
    val bubbleOf = remember(snapshot) { HashMap<String, Int>().apply { snapshot.items.forEachIndexed { i, b -> b.messages.forEach { put(it.id, i) } } } }
    // Each change reloads the pages, and while it does neither end is known: what they were stays until it's done, so
    // the card at the top isn't taken away and put back (moving everything under it) with every file that comes in.
    val ends = remember(chatId) { booleanArrayOf(false, false) }
    if (loads.refresh is LoadState.NotLoading) {
        if (loads.append is LoadState.NotLoading) ends[0] = loads.append.endOfPaginationReached
        if (loads.prepend is LoadState.NotLoading) ends[1] = loads.prepend.endOfPaginationReached
    }
    /** Whether there are older messages than the pages hold. */
    val older = !ends[0]
    /** Whether the newest is loaded: after jumping back to an old message, newer pages load as you scroll down. */
    val newestLoaded = ends[1]
    // A page that couldn't be read (the database busy a moment) is read again shortly, never left blank.
    val failed = listOf(loads.refresh, loads.append, loads.prepend).any { it is LoadState.Error }
    LaunchedEffect(failed) { if (failed) { kotlinx.coroutines.delay(1000); pageItems.retry() } }
    // The Lounge's Hide expired files (its info's setting).
    val hideExpired = query(node, false, chatId) { lounge && node.store.switch("lounge_hide_expired", false) }
    val version by node.store.changes.collectAsStateWithLifecycle()
    // The Lounge across Wi-Fis: one chip per Wi-Fi it has messages from (the one this phone is on marked), All first.
    // The pick is remembered; read with the page, so the chat never opens on All and then jumps to the pick.
    val netChips = query(node, emptyList<NetChip>(), chatId) {
        if (!lounge) emptyList() else {
            val here = node.loungeNetwork()
            node.store.loungeNetworks().map { NetChip(it, loungeNetworkLabel(it, node.store.networkName(it)), it == here) }
        }
    }
    val netFilter = query(node, null as String?, chatId) { if (lounge) loungeFilter(node.store.setting("lounge_network"), node.store.loungeNetworks(), node.loungeNetwork()) else null }
    /**
     * On All Wi-Fis, a message from a Wi-Fi other than the one this phone is on: only to read, as on the laptops. A reply,
     * reaction or delete for it would go to whoever is on this Wi-Fi, not to those it was said to.
     */
    fun elsewhere(m: Message): Boolean {
        val here = netChips.firstOrNull { it.here }?.id ?: return false
        return lounge && netFilter == null && m.network != null && m.network != here
    }
    var pickingNet by remember { mutableStateOf(false) }
    /** Offline with All picked and more than one Wi-Fi to choose from: which one the words in the box wait for. */
    var choosingNet by remember { mutableStateOf(false) }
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
    val stored = remember(page, hideExpired) { page.orEmpty().let { p -> if (hideExpired) p.filterNot(::expiredElsewhere) else p } }
    val allLoaded = page != null && !older
    val theyRead = query(node, 0L, chatId) { if (inGroup) node.paired.groupReadUpTo(chatId) else node.store.readUpTo(chatId, deviceId) }
    val pinnedChats = query(node, emptyList()) { node.store.list("pinned_chats") }
    val pinnedIds = query(node, emptyList(), chatId) { node.store.list("pinned_messages:$chatId") }
    val others = query(node, emptyList(), chatId) { node.store.paired().filter { it.id != deviceId && !it.unpaired } }
    val lastByChat = query(node, emptyMap(), chatId) { node.store.lastMessages() }
    val forwardOrder = query(node, emptyList(), chatId) { forwardedTo(node.store) }
    // Forward lists the Wi-Fi Lounge and the groups this phone is still in too, this chat aside.
    val forwardGroups = query(node, emptyList(), chatId) {
        listOf(ForwardGroup(LOUNGE_CHAT_ID, "Wi-Fi Lounge", lounge = true)).filter { it.chatId != chatId } +
            node.store.groups().filter { it.id != chatId && it.has(node.store.identity.id) }.map { ForwardGroup(it.id, it.name, it.icon) }
    }
    val asked = query(node, null, chatId) { node.paired.asked(deviceId) }
    val theyAsk = node.paired.asks.collectAsStateWithLifecycle().value[deviceId]
    var answering by remember { mutableStateOf(false) }
    val heard by node.peers.here.collectAsStateWithLifecycle()
    val offline by node.peers.offline.collectAsStateWithLifecycle()
    val typing by node.paired.typing.collectAsStateWithLifecycle()
    // The guest, while their laptop still names them; online only while it's here.
    val guest = query(node, null, chatId, heard.keys) { if (relayed) node.paired.guest(chatId) else null }
    val name = when {
        lounge -> LOUNGE_NAME
        mine -> mineName(node)
        inGroup -> group?.name.orEmpty()
        relayed -> guest?.name ?: stored.lastOrNull { it.senderId == deviceId }?.senderName ?: "Someone"
        else -> device?.name.orEmpty()
    }
    val unpaired = device?.unpaired == true
    // Not restored from the last visit: a chat always opens at its newest message.
    val list = remember(chatId) { androidx.compose.foundation.lazy.LazyListState() }
    // How tall the floating composer is, so the messages leave room for it.
    var footer by remember { mutableStateOf(0) }
    // The paste pill's share of it: the newest-messages arrow stays by the message box, beside the centred pill.
    var pasteStrip by remember { mutableStateOf(0) }
    val opened = remember { System.currentTimeMillis() }
    // Nothing shows until the page and the device are both in, so the chat opens once, already at its newest message,
    // instead of growing and sliding down as each arrives.
    val ready = page != null && (many || relayed || device != null)
    // What's on its way, and whether they're here: a file that hasn't come yet waits for them (a guest's, for their laptop).
    val progress by node.paired.progress.collectAsStateWithLifecycle()
    val here = heard.containsKey(guest?.laptop?.id ?: deviceId)
    // Where each Lounge file's sender is now, so a video plays straight from them.
    val port by node.port.collectAsStateWithLifecycle()
    // Debug builds: the test device that's "here" is served by this phone itself (see Seed).
    val holders = if (!lounge) emptyMap() else heard.mapValues { it.value.url } +
        (if (io.github.engineerdilnawaz.landrop.BuildConfig.DEBUG && port > 0) mapOf(io.github.engineerdilnawaz.landrop.core.Seed.HERE to "http://127.0.0.1:$port") else emptyMap())
    // Whose devices are here: a file streamed to this phone plays from its sender only then.
    val present = heard.keys
    // Your own streamed files they saved a copy of: no longer streaming from here.
    val kept = query(node, emptyMap(), chatId) { node.store.kept() }
    fun attachFor(m: Message) =
        attachOf(m, node.store::file, progress[m.id], here, holders::get, { id -> if (m.senderId in present) node.streamUrl(id) else null }, kept = m.id in kept, previewAt = node.previews::at, smallAt = node::thumbUrl)
    /** A big album's whole, read when it's opened: the page holds only what its bubble draws. */
    suspend fun wholeAlbum(a: Attach.Album): Attach.Album {
        val id = a.albumId?.takeIf { a.partial } ?: return a
        val all = withContext(Dispatchers.IO) { node.store.albumMessages(id) }
        return withContext(Dispatchers.Default) {
            fold(all, progressOf = progress::get, attachOf = ::attachFor).attachments.values.filterIsInstance<Attach.Album>().maxByOrNull { it.count }
        } ?: a
    }
    val folded = remember(ready, page, rests, progress, here, holders, present, kept) {
        if (!ready) Folded.EMPTY else fold(stored, rests, progress::get, ::attachFor)
    }
    val messages = folded.messages
    // A photo or video not here yet (a Lounge file on its sender's device, or one streamed here) gets a sharp preview,
    // as wide as the screen, made once from the file while its sender is here.
    LaunchedEffect(stored, holders, present) {
        for (m in stored.orEmpty()) {
            val a = m.attachment?.takeIf { !it.removed && !it.ready } ?: continue
            val url = when {
                a.holder != null && !a.ended && !a.stopped -> holders[a.holder]?.let { it + io.github.engineerdilnawaz.landrop.core.Routes.loungeFile(m.id) }
                a.live && !a.stopped && m.senderId != "self" && m.senderId in present -> node.streamUrl(m.id)
                else -> null
            } ?: continue
            node.previews.make(m.id, url, a.mimeType, a.size)
        }
    }
    val attachments = folded.attachments
    // Every message on the page by its id, an album's each one: what a reply quotes is looked up here.
    val storedById = remember(stored) { stored.associateBy { it.id } }
    // The keyboard goes away before anything else takes the screen, and comes up when a reply is started.
    val focus = LocalFocusManager.current
    val composerFocus = remember { FocusRequester() }
    fun calm() = focus.clearFocus()

    var draft by remember(chatId) { mutableStateOf("") }
    var replyTo by remember { mutableStateOf<Message?>(null) }
    /** One of your own texts being changed: its words are in the box, and sending saves them instead. */
    var editing by remember { mutableStateOf<Message?>(null) }
    // The message being replied to was deleted (for you, or by everyone): there's nothing left to quote.
    LaunchedEffect(storedById) { replyTo?.let { r -> if (page != null && storedById[r.id]?.deleted != false) replyTo = null } }
    var picked by remember { mutableStateOf(emptySet<String>()) }
    var searching by remember { mutableStateOf(false) }
    // What's typed in the search box, and what was last searched for: results come only when you search.
    var typed by remember { mutableStateOf("") }
    var search by remember { mutableStateOf("") }
    var match by remember { mutableIntStateOf(0) }
    var flash by remember { mutableStateOf<String?>(null) }
    var menu by remember { mutableStateOf(false) }
    var securityCode by remember { mutableStateOf(false) }
    var groupInfo by remember { mutableStateOf(false) }
    var actions by remember { mutableStateOf(false) }
    /** Copy in the header: the picked words are copied, or saved as a .txt to attach where pasting that much isn't allowed. */
    var copying by remember { mutableStateOf(false) }
    // The message swiped left: its actions open straight away, without picking (marking) it.
    var swiped by remember { mutableStateOf<String?>(null) }
    var attach by remember { mutableStateOf(false) }
    /** The + sheet was opened from Add more in the picked grid, where Clipboard isn't offered. */
    var attachMore by remember { mutableStateOf(false) }
    /** The Clipboard picker, full screen, from the composer's +. */
    var clipPicking by remember { mutableStateOf(false) }
    var camera by remember { mutableStateOf(false) }
    // A copy made moments ago is offered for pasting while you type. Only what kind it is gets looked at (which
    // shows no "pasted" notice); the copy itself is read when you tap to paste it.
    val system = remember { context.getSystemService(android.content.ClipboardManager::class.java) }
    var composerFocused by remember { mutableStateOf(false) }
    var offer by remember { mutableStateOf<String?>(null) }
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
    var tray by remember(chatId) { mutableStateOf(Drafts.tray[chatId].orEmpty()) }
    // Tells the other side while this phone types or has files picked, with the draft and what's picked too when Live
    // typing is on. "typing…" alone goes at most every few seconds; a live draft goes on every change, so it appears
    // letter by letter there.
    val live = query(node, true) { node.store.switch("live_typing", true) }
    var told by remember { mutableStateOf<Pair<Long, Boolean>?>(null) }
    val pickedWords = pickedSummary(tray)
    LaunchedEffect(draft, pickedWords, live) {
        if (many) return@LaunchedEffect
        val typing = draft.isNotBlank() || pickedWords != null
        if (!typing) {
            if (told?.second == true) { node.paired.sendTyping(chatId, false, null, null); told = System.currentTimeMillis() to false }
            return@LaunchedEffect
        }
        told?.takeIf { it.second && !live }?.let { delay((it.first + TYPING_EVERY_MS - System.currentTimeMillis()).coerceAtLeast(0)) }
        node.paired.sendTyping(chatId, true, if (live) draft else null, if (live) pickedWords else null)
        told = System.currentTimeMillis() to true
    }
    // Leaving the chat stops typing there.
    val stillTyping by rememberUpdatedState(told?.second == true)
    DisposableEffect(chatId) { onDispose { if (stillTyping && !many) node.paired.sendTyping(chatId, false, null, null) } }
    // Forwarded here from another chat: its files in the tray and its words in the message box, ready to send.
    LaunchedEffect(chatId) {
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
    var trayAll by remember(chatId) { mutableStateOf(false) }
    /** The picked item shown full screen from the tray. */
    var trayViewing by remember(chatId) { mutableStateOf<Int?>(null) }
    LaunchedEffect(tray.isEmpty()) { if (tray.isEmpty()) { trayAll = false; streamChoice = null } }
    // Drafts: what's picked and how it goes kept for when you're back; what's typed kept in the store, a moment after
    // you stop typing and as you leave. Never the words of a message being edited.
    LaunchedEffect(tray, streamChoice) {
        if (tray.isEmpty()) { Drafts.tray.remove(chatId); Drafts.stream.remove(chatId) }
        else { Drafts.tray[chatId] = tray; streamChoice?.let { Drafts.stream[chatId] = it } ?: Drafts.stream.remove(chatId) }
    }
    var draftLoaded by remember(chatId) { mutableStateOf(false) }
    var keptDraft by remember(chatId) { mutableStateOf("") }
    LaunchedEffect(chatId) {
        val saved = withContext(Dispatchers.IO) { node.store.setting("draft:$chatId") }.orEmpty()
        if (draft.isEmpty()) draft = saved
        keptDraft = saved
        draftLoaded = true
    }
    fun keepDraft(words: String) {
        // Written only when it's changed: every write tells every screen the store changed.
        if (!draftLoaded || editing != null || words.trim() == keptDraft.trim()) return
        keptDraft = words
        node.save { if (words.isBlank()) store.clearSetting("draft:$chatId") else store.setSetting("draft:$chatId", words) }
    }
    LaunchedEffect(draft, draftLoaded) { delay(600); keepDraft(draft) }
    val keepNow by rememberUpdatedState({ keepDraft(draft) })
    DisposableEffect(chatId) { onDispose { keepNow() } }
    // The offered copy as the Copied history noted it (just after it was copied): what it says, or its picture.
    val offerNoted = query(node, null as io.github.engineerdilnawaz.landrop.core.Copied?, offer, offerAt) {
        node.store.copied().firstOrNull()?.takeIf { offer != null && it.at >= offerAt && (it.image != null) == (offer != "text") }
    }
    /** A copied picture open full screen from the offer above the message box. */
    var copyViewing by remember { mutableStateOf<MediaItem?>(null) }
    fun pasteOffer() {
        val clip = system?.primaryClip ?: return
        PasteOffer.handled = system.primaryClipDescription?.timestamp ?: 0L
        val item = clip.getItemAt(0)
        if (offer == "image" || offer == "gif") item.uri?.let(pickers.adopt)
        else item.coerceToText(context)?.toString()?.takeIf { it.isNotBlank() }?.let { draft = if (draft.isBlank()) it else "$draft $it" }
        offer = null
    }
    /** The copy offered above the message box, sent as it is: words as a message, a picture as a photo. */
    fun sendCopy() {
        val kind = offer ?: return
        val item = runCatching { system?.primaryClip?.getItemAt(0) }.getOrNull()
        PasteOffer.handled = offerAt
        offer = null
        if (kind == "image" || kind == "gif") {
            val uri = item?.uri ?: return toaster.show("Couldn't open that copy. Paste it from the keyboard instead.", alert = true)
            scope.launch {
                val p = withContext(Dispatchers.IO) { describeFile(context, uri) }
                    ?: return@launch toaster.show("Couldn't open that copy. Paste it from the keyboard instead.", alert = true)
                val name = (if (kind == "gif") "Copied GIF" else "Copied image") + p.name.substringAfterLast('.', "").let { if (it.isEmpty()) "" else ".$it" }
                node.paired.sendFiles(chatId, listOf(Paired.Pick(p.uri, name, p.size, p.mime, p.ratio, p.seconds)), "")
            }
            return
        }
        val words = item?.coerceToText(context)?.toString()?.trim().orEmpty()
        when {
            words.isEmpty() -> toaster.show("That copy is empty", alert = true)
            words.length > MAX_TEXT_LENGTH && lounge -> toaster.show("That's too long for a message in the Lounge", alert = true)
            words.length > MAX_TEXT_LENGTH -> scope.launch { node.paired.sendFiles(chatId, listOf(textAsFile(context, words)), "") }
            lounge -> loungeSay(words)
            else -> node.paired.sendText(chatId, words)
        }
    }
    var info by remember { mutableStateOf<Message?>(null) }
    /** Your own Lounge file, asked to be removed for everyone: confirmed in a sheet first. */
    var unsharing by remember { mutableStateOf<String?>(null) }
    /** How far past the newest message the list is pulled up, for a voice note; and each time it's held long enough. */
    var pulled by remember { mutableFloatStateOf(0f) }
    var pullStarts by remember { mutableIntStateOf(0) }
    /** Your own file others play or fetch from this phone: streamed in a chat, offered in the Lounge. Null if it isn't. */
    fun ownShared(id: String) = stored.firstOrNull { it.id == id }?.takeIf { it.senderId == "self" && !it.deleted }?.attachment
        ?.takeIf { !it.removed && if (lounge) it.holder == null else it.live }
    /** Stops sharing those, or shares them again, as either kind is. */
    fun setShared(ids: List<String>, stop: Boolean) {
        if (lounge) ids.forEach { id -> if (stop) node.lounge.stopSharing(id) else node.lounge.shareAgain(id) }
        else node.paired.shareStreaming(ids, stop)
        toaster.show(if (stop) "Stopped sharing" else "Shared again")
    }
    var ask by remember { mutableStateOf<Ask?>(null) }
    var snippet by remember { mutableStateOf<Snippet?>(null) }
    // What's open full screen over the chat: photos and videos, an album's grid, or a PDF.
    var media by remember { mutableStateOf<Pair<List<MediaItem>, Int>?>(null) }
    /** One of an album's photos or videos, full screen among the rest; one its sender stopped sharing stays shut. */
    fun openAlbumItem(items: List<MediaItem>, i: Int) {
        val item = items.getOrNull(i)?.takeIf { !it.stopped } ?: return
        val open = items.filterNot { it.stopped }
        media = open to open.indexOf(item)
    }
    /** A file streamed to this phone, its sheet open: play it, or Save a copy. */
    var streamed by remember { mutableStateOf<Pair<Message, Attach.File>?>(null) }
    fun playStreamed(m: Message, a: Attach.File) {
        val at = m.attachment
        media = listOf(MediaItem(m.id, m.id.hashCode(), at?.ratio ?: (16f / 10f), at?.seconds ?: 0, false, whoSent(m.senderId, m.senderName), m.createdAt, a.name, a.stream, at?.thumb, sharp = a.preview, size = at?.size ?: 0)) to 0
    }
    // An album open as a page: who sent it and its message, read live so a stop or a share again shows as it happens.
    var album by remember { mutableStateOf<Pair<String, String>?>(null) }
    var pdf by remember { mutableStateOf<String?>(null) }
    var pdfUri by remember { mutableStateOf<String?>(null) }
    // A text, code, table or zip file open over the chat: its name, where it is, and how it's shown.
    var preview by remember { mutableStateOf<Triple<String, String, Preview>?>(null) }
    /** The file shown is only picked to send: it's on this phone already, so no Save or Share. */
    var previewingPicked by remember { mutableStateOf(false) }
    var folder by remember { mutableStateOf<Attach.Folder?>(null) }
    // A file LANDrop can't show, tapped: it asks before anything is copied.
    var cantShow by remember { mutableStateOf<Pair<Message, Attach.File>?>(null) }
    var audio by remember { mutableStateOf<Pair<Message, Attach.Audio>?>(null) }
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
    val newestId = messages.lastOrNull()?.id
    var seenNewest by remember(chatId) { mutableStateOf<String?>(null) }
    // Whether the newest message was on screen before anything newer arrived: the list keeps its place on what it
    // showed, so after newer ones land it no longer looks like the bottom, and this remembers that it was.
    var wasAtEnd by remember(chatId) { mutableStateOf(true) }
    LaunchedEffect(list) { snapshotFlow { list.firstVisibleItemIndex <= 1 }.collect { wasAtEnd = it } }
    LaunchedEffect(newestId) {
        if (newestId == null) return@LaunchedEffect
        val first = seenNewest == null
        seenNewest = newestId
        if (!first && newestLoaded && (wasAtEnd || messages.last().senderId == "self")) {
            // Just opened (the rest of the chat landing a moment late): snap, so it opens at the newest. Later: glide.
            if (System.currentTimeMillis() - opened < 2000) list.scrollToItem(0) else list.animateScrollToItem(0)
        }
    }
    // Read up to the newest from them, by when it was sent: one that was held up arrives sent before what's already
    // here (your own reply since), so it isn't the newest in the chat, but it's still read once it's on screen.
    val newestTheirs = remember(messages) { messages.maxOfOrNull { if (it.senderId == "self") 0L else it.createdAt } }
    LaunchedEffect(newestTheirs) {
        if (newestTheirs == null) return@LaunchedEffect
        if (lounge) node.lounge.read() else node.paired.read(chatId)
    }

    val newestFirst = remember(messages) { messages.asReversed() }
    val events = query(node, null as List<io.github.engineerdilnawaz.landrop.core.ChatEvent>?, chatId) { if (many) emptyList() else node.store.chatEvents(deviceId) }
    // Drawn once the messages and the chat's events are both read: with the messages alone it was shorter, so it sat at
    // the top, then jumped to the bottom a moment later when the card and the "Paired with" line came.
    val rows = remember(newestFirst, allLoaded, events, page) { if (events == null || page == null) emptyList() else lines(newestFirst, allLoaded, events) }
    val byId = remember(messages) { messages.associateBy { it.id } }
    // In the Lounge, others' messages on screen with the app in front are said to be seen (gathered, once each): their
    // sender sees who in Message info. Albums count for every photo in them.
    val resumed = androidx.lifecycle.compose.LocalLifecycleOwner.current.lifecycle.currentStateAsState().value
        .isAtLeast(androidx.lifecycle.Lifecycle.State.RESUMED)
    LaunchedEffect(list, rows, resumed) {
        if (!lounge || !resumed) return@LaunchedEffect
        snapshotFlow {
            list.layoutInfo.visibleItemsInfo.mapNotNull { (rows.getOrNull(it.index) as? Line.Msg)?.m?.takeIf { m -> m.senderId != "self" && !m.deleted }?.id }
        }.collect { ids -> node.lounge.seen(folded.expand(ids)) }
    }
    // A note landing below the newest message (a history request answered, say) comes into view if you were at the bottom.
    val bottomKey = rows.firstOrNull()?.key
    LaunchedEffect(bottomKey) { if (rows.firstOrNull() is Line.Event && wasAtEnd) list.animateScrollToItem(0) }
    // Search reads the whole chat in the database, not just what's loaded.
    val found = query(node, emptyList<Pair<String, Long>>(), chatId, search) {
        if (search.isBlank()) emptyList() else node.store.chatMatches(chatId, search)
    }
    val matches = remember(found) { found.sortedByDescending { it.second }.map { it.first } }
    val pinnedMessage = pinnedIds.lastOrNull { it in byId }?.let(byId::get)

    /** Brings a message into the middle of the list and flashes it, first loading back far enough if it's older. */
    var pendingJump by remember { mutableStateOf<String?>(null) }
    fun jumpTo(id: String) {
        val i = rows.indexOfFirst { it.key == id }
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
        pendingJump = null
        scope.launch {
            // It glides into place a third of the way down. From off screen it first lands most of a screen short of
            // there, on the side you're coming from, so the glide is always short, eased, and in the right direction.
            val height = list.layoutInfo.viewportSize.height
            val spot = height / 3
            if (list.layoutInfo.visibleItemsInfo.none { it.index == i }) {
                val older = i > list.firstVisibleItemIndex
                list.scrollToItem(i, -spot + if (older) -height * 6 / 10 else height * 6 / 10)
            }
            val seen = list.layoutInfo.visibleItemsInfo.firstOrNull { it.index == i }
            if (seen != null) list.animateScrollBy((seen.offset - spot).toFloat(), tween(560, easing = FastOutSlowInEasing))
            else list.animateScrollToItem(i, -spot)
            flash = null
            flash = id
        }
    }
    // Others' edits not yet looked at: the pill takes you to each in turn, oldest first, and the one it took you to
    // flashes and fades, as any message jumped to does.
    val unseenEdits = query(node, emptyList<Pair<String, Long>>(), chatId) { node.store.unseenEdits(chatId) }
    fun nextEdit() {
        val (id, at) = unseenEdits.firstOrNull() ?: return
        calm()
        scope.launch(Dispatchers.IO) { node.store.markEditSeen(id, at) }
        jumpTo(id)
    }
    // Streams they stopped sharing or shared again, not yet looked at: a pill of its own, the same way.
    val unseenStreams = query(node, emptyList<io.github.engineerdilnawaz.landrop.core.Store.StreamNews>(), chatId) { node.store.unseenStreamNews(chatId) }
    fun nextStream() {
        val first = unseenStreams.firstOrNull() ?: return
        calm()
        // Its whole bubble is looked at: an album is one.
        val bubble = unseenStreams.filter { it.bubble == first.bubble }.map { it.id }
        scope.launch(Dispatchers.IO) { node.store.markStreamNewsSeen(bubble) }
        jumpTo(first.id)
    }
    LaunchedEffect(rows) { pendingJump?.takeIf { id -> rows.any { it.key == id } }?.let(::jumpTo) }
    LaunchedEffect(matches, match) { matches.getOrNull(match)?.let(::jumpTo) }
    // Opened from a notification: to its message, as a quote's jump does, or with their history question open.
    LaunchedEffect(go.landing) {
        when (val l = go.landing) {
            is Landing.Message -> if (l.chatId == chatId) { go.landing = null; jumpTo(l.id) }
            is Landing.Ask -> if (l.chatId == chatId) { go.landing = null; if (theyAsk != null) answering = true }
            else -> {}
        }
    }

    fun togglePick(id: String) { calm(); picked = if (id in picked) picked - id else picked + id }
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
    fun chatMedia() = mediaOf(messages, attachments)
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
     * asks to connect; anyone else joined a laptop's LANDrop in a browser: a paired laptop passes your chat with them on,
     * and one on another laptop the phone can't reach yet.
     */
    var browserGuest by remember { mutableStateOf<Message?>(null) }
    fun openSender(m: Message) {
        if (m.senderId == "self") return
        scope.launch {
            val pairedWith = withContext(Dispatchers.IO) { node.store.paired() }.any { it.id == m.senderId && !it.unpaired }
            val guestOfPaired = withContext(Dispatchers.IO) { node.paired.guests() }.any { it.id == m.senderId }
            when {
                pairedWith -> go.chat(pairChatId(m.senderId))
                guestOfPaired -> go.chat(node.paired.guestChat(m.senderId))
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
    val loungePeople = remember(stored) { if (lounge) stored.filter { it.senderId != "self" }.associate { it.senderId to it.senderName }.map { Mentionable(it.key, it.value) } else emptyList() }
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
    LaunchedEffect(attachments) {
        for (id in openWhenHere.toList()) {
            val came = attachments[id]?.takeIf { it is Attach.Photo || it is Attach.Video || (it is Attach.File && it.state == FileState.Ready) } ?: continue
            openWhenHere -= id
            messages.firstOrNull { it.id == id }?.let { openAttachment(it, came) }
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

    var forward by remember { mutableStateOf(false) }
    LaunchedEffect(actions, forward, ask, info) {
        if (swiped != null && !actions && !forward && ask == null && info == null) swiped = null
    }

    BackHandler(picked.isNotEmpty() || searching) {
        if (picked.isNotEmpty()) picked = emptySet() else { searching = false; search = ""; typed = "" }
    }

    // One audio at a time in this chat; leaving the chat stops it.
    val player = remember(chatId) { Player(context.applicationContext) }
    LaunchedEffect(player.current, player.playing) { player.run() }
    DisposableEffect(player) { onDispose { player.release() } }
    // The playing one scrolled out of sight: a small player floats over the messages to pause it or go back to it.
    val playingRow by remember(player, rows) { derivedStateOf { player.current?.let { id -> rows.indexOfFirst { it.key == id } } } }
    val offScreen by remember(player, rows) {
        derivedStateOf { playingRow?.let { i -> list.layoutInfo.visibleItemsInfo.none { it.index == i } } == true }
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
    LaunchedEffect(atBottom, newestId) { if (atBottom && newestId != null) seenUpTo = messages.last().createdAt }
    val newBelow = if (atBottom) 0 else messages.count { it.createdAt > seenUpTo && it.senderId != "self" }
    // The day of the topmost message on screen, unless that's already a day label.
    val floatingDay by remember(rows) {
        derivedStateOf {
            when (val top = list.layoutInfo.visibleItemsInfo.lastOrNull()?.index?.let(rows::getOrNull)) {
                is Line.Msg -> top.m.createdAt
                else -> null
            }
        }
    }
    var showDay by remember { mutableStateOf(false) }
    LaunchedEffect(list.isScrollInProgress) { if (list.isScrollInProgress) showDay = true else { delay(1200); showDay = false } }

    CompositionLocalProvider(LocalPlayer provides player, LocalMentions provides mentions) {
    Box(Modifier.fillMaxSize()) {
        ChatWallpaper(LocalLook.current.wallpaper, Modifier.fillMaxSize())
        Column(Modifier.fillMaxSize()) {
            when {
                picked.isNotEmpty() -> PickingBar(
                    count = picked.size,
                    pinned = picked.size == 1 && picked.first() in pinnedIds,
                    onCancel = { picked = emptySet() },
                    onPin = if (picked.size == 1) ({ togglePinMessage(picked.first()); picked = emptySet() }) else null,
                    onCopy = if (messages.any { it.id in picked && !it.text.isNullOrEmpty() }) ({ calm(); copying = true }) else null,
                    onForward = { calm(); forward = true },
                    onMore = { calm(); actions = true },
                )
                searching -> SearchBar(
                    typed, { typed = it; if (it.trim() != search) { search = ""; match = 0 } },
                    searched = search.isNotBlank(),
                    onSearch = { calm(); match = 0; search = typed.trim() },
                    status = if (search.isBlank()) null else if (matches.isEmpty()) "No results" else "${(match + 1).grouped()} of ${matches.size.grouped()}",
                    canOlder = match < matches.size - 1, canNewer = match > 0,
                    onOlder = { calm(); match++ }, onNewer = { calm(); match-- },
                    onClose = { calm(); searching = false; search = ""; typed = "" },
                )
                else -> ChatBar(
                    name = name, seed = if (lounge) LOUNGE_CHAT_ID else device?.face ?: deviceId, deviceId = deviceId,
                    here = !many && (if (relayed) guest?.online == true else heard.containsKey(deviceId)), unpaired = unpaired, lounge = lounge, self = if (mine) node else null,
                    groupIcon = if (inGroup) group?.icon ?: GROUP_ICONS[0].id else null,
                    status = when {
                        // However many are here, the Lounge is the whole Wi-Fi, so that's what it says.
                        lounge -> "Everyone on this Wi-Fi"
                        mine -> "Message yourself"
                        inGroup -> typing[chatId]?.who?.let { "$it is typing…" } ?: groupLine
                        relayed -> guest?.let { g -> if (g.online) "online · via ${g.laptop.name}" else "last seen ${lastHere(g.lastSeen)} · via ${g.laptop.name}" } ?: "In a browser"
                        chatId in typing -> typing[chatId]?.picked ?: "typing…"
                        unpaired -> "Unpaired"
                        heard.containsKey(deviceId) -> "online"
                        else -> offlineStatus(offline[deviceId], device?.lastSeen)
                    },
                    typing = (!many || inGroup) && chatId in typing,
                    onBack = { calm(); go.back() },
                    onTitle = { calm(); if (inGroup) groupInfo = true else go.files(chatId) },
                    onSearch = { searching = true },
                    onMore = { calm(); menu = true },
                )
            }

            var scanOffered by remember(deviceId) { mutableStateOf(false) }
            val away = offline[deviceId]
            val reached = heard.containsKey(deviceId)
            LaunchedEffect(away, reached) {
                if (reached) scanOffered = false
                else if (away?.connecting == false && away.why == io.github.engineerdilnawaz.landrop.core.AwayReason.Elsewhere) scanOffered = true
            }
            // Under the header, one at a time: who just came into the Lounge, the history on its way, the pinned message.
            val notices = buildList {
                joining.firstOrNull()?.let { who ->
                    val named = who.name.ifBlank { "Someone" }
                    add(Notice(key = "joined:${who.id}", icon = Ico.People, title = LOUNGE_NAME, body = "$named joined") {
                        calm(); joining.remove(who); openMentioned(Mentionable(who.id, named))
                    })
                }
                // The last way left, offered only when every other has failed: never reached on this Wi-Fi, and not
                // being tried now. Scanning its code finds it, and it finds this phone from there.
                // Once offered it stays until they're reached: each retry would otherwise fold it away and back, moving the chat.
                val elsewhere = offline[deviceId]?.why == io.github.engineerdilnawaz.landrop.core.AwayReason.Elsewhere
                if (!many && !relayed && !unpaired && scanOffered && elsewhere) {
                    add(Notice(key = "scan", icon = Ico.Scan, title = "Is $name on this Wi-Fi?", body = "Scan its code to connect") { calm(); go.connect(scan = true) })
                }
                if (theyAsk != null) {
                    add(Notice(key = "asks", icon = Ico.History, title = "$name asks for your history", body = "Tap to allow or decline") { calm(); answering = true })
                }
                asked?.let { a ->
                    val waiting = a.total == null
                    add(Notice(
                        key = "history", icon = Ico.History,
                        title = if (waiting) "Asked $name for your history" else "Getting history from $name",
                        body = if (waiting) "Nothing comes until they allow it" else "${a.got.grouped()} of ${a.total.grouped()} messages so far",
                        progress = a.total?.let { t -> if (t == 0) 1f else a.got.toFloat() / t },
                        // Its ✕ stops waiting, like the pinned one's unpins.
                        onClose = { node.paired.stopWaiting(chatId); toaster.show("Stopped waiting for $name") },
                    ) {})
                }
                pinnedMessage?.let { p ->
                    add(Notice(
                        key = "pin", icon = Ico.Pin,
                        title = "Pinned · ${whoSent(p.senderId, p.senderName)}", body = previewOf(p, attachments.get(p.id)),
                        onClose = { togglePinMessage(p.id) },
                    ) { calm(); jumpTo(p.id) })
                }
            }
            NoticeBanner(notices)
            // Only once the Lounge has messages from more than one Wi-Fi: with one, All and it are the same. One pill says
            // whose messages show; the Wi-Fis to pick from are in a sheet.
            if (lounge && picked.isEmpty() && !searching && netChips.size > 1) Row(
                Modifier.fillMaxWidth().background(colors.panel).padding(start = 16.dp, end = 16.dp, top = 2.dp, bottom = 8.dp),
            ) {
                val shown = netChips.firstOrNull { it.id == netFilter }
                Row(
                    Modifier.clip(CircleShape).background(colors.field).clickable { pickingNet = true }.padding(start = 12.dp, end = 10.dp, top = 7.dp, bottom = 7.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(Ico.Wifi, null, Modifier.size(16.dp), tint = colors.accent)
                    Spacer(Modifier.width(8.dp))
                    Text(
                        when { shown == null -> "All Wi-Fis"; shown.here -> "${shown.label} · this Wi-Fi"; else -> shown.label },
                        Modifier.widthIn(max = 240.dp), fontSize = 13.5.sp, fontWeight = FontWeight.Medium, color = colors.foreground, maxLines = 1, overflow = TextOverflow.Ellipsis,
                    )
                    Spacer(Modifier.width(4.dp))
                    Icon(Ico.ArrowDown, null, Modifier.size(16.dp), tint = colors.muted)
                }
            }
            if (pickingNet) Sheet({ pickingNet = false }, "Show messages from") {
                fun pick(value: String) { pickingNet = false; node.scope.launch { node.store.setSetting("lounge_network", value) } }
                // This Wi-Fi first, then the others newest first; two with the same name are told apart by their address.
                val ordered = netChips.sortedByDescending { it.here }
                for (c in ordered) {
                    val twin = netChips.count { it.label == c.label } > 1
                    val label = if (twin) "${c.label} · ${c.id.substringBefore('/')}" else c.label
                    SheetItem(label, if (netFilter == c.id) Ico.Tick else Ico.Wifi, hint = if (c.here) "This Wi-Fi" else null) { pick(c.id) }
                }
                SheetItem("All Wi-Fis", if (netFilter == null) Ico.Tick else null, hint = "Every Wi-Fi this phone has been in the Lounge on") { pick(LOUNGE_ALL_NETWORKS) }
            }
            if (choosingNet) Sheet({ choosingNet = false }, "Send it on which Wi-Fi?") {
                for (c in netChips) {
                    val twin = netChips.count { it.label == c.label } > 1
                    SheetItem(if (twin) "${c.label} · ${c.id.substringBefore('/')}" else c.label, Ico.Wifi, hint = "Goes when you're back on it") {
                        choosingNet = false
                        node.lounge.say(draft.trim(), replyTo?.id, network = c.id)
                        toldWaiting(c.id)
                        draft = ""
                        replyTo = null
                    }
                }
            }

            // At the newest message, pulled on past it and held: a voice note starts recording, hands-free.
            val canPullVoice = !unpaired && !leftGroup && editing == null && picked.isEmpty()
            val pullRoom = with(LocalDensity.current) { PULL_VOICE_DP.dp.toPx() }
            val pullVoice = remember(pullRoom) {
                object : androidx.compose.ui.input.nestedscroll.NestedScrollConnection {
                    override fun onPostScroll(consumed: androidx.compose.ui.geometry.Offset, available: androidx.compose.ui.geometry.Offset, source: androidx.compose.ui.input.nestedscroll.NestedScrollSource): androidx.compose.ui.geometry.Offset {
                        if (!canPullVoice || source != androidx.compose.ui.input.nestedscroll.NestedScrollSource.UserInput || list.canScrollBackward) return androidx.compose.ui.geometry.Offset.Zero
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
                    awaitEachGesture { awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial); calm() }
                },
                state = list,
                reverseLayout = true,
                // A short chat starts at the top, the card just under the header; a long one fills up from the bottom.
                verticalArrangement = Arrangement.Top,
                contentPadding = PaddingValues(top = 4.dp, bottom = 8.dp + with(LocalDensity.current) { footer.toDp() }),
            ) {
                items(rows.size, key = { rows[it].key }, contentType = { rows[it]::class }) { i ->
                    // Paging reads the next page by what's drawn.
                    (rows[i] as? Line.Msg)?.let { r -> bubbleOf[r.m.id]?.takeIf { it < pageItems.itemCount }?.let { pageItems[it] } }
                    when (val row = rows[i]) {
                        is Line.Msg -> if (row.m.deleted || row.m.attachment?.removed == true) DeletedBubble(row.m, row.first, folded.members[row.m.id]?.size ?: 1) { ChatFace(row.m, many, name, device?.face ?: deviceId, deviceId, ::openSender) } else ChatBubble(
                            m = row.m,
                            theyRead = theyRead,
                            first = row.first,
                            last = row.last,
                            pinned = row.m.id in pinnedIds,
                            picked = row.m.id in picked,
                            picking = picked.isNotEmpty(),
                            highlighted = flash == row.m.id,
                            query = if (searching) search else "",
                            animate = row.m.createdAt > opened,
                            // Unpaired, there's nowhere to reply, so a swipe right does nothing.
                            onReply = { if (!unpaired && !elsewhere(row.m)) startReply(row.m) },
                            onPick = { if (!elsewhere(row.m)) togglePick(row.m.id) },
                            onActions = { if (!elsewhere(row.m)) { calm(); swiped = row.m.id; actions = true } },
                            failed = false,
                            onRetry = {
                                calm()
                                node.scope.launch {
                                    node.paired.retryFile(row.m.id).join()
                                    if (node.store.message(row.m.id)?.attachment?.status == "failed") toaster.show("Couldn't read that file. Send it again", alert = true)
                                }
                            },
                            onQuote = { calm(); jumpTo(it) },
                            // Being read from its sender to look at: its ring shows how far.
                            attach = attachments[row.m.id].let { a -> peeks[row.m.id]?.let { p -> (a as? Attach.File)?.copy(state = FileState.Sending, progress = p) } ?: a },
                            onKeep = { (attachments[row.m.id] as? Attach.File)?.let { keep(row.m, it) } },
                            onSoon = { calm(); soon(it) },
                            onSnippet = { calm(); snippet = it },
                            onOpen = { calm(); attachments[row.m.id]?.let { a -> openAttachment(row.m, a) } },
                            quote = row.m.replyTo?.let { r -> storedById[r.id]?.let { o -> previewOf(o, attachments[o.id]) to attachments[o.id] } },
                            onOpenItem = { i -> calm(); (attachments[row.m.id] as? Attach.Album)?.let { a -> scope.launch { openAlbumItem(albumItems(row.m, wholeAlbum(a), whoSent(row.m.senderId, row.m.senderName)), i) } } },
                            // Your own streamed file, an album opened up: stopped when all of it is; Stop sharing and Share
                            // again right on it.
                            streamStopped = if (row.m.senderId != "self") null else folded.expand(listOf(row.m.id))
                                .mapNotNull(::ownShared).takeIf { it.isNotEmpty() }?.all { it.ended },
                            onStreamSharing = { stop -> setShared(folded.expand(listOf(row.m.id)), stop) },
                            onSave = { calm(); attachments[row.m.id]?.let { save(it, row.m.attachment?.name) } },
                            onCopyPicture = (attachments[row.m.id] as? Attach.Photo)?.uri?.let { uri -> { calm(); putPictureOnClipboard(row.m, uri) } },
                            onCopied = { node.paired.copied(row.m) },
                            onCopyChoice = { calm(); swiped = row.m.id; copying = true },
                            avatar = { ChatFace(row.m, many, name, device?.face ?: deviceId, deviceId, ::openSender) },
                            sender = if (many) row.m.senderName else null,
                            // In a group, they turn once every member this phone reaches has it, and has read it.
                            // In the Lounge only while one waits for its Wi-Fi: its clock.
                            ticks = !many || inGroup || (lounge && !row.m.delivered),
                        )
                        is Line.Day -> DayChip(row.at)
                        is Line.Event -> EventChips(row.es, name)
                        Line.Hi -> if (!unpaired) SayHi(lounge, mine, name, Modifier.fillMaxWidth().padding(vertical = 24.dp)) { calm(); if (lounge) loungeSay("👋") else node.paired.sendText(chatId, "👋") }
                        Line.Scope -> if (lounge) LoungeScopeCard() else if (mine) MineScopeCard() else if (inGroup) GroupScopeCard(node.store.group(chatId)?.members.orEmpty().filter { node.paired.cantDoGroups(it) }.mapNotNull { node.store.byId(it)?.name }) { calm(); groupInfo = true } else if (relayed) RelayScopeCard(name, guest?.laptop?.name) else ScopeCard(
                            name, waiting = asked != null, canAsk = messages.isNotEmpty() && !unpaired, onAsk = askHistory,
                            onStop = { node.paired.stopWaiting(chatId); toaster.show("Stopped waiting for $name") },
                        )
                    }
                }
            }

            // Nothing said yet: a quiet nudge in the middle, with a wave to start it; below the notes when there are some.
            if (ready && messages.isEmpty() && !unpaired && rows.firstOrNull() != Line.Hi) SayHi(
                lounge, mine, name, Modifier.align(Alignment.Center).padding(vertical = 24.dp),
            ) { calm(); if (lounge) loungeSay("👋") else node.paired.sendText(chatId, "👋") }

            // While scrolling, the day of the topmost message floats at the top, then fades once you stop.
            androidx.compose.animation.AnimatedVisibility(
                showDay && floatingDay != null, Modifier.align(Alignment.TopCenter),
                enter = fadeIn(tween(150)), exit = fadeOut(tween(300)),
            ) { floatingDay?.let { DayChip(it, top = 8.dp) } }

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
                    .padding(bottom = 8.dp + with(LocalDensity.current) { footer.toDp() })
                    .height(with(LocalDensity.current) { rise.toDp() }),
            )

            // Bottom centre, over the messages, until every edit here has been looked at.
            androidx.compose.animation.AnimatedVisibility(
                // Out of the way while the list is pulled for a voice note.
                unseenEdits.isNotEmpty() && picked.isEmpty() && pulled <= 0f,
                Modifier.align(Alignment.BottomCenter).padding(bottom = 12.dp + with(LocalDensity.current) { footer.toDp() }),
                enter = fadeIn(tween(200)) + scaleIn(tween(200), initialScale = 0.9f), exit = fadeOut(tween(160)) + scaleOut(tween(160), targetScale = 0.9f),
            ) {
                // Never your bubbles' green, so it stands out over them: deep slate in the light theme, soft light in the dark.
                val pill = if (colors.dark) Color(0xFFE6ECEF) else Color(0xFF1F2B33)
                val on = if (colors.dark) Color(0xFF1F2B33) else Color.White
                Row(
                    Modifier.clip(Pill).background(pill).clickable { nextEdit() }.padding(start = 16.dp, end = 4.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(Ico.Edit, null, Modifier.size(16.dp), tint = on)
                    Spacer(Modifier.width(6.dp))
                    Text(if (unseenEdits.size == 1) "1 message edited" else "${unseenEdits.size.grouped()} messages edited", color = on, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                    // Closing it counts every edit as looked at, so it's back only when something's edited again.
                    IconButton(onClick = { val all = unseenEdits; scope.launch(Dispatchers.IO) { node.store.markEditsSeen(all) } }, Modifier.size(36.dp)) {
                        Icon(Ico.Close, "Dismiss", Modifier.size(16.dp), tint = on)
                    }
                }
            }

            // Over the edited pill when both show: amber, so it's told apart from it and from your bubbles at a glance.
            val editsShown = unseenEdits.isNotEmpty() && picked.isEmpty() && pulled <= 0f
            androidx.compose.animation.AnimatedVisibility(
                unseenStreams.isNotEmpty() && picked.isEmpty() && pulled <= 0f,
                Modifier.align(Alignment.BottomCenter).padding(bottom = 12.dp + (if (editsShown) 46.dp else 0.dp) + with(LocalDensity.current) { footer.toDp() }),
                enter = fadeIn(tween(200)) + scaleIn(tween(200), initialScale = 0.9f), exit = fadeOut(tween(160)) + scaleOut(tween(160), targetScale = 0.9f),
            ) {
                val on = Color(0xFF1F2B33)
                Row(
                    Modifier.clip(Pill).background(Color(0xFFF5B83D)).clickable { nextStream() }.padding(start = 16.dp, end = 4.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(Ico.Stream, null, Modifier.size(16.dp), tint = on)
                    Spacer(Modifier.width(6.dp))
                    Text(streamNewsText(unseenStreams), color = on, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                    // Closing it counts them all as looked at, so it's back only when a stream changes again.
                    IconButton(onClick = { val all = unseenStreams.map { it.id }; scope.launch(Dispatchers.IO) { node.store.markStreamNewsSeen(all) } }, Modifier.size(36.dp)) {
                        Icon(Ico.Close, "Dismiss", Modifier.size(16.dp), tint = on)
                    }
                }
            }

            // Bottom right, over the messages: the playing audio once it's out of sight, then the way back to the newest.
            Column(Modifier.align(Alignment.BottomEnd).padding(end = 12.dp, bottom = 4.dp + with(LocalDensity.current) { (footer - pasteStrip).coerceAtLeast(0).toDp() }), horizontalAlignment = Alignment.End) {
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
                else if (leftGroup) LeftGroupFooter { ask = Ask.DeleteGroup }
                else {
                // A voice note goes like any picked audio file: the chat copies it in and sends it on. In the Lounge it's
                // shared like other files there, and the others fetch it as soon as its card arrives.
                val sendVoice = { f: java.io.File, ms: Long ->
                    val pick = Paired.Pick(android.net.Uri.fromFile(f).toString(), f.name, f.length(), "audio/mp4", null, voiceSeconds(ms))
                    node.paired.sendFiles(chatId, listOf(pick), "", replyToId = replyTo?.id)
                    replyTo = null
                }
                val voice = rememberVoice(chatId, sendVoice)
                // Pulled past the newest message and held: recording, hands-free, as a tap on the mic does.
                LaunchedEffect(pullStarts) {
                    if (pullStarts == 0 || voice.phase != VoicePhase.Idle) return@LaunchedEffect
                    if (androidx.core.content.ContextCompat.checkSelfPermission(context, android.Manifest.permission.RECORD_AUDIO) != android.content.pm.PackageManager.PERMISSION_GRANTED)
                        return@LaunchedEffect toaster.show("Tap the mic once to let AirVite use it", alert = true)
                    calm()
                    if (voice.start()) voice.lock() else toaster.show("Couldn't start recording", alert = true)
                }
                // A screenshot just taken or something just copied: sent in a tap, for what's on another app's screen
                // right now. While typing, a copy is offered to paste into the message instead (over the message box).
                if (editing == null && tray.isEmpty() && !composerFocused) SendOffer(
                    copied = offer?.let { Copied(it, offerAt, offerNoted?.text?.takeIf { _ -> it == "text" }, offerNoted?.image?.takeIf { _ -> it != "text" }?.let { f -> java.io.File(io.github.engineerdilnawaz.landrop.core.copiedDir(context), f) }) },
                    onSendShot = { uri ->
                        scope.launch {
                            val p = withContext(Dispatchers.IO) { describeFile(context, uri) } ?: return@launch toaster.show("Couldn't read that screenshot", alert = true)
                            node.paired.sendFiles(chatId, listOf(Paired.Pick(p.uri, p.name, p.size, p.mime, p.ratio, p.seconds)), "")
                        }
                    },
                    onSendCopy = ::sendCopy,
                    onSkipCopy = { PasteOffer.handled = offerAt; PasteOffer.dismissed = offerAt; offer = null },
                    onView = { copyViewing = it },
                )
                Composer(
                    voice = voice.takeIf { editing == null },
                    // A voice note you were recording when you left: kept, to send or throw away.
                    voiceDraft = Drafts.voice[chatId],
                    onVoiceDraft = { send ->
                        Drafts.voice.remove(chatId)?.let { d -> if (send) sendVoice(d.file, d.ms) else d.file.delete() }
                    },
                    draft = draft,
                    picked = tray,
                    reading = reading,
                    onRemovePicked = { i -> tray = tray.filterIndexed { j, _ -> j != i } },
                    onClearPicked = { tray = emptyList() },
                    // What's picked opens over the chat: the keyboard goes down for it.
                    onOpenPicked = { i -> calm(); openPicked(context, tray, i, onFail = { toaster.show(it, alert = true) }, preview = ::previewPicked) { trayViewing = i } },
                    onViewAllPicked = { calm(); trayAll = true },
                    streaming = if (streams && showWay) streamTray to chooseWay else null,
                    paste = offer.takeIf { composerFocused },
                    onPaste = ::pasteOffer,
                    onImages = { uris -> keepInserted(context, scope, uris, pickers.adopt) { toaster.show("Couldn't add that", alert = true) } },
                    onPasteHeight = { pasteStrip = it },
                    onSkipPaste = { PasteOffer.handled = system?.primaryClipDescription?.timestamp ?: 0L; offer = null },
                    onFocus = { composerFocused = it },
                    onDraft = { draft = it },
                    replyTo = editing ?: replyTo,
                    editing = editing != null,
                    replyPreview = (editing ?: replyTo)?.let { previewOf(it, attachments.get(it.id)) }.orEmpty(),
                    replyAttach = (editing ?: replyTo)?.let { attachments[it.id] },
                    onQuote = { (editing ?: replyTo)?.let { calm(); jumpTo(it.id) } },
                    onCancelReply = { if (editing != null) { editing = null; draft = "" } else replyTo = null },
                    onAttach = { calm(); attachMore = false; attach = true },
                    focusRequester = composerFocus,
                    onSend = send@{
                        val words = draft.trim()
                        // Their laptop was unpaired, or no longer names them: there's no way to reach them now.
                        if (relayed && guest == null) { toaster.show("Can't reach $name now: the laptop they use isn't paired with this phone any more", alert = true); return@send }
                        editing?.let { was ->
                            if (words.isEmpty()) return@send
                            if (words.length > MAX_TEXT_LENGTH) { toaster.show("That's too long for a message", alert = true); return@send }
                            if (lounge) node.lounge.edit(was.id, words) else node.paired.edit(was.id, words)
                            editing = null
                            draft = ""
                            return@send
                        }
                        // Too long to be a message: on its own it goes as a file, which has no limit and opens in
                        // the viewer; as a caption, or in the Lounge, there's nowhere for it to go.
                        if (words.length > MAX_TEXT_LENGTH) {
                            when {
                                lounge -> toaster.show("That's too long for a message in the Lounge", alert = true)
                                tray.isNotEmpty() -> toaster.show("Those words are too long to go with a file. Send them on their own.", alert = true)
                                else -> {
                                    scope.launch {
                                        node.paired.sendFiles(chatId, listOf(textAsFile(context, words)), "")
                                        toaster.show("That's too long for a message (over ${MAX_TEXT_LENGTH / 1024} KB), so it went as a file")
                                    }
                                    draft = ""
                                    replyTo = null
                                }
                            }
                            return@send
                        }
                        // The Lounge's files go only where this phone is: their bytes stay here for whoever asks.
                        if (lounge && tray.isNotEmpty() && loungeTo().let { it == null || it != node.loungeNetwork() }) {
                            toaster.show("Photos and files go in the Lounge once you're on its Wi-Fi", alert = true)
                            return@send
                        }
                        // Words alone with nowhere to go yet: they stay in the box while a Wi-Fi is picked for them.
                        if (lounge && tray.isEmpty() && !loungeSay(draft.trim(), replyTo?.id)) return@send
                        // Picked things go with the words as their caption; words alone go to the other device.
                        if (lounge && tray.isNotEmpty()) {
                            // Each file's card goes to everyone once it's copied in; the bytes stay here until someone asks.
                            // The words are timed just after the files, as in a chat, so they show as their caption.
                            val at = System.currentTimeMillis()
                            // The quote goes on the first file, as in a chat, so the words still show as their caption.
                            node.paired.sendFiles(chatId, tray.map { Paired.Pick(it.uri, it.name, it.size, it.mime, it.ratio, it.seconds, streams && (streamTray || it.tooBigToCopy)) }, "", replyToId = replyTo?.id, at = at)
                            if (draft.isNotBlank()) node.lounge.say(draft.trim(), null, at + tray.size)
                            tray = emptyList()
                        }
                        else if (tray.isNotEmpty()) {
                            node.paired.sendFiles(chatId, tray.map { Paired.Pick(it.uri, it.name, it.size, it.mime, it.ratio, it.seconds, streams && (streamTray || it.tooBigToCopy)) }, draft.trim(), replyToId = replyTo?.id)
                            tray = emptyList()
                        }
                        else if (!lounge) node.paired.sendText(chatId, draft.trim(), replyTo?.id)
                        draft = ""
                        replyTo = null
                    },
                )
                }
            }
            }
        }
    }

    }

    val trashed = query(node, 0, chatId, menu) { node.store.trashCount(chatId) }
    // The copy put aside from above the message box, still fresh and still what's copied: Show copied brings it back.
    val canShowCopied = menu && offer == null && editing == null && tray.isEmpty() && PasteOffer.dismissed != 0L &&
        (runCatching { system?.primaryClipDescription?.timestamp }.getOrNull() ?: 0L).let { at -> at == PasteOffer.dismissed && System.currentTimeMillis() - at <= 3 * 60_000 }
    if (menu) ChatMenuSheet(
        // A guest has no pairing to end and no history to ask for.
        name = name, pinned = chatId in pinnedChats, unpaired = unpaired, lounge = lounge, many = many || relayed,
        onDismiss = { menu = false },
        onFiles = { go.files(chatId) },
        onAskHistory = askHistory,
        onPin = ::togglePinChat,
        onClear = { ask = Ask.Clear },
        onUnpair = { ask = Ask.Unpair },
        onSecurityCode = device?.let { { securityCode = true } },
        onGroupInfo = if (inGroup) ({ groupInfo = true }) else null,
        trashed = trashed,
        onTrash = { go.trash(chatId) },
        onShowCopied = if (canShowCopied) ({ PasteOffer.handled = 0L; PasteOffer.dismissed = 0L; checkClip() }) else null,
    )
    if (groupInfo) GroupInfoScreen(
        node, chatId,
        onFiles = { groupInfo = false; go.files(chatId) },
        onOpenChat = { groupInfo = false; go.chat(pairChatId(it)) },
        onLeft = { groupInfo = false },
        onDismiss = { groupInfo = false },
    )
    if (securityCode) device?.let { d ->
        Sheet(
            { securityCode = false }, "Security code",
            "Open this on ${d.name} too. If the numbers are the same, your chat is private between the two of you: no other device came between you when you connected.",
        ) {
            val code = PairCrypto.securityCode(node.store.identity.publicKey, d.publicKey)
            Text(
                code.chunked(4).joinToString(" "),
                Modifier.fillMaxWidth().padding(vertical = 24.dp),
                fontSize = 30.sp, fontWeight = FontWeight.Medium, fontFamily = FontFamily.Monospace, letterSpacing = 2.sp,
                textAlign = TextAlign.Center, color = colors.foreground,
            )
        }
    }
    // What the actions sheet and what follows it act on: the swiped message, else those picked.
    val target = swiped?.let { setOf(it) } ?: picked
    fun done() { picked = emptySet(); swiped = null }
    /** The picked words, each with who wrote it when there are several. */
    fun wordsOf(chosen: List<Message>): String = if (chosen.size == 1) chosen[0].text.orEmpty()
        else chosen.joinToString("\n") { "${whoSent(it.senderId, it.senderName)}: ${it.text}" }
    fun copyWords(chosen: List<Message>) {
        copyText(context, wordsOf(chosen))
        chosen.forEach { node.paired.copied(it) }
        toaster.show(if (chosen.size == 1) "Copied" else "Copied ${chosen.size.grouped()} messages")
        done()
    }
    if (copying) {
        val chosen = messages.filter { it.id in target && !it.text.isNullOrEmpty() }
        Sheet({ copying = false; swiped = null }, if (chosen.size == 1) "1 message" else "${chosen.size.grouped()} messages") {
            SheetItem("Copy text", Ico.Copy) { copying = false; copyWords(chosen) }
            SheetItem("Save as .txt", Ico.Save, hint = "To Downloads, to attach where pasting this much isn't allowed") {
                copying = false
                val words = wordsOf(chosen)
                val name = textFileName(chosen.firstOrNull()?.createdAt ?: System.currentTimeMillis())
                done()
                scope.launch {
                    val ok = saveTextToDownloads(context, words, name)
                    toaster.show(if (ok) "Saved to Downloads" else "Couldn't save it", alert = !ok)
                }
            }
        }
    }
    if (actions) {
        val chosen = messages.filter { it.id in target }
        // Your own streamed files among what's picked, an album opened up: what Stop sharing and Share again act on.
        val ownStreams = chosen.singleOrNull()?.let { m -> folded.expand(listOf(m.id)) }.orEmpty().filter { ownShared(it) != null }
        // What Save puts away: photos and videos for the Gallery, other files for Downloads; albums opened up.
        val toGallery = mutableListOf<MediaItem>()
        val toDownloads = mutableListOf<Pair<String, String>>()
        // Lounge files still on their sender's device, albums opened up: what Download fetches.
        // A big album's whole, for what's picked: the page holds only what its bubble draws.
        val wholes by produceState(emptyMap<String, Attach.Album>(), chosen) {
            value = chosen.mapNotNull { m -> (attachments[m.id] as? Attach.Album)?.takeIf { it.partial }?.let { m.id to wholeAlbum(it) } }.toMap()
        }
        val toFetch = chosen.flatMap { m ->
            when (val a = wholes[m.id] ?: attachments[m.id]) {
                is Attach.File -> listOfNotNull(m.id.takeIf { a.download })
                is Attach.Album -> a.fetch
                else -> emptyList()
            }
        }
        for (m in chosen) when (val a = wholes[m.id] ?: attachments[m.id]) {
            is Attach.Photo -> a.uri?.let { toGallery += MediaItem(m.id, 0, 1f, null, a.gif, "", m.createdAt, m.attachment?.name ?: "Photo.jpg", it) }
            is Attach.Video -> a.uri?.let { toGallery += MediaItem(m.id, 0, 1f, a.seconds, false, "", m.createdAt, m.attachment?.name ?: "Video.mp4", it) }
            is Attach.File -> a.uri?.let { toDownloads += it to a.name }
            is Attach.Audio -> a.asset?.let { toDownloads += it to a.name }
            is Attach.Album -> {
                // What its sender stopped sharing isn't yours to keep.
                toGallery += albumItems(m, a, "").filter { it.uri != null && !it.stopped }
                a.tiles.filter { it.file != null && it.uri != null }.forEach { toDownloads += it.uri!! to it.file!! }
            }
            else -> Unit
        }
        // Your own still waiting to go: taken back before they're sent, so no one is told one was deleted.
        val unsent = !lounge && !relayed && !mine && chosen.isNotEmpty() && chosen.all { it.senderId == "self" && !it.delivered && !it.deleted }
        SelectionSheet(
            count = chosen.size,
            // From the header, Copy and Forward are already up there; a swipe's sheet has everything.
            full = swiped != null,
            // Anything sent can be deleted for you; its sheet also offers for everyone when they all qualify (forEveryone).
            // Not sent yet: taken off the queue instead.
            canRemove = !unsent && chosen.isNotEmpty(),
            onCancelSend = if (unsent) { { done(); folded.expand(chosen.map { it.id }.toSet()).forEach(node.paired::cancelSend) } } else null,
            hasText = chosen.any { !it.text.isNullOrEmpty() },
            saveable = toGallery.size + toDownloads.size,
            onSave = { done(); scope.launch { saveMediaToGallery(context, toaster, toGallery, toDownloads) } },
            fetchable = toFetch.size,
            onFetch = { done(); toFetch.forEach(node.lounge::want); toaster.show(if (toFetch.size == 1) "Downloading" else "Downloading ${toFetch.size.grouped()} files") },
            canEdit = chosen.size == 1 && chosen[0].let { it.senderId == "self" && !it.text.isNullOrEmpty() && it.attachment == null && !it.deleted } && !unpaired && !relayed && !leftGroup,
            onEdit = { done(); calm(); replyTo = null; editing = chosen.firstOrNull(); draft = editing?.text.orEmpty() },
            onStopSharing = chosen.singleOrNull()?.takeIf {
                ownStreams.any { s -> ownShared(s)?.ended == false }
            }?.let { m -> { done(); unsharing = m.id } },
            onShareAgain = ownStreams.filter { ownShared(it)?.ended == true }.takeIf { it.isNotEmpty() }?.let { again -> { done(); setShared(again, false) } },
            onDismiss = { actions = false },
            onInfo = { info = chosen.firstOrNull(); done() },
            onReply = { done(); startReply(chosen.firstOrNull()) },
            onForward = { forward = true },
            onCopy = { copyWords(chosen.filter { !it.text.isNullOrEmpty() }) },
            onRemove = { ask = Ask.Remove },
        )
    }
    fun forwardTo(toChat: String, toName: String) {
        forward = false
        node.save { forwardedTo(store, toChat) }
        // Their files go into that chat's composer, oldest first, and their words into its message box, to add to
        // and send from there; files only once they're here.
        val ids = folded.expand(target).toSet()
        // A streamed one goes too: fetched from its sender first (its ring shows how far), or from where this phone picked it.
        fun streamedHere(m: Message) = m.attachment?.live == true && (m.senderId == "self" || attachments[m.id].let { it is Attach.File && it.stream != null })
        val chosen = stored.filter { it.id in ids && (!it.text.isNullOrEmpty() || it.attachment?.ready == true || streamedHere(it)) }
        done()
        if (chosen.isEmpty()) return notYet()
        val fetching = chosen.filter { it.attachment?.live == true && it.senderId != "self" }
        if (fetching.isNotEmpty()) toaster.show(if (fetching.size == 1) "Getting it from ${fetching[0].senderName} first" else "Getting ${fetching.size.grouped()} files from their senders first")
        scope.launch {
            fetching.forEach { node.paired.keepStreamed(it.id).join() }
            val picks = chosen.mapNotNull { m ->
                val a = node.store.message(m.id)?.attachment ?: return@mapNotNull null
                val uri = when {
                    a.ready -> android.net.Uri.fromFile(node.store.file(m.id)).toString()
                    a.live && m.senderId == "self" -> a.source
                    else -> null
                } ?: return@mapNotNull null
                Picked(uri, a.name, a.size, a.mimeType, a.ratio ?: (4f / 3f), a.seconds ?: 0)
            }
            val words = chosen.mapNotNull { it.text?.takeIf(String::isNotBlank) }.joinToString("\n")
            val missed = chosen.count { it.attachment != null } - picks.size
            if (missed > 0) toaster.show("Couldn't get ${if (missed == 1) "a file" else "${missed.grouped()} files"} from their sender", alert = true)
            if (picks.isEmpty() && words.isEmpty()) return@launch
            forwarding[toChat] = picks to words
            go.chat(toChat)
        }
    }
    if (forward) ForwardScreen(
        target.size, others, lastByChat, onDismiss = { forward = false },
        groups = forwardGroups, onGroup = { forwardTo(it.chatId, it.name) }, forwardedTo = forwardOrder,
    ) { to -> forwardTo(pairChatId(to.id), to.name) }
    trayViewing?.let { if (it < tray.size) PickedViewer(tray, it) { trayViewing = null } }
    if (trayAll && tray.isNotEmpty()) PickedGrid(tray, onRemove = { gone -> tray = tray.filterIndexed { i, _ -> i !in gone } }, onAdd = { attachMore = true; attach = true }, onPreview = ::previewPicked, streaming = if (streams && showWay) streamTray to chooseWay else null) { trayAll = false }
    if (attach) AttachSheet(name, onDismiss = { attach = false }, clipboard = !attachMore) { what ->
        when (what) {
            "Photos & videos" -> pickers.gallery()
            "Camera" -> camera = true
            "Clipboard" -> clipPicking = true
            "Folder" -> pickers.folder()
            else -> pickers.files()
        }
    }
    // Words go into the message box as a paste from the offer does; a picture joins what's picked. Nothing is sent.
    if (clipPicking) ClipPicker(
        node, onDismiss = { clipPicking = false },
        onText = { words -> draft = if (draft.isBlank()) words else "$draft $words" },
        onPicture = pickers.adopt,
    )
    // Someone in the Lounge who joined a laptop's LANDrop from a browser: the phone can't reach them yet.
    browserGuest?.let { m ->
        Sheet({ browserGuest = null }) {
            Column(Modifier.fillMaxWidth().padding(horizontal = 24.dp).padding(bottom = 24.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                Avatar(m.senderName, m.senderId, 64.dp, deviceId = m.senderId)
                Spacer(Modifier.height(12.dp))
                Text(m.senderName, fontSize = 18.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground, textAlign = TextAlign.Center)
                Spacer(Modifier.height(6.dp))
                Text(
                    "Using AirVite in a browser, on a laptop this phone isn't paired with. Pair with that laptop to chat with them through it, or talk here in the Lounge.",
                    fontSize = 14.5.sp, color = colors.muted, textAlign = TextAlign.Center,
                )
                Spacer(Modifier.height(20.dp))
                FilledAction("OK", Modifier.fillMaxWidth()) { browserGuest = null }
            }
        }
    }
    if (camera) Sheet({ camera = false }, "Camera") {
        SheetItem("Take a photo", Ico.Camera) { camera = false; pickers.photo() }
        SheetItem("Record a video", Ico.PlayBold) { camera = false; pickers.video() }
    }
    info?.let { m ->
        CompositionLocalProvider(LocalPlayer provides player) {
            val copies = remember(m.id, version) { node.store.copiesOf(m.id) }
            // Your own in the Lounge: who on other LANDrops has seen it, kept current while the sheet is open.
            val viewers = query(node, emptyList<io.github.engineerdilnawaz.landrop.core.LoungeViewer>(), m.id) {
                if (lounge && m.senderId == "self") node.store.seenBy(m.id) else emptyList()
            }
            // Your own in a group: each member, and whether they've read it.
            val readers = query(node, emptyList<Pair<io.github.engineerdilnawaz.landrop.core.PairedDevice, Long>>(), m.id) {
                if (inGroup && m.senderId == "self") node.paired.groupReaders(chatId) else emptyList()
            }
            MessageInfoSheet(
                m, device, theyRead, attachments.get(m.id), failed = false, copies = copies, kept = kept[m.id],
                viewers = viewers.takeIf { lounge && m.senderId == "self" },
                readers = readers.takeIf { inGroup && m.senderId == "self" },
            ) { info = null }
        }
    }
    // Your own streamed photos and videos, one by one, in the album grid and full screen: stopped or not, and to change it.
    val ownSharing: (MediaItem) -> Boolean? = { item ->
        // From the album itself where the chat's page doesn't hold it: a big one's page holds only its first few.
        ownShared(item.message)?.ended ?: item.ownStopped
    }
    val setSharing: (List<MediaItem>, Boolean) -> Unit = { items, stop -> setShared(items.map { it.message }, stop) }
    album?.let { (from, id) ->
        val m = storedById[id]
        // A big one's whole is read on opening; until it's in, only what's wholly here shows.
        val onPage = attachments[id] as? Attach.Album
        var read by remember(id) { mutableStateOf<Attach.Album?>(null) }
        LaunchedEffect(onPage) { read = onPage?.let { wholeAlbum(it) } }
        val a = read ?: onPage?.takeUnless { it.partial }
        val items = remember(m, a) { if (m != null && a != null) albumItems(m, a, from) else emptyList() }
        // Each file by its message: an album can hold several of the same name.
        val files = remember(a) { a?.tiles?.mapNotNull { t -> t.file?.let { name -> t.message?.let { AlbumFile(it, name) } } }.orEmpty() }
        // Stopped ones are greyed; only someone else's are closed too, as on the laptops: your own still open.
        val greyedFiles = remember(a) { a?.tiles?.filter { it.file != null && it.stopped }?.mapNotNull { it.message }?.toSet().orEmpty() }
        val stoppedFiles = if (m?.senderId == "self") emptySet() else greyedFiles
        val savedFiles = remember(a) { a?.tiles?.filter { it.file != null && !it.streamed }?.mapNotNull { it.message }?.toSet().orEmpty() }
        // One of its files as its bubble shows it: read from the store where the chat's page doesn't hold it, as a big
        // album's page holds only its first few.
        suspend fun fileOf(id: String): Pair<Message, Attach>? =
            storedById[id]?.let { s -> attachments[s.id]?.let { s to it } }
                ?: withContext(Dispatchers.IO) { node.store.message(id) }?.let { s -> attachFor(s)?.let { s to it } }
        // Its songs and recordings, each playing in its tile: those its name says are sound, read as fileOf does.
        val audioFiles by produceState(emptyMap<String, AlbumAudio>(), a) {
            value = files.filter { isSoundName(it.name) }.mapNotNull { f ->
                fileOf(f.id)?.takeIf { (s, _) -> s.attachment?.mimeType?.startsWith("audio/") == true }?.let { (s, x) ->
                    // Played from here once copied, else from its sender while they share it.
                    val sound = when (x) { is Attach.Audio -> x.asset; is Attach.File -> x.uri ?: x.stream; else -> null }
                    f.id to AlbumAudio(s.id, sound, s.attachment?.seconds ?: 0)
                }
            }.toMap()
        }
        // Deleted while open: the page closes.
        LaunchedEffect(onPage == null) { if (onPage == null) album = null }
        // Opens once all of it is in, not empty and then filling.
        if (a != null) CompositionLocalProvider(LocalPlayer provides player) {
            AlbumGrid(
                from, m?.createdAt ?: 0L, items, files, stoppedFiles, savedFiles, audioFiles,
                onSaveFiles = { these ->
                    these.count { f ->
                        // One streamed to this phone is saved from its sender, while they share it.
                        val uri = (fileOf(f.id)?.second as? Attach.File)?.let { it.uri ?: it.stream }
                        uri != null && saveToDownloads(context, uri, f.name)
                    }
                },
                onFile = { f -> scope.launch { fileOf(f.id)?.let { (s, x) -> openAttachment(s, x) } } },
                onOpen = { openAlbumItem(items, it) },
                sharing = ownSharing, onSharing = setSharing, toCome = (a.count - a.tiles.size).coerceAtLeast(0), greyedFiles = greyedFiles,
            ) { album = null }
        }
    }
    // Over the album's page too, where one of its files is opened.
    snippet?.let { SnippetViewer(it) { snippet = null } }
    preview?.let { (n, u, k) ->
        val save = { scope.launch { if (saveToDownloads(context, u, n)) toaster.show("Saved $n to Downloads") else toaster.show("Couldn't save $n", alert = true) }; Unit }
        FilePreview(n, u, k, onSave = save.takeIf { !previewingPicked }) { preview = null }
    }
    pdf?.let { name ->
        val context = androidx.compose.ui.platform.LocalContext.current
        val file by produceState<java.io.File?>(null, name, pdfUri) { value = pdfUri?.let { runCatching { cacheCopy(context, it, name) }.getOrNull() } }
        PdfReader(name, file, canShare = !previewingPicked) { pdf = null }
    }
    streamed?.let { (m, a) ->
        val from = whoSent(m.senderId, m.senderName)
        val close = { streamed = null }
        Sheet(
            onDismiss = close, title = if (a.streamed) "Streamed from $from" else "On $from",
            subtitle = when {
                a.note?.startsWith("waiting") == true -> "It comes to this phone by itself as soon as $from is back."
                a.stream == null -> "It stays on $from, and opens while they're here. They aren't right now."
                a.streamed -> "It stays on $from and plays from there while they're here, so it goes when they do. Save a copy to keep it on this phone."
                else -> "AirVite can't show this kind of file. Save a copy to open it on this phone."
            },
        ) {
            Column(Modifier.padding(horizontal = 24.dp, vertical = 12.dp)) {
                if (a.stream != null && a.download) {
                    if (a.video) {
                        BigButton("Play") {
                            close()
                            node.save { store.setSetting("stream_told:${m.id}", "1") }
                            playStreamed(m, a)
                        }
                        Spacer(Modifier.height(10.dp))
                    }
                    BigButton("Save a copy (${bytes(a.size)})", secondary = a.video) {
                        close()
                        if (a.streamed) node.save { store.setSetting("stream_told:${m.id}", "1") }
                        keep(m, a)
                    }
                } else BigButton("OK") { close() }
            }
        }
    }
    // Something open full screen, or its sheet, that its sender stops sharing: it closes at once, saying why.
    LaunchedEffect(stored) {
        val stopped = stored.filter { it.senderId != "self" && it.attachment?.let { a -> (a.live || a.holder != null) && a.stopped } == true }.associateBy { it.id }
        if (stopped.isEmpty()) return@LaunchedEffect
        val gone = media?.first?.firstNotNullOfOrNull { stopped[it.key.substringBefore('/')] ?: folded.members[it.key.substringBefore('/')]?.firstNotNullOfOrNull(stopped::get) }
            ?: streamed?.first?.let { stopped[it.id] }
            ?: audio?.first?.takeIf { audio?.second?.asset?.startsWith("http") == true }?.let { stopped[it.id] }
        if (gone != null) {
            media = null
            streamed = null
            if (audio?.first?.id == gone.id) { player.stop(); audio = null }
            toaster.show("${gone.senderName} stopped sharing it")
        }
    }
    media?.let { (items, start) ->
        MediaViewer(items, start, onCopied = { key -> stored.lastOrNull { it.id == key }?.let { node.paired.copied(it) } }, sharing = ownSharing, onSharing = setSharing) { media = null }
    }
    copyViewing?.let { MediaViewer(listOf(it), 0, canSave = false, canCopy = false) { copyViewing = null } }
    folder?.let { f -> FolderBrowser(f.uri!!, f.name) { folder = null } }
    cantShow?.let { (m, f) ->
        CantShowSheet(
            f.name, onDismiss = { cantShow = null },
            onOpen = { f.uri?.let { u -> scope.launch { openWithApp(context, f.name, { toaster.show(it, alert = true) }) { out -> openFile(context, u)!!.use { it.copyTo(out) } } } } },
            onSave = { openOrDownload(m, f) },
        )
    }
    audio?.let { (m, a) -> CompositionLocalProvider(LocalPlayer provides player) { AudioScreen(m, a) { audio = null } } }
    // Stopping sharing your own Lounge file: the others' cards say Removed. A copy someone already fetched stays theirs.
    // Your own streamed one: refused from now on, and whoever it went to can't play it, nor keep what they'd loaded.
    unsharing?.let { id ->
        val who = if (inGroup) "Everyone in $name" else name
        Sheet(
            onDismiss = { unsharing = null }, title = "Stop sharing?",
            subtitle = if (lounge) "It shows as Removed on every AirVite on this Wi-Fi. Anyone who already downloaded it keeps their copy."
                else "$who can't play or save it from now on, and what they'd loaded of it goes. A copy they already saved stays theirs. You can share it again.",
        ) {
            Column(Modifier.padding(horizontal = 24.dp, vertical = 12.dp)) {
                BigButton("Stop sharing", danger = true) {
                    unsharing = null
                    val ids = folded.expand(listOf(id))
                    if (lounge) ids.forEach { node.lounge.stopSharing(it) } else node.paired.shareStreaming(ids, stop = true)
                }
                Spacer(Modifier.height(10.dp))
                BigButton("Cancel", secondary = true) { unsharing = null }
            }
        }
    }
    when (ask) {
        Ask.DeleteGroup -> ChatConfirmSheet(
            "Delete $name?", "Its messages and files go from this phone, and it leaves your chats. This can't be undone.", "Delete",
            onDismiss = { ask = null },
        ) { node.paired.deleteLeftGroup(chatId); go.back() }
        Ask.Clear -> ChatConfirmSheet(
            "Clear $name?", "All messages so far are removed from this device. ${if (inGroup) "Everyone else in the group" else name} keeps theirs.", "Clear chat",
            onDismiss = { ask = null },
        ) { node.scope.launch { node.store.clearChat(chatId) } }
        Ask.Unpair -> ChatConfirmSheet(
            "Unpair $name?", "Neither of you can send anything more until you pair again. This chat's history stays on both.", "Unpair",
            onDismiss = { ask = null },
        ) { node.paired.unpair(deviceId) }
        Ask.Remove -> {
            // Your own, sent within DELETE_FOR_EVERYONE_MS, can also go for everyone; never with a guest (their laptop
            // doesn't pass deletes on), nor once unpaired, nor in a group you left (it can't be told). The chat with
            // yourself is on this phone alone: a plain delete.
            val now = System.currentTimeMillis()
            val ids = folded.expand(target)
            val chosen = stored.filter { it.id in ids }
            val forEveryone = !mine && !relayed && !unpaired && !leftGroup && chosen.isNotEmpty() &&
                chosen.all { it.senderId == "self" && !it.deleted && now - it.createdAt <= DELETE_FOR_EVERYONE_MS }
            val close = { ask = null; done() }
            Sheet(
                onDismiss = { ask = null }, title = if (target.size == 1) "Delete message?" else "Delete ${target.size.grouped()} messages?",
                subtitle = when {
                    mine -> "It's gone from this phone. This can't be undone."
                    forEveryone -> "For everyone, it disappears from every device in this chat, and can't be undone. For you, only from this phone: it waits 30 days under ⋮ → Deleted for me."
                    else -> "It's gone from this phone; the others keep their copy. It waits 30 days under ⋮ → Deleted for me."
                },
            ) {
                Column(Modifier.padding(horizontal = 24.dp, vertical = 12.dp)) {
                    if (forEveryone) {
                        BigButton("Delete for everyone", danger = true, soft = true) {
                            close()
                            if (lounge) ids.forEach(node.lounge::deleteForEveryone) else for (id in ids) node.paired.deleteForBoth(id)
                        }
                        Spacer(Modifier.height(10.dp))
                    }
                    BigButton(if (mine) "Delete" else "Delete for me", danger = !forEveryone, soft = true, secondary = forEveryone) {
                        close()
                        if (mine) for (id in ids) node.paired.deleteForBoth(id)
                        else if (lounge) node.lounge.forget(ids)
                        else node.scope.launch { ids.forEach(node.store::forgetForMe) }
                    }
                }
            }
        }
        null -> {}
    }
}

/** Beside a message: in the Lounge the face of whoever wrote it, elsewhere the one device of the chat. */
@Composable
private fun ChatFace(m: Message, many: Boolean, name: String, seed: String, deviceId: String, onSender: (Message) -> Unit) {
    if (many) Box(Modifier.clip(CircleShape).clickable { onSender(m) }) { Avatar(m.senderName, m.senderId, 32.dp, deviceId = m.senderId) }
    else Avatar(name, seed, 32.dp, deviceId = deviceId)
}

/** The header: back, who it is and whether they're here, search and the menu. */
@Composable
private fun ChatBar(name: String, seed: String, deviceId: String, here: Boolean, unpaired: Boolean, lounge: Boolean, self: io.github.engineerdilnawaz.landrop.core.Node?, groupIcon: String? = null, status: String?, typing: Boolean, onBack: () -> Unit, onTitle: () -> Unit, onSearch: () -> Unit, onMore: () -> Unit) {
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
                // Too long to fit: it scrolls by slowly, round and round, instead of being cut short.
                if (status != null) Text(
                    status, Modifier.basicMarquee(iterations = Int.MAX_VALUE, initialDelayMillis = 1500, spacing = MarqueeSpacing(32.dp), velocity = 28.dp),
                    fontSize = 13.sp, color = if (typing) colors.accent else colors.muted, maxLines = 1,
                )
            }
        }
        IconButton(onClick = onSearch) { Icon(Ico.Search, "Search this chat", tint = colors.foreground) }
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

/** The other side is typing: their live draft as it grows, or three dots that rise and fall in turn. */
/** "typing…" alone is refreshed this often, as on the laptops. */
private const val TYPING_EVERY_MS = 3_000L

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

/** Where messages are written: attach, the field (with the message being answered), send. */
@OptIn(androidx.compose.foundation.ExperimentalFoundationApi::class)
@Composable
private fun Composer(
    voice: VoiceState?,
    voiceDraft: VoiceDraft?,
    onVoiceDraft: (send: Boolean) -> Unit,
    draft: String, picked: List<Picked>, reading: Int?, onRemovePicked: (Int) -> Unit, onClearPicked: () -> Unit, onOpenPicked: (Int) -> Unit, onViewAllPicked: () -> Unit,
    streaming: Pair<Boolean, (Boolean) -> Unit>? = null,
    paste: String?, onPaste: () -> Unit, onImages: (List<android.net.Uri>) -> Unit, onSkipPaste: () -> Unit, onPasteHeight: (Int) -> Unit, onFocus: (Boolean) -> Unit,
    onDraft: (String) -> Unit, replyTo: Message?, editing: Boolean, replyPreview: String, replyAttach: Attach?, onQuote: () -> Unit, onCancelReply: () -> Unit, onAttach: () -> Unit, focusRequester: FocusRequester, onSend: () -> Unit) {
    val canSend = draft.isNotBlank() || picked.isNotEmpty()
    // The field keeps its own state (that's what lets the keyboard hand it pictures); the draft follows it, and a
    // change from outside (sent, pasted) is put back into it.
    val field = androidx.compose.foundation.text.input.rememberTextFieldState(draft)
    LaunchedEffect(draft) { if (field.text.toString() != draft) field.edit { replace(0, length, draft) } }
    val follow by androidx.compose.runtime.rememberUpdatedState(onDraft)
    LaunchedEffect(field) { snapshotFlow { field.text.toString() }.collect { follow(it) } }
    Column(Modifier.fillMaxWidth().navigationBarsPadding().imePadding()) {
    val mentionInk = colors.mention
    val tint = LocalMentions.current?.let { here ->
        remember(here, mentionInk) {
            androidx.compose.foundation.text.input.OutputTransformation {
                val words = asCharSequence().toString()
                for (f in findMentions(words, here.people, here.selfName)) if (f.who != null && f.range.last < length) {
                    addStyle(androidx.compose.ui.text.SpanStyle(color = mentionInk), f.range.first, f.range.last + 1)
                }
            }
        }
    }
    // Typing "@" in a group or the Lounge: who it could be, to tap in. Two with the same name are told apart by their
    // pictures; the message says just the name, and a tap on it asks which one.
    val mentions = LocalMentions.current
    val typed = mentions?.let { mentionTyped(field.text.toString(), field.selection.end) }
    val matches = if (typed == null || mentions == null) emptyList() else mentions.people
        .filter { it.name.contains(typed, ignoreCase = true) }
        .sortedBy { if (it.name.startsWith(typed, ignoreCase = true)) 0 else 1 }
    // Kept while it fades out, so the card doesn't empty first.
    var shown by remember { mutableStateOf(matches) }
    if (matches.isNotEmpty()) shown = matches
    // Just copied something: a small pill over the message box, tap to paste it, drag it down to leave it be.
    // Out of the way while the @ list is up, which floats where it was; it comes back after.
    AnimatedVisibility(paste != null && matches.isEmpty(), enter = fadeIn(tween(160)) + expandVertically(tween(200)), exit = fadeOut(tween(120)) + shrinkVertically(tween(160))) {
        val scope = rememberCoroutineScope()
        val drag = remember { androidx.compose.animation.core.Animatable(0f) }
        val away = with(androidx.compose.ui.platform.LocalDensity.current) { 32.dp.toPx() }
        DisposableEffect(Unit) { onDispose { onPasteHeight(0) } }
        Box(Modifier.fillMaxWidth().onSizeChanged { onPasteHeight(it.height) }.padding(top = 6.dp), contentAlignment = Alignment.Center) {
            Row(
                Modifier.offset { androidx.compose.ui.unit.IntOffset(0, drag.value.toInt()) }
                    .graphicsLayer { alpha = 1f - (drag.value / (away * 2)).coerceIn(0f, 0.8f) }
                    .draggable(
                        rememberDraggableState { scope.launch { drag.snapTo((drag.value + it).coerceAtLeast(0f)) } },
                        Orientation.Vertical,
                        onDragStopped = { if (drag.value > away) onSkipPaste() else drag.animateTo(0f) },
                    )
                    .clip(Pill).background(if (colors.dark) colors.field else colors.panel).clickable(onClick = onPaste)
                    .padding(start = 12.dp, end = 16.dp, top = 9.dp, bottom = 9.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                val picture = paste == "image" || paste == "gif"
                Icon(if (picture) Ico.Gallery else Ico.Clipboard, null, Modifier.size(18.dp), tint = colors.chipOnInk)
                Spacer(Modifier.width(8.dp))
                Text(
                    when (paste) { "gif" -> "Tap to paste GIF"; "image" -> "Tap to paste image"; else -> "Tap to paste text" },
                    fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground,
                )
            }
        }
    }
    // Floats over the messages just above the message box, like WhatsApp's: it takes no room of its own, so the box
    // and the messages behind it don't move. After the paste suggestion, so it covers that too.
    Box(Modifier.fillMaxWidth().layout { measurable, constraints ->
        val list = measurable.measure(constraints.copy(minHeight = 0, maxHeight = Constraints.Infinity))
        layout(list.width, 0) { list.place(0, -list.height) }
    }) {
        androidx.compose.animation.AnimatedVisibility(matches.isNotEmpty(), enter = fadeIn(tween(140)), exit = fadeOut(tween(100))) {
            Column(
                // About four and a half rows, then it scrolls.
                Modifier.fillMaxWidth().padding(horizontal = 12.dp).padding(bottom = 6.dp).heightIn(max = 224.dp).clip(Squircle(20.dp))
                    .background(if (colors.dark) colors.field else colors.panel).verticalScroll(rememberScrollState()).padding(vertical = 4.dp),
            ) {
                for (who in shown) Row(
                    Modifier.fillMaxWidth().clickable {
                        val end = field.selection.end
                        val at = field.text.lastIndexOf('@', end - 1)
                        if (at >= 0) field.edit { replace(at, end, "@${who.name} ") }
                    }.padding(horizontal = 14.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Avatar(who.name, who.id, 28.dp, deviceId = who.id)
                    Spacer(Modifier.width(12.dp))
                    Text(who.name, fontSize = 15.sp, color = colors.foreground, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            }
        }
    }
    // One container holds it all: what you're replying to, what you picked, then +, the words and send. The whole of it
    // grows and shrinks smoothly as picks come and go, not just the text field.
    Column(
        // Floats like the tab bar: the same fill, rounded the same way, off the edges.
        // Every tap on it is its own: none falls through to a bubble behind it.
        Modifier.fillMaxWidth().padding(start = 12.dp, end = 12.dp, top = 4.dp, bottom = 12.dp)
            .clip(Squircle(28.dp)).background(if (colors.dark) colors.field else colors.panel).clickable(interactionSource = null, indication = null) {}
            .animateContentSize(tween(220)),
    ) {
        replyTo?.let { r -> ReplyBar(r, editing, replyPreview, replyAttach, onQuote, onCancelReply) }
        if (picked.isNotEmpty() || reading != null) PickedTray(picked, onRemove = onRemovePicked, onClear = onClearPicked, onOpen = onOpenPicked, onViewAll = onViewAllPicked, streaming = streaming, reading = reading)
        Row(Modifier.fillMaxWidth().padding(6.dp), verticalAlignment = Alignment.Bottom) {
            if (voice != null && (voice.phase != VoicePhase.Idle || voice.binning)) RecordingBar(voice, Modifier.weight(1f))
            else if (voiceDraft != null) { VoiceDraftBar(voiceDraft, onVoiceDraft); return@Row } else {
            Box(Modifier.size(44.dp).clip(CircleShape).clickable(onClick = onAttach), contentAlignment = Alignment.Center) {
                Icon(Ico.Add, "Attach", tint = colors.muted)
            }
            Box(Modifier.weight(1f).heightIn(min = 44.dp).padding(start = 4.dp, end = 8.dp, top = 11.dp, bottom = 11.dp), contentAlignment = Alignment.CenterStart) {
                if (draft.isEmpty()) Text(if (picked.isEmpty()) "Type a message" else "Add a caption", color = colors.muted, style = chatText)
                BasicTextField(
                    field,
                    Modifier.fillMaxWidth().focusRequester(focusRequester).onFocusChanged { onFocus(it.isFocused) }
                        // Pictures and GIFs from the keyboard (its clipboard, GIFs, stickers) come with leave to read them.
                        .contentReceiver { content ->
                            if (!content.hasMediaType(androidx.compose.foundation.content.MediaType.Image)) return@contentReceiver content
                            val uris = mutableListOf<android.net.Uri>()
                            content.consume { item -> item.uri?.let { uris += it } != null }.also { if (uris.isNotEmpty()) onImages(uris) }
                        },
                    textStyle = chatText.copy(color = colors.foreground), cursorBrush = SolidColor(colors.accent),
                    // A whole "@Name" of someone here shows in the mention colour as it's typed, as in WhatsApp; the
                    // words themselves don't change, and a name cut short goes back to plain.
                    outputTransformation = tint,
                    lineLimits = androidx.compose.foundation.text.input.TextFieldLineLimits.MultiLine(maxHeightInLines = 6),
                    keyboardOptions = KeyboardOptions(capitalization = androidx.compose.ui.text.input.KeyboardCapitalization.Sentences),
                )
            }
            }
            // Nothing typed or picked: the mic, to hold for a voice note. It stays while recording, under the thumb.
            if (voice != null && (!canSend || voice.phase != VoicePhase.Idle)) { MicButton(voice); return@Row }
            // It wakes as you type: brightening and growing a touch, instead of switching on.
            val awake by androidx.compose.animation.core.animateFloatAsState(if (canSend) 1f else 0f, tween(180), label = "send")
            // Sent: one crisp confirming click under the thumb.
            val sendHaptics = androidx.compose.ui.platform.LocalHapticFeedback.current
            Box(
                Modifier.size(44.dp).graphicsLayer { alpha = 0.4f + 0.6f * awake; scaleX = 0.92f + 0.08f * awake; scaleY = scaleX }
                    .clip(CircleShape).background(colors.accentFill).clickable(enabled = canSend) { sendHaptics.performHapticFeedback(androidx.compose.ui.hapticfeedback.HapticFeedbackType.Confirm); onSend() },
                contentAlignment = Alignment.Center,
            ) { Icon(Ico.SendBold, "Send", Modifier.size(20.dp).offset(x = 1.dp), tint = Color.White) }
        }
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

/** Where you'd write, in a group you left: said plainly, with the way to delete it. */
@Composable
private fun LeftGroupFooter(onDelete: () -> Unit) {
    Column(
        Modifier.fillMaxWidth().background(colors.panel).navigationBarsPadding().padding(start = 24.dp, end = 24.dp, top = 18.dp, bottom = 14.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Text("You left this group", fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground)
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
private object PasteOffer {
    var handled = 0L
    /** The copy put aside from above the message box (✕ or swiped away), which Show copied in the menu brings back. */
    var dismissed = 0L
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

/** What Forward hands to the chat it opens: the files for its composer and the words for its message box, by chat. */
private val forwarding = java.util.concurrent.ConcurrentHashMap<String, Pair<List<Picked>, String>>()

/**
 * Over the composer, what you're answering (or editing): who, and what it says, with its picture when it has one.
 * A tap goes to it in the chat; the cross lets it go.
 */
@Composable
private fun ReplyBar(r: Message, editing: Boolean, preview: String, quoted: Attach?, onQuote: () -> Unit, onCancel: () -> Unit) {
    // Your own in the accent, as you are everywhere; others in the colour their name keeps.
    val tint = if (editing || r.senderId == "self") colors.chipOnInk else nameColour(r.senderId)
    Row(
        Modifier.padding(start = 6.dp, end = 6.dp, top = 6.dp).fillMaxWidth().height(androidx.compose.foundation.layout.IntrinsicSize.Min).clip(Squircle(22.dp))
            .background(tint.copy(alpha = 0.1f)).clickable(onClick = onQuote).padding(start = 12.dp, top = 8.dp, bottom = 8.dp, end = 2.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.width(3.dp).fillMaxHeight().clip(Pill).background(tint))
        Spacer(Modifier.width(10.dp))
        Column(Modifier.weight(1f)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(if (editing) Ico.Edit else Ico.Reply, null, Modifier.size(14.dp), tint = tint)
                Spacer(Modifier.width(5.dp))
                Text(
                    if (editing) "Editing message" else if (r.senderId == "self") "Replying to yourself" else "Replying to ${r.senderName}",
                    fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = tint, maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
            }
            Spacer(Modifier.height(2.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                quotedIcon(quoted)?.let { Icon(it, null, Modifier.size(15.dp), tint = colors.muted); Spacer(Modifier.width(4.dp)) }
                Text(preview, fontSize = 14.sp, color = colors.foreground.copy(alpha = 0.8f), maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
        QuoteThumb(quoted, Modifier.padding(start = 8.dp))
        IconButton(onClick = onCancel, Modifier.size(40.dp)) {
            Icon(Ico.Close, if (editing) "Cancel edit" else "Cancel reply", Modifier.size(18.dp), tint = colors.muted)
        }
    }
}

/**
 * A voice note kept from when you left mid-recording: the bin, play to hear it first, its waveform (what's played in the
 * accent, the bars about the playhead bobbing while it plays; a tap goes there), its time, and Send.
 */
@Composable
private fun androidx.compose.foundation.layout.RowScope.VoiceDraftBar(draft: VoiceDraft, onDone: (send: Boolean) -> Unit) {
    val player = remember(draft.file) { runCatching { android.media.MediaPlayer().apply { setDataSource(draft.file.path); prepare() } }.getOrNull() }
    var playing by remember(draft.file) { mutableStateOf(false) }
    var at by remember(draft.file) { mutableStateOf(0L) }
    val ms = draft.ms.coerceAtLeast(1)
    DisposableEffect(player) {
        player?.setOnCompletionListener { playing = false; at = 0L }
        onDispose { player?.release() }
    }
    LaunchedEffect(playing) {
        if (player == null) return@LaunchedEffect
        if (!playing) { runCatching { if (player.isPlaying) player.pause() }; return@LaunchedEffect }
        runCatching { player.start() }.onFailure { playing = false; return@LaunchedEffect }
        while (playing) { at = runCatching { player.currentPosition.toLong() }.getOrDefault(at); androidx.compose.runtime.withFrameMillis { } }
    }
    // The bars rise in when it appears, and bob about the playhead while it plays.
    val rise = remember(draft.file) { androidx.compose.animation.core.Animatable(0f) }
    LaunchedEffect(draft.file) { rise.animateTo(1f, tween(420)) }
    val bob by androidx.compose.animation.core.rememberInfiniteTransition(label = "bob")
        .animateFloat(0f, (2 * Math.PI).toFloat(), androidx.compose.animation.core.infiniteRepeatable(tween(900, easing = androidx.compose.animation.core.LinearEasing)), label = "bob")
    val played = colors.chipOnInk
    val rest = colors.muted.copy(alpha = 0.45f)
    val share = (at.toFloat() / ms).coerceIn(0f, 1f)
    Box(Modifier.size(44.dp).clip(CircleShape).clickable { playing = false; onDone(false) }, contentAlignment = Alignment.Center) {
        Icon(Ico.Trash, "Throw away voice note", Modifier.size(22.dp), tint = colors.danger)
    }
    Box(
        Modifier.align(Alignment.CenterVertically).padding(start = 2.dp).size(38.dp).clip(CircleShape).background(colors.chipOn).clickable(enabled = player != null) { playing = !playing },
        contentAlignment = Alignment.Center,
    ) { Icon(if (playing) Ico.PauseBold else Ico.PlayBold, if (playing) "Pause" else "Listen", Modifier.size(16.dp), tint = colors.chipOnInk) }
    androidx.compose.foundation.Canvas(
        Modifier.weight(1f).height(44.dp).padding(horizontal = 10.dp)
            .pointerInput(player) {
                detectTapGestures { p ->
                    val to = ((p.x / size.width).coerceIn(0f, 1f) * ms).toLong()
                    runCatching { player?.seekTo(to.toInt()) }; at = to
                }
            },
    ) {
        val n = draft.bars.size.coerceAtLeast(1)
        val step = size.width / n
        val w = (step * 0.55f).coerceAtMost(3.5.dp.toPx())
        val tallest = size.height * 0.7f
        draft.bars.forEachIndexed { i, l ->
            val x = step * i + step / 2
            val near = playing && kotlin.math.abs(i.toFloat() / n - share) < 0.08f
            val lift = if (near) 0.18f * (1f + kotlin.math.sin(bob + i)) else 0f
            val h = (3.dp.toPx() + (l + lift).coerceAtMost(1f) * tallest) * rise.value
            drawLine(
                if (i.toFloat() / n < share) played else rest,
                androidx.compose.ui.geometry.Offset(x, size.height / 2 - h / 2), androidx.compose.ui.geometry.Offset(x, size.height / 2 + h / 2),
                strokeWidth = w, cap = androidx.compose.ui.graphics.StrokeCap.Round,
            )
        }
    }
    Text(
        (if (playing || at > 0) at else ms).let { "%d:%02d".format(it / 60000, it / 1000 % 60) },
        Modifier.align(Alignment.CenterVertically).padding(end = 8.dp), fontSize = 13.sp, color = colors.muted, maxLines = 1,
    )
    Box(Modifier.size(44.dp).clip(CircleShape).background(colors.accentFill).clickable { playing = false; onDone(true) }, contentAlignment = Alignment.Center) {
        Icon(Ico.SendBold, "Send voice note", Modifier.size(20.dp).offset(x = 1.dp), tint = Color.White)
    }
}

/** How far past the newest message the list is pulled for a voice note, and how long it's then held. */
private const val PULL_VOICE_DP = 190
private const val PULL_VOICE_HOLD_MS = 650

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
