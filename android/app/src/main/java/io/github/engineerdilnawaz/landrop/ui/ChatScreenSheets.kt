package io.github.engineerdilnawaz.landrop.ui

import androidx.lifecycle.compose.collectAsStateWithLifecycle

import io.github.engineerdilnawaz.landrop.core.copyText
import io.github.engineerdilnawaz.landrop.core.copied
import io.github.engineerdilnawaz.landrop.crypto.PairCrypto
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.runtime.CompositionLocalProvider
import io.github.engineerdilnawaz.landrop.core.pairChatId
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.produceState
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.github.engineerdilnawaz.landrop.core.DELETE_FOR_EVERYONE_MS
import io.github.engineerdilnawaz.landrop.core.isGuestChat
import io.github.engineerdilnawaz.landrop.core.Message
import kotlinx.coroutines.launch
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue

/**
 * What the chat's sheets and dialogs (ChatSheets) read, change and do, handed down from ChatScreen as it is: its state
 * stays remembered there, so each sheet opens, keeps and clears exactly as it did; the values are as of this composition.
 */
internal class ChatSheetsState(
    val node: io.github.engineerdilnawaz.landrop.core.Node,
    val chatId: String,
    val go: Go,
    val name: String,
    val lounge: Boolean,
    val mine: Boolean,
    val many: Boolean,
    val relayed: Boolean,
    val inGroup: Boolean,
    val unpaired: Boolean,
    val leftGroup: Boolean,
    val device: io.github.engineerdilnawaz.landrop.core.PairedDevice?,
    val deviceId: String,
    val pinnedChats: List<String>,
    val offer: String?,
    val system: android.content.ClipboardManager?,
    /** What the pages hold, as drawn (see Loaded): read only by what's open. */
    val loaded: androidx.compose.runtime.State<Loaded>,
    val version: Long,
    val theyRead: Long,
    val kept: Map<String, Long>,
    val player: Player,
    val others: List<io.github.engineerdilnawaz.landrop.core.PairedDevice>,
    val lastByChat: Map<String, Message>,
    val forwardGroups: List<ForwardGroup>,
    val forwardOrder: List<String>,
    val streams: Boolean,
    val showWay: Boolean,
    val streamTray: Boolean,
    val pickers: Pickers,
    val toaster: Toaster,
    val scope: kotlinx.coroutines.CoroutineScope,
    val context: android.content.Context,
    menu: MutableState<Boolean>,
    groupInfo: MutableState<Boolean>,
    securityCode: MutableState<Boolean>,
    copying: MutableState<Boolean>,
    actions: MutableState<Boolean>,
    forward: MutableState<Boolean>,
    swiped: MutableState<String?>,
    picked: MutableState<Set<String>>,
    info: MutableState<Message?>,
    unsharing: MutableState<String?>,
    ask: MutableState<Ask?>,
    attach: MutableState<Boolean>,
    attachMore: MutableState<Boolean>,
    camera: MutableState<Boolean>,
    clipPicking: MutableState<Boolean>,
    browserGuest: MutableState<Message?>,
    album: MutableState<Pair<String, String>?>,
    snippet: MutableState<Snippet?>,
    preview: MutableState<Triple<String, String, Preview>?>,
    previewingPicked: MutableState<Boolean>,
    pdf: MutableState<String?>,
    pdfUri: MutableState<String?>,
    streamed: MutableState<Pair<Message, Attach.File>?>,
    media: MutableState<Pair<List<MediaItem>, Int>?>,
    copyViewing: MutableState<MediaItem?>,
    folder: MutableState<Attach.Folder?>,
    cantShow: MutableState<Pair<Message, Attach.File>?>,
    audio: MutableState<Pair<Message, Attach.Audio>?>,
    replyTo: MutableState<Message?>,
    editing: MutableState<Message?>,
    draft: MutableState<String>,
    tray: MutableState<List<Picked>>,
    trayAll: MutableState<Boolean>,
    trayViewing: MutableState<Int?>,
    val calm: () -> Unit,
    val startReply: (Message?) -> Unit,
    val togglePinChat: () -> Unit,
    /** Opens the search bar over the chat, from the menu. */
    val startSearch: () -> Unit,
    val askHistory: () -> Unit,
    val attachFor: (Message) -> Attach?,
    val wholeAlbum: suspend (Attach.Album, first: ((Attach.Album) -> Unit)?) -> Attach.Album,
    val ownShared: (String) -> io.github.engineerdilnawaz.landrop.core.Attachment?,
    val setShared: (List<String>, Boolean) -> Unit,
    val openAttachment: (Message, Attach) -> Unit,
    val openAlbumItem: (List<MediaItem>, Int) -> Unit,
    val playStreamed: (Message, Attach.File) -> Unit,
    /** Whether a message's sender is on the Wi-Fi now, as the chat's files read it. */
    val senderHere: (String) -> Boolean,
    val keep: (Message, Attach.File) -> Unit,
    val openOrDownload: (Message, Attach.File) -> Unit,
    val previewPicked: (Picked, Preview) -> Unit,
    val notYet: () -> Unit,
    val chooseWay: (Boolean) -> Unit,
) {
    val messages get() = loaded.value.messages
    val folded get() = loaded.value.folded
    val attachments get() = loaded.value.attachments
    val stored get() = loaded.value.stored
    val storedById get() = loaded.value.byId
    var menu by menu
    var groupInfo by groupInfo
    var securityCode by securityCode
    var copying by copying
    var actions by actions
    var forward by forward
    var swiped by swiped
    var picked by picked
    var info by info
    var unsharing by unsharing
    var ask by ask
    var attach by attach
    var attachMore by attachMore
    var camera by camera
    var clipPicking by clipPicking
    var browserGuest by browserGuest
    var album by album
    var snippet by snippet
    var preview by preview
    var previewingPicked by previewingPicked
    var pdf by pdf
    var pdfUri by pdfUri
    var streamed by streamed
    var media by media
    var copyViewing by copyViewing
    var folder by folder
    var cantShow by cantShow
    var audio by audio
    var replyTo by replyTo
    var editing by editing
    var draft by draft
    var tray by tray
    var trayAll by trayAll
    var trayViewing by trayViewing
}

