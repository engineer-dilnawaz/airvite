package io.github.engineerdilnawaz.landrop.core

import io.github.engineerdilnawaz.landrop.crypto.PairCrypto
import java.util.UUID
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.withPermit
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString

/** A signed request from another LANDrop, as it arrived. */
class SignedRequest(val method: String, val path: String, val body: String, val headers: (String) -> String?, val address: String)

/**
 * Chatting with paired devices, as apps/lan-server/src/paired.ts does it. Each side keeps its own copy; this phone's
 * own messages are stored as sent by "self". What the other device must hear waits in the outbox and goes in order,
 * once, whenever it's reachable. Everything travels sealed under the key only the two of them can work out, and
 * every request is signed.
 */
/** A paired device's shared picture whose bytes haven't come yet, as kept across restarts. */
@Serializable data class PendingPicture(val deviceId: String, val clip: WirePictureClip)
private const val PENDING_PICTURES = "pending_clip_pictures"

class Paired(
    private val context: android.content.Context,
    private val store: Store,
    private val scope: CoroutineScope,
    private val selfName: () -> String,
    private val onMessage: (Message, PairedDevice) -> Unit,
    private val onClip: (Clip) -> Unit,
    /** Couldn't deliver to it: the peer directory checks it, once it has been quiet long enough. */
    private val onUnreachable: (String) -> Unit,
    /** Delivered to it at `url`: that address worked. */
    private val onReached: (id: String, url: String) -> Unit,
    /** It wrote to this phone from `address`: it's here. */
    private val onHeardFrom: (id: String, address: String) -> Unit,
    private val onHistoryAsk: (PairedDevice) -> Unit,
    private val onHistoryAnswer: (PairedDevice, String) -> Unit,
    /** The other device unpaired, rather than this phone's person. */
    private val onUnpaired: (PairedDevice) -> Unit,
    private val log: NoteLog,
    /** Whether a paired device is here now, and where it's reached. */
    private val isHere: (String) -> Boolean = { false },
    private val urlOf: (String) -> String? = { null },
    /** Another paired device says `id` is reached at `url`: only a hint, tried before it's used. */
    private val onHint: (id: String, url: String) -> Unit = { _, _ -> },
    /** One of this phone's own Wi-Fi Lounge files is all here: offer it. Set once the Lounge exists. */
    var onLoungeFile: (String) -> Unit = {},
    /** Files of these messages started moving with a tap, under a title for their notification (see Transfers). */
    var onTransfer: (Collection<String>, String) -> Unit = { _, _ -> },
    /** One of this phone's own messages in a guest's chat (see Guests): to their browser. */
    /** `album`: its album's size and its place in it, for a file sent with others (Guests.sent). */
    var toGuest: (Message, album: Pair<Int, Int>?) -> Unit = { _, _ -> },
    /** Pieces of a file a guest offered, pulled from their browser (Guests.pieces). */
    var guestPieces: (suspend (String, Long, Long, (Long, ByteArray) -> Unit) -> Unit)? = null,
    /** Who hears a paired phone's call steps; none until calls are wired in. */
    var calls: Calls? = null,
    /** A member said something in a group. */
    private val onGroupMessage: (Message, Group) -> Unit = { _, _ -> },
    /** A file streamed to this phone was stopped by its sender: what's been read of it, and its preview, go. */
    private val onRevoked: (String) -> Unit = {},
    /** A paired device copied one of this phone's shared clips. */
    private val onClipCopied: (Clip, PairedDevice) -> Unit = { _, _ -> },
    /** A paired device stopped sharing one of its clips. */
    private val onClipUnshared: (PairedDevice) -> Unit = {},
    /** A member put this phone in a group. */
    private val onGroupAdded: (Group, PairedDevice) -> Unit = { _, _ -> },
    /** Streams stopped or shared again in a chat, by `from`: one notice for a batch (an album stopped is one). */
    private val onStreamNews: (chatId: String, from: PairedDevice) -> Unit = { _, _ -> },
    /** Someone reacted (not took it back) to one of this phone's own messages: who, and with what. */
    private val onReaction: (Message, String, String) -> Unit = { _, _, _ -> },
) {
    private val self get() = store.identity
    /** The one thread the store's news is handled on, as the laptops' server handles it. */
    private val loop get() = scope.coroutineContext[kotlin.coroutines.ContinuationInterceptor]!!
    private val keys = mutableMapOf<String, ByteArray>()
    private fun keyFor(device: PairedDevice) = keys.getOrPut(device.publicKey) { PairCrypto.sharedKey(self, device.publicKey) }
    private fun sealedBody(device: PairedDevice, event: PeerEvent) =
        wire.encodeToString(Sealed(PairCrypto.seal(keyFor(device), wire.encodeToString<PeerEvent>(event).encodeToByteArray(), "landrop-event:${self.id}")))

    /**
     * Someone typing: their live draft and what they've picked ("3 photos picked") if both sides have Live typing on.
     * `who`: in a group, which member is typing. `recording`: a voice note, not words ("recording audio…").
     */
    data class Typist(val draft: String? = null, val who: String? = null, val picked: String? = null, val recording: Boolean = false)

    private val _typing = MutableStateFlow<Map<String, Typist>>(emptyMap())
    /** The paired chats whose other person is typing now, by chat id. */
    val typing: StateFlow<Map<String, Typist>> = _typing
    private val typingEnds = mutableMapOf<String, Job>()

    /** Typing news counts for a few seconds, so a device that went quiet (or slept) never stays "typing…". */
    private fun heardTyping(chatId: String, typist: Typist?) {
        typingEnds.remove(chatId)?.cancel()
        _typing.update { if (typist == null) it - chatId else it + (chatId to typist) }
        if (typist != null) typingEnds[chatId] = scope.launch { delay(TYPING_SHOWS_MS); _typing.update { it - chatId } }
    }

    // ---------- Sending ----------

    private val sending = mutableSetOf<String>()
    /** Devices whose waiting news didn't go last time: the first failure sends the journal up soon, not each retry after it. */
    private val failing = java.util.concurrent.ConcurrentHashMap.newKeySet<String>()
    private fun failedSoon(id: String) { if (failing.add(id)) Journal.soon() }

    /** This phone's own messages a send is under way for right now: their clocks turn while it is (ChatBubble). */
    private val inFlight = InFlight()
    val sendingNow: StateFlow<Set<String>> get() = inFlight.ids

    /** Sends a paired device what's waiting for it, in order, until it's all heard or it can't be reached. */
    private suspend fun flush(id: String) {
        if (!sending.add(id)) return
        var reported = false
        var waitingNow = 0
        var flying = emptyList<String>()
        try {
            while (true) {
                val device = store.byId(id) ?: return
                val waiting = store.waiting(id, MAX_PEER_BATCH)
                waitingNow = waiting.size
                val next = waiting.firstOrNull() ?: run {
                    if (waitingSince.remove(id) != null) journal("nothing waiting for ${who(device.name, id)} any more")
                    return
                }
                // Once unpaired, only the news of it still goes.
                if (device.unpaired && next.event !is PeerEvent.Unpair) return
                val url = device.url ?: return onUnreachable(id).also { journal("can't deliver to ${who(device.name, id)}: no address known") }
                // A chat's news goes together, as much of what's waiting in a row as fits a batch: an album of hundreds,
                // or a stop for all of it, is a few requests, not one each.
                val going = batchOf(waiting)
                flying = going.mapNotNull { it.messageId }.also(inFlight::start)
                val body = sealedBody(device, if (going.size > 1 || next.event.alwaysBatched) PeerEvent.Batch(going.map { wire.encodeToJsonElement(PeerEvent.serializer(), it.event) }) else next.event)
                val sentAt = System.currentTimeMillis()
                var headers = signed(device, "POST", Routes.PEER_EVENTS, body)
                var answer = Net.postSignedReceipt(url, Routes.PEER_EVENTS, body, headers + (TO_HEADER to device.id), SEND_TIMEOUT_MS)
                // Refused as signed at the wrong time, and told its time: once more, at its time.
                val told = if (answer.status == 401) PairCrypto.timeTold(keyFor(device), answer.time, headers.getValue("x-landrop-nonce")) else null
                if (told != null) {
                    offsets[device.id] = told - sentAt
                    headers = signed(device, "POST", Routes.PEER_EVENTS, body)
                    answer = Net.postSignedReceipt(url, Routes.PEER_EVENTS, body, headers + (TO_HEADER to device.id), SEND_TIMEOUT_MS)
                }
                val (status, receipt) = answer.status to answer.receipt
                // Refused for what it says (not who sent it): dropping it lets the rest through rather than blocking forever.
                // Another device at that address answers 421, so it waits for the right one.
                if (status !in 200..299 && status != 400) { journal("couldn't deliver to ${who(device.name, id)} at ${hostPort(url)}: answered $status (${waiting.size}${if (waiting.size >= MAX_PEER_BATCH) "+" else ""} waiting)"); failedSoon(id); return onUnreachable(id) }
                // A laptop, or a phone on an older LANDrop, refuses a group's news: noted, so the group can say it can't join.
                if (next.event.aboutGroups) canDoGroups(id, status != 400)
                // One that refused a group's message doesn't have it, so it isn't delivered on its word: only once a
                // member that can join has it (and none, as with only a laptop in the group, leaves one tick).
                val heard = status != 400 || !next.event.aboutGroups ||
                    (next.event as? PeerEvent.GroupMessage)?.let { e -> audience(e.message.chatId).any { !cantDoGroups(it.id) } } == true
                // Only the device itself can sign for what it got. Without that, whoever answered isn't it (once it has
                // signed before; one that never has is on an older LANDrop), and the news waits for the real one.
                val signedFor = PairCrypto.receiptValid(keyFor(device), headers.getValue("x-landrop-nonce"), receipt)
                if (!signedFor && (store.proves(id) || receipt != null)) { journal("couldn't deliver to ${who(device.name, id)} at ${hostPort(url)}: answered without its signed receipt, someone else there? ($waitingNow waiting)"); failedSoon(id); return onUnreachable(id) }
                if (signedFor && !store.proves(id)) store.markProves(id)
                store.batch { for (item in going) store.done(item, heard) }
                inFlight.end(flying).also { flying = emptyList() }
                failing.remove(id)
                journal("delivered ${going.size} waiting ${if (going.size == 1) "message" else "messages"} to ${who(device.name, id)}")
                if (!reported) onReached(id, url).also { reported = true }
            }
        } catch (e: Exception) {
            journal("couldn't deliver to ${who(store.byId(id)?.name, id)} at ${hostPort(store.byId(id)?.url)}: ${e.javaClass.simpleName}: ${e.message} ($waitingNow${if (waitingNow >= MAX_PEER_BATCH) "+" else ""} waiting)")
            failedSoon(id)
            onUnreachable(id)
        } finally {
            inFlight.end(flying)
            sending.remove(id)
        }
    }

    /**
     * One of this phone's own still waiting, tried at once (Send again on a message that waited over a minute): each
     * device it waits for is sent to now, its clock turning while that runs. Gives those devices, for Restore connection.
     */
    fun tryNow(messageId: String) = scope.async {
        store.waitingFor(messageId).onEach { id -> scope.launch { flush(id) } }
    }

    /**
     * One of this phone's own a device refused, sent once more, in case that device was updated since. Gives the names
     * of the devices that refused it again (empty when it went, or waits for them again).
     */
    fun sendAgain(messageId: String) = scope.async {
        val devices = store.unpark(messageId)
        for (id in devices) flush(id)
        if (store.message(messageId)?.refused == true) devices.map { store.byId(it)?.name ?: "The other device" } else emptyList()
    }

    /** The first of what's waiting, and the batchable news after it while it fits one batch. */
    private fun batchOf(waiting: List<Store.Outgoing>): List<Store.Outgoing> {
        if (!waiting.first().event.batched) return waiting.take(1)
        var bytes = waiting.first().length
        var n = 1
        while (n < waiting.size && waiting[n].event.batched && bytes + waiting[n].length <= MAX_PEER_BATCH_BYTES) bytes += waiting[n++].length
        return waiting.take(n)
    }

    /**
     * How far each paired device's clock is from this phone's, once one has refused a request as signed at the wrong
     * time: requests to it are signed at its time, so a clock set wrong on either side doesn't stop the chat.
     */
    private val offsets = java.util.concurrent.ConcurrentHashMap<String, Long>()
    private fun signed(device: PairedDevice, method: String, path: String, body: String) =
        PairCrypto.signedHeaders(self, method, path, body, System.currentTimeMillis() + (offsets[device.id] ?: 0L))

    /** Since when something has been waiting for each paired device, for the automatic Restore (Node). */
    private val waitingSince = java.util.concurrent.ConcurrentHashMap<String, Long>()
    fun waitingSince(id: String): Long? = waitingSince[id]

    private fun tell(id: String, event: PeerEvent, messageId: String? = null) {
        store.enqueue(id, event, messageId)
        if (waitingSince.putIfAbsent(id, System.currentTimeMillis()) == null) journal("messages waiting for ${who(store.byId(id)?.name, id)}")
        scope.launch { flush(id) }
        // Something's waiting now: tried again soon, not after a long quiet wait.
        queued.trySend(Unit)
    }

    /** Tries what's waiting again now, as when storage has room again, rather than at the loop's next round. */
    fun retryNow() { queued.trySend(Unit) }

    /** Wakes the retry loop when something new is waiting. */
    private val queued = kotlinx.coroutines.channels.Channel<Unit>(kotlinx.coroutines.channels.Channel.CONFLATED)

    /**
     * What's waiting is tried again every so often, as on the laptops. With nothing waiting, it waits longer each time,
     * up to IDLE_RETRY_MS, so an idle phone isn't woken every 15 seconds; a device coming back is sent to at once
     * anyway (reachable).
     */
    /** Paired devices this phone holds a link open to now, and those that don't take one (phones, older laptops). */
    private val linked = mutableSetOf<String>()
    private val noLinks = mutableSetOf<String>()

    /**
     * Holds a request open to a paired device while it's here (Routes.PEER_LINK): when this app ends, closed or crashed,
     * the connection closes with it and the device checks this phone at once, rather than calling it away only after a
     * quiet spell. Reopened after a moment if it closes while both are still here.
     */
    fun holdLink(id: String) {
        if (id in noLinks || !linked.add(id)) return
        scope.launch {
            try {
                while (isHere(id)) {
                    val device = store.byId(id)?.takeIf { !it.unpaired } ?: break
                    val url = urlOf(id) ?: break
                    val headers = signed(device, "GET", Routes.PEER_LINK, "")
                    // Read on its own thread: it blocks for as long as the link is open.
                    val failed = runCatching {
                        kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
                            Net.getStream(url, Routes.PEER_LINK, headers) { it.drain() }
                        }
                    }.exceptionOrNull()
                    if ((failed as? PeerError)?.status == 404) { noLinks += id; break }
                    kotlinx.coroutines.delay(LINK_AGAIN_MS)
                }
            } finally {
                linked -= id
            }
        }
    }

    fun retry() = scope.launch {
        var wait = RETRY_MS
        // What was waiting before the app last stopped: waiting from now, as far as this run knows.
        for (id in store.withNews()) waitingSince.putIfAbsent(id, System.currentTimeMillis())
        while (isActive) {
            val woken = kotlinx.coroutines.withTimeoutOrNull(wait) { queued.receive() } != null
            if (woken) { wait = RETRY_MS; continue }
            // A round that fails is written down and tried again at the next; the loop never ends with it.
            keepGoing {
                val news = store.withNews()
                for (id in news) launch { flush(id) }
                // Files still to come, from devices this phone knows where to reach.
                var files = false
                for (d in store.paired()) if (!d.unpaired && d.url != null) {
                    files = files || store.waitingFiles(pairChatId(d.id)).any { it.senderId == d.id } ||
                        store.groups().any { g -> g.has(d.id) && store.waitingFiles(g.id).any { it.senderId == d.id } } ||
                        pictures.values.any { it.deviceId == d.id }
                    fetchWaiting(d)
                }
                wait = if (news.isNotEmpty() || files) RETRY_MS else minOf(wait * 2, IDLE_RETRY_MS)
            }
        }
    }

    /** A paired device was heard, or was just paired: send it what's waiting. */
    fun reachable(id: String) = scope.launch {
        store.byId(id)?.let(::fetchWaiting)
        flush(id)
        askStreams(id)
        store.byId(id)?.let { pullHistory(it) }
    }

    private fun device(chatId: String): PairedDevice =
        store.byId(chatId.removePrefix("pair:")) ?: throw PeerError(404, "Unknown chat")

    /**
     * Who hears what's said in a chat: the paired device while still paired, or no one in the chat with yourself. A `dm:`
     * chat kept from the old laptop-relayed guests has no one left to hear it: it's read only.
     */
    private fun audience(chatId: String): List<PairedDevice> = when {
        chatId == MINE_CHAT_ID || chatId == LOUNGE_CHAT_ID || isGuestChat(chatId) || chatMembers(chatId) != null -> emptyList()
        isGroupId(chatId) -> store.group(chatId)?.let { Groups.audience(it, self.id, store::byId) }.orEmpty()
        else -> listOf(device(chatId)).filter { !it.unpaired }
    }

    fun sendText(chatId: String, text: String, replyToId: String? = null, at: Long = System.currentTimeMillis()) = scope.launch {
        val devices = audience(chatId)
        // A group keeps what its members say even while none of the others can be reached, as long as this phone is in it.
        val group = isGroupId(chatId)
        if (group && store.group(chatId)?.has(self.id) != true) return@launch
        if (chatId != MINE_CHAT_ID && !group && !isGuestChat(chatId) && devices.isEmpty()) return@launch
        val original = replyToId?.let(store::message)?.takeIf { it.chatId == chatId }
        val replyTo = original?.let { ReplyTo(it.id, it.senderId, it.senderName, (it.text ?: "📄 Attachment").take(120)) }
        val message = Message(UUID.randomUUID().toString(), chatId, "self", selfName(), at, text, replyTo, delivered = false)
        store.addMessage(message)
        if (isGuestChat(chatId)) return@launch toGuest(message, null)
        // On the wire, "self" is this phone's long-term id, which is who the other device knows.
        val wireReply = replyTo?.let { if (it.senderId == "self") it.copy(senderId = self.id) else it }
        if (group) return@launch toMembers(chatId, devices, PeerEvent.GroupMessage(PeerMessage(message.id, chatId, message.createdAt, text = text, replyTo = wireReply)), message.id)
        for (device in devices) tell(
            device.id,
            PeerEvent.Message(
                PeerMessage(
                    id = message.id, chatId = pairChatId(self.id), createdAt = message.createdAt, text = text, replyTo = wireReply,
                    vouch = PairCrypto.vouch(self.ownMessageKey, message.id, message.createdAt, text, null),
                ),
            ),
            message.id,
        )
    }

    /**
     * Tells the other side this phone is typing (or stopped), with the draft and what's picked when Live typing is on.
     * It goes at once, never queued: late news of typing is wrong news. `recording`: a voice note is being recorded.
     */
    fun sendTyping(chatId: String, typing: Boolean, draft: String?, picked: String?, recording: Boolean = false) = scope.launch {
        // Not in an old read-only `dm:` chat, nor to a guest this phone hosts.
        if (chatId == MINE_CHAT_ID || chatMembers(chatId) != null || isGuestChat(chatId)) return@launch
        // In a group, each member this phone reaches hears it at once, side by side; one too old for it just refuses.
        if (isGroupId(chatId)) {
            if (store.group(chatId)?.has(self.id) != true) return@launch
            for (d in audience(chatId)) if (!cantDoGroups(d.id)) launch { postTyping(d, PeerEvent.GroupTyping(chatId, typing, recording.takeIf { it })) }
            return@launch
        }
        postTyping(device(chatId), PeerEvent.Typing(typing, draft?.takeLast(MAX_LIVE_DRAFT)?.let { if (it.firstOrNull()?.isLowSurrogate() == true) it.drop(1) else it }, picked, recording.takeIf { it }))
    }

    private suspend fun postTyping(device: PairedDevice, event: PeerEvent) {
        val url = device.url ?: return
        if (device.unpaired) return
        // Sealing is inside too: a device whose stored key won't load just isn't told, not an error on every keystroke.
        try {
            val body = sealedBody(device, event)
            Net.postSigned(url, Routes.PEER_EVENTS, body, signed(device, "POST", Routes.PEER_EVENTS, body) + (TO_HEADER to device.id), TYPING_TIMEOUT_MS)
        } catch (_: Exception) {}
    }

    /**
     * One step of a call, sealed and sent at once, never kept for later: a call can't wait. Whether the phone took it (2xx).
     * A step that matters is tried up to three times when there's no answer or the phone failed (5xx); "ringing" once.
     */
    suspend fun sendCall(deviceId: String, event: PeerEvent.Call): Boolean {
        val device = store.byId(deviceId)?.takeIf { !it.unpaired } ?: return false
        val tries = if (event.step == "ringing") 1 else CALL_TRIES
        repeat(tries) { n ->
            if (n > 0) delay(CALL_RETRY_MS)
            val url = device.url ?: return@repeat
            val status = try {
                val body = sealedBody(device, event)
                Net.postSigned(url, Routes.PEER_EVENTS, body, signed(device, "POST", Routes.PEER_EVENTS, body) + (TO_HEADER to device.id), TYPING_TIMEOUT_MS)
            } catch (e: Exception) { if (e is kotlinx.coroutines.CancellationException) throw e; null }
            if (status in 200..299) return true
            // It heard and refused: trying again won't change its mind.
            if (status != null && status < 500) return false
        }
        return false
    }

    /** This person read the chat up to its newest message: the other side's ticks turn. */
    /**
     * This phone's user copied the other side's message: they hear so, sealed like everything between you. Not the
     * chat with yourself or the Wi-Fi Lounge, which anyone can read; copying your own message isn't news.
     */
    fun copied(m: Message) = scope.launch {
        if (m.senderId == "self" || m.deleted || m.chatId == MINE_CHAT_ID || m.chatId == LOUNGE_CHAT_ID) return@launch
        val device = runCatching { device(m.chatId) }.getOrNull() ?: return@launch
        if (!device.unpaired) tell(device.id, PeerEvent.Copied(m.id))
    }

    fun read(chatId: String) = scope.launch {
        val upTo = store.newestFromOthers(chatId) ?: return@launch
        if (upTo <= store.readUpTo(chatId, "self")) return@launch
        store.markRead(chatId, "self", upTo)
        // Nobody else reads the chat with yourself; a guest's browser doesn't show ticks.
        if (chatId == MINE_CHAT_ID || isGuestChat(chatId)) return@launch
        // In a group, every member this phone reaches hears how far it read.
        if (isGroupId(chatId)) return@launch toMembers(chatId, audience(chatId), PeerEvent.GroupRead(chatId, upTo))
        // An old read-only `dm:` chat has no one to tell.
        if (chatMembers(chatId) != null) return@launch
        val device = device(chatId)
        if (!device.unpaired) tell(device.id, PeerEvent.Read(pairChatId(self.id), store.readUpToTheirs(chatId, upTo)))
    }

    // ---------- Clipboard ----------

    private val _copies = MutableStateFlow<Map<String, List<Pair<String, Long>>>>(emptyMap())
    /** Who copied this phone's clips, by clip id: (device id, when). Kept while the app runs, as on the laptops. */
    val copies: StateFlow<Map<String, List<Pair<String, Long>>>> = _copies

    /** This phone shares text: every paired device gets it, now or when it's back. */
    fun shareClip(text: String) = scope.launch {
        val clip = Clip(UUID.randomUUID().toString(), text, System.currentTimeMillis(), "self")
        store.addClip(clip)
        for (d in store.paired()) if (!d.unpaired) tell(d.id, PeerEvent.ClipShare(WireClip(clip.id, clip.text, clip.at)))
    }

    /**
     * Shares a copied picture: made ready (smaller if it's over the limit), kept, and every paired device fetches it from
     * this phone, now or when it's back. [copiedId] notes which Copied entry it came from, so that one shows it's shared.
     * Null once it's shared, else why not, in words.
     */
    suspend fun shareClipPicture(source: java.io.File, copiedId: String): String? {
        if (!source.exists()) return "That picture is no longer on this phone"
        val (bytes, type) = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) { shareablePicture(source) }
            ?: return "That picture is too big to share, even made smaller: over 10 MB"
        val sha = PairCrypto.hex(java.security.MessageDigest.getInstance("SHA-256").digest(bytes))
        return kotlinx.coroutines.withContext(loop) {
            store.clips().firstOrNull { it.deviceId == "self" && it.image?.sha256 == sha }?.let {
                store.setSetting("clip_of:$copiedId", it.id)
                return@withContext "Already shared with your paired devices"
            }
            val clip = Clip(UUID.randomUUID().toString(), "", System.currentTimeMillis(), "self", WireClipImage(type, bytes.size.toLong(), sha))
            val kept = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) { runCatching { java.io.File(clipsDir(context), clip.id).writeBytes(bytes) }.isSuccess }
            if (!kept) return@withContext "Couldn't keep that picture to share. Is the phone full?"
            store.addClip(clip)
            store.setSetting("clip_of:$copiedId", clip.id)
            for (d in store.paired()) if (!d.unpaired) tell(d.id, PeerEvent.ClipPicture(WirePictureClip(clip.id, clip.at, clip.image!!)))
            null
        }
    }

    /** Takes a clip away: this phone's own goes from every paired device; another's only from here. A picture's file goes too. */
    fun unshareClip(clip: Clip) = scope.launch {
        if (store.removeClip(clip.id, clip.deviceId) && clip.image != null) java.io.File(clipsDir(context), clip.id).delete()
        if (clip.deviceId == "self") for (d in store.paired()) if (!d.unpaired) tell(d.id, PeerEvent.ClipUnshare(clip.id))
    }

    /**
     * Pictures paired devices shared whose bytes haven't come yet, by clip id. Listed only once they're here, and fetched
     * again whenever their sharer is, after a restart too; taken back before then, they're dropped.
     */
    private val pictures: MutableMap<String, Clip> by lazy {
        val saved = store.setting(PENDING_PICTURES)?.let { runCatching { wire.decodeFromString(pendingList, it) }.getOrNull() }.orEmpty()
        saved.associateTo(mutableMapOf()) { p -> p.clip.id to Clip(p.clip.id, "", p.clip.at, p.deviceId, p.clip.image) }
    }
    private val pendingList = kotlinx.serialization.builtins.ListSerializer(PendingPicture.serializer())
    /** Notes the pictures still to come, so a restart doesn't lose them. */
    private fun keepPictures() = store.setSetting(PENDING_PICTURES, wire.encodeToString(pendingList, pictures.values.map { PendingPicture(it.deviceId, WirePictureClip(it.id, it.at, it.image!!)) }))

    /** Fetches a paired device's shared picture, keeping it only if it's the picture it said; then it's on the clipboard. */
    private fun fetchPicture(device: PairedDevice, clip: Clip) {
        val image = clip.image ?: return
        val url = device.url ?: return
        // No room: fetched again once there is, when its sharer's reached.
        if (!Space.hasRoom(clipsDir(context), image.size)) return store.noRoom(image.size)
        if (!fetching.add(clip.id)) return
        val path = Routes.peerClip(clip.id)
        val headers = signed(device, "GET", path, "")
        val key = keyFor(device)
        scope.launch(kotlinx.coroutines.Dispatchers.IO) {
            val file = java.io.File(clipsDir(context), clip.id)
            val part = java.io.File(clipsDir(context), "${clip.id}.part")
            val sha256 = runCatching {
                Net.getStream(url, path, headers) { input ->
                    val digest = java.security.MessageDigest.getInstance("SHA-256")
                    java.security.DigestOutputStream(part.outputStream().buffered(), digest).use { out ->
                        PairCrypto.openFile(key, "landrop-clip:${clip.id}", image.size, input, out)
                    }
                    PairCrypto.hex(digest.digest())
                }
            }.getOrNull()
            val kept = sha256 == image.sha256 && part.length() == image.size && part.renameTo(file)
            if (!kept) part.delete()
            kotlinx.coroutines.withContext(loop) {
                fetching.remove(clip.id)
                if (!kept) return@withContext
                // Taken back while it was coming: not kept.
                if (pictures[clip.id] !== clip) return@withContext run { file.delete(); Unit }
                pictures.remove(clip.id)
                keepPictures()
                if (store.addClip(clip)) onClip(clip) else file.delete()
            }
        }
    }

    /** A picture this phone shared through the clipboard, for the paired device asking, signed by it: sealed for it. */
    fun servedClip(r: SignedRequest, id: String): ServedFile {
        val device = fromPaired(r)
        val image = store.clips().firstOrNull { it.id == id && it.deviceId == "self" }?.image ?: throw PeerError(404, "No such picture")
        val file = java.io.File(clipsDir(context), id)
        if (!file.isFile) throw PeerError(404, "No such picture")
        return ServedFile(PairCrypto.sealedSize(image.size)) { out ->
            file.inputStream().buffered().use { PairCrypto.sealFile(keyFor(device), "landrop-clip:$id", image.size, it, out) }
        }
    }

    /** This phone's user copied a paired device's clip: that device hears so. */
    fun copiedClip(clip: Clip) = scope.launch {
        val device = store.byId(clip.deviceId)?.takeIf { !it.unpaired } ?: return@launch
        tell(device.id, PeerEvent.ClipCopied(clip.id, System.currentTimeMillis()))
    }

    // ---------- Files ----------

    private val _progress = MutableStateFlow<Map<String, Float>>(emptyMap())
    /** Files on their way, by message id: how much is copied in, sent to the other device, or fetched from it, 0 to 1. */
    val progress: StateFlow<Map<String, Float>> = _progress
    /** How far a file is copied in, sent or fetched: the Lounge's fetches report here too, so the chat shows them alike. */
    fun moved(id: String, fraction: Float?) = _progress.update { if (fraction == null) it - id else it + (id to fraction) }

    /** Calls `on` with each 1% step of `total` bytes, so screens redraw a hundred times at most. */
    private class Meter(private val total: Long, start: Long = 0L, private val on: (Float) -> Unit) {
        private var done = start
        private var shown = -1
        fun add(n: Int) {
            done += n
            val step = if (total <= 0) 100 else (done * 100 / total).toInt()
            if (step != shown) { shown = step; on(step / 100f) }
        }
    }

    /** A file picked to send: where it is on this phone, and what it is. */
    /** A picked file; `stream`: it stays where it was picked and the other side plays or saves it from here. */
    data class Pick(val uri: String, val name: String, val size: Long, val mimeType: String, val ratio: Float?, val seconds: Int?, val stream: Boolean = false)

    /**
     * Sends picked files, one message each as the laptops do, then the words typed with them as a message of their
     * own (drawn as the album's caption when it follows pictures). Each file is copied in first, so it can be fetched
     * whenever the other device is here; it goes to them once it's all here, with its checksum.
     */
    fun sendFiles(chatId: String, picks: List<Pick>, caption: String, expiresAt: Long? = null, replyToId: String? = null, at: Long = System.currentTimeMillis()) = scope.launch {
        if (isGroupId(chatId)) { if (store.group(chatId)?.has(self.id) != true) return@launch }
        // The Wi-Fi Lounge turned off here: nothing goes in it.
        else if (chatId == LOUNGE_CHAT_ID && !store.loungeOn()) return@launch
        else if (chatId != MINE_CHAT_ID && chatId != LOUNGE_CHAT_ID && !isGuestChat(chatId) && audience(chatId).isEmpty()) return@launch
        val now = at
        // A reply (a voice note, say) quotes the message on the first file, as words do.
        val original = replyToId?.let(store::message)?.takeIf { it.chatId == chatId }
        val replyTo = original?.let { ReplyTo(it.id, it.senderId, it.senderName, (it.text ?: "📄 Attachment").take(120)) }
        val copied = mutableListOf<String>()
        // One id for the whole pick, so it shows as one album wherever it's seen, however long it takes to send.
        val albumId = if (picks.size > 1) UUID.randomUUID().toString() else null
        // Streamed only between phones, in your chat with one or a group of them; anything else is copied.
        val streams = canStream(chatId)
        val name = selfName()
        val messages = picks.mapIndexed { i, p ->
            // To a guest, every file stays where it was picked, read by their browser from here (see Guests).
            val streamed = (p.stream && streams) || isGuestChat(chatId)
            val attachment = Attachment(shortName(p.name), p.size, p.mimeType.take(255), null, if (streamed) "live" else "uploading", p.uri, p.ratio, p.seconds, expiresAt = expiresAt.takeIf { chatId == LOUNGE_CHAT_ID })
            Message(UUID.randomUUID().toString(), chatId, "self", name, now + i, null, replyTo.takeIf { i == 0 }, delivered = false, attachment = attachment, albumId = albumId,
                // Kept with each, so a history asked of this phone later still says how big its album is.
                albumCount = picks.size.takeIf { albumId != null })
        }
        // The whole pick drawn at once, its album whole the moment Send is tapped: one write and one redraw, not one
        // for every file, which built a big album up slowly.
        kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) { store.batch { messages.forEach { store.addMessage(it) } } }
        // Room first for the new ones: past 512 Android drops the oldest kept, which may be one still streamed.
        letGo()
        for (p in picks) {
            // A picked file's permission ends with the app, so it's kept until the copy is made: a retry after a restart still reads it.
            // One from a picked folder is read through the folder's, kept when it was picked.
            val uri = android.net.Uri.parse(p.uri)
            if (!android.provider.DocumentsContract.isTreeUri(uri)) runCatching { context.contentResolver.takePersistableUriPermission(uri, android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION) }
        }
        val places = albumPlaces(messages)
        val (live, copiedIn) = messages.partition { it.attachment!!.status == "live" }
        // To a guest, all of a pick is streamed, so `live` is the whole pick in the order it's kept: its album places.
        if (isGuestChat(chatId)) live.forEachIndexed { i, m -> toGuest(m, (live.size to i).takeIf { albumId != null && live.size > 1 }) }
        val copies = listOfNotNull(live.takeIf { it.isNotEmpty() && !isGuestChat(chatId) }?.let { streamOut(it, places) }) +
            copiedIn.map { message -> copyIn(message, places.size.takeIf { it > 1 }, places[message.id])?.also { copied += message.id } }
        // Your own chat keeps its copy here: nothing goes anywhere.
        if (chatId != MINE_CHAT_ID) onTransfer(copied, if (copied.size == 1) "Sending a file" else "Sending ${"%,d".format(copied.size)} files")
        // The words go once the files have, so the other side hears them in the order they're drawn.
        copies.forEach { it?.join() }
        if (caption.isNotBlank()) sendText(chatId, caption.trim(), at = now + picks.size).join()
    }

    /**
     * Whether files here can be streamed: your chat with a paired phone, or a group of phones, everyone in it able to
     * play a stream. Laptops can't yet, so a chat or group with one copies instead.
     */
    fun canStream(chatId: String): Boolean {
        val devices = when {
            isGroupId(chatId) -> store.group(chatId)?.takeIf { it.has(self.id) }?.let { audience(chatId) } ?: return false
            chatMembers(chatId) != null || !chatId.startsWith("pair:") -> return false
            else -> listOfNotNull(store.byId(chatId.removePrefix("pair:"))?.takeIf { !it.unpaired })
        }
        return devices.isNotEmpty() && devices.all { store.setting("streams:${it.id}") != null }
    }

    /** Whether this chat can call: your chat with a paired phone that said it takes calls. */
    fun canCall(chatId: String): Boolean {
        if (chatMembers(chatId) != null || !chatId.startsWith("pair:")) return false
        val device = store.byId(chatId.removePrefix("pair:"))?.takeIf { !it.unpaired } ?: return false
        return store.switch(CALLS_TEST_SETTING, false) && store.setting("calls:${device.id}") != null
    }

    /**
     * Where each of a pick's messages shows in its album, as both apps draw it: pictures first, each kind in the order
     * picked. Empty for a single file.
     */
    private fun albumPlaces(messages: List<Message>): Map<String, Int> =
        if (messages.size < 2) emptyMap()
        else messages.sortedBy { !isMedia(it.attachment!!.mimeType) }.withIndex().associate { (i, m) -> m.id to i }

    /**
     * Tells the others about this phone's own files streamed from where they were picked: their names, sizes and places
     * in the album, nothing copied. The album's first four as drawn go first, with their previews, so the others draw the
     * whole album at once, those four fixed; the rest follow in order, together, their pictures asked for as they're
     * shown (servedThumb). Older apps, which can't play a stream, show its words instead.
     */
    private fun streamOut(messages: List<Message>, places: Map<String, Int>) = scope.launch {
        val count = places.size.takeIf { it > 1 }
        val ordered = messages.sortedBy { places[it.id] ?: 0 }
        val covers = ordered.filter { (places[it.id] ?: 0) < COVERS }.map { m -> async { m.id to described(m.attachment!!) } }.awaitAll().toMap()
        store.batch {
            for (message in ordered) {
                val shown = covers[message.id] ?: message.attachment!!
                if (message.id in covers) store.setAttachment(message.id, shown)
                announceStream(message, shown, count, places[message.id])
            }
        }
    }

    /** A streamed photo's or video's preview, and its length and shape measured here if the pick didn't say. */
    private suspend fun described(a: Attachment): Attachment {
        if (!isMedia(a.mimeType)) return a
        val thumb = streamPreview(context, a.source!!, a.mimeType)
        // The others have nothing of it to measure.
        val measured = if (a.ratio == null || (a.mimeType.startsWith("video/") && (a.seconds ?: 0) == 0))
            kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) { measure(context, android.net.Uri.parse(a.source!!), a.mimeType) } else null
        return a.copy(thumb = thumb, ratio = a.ratio ?: measured?.ratio, seconds = a.seconds?.takeIf { it > 0 } ?: measured?.seconds ?: a.seconds)
    }

    /** One streamed file's news, queued for everyone in its chat. */
    private fun announceStream(message: Message, shown: Attachment, count: Int?, place: Int?) {
        val file = WireAttachment(shown.name, shown.size, shown.mimeType, null, shown.thumb, live = true, seconds = shown.seconds, ratio = shown.ratio)
        val words = "📎 ${shown.name} · streamed · update AirVite to open"
        val wireReply = message.replyTo?.let { if (it.senderId == "self") it.copy(senderId = self.id) else it }
        val index = place.takeIf { count != null }
        if (isGroupId(message.chatId)) return toMembers(
            message.chatId, audience(message.chatId),
            PeerEvent.GroupMessage(PeerMessage(message.id, message.chatId, message.createdAt, text = words, attachment = file, replyTo = wireReply, albumId = message.albumId, albumCount = count, albumIndex = index)), message.id,
        )
        for (device in audience(message.chatId)) tell(
            device.id,
            PeerEvent.Message(
                PeerMessage(
                    id = message.id, chatId = pairChatId(self.id), createdAt = message.createdAt, text = words, attachment = file, replyTo = wireReply,
                    albumId = message.albumId, albumCount = count, albumIndex = index, vouch = PairCrypto.vouch(self.ownMessageKey, message.id, message.createdAt, null, null),
                ),
            ),
            message.id,
        )
    }

    /** A file that couldn't be read is tried again from where it was picked. */
    fun retryFile(messageId: String) = scope.launch {
        val message = store.message(messageId)?.takeIf { it.senderId == "self" && it.attachment?.status == "failed" } ?: return@launch
        val retried = message.copy(attachment = message.attachment!!.copy(status = "uploading"))
        store.setAttachment(messageId, retried.attachment!!)
        val places = placesOf(message.albumId)
        copyIn(retried, places.size.takeIf { it > 1 }, places[messageId])?.join()
    }

    /** Its album's places as first sent, for one of this phone's own files sent again: the others still draw it whole at once. */
    private fun placesOf(albumId: String?): Map<String, Int> = albumId?.let { albumPlaces(store.albumMessages(it)) }.orEmpty()

    private val copying = mutableSetOf<String>()

    /** Copies this phone's own file in, checksumming it on the way, then tells the other device about it. */
    /** `count`, `place`: its album's size and its place in it, told with it so the others draw the album whole at once. */
    private fun copyIn(message: Message, count: Int? = null, place: Int? = null): Job? {
        val a = message.attachment ?: return null
        if (!copying.add(message.id)) return null
        inFlight.start(listOf(message.id))
        return scope.launch(kotlinx.coroutines.Dispatchers.IO) {
            val part = store.partFile(message.id)
            val result = runCatching {
                // No room for its copy: it fails as any copy that can't be made does, to Send again once there is.
                if (!store.roomFor(a.size)) error(Space.NO_ROOM)
                val digest = java.security.MessageDigest.getInstance("SHA-256")
                var size = 0L
                val meter = Meter(a.size) { moved(message.id, it) }
                val input = context.contentResolver.openInputStream(android.net.Uri.parse(a.source)) ?: error("unreadable")
                input.use { inp ->
                    part.outputStream().use { out ->
                        val buffer = ByteArray(64 * 1024)
                        while (true) {
                            val n = inp.read(buffer)
                            if (n < 0) break
                            size += n
                            if (size > MAX_FILE_BYTES) error("too big")
                            digest.update(buffer, 0, n)
                            out.write(buffer, 0, n)
                            meter.add(n)
                        }
                    }
                }
                if (!part.renameTo(store.file(message.id))) error("couldn't keep it")
                size to PairCrypto.hex(digest.digest())
            }
            moved(message.id, null)
            // A photo or video takes its small preview along, so the other side shows it before the file arrives.
            val thumb = if (result.isSuccess && a.thumb == null && isMedia(a.mimeType)) smallPreview(store.file(message.id), a.mimeType) else a.thumb
            kotlinx.coroutines.withContext(loop) {
                copying.remove(message.id)
                inFlight.end(listOf(message.id))
                // Deleted while it was copying: nothing to send.
                store.message(message.id)?.takeIf { !it.deleted } ?: return@withContext run { store.file(message.id).delete(); Unit }
                val (size, sha256) = result.getOrElse {
                    part.delete()
                    return@withContext store.setAttachment(message.id, a.copy(status = "failed"))
                }
                val ready = a.copy(size = size, sha256 = sha256, status = "ready", thumb = thumb)
                store.setAttachment(message.id, ready)
                letGo()
                // A file shared in the Wi-Fi Lounge is offered to every LANDrop once it's all here.
                if (message.chatId == LOUNGE_CHAT_ID) return@withContext onLoungeFile(message.id)
                val file = WireAttachment(ready.name, size, ready.mimeType, sha256, thumb)
                val wireReply = message.replyTo?.let { if (it.senderId == "self") it.copy(senderId = self.id) else it }
                if (isGroupId(message.chatId)) return@withContext toMembers(
                    message.chatId, audience(message.chatId),
                    PeerEvent.GroupMessage(PeerMessage(message.id, message.chatId, message.createdAt, attachment = file, replyTo = wireReply, albumId = message.albumId, albumCount = count, albumIndex = place.takeIf { count != null })), message.id,
                )
                for (device in audience(message.chatId)) tell(
                    device.id,
                    PeerEvent.Message(
                        PeerMessage(
                            id = message.id, chatId = pairChatId(self.id), createdAt = message.createdAt, attachment = file, replyTo = wireReply,
                            albumId = message.albumId, albumCount = count, albumIndex = place.takeIf { count != null }, vouch = PairCrypto.vouch(self.ownMessageKey, message.id, message.createdAt, null, sha256),
                        ),
                    ),
                    message.id,
                )
            }
        }
    }

    private val fetching = mutableSetOf<String>()
    /** Files (and albums) coming from and going to paired devices: one journal line each when done or stopped. */
    private val transfers = TransferTally()
    private class Transfer(val key: String, val short: String, val label: () -> String, val total: Int)
    /** What a file belongs to as a transfer: its album, or itself. */
    private fun transferOf(dir: String, device: PairedDevice, message: Message): Transfer {
        val of = message.albumId ?: message.id
        return Transfer("$dir|${device.id}|$of", of.take(4), { "$dir ${who(device.name, device.id)}" }, message.albumCount ?: 1)
    }
    /** Files fetch a few at a time: hundreds at once share the Wi-Fi no faster and hold every IO thread. */
    private val fetchSlots = kotlinx.coroutines.sync.Semaphore(FILES_AT_ONCE)

    /** Fetches a file a paired device sent, keeping it only if it matches the checksum it gave; tried again whenever it's here. */
    private fun fetchFile(device: PairedDevice, message: Message) {
        val a = message.attachment ?: return
        val url = device.url ?: return
        if (a.sha256 == null || a.status != "uploading" || message.id in fetching) return
        // Bigger than Keep at most on its own: not fetched, and the person is told why.
        if (!store.allowedBySize(message)) return
        // No room: left coming, fetched once there is, when its sender's reached again.
        if (!store.roomFor(a.size)) return
        fetching.add(message.id)
        val path = Routes.peerFile(message.id)
        val key = keyFor(device)
        val transfer = transferOf("from", device, message)
        scope.launch(kotlinx.coroutines.Dispatchers.IO) {
            val part = store.partFile(message.id)
            var failed: String? = null
            val sha256 = fetchSlots.withPermit { transfers.start(transfer.key); runCatching {
                // Signed once its turn comes, so the time it carries is still now.
                val headers = kotlinx.coroutines.withContext(loop) { signed(device, "GET", path, "") }
                Net.getStream(url, path, headers) { input ->
                    val digest = java.security.MessageDigest.getInstance("SHA-256")
                    val meter = Meter(a.size) { moved(message.id, it) }
                    java.security.DigestOutputStream(part.outputStream().buffered(), digest).use { out ->
                        PairCrypto.openFile(key, "landrop-file:${message.id}", a.size, input, out, meter::add)
                    }
                    PairCrypto.hex(digest.digest())
                }
            }.onFailure { failed = "${it.javaClass.simpleName}: ${it.message}" }.getOrNull() }
            moved(message.id, null)
            val kept = sha256 == a.sha256 && part.renameTo(store.file(message.id))
            if (!kept) part.delete()
            transfers.end(transfer.key, transfer.short, transfer.label, transfer.total, a.size, if (kept) null else failed ?: if (sha256 == null) "stopped" else "checksum didn't match")
            val measured = if (kept) measure(context, android.net.Uri.fromFile(store.file(message.id)), a.mimeType) else null
            kotlinx.coroutines.withContext(loop) {
                fetching.remove(message.id)
                if (!kept) return@withContext
                // Deleted while it was coming: don't keep it.
                if (store.message(message.id)?.deleted != false) return@withContext run { store.file(message.id).delete(); Unit }
                // The oldest photos, videos and zips from others go, if this one would take them past Keep at most.
                store.makeRoom(message)
                store.setAttachment(message.id, a.copy(status = "ready", ratio = measured?.ratio, seconds = measured?.seconds))
            }
        }
    }

    /** Files from a paired device that haven't arrived yet: tried again whenever it's here. */
    private fun fetchWaiting(device: PairedDevice) {
        for (m in store.waitingFiles(pairChatId(device.id))) if (m.senderId == device.id) fetchFile(device, m)
        // Pictures it shared through the clipboard that haven't come yet.
        for (c in pictures.values.toList()) if (c.deviceId == device.id) fetchPicture(device, c)
        // What it sent in the groups the two of you share, fetched from it as in your own chat.
        for (g in store.groups()) if (g.has(device.id)) for (m in store.waitingFiles(g.id)) if (m.senderId == device.id) fetchFile(device, m)
    }

    /** This phone's own files whose copying was cut short when the app last ended: copied again from where they were picked. */
    fun resumeFiles() = scope.launch {
        letGo()
        val chats = store.paired().map { pairChatId(it.id) } + MINE_CHAT_ID + LOUNGE_CHAT_ID + store.groups().map { it.id }
        // Each album's places read once, however many of its files were cut short.
        val places = HashMap<String, Map<String, Int>>()
        for (chatId in chats) for (m in store.waitingFiles(chatId)) if (m.senderId == "self") {
            val album = m.albumId?.let { places.getOrPut(it) { placesOf(it) } }.orEmpty()
            copyIn(m, album.size.takeIf { it > 1 }, album[m.id])
        }
    }

    /**
     * Gives back the read permission of every picked file, or picked folder, that's no longer copied in or streamed
     * from (Android keeps only 512). A folder kept to write in (the backup's) isn't a pick, and stays.
     */
    private fun letGo() {
        // Share links' files too: they're read where they were picked for as long as the link is kept.
        val needed = (store.unsentSources() + store.shareSources()).flatMap { source ->
            val uri = android.net.Uri.parse(source)
            // A file in a picked folder needs the folder's permission.
            listOfNotNull(source, if (android.provider.DocumentsContract.isTreeUri(uri)) android.provider.DocumentsContract.buildTreeDocumentUri(uri.authority, android.provider.DocumentsContract.getTreeDocumentId(uri)).toString() else null)
        }.toSet()
        for (held in context.contentResolver.persistedUriPermissions) {
            if (!held.isWritePermission && held.uri.toString() !in needed) runCatching { context.contentResolver.releasePersistableUriPermission(held.uri, android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION) }
        }
    }

    /** A file this phone keeps for the paired device asking, signed by it: its bytes, sealed, and how many there will be. */
    fun servedFile(r: SignedRequest, id: String): ServedFile {
        val device = fromPaired(r)
        val message = store.message(id)
        // Any file of the chat between the two of them, once it's all here.
        if (message == null || message.attachment?.ready != true) throw PeerError(404, "No such file")
        // In a group: only to a device that's in it now.
        val member = isGroupId(message.chatId) && store.group(message.chatId)?.has(device.id) == true
        if (message.chatId != pairChatId(device.id) && !member) throw PeerError(404, "No such file")
        val a = message.attachment
        val file = store.file(id)
        val mine = message.senderId == "self"
        val transfer = transferOf("to", device, message)
        return ServedFile(PairCrypto.sealedSize(a.size)) { out ->
            val meter = Meter(a.size) { if (mine) moved(id, it) }
            var failed: String? = "stopped"
            transfers.start(transfer.key)
            try {
                file.inputStream().buffered().use { PairCrypto.sealFile(keyFor(device), "landrop-file:$id", a.size, it, out, meter::add) }
                failed = null
            } catch (e: Exception) {
                failed = "${e.javaClass.simpleName}: ${e.message}"
                throw e
            } finally {
                if (mine) moved(id, null)
                transfers.end(transfer.key, transfer.short, transfer.label, transfer.total, a.size, failed)
            }
        }
    }

    /**
     * Pieces [from, to] of one of this phone's own streamed files, for a paired device in its chat, signed by it: read
     * from where it was picked, and sealed for that device alone. Gone (410) once it can't be read there any more.
     */
    fun servedStream(r: SignedRequest, id: String, from: Long, to: Long): ServedFile {
        val device = fromPaired(r)
        val message = store.message(id)
        val a = message?.attachment
        if (message == null || message.senderId != "self" || a == null || !a.live || a.source == null || message.deleted) throw PeerError(404, "No such file")
        // Stopped by this phone's user: refused at once, whether or not they heard so yet.
        if (a.stopped) throw PeerError(410, "No longer shared")
        val member = isGroupId(message.chatId) && store.group(message.chatId)?.has(device.id) == true
        if (message.chatId != pairChatId(device.id) && !member) throw PeerError(404, "No such file")
        if (from < 0 || to < from || to >= PairCrypto.pieceCount(a.size)) throw PeerError(416, "No such pieces")
        val uri = android.net.Uri.parse(a.source)
        // Still readable where it was picked; opened again for the answer, so nothing stays open if that never comes.
        val opened = runCatching { context.contentResolver.openInputStream(uri) }
        if (opened.getOrNull()?.close() == null) {
            val e = opened.exceptionOrNull()
            journal("stream $id refused to ${who(device.name, device.id)}: can't read it where it was picked (${e?.javaClass?.simpleName ?: "no stream"}: ${e?.message})")
            // Gone for good says stopped on their side; a moment's failure only says try again.
            throw if (unreadableForGood(e)) PeerError(410, "No longer shared") else PeerError(503, "Can't read it just now")
        }
        return ServedFile(PairCrypto.sealedPiecesSize(a.size, from, to)) { out ->
            (openAt(uri, from * PairCrypto.STREAM_PIECE) ?: throw java.io.IOException("No longer shared")).buffered().use {
                PairCrypto.sealPieces(keyFor(device), streamLabel(id), a.size, from, to, it, out)
            }
        }
    }

    /** One of this phone's own streamed photos or videos whose picture a paired device asked for, checked: [sealedThumb] makes it. */
    class ThumbAsk(internal val source: android.net.Uri, internal val mimeType: String, internal val key: ByteArray, internal val id: String, internal val px: Int)

    /** Checks a paired device's ask for the picture of one of this phone's streamed files, as [servedStream] does its pieces. */
    fun askedThumb(r: SignedRequest, id: String, px: Int): ThumbAsk {
        val device = fromPaired(r)
        val message = store.message(id)
        val a = message?.attachment
        if (message == null || message.senderId != "self" || a == null || !a.live || a.source == null || message.deleted) throw PeerError(404, "No such file")
        if (a.stopped) throw PeerError(410, "No longer shared")
        val member = isGroupId(message.chatId) && store.group(message.chatId)?.has(device.id) == true
        if (message.chatId != pairChatId(device.id) && !member) throw PeerError(404, "No such file")
        if (!isMedia(a.mimeType) || px !in 32..MAX_THUMB_PX) throw PeerError(404, "No thumbnail")
        // Made only at the sizes asked for anyway (as the laptops do): any other is the next one up.
        return ThumbAsk(android.net.Uri.parse(a.source), a.mimeType, keyFor(device), id, LOUNGE_THUMB_SIZES.first { it >= px })
    }

    // A few at a time: a grid of thousands asks for many at once, and each decodes a picture.
    private val thumbTurns = kotlinx.coroutines.sync.Semaphore(3)

    /**
     * The picture of one of this phone's streamed files, made from where it was picked as a JPEG, sealed for the device
     * that asked as the laptops seal theirs: a grid of thousands reads a few KB for each tile instead of each whole file.
     */
    suspend fun sealedThumb(ask: ThumbAsk): String = thumbTurns.withPermit {
        kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
            val bitmap = pickedPicture(context, ask.source, ask.mimeType, ask.px)
                // Not readable where it was picked any more: refused as its pieces are.
                ?: throw if (runCatching { context.contentResolver.openInputStream(ask.source)?.use { true } }.getOrNull() == true) PeerError(404, "No thumbnail") else PeerError(410, "No longer shared")
            val jpeg = try {
                java.io.ByteArrayOutputStream().also { bitmap.compress(android.graphics.Bitmap.CompressFormat.JPEG, 80, it) }.toByteArray()
            } finally { bitmap.recycle() }
            PairCrypto.seal(ask.key, jpeg, thumbLabel(ask.id))
        }
    }

    /** A picked file read from `at` on: straight there where it can be (a file), else past all before it (a pipe). */
    private fun openAt(uri: android.net.Uri, at: Long): java.io.InputStream? {
        runCatching { context.contentResolver.openFileDescriptor(uri, "r") }.getOrNull()?.let { fd ->
            val input = android.os.ParcelFileDescriptor.AutoCloseInputStream(fd)
            if (runCatching { input.channel.position(at) }.isSuccess) return input
            input.close()
        }
        val input = runCatching { context.contentResolver.openInputStream(uri) }.getOrNull() ?: return null
        var skip = at
        while (skip > 0) {
            val n = input.skip(skip)
            if (n <= 0) { input.close(); throw java.io.IOException("Shorter than it was") }
            skip -= n
        }
        return input
    }

    class ServedFile(val length: Long, val write: (java.io.OutputStream) -> Unit)

    /**
     * Pieces [from, to] of a file streamed to this phone, fetched from its sender and checked piece by piece; each
     * piece's plain bytes go to `onPiece`. Throws PeerError when its sender isn't here or no longer shares it.
     */
    suspend fun streamPieces(messageId: String, from: Long, to: Long, onPiece: (Long, ByteArray) -> Unit) {
        // A guest's file: pulled from their browser; one it can't read any more is stopped here, as a stream is.
        val pull = guestPieces
        if (pull != null && kotlinx.coroutines.withContext(loop) { store.message(messageId) }?.chatId?.let(::isGuestChat) == true) {
            try {
                return pull(messageId, from, to, onPiece)
            } catch (e: PeerError) {
                if (e.status == 410) kotlinx.coroutines.withContext(loop) { revoke(messageId, stopped = true) }
                throw e
            }
        }
        val (url, path, headers, key, size) = kotlinx.coroutines.withContext(loop) {
            val message = store.message(messageId)
            val a = message?.attachment?.takeIf { it.live && message.senderId != "self" } ?: throw PeerError(404, "No such file")
            val device = store.byId(message.senderId)?.takeIf { !it.unpaired } ?: throw PeerError(410, "No longer shared")
            val url = device.url ?: throw PeerError(503, "Not here")
            val path = Routes.peerStream(messageId, "$from", "$to")
            Streaming(url, path, signed(device, "GET", path, ""), keyFor(device), a.size)
        }
        try {
            Net.getStream(url, path, headers) { PairCrypto.openPieces(key, streamLabel(messageId), size, from, to, it, onPiece) }
        } catch (e: PeerError) {
            // Its sender no longer shares it, whether or not their notice came: it's stopped here too.
            if (e.status == 410) {
                journal("stream $messageId stopped here: its sender at $url answered 410 (${e.message})")
                kotlinx.coroutines.withContext(loop) { revoke(messageId, stopped = true) }
            }
            throw e
        }
    }

    /**
     * A streamed photo's, video's or document's picture, at most `px` on its longer side, made by its sender and sealed
     * for this phone: a few KB instead of the whole file. Null where its sender can't make one (an older app): the file
     * itself is read then. Throws PeerError when its sender isn't here or no longer shares it.
     */
    suspend fun thumbnail(messageId: String, px: Int): ByteArray? {
        val (url, path, headers, key) = kotlinx.coroutines.withContext(loop) {
            val message = store.message(messageId)
            message?.attachment?.takeIf { it.live && message.senderId != "self" } ?: throw PeerError(404, "No such file")
            val device = store.byId(message.senderId)?.takeIf { !it.unpaired } ?: throw PeerError(410, "No longer shared")
            val url = device.url ?: throw PeerError(503, "Not here")
            val path = Routes.peerThumb(messageId, "$px")
            Streaming(url, path, signed(device, "GET", path, ""), keyFor(device), 0)
        }
        return try {
            Net.getStream(url, path, headers) { PairCrypto.open(key, it.readBytes().decodeToString(), thumbLabel(messageId)) }
        } catch (e: PeerError) {
            if (e.status == 404) null else throw e
        }
    }

    /**
     * Stop sharing one of this phone's own streamed files: it's refused from now on (servedStream), and everyone it was
     * streamed to hears so at once. A copy someone already saved stays theirs.
     */
    fun stopStreaming(messageId: String) = scope.launch { shareStreamed(messageId, stopped = true) }

    /** Share one of this phone's own streamed files again: everyone it was streamed to can play it from here once more. */
    fun streamAgain(messageId: String) = scope.launch { shareStreamed(messageId, stopped = false) }

    /**
     * Stop sharing, or share again, many of this phone's own streamed files at once (an album): saved together, and
     * everyone hears it as one batch, not once per file.
     */
    fun shareStreaming(ids: List<String>, stop: Boolean) = scope.launch {
        val told = mutableSetOf<String>()
        // All of one album: said once for all of it, so it changes there at once, not a file at a time.
        val first = ids.firstOrNull()?.let(store::message)
        val album = first?.albumId?.takeIf { id ->
            ids.size > 1 && store.albumMessages(id).count { it.senderId == "self" && it.attachment?.live == true } == ids.size
        }
        store.batch {
            for (id in ids) shareStreamed(id, stop, told, quiet = album != null)
            if (album != null) for (device in audience(first.chatId)) {
                store.enqueue(device.id, if (stop) PeerEvent.StreamStopped(first.id, album = true) else PeerEvent.StreamShared(first.id, album = true))
                told += device.id
            }
        }
        for (id in told) launch { flush(id) }
    }

    /** [told], when given, collects who's to hear it instead of sending at once: they're sent to after, together. */
    private fun shareStreamed(messageId: String, stopped: Boolean, told: MutableSet<String>? = null, quiet: Boolean = false) {
        val m = store.message(messageId)?.takeIf { it.senderId == "self" && !it.deleted } ?: return
        val a = m.attachment?.takeIf { it.live && it.stopped != stopped } ?: return
        store.setAttachment(messageId, a.copy(stopped = stopped))
        // A guest's page hears it at once: blurred there as here, or shown again.
        if (isGuestChat(m.chatId)) toGuest(m.copy(attachment = a.copy(stopped = stopped)), null)
        if (quiet) return
        for (device in audience(m.chatId)) {
            val event = if (stopped) PeerEvent.StreamStopped(messageId) else PeerEvent.StreamShared(messageId)
            if (told == null) tell(device.id, event) else { store.enqueue(device.id, event); told += device.id }
        }
    }

    /**
     * A file streamed to this phone, stopped or shared again by its sender. Stopped, nothing read of it stays. It's news
     * for the chat's pill, and for a notification once a batch of them has stopped coming.
     */
    private fun revoke(messageId: String, stopped: Boolean, from: PairedDevice? = null) {
        val m = store.message(messageId) ?: return
        val a = m.attachment?.takeIf { it.live && it.stopped != stopped } ?: return
        store.setAttachment(messageId, a.copy(stopped = stopped))
        if (stopped) onRevoked(messageId)
        if (from == null) return
        store.noteStreamNews(messageId, System.currentTimeMillis())
        streamNewsDue.remove(m.chatId)?.cancel()
        streamNewsDue[m.chatId] = scope.launch { delay(STREAM_NEWS_MS); streamNewsDue.remove(m.chatId); onStreamNews(m.chatId, from) }
    }
    /** Each chat's notice of streams stopped or shared again, waiting for the rest of its batch. */
    private val streamNewsDue = java.util.concurrent.ConcurrentHashMap<String, Job>()

    private data class Streaming(val url: String, val path: String, val headers: Map<String, String>, val key: ByteArray, val size: Long)

    private val keeping = mutableSetOf<String>()

    /**
     * Save a copy: a streamed file fetched whole from its sender and kept on this phone, as a copied one is, so it
     * stays when they go. Its ring shows how far it's got.
     */
    fun keepStreamed(messageId: String) = scope.launch {
        val a = store.message(messageId)?.attachment?.takeIf { it.live } ?: return@launch
        if (!store.roomFor(a.size)) return@launch
        if (!keeping.add(messageId)) return@launch
        onTransfer(listOf(messageId), "Saving a copy")
        val part = store.partFile(messageId)
        // null: cut short, and what came stays for the next try; false: not the file it said, so none of it stays.
        val kept = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
            runCatching {
                // Carries on after the whole pieces an earlier try saved (each was checked as it was opened).
                val piece = PairCrypto.STREAM_PIECE.toLong()
                val done = if (part.length() <= a.size) part.length() / piece else 0L
                java.io.RandomAccessFile(part, "rw").use { it.setLength(done * piece) }
                val meter = Meter(a.size, done * piece) { moved(messageId, it) }
                val count = PairCrypto.pieceCount(a.size)
                java.io.FileOutputStream(part, true).buffered().use { out ->
                    var from = done
                    while (from < count) {
                        val to = minOf(count - 1, from + STREAM_BATCH - 1)
                        streamPieces(messageId, from, to) { _, bytes -> out.write(bytes); meter.add(bytes.size) }
                        from = to + 1
                    }
                }
                part.length() == a.size && part.renameTo(store.file(messageId))
            }.getOrNull()
        }
        moved(messageId, null)
        keeping.remove(messageId)
        if (kept == false) part.delete()
        if (kept != true) return@launch
        // Deleted meanwhile: not kept.
        if (store.message(messageId)?.deleted != false) return@launch run { store.file(messageId).delete(); Unit }
        val measured = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) { measure(context, android.net.Uri.fromFile(store.file(messageId)), a.mimeType) }
        val message = store.message(messageId)!!
        store.makeRoom(message)
        store.setAttachment(messageId, a.copy(status = "ready", ratio = measured?.ratio ?: a.ratio, seconds = measured?.seconds ?: a.seconds))
        // In your chat with its sender, they hear it's saved here: it's no longer played from them.
        if (message.chatId.startsWith("pair:")) runCatching { device(message.chatId) }.getOrNull()?.takeIf { !it.unpaired }
            ?.let { tell(it.id, PeerEvent.StreamKept(messageId)) }
    }

    private val previewing = mutableSetOf<String>()
    private val previewTurns = kotlinx.coroutines.sync.Semaphore(2)

    /**
     * A photo streamed to this phone that came without its preview (an older LANDrop, or one Android had no thumbnail
     * for): read from its sender once, while they're here, and its preview kept with it, so it shows at once from then on.
     */
    fun previewStreamed(messageId: String) = scope.launch {
        val a = store.message(messageId)?.attachment
            ?.takeIf { it.live && it.thumb == null && it.mimeType.startsWith("image/") && it.size in 1..MAX_PREVIEWED_PHOTO_BYTES } ?: return@launch
        if (!previewing.add(messageId)) return@launch
        try {
            // A few at a time: each holds its whole photo while it's read.
            val thumb = previewTurns.withPermit { kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
                runCatching {
                    val out = java.io.ByteArrayOutputStream(a.size.toInt())
                    val count = PairCrypto.pieceCount(a.size)
                    var from = 0L
                    while (from < count) {
                        val to = minOf(count - 1, from + STREAM_BATCH - 1)
                        streamPieces(messageId, from, to) { _, bytes -> out.write(bytes) }
                        from = to + 1
                    }
                    val bitmap = android.graphics.ImageDecoder.decodeBitmap(android.graphics.ImageDecoder.createSource(java.nio.ByteBuffer.wrap(out.toByteArray()))) { d, info, _ ->
                        val k = minOf(1f, 480f / maxOf(info.size.width, info.size.height))
                        d.setTargetSize((info.size.width * k).toInt().coerceAtLeast(1), (info.size.height * k).toInt().coerceAtLeast(1))
                        d.allocator = android.graphics.ImageDecoder.ALLOCATOR_SOFTWARE
                    }
                    try { previewOf(bitmap)?.let { it to bitmap.width.toFloat() / bitmap.height.coerceAtLeast(1) } } finally { bitmap.recycle() }
                }.getOrNull()
            } } ?: return@launch
            // Saved or deleted meanwhile: nothing to add to.
            val now = store.message(messageId)?.takeIf { !it.deleted }?.attachment?.takeIf { it.live } ?: return@launch
            store.setAttachment(messageId, now.copy(thumb = thumb.first, ratio = now.ratio ?: thumb.second))
        } finally {
            previewing.remove(messageId)
        }
    }

    /** Deleted for both: only this phone's own. */
    /** New words for one of this phone's own text messages: here, and on the other device, with this phone's word for them. */
    fun edit(messageId: String, text: String) = scope.launch {
        val words = text.trim().take(MAX_TEXT_LENGTH)
        val message = store.message(messageId) ?: return@launch
        if (message.senderId != "self" || message.deleted || message.text == null || message.attachment != null || words.isEmpty() || words == message.text) return@launch
        // An old read-only `dm:` chat: nothing to change.
        if (chatMembers(message.chatId) != null) return@launch
        val vouch = PairCrypto.vouch(self.ownMessageKey, message.id, message.createdAt, words, null)
        store.editMessage(messageId, words, System.currentTimeMillis(), vouch)
        for (device in audience(message.chatId)) tell(device.id, PeerEvent.Edit(messageId, words, vouch))
        // A guest this phone hosts: their page shows it edited too.
        if (isGuestChat(message.chatId)) store.message(messageId)?.let { toGuest(it, null) }
    }

    /**
     * This phone's person reacted to a message (`emoji`), or took theirs back (null): kept here, then told to the other
     * device, or every member of a group this phone reaches, as a delete is; a guest's page is shown it. Not on a
     * message deleted for everyone, nor in an old read-only `dm:` chat or a group this phone has left.
     */
    fun react(messageId: String, emoji: String?) = scope.launch {
        if (emoji != null && !validReactionEmoji(emoji)) return@launch
        val m = store.message(messageId)?.takeIf { !it.deleted } ?: return@launch
        if (m.chatId == LOUNGE_CHAT_ID || chatMembers(m.chatId) != null) return@launch
        if (isGroupId(m.chatId) && store.group(m.chatId)?.has(self.id) != true) return@launch
        val at = System.currentTimeMillis()
        if (!store.react(m.id, "self", emoji, at)) return@launch
        for (device in audience(m.chatId)) tell(device.id, PeerEvent.React(m.id, reactionJson(emoji), at))
        if (isGuestChat(m.chatId)) store.message(m.id)?.let { toGuest(store.withReactions(it), null) }
    }

    fun deleteForBoth(messageId: String) = scope.launch {
        val message = store.message(messageId) ?: return@launch
        // Nor in an old read-only `dm:` chat: deleting there is for this phone alone.
        if (message.senderId != "self" || chatMembers(message.chatId) != null) return@launch
        // Only for DELETE_FOR_EVERYONE_MS after sending; the screen offers Delete for me after that.
        if (message.chatId != MINE_CHAT_ID && System.currentTimeMillis() - message.createdAt > DELETE_FOR_EVERYONE_MS) return@launch
        store.deleteMessage(messageId)
        for (device in audience(message.chatId)) tell(device.id, PeerEvent.Delete(messageId))
        // A guest this phone hosts: "This message was deleted" on their page too.
        if (isGuestChat(message.chatId)) store.message(messageId)?.let { toGuest(it, null) }
    }

    /**
     * One of this phone's own, not delivered yet: off the outbox and off this phone, so it never goes. In a group some
     * may have it already (it counts as delivered once all do): they're told to delete it; the rest ignore that.
     */
    fun cancelSend(messageId: String) = scope.launch {
        val message = store.message(messageId) ?: return@launch
        if (message.senderId != "self" || message.delivered) return@launch
        val audience = audience(message.chatId)
        store.unqueue(messageId)
        store.forgetMessage(messageId)
        if (isGroupId(message.chatId)) for (device in audience) tell(device.id, PeerEvent.Delete(messageId))
    }

    fun unpair(id: String) = scope.launch {
        store.unpair(id)
        tell(id, PeerEvent.Unpair)
    }

    /** Unpaired (the other side told, if it was still paired) and off this phone's Devices list. */
    fun remove(id: String) = scope.launch {
        val wasPaired = store.byId(id)?.unpaired == false
        store.remove(id)
        if (wasPaired) tell(id, PeerEvent.Unpair)
    }

    // ---------- History ----------

    /** This phone's own request for a paired device's copy of the chat, kept so a restart mid-way carries on. */
    /** `cursor`: read page by page, where the next page starts ("start" before the first). */
    @Serializable data class Asked(val requestId: String, val got: Int = 0, val total: Int? = null, val restored: Int = 0, val wantFiles: Boolean = false, val cursor: String? = null)

    /** A paired device asking for this phone's copy of the chat, waiting for this phone's person to allow it. */
    @Serializable data class HistoryAsk(val requestId: String, val deviceId: String, val name: String, val total: Int, val at: Long, val wantFiles: Boolean = false, val pages: Boolean = false)

    /** How this phone's own request ended, for a toast. */
    data class HistoryNews(val text: String, val alert: Boolean)

    private val _asks = MutableStateFlow<Map<String, HistoryAsk>>(emptyMap())
    /** Requests for this phone's copy of a chat, by who asked. Kept, unlike on the laptops: Android ends apps at will. */
    val asks: StateFlow<Map<String, HistoryAsk>> = _asks

    private fun keepAsks(asks: Map<String, HistoryAsk>) {
        _asks.value = asks
        store.setSetting("history_asks", wire.encodeToString(asks.values.toList()))
    }

    /** Requests still waiting from before the app last ended. */
    fun loadAsks() {
        _asks.value = store.setting("history_asks")?.let { runCatching { wire.decodeFromString<List<HistoryAsk>>(it) }.getOrNull() }.orEmpty().associateBy { it.deviceId }
    }


    private val _historyNews = MutableSharedFlow<HistoryNews>(extraBufferCapacity = 8)
    val historyNews: SharedFlow<HistoryNews> = _historyNews

    /** The request this phone is waiting on from that device, if any. */
    fun asked(deviceId: String): Asked? =
        store.setting("history_asked:$deviceId")?.let { runCatching { wire.decodeFromString(Asked.serializer(), it) }.getOrNull() }

    private fun setAsked(deviceId: String, asked: Asked?) {
        if (asked == null) store.clearSetting("history_asked:$deviceId")
        else store.setSetting("history_asked:$deviceId", wire.encodeToString(Asked.serializer(), asked))
    }

    /** A history request's step: an entry in Notifications, and the request's note in the chat moved on to it. */
    private fun history(requestId: String, kind: NoteKind, deviceId: String, name: String, count: Int? = null) {
        log.add(requestId, kind, deviceId, name, count)
        val chatKind = when (kind) {
            NoteKind.HistoryAsked -> "history-asked"
            NoteKind.HistoryAllowed -> "history-allowed"
            NoteKind.HistoryRestored -> "history-restored"
            NoteKind.HistoryEmpty -> "history-empty"
            NoteKind.HistoryDeclined -> "history-declined"
            NoteKind.HistoryRequest -> "history-asked-by"
            NoteKind.HistorySent -> "history-sent"
            NoteKind.HistoryRefused -> "history-refused"
            else -> return
        }
        store.chatEvent("history:$requestId", deviceId, chatKind, count.takeIf { kind == NoteKind.HistoryRestored || kind == NoteKind.HistorySent })
    }

    /** This phone's person asks a paired device for its copy of the chat, with its files or without; one request at a time. */
    fun askHistory(chatId: String, wantFiles: Boolean) = scope.launch {
        val device = device(chatId)
        if (device.unpaired) return@launch
        val requestId = UUID.randomUUID().toString()
        setAsked(device.id, Asked(requestId, wantFiles = wantFiles))
        history(requestId, NoteKind.HistoryAsked, device.id, device.name)
        // What this phone has already, so only the rest comes; past the limit it asks for everything.
        val have = store.messageIds(chatId, MAX_HISTORY_HAVE + 1).takeIf { it.size <= MAX_HISTORY_HAVE }
        tell(device.id, PeerEvent.HistoryRequest(requestId, wantFiles = wantFiles, have = have, pages = true))
    }

    /** Stops waiting for a history this phone asked for; anything that still comes for that request is ignored. */
    fun stopWaiting(chatId: String) = scope.launch { setAsked(device(chatId).id, null) }

    /**
     * When a message from the other device is kept here: the time it says it was sent, unless that's still to come
     * here, as when its clock is ahead. Then it's now, so it shows when it came, not later than the messages after it.
     */
    private fun arrived(sentAt: Long) = minOf(sentAt, System.currentTimeMillis())

    /** What a history gives: the chat's text messages as the other side will store them. */
    /** What a history gives: the chat's messages as the other side will store them; ready files only if they were asked for. */
    /** What each request's asker has already, by request. */
    private val haves = java.util.concurrent.ConcurrentHashMap<String, Set<String>>()

    private fun givable(device: PairedDevice, wantFiles: Boolean, have: Set<String>? = null): List<HistoryMessage> {
        val chatId = pairChatId(device.id)
        val vouches = store.vouches(chatId)
        // Each streamed album's next place, counted in its order here.
        val places = HashMap<String, Int>()
        return store.messages(chatId).mapNotNull { given(device, wantFiles, it, vouches, places, have) }
    }

    /** One message of a history as it's given: none if it has nothing to give, or they have it already. */
    private fun given(device: PairedDevice, wantFiles: Boolean, m: Message, vouches: Map<String, Store.Vouch>, places: MutableMap<String, Int>, have: Set<String>?): HistoryMessage? {
        val theirId = { id: String? -> if (id == "self") self.id else id }
        // Already theirs: not given again. A call's row is this phone's own note of it: never given.
        if (have?.contains(m.id) == true || m.call != null) return null
        val text = m.text?.takeIf { it.isNotEmpty() && it.length <= MAX_TEXT_LENGTH }
        // Streamed from this phone and still shared: given as the stream it is, read from here as before, nothing copied.
        val stream = m.attachment?.takeIf { m.senderId == "self" && !m.deleted && it.live && !it.stopped }
        val file = m.attachment?.takeIf { stream == null && wantFiles && it.ready && it.sha256 != null }
        if (text == null && file == null && stream == null) return null
        val album = m.albumId?.takeIf { stream != null && m.albumCount != null }
        // Their own messages go back with their word that they sent them; it covers a file even when it's left out.
        val theirVouch = if (m.senderId == device.id) vouches[m.id] else null
        return HistoryMessage(
            // Their own go back at the time they said, which their word covers, not the time they got here.
            id = m.id, senderId = theirId(m.senderId)!!, createdAt = theirVouch?.sentAt ?: m.createdAt, text = text,
            attachment = file?.let { WireAttachment(it.name, it.size, it.mimeType, it.sha256, it.thumb) }
                // No small picture: thousands of them made a history slow, and the other side asks for each as it's shown.
                ?: stream?.let { WireAttachment(it.name, it.size, it.mimeType, null, null, live = true, seconds = it.seconds, ratio = it.ratio) },
            replyTo = m.replyTo?.let { it.copy(senderId = theirId(it.senderId)) },
            vouch = theirVouch?.vouch,
            fileSha256 = m.attachment?.sha256.takeIf { file == null && theirVouch != null },
            albumId = m.albumId,
            albumCount = album?.let { m.albumCount },
            albumIndex = album?.let { places.merge(it, 1, Int::plus)!! - 1 },
        )
    }

    /** Who may read an allowed history page by page, what they have already, and when they last read a page. */
    @Serializable data class HistoryGrant(val deviceId: String, val wantFiles: Boolean, val have: List<String>? = null, val at: Long)
    /** Each allowed history's asker's messages and album places as its pages go, kept while the app runs. */
    private val grantHaves = java.util.concurrent.ConcurrentHashMap<String, Set<String>>()
    private val grantPlaces = java.util.concurrent.ConcurrentHashMap<String, MutableMap<String, Int>>()

    private fun endGrant(requestId: String) {
        store.setHistoryGrant(requestId, null)
        grantHaves.remove(requestId)
        grantPlaces.remove(requestId)
    }

    /**
     * A page of a history this phone allowed, for the device it was allowed to: read from the database a page at a time,
     * so even a chat of a million never sits whole in memory, gzipped, and sealed for the two of them and that page alone.
     */
    fun historyPage(r: SignedRequest, requestId: String, cursor: String): Sealed {
        val device = fromPaired(r)
        val now = System.currentTimeMillis()
        val grant = store.historyGrant(requestId)?.let { runCatching { wire.decodeFromString(HistoryGrant.serializer(), it) }.getOrNull() }
        if (grant == null || grant.deviceId != device.id || now - grant.at > HISTORY_GRANT_MS) {
            endGrant(requestId)
            throw PeerError(404, "That history isn't allowed any more")
        }
        if (!HISTORY_CURSOR.matches(cursor)) throw PeerError(400, "Not a place in the history")
        val have = grantHaves[requestId] ?: grant.have?.toHashSet()?.also { grantHaves[requestId] = it }
        val places = grantPlaces.getOrPut(requestId) { HashMap() }
        val after = if (cursor == "start") null else cursor.split(".").let { it[0].toLong() to it[1].toLong() }
        val rows = store.messagesAfter(pairChatId(device.id), after, HISTORY_PAGE)
        val vouches = store.vouchesAmong(rows.filter { it.first.senderId == device.id }.map { it.first.id })
        val messages = mutableListOf<HistoryMessage>()
        var bytes = 0
        var read = 0
        // Those they didn't have: what the progress counts, as its total does.
        var scanned = 0
        for ((m, _) in rows) {
            val given = given(device, grant.wantFiles, m, vouches, places, have)
            val size = given?.let { wire.encodeToString(HistoryMessage.serializer(), it).encodeToByteArray().size } ?: 0
            // Full: this one starts the next page, which counts its album place again.
            if (messages.isNotEmpty() && bytes + size > HISTORY_PAGE_BYTES) {
                given?.albumId?.takeIf { given.albumIndex != null }?.let { places.merge(it, -1, Int::plus) }
                break
            }
            read++
            if (have?.contains(m.id) != true) scanned++
            bytes += size
            given?.let(messages::add)
        }
        val last = rows.getOrNull(read - 1)
        val next = if ((read < rows.size || rows.size == HISTORY_PAGE) && last != null) "${last.first.createdAt}.${last.second}" else null
        if (next != null) store.setHistoryGrant(requestId, wire.encodeToString(HistoryGrant.serializer(), grant.copy(at = now))) else endGrant(requestId)
        val packed = java.io.ByteArrayOutputStream().also { out ->
            java.util.zip.GZIPOutputStream(out).use { it.write(wire.encodeToString(HistoryPage.serializer(), HistoryPage(messages, next, scanned)).encodeToByteArray()) }
        }.toByteArray()
        return Sealed(PairCrypto.seal(keyFor(device), packed, "landrop-history:$requestId:$cursor"))
    }

    /** Devices whose allowed history this phone is reading now. */
    private val pulling = java.util.concurrent.ConcurrentHashMap.newKeySet<String>()

    /**
     * Reads an allowed history page by page from where it got to, each page saved in one go. Stops when they can't be
     * reached and goes on when they're back, or after a restart, from the same place: nothing is read twice.
     */
    private suspend fun pullHistory(device: PairedDevice) {
        if (!pulling.add(device.id)) return
        try {
            while (true) {
                val asked = asked(device.id)
                val cursor = asked?.cursor ?: return
                val url = urlOf(device.id) ?: return
                val path = Routes.peerHistoryPage(asked.requestId, cursor)
                val page = try {
                    Net.getStream(url, path, signed(device, "GET", path, "")) { input ->
                        val sealed = wire.decodeFromString(Sealed.serializer(), input.readBytes().decodeToString()).sealed
                        val plain = java.util.zip.GZIPInputStream(PairCrypto.open(keyFor(device), sealed, "landrop-history:${asked.requestId}:$cursor").inputStream()).use { it.readBytes() }
                        wire.decodeFromString(HistoryPage.serializer(), plain.decodeToString())
                    }
                } catch (e: PeerError) {
                    // It no longer has this request (it restarted long ago, or it's too old): it ends with what came.
                    if (e.status == 404) {
                        setAsked(device.id, null)
                        history(asked.requestId, NoteKind.HistoryRestored, device.id, device.name, asked.restored)
                        historyAnswered(device, if (asked.restored > 0) "${count(asked.restored)} restored" else "Nothing was missing here, so nothing new was added")
                    }
                    return
                } catch (e: Exception) {
                    return
                }
                if (asked(device.id)?.requestId != asked.requestId || page.messages.size > HISTORY_PAGE) return
                val restored = asked.restored + store.inTransaction { merge(device, page.messages, asked.wantFiles) }
                if (page.next == null) {
                    setAsked(device.id, null)
                    history(asked.requestId, NoteKind.HistoryRestored, device.id, device.name, restored)
                    historyAnswered(device, if (restored > 0) "${count(restored)} restored" else "Nothing was missing here, so nothing new was added")
                    return
                }
                setAsked(device.id, asked.copy(got = asked.got + page.scanned, restored = restored, cursor = page.next))
            }
        } finally {
            pulling.remove(device.id)
        }
    }

    /** This phone's person allowed or declined a paired device's request; allowed, the chat goes in parts, oldest first. */
    fun answerHistory(deviceId: String, requestId: String, allowed: Boolean) = scope.launch {
        val ask = _asks.value[deviceId]?.takeIf { it.requestId == requestId } ?: return@launch
        keepAsks(_asks.value - deviceId)
        history(requestId, if (allowed) NoteKind.HistorySent else NoteKind.HistoryRefused, deviceId, ask.name, ask.total)
        val device = store.byId(deviceId)?.takeIf { !it.unpaired } ?: return@launch
        if (!allowed) return@launch tell(device.id, PeerEvent.HistoryAnswer(requestId, allowed = false))
        // Read by them page by page, from the database a page at a time.
        if (ask.pages) {
            val chatId = pairChatId(device.id)
            val have = haves.remove(requestId)
            val total = store.missingCount(chatId, have)
            val (files, bytes) = if (ask.wantFiles && total > 0) store.keptFilesSize(chatId) else 0 to 0L
            // Nothing they're missing: nothing kept for pages they won't ask for.
            if (total > 0) {
                store.setHistoryGrant(requestId, wire.encodeToString(HistoryGrant.serializer(), HistoryGrant(device.id, ask.wantFiles, have?.toList(), System.currentTimeMillis())))
                have?.let { grantHaves[requestId] = it }
            }
            return@launch tell(device.id, PeerEvent.HistoryAnswer(requestId, allowed = true, total = total, bytes = bytes, files = files, pages = true))
        }
        val messages = givable(device, ask.wantFiles, haves.remove(requestId))
        val files = messages.mapNotNull { it.attachment }
        tell(device.id, PeerEvent.HistoryAnswer(requestId, allowed = true, total = messages.size, bytes = files.sumOf { it.size }, files = files.size))
        // Each part waits in the outbox, so a restart on either side carries on where it stopped. Measured in bytes,
        // the way the laptops limit what they take in.
        var batch = mutableListOf<HistoryMessage>()
        var size = 0
        messages.forEachIndexed { i, m ->
            val bytes = wire.encodeToString(HistoryMessage.serializer(), m).encodeToByteArray().size
            if (batch.isNotEmpty() && size + bytes > HISTORY_BATCH_BYTES) {
                tell(device.id, PeerEvent.HistoryBatch(requestId, batch, done = false))
                batch = mutableListOf()
                size = 0
            }
            batch += m
            size += bytes
            val last = i == messages.lastIndex
            if (last || batch.size == HISTORY_BATCH) {
                tell(device.id, PeerEvent.HistoryBatch(requestId, batch, done = last))
                batch = mutableListOf()
                size = 0
            }
        }
    }

    /** Merges part of a history by id: what's already here stays as it is, so asking twice doubles nothing. */
    private fun merge(device: PairedDevice, messages: List<HistoryMessage>, wantFiles: Boolean): Int {
        val chatId = pairChatId(device.id)
        val ours = { id: String? -> if (id == self.id) "self" else id }
        var restored = 0
        for (m in messages) {
            val senderId = ours(m.senderId)
            // Only the two of them talk in this chat.
            if (senderId != "self" && senderId != device.id) continue
            val text = m.text?.takeIf { it.isNotEmpty() && it.length <= MAX_TEXT_LENGTH }
            // Streamed by the one giving it: read from them again, as when it first came. Only theirs: none can stream for another.
            val stream = if (senderId == device.id && m.attachment?.live == true) incoming(m.attachment, streams = true) else null
            // Otherwise a file only when files were asked for; it's fetched next and kept if its checksum matches.
            val attachment = stream ?: if (wantFiles) incoming(m.attachment) else null
            if (text == null && attachment == null) continue
            if (!UUID_PATTERN.matches(m.id) || m.createdAt < 0) continue
            // Given back as this phone's own: only if this phone's word that it sent it checks.
            if (senderId == "self" && m.vouch != PairCrypto.vouch(self.ownMessageKey, m.id, m.createdAt, text, m.attachment?.sha256 ?: m.fileSha256)) continue
            val replyTo = m.replyTo?.let { it.copy(senderId = ours(it.senderId)) }
            val at = if (senderId == "self") m.createdAt else arrived(m.createdAt)
            val albumCount = m.albumCount?.takeIf { stream != null && albumOf(m.albumId) != null && it in 2..MAX_ALBUM && (m.albumIndex ?: -1) in 0 until it }
            val message = Message(m.id, chatId, senderId, if (senderId == "self") selfName() else device.name, at, text, replyTo, delivered = true, attachment = attachment, albumId = albumOf(m.albumId), albumCount = albumCount)
            if (store.addMessage(message, m.vouch.takeIf { senderId != "self" }, m.createdAt.takeIf { it != at })) {
                restored++
                fetchFile(device, message)
            }
        }
        return restored
    }

    /**
     * A file announced by a paired device, as this phone keeps it: a stored one, with its checksum, until its bytes
     * arrive; or, where `streams` (your chat with a phone, or a group), a streamed one, which stays with its sender.
     */
    private fun incoming(a: WireAttachment?, streams: Boolean = false): Attachment? =
        if (a?.live == true) a.takeIf { streams && it.sha256 == null && it.size in 0..MAX_STREAM_BYTES && it.name.isNotEmpty() }
            ?.let { Attachment(
                shortName(it.name), it.size, it.mimeType.take(255), null, "live", thumb = validThumb(it.thumb, MAX_STREAM_THUMB_LENGTH)?.takeIf { _ -> isMedia(it.mimeType) },
                // Only sensible values: a length of up to a day, a shape no flatter or taller than 1:10.
                seconds = it.seconds?.takeIf { s -> s in 0..86_400 }, ratio = it.ratio?.takeIf { r -> r in 0.1f..10f },
            ) }
        else a?.takeIf { it.sha256 != null && SHA256.matches(it.sha256) && it.size in 0..MAX_FILE_BYTES && it.name.isNotEmpty() }
            ?.let { Attachment(shortName(it.name), it.size, it.mimeType.take(255), it.sha256, "uploading", thumb = validThumb(it.thumb)?.takeIf { _ -> isMedia(it.mimeType) }) }

    private fun historyNews(text: String, alert: Boolean = false) = _historyNews.tryEmit(HistoryNews(text, alert))

    /** The answer to this phone's own request: a toast in the app and a notification, as it may come while away. */
    private fun historyAnswered(device: PairedDevice, text: String, alert: Boolean = false) {
        historyNews(text, alert)
        onHistoryAnswer(device, text)
    }

    // ---------- Receiving ----------

    /** The paired device a request comes from, proven by its signature over this exact request, heard only once. */
    private fun fromPaired(r: SignedRequest): PairedDevice {
        val id = r.headers("authorization")?.takeIf { it.startsWith("Peer ") }?.removePrefix("Peer ")
        val device = id?.let(store::byId)
        val at = r.headers("x-landrop-at")?.toLongOrNull()
        val nonce = r.headers("x-landrop-nonce") ?: ""
        val signature = r.headers("x-landrop-sig") ?: ""
        if (device == null || device.unpaired || at == null || nonce.isEmpty() || !PairCrypto.verify(device.publicKey, r.method, r.path, r.body, at, nonce, signature)) {
            throw PeerError(401, "Not a paired device")
        }
        // Really from it, but signed too far from this phone's time to be told from a replay: it's told this phone's
        // time, which only it can trust, and signs again at that.
        val time = System.currentTimeMillis()
        if (Math.abs(time - at) > MAX_CLOCK_SKEW_MS) throw PeerError(401, "Signed at the wrong time", mapOf(TIME_HEADER to PairCrypto.toldTime(keyFor(device), time, nonce)))
        if (!store.rememberNonce(nonce, at, MAX_CLOCK_SKEW_MS)) throw PeerError(401, "Not a paired device")
        // It's there now, at the address it wrote from (a loopback address is never another device).
        if (!isLoopback(r.address)) onHeardFrom(device.id, r.address)
        return device
    }

    // ---------- Gossip: where the others are, as on the laptops (paired.ts) ----------

    /**
     * A paired device asks where some of the devices it can't reach are. Only devices this phone is paired with and
     * reaches now are named, so it learns nothing of anyone else.
     */
    fun where(r: SignedRequest): Sealed {
        val device = fromPaired(r)
        val ids = try {
            val sealed = wire.decodeFromString(Sealed.serializer(), r.body).sealed
            wire.decodeFromString(WhereAsk.serializer(), PairCrypto.open(keyFor(device), sealed, "landrop-where:${device.id}").decodeToString()).ids
        } catch (e: Exception) {
            throw PeerError(400, "Not sealed for this device")
        }
        val found = ids.distinct().take(MAX_WHERE_ASKED).mapNotNull { id ->
            val other = store.byId(id)?.takeIf { id != device.id && !it.unpaired && isHere(id) }
            other?.let { urlOf(id) }?.let { WhereFound(id, it) }
        }
        // Sealed under this request's nonce, so an old answer can't be passed off as this one.
        val nonce = r.headers("x-landrop-nonce").orEmpty()
        return Sealed(PairCrypto.seal(keyFor(device), wire.encodeToString(WhereAnswer(found)).encodeToByteArray(), "landrop-where-answer:$nonce"))
    }

    // ---------- Which streams are still shared, asked on finding each other again, as on the laptops ----------

    /** Which of the files this phone streamed to the device asking it still shares: its own, live, in a chat with them. */
    fun streamsState(r: SignedRequest): Sealed {
        val device = fromPaired(r)
        val ids = try {
            val sealed = wire.decodeFromString(Sealed.serializer(), r.body).sealed
            wire.decodeFromString(StreamsAsk.serializer(), PairCrypto.open(keyFor(device), sealed, "landrop-streams:${device.id}").decodeToString()).ids
        } catch (e: Exception) {
            throw PeerError(400, "Not sealed for this device")
        }
        val shared = ids.take(MAX_STREAMS_ASKED).filter { id ->
            val m = store.message(id)?.takeIf { it.senderId == "self" && !it.deleted } ?: return@filter false
            m.attachment?.let { it.live && !it.stopped } == true && runCatching { audience(m.chatId).any { it.id == device.id } }.getOrDefault(false)
        }
        // Sealed under this request's nonce, so an old answer can't be passed off as this one.
        val nonce = r.headers("x-landrop-nonce").orEmpty()
        return Sealed(PairCrypto.seal(keyFor(device), wire.encodeToString(StreamsAnswer(shared)).encodeToByteArray(), "landrop-streams-answer:$nonce"))
    }

    private val streamsAskedAt = java.util.concurrent.ConcurrentHashMap<String, Long>()

    /**
     * Asks paired device `id`, found again, which of the files it streamed here it still shares, and puts right any whose
     * stop or share again this phone missed (it was closed, or they reinstalled): both sides then say the same.
     */
    private suspend fun askStreams(id: String) {
        val device = store.byId(id)?.takeIf { !it.unpaired } ?: return
        val url = urlOf(id) ?: return
        if (System.currentTimeMillis() - (streamsAskedAt[id] ?: 0L) < STREAMS_EVERY_MS) return
        // On the phone's loop, as reachable runs: the store is read and written there.
        val ids = store.streamedFrom(id).take(MAX_STREAMS_ASKED)
        if (ids.isEmpty()) return
        streamsAskedAt[id] = System.currentTimeMillis()
        val body = wire.encodeToString(Sealed(PairCrypto.seal(keyFor(device), wire.encodeToString(StreamsAsk(ids)).encodeToByteArray(), "landrop-streams:${self.id}")))
        val headers = signed(device, "POST", Routes.PEER_STREAMS_STATE, body)
        try {
            val (status, text) = Net.postSignedText(url, Routes.PEER_STREAMS_STATE, body, headers, STREAMS_TIMEOUT_MS)
            // An older LANDrop that can't say answers 404: everything stays as it is.
            if (status !in 200..299) return
            val sealed = wire.decodeFromString(Sealed.serializer(), text).sealed
            val answer = wire.decodeFromString(StreamsAnswer.serializer(), PairCrypto.open(keyFor(device), sealed, "landrop-streams-answer:${headers["x-landrop-nonce"]}").decodeToString())
            val shared = answer.shared.toHashSet()
            journal("asked ${who(device.name, id)} at $url about ${ids.size} streams: ${ids.count { it in shared }} still shared")
            store.batch { for (mid in ids) if (store.message(mid)?.senderId == id) revoke(mid, stopped = mid !in shared, from = device) }
        } catch (e: Exception) {
            streamsAskedAt.remove(id)
            android.util.Log.d("LANDrop", "couldn't ask which streams are still shared: ${e.message}")
        }
    }

    private val whereAskedAt = mutableMapOf<String, Long>()
    private val whereWaiting = mutableMapOf<String, Job>()

    /** Asks paired device `id`, reached now, where the paired devices this phone can't reach are. */
    fun askWhere(id: String) {
        if (whereWaiting[id]?.isActive == true) return
        val wait = (whereAskedAt[id] ?: 0L) + WHERE_EVERY_MS - System.currentTimeMillis()
        if (wait > 0) {
            whereWaiting[id] = scope.launch { delay(wait); whereWaiting.remove(id); askWhere(id) }
            return
        }
        val device = store.byId(id) ?: return
        val url = urlOf(id) ?: return
        val away = store.paired().filter { !it.unpaired && it.id != id && !isHere(it.id) }.map { it.id }.take(MAX_WHERE_ASKED)
        if (device.unpaired || !isHere(id) || away.isEmpty()) return
        whereAskedAt[id] = System.currentTimeMillis()
        val body = wire.encodeToString(Sealed(PairCrypto.seal(keyFor(device), wire.encodeToString(WhereAsk(away)).encodeToByteArray(), "landrop-where:${self.id}")))
        val headers = signed(device, "POST", Routes.PEER_WHERE, body)
        scope.launch {
            try {
                val (status, text) = Net.postSignedText(url, Routes.PEER_WHERE, body, headers, WHERE_TIMEOUT_MS)
                // An older LANDrop that doesn't gossip yet answers 404: nothing to learn from it.
                if (status !in 200..299) return@launch
                val sealed = wire.decodeFromString(Sealed.serializer(), text).sealed
                val answer = wire.decodeFromString(WhereAnswer.serializer(), PairCrypto.open(keyFor(device), sealed, "landrop-where-answer:${headers["x-landrop-nonce"]}").decodeToString())
                for (f in answer.found) if (f.id in away) onHint(f.id, f.url)
            } catch (e: Exception) {
                android.util.Log.d("LANDrop", "couldn't ask where the others are: ${e.message}")
            }
        }
    }

    fun receive(r: SignedRequest, signFor: (String) -> Unit = {}) {
        // Meant for another device that used to be at this address: say so, and the sender keeps it for that one.
        if (r.headers(TO_HEADER) != self.id) throw PeerError(421, "Not this device")
        val device = fromPaired(r)
        // It reached this phone: signed for, so the sender knows it wasn't someone else at this address who took it.
        signFor(PairCrypto.deliveryReceipt(keyFor(device), r.headers("x-landrop-nonce").orEmpty()))
        val event = try {
            val sealed = wire.decodeFromString(Sealed.serializer(), r.body).sealed
            wire.decodeFromString<PeerEvent>(PairCrypto.open(keyFor(device), sealed, "landrop-event:${device.id}").decodeToString())
        } catch (e: Exception) {
            throw PeerError(400, "Not sealed for this device, or unknown news")
        }
        val chatId = pairChatId(device.id)
        // A batch is heard piece by piece, in order, saved as one: a piece that can't be read, or is refused, is
        // skipped, not the rest.
        if (event is PeerEvent.Batch) store.batch {
            for (one in batchItems(event)) {
                try { hear(device, one, chatId) } catch (e: Exception) { if (e is kotlinx.coroutines.CancellationException) throw e }
            }
        } else hear(device, event, chatId)
    }

    /** One piece of news from a paired device, alone or in a batch. */
    private fun hear(device: PairedDevice, event: PeerEvent, chatId: String) {
        when (event) {
            is PeerEvent.Message -> {
                val m = event.message
                // Only stored files travel between paired devices; it's fetched next and kept if its checksum matches.
                val attachment = incoming(m.attachment, streams = true)
                if (m.text == null && attachment == null) return
                val replyTo = m.replyTo?.let { if (it.senderId == self.id) it.copy(senderId = "self") else it }
                val at = arrived(m.createdAt)
                // A streamed file's words are only for older apps, which can't play it.
                val text = m.text.takeUnless { attachment?.live == true }
                val message = Message(m.id, chatId, device.id, device.name, at, text, replyTo, delivered = true, attachment = attachment, albumId = albumOf(m.albumId), albumCount = albumCountOf(m))
                if (store.addMessage(message, m.vouch, m.createdAt.takeIf { it != at })) {
                    heardTyping(chatId, null)
                    onMessage(message, device)
                    fetchFile(device, message)
                }
            }
            // Its own message in your chat, or in a group you share: a group's go as these too.
            is PeerEvent.Delete -> store.message(event.messageId)?.takeIf { (it.chatId == chatId || isGroupId(it.chatId)) && it.senderId == device.id }?.let { store.deleteMessage(it.id) }
            // Only its sender changes what a message says, and only a text that still says something.
            is PeerEvent.Edit -> store.message(event.messageId)
                ?.takeIf { (it.chatId == chatId || isGroupId(it.chatId)) && it.senderId == device.id && it.text != null && it.attachment == null && event.text.isNotBlank() && event.text.length <= MAX_TEXT_LENGTH }
                ?.let { store.editMessage(it.id, event.text, System.currentTimeMillis(), event.vouch) }
            is PeerEvent.Read -> store.markRead(chatId, device.id, event.upTo)
            // A reaction to a message in your chat, or in a group you're both in; one emoji, or null to take theirs back.
            is PeerEvent.React -> {
                val emoji = reactionOf(event.emoji)
                if (emoji != null && !validReactionEmoji(emoji)) return
                val m = store.message(event.messageId)
                    ?.takeIf { !it.deleted && (it.chatId == chatId || (isGroupId(it.chatId) && store.group(it.chatId)?.let { g -> g.has(self.id) && g.has(device.id) } == true)) }
                    ?: return
                if (store.react(m.id, device.id, emoji, event.at) && emoji != null && m.senderId == "self") onReaction(m, device.name, emoji)
            }
            // Only one of this phone's own messages in the chat with them counts.
            is PeerEvent.Copied -> store.message(event.messageId)
                ?.takeIf { it.chatId == chatId && it.senderId == "self" }
                ?.let { store.addCopy(it.id, device.id, System.currentTimeMillis()) }
            // Their draft shows only if this phone has Live typing on too.
            is PeerEvent.Typing -> heardTyping(chatId, if (!event.typing) null else if (event.recording == true) Typist(recording = true) else if (store.switch("live_typing", true)) Typist(event.draft, picked = event.attachments) else Typist())
            // Calls switched off here: a new call is turned away at once (it still knew this phone took them a moment ago).
            is PeerEvent.Call -> if (event.step != "offer" || store.switch(CALLS_TEST_SETTING, false)) calls?.heard(device.id, event)
                else scope.launch { runCatching { sendCall(device.id, PeerEvent.Call(event.id, "busy")) } }
            is PeerEvent.ClipShare -> Clip(event.clip.id, event.clip.text, event.clip.at, device.id).let { if (store.addClip(it)) onClip(it) }
            is PeerEvent.ClipPicture -> {
                val c = event.clip
                // Its id names its file here: only a real id, and only a picture every app can paste, at most the limit.
                val fits = runCatching { java.util.UUID.fromString(c.id).toString() == c.id.lowercase() }.getOrDefault(false) &&
                    c.image.mimeType in setOf("image/png", "image/jpeg") && c.image.size in 1..MAX_CLIP_PICTURE_BYTES &&
                    Regex("^[0-9a-f]{64}$").matches(c.image.sha256)
                if (!fits) throw PeerError(400, "Not a picture this phone takes")
                if (pictures.containsKey(c.id) || store.clips().any { it.id == c.id }) return
                val clip = Clip(c.id, "", c.at, device.id, c.image)
                pictures[c.id] = clip
                keepPictures()
                fetchPicture(device, clip)
            }
            is PeerEvent.ClipUnshare -> {
                // Its words, read before it goes, for the Notifications entry.
                val text = store.clips().firstOrNull { it.id == event.id && it.deviceId == device.id }?.let { it.text.ifEmpty { "Picture" } }
                val pending = pictures[event.id]?.deviceId == device.id
                if (pending) pictures.remove(event.id).also { keepPictures() }
                val removed = store.removeClip(event.id, device.id)
                if (removed) java.io.File(clipsDir(context), event.id).takeIf { it.isFile }?.delete()
                // Only a clip that was listed here is news: one still on its way was never seen.
                if (removed) {
                    log.add("unshared:${event.id}", NoteKind.ClipUnshared, device.id, device.name, excerpt = text)
                    onClipUnshared(device)
                }
            }
            // Only one of this phone's own streamed files, in the chat with them.
            is PeerEvent.StreamKept -> store.message(event.messageId)
                ?.takeIf { it.chatId == chatId && it.senderId == "self" && it.attachment?.live == true }
                ?.let { store.markKept(it.id, System.currentTimeMillis()) }
            // Only its own streamed file, in your chat or a group you share.
            is PeerEvent.StreamStopped, is PeerEvent.StreamShared -> {
                val id = if (event is PeerEvent.StreamStopped) event.messageId else (event as PeerEvent.StreamShared).messageId
                journal("${who(device.name, device.id)} says ${event.javaClass.simpleName} for $id")
                val whole = (event as? PeerEvent.StreamStopped)?.album ?: (event as? PeerEvent.StreamShared)?.album
                store.message(id)?.takeIf { (it.chatId == chatId || isGroupId(it.chatId)) && it.senderId == device.id }?.let { m ->
                    // Said for its whole album: all of it changes at once.
                    val all = if (whole == true && m.albumId != null) store.albumMessages(m.albumId).filter { it.senderId == device.id && it.chatId == m.chatId } else listOf(m)
                    store.batch { for (each in all) revoke(each.id, stopped = event is PeerEvent.StreamStopped, from = device) }
                }
            }
            is PeerEvent.ClipCopied -> {
                _copies.update { it + (event.id to (it[event.id].orEmpty() + (device.id to event.at))) }
                // Only one of this phone's own shared clips is news here.
                store.clips().firstOrNull { it.id == event.id && it.deviceId == "self" }?.let { clip ->
                    log.add("copied:${clip.id}:${device.id}:${event.at}", NoteKind.ClipCopied, device.id, device.name, excerpt = clip.text.ifEmpty { "Picture" })
                    onClipCopied(clip, device)
                }
            }
            PeerEvent.Unpair -> {
                store.unpair(device.id)
                log.add("unpaired:${device.id}:${System.currentTimeMillis()}", NoteKind.Unpaired, device.id, device.name)
                onUnpaired(device)
            }
            // Nothing is sent until this phone's person allows it, from Notifications.
            is PeerEvent.HistoryRequest -> {
                // Kept only while the app runs: after a restart the answer gives everything, which is slower but whole.
                event.have?.takeIf { it.size <= MAX_HISTORY_HAVE }?.let { haves[event.requestId] = it.toHashSet() }
                // Read page by page, it's counted, not gathered: a chat of a million never sits whole in memory.
                val paged = event.pages == true
                val total = if (paged) store.missingCount(pairChatId(device.id), haves[event.requestId])
                    else givable(device, event.wantFiles, haves[event.requestId]).size
                keepAsks(_asks.value + (device.id to HistoryAsk(event.requestId, device.id, device.name, total, System.currentTimeMillis(), event.wantFiles, paged)))
                history(event.requestId, NoteKind.HistoryRequest, device.id, device.name, total)
                onHistoryAsk(device)
            }
            // Only answers and parts of the request this phone is waiting on from that device count.
            is PeerEvent.HistoryAnswer -> {
                val asked = asked(device.id)?.takeIf { it.requestId == event.requestId } ?: return
                val total = event.total ?: 0
                history(event.requestId, when { !event.allowed -> NoteKind.HistoryDeclined; total == 0 -> NoteKind.HistoryEmpty; else -> NoteKind.HistoryAllowed }, device.id, device.name)
                if (!event.allowed || total == 0) {
                    setAsked(device.id, null)
                    if (event.allowed) historyAnswered(device, "${device.name} has no history to send")
                    else historyAnswered(device, "${device.name} declined to send your history", alert = true)
                } else if (event.pages == true) {
                    setAsked(device.id, asked.copy(total = total, cursor = "start"))
                    scope.launch { pullHistory(device) }
                } else setAsked(device.id, asked.copy(total = total))
            }
            is PeerEvent.HistoryBatch -> {
                val asked = asked(device.id)?.takeIf { it.requestId == event.requestId } ?: return
                if (event.messages.size > HISTORY_BATCH) return
                val restored = asked.restored + merge(device, event.messages, asked.wantFiles)
                if (event.done) {
                    setAsked(device.id, null)
                    history(event.requestId, NoteKind.HistoryRestored, device.id, device.name, restored)
                    historyAnswered(device, if (restored > 0) "${count(restored)} restored" else "Nothing was missing here, so nothing new was added")
                } else setAsked(device.id, asked.copy(got = asked.got + event.messages.size, restored = restored))
            }
            // A group made or changed by one of its members; or this phone was put in one.
            is PeerEvent.Group -> {
                canDoGroups(device.id, true)
                val here = group(event.group.id)
                val merged = Groups.merge(here, event.group, event.added.orEmpty(), device.id, self.id) ?: return
                if (merged != here) saveGroup(merged)
                // This phone wasn't in it before (new to it, or back after leaving): it was just added.
                if (here?.has(self.id) != true) {
                    store.clearSetting(REMOVED_BY + merged.id)
                    log.add(merged.id, NoteKind.GroupAdded, device.id, device.name, excerpt = merged.name)
                    onGroupAdded(merged, device)
                }
            }
            // Heard only from a member, in a group this phone is in.
            is PeerEvent.GroupMessage -> {
                canDoGroups(device.id, true)
                val m = event.message
                val group = store.group(m.chatId)?.takeIf { it.has(self.id) && it.has(device.id) } ?: return
                if (!UUID_PATTERN.matches(m.id)) return
                val attachment = incoming(m.attachment, streams = true)
                if (m.text == null && attachment == null) return
                val replyTo = m.replyTo?.let { if (it.senderId == self.id) it.copy(senderId = "self") else it }
                val text = m.text.takeUnless { attachment?.live == true }
                val message = Message(m.id, group.id, device.id, device.name, arrived(m.createdAt), text, replyTo, delivered = true, attachment = attachment, albumId = albumOf(m.albumId), albumCount = albumCountOf(m))
                if (store.addMessage(message)) {
                    heardTyping(group.id, null)
                    onGroupMessage(message, group)
                    fetchFile(device, message)
                }
            }
            is PeerEvent.GroupRead -> store.group(event.chatId)?.takeIf { it.has(device.id) }?.let { store.markRead(it.id, device.id, event.upTo) }
            is PeerEvent.GroupTyping -> store.group(event.chatId)?.takeIf { it.has(self.id) && it.has(device.id) }
                ?.let { heardTyping(it.id, if (event.typing) Typist(who = device.name, recording = event.recording == true) else null) }
            // Only a device itself leaves; from then on it hears nothing more of the group.
            is PeerEvent.GroupLeave -> store.group(event.groupId)
                ?.let { Groups.leave(it, device.id, minOf(event.at, System.currentTimeMillis())) }
                ?.let(store::saveGroup)
            // Only signed by the group's proven creator, about another member, from any member passing it on: that member
            // is out, as if they'd left. It goes on to every other member this phone reaches, so it gets to those not
            // paired with the creator; heard again, the member is already out and it stops. When it's this phone, the
            // chat goes read only and nothing more of the group is taken (everything else needs it in).
            is PeerEvent.GroupRemove -> {
                val group = group(event.groupId)?.takeIf { it.has(device.id) } ?: return
                val out = Groups.removeSigned(group, event, System.currentTimeMillis()) ?: return
                val passOn = Groups.audience(group, self.id, store::byId).filter { it.id != device.id }
                if (event.member == self.id) store.setSetting(REMOVED_BY + out.id, out.createdBy) else removedLine(out, event.member)
                saveGroup(out)
                toMembers(out.id, passOn, event)
            }
            is PeerEvent.Batch -> {}
        }
    }

    // ---------- Groups ----------

    /**
     * Groups of paired devices, kept by their members with no laptop in the middle (see [Groups]). Everything about a
     * group goes over the paired channel this phone has with each member, sealed for that member alone, so it's
     * end-to-end encrypted between the two; a member this phone isn't paired with doesn't hear from it at all.
     */
    private fun toMembers(groupId: String, devices: List<PairedDevice>, event: PeerEvent, messageId: String? = null) {
        for (d in devices) {
            // One that refused groups before (an older LANDrop since updated, say) gets the group first, so it knows it.
            if (store.setting("no_groups:${d.id}") != null) group(groupId)?.let { tell(d.id, PeerEvent.Group(it.toWire())) }
            tell(d.id, event, messageId)
        }
    }

    /** Whether a device took a group's news, or refused it (a laptop, or an older LANDrop): the group says who can't join. */
    private fun canDoGroups(id: String, can: Boolean) {
        val noted = store.setting("no_groups:$id") != null
        if (can && noted) store.clearSetting("no_groups:$id") else if (!can && !noted) store.setSetting("no_groups:$id", "1")
    }

    /** A paired device refused a group's news: a laptop, or a phone on an older LANDrop. */
    fun cantDoGroups(id: String) = store.setting("no_groups:$id") != null

    /**
     * A paired device answered as itself: a laptop updated to one that can be put in groups says so, and stops being
     * greyed out. One that doesn't say so (an older laptop) stays as it was, refusing until it's updated.
     */
    fun heardHealth(id: String, health: Health) {
        if (health.groups == true && store.byId(id) != null) canDoGroups(id, true)
        // Whether it plays streams, as it says now: one that stops saying so (a reinstall, say) gets copies again.
        if (store.byId(id) != null) {
            val noted = store.setting("streams:$id") != null
            if (health.streams == true && !noted) store.setSetting("streams:$id", "1") else if (health.streams != true && noted) store.clearSetting("streams:$id")
            val calls = store.setting("calls:$id") != null
            if (health.calls == true && !calls) store.setSetting("calls:$id", "1") else if (health.calls != true && calls) store.clearSetting("calls:$id")
        }
    }

    /** Each member this phone reaches in a group, with how far they read it: for a message's info. */
    fun groupReaders(groupId: String): List<Pair<PairedDevice, Long>> =
        audience(groupId).filter { !cantDoGroups(it.id) }.map { it to store.readUpTo(groupId, it.id) }

    /** How far every member this phone reaches read a group: its own messages' ticks turn when all of them have. */
    fun groupReadUpTo(groupId: String): Long =
        audience(groupId).filter { !cantDoGroups(it.id) }.minOfOrNull { store.readUpTo(groupId, it.id) } ?: 0L

    /**
     * A new group of this phone and `members`, told to each of them; its id, to open it at once. The id is made from
     * this phone's key, so every member can check who made it and take its removals.
     */
    fun createGroup(name: String, icon: String?, members: List<PairedDevice>): String {
        val (id, salt) = Groups.newId(self.publicKey)
        scope.launch {
            val now = System.currentTimeMillis()
            val ids = (listOf(self.id) + members.filter { !it.unpaired }.map { it.id }).distinct().take(Groups.MAX_MEMBERS)
            val names = members.associate { it.id to it.name } + (self.id to selfName())
            val group = Group(
                id, name.trim().take(Groups.MAX_NAME).ifEmpty { "New group" }, icon, self.id, now, now, ids, names.filterKeys { it in ids },
                creatorKey = self.publicKey, creatorSalt = salt, addedAt = ids.associateWith { now },
            )
            saveGroup(group)
            toMembers(id, Groups.audience(group, self.id, store::byId), PeerEvent.Group(group.toWire(), added = ids))
        }
        return id
    }

    /** Any member renames a group or gives it a new icon; every member it reaches hears. */
    fun updateGroup(id: String, name: String? = null, icon: String? = null) = scope.launch {
        val group = group(id)?.takeIf { it.has(self.id) } ?: return@launch
        val newName = name?.trim()?.take(Groups.MAX_NAME)?.takeIf { it.isNotEmpty() } ?: group.name
        if (newName == group.name && (icon == null || icon == group.icon)) return@launch
        // Later than any change heard so far, even with this phone's clock behind, so it wins everywhere.
        val changed = group.copy(name = newName, icon = icon ?: group.icon, updatedAt = maxOf(System.currentTimeMillis(), group.updatedAt + 1))
        saveGroup(changed)
        toMembers(id, Groups.audience(changed, self.id, store::byId), PeerEvent.Group(changed.toWire()))
    }

    /** Any member adds devices. Those added see what's said from now on, not what was said before, as on the laptops. */
    fun addToGroup(id: String, devices: List<PairedDevice>) = scope.launch {
        val group = group(id)?.takeIf { it.has(self.id) } ?: return@launch
        val added = devices.filter { !it.unpaired && !group.has(it.id) }.map { it.id }.take(Groups.MAX_MEMBERS - group.members.size)
        if (added.isEmpty()) return@launch
        val at = maxOf(System.currentTimeMillis(), group.updatedAt + 1)
        val changed = group.copy(
            members = group.members + added, left = group.left - added.toSet(),
            names = group.names + devices.filter { it.id in added }.associate { it.id to it.name } + (self.id to selfName()),
            updatedAt = at,
            // When they joined: a removal of theirs signed before then is an old one replayed.
            addedAt = group.addedAt + added.associateWith { at },
        )
        saveGroup(changed)
        toMembers(id, Groups.audience(changed, self.id, store::byId), PeerEvent.Group(changed.toWire(), added = added))
    }

    /**
     * This phone leaves a group: the others hear, and nothing more goes either way. What was said stays here, read
     * only, until it's deleted (deleteLeftGroup). It's remembered as left, so it only comes back if someone adds it again.
     */
    fun leaveGroup(id: String) = scope.launch {
        val group = group(id)?.takeIf { it.has(self.id) } ?: return@launch
        val now = System.currentTimeMillis()
        toMembers(id, Groups.audience(group, self.id, store::byId), PeerEvent.GroupLeave(id, now))
        Groups.leave(group, self.id, now)?.let(::saveGroup)
        store.setList(DELETED_GROUPS, store.list(DELETED_GROUPS) - id)
    }

    /**
     * This phone, the group's creator, removes a member: every member it reaches hears, the removed one too, before
     * it's taken out here, and from then on nothing more goes to it. Only the creator can, signing it with its key;
     * in a group made before ids came from the creator's key ([canRemoveFrom] false) nobody can.
     */
    fun removeFromGroup(id: String, member: String) = scope.launch {
        val group = group(id)?.takeIf { it.has(self.id) } ?: return@launch
        val salt = group.creatorSalt?.takeIf { group.creatorKey == self.publicKey } ?: return@launch
        // Later than when they last joined and any change heard, even with this phone's clock behind, or it's refused.
        val at = maxOf(System.currentTimeMillis(), (group.addedAt[member] ?: 0L) + 1, group.updatedAt + 1)
        val out = Groups.remove(group, self.id, member, at) ?: return@launch
        val sig = PairCrypto.signGroupRemoval(self, id, member, at)
        toMembers(id, Groups.audience(group, self.id, store::byId), PeerEvent.GroupRemove(id, member, at, sig, self.publicKey, salt))
        saveGroup(out)
        removedLine(out, member)
    }

    /** Whether this phone can remove members from a group: it made it, with an id made from its key. */
    fun canRemoveFrom(groupId: String): Boolean = group(groupId)?.let { it.createdBy == self.id && it.creatorKey == self.publicKey && it.has(self.id) } == true

    /** "<creator> removed <name>" among a group's messages, by the names they have now ("You" for this phone). */
    private fun removedLine(group: Group, member: String) {
        val name = { id: String -> if (id == self.id) "You" else Groups.nameOf(group, id, store::byId) }
        store.chatEvent("group-removed:${group.id}:$member:${group.left[member]}", group.id, "$GROUP_REMOVED\n${name(group.createdBy)}\n${name(member)}")
    }

    /** A group as kept here, with what proves who made it and when each member joined (kept as settings beside it). */
    private fun group(id: String): Group? = store.group(id)?.let { g ->
        val proof = store.setting(GROUP_PROOF + id)?.split(' ')?.takeIf { it.size == 2 }
        val added = store.setting(GROUP_ADDED + id)?.split(';')
            ?.mapNotNull { e -> e.split('=').takeIf { it.size == 2 }?.let { (m, at) -> at.toLongOrNull()?.let { m to it } } }?.toMap().orEmpty()
        g.copy(creatorKey = proof?.get(0), creatorSalt = proof?.get(1), addedAt = added)
    }

    private fun saveGroup(g: Group) {
        store.saveGroup(g)
        val proof = if (g.creatorKey != null && g.creatorSalt != null) "${g.creatorKey} ${g.creatorSalt}" else null
        if (proof != null && store.setting(GROUP_PROOF + g.id) != proof) store.setSetting(GROUP_PROOF + g.id, proof)
        val added = g.addedAt.entries.joinToString(";") { "${it.key}=${it.value}" }
        if (added.isNotEmpty() && store.setting(GROUP_ADDED + g.id) != added) store.setSetting(GROUP_ADDED + g.id, added)
    }

    /** Who removed this phone from a group it's no longer in, by name; null when it left by itself. */
    fun removedBy(groupId: String): String? {
        val group = store.group(groupId)?.takeIf { !it.has(self.id) } ?: return null
        return store.setting(REMOVED_BY + groupId)?.let { Groups.nameOf(group, it, store::byId) }
    }

    /** A group this phone left, deleted from it: its messages and files go, and it's off the chat list. */
    fun deleteLeftGroup(id: String) = scope.launch {
        if (store.group(id)?.has(self.id) != false) return@launch
        store.clearChat(id)
        store.clearChatEvents(id)
        store.clearSetting(REMOVED_BY + id)
        store.setList("pinned_chats", store.list("pinned_chats") - id)
        store.setList(DELETED_GROUPS, store.list(DELETED_GROUPS) + id)
    }

    companion object {
        /** Groups this phone left and then deleted: no longer listed. */
        const val DELETED_GROUPS = "deleted_groups"
        /** Who removed this phone from a group, by group id: their device id. */
        private const val REMOVED_BY = "group_removed_by:"
        /** A group's proof of who made it, by group id: "<creator key> <salt>" (Group.creatorKey). */
        private const val GROUP_PROOF = "group_proof:"
        /** When a group's members last joined, by group id: "<device id>=<at>;…" (Group.addedAt). */
        private const val GROUP_ADDED = "group_added:"
        /** A group chat's note that its creator removed someone: this, the creator's name and the member's, a line each. */
        const val GROUP_REMOVED = "group-removed"
        private const val TO_HEADER = "x-landrop-to"
        private const val MAX_CLOCK_SKEW_MS = 2 * 60 * 1000L
        private const val RETRY_MS = 15_000L
        private const val IDLE_RETRY_MS = 120_000L
        private const val SEND_TIMEOUT_MS = 10_000L
        /** Each paired device is asked where the others are at most this often, as on the laptops. */
        private const val WHERE_EVERY_MS = 15_000L
        /** One that keeps coming and going is asked which streams it shares at most this often. */
        private const val STREAMS_EVERY_MS = 30_000L
        private const val STREAMS_TIMEOUT_MS = 30_000L
        /** The laptops' MAX_STREAMS_ASKED. */
        private const val MAX_STREAMS_ASKED = 100_000
        private const val WHERE_TIMEOUT_MS = 5_000L
        private const val MAX_WHERE_ASKED = 20
        private const val TYPING_TIMEOUT_MS = 3_000L
        private const val CALL_TRIES = 3
        private const val CALL_RETRY_MS = 800L
        /** How long "typing…" shows after the last word of it, as on the laptops. */
        private const val TYPING_SHOWS_MS = 6_000L
        /** How long after the last of a batch of streams stopped or shared again its notice goes, as one; as on the laptops. */
        private const val STREAM_NEWS_MS = 1_500L
        const val MAX_LIVE_DRAFT = 300
        /** A history goes in parts of at most this many messages and about this many bytes, as on the laptops. */
        private const val HISTORY_BATCH = 200
        /** The laptops' MAX_HISTORY_HAVE: how many messages a history request can say it has. */
        private const val MAX_HISTORY_HAVE = 150_000
        /** The laptops' HISTORY_PAGE and HISTORY_PAGE_BYTES: at most this many in a page of a history, and about this much. */
        private const val HISTORY_PAGE = 10_000
        private const val HISTORY_PAGE_BYTES = 4 * 1024 * 1024
        /** How long an allowed history stays readable page by page after its last page was read. */
        private const val HISTORY_GRANT_MS = 60 * 60_000L
        private val HISTORY_CURSOR = Regex("^(start|\\d+\\.\\d+)$")
        /** A link that closed while both are here is opened again after this long. */
        private const val LINK_AGAIN_MS = 3_000L
        private const val HISTORY_BATCH_BYTES = 512 * 1024
        private val UUID_PATTERN = Regex("^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")
        /** The pick a message from another device says it was sent in; a malformed one is dropped, not the message. */
        private fun albumOf(id: String?) = id?.takeIf(UUID_PATTERN::matches)
        /** The laptops' MAX_ALBUM: the most files one album says it holds. */
        private const val MAX_ALBUM = 100_000
        /** How many its album holds, as its sender said: dropped when it's out of range, as the laptops do. */
        private fun albumCountOf(m: PeerMessage) = m.albumCount?.takeIf { albumOf(m.albumId) != null && it in 2..MAX_ALBUM && (m.albumIndex ?: -1) in 0 until it }
        private fun count(n: Int) = if (n == 1) "1 message" else "${"%,d".format(n)} messages"
        /** The laptops' MAX_FOLDER_UPLOAD_BYTES: the most a file may be. */
        const val MAX_FILE_BYTES = 2L * 1024 * 1024 * 1024
        /** The most a streamed file may be: it's never copied, so far more than MAX_FILE_BYTES. */
        const val MAX_STREAM_BYTES = 1L shl 40
        private val SHA256 = Regex("^[0-9a-f]{64}$")
        /** The laptops' MAX_FILE_NAME_LENGTH, kept by cutting the name rather than its extension. */
        private fun shortName(name: String): String {
            if (name.length <= 255) return name
            val ext = name.substringAfterLast('.', "").takeIf { it.length in 1..16 }?.let { ".$it" }.orEmpty()
            return name.take(255 - ext.length) + ext
        }
    }
}

