package io.github.engineerdilnawaz.landrop.core

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlin.coroutines.coroutineContext
import kotlinx.serialization.Serializable
import java.util.UUID

/** The Wi-Fi Lounge's chat id, the same one the laptops keep it under. */
const val LOUNGE_CHAT_ID = "group"

/** What the Lounge is called wherever it's shown. */
const val LOUNGE_NAME = "Wi-Fi Lounge"

/** How far back a LANDrop catches up on the Lounge when it finds another, as the laptops' LOUNGE_CATCH_UP_MS. */
private const val CATCH_UP_MS = 7 * 86_400_000L

/** At most this many messages travel in one hand-over or catch-up, as the laptops cap them. */
private const val BATCH = 200

/**
 * How long before a dropped (or refused) follow is tried again: soon at first, then longer each time it fails at
 * once, up to FOLLOW_AGAIN_MAX_MS, so one that keeps refusing doesn't wake the phone every few seconds. One that
 * stayed open a while starts again from the soonest.
 */
private const val FOLLOW_AGAIN_MS = 5_000L
private const val FOLLOW_AGAIN_MAX_MS = 120_000L
private const val FOLLOW_LASTED_MS = 30_000L

/**
 * A Wi-Fi Lounge message as LANDrops pass it to one another: the laptops' LoungeMessageSchema. Not sealed or signed —
 * anyone on the Wi-Fi can read the Lounge, and a sender's name is only what it says it is.
 */
@Serializable
data class LoungeMessage(
    val id: String,
    val senderId: String,
    val senderName: String,
    val createdAt: Long,
    val text: String,
    val replyTo: ReplyTo? = null,
    /** Its sender changed the text, last at this time: a LANDrop that has it takes the newer words. */
    val editedAt: Long? = null,
)

/** Lounge messages said on the LANDrop sending them, or kept there (a catch-up answer). */
@Serializable data class LoungeMessages(val messages: List<LoungeMessage>)

/**
 * The Wi-Fi Lounge on this phone: a public channel between the LANDrops on this Wi-Fi, which belongs to none of them.
 * Each keeps its own copy and hands what's said to the others it has heard; deleting is for the one deleting only.
 * Texts only, as between laptops.
 */