/** The chat's sheets, dialogs and full-screen viewers, over the chat: its menu, picked messages' actions, forwarding, the
 * attach sheet, message info, an album's page, the viewers and the confirmations. */
@Composable
internal fun ChatSheetsState.ChatSheets() {
    val trashed = query(node, 0, chatId, menu) { node.store.trashCount(chatId) }
    // A guest this phone hosts and hasn't removed yet: the menu offers Remove.
    val removable = query(node, false, chatId, menu) { node.guests.guest(chatId)?.removed == false }
    val restore = rememberRestore(node)
    val hereNow by node.peers.here.collectAsStateWithLifecycle()
    // A paired device shown offline: the menu offers Restore connection for it.
    val restorable = device?.takeIf { !unpaired && !many && !inGroup && it.id !in hereNow }
    if (menu) ChatMenuSheet(
        onRestore = restorable?.let { d -> { restore(d.id) } },
        // A guest has no pairing to end and no history to ask for.
        name = name, pinned = chatId in pinnedChats, unpaired = unpaired, lounge = lounge, many = many || relayed,
        onDismiss = { menu = false },
        files = !io.github.engineerdilnawaz.landrop.core.isGuestChat(chatId),
        onFiles = { go.files(chatId) },
        onSearch = startSearch,
        onAskHistory = askHistory,
        onPin = togglePinChat,
        onClear = { ask = Ask.Clear },
        onRemoveGuest = if (removable) ({ ask = Ask.RemoveGuest }) else null,
        onUnpair = { ask = Ask.Unpair },
        onSecurityCode = device?.let { { securityCode = true } },
        onGroupInfo = if (inGroup) ({ groupInfo = true }) else null,
        trashed = trashed,
        onTrash = { go.trash(chatId) },
        extra = io.github.engineerdilnawaz.landrop.core.DebugHooks.calls?.menu(chatId).orEmpty(),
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
            value = chosen.mapNotNull { m -> (attachments[m.id] as? Attach.Album)?.takeIf { it.partial }?.let { m.id to wholeAlbum(it, null) } }.toMap()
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
            canEdit = chosen.size == 1 && chosen[0].let { it.senderId == "self" && !it.text.isNullOrEmpty() && it.attachment == null && !it.deleted } && !unpaired && (!relayed || isGuestChat(chatId)) && !leftGroup,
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
    if (trayAll && tray.isNotEmpty()) PickedGrid(tray, onRemove = { gone -> tray = tray.filterIndexed { i, _ -> i !in gone } }, onAdd = { attachMore = true; attach = true }, onPreview = previewPicked, streaming = if (streams && showWay) streamTray to chooseWay else null) { trayAll = false }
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
        // Its first screenful first, only on opening: once shown, a change reads the whole again in place.
        LaunchedEffect(onPage) { read = onPage?.let { wholeAlbum(it, if (read == null) { f -> read = f } else null) } }
        val a = read ?: onPage?.takeUnless { it.partial }
        val items = remember(m, a) { if (m != null && a != null) albumItems(m, a, from) else emptyList() }
        // Each file by its message: an album can hold several of the same name.
        val files = remember(a) { a?.tiles?.mapNotNull { t -> t.file?.let { name -> t.message?.let { AlbumFile(it, name) } } }.orEmpty() }
        // Stopped ones are greyed; only someone else's are closed too, as on the laptops: your own still open.
        val greyedFiles = remember(a) { a?.tiles?.filter { it.file != null && it.stopped }?.mapNotNull { it.message }?.toSet().orEmpty() }
        val stoppedFiles = if (m?.senderId == "self") emptySet() else greyedFiles
        val savedFiles = remember(a) { a?.tiles?.filter { it.file != null && !it.streamed }?.mapNotNull { it.message }?.toSet().orEmpty() }
        // One of its files as its bubble shows it: read from the store where the chat's page doesn't hold it, as a big
        // album's page holds only its first few. Its first file's id stands for the whole album there, so that one is its own.
        suspend fun fileOf(id: String): Pair<Message, Attach>? =
            storedById[id]?.let { s -> (attachments[s.id]?.takeUnless { it is Attach.Album } ?: attachFor(s))?.let { s to it } }
                ?: withContext(Dispatchers.IO) { node.store.message(id) }?.let { s -> attachFor(s)?.let { s to it } }
        // Its songs and recordings, each playing in its tile: those its name says are sound. Those on the chat's page at
        // once; the rest read from the store a batch at a time, not one by one, each batch playable as it lands.
        val audioFiles by produceState(emptyMap<String, AlbumAudio>(), a) {
            fun audioOf(s: Message, x: Attach?): AlbumAudio? = x?.takeIf { s.attachment?.mimeType?.startsWith("audio/") == true }?.let {
                // Played from here once copied, else from its sender while they share it.
                val sound = when (it) { is Attach.Audio -> it.asset; is Attach.File -> it.uri ?: it.stream; else -> null }
                AlbumAudio(s.id, sound, s.attachment?.seconds ?: 0)
            }
            val found = HashMap<String, AlbumAudio>()
            val away = ArrayList<String>()
            for (f in files) if (isSoundName(f.name)) {
                val s = storedById[f.id]
                if (s == null) away += f.id else audioOf(s, attachments[s.id]?.takeUnless { it is Attach.Album } ?: attachFor(s))?.let { found[f.id] = it }
            }
            value = HashMap(found)
            for (part in away.chunked(500)) {
                withContext(Dispatchers.IO) { node.store.messagesById(part).forEach { s -> audioOf(s, attachFor(s))?.let { found[s.id] = it } } }
                value = HashMap(found)
            }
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
                // Someone else's whose sender left or stopped it partway: the rest won't come while that lasts.
                toComeStill = m != null && m.senderId != "self" && (!senderHere(m.senderId) || a.stoppedStreams > 0),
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
        PdfReader(name, file) { pdf = null }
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
    // Something open full screen, or its sheet, or a song playing anywhere in the chat (its bubble, an album's tile, the
    // mini player), that its sender stops sharing: it closes or stops at once, saying why. A copy kept here plays on.
    fun closeStopped(stored: List<Message>) {
        val stopped = stored.filter { it.senderId != "self" && it.attachment?.let { a -> (a.live || a.holder != null) && a.stopped } == true }.associateBy { it.id }
        if (stopped.isEmpty()) return
        val shown = media?.first?.firstNotNullOfOrNull { stopped[it.key.substringBefore('/')] ?: folded.members[it.key.substringBefore('/')]?.firstNotNullOfOrNull(stopped::get) }
            ?: streamed?.first?.let { stopped[it.id] }
        // Only a song playing from its sender: one copied here (a file, not an http link) plays on.
        val playing = player.current?.takeIf { player.sound(it)?.startsWith("http") == true }?.let(stopped::get)
        val gone = shown ?: audio?.first?.takeIf { audio?.second?.asset?.startsWith("http") == true }?.let { stopped[it.id] } ?: playing
        if (gone != null) {
            if (shown != null) { media = null; streamed = null }
            if (playing != null) player.stop()
            if (audio?.first?.id == gone.id) { player.stop(); audio = null }
            toaster.show("${gone.senderName} stopped sharing it")
        }
    }
    // Watched only while something's open: what the pages hold is read as they change, never otherwise.
    val viewing = media != null || streamed != null || audio != null || player.current != null
    LaunchedEffect(viewing) {
        if (viewing) androidx.compose.runtime.snapshotFlow { stored }.collect { stored -> closeStopped(stored) }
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
        ) { node.scope.launch { node.store.clearChat(chatId); node.guests.cleared(chatId) } }
        Ask.RemoveGuest -> ChatConfirmSheet(
            "Remove $name?", "Their page ends and their saved link stops working. To chat again they scan a new QR code. This chat stays here until you clear it.", "Remove",
            onDismiss = { ask = null },
        ) { node.guests.remove(chatId.removePrefix("guest:")) }
        Ask.Unpair -> ChatConfirmSheet(
            "Unpair $name?", "Neither of you can send anything more until you pair again. This chat's history stays on both.", "Unpair",
            onDismiss = { ask = null },
        ) { node.paired.unpair(deviceId) }
        Ask.Remove -> {
            // Your own, sent within DELETE_FOR_EVERYONE_MS, can also go for everyone; never with a laptop's guest (their
            // laptop doesn't pass deletes on; a guest this phone hosts is told), nor once unpaired, nor in a group you
            // left (it can't be told). The chat with yourself is on this phone alone: a plain delete.
            val now = System.currentTimeMillis()
            val ids = folded.expand(target)
            val chosen = stored.filter { it.id in ids }
            val forEveryone = !mine && (!relayed || isGuestChat(chatId)) && !unpaired && !leftGroup && chosen.isNotEmpty() &&
                chosen.all { it.senderId == "self" && !it.deleted && it.call == null && now - it.createdAt <= DELETE_FOR_EVERYONE_MS }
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