/** A photo or video: what gets a small preview, drawn until the file itself is here. */
fun isMedia(mime: String) = mime.startsWith("image/") || mime.startsWith("video/")

/** The largest picture a paired device may ask for: a tall photo in a laptop's bubble (protocol BUBBLE_THUMB_STEPS). */
const val MAX_THUMB_PX = 1440

/**
 * Settings → Chats → Send files as ("copy", the default, or "stream"): what the picked tray's Copy/Stream switch starts on,
 * and how every file goes when the switch is hidden. Before this setting it held the last Copy or Stream picked in the tray.
 */
const val SEND_WAY_SETTING = "send_way"

/** Settings → Chats → Show the Copy/Stream switch: on (the default), the picked tray has it; off, files go as Send files as. */
const val SEND_WAY_SWITCH_SETTING = "send_way_switch"

/** How many pieces are asked for at once while streaming: 2 MB. */
const val STREAM_BATCH = 32L

/** Files fetched from paired devices at once. */
const val FILES_AT_ONCE = 3
/** A streamed photo bigger than this isn't read whole just to make its preview. */
/** An album's first tiles as drawn in the chat, which go first and take their previews along. */
const val COVERS = 4

const val MAX_PREVIEWED_PHOTO_BYTES = 40L * 1024 * 1024

