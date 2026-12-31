package io.github.engineerdilnawaz.landrop.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class CallSdpTest {
    private val offer = listOf(
        "v=0", "o=- 1 2 IN IP4 127.0.0.1", "s=-", "t=0 0",
        "m=audio 9 UDP/TLS/RTP/SAVPF 111 63 9", "c=IN IP4 0.0.0.0",
        "a=rtpmap:111 opus/48000/2", "a=rtcp-fb:111 transport-cc", "a=fmtp:111 minptime=10;useinbandfec=1",
        "a=rtpmap:63 red/48000/2", "a=rtpmap:9 G722/8000", "a=ptime:20",
        "m=application 9 UDP/DTLS/SCTP webrtc-datachannel", "a=ptime:40", "",
    ).joinToString("\r\n")

    // The other phone's encoder sends what this SDP asks for: without these it stays at WebRTC's ~32 kbps, 20 ms
    // packets, and hears a lost packet as a gap.
    @Test
    fun asksForFullBandOpusTenMillisecondPacketsAndFec() {
        val tuned = tunedSdp(offer)
        val lines = tuned.split("\r\n")
        val fmtp = lines.single { it.startsWith("a=fmtp:111 ") }
        for (p in listOf("useinbandfec=1", "usedtx=0", "stereo=0", "maxplaybackrate=48000", "maxaveragebitrate=96000", "minptime=10"))
            assertTrue("$p in $fmtp", p in fmtp.split(' ')[1].split(';'))
        // One ptime in the audio section, right after Opus's parameters; another section's own is left alone.
        val audio = lines.subList(lines.indexOfFirst { it.startsWith("m=audio") }, lines.indexOfFirst { it.startsWith("m=application") })
        assertEquals(listOf("a=ptime:10"), audio.filter { it.startsWith("a=ptime") })
        assertEquals("a=ptime:10", lines[lines.indexOf(fmtp) + 1])
        assertTrue("a=ptime:40" in lines)
        assertTrue("line endings kept", tuned.endsWith("\r\n"))
    }

    @Test
    fun addsOpusParametersWhenThereAreNone() {
        val tuned = tunedSdp(offer.replace("a=fmtp:111 minptime=10;useinbandfec=1\r\n", ""))
        val lines = tuned.split("\r\n")
        assertEquals("a=rtpmap:111 opus/48000/2", lines[lines.indexOfFirst { it.startsWith("a=fmtp:111 ") } - 1])
    }

    // A phone that offers no Opus (never seen, but not ours to break) gets back exactly what it gave.
    @Test
    fun noOpusLeavesItAlone() {
        val g722 = offer.replace("a=rtpmap:111 opus/48000/2", "a=rtpmap:111 PCMU/8000")
        assertEquals(g722, tunedSdp(g722))
    }

    // Applying it twice (an offer read back and sent again) must not pile up parameters or ptime lines.
    @Test
    fun twiceIsTheSameAsOnce() {
        assertEquals(tunedSdp(offer), tunedSdp(tunedSdp(offer)))
    }
}
