package io.github.engineerdilnawaz.landrop.core

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.withPermit
import kotlin.coroutines.coroutineContext
import io.github.engineerdilnawaz.landrop.crypto.PairCrypto
import kotlinx.serialization.Serializable
import java.util.UUID

/** The Wi-Fi Lounge's chat id, the same one the laptops keep it under. */
const val LOUNGE_CHAT_ID = "group"

/** What the Lounge is called wherever it's shown. */
const val LOUNGE_NAME = "Wi-Fi Lounge"

/**
 * Settings → Chats → Wi-Fi Lounge. Off until turned on: anyone on the Wi-Fi can read and write in the Lounge, so a phone
 * only takes part once its person chooses to.
 */
const val LOUNGE_SETTING = "lounge"

/** Whether the Wi-Fi Lounge is on for this phone. Off, it's as if this phone had no Lounge: nothing in, out or shown. */
fun Store.loungeOn(): Boolean = switch(LOUNGE_SETTING, false)

/** The network id the Lounge tags messages with on a hotspot this phone gives out. */
const val LOUNGE_HOTSPOT = "hotspot"

/** A Wi-Fi's filter chip in the Lounge: its name when Android told it, else its router's address. */
fun loungeNetworkLabel(network: String, name: String?): String = when {
    network == LOUNGE_HOTSPOT -> "Your hotspot"
    !name.isNullOrBlank() -> name
    else -> "Wi-Fi ${network.substringBefore('/')}"
}

/** The Lounge filter's saved value for All, chosen on purpose; unset means the Wi-Fi this phone is on. */
const val LOUNGE_ALL_NETWORKS = "all"

/**
 * Which Wi-Fi's messages the Lounge shows: the one picked, else the one this phone is on, else All (null) — also once the
 * picked one has no messages left here. A pick lasts while the phone stays on the Wi-Fi it was made on ([pickedOn]):
 * on another one the Lounge is that Wi-Fi's again, as on a laptop, or what's said would wait for the old Wi-Fi and
 * what others say here would go unseen. Off Wi-Fi (`here` null) the pick holds.
 */
fun loungeFilter(saved: String?, networks: Collection<String>, here: String?, pickedOn: String? = null): String? = when {
    saved != null && here != null && pickedOn != here -> here.takeIf { it in networks }
    saved == LOUNGE_ALL_NETWORKS -> null
    saved != null && saved in networks -> saved
    else -> here?.takeIf { it in networks }
}

/** How far back a LANDrop catches up on the Lounge when it finds another, as the laptops' LOUNGE_CATCH_UP_MS. */
private const val CATCH_UP_MS = 7 * 86_400_000L

/** How long after saying it a sender may still delete a Lounge message for everyone, as the laptops' DELETE_FOR_EVERYONE_MS. */
const val DELETE_FOR_EVERYONE_MS = 2 * 24 * 60 * 60 * 1000L
/** What a Lounge message deleted for everyone says on the wire, for LANDrops from before deleting for everyone. */
const val LOUNGE_DELETED_TEXT = "This message was deleted"

/** At most this many messages travel in one hand-over or catch-up, as the laptops cap them. */
private const val BATCH = 200

/**
 * How long before a dropped (or refused) follow is tried again: soon at first, then longer each time it fails at
 * once, up to FOLLOW_AGAIN_MAX_MS, so one that keeps refusing doesn't wake the phone every few seconds. One that
 * stayed open a while starts again from the soonest.
 */
private const val FOLLOW_AGAIN_MS = 5_000L
private const val FOLLOW_AGAIN_MAX_MS = 120_000L

/** How long a Lounge picture asked for waits for a turn before being told to come back (503). */
private const val THUMB_WAIT_MS = 1_500L
/** Lounge pictures kept in memory for the next to ask, by total size. */
private const val THUMB_KEPT_BYTES = 16L * 1024 * 1024
private const val FOLLOW_LASTED_MS = 30_000L

/** A LANDrop heard in the Lounge within this long isn't said to have joined again: a reconnect or Wi-Fi blip isn't news. */
private const val JOINED_AGAIN_AFTER_MS = 30 * 60_000L
/** Those heard this soon after the phone's LANDrop starts were already here, not joining. */
private const val JOINED_SETTLE_MS = 10_000L

/** A voice note is fetched as soon as its card arrives, like a message: small audio, as on the laptops. */
const val LOUNGE_AUDIO_AT_ONCE_BYTES = 10L * 1024 * 1024
fun fetchedAtOnce(f: LoungeFile) = f.mimeType.startsWith("audio/") && f.size <= LOUNGE_AUDIO_AT_ONCE_BYTES

/**
 * A file shared in the Lounge, as its card travels: the laptops' LoungeFileSchema. Only the card — the bytes stay on
 * the LANDrop that holds them (`holder`, its id), and each fetches them when someone there asks. Where to reach the
 * holder is never taken from the card, only from the LANDrops heard here.
 */
@Serializable
data class LoungeFile(
    val name: String,
    val size: Long,
    val mimeType: String,
    val holder: String,
    val sha256: String? = null,
    val expiresAt: Long? = null,
    /** A photo's or video's small preview, a JPEG data URL; only drawn as a picture, and only this shape is kept. */
    val thumb: String? = null,
)

/** The longest preview a card may carry, as on the laptops, and its only shape. */
const val MAX_THUMB_LENGTH = 16_000
private val THUMB = Regex("^data:image/jpeg;base64,[A-Za-z0-9+/]+={0,2}$")
/** A streamed file's preview, phone to phone: larger and sharper, as it stands in for the file until it's played. */
const val MAX_STREAM_THUMB_LENGTH = 120_000
fun validThumb(t: String?, max: Int = MAX_THUMB_LENGTH) = t?.takeIf { it.length <= max && THUMB.matches(it) }

/**
 * A Wi-Fi Lounge message as LANDrops pass it to one another: the laptops' LoungeMessageSchema. Words, or a file's
 * card. Never sealed — anyone on the Wi-Fi can read the Lounge. Signed (`key`, `sig`) by LANDrops from 0.2.23 on, over
 * [signedFields] (not the sender's name or a reply's quote): only its signer may change or delete it afterwards. A
 * sender's name is still only what it says it is; an unsigned card is an older LANDrop's.
 */
