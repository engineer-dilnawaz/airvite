package io.github.engineerdilnawaz.landrop.ui

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import androidx.paging.Pager
import androidx.paging.PagingConfig
import androidx.paging.PagingSource
import androidx.paging.PagingState
import androidx.paging.cachedIn
import io.github.engineerdilnawaz.landrop.core.Bubble
import io.github.engineerdilnawaz.landrop.core.BubbleAt
import io.github.engineerdilnawaz.landrop.core.Store
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.FlowPreview
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.sample
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** Where a chat's next page starts: older or newer than a bubble, or around one (a page opened on a message). */
sealed interface ChatKey {
    data class Older(val at: BubbleAt) : ChatKey
    data class Newer(val at: BubbleAt) : ChatKey
    data class Around(val at: BubbleAt) : ChatKey
}

/**
 * A chat's bubbles, newest first, a page at a time (Jetpack Paging): read from where you are as you scroll either way,
 * and read again around where you are when anything changes. A page never ends inside an album grouped by time (sent
 * before albums had ids) or between a photo and its caption, so neither is ever cut in two.
 */
class ChatSource(private val store: Store, private val chatId: String, private val network: () -> String?) : PagingSource<ChatKey, Bubble>() {

    override suspend fun load(params: LoadParams<ChatKey>): LoadResult<ChatKey, Bubble> = withContext(Dispatchers.IO) {
        runCatching {
            val net = network()
            val n = params.loadSize
            when (val key = params.key) {
                // From the newest: nothing newer.
                null -> older(net, null, false, n).let { (got, more) -> page(got, newer = null, older = more) }
                is ChatKey.Older -> older(net, key.at, false, n).let { (got, more) -> page(got, newer = got.firstOrNull()?.let { ChatKey.Newer(it.at) }, older = more) }
                is ChatKey.Newer -> {
                    val (got, more) = newer(net, key.at, n)
                    page(got, newer = if (more) got.firstOrNull()?.let { ChatKey.Newer(it.at) } else null, older = true)
                }
                is ChatKey.Around -> {
                    val (after, more) = newer(net, key.at, n / 2)
                    val (from, older) = older(net, key.at, true, n - n / 2)
                    val got = after + from
                    page(got, newer = if (more) got.firstOrNull()?.let { ChatKey.Newer(it.at) } else null, older = older)
                }
            }
        }.getOrElse { LoadResult.Error(it) }
    }

    private fun page(got: List<Bubble>, newer: ChatKey?, older: Boolean): LoadResult<ChatKey, Bubble> =
        LoadResult.Page(got, prevKey = newer, nextKey = if (older) got.lastOrNull()?.let { ChatKey.Older(it.at) } else null)

    /** Up to `n` bubbles older than `from` (or the newest), and whether there are more. */
    private fun older(net: String?, from: BubbleAt?, andAt: Boolean, n: Int): Pair<List<Bubble>, Boolean> {
        val got = store.bubbles(chatId, n + 1, net, olderThan = from, andAt = andAt).toMutableList()
        if (got.size <= n) return got to false
        // One more was read to see whether the page's oldest goes on into it. While it does, more are read, more each time:
        // one at a time, an album of thousands sent before albums had ids took thousands of reads.
        val ahead = ArrayDeque(listOf(got.removeAt(got.lastIndex)))
        var batch = n
        while (true) {
            val next = ahead.removeFirstOrNull() ?: run {
                ahead.addAll(store.bubbles(chatId, batch, net, olderThan = got.last().at))
                batch *= 2
                ahead.removeFirstOrNull() ?: return got to false
            }
            if (!joined(next, got.last())) return got to true
            got += next
        }
    }

    /** Up to `n` bubbles just newer than `from`, newest first, and whether there are more still newer. */
    private fun newer(net: String?, from: BubbleAt, n: Int): Pair<List<Bubble>, Boolean> {
        val got = store.bubbles(chatId, n + 1, net, newerThan = from).toMutableList()
        if (got.size <= n) return got to false
        // As older() does, the other way.
        val ahead = ArrayDeque(listOf(got.removeAt(0)))
        var batch = n
        while (true) {
            val next = ahead.removeFirstOrNull() ?: run {
                ahead.addAll(store.bubbles(chatId, batch, net, newerThan = got.first().at).asReversed())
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
    override fun getRefreshKey(state: PagingState<ChatKey, Bubble>): ChatKey? {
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
 * once instead of reading it again. `network` is the Lounge's chosen Wi-Fi, read with each page.
 */
@OptIn(ExperimentalCoroutinesApi::class, FlowPreview::class)
class ChatPages(private val store: Store, private val chatId: String, private val network: () -> String?) : ViewModel() {
    private var source: ChatSource? = null
    /** Where the pages start: null for the newest, or a bubble jumped to; the count starts them again for the same one. */
    private val start = MutableStateFlow<Pair<BubbleAt?, Int>>(null to 0)

    val pages = start.flatMapLatest { (at, _) ->
        Pager(PagingConfig(pageSize = PAGE, prefetchDistance = PAGE, initialLoadSize = PAGE * 2, enablePlaceholders = false), initialKey = at?.let(ChatKey::Around)) {
            ChatSource(store, chatId, network).also { source = it }
        }.flow
    }.cachedIn(viewModelScope)

    init {
        // Anything stored reads the pages around where you are again; during a transfer at most a few times a second.
        viewModelScope.launch { store.changes.drop(1).sample(CHANGE_MS).collect { source?.invalidate() } }
    }

    /** Pages from bubble `at` (a message jumped to that isn't loaded), or from the newest again when null. */
    fun startAt(at: BubbleAt?) { start.value = at to start.value.second + 1 }

    private companion object {
        const val PAGE = 50
        const val CHANGE_MS = 150L
    }
}
