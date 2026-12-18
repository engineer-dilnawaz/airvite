package io.github.engineerdilnawaz.landrop.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * A fragmented MP4 (a screen recording, a web download) doesn't say its length up front; without reading it from the
 * index at its end, its player shows 0:01 and can't draw how much has loaded.
 */
class FragmentedLengthTest {
    private fun box(type: String, vararg body: ByteArray): ByteArray {
        val inner = body.fold(ByteArray(0)) { a, b -> a + b }
        return java.nio.ByteBuffer.allocate(8 + inner.size).putInt(8 + inner.size).put(type.toByteArray()).put(inner).array()
    }
    private fun ints(vararg v: Int) = v.fold(ByteArray(0)) { a, i -> a + java.nio.ByteBuffer.allocate(4).putInt(i).array() }

    /** One track, its pieces starting every `gap` of `scale`, `count` of them. */
    private fun file(scale: Int, gap: Int, count: Int, withIndex: Boolean = true): ByteArray {
        // tkhd v0: version/flags, created, modified, then the track id.
        val trak = box("trak", box("tkhd", ints(0, 0, 0, 7)), box("mdia", box("mdhd", ints(0, 0, 0, scale, 0))))
        val head = box("ftyp", "isom".toByteArray(), ints(0)) + box("moov", box("mvhd", ints(0, 0, 0, 1000, 0)), trak)
        val pieces = box("mdat", ByteArray(100))
        if (!withIndex) return head + pieces
        // tfra v0: track 7, one-byte traf/trun/sample numbers, then each piece's time and where it is.
        val entries = (0 until count).fold(ByteArray(0)) { a, i -> a + ints(i * gap, 0) + byteArrayOf(1, 1, 1) }
        val mfra = box("mfra", box("tfra", ints(0, 7, 0, count), entries), box("mfro", ints(0, 0)))
        val sized = mfra.copyOf().also { java.nio.ByteBuffer.wrap(it, it.size - 4, 4).putInt(it.size) }
        return head + pieces + sized
    }

    private fun lengthOf(f: ByteArray) = fragmentedLengthMs(f.size.toLong()) { from, n -> f.copyOfRange(from.toInt(), from.toInt() + n) }

    @Test fun lengthFromTheLastPiecePlusOneMore() = assertEquals(30 * 60_000L, lengthOf(file(scale = 11988, gap = 11988 * 5, count = 360)))

    @Test fun noIndexNoGuess() = assertNull(lengthOf(file(scale = 1000, gap = 2000, count = 3, withIndex = false)))
}
