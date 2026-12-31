package io.github.engineerdilnawaz.landrop.ui

import io.github.engineerdilnawaz.landrop.core.Attachment
import io.github.engineerdilnawaz.landrop.core.Message
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Photos someone shares in the Wi-Fi Lounge show as one album on the phones that haven't fetched them yet, as on the
 * sender's, instead of a card per photo that only came together once downloaded.
 */
class AlbumFoldTest {
    private val now = System.currentTimeMillis()

    private fun lounge(id: String, at: Long, mime: String = "image/jpeg", expiresAt: Long = now + 3_600_000) = Message(
        id, "group", "panda", "Brave Panda", at, null, null, delivered = true,
        attachment = Attachment("$id.jpg", 1_000, mime, null, "uploading", expiresAt = expiresAt, holder = "panda", thumb = "data:image/jpeg;base64,AA=="),
    )

    private fun folded(messages: List<Message>) = fold(messages) { attachOf(it, { java.io.File(it) }, null, here = true) }

    @Test
    fun photosNotFetchedYetShowAsOneAlbumOfferingToDownloadThemAll() {
        val f = folded(listOf(lounge("a", now - 3_000), lounge("b", now - 2_000), lounge("c", now - 1_000)))
        assertEquals(1, f.messages.size)
        val album = f.attachments[f.messages.single().id] as Attach.Album
        assertEquals(3, album.tiles.size)
        assertTrue("each tile shows its sender's preview", album.tiles.all { it.thumb != null })
        assertEquals(listOf("a", "b", "c"), album.fetch)
        assertEquals(3_000L, album.fetchSize)
    }

    @Test
    fun anExpiredOneKeepsItsOwnCardSayingSo() {
        val f = folded(listOf(lounge("a", now - 3_000, expiresAt = now - 1), lounge("b", now - 2_000), lounge("c", now - 1_000)))
        assertEquals(2, f.messages.size)
        assertTrue(f.attachments["a"] is Attach.File)
        assertEquals(listOf("b", "c"), (f.attachments["b"] as Attach.Album).fetch)
    }

    // A pick of thousands takes minutes to send: by its id it stays one album, where the minute's gap broke it into many,
    // and two picks sent moments apart stay two.
    @Test
    fun aPickIsOneAlbumByItsIdHoweverLongItTook() {
        fun picked(id: String, at: Long, album: String?) = lounge(id, at).copy(albumId = album)
        val start = now - 600_000
        assertEquals(1, folded(listOf(picked("a", start, "x"), picked("b", start + 90_000, "x"), picked("c", start + 200_000, "x"))).messages.size)
        assertEquals(2, folded(listOf(picked("a", start, "x"), picked("b", start + 1, "x"), picked("c", start + 2, "y"), picked("d", start + 3, "y"))).messages.size)
        assertEquals(2, folded(listOf(picked("a", start, null), picked("b", start + 1, "x"), picked("c", start + 2, "x"))).messages.size)
    }

    // A pick of ten thousand is read only as far as its bubble draws: it still says how many it holds, deleting or
    // forwarding it still acts on all of it, and its ring counts the ones not read.
    @Test
    fun aBigAlbumReadInPartStillStandsForAllOfIt() {
        fun picked(id: String, at: Long) = lounge(id, at).copy(albumId = "x", delivered = false)
        val ids = (0 until 10_000).map { "m$it" }
        val rest = io.github.engineerdilnawaz.landrop.core.AlbumRest(ids, count = 10_000, ready = 5_000, delivered = false, streams = 0, stoppedStreams = 0)
        val shown = listOf(picked("m0", now - 4_000), picked("m1", now - 3_000), picked("m2", now - 2_000), picked("m9999", now - 1_000))
        val f = fold(shown, mapOf("x" to rest), progressOf = { if (it == "m7000") 0.5f else null }) { attachOf(it, { java.io.File(it) }, null, here = true) }
        assertEquals(1, f.messages.size)
        val album = f.attachments[f.messages.single().id] as Attach.Album
        assertEquals(10_000, album.count)
        assertTrue(album.partial)
        assertEquals(ids, f.expand(listOf(f.messages.single().id)))
        assertEquals(5_000.5f / 10_000, album.sending!!, 1e-6f)
        assertEquals("it sits where its last one arrived", now - 1_000, f.messages.single().createdAt)
    }

    private fun words(id: String, at: Long, text: String = "look at this") = Message(id, "group", "panda", "Brave Panda", at, text, null, delivered = true)

