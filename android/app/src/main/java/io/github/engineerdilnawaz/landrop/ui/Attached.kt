package io.github.engineerdilnawaz.landrop.ui

import android.net.Uri
import io.github.engineerdilnawaz.landrop.core.Message

/**
 * How the chat draws a message's file, from what's stored: a photo or video once its picture is on this phone (this
 * phone's own from where it was picked, until it's copied in), audio to play, else its card, saying how far it's got.
 * `progress` is how far it's copied in, sent or fetched now; `here` is whether its sender is on this Wi-Fi now.
 */
fun attachOf(
    m: Message, file: (String) -> java.io.File, progress: Float?, here: Boolean, holderAt: (String) -> String? = { null },
    /** Where a file streamed to this phone plays from, its sender being here; null when they aren't. */
    streamAt: (String) -> String? = { null },
    /** One of this phone's own streamed files the other side saved a copy of: no longer streaming from here. */
    kept: Boolean = false,
    /** Where a sharp preview made here of a photo or video not here yet is (see Previews). */
    previewAt: (String) -> String? = { null },
    /** Where a file streamed to this phone's small picture is read, its sender being here (see StreamProxy). */
    smallAt: (String) -> String? = { null },
): Attach? {
    val a = m.attachment?.takeUnless { it.removed } ?: return null
    val mine = m.senderId == "self"
    // Streamed to this phone: its sender's preview and a card, played or saved from them while they're here.
    if (!mine && a.live) {
        // Stopped by its sender: nothing of it to play or save until they share it again. Its picture stays where it was,
        // softly blurred, rather than swapped for a card and back each time it's stopped and shared again.
        if (a.stopped) return Attach.File(a.name, a.size, FileState.Remote, video = a.mimeType.startsWith("video/"), streamed = true, unshared = true, thumb = a.thumb)
        val url = streamAt(m.id)
        // A song or recording with its sender here: its player, playing straight from them, as one kept here does.
        if (url != null && progress == null && a.mimeType.startsWith("audio/")) return Attach.Audio(a.name, a.seconds ?: 0, a.size, url)
        return Attach.File(
            a.name, a.size, if (progress != null) FileState.Sending else FileState.Remote, progress ?: 0f, null,
            note = if (progress != null) null else if (url == null) "offline" else m.senderName,
            download = progress == null && url != null, thumb = a.thumb, video = a.mimeType.startsWith("video/"), stream = url, streamed = true,
            preview = previewAt(m.id), small = url?.let { smallAt(m.id) },
        )
    }
    val uri = when {
        a.ready -> Uri.fromFile(file(m.id)).toString()
        mine -> a.source
        else -> null
    }
    // A Wi-Fi Lounge file not here yet: its card, to Download, or saying why it can't be.
    if (!mine && a.holder != null && !a.ready) {
        // Stopped by its sender: the card a stream stopped by its sender gets, nothing of it to show or fetch.
        if (a.stopped) return Attach.File(a.name, a.size, FileState.Remote, video = a.mimeType.startsWith("video/"), streamed = true, unshared = true)
        val note = when {
            progress != null || a.status == "uploading" -> null
            a.ended -> "expired"
            a.wanted -> "waiting for ${m.senderName}"
            holderAt(a.holder) == null -> "offline"
            else -> m.senderName
        }
        val state = if (progress != null) FileState.Sending else FileState.Remote
        return Attach.File(
            a.name, a.size, state, progress ?: 0f, null, note = note, download = state == FileState.Remote && !a.wanted && !a.ended,
            // Gone from its sender: no preview of what can no longer be had.
            thumb = a.thumb.takeUnless { a.ended || a.stopped }, video = a.mimeType.startsWith("video/"),
            stream = holderAt(a.holder).takeUnless { a.ended || a.stopped }?.let { it + io.github.engineerdilnawaz.landrop.core.Routes.loungeFile(m.id) },
            held = true, preview = previewAt(m.id).takeUnless { a.ended || a.stopped },
        )
    }
    // This phone's own Lounge file: offered until you stop it; one shared before with an end says when it's past.
    val ownLounge = mine && m.chatId == io.github.engineerdilnawaz.landrop.core.LOUNGE_CHAT_ID
    val note = if (ownLounge && a.ended) (if (a.stopped) "you stopped sharing it" else "no longer offered") else null
    val state = when {
        // This phone's own streamed file is right here, where it was picked.
        a.live -> FileState.Ready
        a.status == "failed" -> FileState.Failed
        progress != null -> FileState.Sending
        a.ready -> FileState.Ready
        mine || here -> FileState.Sending
        else -> FileState.Offline
    }
    val mime = a.mimeType.lowercase()
    val seed = m.id.hashCode()
    return when {
        uri != null && state != FileState.Failed && mime.startsWith("image/") -> Attach.Photo(seed, a.ratio ?: (4f / 3f), mime == "image/gif", uri, streamed = a.live && !kept, stopped = (a.live || ownLounge) && a.ended, moves = mime == "image/gif" || mime == "image/webp", thumb = a.thumb)
        uri != null && state != FileState.Failed && mime.startsWith("video/") -> Attach.Video(seed, a.seconds ?: 0, uri, a.ratio ?: (16f / 10f), streamed = a.live && !kept, stopped = (a.live || ownLounge) && a.ended)
        // Kept here, or this phone's own streamed one, right here where it was picked or recorded: its player.
        (a.ready || (mine && a.live && uri != null)) && mime.startsWith("audio/") -> Attach.Audio(a.name, a.seconds ?: 0, a.size, uri)
        // A photo or video on its way shows its sender's small preview, with a ring, until it's here.
        else -> Attach.File(
            a.name, a.size, state, progress ?: 0f, uri.takeIf { a.ready || a.live }, note = note ?: (if (kept) "they saved a copy" else if (a.stopped) "you stopped sharing it" else "streaming from here").takeIf { a.live },
            thumb = a.thumb.takeIf { !a.ready && state != FileState.Failed }, video = mime.startsWith("video/"),
        )
    }
}

