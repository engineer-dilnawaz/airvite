package io.github.engineerdilnawaz.landrop.ui

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import androidx.paging.Pager
import androidx.paging.PagingConfig
import androidx.paging.PagingSource
import androidx.paging.PagingState
import androidx.paging.cachedIn
import androidx.paging.insertSeparators
import io.github.engineerdilnawaz.landrop.core.Bubble
import io.github.engineerdilnawaz.landrop.core.BubbleAt
import io.github.engineerdilnawaz.landrop.core.ChatEvent
import io.github.engineerdilnawaz.landrop.core.DevMetrics
import io.github.engineerdilnawaz.landrop.core.Message
import io.github.engineerdilnawaz.landrop.core.Store
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.FlowPreview
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.sample
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** Where a chat's next page starts: older or newer than a bubble, or around one (a page opened on a message). */
sealed interface ChatKey {
    data class Older(val at: BubbleAt) : ChatKey
    data class Newer(val at: BubbleAt) : ChatKey
    data class Around(val at: BubbleAt) : ChatKey
}

/** One row of a chat's list, newest first. */
sealed interface ChatItem {
    val key: String

    /**
     * A message as it's drawn: one, an album, or a photo with the words sent after it, made of these bubbles, oldest
     * first. Grouped as the page is read, off the screen's thread; `shown` is the message the row draws.
     */
    class Msg(val bubbles: List<Bubble>, val shown: Message, val quoted: Message?) : ChatItem {
        override val key get() = shown.id
        /** Where the row sits in the chat: its newest bubble. */
        val at get() = bubbles.last().at
        /** Every message it stands for, oldest first: a big album's only as far as its bubble draws. */
        val messages get() = bubbles.flatMap { it.messages }
        /** Every message it stands for by id, a big album's whole: what deleting it or seeing it acts on. */
        val ids get() = bubbles.flatMap { b -> b.rest?.ids ?: b.messages.map { it.id } }
        /** The big album it is, past what its bubble draws, by its albumId. */
        val rests get() = bubbles.mapNotNull { b -> b.rest?.let { b.key to it } }.toMap()
    }

    /**
     * What sits above a message, or at an end of the chat: the notes said between it and the one before (pairing,
     * history, oldest first), then its day when the day changes. At the oldest end, `top` adds the card at the top, and
     * `hi` the invitation to say hi under notes in a chat with no messages.
     */
    class Gap(override val key: String, val events: List<ChatEvent>, val day: Long?, val top: Boolean, val hi: Boolean) : ChatItem
}

/**
 * A chat's rows, newest first, a page at a time (Jetpack Paging): read from where you are as you scroll either way,
 * and read again around where you are when the chat changes. A page never ends inside an album grouped by time (sent
 * before albums had ids) or between a photo and its caption, so neither is ever cut in two.
 */
class ChatSource(private val store: Store, private val chatId: String, private val network: String?, private val hideExpired: Boolean) : PagingSource<ChatKey, ChatItem.Msg>() {

    override suspend fun load(params: LoadParams<ChatKey>): LoadResult<ChatKey, ChatItem.Msg> = withContext(Dispatchers.IO) {
        // Timed for Developer mode's monitor card.
        val started = System.nanoTime()
        runCatching {
            val n = params.loadSize
            when (val key = params.key) {
                // From the newest: nothing newer.
                null -> older(null, false, n).let { (got, more) -> page(got, newer = null, older = more) }
                is ChatKey.Older -> older(key.at, false, n).let { (got, more) -> page(got, newer = got.firstOrNull()?.let { ChatKey.Newer(it.at) }, older = more) }
                is ChatKey.Newer -> {
                    val (got, more) = newer(key.at, n)
                    page(got, newer = if (more) got.firstOrNull()?.let { ChatKey.Newer(it.at) } else null, older = true)
                }
                is ChatKey.Around -> {
                    val (after, more) = newer(key.at, n / 2)
                    val (from, older) = older(key.at, true, n - n / 2)
                    val got = after + from
                    page(got, newer = if (more) got.firstOrNull()?.let { ChatKey.Newer(it.at) } else null, older = older)
                }
            }
        }.getOrElse { LoadResult.Error(it) }.also { DevMetrics.pageLoaded((System.nanoTime() - started) / 1_000_000) }
    }

    private fun page(got: List<Bubble>, newer: ChatKey?, older: Boolean): LoadResult<ChatKey, ChatItem.Msg> =
        LoadResult.Page(rows(got), prevKey = newer, nextKey = if (older) got.lastOrNull()?.let { ChatKey.Older(it.at) } else null)

