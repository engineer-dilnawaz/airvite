package io.github.engineerdilnawaz.landrop.core

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/**
 * What LANDrops say to each other, as packages/protocol defines it (PairStartSchema, PeerEventSchema, …). Optional
 * fields are left out rather than sent as null, as the laptops expect.
 */
const val PROTOCOL_VERSION = 12

/** At most this many pieces of news go in one batch, and at most this much of their JSON (the protocol package's). */
const val MAX_PEER_BATCH = 1000
const val MAX_PEER_BATCH_BYTES = 8 * 1024 * 1024
const val API = "/api/v1"
const val PASSKEY_ROUNDS = 20
const val PEER_CONTENT_TYPE = "application/landrop-peer+json"
/** The longest a message may be, as the laptops' MAX_TEXT_LENGTH: a longer one would be refused there. */
const val MAX_TEXT_LENGTH = 64 * 1024
const val OUTDATED = "That device needs the latest AirVite. Update it there, then try again."

object Routes {
    const val HEALTH = "$API/health"
    /** A page of an allowed history request, from `cursor` ("start" for the first, then each page's `next`). */
    fun peerHistoryPage(requestId: String, cursor: String) = "$API/peer/history/$requestId/$cursor"
    const val PAIR_INCOMING = "$API/pair/incoming"
    const val PAIR_COMMIT = "$API/pair/commit"
    const val PAIR_REVEAL = "$API/pair/reveal"
    const val PAIR_CONFIRM = "$API/pair/confirm"
    const val PAIR_PASSKEY_COMMIT = "$API/pair/passkey-commit"
    const val PAIR_PASSKEY_REVEAL = "$API/pair/passkey-reveal"
    const val PAIR_CANCEL = "$API/pair/cancel"
    const val PEER_EVENTS = "$API/peer/events"
    /** Held open to a paired laptop while this app runs: when it closes, the laptop checks this phone at once (routes.peerLink). */
    const val PEER_LINK = "$API/peer/link"
    const val PEER_AVATAR = "$API/peer/avatar"
    /** Gossip: where the paired devices asked about are reached now. Signed, and sealed both ways. */
    const val PEER_WHERE = "$API/peer/where"
    const val PEER_STREAMS_STATE = "$API/peer/streams-state"
    /** The Wi-Fi Lounge between LANDrops: POST hands over messages, GET (?since=) gives the ones kept here. */
    const val LOUNGE = "$API/lounge"
    /** The Lounge as it happens, for a LANDrop this phone can reach but which can't reach back. */
    const val LOUNGE_LIVE = "$API/lounge/live"
    /** Who has seen which Lounge messages, from the LANDrop they saw them on: the laptops' routes.loungeSeen. */
    const val LOUNGE_SEEN = "$API/lounge/seen"
    fun peerFile(id: String) = "$API/peer/files/$id"
    /** Pieces [from, to] of a streamed file, sealed for the paired device asking. */
    fun peerStream(id: String, from: String, to: String) = "$API/peer/streams/$id/$from/$to"
    fun peerThumb(id: String, size: String) = "$API/peer/thumbs/$id/$size"
    /** A picture a paired device shared through the clipboard, sealed for the device asking: the laptops' routes.peerClip. */
    fun peerClip(id: String) = "$API/peer/clips/$id"
    /** A Lounge file's bytes, from the LANDrop holding it, to any that asks while it's offered. Ranges resume. */
    fun loungeFile(id: String) = "$API/lounge/files/$id"
    /** A Lounge photo's or video's picture, JPEG, `size` (one of [LOUNGE_THUMB_SIZES]) on its longer side, from the LANDrop holding it. */
    fun loungeThumb(id: String, size: String) = "$API/lounge/files/$id/thumbs/$size"
}

fun pairChatId(deviceId: String) = "pair:$deviceId"

/**
 * The two devices of a chat between two, or null for any other chat: the laptops' chatMembers. On this phone such a
 * `dm:` chat is only ever one kept from the old laptop-relayed guests, read only.
 */
fun chatMembers(chatId: String): Pair<String, String>? =
    Regex("^dm:([0-9a-f]{32}):([0-9a-f]{32})$").matchEntire(chatId)?.destructured?.let { (a, b) -> if (a < b) a to b else null }

/** A group's id, which is also its chat id: the laptops' isGroupId. */
fun isGroupId(id: String) = Regex("^grp:[0-9a-f]{32}$").matches(id)

/** The chat with yourself: kept on this phone, never sent anywhere. The laptops' MINE_CHAT_ID. */
const val MINE_CHAT_ID = "mine"

val wire = Json {
    ignoreUnknownKeys = true
    explicitNulls = false
    encodeDefaults = false
}

