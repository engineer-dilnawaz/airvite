package io.github.engineerdilnawaz.landrop.crypto

import io.github.engineerdilnawaz.landrop.crypto.PairCrypto as C
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

/**
 * A streamed file is read in runs of pieces, each sealed for the one device asking. Only that device may open them,
 * and nobody between may move, swap, drop or change a piece unnoticed: a video that played wrong bytes would be worse
 * than one that stopped.
 */
class StreamPiecesTest {
    private val key = ByteArray(32) { it.toByte() }
    private val label = "landrop-stream:abc"
    private val piece = C.STREAM_PIECE
    // Three whole pieces and a short last one.
    private val file = ByteArray(piece * 3 + 1000) { (it * 31).toByte() }
    private val size = file.size.toLong()

    private fun seal(from: Long, to: Long, sealLabel: String = label): ByteArray = ByteArrayOutputStream().also {
        C.sealPieces(key, sealLabel, size, from, to, ByteArrayInputStream(file, (from * piece).toInt(), file.size), it)
    }.toByteArray()

    private fun open(sealed: ByteArray, from: Long, to: Long, openKey: ByteArray = key): ByteArray = ByteArrayOutputStream().also { out ->
        C.openPieces(openKey, label, size, from, to, ByteArrayInputStream(sealed)) { _, bytes -> out.write(bytes) }
    }.toByteArray()

    @Test fun `any run of pieces comes back as the file's own bytes`() {
        assertEquals(4, C.pieceCount(size))
        for ((from, to) in listOf(0L to 3L, 1L to 2L, 3L to 3L, 0L to 0L)) {
            val sealed = seal(from, to)
            assertEquals(C.sealedPiecesSize(size, from, to), sealed.size.toLong())
            val end = minOf(file.size, ((to + 1) * piece).toInt())
            assertArrayEquals(file.copyOfRange((from * piece).toInt(), end), open(sealed, from, to))
        }
    }

    @Test fun `a changed byte, another key or another file's pieces are refused`() {
        val sealed = seal(1, 2)
        assertThrows(Exception::class.java) { open(sealed.copyOf().also { it[20] = (it[20] + 1).toByte() }, 1, 2) }
        assertThrows(Exception::class.java) { open(sealed, 1, 2, ByteArray(32)) }
        assertThrows(Exception::class.java) { open(seal(1, 2, "landrop-stream:other"), 1, 2) }
    }

    @Test fun `pieces passed off as others, or a stream cut short or made longer, are refused`() {
        // Piece 1 claimed as piece 2.
        assertThrows(Exception::class.java) { open(seal(1, 1), 2, 2) }
        // Piece 2 isn't the file's last, so it can't end it.
        assertThrows(Exception::class.java) { open(seal(2, 2), 3, 3) }
        val sealed = seal(0, 1)
        assertThrows(Exception::class.java) { open(sealed.copyOf(sealed.size - 10), 0, 1) }
        assertThrows(Exception::class.java) { open(sealed + byteArrayOf(1), 0, 1) }
    }
}