/** A chat's messages as drawn: albums folded into their first message, with what each message's file looks like. */
class Folded(
    val messages: List<Message>,
    val attachments: Map<String, Attach>,
    /** For each album, by the id it shows under: every message it stands for, its caption too. */
    val members: Map<String, List<String>>,
) {
    /** The messages `ids` stand for, albums opened up. */
    fun expand(ids: Collection<String>): List<String> = ids.flatMap { members[it] ?: listOf(it) }
}

/** Photos, videos and files sent within this long of the previous one join its album, as on the laptops. */
private const val ALBUM_GAP_MS = 60_000L
/** Words sent within this long of an album's last item are drawn as its caption. */
private const val CAPTION_GAP_MS = 10_000L

/**
 * Groups runs of two or more photos, videos and files sent in one pick (by its albumId; messages from before there was
 * one, from the same sender, each within a minute of the one before, on the same day), whether pictures, files or both,
 * as the laptops' groupAlbums does (apps/web/app/albums.ts).
 * Words sent moments after an album become its caption. `messages` is oldest first.
 */
fun fold(
    messages: List<Message>,
    /** Big albums the page holds only part of (Store.bubbles), by their albumId. */
    rests: Map<String, io.github.engineerdilnawaz.landrop.core.AlbumRest> = emptyMap(),
    /** How far each message is sent or fetched now: a big album's ring counts the ones not on the page too. */
    progressOf: (String) -> Float? = { null },
    attachOf: (Message) -> Attach?,
): Folded {
    val attachments = HashMap<String, Attach>()
    for (m in messages) attachOf(m)?.let { attachments[m.id] = it }
    // A Lounge file not here yet joins only as a photo or video it can still be fetched as (the album offers the
    // download); any other keeps its own card, with its Download, or saying it's gone.
    fun remote(m: Message) = m.attachment!!.holder != null && !m.attachment.ready
    // What's streamed to this phone joins too, as on the laptops: a photo or video shown from its sender's preview, and
    // kept when its sender stops it (blurred); any other file as its card, opened or saved from its sender.
    // A song or recording sent with others is a file in their grid; a voice note keeps its own bubble, played in the chat.
    fun albumMedia(m: Message) = m.text == null && m.attachment != null && !m.attachment.removed && !(m.attachment.mimeType.startsWith("audio/") && isVoiceName(m.attachment.name)) &&
        (!remote(m) || (!m.attachment.ended && !m.attachment.stopped && m.attachment.mimeType.let { it.startsWith("image/") || it.startsWith("video/") }))
    fun picture(m: Message) = albumMedia(m) && m.attachment!!.mimeType.let { it.startsWith("image/") || it.startsWith("video/") }
    fun samePick(prev: Message, next: Message) = next.senderId == prev.senderId &&
        if (prev.albumId != null || next.albumId != null) prev.albumId == next.albumId
        else next.createdAt - prev.createdAt <= ALBUM_GAP_MS && chatSameDay(prev.createdAt, next.createdAt)
    fun joins(prev: Message, next: Message) = albumMedia(next) && next.replyTo == null && samePick(prev, next)
    fun caption(last: Message, next: Message) = next.text != null && next.attachment == null && next.replyTo == null &&
        next.senderId == last.senderId && next.createdAt - last.createdAt <= CAPTION_GAP_MS && chatSameDay(last.createdAt, next.createdAt)

    val shown = ArrayList<Message>(messages.size)
    val members = HashMap<String, List<String>>()
    var i = 0
    while (i < messages.size) {
        var end = i + 1
        // An album deleted for everyone would leave a deleted line per photo: a run of them shows as one.
        if (messages[i].deleted) {
            while (end < messages.size && messages[end].deleted && samePick(messages[end - 1], messages[end])) end++
            val rest = messages[i].albumId?.let(rests::get)
            if (rest != null) members[messages[i].id] = rest.ids
            else if (end - i > 1) members[messages[i].id] = messages.subList(i, end).map { it.id }
            shown += messages[end - 1].copy(id = messages[i].id)
            i = end
            continue
        }
        if (albumMedia(messages[i])) while (end < messages.size && joins(messages[end - 1], messages[end])) end++
        val run = messages.subList(i, end)
        if (run.size < 2) {
            // A single photo or video takes the words sent moments after it as its caption too, in one bubble. It may
            // quote a reply: a reply with a picked photo carries the quote on the photo and its words after it.
            val m = messages[i]
            val single = m.text == null && m.attachment?.removed == false &&
                m.attachment.mimeType.let { it.startsWith("image/") || it.startsWith("video/") }
            val words = messages.getOrNull(i + 1)?.takeIf { single && !m.deleted && caption(m, it) }
            if (words == null) { shown += m; i++; continue }
            members[m.id] = listOf(m.id, words.id)
            shown += m.copy(text = words.text, createdAt = words.createdAt)
            i += 2
            continue
        }
        val words = messages.getOrNull(end)?.takeIf { caption(run.last(), it) }
        val head = run.first()
        val tiles = run.map { m ->
            val kind = attachments[m.id]
            when {
                picture(m) -> Tile(m.id.hashCode(), (kind as? Attach.Video)?.seconds ?: if (m.attachment!!.mimeType.startsWith("video/")) m.attachment.seconds ?: 0 else null,
                    uri = (kind as? Attach.Photo)?.uri ?: (kind as? Attach.Video)?.uri, thumb = m.attachment!!.thumb.takeIf { !m.attachment.ready },
                    stream = (kind as? Attach.File)?.stream, small = (kind as? Attach.File)?.small, streamed = m.attachment.live || remote(m), preview = (kind as? Attach.File)?.preview,
                    stopped = (m.attachment.live || (m.senderId == "self" && m.chatId == io.github.engineerdilnawaz.landrop.core.LOUNGE_CHAT_ID)) && m.attachment.ended, message = m.id,
                    moving = when (m.attachment.mimeType) { "image/gif" -> "gif"; "image/webp" -> "webp"; else -> null })
                // A streamed file stopped by its sender (you or them), greyed as its photos and videos are.
                else -> Tile(m.id.hashCode(), file = m.attachment!!.name, streamed = m.attachment.live, message = m.id,
                    stopped = m.attachment.live && m.attachment.ended)
            }
        }
        // While any of it is on its way, one ring shows how far the whole album has got.
        val rest = head.albumId?.let(rests::get)
        val sending = if (rest != null) {
            // A big one: what's on its way among all of it, the ones here counted whole.
            var going = 0f; var any = false
            for (id in rest.ids) progressOf(id)?.let { going += it; any = true }
            if (any) (rest.ready + going) / rest.count else null
        } else {
            // Only bytes actually moving, as a streamed album's: a copied file waiting its turn doesn't turn the ring.
            val moving = run.map { progressOf(it.id) }
            if (moving.any { it != null }) run.indices.sumOf { (moving[it] ?: if (run[it].attachment!!.ready) 1f else 0f).toDouble() }.toFloat() / run.size else null
        }
        // Still on their sender's device and not asked for yet: what the album's download fetches.
        val fetch = run.filter { remote(it) && (attachments[it.id] as? Attach.File)?.download == true }
        // As big as its sender said from its first, so its "+" never climbs as the rest arrive.
        // Your own is whole here from the moment it's sent: one of it deleted leaves no "+" waiting for it.
        val said = run.maxOf { if (it.senderId == "self") 0 else it.albumCount ?: 0 }
        attachments[head.id] = if (rest != null) Attach.Album(tiles, sending, fetch.map { it.id }, fetch.sumOf { it.attachment!!.size }, maxOf(rest.count, said), rest.streams, rest.stoppedStreams, head.albumId, here = rest.count)
            else Attach.Album(tiles, sending, fetch.map { it.id }, fetch.sumOf { it.attachment!!.size }, maxOf(tiles.size, said), albumId = head.albumId, here = tiles.size)
        members[head.id] = (rest?.ids ?: run.map { it.id }) + listOfNotNull(words?.id)
        // The album sits where its last part arrived, with the caption's words.
        shown += head.copy(text = words?.text, createdAt = (words ?: run.last()).createdAt, delivered = rest?.delivered ?: run.all { it.delivered })
        i = if (words != null) end + 1 else end
    }
    return Folded(shown, attachments, members)
}