@Serializable data class PairStart(val requestId: String, val fromId: String, val name: String, val publicKey: String, val v: Int, val mode: String, val port: Int, val ask: Boolean? = null, val kind: String? = null)
/** `kind` tells the laptops this is a phone, so they draw one. */
@Serializable data class PairCommit(val requestId: String, val fromId: String, val name: String, val publicKey: String, val commitment: String, val kind: String? = null)
@Serializable data class PairReveal(val requestId: String, val nonce: String)
@Serializable data class PairConfirm(val requestId: String, val ok: Boolean)
@Serializable data class PairCancel(val requestId: String, val reason: String? = null)
@Serializable data class PasskeyCommit(val requestId: String, val round: Int, val commitment: String)
@Serializable data class PasskeyCommitted(val commitment: String)
@Serializable data class PasskeyReveal(val requestId: String, val round: Int, val nonce: String)
/** The showing side's answer to a reveal: its value if the bit matched, or that the code was wrong. */
@Serializable data class PasskeyAnswer(val nonce: String? = null, val wrong: Boolean? = null, val triesLeft: Int? = null)
/** A LANDrop's answer to routes.health; [name], [face] (its default face's seed) and [avatarAt] stand in for Bonjour's TXT. */
@Serializable data class Health(
    val ok: Boolean, val protocolVersion: Int = 0, val host: String = "", val id: String? = null,
    val name: String? = null, val face: String? = null, val avatarAt: Long? = null,
    /** Its signature over the challenge it was asked to prove itself with (PairCrypto.proveHealth). */
    val proof: String? = null,
    /** "phone" from the Android app, which serves no page: a laptop's browser guests message it, never open it. */
    val kind: String? = null,
    /** A laptop's LANDrop version, like "0.2.19": shown when it offers a newer app. */
    val version: String? = null,
    /** A laptop that can be put in groups made on phones; older laptops say nothing, and refuse a group's news. */
    val groups: Boolean? = null,
    /** It plays streamed files (WireAttachment.live): files to it may stay with their sender. Older apps say nothing. */
    val streams: Boolean? = null,
    /** It takes voice calls (PeerEvent.Call): only phones say so, and older ones say nothing. */
    val calls: Boolean? = null,
    /** True only from a test build: test builds and real ones never connect to each other (Net.sameBuild). */
    val test: Boolean? = null,
    /** How it's connected, one short line (ConnMode.summary), for the other side's connection journal. Older apps say nothing. */
    val mode: String? = null,
)
@Serializable data class ErrorBody(val message: String)
@Serializable data class Sealed(val sealed: String)
/** One page of an allowed history, oldest first: `next` to ask for the page after it, none on the last; `scanned`, how many of the giver's messages it went through that the asker didn't have. */
@Serializable data class HistoryPage(val messages: List<HistoryMessage>, val next: String? = null, val scanned: Int)
/** Gossip: the paired devices the asker can't reach, and those of them the answering device reaches now. */
@Serializable data class WhereAsk(val ids: List<String>)
@Serializable data class WhereFound(val id: String, val url: String)
@Serializable data class WhereAnswer(val found: List<WhereFound>)
/** The files streamed to the asker by the device it asks, still live there, and of those the ones it still shares. */
@Serializable data class StreamsAsk(val ids: List<String>)
@Serializable data class StreamsAnswer(val shared: List<String>)

@Serializable data class ReplyTo(val id: String, val senderId: String? = null, val senderName: String, val preview: String)
@Serializable data class WireAttachment(
    val name: String,
    val size: Long,
    val mimeType: String,
    val sha256: String? = null,
    /** A photo's or video's small preview (validThumb's shape), shown until the file is here. Older apps ignore it. */
    val thumb: String? = null,
    /**
     * Streamed: it stays on its sender, who hands out its pieces (Routes.peerStream) while it's here; no checksum, as each
     * piece is sealed and checked on its own. Older apps drop it and show the message's words instead.
     */
    val live: Boolean? = null,
    /** A streamed video's length and a streamed photo's or video's shape, as nothing of it is here to measure. Older apps ignore them. */
    val seconds: Int? = null,
    val ratio: Float? = null,
)
@Serializable data class PeerMessage(
    val id: String,
    val chatId: String,
    val createdAt: Long,
    val text: String? = null,
    val attachment: WireAttachment? = null,
    val replyTo: ReplyTo? = null,
    val vouch: String? = null,
    /** The pick it was sent in (Message.albumId). Older apps send none. */
    val albumId: String? = null,
    /** How many its album holds and this one's place in it, pictures first as drawn: the album draws whole at once. */
    val albumCount: Int? = null,
    val albumIndex: Int? = null,
)
@Serializable data class WireClip(val id: String, val text: String, val at: Long)
/** A shared clipboard picture's kind ("image/png" or "image/jpeg"), size and checksum: its bytes are fetched apart. */
@Serializable data class WireClipImage(val mimeType: String, val size: Long, val sha256: String)
@Serializable data class WirePictureClip(val id: String, val at: Long, val image: WireClipImage)
/** The biggest picture shared through the clipboard, as the laptops' MAX_CLIP_PICTURE_BYTES. */
const val MAX_CLIP_PICTURE_BYTES = 10L * 1024 * 1024
/**
 * A group of paired devices as its members tell each other of it: the laptops' Group, plus the names the sender knows
 * its members by, so a member this phone isn't paired with still has a name. Phones keep them, and laptops that can (Health.groups).
 */
