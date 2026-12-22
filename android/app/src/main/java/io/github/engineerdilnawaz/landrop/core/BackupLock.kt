package io.github.engineerdilnawaz.landrop.core

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import java.security.MessageDigest
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/**
 * The backup lock, a choice in Settings: the backup is encrypted with a recovery key only the user keeps, not the key
 * built into the app. After Clear storage nothing the app held survives (Android's key vault included), so the
 * recovery key is the only way back in: lose it and the backup can't be opened, by design.
 *
 * Day to day the phone still needs it to write each backup, so it's kept sealed by Android's key vault (a key that never
 * leaves it and goes with the app's data), never as plain words.
 */
object BackupLock {
    private const val ALIAS = "landrop-backup-lock"
    private const val ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"

    /** A new recovery key: 32 characters (160 bits), in groups of four, with no 0/O or 1/I to mix up. */
    fun newRecoveryKey(): String {
        val random = SecureRandom()
        return (1..32).map { ALPHABET[random.nextInt(ALPHABET.length)] }.chunked(4).joinToString("-") { it.joinToString("") }
    }

    /** The key as typed back: case, spaces and dashes don't matter. */
    fun normalize(typed: String): String = typed.uppercase().filter { it in ALPHABET }

    /**
     * A recovery key in any text, as its 32 characters: the key itself, or the message it was saved or shared in
     * ("LANDrop recovery key (SM-S731B): A57V-…"), whose other letters would otherwise be taken as part of it.
     */
    fun findKey(text: String): String? = KEY_IN_TEXT.find(text.uppercase())?.value?.let(::normalize)

    // Standing on its own: 32 key letters inside a longer run (a long link's code, say) are no key.
    private val KEY_IN_TEXT = Regex("(?<![A-Z0-9])[A-HJ-NP-Z2-9]{4}(?:[- ]?[A-HJ-NP-Z2-9]{4}){7}(?![A-Z0-9])")

    /** The encryption key a recovery key stands for. */
    fun keyFor(recovery: String): SecretKeySpec =
        SecretKeySpec(MessageDigest.getInstance("SHA-256").digest("LANDrop backup lock 1:${normalize(recovery)}".toByteArray()), "AES")

    /** Seals the recovery key with the vault's key, for keeping in the app's settings. */
    fun seal(recovery: String): String {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.ENCRYPT_MODE, vaultKey()) }
        return Base64.encodeToString(cipher.iv + cipher.doFinal(recovery.toByteArray()), Base64.NO_WRAP)
    }

    /** The recovery key back from its seal, or null if the vault can't open it. */
    fun open(sealed: String): String? = runCatching {
        val raw = Base64.decode(sealed, Base64.NO_WRAP)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.DECRYPT_MODE, vaultKey(), GCMParameterSpec(128, raw, 0, 12)) }
        String(cipher.doFinal(raw, 12, raw.size - 12))
    }.getOrNull()

    /** Drops the vault's key, so a recovery key sealed before can never be opened again; a new one is made when needed. */
    fun forget() {
        KeyStore.getInstance("AndroidKeyStore").apply { load(null) }.deleteEntry(ALIAS)
    }

    private fun vaultKey(): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getKey(ALIAS, null) as? SecretKey)?.let { return it }
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").apply {
            init(
                KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                    .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                    .setKeySize(256).build(),
            )
        }.generateKey()
    }
}