    // Words sent with a single photo are its caption: one bubble, as on the sender's, not a photo and then a text.
    @Test
    fun aSinglePhotoTakesTheWordsSentWithItAsItsCaption() {
        val f = folded(listOf(lounge("a", now - 2_000), words("w", now - 1_999)))
        assertEquals(1, f.messages.size)
        assertEquals("look at this", f.messages.single().text)
        assertEquals(listOf("a", "w"), f.expand(listOf("a")))
    }

    // A reply with a picked photo carries the quote on the photo and its words just after: still one bubble.
    @Test
    fun aQuotingPhotoStillTakesItsCaption() {
        val quoting = lounge("a", now - 2_000).copy(replyTo = io.github.engineerdilnawaz.landrop.core.ReplyTo("q", "self", "You", "LANDrop-Test.apk"))
        val f = folded(listOf(quoting, words("w", now - 1_999)))
        assertEquals(1, f.messages.size)
        assertEquals("look at this", f.messages.single().text)
        assertEquals("q", f.messages.single().replyTo?.id)
    }

    // Only words that come just after it: a later reply is its own message.
    @Test
    fun wordsLongAfterASinglePhotoStayTheirOwnMessage() {
        val f = folded(listOf(lounge("a", now - 60_000), words("w", now)))
        assertEquals(2, f.messages.size)
    }

    private fun streamed(id: String, at: Long, mime: String = "image/jpeg") = Message(
        id, "pair:s25", "s25", "S25", at, null, null, delivered = true,
        attachment = Attachment("$id.jpg", 1_000, mime, null, "live", thumb = "data:image/jpeg;base64,AA=="),
    )

    // Photos streamed together show as one album, as photos copied over do, each tile from its sender's preview.
    @Test
    fun photosStreamedTogetherShowAsOneAlbum() {
        val f = folded(listOf(streamed("a", now - 3_000), streamed("b", now - 2_000)))
        assertEquals(1, f.messages.size)
        val album = f.attachments["a"] as Attach.Album
        assertTrue(album.tiles.all { it.thumb != null })
    }

    private fun copied(id: String, at: Long, mime: String) = Message(
        id, "pair:s25", "s25", "S25", at, null, null, delivered = true,
        attachment = Attachment("$id.pdf", 1_000, mime, "ab".repeat(32), "ready"),
    )

    // A bunch of files sent together is one grid too, as photos are, rather than a card each down the chat.
    @Test
    fun filesSentTogetherShowAsOneAlbumWithNoPhotoAmongThem() {
        // Which messages fold is the same whatever each file looks like, so none is worked out here (that needs a device).
        val f = fold(listOf(copied("a", now - 3_000, "application/pdf"), copied("b", now - 2_000, "application/zip"), copied("c", now - 1_000, "text/plain"))) { null }
        assertEquals(1, f.messages.size)
        assertEquals(3, (f.attachments["a"] as Attach.Album).tiles.size)
    }

    // A song sent with photos is in their grid as a file, but a voice note is something said: it keeps its own bubble.
    @Test
    fun audioFilesJoinTheirAlbumButVoiceNotesDoNot() {
        val song = { id: String, at: Long -> copied(id, at, "audio/mpeg") }
        val voice = copied("v", now - 2_000, "audio/mp4").let { it.copy(attachment = it.attachment!!.copy(name = "Voice message.m4a")) }
        val f = fold(listOf(streamed("a", now - 4_000), song("b", now - 3_000), voice, song("c", now - 1_000), song("d", now - 500))) { null }
        assertEquals(listOf("a", "v", "c"), f.messages.map { it.id })
    }

    // Stopped by its sender, an album streamed here stays one album, each tile its picture (blurred when drawn), saying
    // it's stopped: nothing in the chat moves as it's stopped and shared again.
    @Test
    fun photosStreamedTogetherStayOneAlbumWhenStopped() {
        val stopped = { id: String, at: Long -> streamed(id, at).let { it.copy(attachment = it.attachment!!.copy(stopped = true)) } }
        val f = folded(listOf(stopped("a", now - 3_000), stopped("b", now - 2_000)))
        assertEquals(1, f.messages.size)
        val album = f.attachments["a"] as Attach.Album
        assertTrue(album.tiles.all { it.thumb != null && it.stopped })
        assertEquals(StreamLabel("Stream · stopped", StreamState.Stopped), album.streamLabel(mine = false))
    }

    // A streamed document sent with photos is in their album, as on the laptops, not a card of its own beside it: a
    // pick is one bubble, and stopping it stops all of it.
    @Test
    fun aStreamedDocumentJoinsItsAlbum() {
        val f = folded(listOf(streamed("a", now - 3_000), streamed("b", now - 2_000, mime = "application/pdf")))
        assertEquals(1, f.messages.size)
        assertEquals(listOf("a", "b"), f.members["a"])
    }
}