@Serializable data class WireGroup(
    val id: String,
    val name: String,
    val icon: String? = null,
    val members: List<String>,
    val createdBy: String,
    val createdAt: Long,
    val updatedAt: Long,
    val names: Map<String, String>? = null,
    /** The creator's public key and the salt the id was made from (PairCrypto.groupIdOf): proof of who made it. */
    val creatorKey: String? = null,
    val creatorSalt: String? = null,
)
/** A message of a restored history: either side may have sent it, so it says who, by long-term device id. */
@Serializable data class HistoryMessage(
    val id: String,
    val senderId: String,
    val createdAt: Long,
    val text: String? = null,
    val attachment: WireAttachment? = null,
    val replyTo: ReplyTo? = null,
    val vouch: String? = null,
    /** The Wi-Fi it was on in the giver's copy; this phone keeps one history for every Wi-Fi, so it's ignored here. */
    val network: String? = null,
    /** The checksum of a file left out because only messages were asked for: part of what the vouch covers. */
    val fileSha256: String? = null,
    val albumId: String? = null,
    /** A streamed album's size and this one's place in it, as PeerMessage's: it draws whole at once. */
    val albumCount: Int? = null,
    val albumIndex: Int? = null,
)

@Serializable sealed interface PeerEvent {
    @Serializable @SerialName("message") data class Message(val message: PeerMessage) : PeerEvent
    @Serializable @SerialName("delete") data class Delete(val messageId: String) : PeerEvent
    /** Its sender changed what one of their messages says, with their word that the new words are theirs. */
    @Serializable @SerialName("edit") data class Edit(val messageId: String, val text: String, val vouch: String) : PeerEvent
    @Serializable @SerialName("read") data class Read(val chatId: String, val upTo: Long) : PeerEvent
    /** Its user copied one of your messages: you see who and how often in Message info. */
    @Serializable @SerialName("copied") data class Copied(val messageId: String) : PeerEvent
    /** Its user saved a copy of a file you streamed to them: it's theirs now, no longer played from you. Older apps refuse it (400). */
    @Serializable @SerialName("stream:kept") data class StreamKept(val messageId: String) : PeerEvent
    /** Its user stopped sharing a file they streamed to you: it can't be read from them any more. Older apps refuse it (400). */
    /** `album`: every file of its album its sender streamed, said once (the laptops' PeerEvent). */
    @Serializable @SerialName("stream:stopped") data class StreamStopped(val messageId: String, val album: Boolean? = null) : PeerEvent
    /** Its user shares a file they stopped sharing again: it plays from them once more. Older apps refuse it (400). */
    @Serializable @SerialName("stream:shared") data class StreamShared(val messageId: String, val album: Boolean? = null) : PeerEvent
    /**
     * One step of a voice call between two paired phones (see [Calls]), sent at once and never kept: "offer" with the
     * caller's whole SDP, "ringing", "answer" with the callee's SDP, "decline", "busy" or "end". `id` names the call.
     */
    @Serializable @SerialName("call") data class Call(val id: String, val step: String, val sdp: String? = null) : PeerEvent
    @Serializable @SerialName("typing") data class Typing(val typing: Boolean, val draft: String? = null, val attachments: String? = null, val recording: Boolean? = null) : PeerEvent
    @Serializable @SerialName("clip:share") data class ClipShare(val clip: WireClip) : PeerEvent
    /**
     * A shared picture: a type of its own, so an older LANDrop refuses it (400) rather than showing an empty entry. Its
     * bytes are fetched next from [Routes.peerClip], sealed, and kept only if they match its checksum.
     */
    @Serializable @SerialName("clip:picture") data class ClipPicture(val clip: WirePictureClip) : PeerEvent
    @Serializable @SerialName("clip:unshare") data class ClipUnshare(val id: String) : PeerEvent
    @Serializable @SerialName("clip:copied") data class ClipCopied(val id: String, val at: Long) : PeerEvent
    @Serializable @SerialName("unpair") data object Unpair : PeerEvent
    /** `have`: the messages the asker has already, so only the rest is given. Older apps send none and get everything. */
    /** `pages`: the asker reads an allowed history page by page (Routes.peerHistoryPage); older apps say nothing and get batches. */
    @Serializable @SerialName("history:request") data class HistoryRequest(val requestId: String, val wantFiles: Boolean, val have: List<String>? = null, val pages: Boolean? = null) : PeerEvent
    @Serializable @SerialName("history:answer") data class HistoryAnswer(
        val requestId: String, val allowed: Boolean, val total: Int? = null, val bytes: Long? = null, val files: Int? = null,
        /** Allowed, to be read page by page rather than sent in batches. */
        val pages: Boolean? = null,
    ) : PeerEvent
    @Serializable @SerialName("history:batch") data class HistoryBatch(val requestId: String, val messages: List<HistoryMessage>, val done: Boolean) : PeerEvent
    /**
     * Groups of paired devices, which phones keep among themselves (see [Groups]): new types of their own, so an older laptop or
     * phone refuses them (400) instead of filing a group's words in the chat with the sender. A group's state,
     * sent when it's made or changed, with the devices just `added`; a message in it, whose chatId is the group's id;
     * how far the sender read it; and that the sender left it. Deletes and edits of a group's messages go as the paired
     * chats' own, which only ever touch the sender's own message.
     */
    @Serializable @SerialName("group") data class Group(val group: WireGroup, val added: List<String>? = null) : PeerEvent
    @Serializable @SerialName("group:message") data class GroupMessage(val message: PeerMessage) : PeerEvent
    @Serializable @SerialName("group:read") data class GroupRead(val chatId: String, val upTo: Long) : PeerEvent
    @Serializable @SerialName("group:leave") data class GroupLeave(val groupId: String, val at: Long) : PeerEvent
    /**
     * The group's creator removed `member` (only the creator can); every member hears, the removed one too, and passes
     * it on. `sig` is the creator's signature (PairCrypto.signGroupRemoval), `creatorKey`/`creatorSalt` prove it made the group.
     */
    @Serializable @SerialName("group:remove") data class GroupRemove(
        val groupId: String,
        val member: String,
        val at: Long,
        val sig: String? = null,
        val creatorKey: String? = null,
        val creatorSalt: String? = null,
    ) : PeerEvent
    /** The sender is typing in a group, or stopped. Sent as it happens, never queued; no draft, which isn't for everyone. `recording`: a voice note, not words. */
    @Serializable @SerialName("group:typing") data class GroupTyping(val chatId: String, val typing: Boolean, val recording: Boolean? = null) : PeerEvent
    /**
     * The sender reacted to a message in your chat, or in a group you share (`emoji`: one emoji, or null when they took
     * theirs back), at their `at`: the newest wins. Sealed to the pair like every peer event (encrypted and
     * authenticated), not signed beyond that. Always sent inside a [Batch], even alone ([alwaysBatched]): a released
     * laptop answers a lone unknown event 400 but skips an unknown item in a batch, and so does every phone.
     */
    @OptIn(kotlinx.serialization.ExperimentalSerializationApi::class)
    @Serializable @SerialName("react") data class React(
        val messageId: String,
        /** Always on the wire, `null` spelled out (explicitNulls is off here): a JsonNull isn't a Kotlin null. */
        @kotlinx.serialization.EncodeDefault(kotlinx.serialization.EncodeDefault.Mode.ALWAYS)
        val emoji: kotlinx.serialization.json.JsonElement = kotlinx.serialization.json.JsonNull,
        val at: Long,
    ) : PeerEvent
    /** A chat's own news, heard the same alone or together: it may go in a batch. A group's goes alone, as its refusal means something. */
    val batched: Boolean get() = this is Message || this is Delete || this is Edit || this is Read || this is Copied ||
        this is StreamKept || this is StreamStopped || this is StreamShared || this is React
    /** Goes in a batch even alone, so a LANDrop that doesn't know it skips it instead of refusing it (see [React]). */
    val alwaysBatched: Boolean get() = this is React
    /** Several pieces of news in order, sealed and signed once; each is read alone, so one that can't be is skipped. */
    @Serializable @SerialName("batch") data class Batch(val events: List<kotlinx.serialization.json.JsonElement>) : PeerEvent
}

/**
 * A batch's pieces this app can read, in order: one it doesn't know (a newer LANDrop's, such as a reaction to an older
 * app) or can't read is skipped, never the rest, and a batch inside a batch is never taken.
 */
fun batchItems(b: PeerEvent.Batch): List<PeerEvent> =
    b.events.mapNotNull { piece -> runCatching { wire.decodeFromJsonElement(PeerEvent.serializer(), piece) }.getOrNull()?.takeIf { it !is PeerEvent.Batch } }
