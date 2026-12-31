package io.github.engineerdilnawaz.landrop.core

/**
 * How this phone asks for the other phone's voice, written into the SDP it sends: each phone's encoder follows what
 * the other asked for, so both ends get the same. On a Wi-Fi there's bandwidth to spare, so it asks for the best Opus
 * has for a voice and the least delay:
 * - full band (48 kHz) mono at up to [OPUS_BITRATE], where WebRTC's default leaves Opus at about 32 kbps;
 * - 10 ms packets instead of 20, so each one waits half as long before it goes;
 * - in-band FEC on, so a lost packet is rebuilt from the next one instead of heard as a gap; DTX off, so silence
 *   doesn't switch the stream off and clip the first syllable after it.
 * An SDP without Opus comes back as it was.
 */
internal fun tunedSdp(sdp: String): String {
    val eol = if ("\r\n" in sdp) "\r\n" else "\n"
    val lines = sdp.split(eol).toMutableList()
    val pt = lines.firstNotNullOfOrNull { Regex("^a=rtpmap:(\\d+) opus/48000(/2)?$", RegexOption.IGNORE_CASE).find(it)?.groupValues?.get(1) } ?: return sdp
    val want = linkedMapOf(
        "minptime" to "10", "useinbandfec" to "1", "usedtx" to "0", "stereo" to "0", "sprop-stereo" to "0",
        "maxplaybackrate" to "48000", "sprop-maxcapturerate" to "48000", "maxaveragebitrate" to "$OPUS_BITRATE",
    )
    val fmtp = lines.indexOfFirst { it.startsWith("a=fmtp:$pt ") }
    val params = linkedMapOf<String, String>()
    if (fmtp >= 0) lines[fmtp].substringAfter(' ').split(';').map { it.trim() }.filter { '=' in it }.forEach { params[it.substringBefore('=')] = it.substringAfter('=') }
    params.putAll(want)
    val line = "a=fmtp:$pt " + params.entries.joinToString(";") { "${it.key}=${it.value}" }
    val at = if (fmtp >= 0) fmtp.also { lines[it] = line } else (lines.indexOfFirst { it.startsWith("a=rtpmap:$pt ") } + 1).also { lines.add(it, line) }
    // One ptime for the audio section, right after Opus's parameters.
    val audio = lines.indexOfFirst { it.startsWith("m=audio") }
    val end = lines.withIndex().indexOfFirst { (i, l) -> i > audio && l.startsWith("m=") }.let { if (it < 0) lines.size else it }
    val ptimes = (audio until end).filter { lines[it].startsWith("a=ptime:") }
    ptimes.reversed().forEach { lines.removeAt(it) }
    lines.add(at - ptimes.count { it < at } + 1, "a=ptime:$OPUS_PTIME")
    return lines.joinToString(eol)
}

/** What a phone asks the other to send its voice at, at most: far above what a voice needs, so it's never the limit. */
internal const val OPUS_BITRATE = 96_000
internal const val OPUS_PTIME = 10