@Serializable
data class LoungeMessage(
    val id: String,
    val senderId: String,
    val senderName: String,
    val createdAt: Long,
    val text: String? = null,
    val replyTo: ReplyTo? = null,
    /** Its sender changed the text, last at this time: a LANDrop that has it takes the newer words. */
    val editedAt: Long? = null,
    val file: LoungeFile? = null,
    /** Its sender stopped sharing the file: a LANDrop that hasn't fetched it yet won't. */
    val stopped: Boolean? = null,
    /** Its sender deleted it for everyone, at `editedAt`; `text` is then LOUNGE_DELETED_TEXT, for older LANDrops. */
    val deleted: Boolean? = null,
    /** The signer's public key (uncompressed P-256, base64url); its id is deviceIdOf(key). */
    val key: String? = null,
    /** ECDSA P-256 SHA-256 over [signedFields], r‖s, base64url. */
    val sig: String? = null,
) {
    /** What the signature covers, in this order, exactly as the laptops' loungeSignedBytes. Numbers in decimal, true as "1". */
    fun signedFields(): List<String?> = listOf(
        "landrop-lounge-v1", id, senderId, createdAt.toString(), text,
        file?.name, file?.size?.toString(), file?.mimeType, file?.sha256, file?.holder, file?.expiresAt?.toString(), file?.thumb,
        replyTo?.id, editedAt?.toString(), if (stopped == true) "1" else null, if (deleted == true) "1" else null,
    )

    /** This card signed by `identity`, anything signed before replaced. */
    fun signedBy(identity: PairCrypto.Identity): LoungeMessage =
        copy(key = identity.publicKey, sig = PairCrypto.signLounge(identity, PairCrypto.loungeSignedBytes(signedFields())))
}

/** loungeSigner's answer for a card that's half signed or whose signature doesn't check. */
const val LOUNGE_BAD_SIGNATURE = ""

/** Who signed a Lounge card: their id; null when it isn't signed; LOUNGE_BAD_SIGNATURE when it's forged or half signed. */
fun loungeSigner(m: LoungeMessage): String? {
    if (m.key == null && m.sig == null) return null
    val key = m.key ?: return LOUNGE_BAD_SIGNATURE
    val sig = m.sig ?: return LOUNGE_BAD_SIGNATURE
    if (!PairCrypto.loungeSignatureValid(key, PairCrypto.loungeSignedBytes(m.signedFields()), sig)) return LOUNGE_BAD_SIGNATURE
    return PairCrypto.deviceIdOf(key)
}

/**
 * Whether a Lounge card may be kept: the laptops' loungeCardAllowed (chat.ts), the same rule. `signer` is loungeSigner's
 * answer; `kept` whether a copy is already here and `keptSigner` who signed it (null: nobody, an older LANDrop's);
 * `senderSelfSigned` whether its sender already signed one of their own here with their own key.
 * - A signature that doesn't check: refused.
 * - Signed by a key that isn't the sender's, for a sender known here to sign for themselves: refused. A laptop signing
 *   for its browser guests is allowed.
 * - Already here and signed: any change or deletion only from that same signer.
 * - Already here unsigned: changed as before (same senderId), never deleted for everyone.
 * - Not here: kept; a deletion only when signed, and then remembered so the message can't turn up later.
 */
fun loungeCardAllowed(m: LoungeMessage, signer: String?, kept: Boolean, keptSigner: String?, senderSelfSigned: Boolean): Boolean {
    if (signer == LOUNGE_BAD_SIGNATURE) return false
    if (signer != null && signer != m.senderId && senderSelfSigned) return false
    if (!kept) return m.deleted != true || signer != null
    if (keptSigner != null) return signer == keptSigner
    return m.deleted != true
}

/**
 * Lounge messages said on the LANDrop sending them, or kept there (a catch-up answer), and reactions to Lounge messages
 * ([LoungeReaction]), which go the same way: handed to every LANDrop here, and in a catch-up for the messages it gives.
 * Older LANDrops ignore `reactions` (unknown keys are dropped), so a body of reactions alone is nothing to them.
 */
@Serializable data class LoungeMessages(val messages: List<LoungeMessage>, val reactions: List<LoungeReaction>? = null)

/**
 * A reaction in the Lounge: `by` is the reacting LANDrop's id (its senderId there), `emoji` one emoji or null when they
 * took theirs back, `at` their time (the newest wins). Like who saw what, not signed: anyone on the Wi-Fi can read the
 * Lounge, and a reaction claiming to be this phone is refused.
 */
@OptIn(kotlinx.serialization.ExperimentalSerializationApi::class)
@Serializable data class LoungeReaction(
    val messageId: String,
    val by: String,
    @kotlinx.serialization.EncodeDefault(kotlinx.serialization.EncodeDefault.Mode.ALWAYS)
    val emoji: kotlinx.serialization.json.JsonElement = kotlinx.serialization.json.JsonNull,
    val at: Long,
)

/**
 * Who has seen which Lounge messages, as LANDrops tell one another: the laptops' LoungeSeenSchema. Only ever the Lounge,
 * which anyone on the Wi-Fi can read; never a private chat. Not signed: a viewer's name is only what it says it is.
 */
@Serializable data class LoungeSeenNote(val messageId: String, val viewerId: String, val viewerName: String, val at: Long)
@Serializable data class LoungeSeen(val seen: List<LoungeSeenNote>)

/** How long the Lounge gathers what came on screen before saying it was seen, so scrolling sends one note, not dozens. */
private const val SEEN_GATHER_MS = 1_500L

/**
 * The Wi-Fi Lounge on this phone: a public channel between the LANDrops on this Wi-Fi, which belongs to none of them.
 * Each keeps its own copy and hands what's said to the others it has heard; deleting is for the one deleting only.
 * A file goes as its card: its bytes stay with its sender and come to whoever asks, as between laptops.
 */