    /**
     * A page's bubbles (newest first) as the rows they're drawn in, newest first: folded as the screen folds them, so an
     * album grouped by time or a photo and its caption is one row. The page never cuts one in two (older, newer). The
     * messages they quote come with them, read at once, so a quote shows its picture without a read as it's drawn.
     */
    private fun rows(got: List<Bubble>): List<ChatItem.Msg> {
        // The Lounge's Hide expired files: those gone from their sender's device, as if never said.
        val oldestFirst = if (!hideExpired) got.asReversed() else got.asReversed().mapNotNull { b ->
            b.messages.filterNot(::expiredElsewhere).takeIf { it.isNotEmpty() }?.let { Bubble(b.key, b.at, it, b.rest) }
        }
        val bubbleOf = HashMap<String, Bubble>()
        for (b in oldestFirst) for (m in b.messages) bubbleOf[m.id] = b
        val rests = oldestFirst.mapNotNull { b -> b.rest?.let { b.key to it } }.toMap()
        val folded = fold(oldestFirst.flatMap { it.messages }, rests) { null }
        val quoted = store.messagesById(folded.messages.mapNotNull { it.replyTo?.id }).associateBy { it.id }
        return folded.messages.map { shown ->
            val bubbles = (folded.members[shown.id] ?: listOf(shown.id)).mapNotNull(bubbleOf::get).distinct()
            ChatItem.Msg(bubbles, shown, shown.replyTo?.let { quoted[it.id] })
        }.asReversed()
    }

    /** Up to `n` bubbles older than `from` (or the newest), and whether there are more. */
    private fun older(from: BubbleAt?, andAt: Boolean, n: Int): Pair<List<Bubble>, Boolean> {
        val got = store.bubbles(chatId, n + 1, network, olderThan = from, andAt = andAt).toMutableList()
        if (got.size <= n) return got to false
        // One more was read to see whether the page's oldest goes on into it. While it does, more are read, more each time:
        // one at a time, an album of thousands sent before albums had ids took thousands of reads.
        val ahead = ArrayDeque(listOf(got.removeAt(got.lastIndex)))
        var batch = n
        while (true) {
            val next = ahead.removeFirstOrNull() ?: run {
                ahead.addAll(store.bubbles(chatId, batch, network, olderThan = got.last().at))
                batch *= 2
                ahead.removeFirstOrNull() ?: return got to false
            }
            if (!joined(next, got.last())) return got to true
            got += next
        }
    }

    /** Up to `n` bubbles just newer than `from`, newest first, and whether there are more still newer. */
    private fun newer(from: BubbleAt, n: Int): Pair<List<Bubble>, Boolean> {
        val got = store.bubbles(chatId, n + 1, network, newerThan = from).toMutableList()
        if (got.size <= n) return got to false
        // As older() does, the other way.
        val ahead = ArrayDeque(listOf(got.removeAt(0)))
        var batch = n
        while (true) {
            val next = ahead.removeFirstOrNull() ?: run {
                ahead.addAll(store.bubbles(chatId, batch, network, newerThan = got.first().at).asReversed())
                batch *= 2
                ahead.removeFirstOrNull() ?: return got to false
            }
            if (got.isEmpty() || !joined(got.first(), next)) return got to true
            got.add(0, next)
        }
    }

    /** Whether `newer` is drawn in one bubble with `older`: an album grouped by time, or a photo and its caption. */
    private fun joined(older: Bubble, newer: Bubble): Boolean {
        val a = older.messages.last(); val b = newer.messages.first()
        return fold(listOf(a, b)) { null }.members[a.id]?.contains(b.id) == true
    }

    // At the newest already: from the newest again, so whatever just came shows. Anywhere else: around where you are.
    override fun getRefreshKey(state: PagingState<ChatKey, ChatItem.Msg>): ChatKey? {
        val anchor = state.anchorPosition ?: return null
        if (anchor < NEAR_NEWEST && state.pages.firstOrNull()?.prevKey == null) return null
        return state.closestItemToPosition(anchor)?.let { ChatKey.Around(it.at) }
    }

    private companion object {
        const val NEAR_NEWEST = 8
    }
}

/**
 * One chat's pages, kept while the chat is in the back stack, so coming back from its info or a picture shows it at
 * once instead of reading it again. In the Lounge they wait for its Wi-Fi filter ([show]) and are read for it alone.
 */