/** What a streamed file's pieces are sealed under: its own, so none can pass for another file's. */
fun streamLabel(id: String) = "landrop-stream:$id"
fun thumbLabel(id: String) = "landrop-thumb:$id"

/**
 * Whether a streamed file that couldn't be opened where it was picked is gone for good (deleted, moved, or its read
 * permission given back), which tells the other side it's stopped. The other side blurs it then and won't ask again,
 * while this phone still shows it shared: so any other failure (the provider busy, a moment's I/O trouble) only says to
 * try again.
 */
fun unreadableForGood(e: Throwable?): Boolean = e == null || e is java.io.FileNotFoundException || e is SecurityException

/** How long one of this phone's own may wait before it offers Send again: retries go on, but it's likely stuck. */
const val STUCK_AFTER_MS = 60_000L

/**
 * One of this phone's own still waiting for over a minute, with no send under way for it right now, gets Send again.
 * Not one that's delivered, one a device refused (it has its own Send again), or one that's being sent this moment.
 */
fun stuckWaiting(createdAt: Long, now: Long, delivered: Boolean, refused: Boolean, sendingNow: Boolean) =
    !delivered && !refused && !sendingNow && now - createdAt > STUCK_AFTER_MS

/**
 * Messages a send is under way for right now, counted: one message can be going to several devices at once (a group),
 * and its clock keeps turning until the last of those attempts ends. [ids] changes only when one starts or stops.
 */
class InFlight {
    private val counts = HashMap<String, Int>()
    private val _ids = MutableStateFlow<Set<String>>(emptySet())
    val ids: StateFlow<Set<String>> = _ids

    @Synchronized fun start(ids: Collection<String>) {
        if (ids.isEmpty()) return
        for (id in ids) counts[id] = (counts[id] ?: 0) + 1
        _ids.value = counts.keys.toSet()
    }

    @Synchronized fun end(ids: Collection<String>) {
        if (ids.isEmpty()) return
        for (id in ids) { val n = (counts[id] ?: continue) - 1; if (n > 0) counts[id] = n else counts.remove(id) }
        _ids.value = counts.keys.toSet()
    }
}
