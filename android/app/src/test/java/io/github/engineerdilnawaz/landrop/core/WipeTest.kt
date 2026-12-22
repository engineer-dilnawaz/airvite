package io.github.engineerdilnawaz.landrop.core

import java.io.File
import java.nio.file.Files
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * AirVite's go-live starts everyone clean: nothing said or shared before carries over, but who you are, how the app
 * looks and who you're paired with stay, so people don't have to set up or pair again.
 */
class WipeTest {
    // Runs once: on data from before generations existed, or an older one; never again once marked.
    @Test
    fun runsOnlyOnOlderData() {
        assertTrue(Wipe.due(null))
        assertTrue(Wipe.due("0"))
        assertTrue(Wipe.due("garbage"))
        assertFalse(Wipe.due(Wipe.DATA_GENERATION.toString()))
        assertFalse(Wipe.due((Wipe.DATA_GENERATION + 1).toString()))
    }

    // Every chat, the Lounge, groups and the clipboard go; paired devices, their routes and the settings table don't.
    @Test
    fun clearsContentTablesOnly() {
        for (t in listOf("messages", "trash", "trash_at", "forgotten", "lounge_forgotten", "lounge_seen", "outbox", "reads", "clips", "copies", "chat_events", "groups", "group_members")) {
            assertTrue(t, t in Wipe.TABLES)
        }
        for (t in listOf("devices", "routes", "kv", "nonces")) assertFalse(t, t in Wipe.TABLES)
    }

    // Drafts, the Copied list, notes, per-message marks and the recovery key go; identity, name and preferences stay.
    @Test
    fun deletesContentKeysKeepsSettings() {
        val deleted = listOf(
            "setting.draft:abc", "setting.copied_history", "setting.copied_seen", "setting.clip_of:1", "setting.downloaded:m1",
            "setting.forwarded_to", "setting.history_asks", "setting.history_asked:d1", "setting.stream_told:m1",
            "setting.stream_kept:m1", "setting.notes", "setting.notes.read", "setting.backup_lock", "setting.restore_offer", "seen_edits",
        )
        for (k in deleted) assertTrue(k, Wipe.isContent(k))
        val kept = listOf(
            "private_key", "public_key", "name", "pair_mode", "proves.d1", "network_name.n1",
            "setting.theme", "setting.accent", "setting.wallpaper", "setting.text_size", "setting.avatar", "setting.avatar_at",
            "setting.name_source", "setting.notify", "setting.last_port", "setting.backup_tree", "setting.lounge_network",
            "setting.no_groups:d1", "setting.streams:d1", "setting.relay_guests:d1", "setting.${Wipe.MARKER}",
        )
        for (k in kept) assertFalse(k, Wipe.isContent(k))
    }

    // The chats' files go but the folder's .nomedia stays (else they'd show in the Gallery); whole content folders empty.
    @Test
    fun deletesChatFilesAndContentFolders() {
        val root = Files.createTempDirectory("wipe").toFile()
        try {
            val chatFiles = File(root, "Files").apply { mkdirs() }
            File(chatFiles, ".nomedia").createNewFile()
            File(chatFiles, "msg1").writeText("x")
            File(chatFiles, "msg2.part").writeText("x")
            val clips = File(root, "clips").apply { mkdirs() }
            File(clips, "c1").writeText("x")
            val cache = File(root, "cache").apply { mkdirs() }
            File(cache, "previews").mkdirs()
            File(cache, "previews/m1.jpg").writeText("x")
            val avatar = File(root, "avatar.jpg").apply { writeText("me") }
            val avatars = File(root, "avatars").apply { mkdirs() }
            File(avatars, "d1").writeText("them")

            Wipe.deleteFiles(listOf(chatFiles, File(root, "missing")), listOf(clips, cache))

            assertEquals(listOf(".nomedia"), chatFiles.list()!!.toList())
            assertEquals(0, clips.list()!!.size)
            assertEquals(0, cache.list()!!.size)
            assertTrue(avatar.exists())
            assertTrue(File(avatars, "d1").exists())
        } finally {
            root.deleteRecursively()
        }
    }
}
