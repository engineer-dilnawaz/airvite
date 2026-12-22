package io.github.engineerdilnawaz.landrop.core

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json

/** Every kind of entry in Notifications. A request's entry changes kind as it's answered, so it stays for reference. */
enum class NoteKind {
    PairRequest, PairAsked, Paired, PairDeclined, PairRefused, PairEnded, Unpaired,
    HistoryRequest, HistorySent, HistoryRefused,
    HistoryAsked, HistoryAllowed, HistoryRestored, HistoryDeclined, HistoryEmpty,
    ClipCopied, ClipUnshared, Joined,
    GroupAdded,
}

/**
 * One entry. [id] is the request's id where there is one, so its entry is updated in place (a group's id for being
 * added to it); [count] is messages; [excerpt] is the clip's words or the group's name, quoted under it.
 */
@Serializable
data class Note(val id: String, val kind: NoteKind, val deviceId: String, val name: String, val at: Long, val count: Int? = null, val excerpt: String? = null)

/** What happened, kept across restarts for the Notifications list: newest first, the last [MAX] kept, as on the laptops. */
class NoteLog(private val store: Store) {
    private val json = Json { ignoreUnknownKeys = true }
    private val _notes = MutableStateFlow(
        store.setting(KEY)?.let { runCatching { json.decodeFromString<List<Note>>(it) }.getOrNull() }.orEmpty(),
    )
    val notes: StateFlow<List<Note>> = _notes
    // Which entries have been read, by their Notifications key, kept so Mark all read sticks.
    private val _read = MutableStateFlow(
        store.setting(READ_KEY)?.let { runCatching { json.decodeFromString<Set<String>>(it) }.getOrNull() }.orEmpty(),
    )
    val read: StateFlow<Set<String>> = _read

    @Synchronized
    fun markRead(keys: Collection<String>) {
        if (_read.value.containsAll(keys)) return
        // Only keys still listed are kept, so the set never outgrows the log.
        val listed = _notes.value.map { "log:${it.id}:${it.kind}" }.toSet()
        _read.value = (_read.value + keys).filter { it in listed || it in keys }.toSet()
        store.setSetting(READ_KEY, json.encodeToString(_read.value))
    }

    @Synchronized
    fun add(id: String, kind: NoteKind, deviceId: String, name: String, count: Int? = null, excerpt: String? = null) {
        _notes.value = (listOf(Note(id, kind, deviceId, name, System.currentTimeMillis(), count, excerpt?.take(200))) + _notes.value.filter { it.id != id }).take(MAX)
        store.setSetting(KEY, json.encodeToString(_notes.value))
    }

    private companion object {
        const val KEY = "notes"
        const val READ_KEY = "notes.read"
        const val MAX = 100
    }
}