class Lounge(
    private val store: Store,
    private val scope: CoroutineScope,
    private val selfName: () -> String,
    /** The LANDrops heard on this Wi-Fi now; each keeps the Lounge too. */
    private val peers: () -> Collection<Seen>,
    private val onMessage: (Message) -> Unit,
) {
    /** Says `text` in the Lounge: it's kept here, then handed to every LANDrop heard on this Wi-Fi. */
    fun say(text: String, replyToId: String? = null) = scope.launch {
        val words = text.trim().take(MAX_TEXT_LENGTH)
        if (words.isEmpty()) return@launch
        val original = replyToId?.let(store::message)?.takeIf { it.chatId == LOUNGE_CHAT_ID }
        val replyTo = original?.let { ReplyTo(it.id, it.senderId, whoWrote(it), it.text.orEmpty().take(200)) }
        val message = Message(
            id = UUID.randomUUID().toString(), chatId = LOUNGE_CHAT_ID, senderId = "self", senderName = selfName(),
            createdAt = System.currentTimeMillis(), text = words, replyTo = replyTo, delivered = true,
        )
        store.addMessage(message)
        // This phone's own long-term id travels with it, so the others can tell its messages apart and refuse fakes.
        hand(LoungeMessage(message.id, store.identity.id, message.senderName, message.createdAt, words, replyTo))
    }

    /** New words for one of this phone's own Lounge messages: here, then on every LANDrop heard on this Wi-Fi. */
    fun edit(messageId: String, text: String) = scope.launch {
        val words = text.trim().take(MAX_TEXT_LENGTH)
        val m = store.message(messageId)?.takeIf { it.chatId == LOUNGE_CHAT_ID && it.senderId == "self" && it.text != null } ?: return@launch
        if (words.isEmpty() || words == m.text) return@launch
        val at = System.currentTimeMillis()
        store.editMessage(m.id, words, at)
        hand(LoungeMessage(m.id, store.identity.id, whoWrote(m), m.createdAt, words, m.replyTo, at))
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
        for (m in messages.take(BATCH)) {
            if (m.senderId == store.identity.id || m.senderId.isEmpty() || m.senderId.length > 64) continue
            val text = m.text.trim()
            val name = m.senderName.trim().take(64)
            if (text.isEmpty() || text.length > MAX_TEXT_LENGTH || name.isEmpty() || m.id.isEmpty() || m.id.length > 64) continue
            val editedAt = m.editedAt?.let { minOf(it, System.currentTimeMillis()) }
            val kept = store.message(m.id)
            if (kept != null) {
                // Already here: newer words from the same sender replace the old ones. Anyone else's say is ignored.
                if (editedAt != null && kept.chatId == LOUNGE_CHAT_ID && kept.senderId == m.senderId && (kept.editedAt ?: 0) < editedAt) {
                    store.editMessage(kept.id, text, editedAt)
                }
                continue
            }
            val message = Message(
                id = m.id, chatId = LOUNGE_CHAT_ID, senderId = m.senderId, senderName = name,
                // Never in the future, whatever its clock says, so it can't sit below everything said after it.
                createdAt = minOf(m.createdAt, System.currentTimeMillis()), text = text,
                replyTo = m.replyTo, delivered = true, editedAt = editedAt,
            )
            if (store.addMessage(message)) onMessage(message)
        }
    }

    /** The Lounge texts kept here since `since`, the newest 200, oldest first: for another LANDrop catching up. */
    fun kept(since: Long): LoungeMessages {
        val from = maxOf(since, System.currentTimeMillis() - CATCH_UP_MS)
        val messages = store.messages(LOUNGE_CHAT_ID)
            .filter { it.createdAt > from && !it.text.isNullOrEmpty() }
            .takeLast(BATCH)
            .map {
                LoungeMessage(
                    it.id, if (it.senderId == "self") store.identity.id else it.senderId, whoWrote(it),
                    it.createdAt, it.text!!, it.replyTo, it.editedAt,
                )
            }
        return LoungeMessages(messages)
    }

    /** Catches up on what a LANDrop just found kept in the Lounge while this phone wasn't there to hear it. */
    fun catchUp(url: String) = scope.launch {
        val since = System.currentTimeMillis() - CATCH_UP_MS
        // Not there after all, or not a LANDrop that has the Lounge yet: it hands over what's said from now on.
        runCatching { Net.get(url, "${Routes.LOUNGE}?since=$since", LoungeMessages.serializer(), 10_000) }
            .getOrNull()?.let { receive(it.messages) }
    }

    /**
     * The LANDrops this phone follows, by id, and where. A laptop can't always reach this phone back (its address is
     * its own, behind the network it dials out of), so the phone keeps a connection open to each and is told there.
     */
    private val following = mutableMapOf<String, Pair<String, Job>>()

    /** Follows every LANDrop heard now, drops those that have gone, and starts again where one has moved. */
    fun follow(heard: Map<String, Seen>) {
        for ((id, at) in following.toList()) {
            if (heard[id]?.url == at.first) continue
            at.second.cancel()
            following -= id
        }
        for ((id, seen) in heard) {
            if (id in following) continue
            following[id] = seen.url to scope.launch { followOne(seen.url) }
        }
    }

    /** One LANDrop's Lounge, as it happens. Dropped or never there: tried again, in case it comes back. */
    private suspend fun followOne(url: String) {
        var wait = FOLLOW_AGAIN_MS
        while (coroutineContext.isActive) {
            val started = System.currentTimeMillis()
            runCatching {
                Net.follow(url, Routes.LOUNGE_LIVE) { line ->
                    val data = line.removePrefix("data:").trim()
                    // Anything else is a comment keeping the connection open.
                    if (line.startsWith("data:") && data.isNotEmpty()) {
                        receive(listOf(wire.decodeFromString(LoungeMessage.serializer(), data)))
                    }
                }
            }
            wait = if (System.currentTimeMillis() - started >= FOLLOW_LASTED_MS) FOLLOW_AGAIN_MS else minOf(wait * 2, FOLLOW_AGAIN_MAX_MS)
            delay(wait)
        }
    }

    /** The Lounge is open on screen: what's there is read. Nobody is told — there is nobody to tell. */
    fun read() = scope.launch {
        val upTo = store.messages(LOUNGE_CHAT_ID).lastOrNull { it.senderId != "self" }?.createdAt ?: return@launch
        if (upTo > store.readUpTo(LOUNGE_CHAT_ID, "self")) store.markRead(LOUNGE_CHAT_ID, "self", upTo)
    }

    /** Deleting in the Lounge is for this phone alone: the message leaves here and stays on every other LANDrop. */
    fun forget(ids: Collection<String>) = scope.launch { ids.forEach(store::forgetMessage) }
}