class Lounge(
    private val context: android.content.Context,
    private val store: Store,
    private val scope: CoroutineScope,
    private val selfName: () -> String,
    /** The LANDrops heard on this Wi-Fi now; each keeps the Lounge too. */
    private val peers: () -> Collection<Seen>,
    private val onMessage: (Message) -> Unit,
    /** How far a file being fetched has come, or null when it stops: the chat draws it. */
    private val moved: (String, Float?) -> Unit,
    /** A file kept on another LANDrop was stopped by its sender: what's been read of it, and its preview, go. */
    private val onRevoked: (String) -> Unit = {},
    /** A file asked for with a tap started coming, under a title for its notification (see Transfers). */
    private val onTransfer: (Collection<String>, String) -> Unit = { _, _ -> },
    /** Someone reacted (not took it back) to one of this phone's own Lounge messages: who, and with what. */
    private val onReaction: (Message, String, String) -> Unit = { _, _, _ -> },
) {
    /**
     * Says `text` in the Lounge of `network` (the Wi-Fi this phone is on when not given): it's kept here, then handed to
     * every LANDrop heard on this Wi-Fi. Said for a Wi-Fi this phone isn't on (or while on none), it waits here with a
     * clock and goes by itself the moment this phone is back there.
     */
    fun say(text: String, replyToId: String? = null, at: Long = System.currentTimeMillis(), network: String? = null) = scope.launch {
        if (!store.loungeOn()) return@launch
        val words = text.trim().take(MAX_TEXT_LENGTH)
        if (words.isEmpty()) return@launch
        val here = store.loungeNetwork()
        val to = network ?: here ?: return@launch
        val original = replyToId?.let(store::message)?.takeIf { it.chatId == LOUNGE_CHAT_ID }
        val replyTo = original?.let { ReplyTo(it.id, it.senderId, whoWrote(it), it.text.orEmpty().take(200)) }
        val message = Message(
            id = UUID.randomUUID().toString(), chatId = LOUNGE_CHAT_ID, senderId = "self", senderName = selfName(),
            createdAt = at, text = words, replyTo = replyTo, delivered = to == here, network = to,
        )
        store.addMessage(message)
        // This phone's own long-term id travels with it, signed by its key, so the others can tell its messages apart
        // and refuse fakes, and only this phone can change or delete them.
        if (message.delivered) hand(LoungeMessage(message.id, store.identity.id, message.senderName, message.createdAt, words, replyTo).signedBy(store.identity))
    }

    /**
     * This phone's own Lounge messages that waited for this Wi-Fi go now, as they are (edited or deleted since), to every
     * LANDrop heard here; each counts as sent once handed.
     */
    private fun sendWaiting() = scope.launch(kotlinx.coroutines.Dispatchers.IO) {
        val here = store.loungeNetwork() ?: return@launch
        for (m in store.messagesWhere(LOUNGE_CHAT_ID, "sender_id = 'self' AND delivered = 0 AND lounge_network = ?", here)) {
            // Deleted before it went: nobody ever had it, so there's nothing to tell.
            if (!m.deleted) card(m)?.let(::hand)
            store.markDelivered(m.id)
        }
    }

    /** New words for one of this phone's own Lounge messages: here, then on every LANDrop heard on this Wi-Fi. */
    fun edit(messageId: String, text: String) = scope.launch {
        if (!store.loungeOn()) return@launch
        val words = text.trim().take(MAX_TEXT_LENGTH)
        val m = store.message(messageId)?.takeIf { it.chatId == LOUNGE_CHAT_ID && it.senderId == "self" && it.text != null } ?: return@launch
        if (words.isEmpty() || words == m.text) return@launch
        val at = System.currentTimeMillis()
        store.editMessage(m.id, words, at)
        // Still waiting for its Wi-Fi: it goes as it is now when it goes, and never here.
        if (m.delivered) hand(LoungeMessage(m.id, store.identity.id, whoWrote(m), m.createdAt, words, m.replyTo, at).signedBy(store.identity))
    }

    /**
     * Deletes one of this phone's own Lounge messages for everyone: emptied here, its file gone, and a deletion signed by
     * this phone handed to every LANDrop heard on this Wi-Fi, and to any that catches up later. Only for
     * DELETE_FOR_EVERYONE_MS after sending, as the screen offers it.
     */
    fun deleteForEveryone(messageId: String) = scope.launch {
        if (!store.loungeOn()) return@launch
        val m = store.message(messageId)?.takeIf { it.chatId == LOUNGE_CHAT_ID && it.senderId == "self" && !it.deleted } ?: return@launch
        if (System.currentTimeMillis() - m.createdAt > DELETE_FOR_EVERYONE_MS) return@launch
        val at = System.currentTimeMillis()
        pulls.remove(m.id)?.cancel()
        store.deleteMessage(m.id, at)
        if (m.delivered) card(m.copy(text = null, replyTo = null, attachment = null, deleted = true, editedAt = at))?.let(::hand)
    }

    /**
     * This phone's person reacted to a Lounge message (`emoji`), or took theirs back (null): kept here, then handed to
     * every LANDrop heard on this Wi-Fi, as a message is. Not on one deleted for everyone.
     */
    fun react(messageId: String, emoji: String?) = scope.launch {
        if (!store.loungeOn()) return@launch
        if (emoji != null && !validReactionEmoji(emoji)) return@launch
        val m = store.message(messageId)?.takeIf { it.chatId == LOUNGE_CHAT_ID && !it.deleted } ?: return@launch
        val at = System.currentTimeMillis()
        if (!store.react(m.id, "self", emoji, at)) return@launch
        // One of this phone's own still waiting for its Wi-Fi: nobody else has it to react to.
        if (m.senderId == "self" && !m.delivered) return@launch
        val body = wire.encodeToString(LoungeMessages.serializer(), LoungeMessages(emptyList(), listOf(LoungeReaction(m.id, store.identity.id, reactionJson(emoji), at))))
        for (peer in peers()) scope.launch { runCatching { Net.post<Unit>(peer.url, Routes.LOUNGE, body, null, 5_000) } }
    }

    /**
     * Reactions another LANDrop handed over, or gave with a catch-up: each kept if it's about a Lounge message here
     * (not deleted) and newer than what's kept for its sender. One claiming to be this phone is refused.
     */
    fun heardReactions(reactions: List<LoungeReaction>?) {
        if (reactions.isNullOrEmpty() || !store.loungeOn()) return
        val now = System.currentTimeMillis()
        for (r in reactions.take(BATCH)) {
            if (r.by.isEmpty() || r.by.length > 64 || r.by == store.identity.id || r.by == "self" || r.messageId.length > 64) continue
            val emoji = reactionOf(r.emoji)
            if (emoji != null && !validReactionEmoji(emoji)) continue
            val m = store.message(r.messageId)?.takeIf { it.chatId == LOUNGE_CHAT_ID && !it.deleted } ?: continue
            // A clock far ahead can't pin a reaction past every later change of mind.
            if (store.react(m.id, r.by, emoji, minOf(r.at, now + 86_400_000L)) && emoji != null && m.senderId == "self") {
                onReaction(m, store.loungeName(r.by) ?: "Someone", emoji)
            }
        }
    }

    /** A reply's quote carries the name others see, never "You". */
    private fun whoWrote(m: Message) = if (m.senderId == "self") selfName() else m.senderName

    /** Hands a message to every LANDrop heard on this Wi-Fi; one that isn't there any more simply misses it. */
    private fun hand(m: LoungeMessage) {
        val body = wire.encodeToString(LoungeMessages.serializer(), LoungeMessages(listOf(m)))
        for (peer in peers()) {
            scope.launch { runCatching { Net.post<Unit>(peer.url, Routes.LOUNGE, body, null, 5_000) } }
        }
    }

    /**
     * Keeps what another LANDrop handed over or had kept, each once. One claiming to come from this phone is
     * refused: only this phone speaks for itself.
     */
    fun receive(messages: List<LoungeMessage>) {
        // Off on this phone: what's handed over is dropped unread, as if this phone had no Lounge.
        if (!store.loungeOn()) return
        for (m in messages.take(BATCH)) {
            if (m.senderId == store.identity.id || m.senderId.isEmpty() || m.senderId.length > 64) continue
            // Deleted here by this phone's person: it stays gone, whoever hands it over again.
            if (store.loungeForgotten(m.id)) continue
            val kept = store.message(m.id)
            // An id taken outside the Lounge is never the Lounge's to change.
            if (kept != null && kept.chatId != LOUNGE_CHAT_ID) continue
            // Signed: kept only if the signature checks, and only its signer may change or delete it later.
            val signer = loungeSigner(m)
            if (!loungeCardAllowed(m, signer, kept != null, kept?.let { store.loungeSigned(it.id)?.first }, store.loungeSelfSigned(m.senderId))) continue
            // A preview the laptops wouldn't take can't be passed on as signed: refused, as they refuse it.
            if (signer != null && m.file?.thumb?.let { validThumb(it) == null } == true) continue
            val signed = { id: String ->
                // The card as signed goes on as it is. Its name (not signed) as kept here, and only true or nothing for
                // the flags, as the laptops take them.
                val card = m.copy(senderName = m.senderName.trim().take(64), stopped = m.stopped?.takeIf { it }, deleted = m.deleted?.takeIf { it })
                if (signer != null) store.setLoungeSigned(id, signer, wire.encodeToString(LoungeMessage.serializer(), card))
            }
            if (m.deleted == true) { receiveDeleted(m, kept)?.let(signed); continue }
            if (m.file != null) { if (receiveFile(m, m.file)) signed(m.id); continue }
            val text = m.text?.trim().orEmpty()
            val name = m.senderName.trim().take(64)
            if (text.isEmpty() || text.length > MAX_TEXT_LENGTH || name.isEmpty() || m.id.isEmpty() || m.id.length > 64) continue
            val editedAt = m.editedAt?.let { minOf(it, System.currentTimeMillis()) }
            if (kept != null) {
                // Already here: newer words from the same sender replace the old ones. Anyone else's say is ignored.
                if (editedAt != null && !kept.deleted && kept.senderId == m.senderId && (kept.editedAt ?: 0) < editedAt) {
                    store.editMessage(kept.id, text, editedAt)
                    signed(kept.id)
                }
                continue
            }
            val message = Message(
                id = m.id, chatId = LOUNGE_CHAT_ID, senderId = m.senderId, senderName = name,
                // Never in the future, whatever its clock says, so it can't sit below everything said after it.
                createdAt = minOf(m.createdAt, System.currentTimeMillis()), text = text,
                replyTo = m.replyTo, delivered = true, editedAt = editedAt,
            )
            if (store.addMessage(message)) { signed(message.id); onMessage(message) }
        }
    }

    /**
     * Its sender deleted it for everyone (allowed by loungeCardAllowed): emptied here, its file gone. One not here yet is
     * kept as deleted, so it can't turn up later. The id of what changed, or null.
     */
    private fun receiveDeleted(m: LoungeMessage, kept: Message?): String? {
        val now = System.currentTimeMillis()
        val at = minOf(m.editedAt ?: now, now)
        if (kept != null) {
            if (kept.deleted || kept.senderId != m.senderId) return null
            pulls.remove(kept.id)?.cancel()
            moved(kept.id, null)
            store.deleteMessage(kept.id, at)
            return kept.id
        }
        val name = m.senderName.trim().take(64)
        if (name.isEmpty() || m.id.isEmpty() || m.id.length > 64) return null
        val gone = Message(
            id = m.id, chatId = LOUNGE_CHAT_ID, senderId = m.senderId, senderName = name, createdAt = minOf(m.createdAt, now),
            text = null, replyTo = null, delivered = true, deleted = true, editedAt = at,
        )
        return m.id.takeIf { store.addMessage(gone) }
    }

    /**
     * The Lounge kept here since `since`, the newest 200, oldest first: for another LANDrop catching up. Files' cards
     * only for one that knows them (`files`), so an older one still gets the words. Only what was said or heard on this
     * Wi-Fi: what the Lounge said at home isn't handed to the office.
     */
    fun kept(since: Long, files: Boolean): LoungeMessages {
        // Off on this phone: it has nothing to give, and says so as a Lounge with nothing in it.
        if (!store.loungeOn()) return LoungeMessages(emptyList())
        val from = maxOf(since, System.currentTimeMillis() - CATCH_UP_MS)
        val here = store.loungeNetwork()
        // Deleted ones too, as signed deletions (card), so a LANDrop that was away hears of them.
        val messages = (if (here == null) store.messagesWhere(LOUNGE_CHAT_ID, "created_at > ? AND lounge_network IS NULL", from.toString())
            else store.messagesWhere(LOUNGE_CHAT_ID, "created_at > ? AND lounge_network = ?", from.toString(), here))
            .mapNotNull(::card)
            .filter { files || it.file == null }
            .takeLast(BATCH)
        // The reactions to what's given, as they are here; this phone's own under its id.
        val reacted = store.withReactions(store.messagesById(messages.map { it.id }))
        val reactions = reacted.flatMap { m -> m.reactions.map { LoungeReaction(m.id, if (it.by == "self") store.identity.id else it.by, reactionJson(it.emoji), it.at) } }
        return LoungeMessages(messages, reactions.takeIf { it.isNotEmpty() })
    }

    /**
     * A message as it goes to other LANDrops: its words, or its file's card once the file is all here (this phone's own
     * naming this phone as where to fetch it). Null when it can't go (yet).
     */
    private fun card(m: Message): LoungeMessage? {
        val own = m.senderId == "self"
        // Signed by another LANDrop: passed on exactly as signed, so every LANDrop can check it.
        if (!own) store.loungeSigned(m.id)?.let { (_, card) -> return runCatching { wire.decodeFromString(LoungeMessage.serializer(), card) }.getOrNull() }
        // This phone's own go signed by it; anyone else's unsigned ones go as they came.
        val sign = { c: LoungeMessage -> if (own) c.signedBy(store.identity) else c }
        val sender = if (own) store.identity.id else m.senderId
        if (m.deleted) {
            // Only a signed deletion goes: one nobody can check would be refused, or taken for words by an older LANDrop.
            val at = m.editedAt?.takeIf { own } ?: return null
            return sign(LoungeMessage(m.id, sender, whoWrote(m), m.createdAt, LOUNGE_DELETED_TEXT, editedAt = at, deleted = true))
        }
        val a = m.attachment
        if (a == null) return m.text?.takeIf { it.isNotEmpty() }?.let { sign(LoungeMessage(m.id, sender, whoWrote(m), m.createdAt, it, m.replyTo, m.editedAt)) }
        if (own && !a.ready && !a.stopped) return null
        return sign(LoungeMessage(
            m.id, sender, whoWrote(m), m.createdAt, replyTo = m.replyTo,
            file = LoungeFile(a.name, a.size, a.mimeType, a.holder ?: store.identity.id, a.sha256, a.expiresAt, a.thumb),
            stopped = if (a.stopped) true else null,
        ))
    }

    // ---------- Files ----------

    /** One of this phone's own files is all here: its card goes to every LANDrop heard on this Wi-Fi. */
    fun offer(messageId: String) = scope.launch {
        if (!store.loungeOn()) return@launch
        var m = store.message(messageId) ?: return@launch
        // A photo or video takes its small preview along, so everyone sees it before fetching it.
        val a = m.attachment
        if (a != null && a.thumb == null && a.ready && isMedia(a.mimeType)) {
            smallPreview(store.file(m.id), a.mimeType)?.let { thumb ->
                store.setAttachment(m.id, a.copy(thumb = thumb))
                m = m.copy(attachment = a.copy(thumb = thumb))
            }
        }
        card(m)?.let(::hand)
    }

    /** Its sender stops sharing their file: every LANDrop hears so, and none can fetch it from here any more. */
    fun stopSharing(messageId: String) = scope.launch {
        if (!store.loungeOn()) return@launch
        val m = store.message(messageId)?.takeIf { it.chatId == LOUNGE_CHAT_ID && it.senderId == "self" } ?: return@launch
        val a = m.attachment ?: return@launch
        store.setAttachment(m.id, a.copy(stopped = true))
        card(m.copy(attachment = a.copy(stopped = true)))?.let(::hand)
    }

    /** Its sender shares their file again, after stopping it or once it ended: until they stop it, to every LANDrop. */
    fun shareAgain(messageId: String) = scope.launch {
        if (!store.loungeOn()) return@launch
        val m = store.message(messageId)?.takeIf { it.chatId == LOUNGE_CHAT_ID && it.senderId == "self" } ?: return@launch
        val a = m.attachment?.takeIf { it.ready } ?: return@launch
        val again = a.copy(stopped = false, expiresAt = null)
        store.setAttachment(m.id, again)
        card(m.copy(attachment = again))?.let(::hand)
    }

    /**
     * A file's card from another LANDrop: kept to fetch on asking. Stopped: one not fetched yet never will be. Shared
     * again, or for longer: one not here yet can be fetched once more. True when it was taken.
     */
    private fun receiveFile(m: LoungeMessage, f: LoungeFile): Boolean {
        val kept = store.message(m.id)
        if (kept != null) {
            val a = kept.attachment ?: return false
            if (kept.senderId != m.senderId || a.ready) return false
            if (m.stopped != true) {
                if (!a.stopped && a.expiresAt == f.expiresAt) return false
                store.setAttachment(m.id, a.copy(status = "remote", stopped = false, expiresAt = f.expiresAt))
                return true
            }
            if (a.stopped) return false
            pulls.remove(m.id)?.cancel()
            moved(m.id, null)
            store.setAttachment(m.id, a.copy(status = "failed", stopped = true, wanted = false))
            store.partFile(m.id).delete()
            onRevoked(m.id)
            return true
        }
        val name = m.senderName.trim().take(64)
        if (m.stopped == true || name.isEmpty() || m.id.isEmpty() || m.id.length > 64 || f.holder.isEmpty() || f.holder.length > 64) return false
        if (f.size < 0 || f.name.isBlank() || f.sha256?.matches(Regex("^[0-9a-f]{64}$")) == false) return false
        val message = Message(
            id = m.id, chatId = LOUNGE_CHAT_ID, senderId = m.senderId, senderName = name,
            createdAt = minOf(m.createdAt, System.currentTimeMillis()), text = null, replyTo = m.replyTo, delivered = true,
            attachment = Attachment(
                f.name.take(255), f.size, f.mimeType.take(255).ifEmpty { "application/octet-stream" }, f.sha256, "remote",
                expiresAt = f.expiresAt, holder = f.holder, thumb = validThumb(f.thumb), wanted = fetchedAtOnce(f),
            ),
        )
        if (!store.addMessage(message)) return false
        onMessage(message)
        if (fetchedAtOnce(f)) peers().firstOrNull { it.id == f.holder }?.let { pull(m.id, it.url) }
        return true
    }

    private val pulls = mutableMapOf<String, Job>()

    /** Someone here asks for a file kept on another LANDrop: fetched now if it's heard, else the moment it is. */
    fun want(messageId: String) = scope.launch {
        if (!store.loungeOn()) return@launch
        val m = store.message(messageId)?.takeIf { it.chatId == LOUNGE_CHAT_ID } ?: return@launch
        val a = m.attachment?.takeIf { it.status == "remote" && it.holder != null && !it.ended } ?: return@launch
        if (!a.wanted) store.setAttachment(m.id, a.copy(wanted = true))
        onTransfer(listOf(m.id), "Downloading")
        peers().firstOrNull { it.id == a.holder }?.let { pull(m.id, it.url) }
    }

    /**
     * Fetches a wanted file from the LANDrop at `url` that holds it, from where an earlier try stopped; kept only if it
     * matches the checksum its card gave. Cut short, it waits for its holder again; refused, it's no longer shared.
     */
    private fun pull(id: String, url: String) {
        if (pulls[id]?.isActive == true) return
        pulls[id] = scope.launch(kotlinx.coroutines.Dispatchers.IO) {
            val m = store.message(id) ?: return@launch
            val a = m.attachment?.takeIf { it.status == "remote" && it.wanted && !it.stopped } ?: return@launch
            // Bigger than Keep at most on its own: not fetched, and the person is told why.
            if (!store.allowedBySize(m)) return@launch
            val part = store.partFile(id)
            // No room for the rest: left wanted, fetched once there is, when its holder's heard from again.
            if (!store.roomFor(a.size - (if (part.length() in 1..a.size) part.length() else 0L))) return@launch
            var start = if (part.length() in 1..a.size) part.length() else 0L
            moved(id, if (a.size > 0) start.toFloat() / a.size else 0f)
            val outcome = runCatching {
                Net.getFrom(url, Routes.loungeFile(id), start) { resumed, input ->
                    if (!resumed) start = 0L
                    java.io.FileOutputStream(part, start > 0).use { out ->
                        val buffer = ByteArray(64 * 1024)
                        var have = start
                        var told = 0L
                        while (true) {
                            val n = input.read(buffer)
                            if (n < 0) break
                            have += n
                            if (have > a.size) error("more than its card said")
                            out.write(buffer, 0, n)
                            if (have - told > a.size / 100 + 1) { told = have; moved(id, have.toFloat() / maxOf(a.size, 1)) }
                        }
                        if (have != a.size) error("cut short")
                    }
                }
                val digest = java.security.MessageDigest.getInstance("SHA-256")
                part.inputStream().use { inp -> val b = ByteArray(64 * 1024); while (true) { val n = inp.read(b); if (n < 0) break; digest.update(b, 0, n) } }
                val sha256 = digest.digest().joinToString("") { "%02x".format(it) }
                if (a.sha256 != null && sha256 != a.sha256) { part.delete(); error("not what was shared") }
                sha256
            }
            moved(id, null)
            val now = store.message(id)?.attachment ?: return@launch
            outcome.onSuccess { sha256 ->
                // The oldest photos, videos and zips from others go, if this one would take them past Keep at most.
                store.makeRoom(m)
                if (!part.renameTo(store.file(id))) return@onSuccess
                val measured = runCatching { measure(context, android.net.Uri.fromFile(store.file(id)), a.mimeType) }.getOrNull()
                store.setAttachment(id, now.copy(status = "ready", sha256 = sha256, wanted = false, ratio = measured?.ratio, seconds = measured?.seconds))
            }.onFailure { e ->
                // Stopped or ended on its sender: it won't come. Anything else: it waits, and carries on when they're back.
                if (e is PeerError && (e.status == 404 || e.status == 410)) {
                    part.delete()
                    store.setAttachment(id, now.copy(status = "failed", stopped = true, wanted = false))
                }
            }
        }
    }

    /** A LANDrop heard: the files someone here asked for that it holds come now. */
    private fun pullWaiting(holder: String, url: String) {
        for (m in store.messagesWhere(LOUNGE_CHAT_ID, "lounge_holder = ? AND att_status = 'remote' AND att_wanted = 1", holder)) {
            val a = m.attachment ?: continue
            if (a.holder == holder && a.status == "remote" && a.wanted && !a.ended) pull(m.id, url)
        }
    }

    /** This phone's own file that another LANDrop may fetch now: offered, all here, not stopped or ended. */
    fun servable(id: String): java.io.File {
        // Off on this phone: no file of the Lounge's is here to give.
        if (!store.loungeOn()) throw PeerError(404, "No such file")
        // Debug builds: the test device that's "here" is this phone, serving the test files it holds.
        if (io.github.engineerdilnawaz.landrop.BuildConfig.DEBUG) store.message(id)?.takeIf { it.attachment?.holder == Seed.HERE }
            ?.let { return store.file(id).takeIf { f -> f.isFile } ?: throw PeerError(404, "No such file") }
        val m = store.message(id)?.takeIf { it.chatId == LOUNGE_CHAT_ID && it.senderId == "self" && !it.deleted } ?: throw PeerError(404, "No such file")
        val a = m.attachment?.takeIf { it.holder == null } ?: throw PeerError(404, "No such file")
        if (a.ended) throw PeerError(410, "No longer shared")
        if (!a.ready) throw PeerError(409, "Not here yet")
        return store.file(id)
    }

    /** This phone's own Lounge photo or video that another LANDrop may see now, as [servable], with its type; else 404. */
    fun servableMedia(id: String): Pair<java.io.File, String> {
        val file = servable(id)
        val mime = store.message(id)?.attachment?.mimeType?.takeIf(::isMedia) ?: throw PeerError(404, "No thumbnail")
        return file to mime
    }

    // A few at a time: a grid of thousands asks for many at once, and each decodes a photo or a video's frame.
    private val thumbTurns = kotlinx.coroutines.sync.Semaphore(3)
    // Pictures made lately, newest last, within THUMB_KEPT_BYTES; and those being made, so the same one asked twice is made once.
    private val thumbKept = LinkedHashMap<String, ByteArray>(16, 0.75f, true)
    private var thumbKeptBytes = 0L
    private val thumbMaking = mutableMapOf<String, kotlinx.coroutines.Deferred<ByteArray?>>()

    /**
     * The picture of this phone's own Lounge photo or video `id` (its `file`), `px` on its longer side, as a JPEG; null
     * when it can't be made. Kept a while in memory, and made once however many ask at once. With every turn taken for
     * longer than a moment it answers 503 to come back shortly, rather than queueing without end.
     */
    suspend fun thumb(id: String, file: java.io.File, mime: String, px: Int): ByteArray? {
        val key = "$id $px"
        synchronized(thumbKept) { thumbKept[key]?.let { return it }; thumbMaking[key] }?.let { return it.await() }
        kotlinx.coroutines.withTimeoutOrNull(THUMB_WAIT_MS) { thumbTurns.acquire() }
            ?: throw PeerError(503, "Busy", mapOf("retry-after" to "2"))
        // Made or started by another meanwhile: that one, and the turn goes back.
        val making = synchronized(thumbKept) {
            thumbKept[key]?.let { thumbTurns.release(); return it }
            thumbMaking[key]?.also { thumbTurns.release() } ?: scope.async(kotlinx.coroutines.Dispatchers.IO) {
                try {
                    val jpeg = pickedPicture(context, android.net.Uri.fromFile(file), mime, px)?.let { bitmap ->
                        try {
                            java.io.ByteArrayOutputStream().also { bitmap.compress(android.graphics.Bitmap.CompressFormat.JPEG, 80, it) }.toByteArray()
                        } finally { bitmap.recycle() }
                    }
                    if (jpeg != null) synchronized(thumbKept) {
                        if (thumbKept.put(key, jpeg) == null) thumbKeptBytes += jpeg.size
                        val oldest = thumbKept.entries.iterator()
                        while (thumbKeptBytes > THUMB_KEPT_BYTES && oldest.hasNext()) { thumbKeptBytes -= oldest.next().value.size; oldest.remove() }
                    }
                    jpeg
                } finally {
                    thumbTurns.release()
                    synchronized(thumbKept) { thumbMaking.remove(key) }
                }
            }.also { thumbMaking[key] = it }
        }
        return making.await()
    }

    /** Auto-clean: the Lounge's messages, and their files, from before `before` go from this phone. */
    fun clean(before: Long) = scope.launch {
        for (m in store.messagesWhere(LOUNGE_CHAT_ID, "created_at < ?", before.toString())) { pulls.remove(m.id)?.cancel(); store.forgetMessage(m.id) }
    }

    /** Settings → Storage → Clear Wi-Fi Lounge now: stops every fetch, then this phone's copy goes (see Store.clearLounge). */
    fun clearAll() = scope.async {
        pulls.values.forEach { it.cancel() }
        pulls.clear()
        kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) { store.clearLounge() }
    }

    /** Catches up on what a LANDrop just found kept in the Lounge while this phone wasn't there to hear it. */
    fun catchUp(url: String) = scope.launch {
        if (!store.loungeOn()) return@launch
        val since = System.currentTimeMillis() - CATCH_UP_MS
        // Not there after all, or not a LANDrop that has the Lounge yet: it hands over what's said from now on.
        runCatching { Net.get(url, "${Routes.LOUNGE}?since=$since&files=1&reactions=1", LoungeMessages.serializer(), 10_000) }
            .getOrNull()?.let { receive(it.messages); heardReactions(it.reactions) }
    }

    /**
     * The LANDrops this phone follows, by id, and where. A laptop can't always reach this phone back (its address is
     * its own, behind the network it dials out of), so the phone keeps a connection open to each and is told there.
     */
    private val following = mutableMapOf<String, Pair<String, Job>>()

    /** Until when those heard are only found, not arriving: just after starting, or after moving to another network. */
    private var settling = System.currentTimeMillis() + JOINED_SETTLE_MS
    /** On another network now: the LANDrops found there over the next few seconds were already there. */
    fun networkChanged() { settling = System.currentTimeMillis() + JOINED_SETTLE_MS }
    /** When each LANDrop was last heard here: still here now, or when it went. */
    private val heardAt = mutableMapOf<String, Long>()
    private var heardNow = emptySet<String>()
    private val _joined = MutableSharedFlow<Seen>(extraBufferCapacity = 16)
    /** A LANDrop that came into the Lounge, as it comes: only one not heard here in the last half hour, never this phone. */
    val joined: SharedFlow<Seen> = _joined

    /** Follows every LANDrop heard now, drops those that have gone, and starts again where one has moved. */
    fun follow(heard: Map<String, Seen>) {
        // Off on this phone: nobody is followed, and nobody joins.
        if (!store.loungeOn()) return stop()
        val at = System.currentTimeMillis()
        val self = store.identity.id
        for (id in heardNow - heard.keys) heardAt[id] = at
        for ((id, seen) in heard) {
            if (id == self || id in heardNow) continue
            val last = heardAt[id]
            if (at >= settling && (last == null || at - last > JOINED_AGAIN_AFTER_MS)) _joined.tryEmit(seen)
        }
        for (id in heard.keys) heardAt[id] = at
        heardNow = heard.keys.toSet()
        for ((id, at) in following.toList()) {
            if (heard[id]?.url == at.first) continue
            at.second.cancel()
            following -= id
        }
        for ((id, seen) in heard) {
            if (id in following) continue
            following[id] = seen.url to scope.launch { followOne(seen.url) }
            // Heard (again, or somewhere new): what someone here asked for from it comes now.
            pullWaiting(id, seen.url)
        }
        // Someone's here: what this phone said for this Wi-Fi while away goes now.
        if (heard.keys.any { it != self }) sendWaiting()
    }

    /**
     * The Lounge turned off here: every LANDrop stops being followed, every fetch stops, and nothing waits to be said
     * seen. Followed again by [follow] once it's on.
     */
    fun stop() {
        for ((_, at) in following.values) at.cancel()
        following.clear()
        heardNow = emptySet()
        pulls.values.forEach { it.cancel() }
        pulls.clear()
        synchronized(seenWaiting) { seenWaiting.clear(); seenJob?.cancel() }
    }

    /** One LANDrop's Lounge, as it happens. Dropped or never there: tried again, in case it comes back. */
    private suspend fun followOne(url: String) {
        var wait = FOLLOW_AGAIN_MS
        while (coroutineContext.isActive) {
            val started = System.currentTimeMillis()
            runCatching {
                // Who saw what comes too, each marked `event: seen`, and reactions, marked `event: reactions` (asked
                // for, so a LANDrop from before that doesn't know them never gets them); a laptop from before sends
                // only messages.
                var event = ""
                Net.follow(url, "${Routes.LOUNGE_LIVE}?files=1&seen=1&reactions=1") { line ->
                    val data = line.removePrefix("data:").trim()
                    when {
                        line.startsWith("event:") -> event = line.removePrefix("event:").trim()
                        // Anything else is a comment keeping the connection open.
                        line.startsWith("data:") && data.isNotEmpty() -> {
                            if (event == "seen") runCatching { heardSeen(wire.decodeFromString(LoungeSeen.serializer(), data).seen) }
                            else if (event == "reactions") runCatching { heardReactions(wire.decodeFromString(LoungeMessages.serializer(), data).reactions) }
                            else receive(listOf(wire.decodeFromString(LoungeMessage.serializer(), data)))
                        }
                        line.isEmpty() -> event = ""
                    }
                }
            }
            wait = if (System.currentTimeMillis() - started >= FOLLOW_LASTED_MS) FOLLOW_AGAIN_MS else minOf(wait * 2, FOLLOW_AGAIN_MAX_MS)
            delay(wait)
        }
    }

    // ---------- Seen ----------

    private val seenWaiting = mutableSetOf<String>()
    private var seenJob: Job? = null

    /**
     * Others' messages on screen in the Lounge now: after a moment, every LANDrop heard here is told this phone saw the
     * ones it hadn't said yet, in one note. Their sender's LANDrop keeps it for its Message info; the rest ignore it.
     * Said once each; one nobody heard stays unsaid, to try again next time it's on screen.
     */
    fun seen(ids: Collection<String>) {
        if (ids.isEmpty() || !store.loungeOn()) return
        synchronized(seenWaiting) {
            seenWaiting += ids
            if (seenJob?.isActive == true) return
            seenJob = scope.launch(kotlinx.coroutines.Dispatchers.IO) {
                delay(SEEN_GATHER_MS)
                val batch = synchronized(seenWaiting) { seenWaiting.toList().also { seenWaiting.clear() } }
                runCatching { tellSeen(batch) }
            }
        }
    }

    private suspend fun tellSeen(ids: List<String>) {
        val untold = store.seenUntold(ids).take(BATCH)
        val peers = peers().toList()
        if (untold.isEmpty() || peers.isEmpty()) return
        val now = System.currentTimeMillis()
        val body = wire.encodeToString(LoungeSeen.serializer(), LoungeSeen(untold.map { LoungeSeenNote(it, store.identity.id, selfName(), now) }))
        val heard = kotlinx.coroutines.coroutineScope {
            peers.map { peer -> async { runCatching { Net.post<Unit>(peer.url, Routes.LOUNGE_SEEN, body, null, 5_000) }.isSuccess } }.awaitAll()
        }
        if (heard.any { it }) store.markSeenTold(untold)
    }

    /**
     * Another LANDrop says who there saw Lounge messages: kept for this phone's own only. One claiming to be this phone
     * is refused: only this phone says what it saw.
     */
    fun heardSeen(notes: List<LoungeSeenNote>) {
        if (!store.loungeOn()) return
        val now = System.currentTimeMillis()
        for (n in notes.take(BATCH)) {
            val name = n.viewerName.trim().take(64)
            if (n.viewerId.isEmpty() || n.viewerId.length > 64 || n.viewerId == store.identity.id || name.isEmpty() || n.messageId.length > 64) continue
            val m = store.message(n.messageId)?.takeIf { it.chatId == LOUNGE_CHAT_ID && it.senderId == "self" && !it.deleted } ?: continue
            store.addSeen(m.id, n.viewerId, name, n.at.coerceIn(m.createdAt, maxOf(now, m.createdAt)))
        }
    }

    /** The Lounge is open on screen: what's there is read. Nobody is told — there is nobody to tell. */
    fun read() = scope.launch {
        val upTo = store.newestFromOthers(LOUNGE_CHAT_ID) ?: return@launch
        if (upTo > store.readUpTo(LOUNGE_CHAT_ID, "self")) store.markRead(LOUNGE_CHAT_ID, "self", upTo)
    }

    /**
     * Deleting in the Lounge is for this phone alone: the message leaves here and stays on every other LANDrop. It's
     * remembered, so a LANDrop handing it over again (catching up, or passing it on) doesn't bring it back.
     */
    fun forget(ids: Collection<String>) = scope.launch {
        for (id in ids) {
            val m = store.message(id)?.takeIf { it.chatId == LOUNGE_CHAT_ID } ?: continue
            pulls.remove(id)?.cancel()
            store.forgetLounge(id, m.createdAt)
        }
    }
}
