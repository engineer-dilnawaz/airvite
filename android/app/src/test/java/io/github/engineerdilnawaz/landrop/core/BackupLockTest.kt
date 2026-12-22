package io.github.engineerdilnawaz.landrop.core

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The recovery key is the only way into a locked backup after Clear storage, typed back by hand, maybe months later:
 * however it's typed it must open the backup, and no other key may.
 */
class BackupLockTest {
    @Test
    fun aRecoveryKeyTypedInLowerCaseWithSpacesInsteadOfDashesStillOpensTheBackup() {
        val key = BackupLock.newRecoveryKey()
        val typed = " " + key.lowercase().replace("-", " ") + " "
        assertArrayEquals(BackupLock.keyFor(key).encoded, BackupLock.keyFor(typed).encoded)
    }

    @Test
    fun anotherKeyDoesNotOpenIt() {
        val key = BackupLock.newRecoveryKey()
        assertFalse(BackupLock.keyFor(key).encoded.contentEquals(BackupLock.keyFor(BackupLock.newRecoveryKey()).encoded))
    }

    // No 0/O or 1/I in a key, so a hand-written copy can't be misread.
    @Test
    fun aNewKeyIsThirtyTwoCharactersWithNothingToMixUp() {
        val key = BackupLock.newRecoveryKey()
        assertEquals(32, BackupLock.normalize(key).length)
        assertFalse(key.any { it in "0O1I" })
    }

    // Save and share sends the key inside a message; pasting that whole message back must still unlock the backup,
    // not take "LANDROPRECOVERYKEY…" as the key (an owner's report from 0.2.22).
    @Test
    fun theKeyIsFoundInTheMessageItWasSharedIn() {
        val key = BackupLock.newRecoveryKey()
        val shared = "LANDrop recovery key (SM-S731B): $key\nNeeded to restore a locked LANDrop backup."
        assertEquals(BackupLock.normalize(key), BackupLock.findKey(shared))
        assertEquals(BackupLock.normalize(key), BackupLock.findKey(key.lowercase().replace("-", " ")))
        assertEquals(BackupLock.normalize(key), BackupLock.findKey(BackupLock.normalize(key)))
    }

    // Anything else copied isn't mistaken for a key, so the clipboard history keeps it.
    @Test
    fun ordinaryTextHasNoKey() {
        assertEquals(null, BackupLock.findKey("Meeting at 3 in room B, bring the slides"))
        assertEquals(null, BackupLock.findKey("A57V-RDM2-QNWS"))
    }

    // A long link's coded part can hold 32 key letters in a row; taken as a key, the link was never kept or shared
    // (a tester's Google search link, 0.2.27).
    @Test
    fun aLongLinkIsNotTakenForAKey() {
        val link = "https://www.google.com/search?q=color+hex&oq=color&gs_lcrp=EgZjaHJvbWUqBggBECMYJzIGCAAQRRg5MgYIARAjGCcyBggCECMYJzINCAMQABiRAhiABBiKBTIQCAQQABiRAhixAxiABBiKBTIQCAUQABiRAhixAxiABBiKBTISCAYQABhDGIMBGLEDGIAEGIoFMg8IBxAAGEMYsQMYgAQYigUyCggIEAAYsQMYgAQyDQgJEAAYgwEYsQMYgAQyCggKEAAYsQMYgAQyCggLEAAYsQMYgAQyBwgMEAAYgAQyDQgNEAAYgwEYsQMYgAQyDQgOEAAYgwEYsQMYgATSAQgyNjMwajBqOagCDrACAfEFhcPPA_odvBQ&client=ms-android-samsung-a1-terr1-rvo0cqb&sourceid=chrome-mobile&source=chrome.ob&ie=UTF-8"
        assertEquals(null, BackupLock.findKey(link))
        assertTrue(shouldAutoShare(link, AutoShare(links = true)))
    }
}