@OptIn(ExperimentalCoroutinesApi::class, FlowPreview::class)
class ChatPages(
    private val store: Store,
    private val chatId: String,
    lounge: Boolean,
    /** The device whose pairing and history notes sit between the messages; null where there are none (groups, the Lounge). */
    notesOf: String? = null,
) : ViewModel() {
    private var source: ChatSource? = null

    /**
     * Where the pages start (null for the newest, or a bubble jumped to), the Lounge's Wi-Fi they show (null: All) and
     * whether its expired files are hidden; the count starts them again for the same.
     */
    private data class Start(val at: BubbleAt?, val network: String?, val hideExpired: Boolean, val count: Int)

    /** Null in the Lounge until its filter is known: the first page is read for it, not for All and then again. */
    private val start = MutableStateFlow(if (lounge) null else Start(null, null, false, 0))

    private val messageRows = start.filterNotNull().flatMapLatest { (at, network, hideExpired) ->
        // At most MAX_HELD rows in memory: pages far from where you are are let go, and read again on the way back.
        // The first read is three pages, a message jumped to in the middle: it lands beyond the reach either side, so no
        // more is read until you scroll. With two, it landed within reach of the newer end, and the pages read there and
        // the ones let go at the other end kept trading places for as long as it was open.
        Pager(PagingConfig(pageSize = PAGE, prefetchDistance = PAGE, initialLoadSize = PAGE * 3, enablePlaceholders = false, maxSize = MAX_HELD), initialKey = at?.let(ChatKey::Around)) {
            ChatSource(store, chatId, network, hideExpired).also { source = it }
        }.flow
    }.cachedIn(viewModelScope)

    /** The device's notes, oldest first, read again when they change (pairing, history asked or given). */
    private val notes = if (notesOf == null) flowOf(emptyList()) else
        store.changes.map { store.chatEvents(notesOf) }.flowOn(Dispatchers.IO).distinctUntilChanged()

    /**
     * Everything the list draws, newest first: the messages, and between them their notes and days ([ChatItem.Gap]).
     * Paging adds the ends only once they're read, so notes and the card at the top never land before their place.
     */
    val rows = combine(messageRows, notes) { rows, notes -> rows.insertSeparators<ChatItem.Msg, ChatItem> { newer, older -> gap(newer, older, notes) } }
        // Held as drawn: coming back from the chat's info, the list has its rows on its first frame, not blank till read.
        .cachedIn(viewModelScope)

    /** Whether the first page has come in, and whether the newest is loaded: kept, so coming back doesn't start over. */
    val wasIn = booleanArrayOf(false)
    val atNewest = booleanArrayOf(false)

    /** What the chat screen last read for its header and bars (see [keptQuery]), shown at once on coming back. */
    val seen = HashMap<String, Any?>()

    /** What goes between `newer` and `older` (null at an end), or null for nothing. */
    private fun gap(newer: ChatItem.Msg?, older: ChatItem.Msg?, notes: List<ChatEvent>): ChatItem.Gap? {
        val from = older?.shown?.createdAt ?: Long.MIN_VALUE
        val to = newer?.shown?.createdAt ?: Long.MAX_VALUE
        val between = notes.filter { it.at > from && it.at <= to }
        val day = newer?.shown?.createdAt?.takeIf { older == null || !chatSameDay(older.shown.createdAt, it) }
        val top = older == null
        if (between.isEmpty() && day == null && !top) return null
        val key = when { newer != null -> "gap:${newer.key}"; older != null -> "gap:newest"; else -> "gap:empty" }
        return ChatItem.Gap(key, between, day, top, hi = top && newer == null && between.isNotEmpty())
    }

    init {
        // This chat's changes read the pages around where you are again; during a transfer at most a few times a second.
        viewModelScope.launch { store.chatChanges(chatId).drop(1).sample(CHANGE_MS).collect { source?.invalidate() } }
    }

    /** Pages from bubble `at` (a message jumped to that isn't loaded), or from the newest again when null. */
    fun startAt(at: BubbleAt?) { start.value = start.value?.let { it.copy(at = at, count = it.count + 1) } }

    /**
     * The Lounge's Wi-Fi filter and Hide expired files, once read and whenever either changes: its pages from the newest,
     * read for them alone.
     */
    fun show(network: String?, hideExpired: Boolean) {
        val now = start.value
        if (now == null || now.network != network || now.hideExpired != hideExpired) start.value = Start(null, network, hideExpired, 0)
    }

    private companion object {
        const val PAGE = 50
        /** Twice what Paging needs at the least (a page and the reach either side, 150), so a fling has room before a page goes. */
        const val MAX_HELD = 300
        const val CHANGE_MS = 150L
    }
}
