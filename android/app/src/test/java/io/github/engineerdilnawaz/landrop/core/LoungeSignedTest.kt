package io.github.engineerdilnawaz.landrop.core

import io.github.engineerdilnawaz.landrop.crypto.PairCrypto
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Anyone on the Wi-Fi can hand the Lounge a card, so a signed message may only be changed or deleted by whoever signed
 * it, while LANDrops from before signing keep working as they did. The same rule as the laptops' loungeCardAllowed.
 */
class LoungeSignedTest {
    private val phone = PairCrypto.newIdentity()
    private val other = PairCrypto.newIdentity()
    private val said = LoungeMessage("3a1f6c2e-9b4d-4e7a-8c5f-2d1e0b9a8c7d", phone.id, "Pixel", 1_796_486_853_010L, "Meet at 5")
    private val deletion = said.copy(text = LOUNGE_DELETED_TEXT, editedAt = 1_796_486_900_000L, deleted = true)
    private fun allowed(card: LoungeMessage, kept: Boolean, keptSigner: String?, selfSigned: Boolean = true) =
        loungeCardAllowed(card, loungeSigner(card), kept, keptSigner, selfSigned)

    @Test fun theSignerDeletesTheirOwn() {
        // The phone that said it deletes it for everyone.
        assertTrue(allowed(deletion.signedBy(phone), kept = true, keptSigner = phone.id))
    }

    @Test fun nobodyElseDeletesOrEditsASignedMessage() {
        // Another key, or no signature at all, can't touch what the phone signed.
        assertFalse(allowed(deletion.signedBy(other), kept = true, keptSigner = phone.id))
        assertFalse(allowed(deletion, kept = true, keptSigner = phone.id))
        assertFalse(allowed(said.copy(text = "Meet at 6", editedAt = 1L), kept = true, keptSigner = phone.id))
        // Changed after it was signed: its signature no longer checks.
        assertFalse(allowed(said.copy(text = "Meet at 6").let { it.signedBy(phone).copy(text = "Meet at 7") }, kept = false, keptSigner = null))
    }

    @Test fun anotherKeyCantSpeakForADeviceThatSignsForItself() {
        // A new message claiming to be the phone's, signed by someone else's key, once the phone is known to sign.
        assertFalse(allowed(said.copy(id = "x").signedBy(other), kept = false, keptSigner = null, selfSigned = true))
        // A laptop signing for its browser guest (no key of their own) is how guests' words travel.
        assertTrue(allowed(said.copy(senderId = "a-guest").signedBy(other), kept = false, keptSigner = null, selfSigned = false))
    }

    @Test fun olderLandropsStillComeThroughButCantDeleteForEveryone() {
        // 0.2.22 signs nothing: its words and edits are kept as before.
        assertTrue(allowed(said, kept = false, keptSigner = null))
        assertTrue(allowed(said.copy(text = "Meet at 6", editedAt = 1L), kept = true, keptSigner = null))
        // But no deletion for everyone of an unsigned message, signed or not, nor an unsigned one for anything.
        assertFalse(allowed(deletion.signedBy(phone), kept = true, keptSigner = null))
        assertFalse(allowed(deletion, kept = false, keptSigner = null))
    }
}
