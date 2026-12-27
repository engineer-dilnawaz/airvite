package io.github.engineerdilnawaz.landrop.core

import io.github.engineerdilnawaz.landrop.crypto.PairCrypto
import kotlin.random.Random

/**
 * Test data for debug builds (Settings → Developer mode): paired devices that aren't really there, groups of them, and
 * thousands of messages in their chats and the Wi-Fi Lounge, to try the app with a full history. Every id starts with
 * 5eed, so it all comes out again with [remove] and never mixes with real chats.
 */
object Seed {
    private const val MARK = "5eed"
    /**
     * The one made-up device that's "here": debug builds treat it as on the Wi-Fi, with this phone serving its files,
     * so a file on another device can be tapped and opened from it.
     */
    const val HERE = MARK + "0000000000000000000000000000"

    private val names = listOf(
        "Ayesha's Pixel 8", "Omar's iPad", "Kitchen laptop", "Sara's Galaxy S24", "Bilal's MacBook Air", "Office PC",
        "Hina's Redmi Note", "Zain's ThinkPad", "Living room TV box", "Fatima's iPhone 15", "Ali's OnePlus 12", "Studio iMac",
        "Maryam's Galaxy Tab", "Usman's Surface", "Noor's Pixel Fold", "Hamza's Dell XPS", "Reception desk", "Amna's Nothing Phone",
        "Danish's Xperia", "Mehwish's MacBook Pro", "Faisal's Moto G", "Sana's Chromebook", "Warehouse scanner", "Kamran's Galaxy A54",
        "Iqra's Oppo Reno", "Taha's Mac mini", "Rabia's Vivo", "Saad's Gaming PC", "Lab tablet 3", "Zoya's Pixel 7a",
        "Ahmed's Honor Magic", "Nida's iPad mini", "Meeting room laptop", "Yusuf's Galaxy Z Flip", "Areeba's Huawei", "Spare test phone",
    )

    private val lines = listOf(
        "Hey", "hi!", "Are you around?", "On my way", "ok", "👍", "😂😂😂", "Sure, give me 5 minutes", "Did you get the file?",
        "Can you send it again? The first one didn't open", "Thanks!", "Lunch?", "Meeting moved to 3pm", "Running late, sorry",
        "Check this out https://developer.android.com/jetpack/compose", "https://example.com/report-q4.pdf",
        "Here's the link: https://www.wikipedia.org", "Which Wi-Fi are you on?", "The printer is out of paper again",
        "I'll call you after the standup", "Good morning ☀️", "Good night 🌙", "Where did you save the photos?",
        "The build is on the shared drive", "Let's try it on the S25 first", "That looks great", "Hmm, not sure about the colours",
        "Can we go over the slides tomorrow?\nI have a few changes on page 4 and 7.", "Yes", "No", "Maybe later",
        "شکریہ", "کہاں ہو؟", "Done ✅", "Still copying, 40% left", "Battery's dying, talk later",
        "Sending the contract now. Please read section 3 carefully, it covers the delivery dates and what happens if " +
            "either side misses one. Let me know if anything is unclear before Friday so we can fix it in time.",
        "🎉🎉", "Who has the projector remote?", "Back in 10", "Can you hear me?", "Typing from the laptop now",
        "The code is 4821", "Agenda:\n1. Budget\n2. Hiring\n3. Office move\n4. Anything else", "lol", "brb", "?",
        "Coffee's ready ☕", "Don't forget the charger", "I fixed the bug, it was a missing null check",
        "Long one coming:\n\nWe tested the new flow with five people. Three finished without help, one got stuck on the second " +
            "screen and one gave up after the error message. The error wording needs work, and the button on screen two is " +
            "too far down on small phones. I'll write it up properly tomorrow.",
        "👀", "Same here", "Nice!", "Okay see you there", "Is the Lounge working for you?", "Restarting the router",
    )

    private val groupNames = listOf(
        "Family", "Office", "Weekend trip 🏕️", "Project Falcon", "Cricket club", "Design team", "Flatmates", "Book club 📚",
        "Testing devices", "Lab 3",
    )

    private fun id(r: Random) = MARK + (1..28).joinToString("") { "0123456789abcdef"[r.nextInt(16)].toString() }

    /** Adds it all: about [chats] devices, each a chat, groups of them, and a busy Lounge. Returns how many messages. */
    fun fill(store: Store, chats: Int = names.size): Int {
        val r = Random(System.currentTimeMillis())
        val now = System.currentTimeMillis()
        val self = store.identity.id
        val devices = names.take(chats).map { id(r) to it }
        var count = 0
        store.batch {
            for ((id, name) in devices) {
                // A real public key, though nobody holds its other half: sealing to it works, and nothing ever arrives.
                store.add(id, name, PairCrypto.newIdentity().publicKey, "http://127.0.0.1:9")
                // Last seen anywhere from a minute to a month ago.
                store.writableDatabase.execSQL("UPDATE devices SET last_seen = ? WHERE id = ?", arrayOf<Any>(now - r.nextLong(60_000, 30L * 86_400_000), id))
            }
            // Chats from a handful of messages to a couple of thousand, so long histories and short ones both show.
            devices.forEachIndexed { i, (id, name) ->
                val n = when (i % 6) { 0 -> 2000; 1 -> 400; 2 -> 120; 3 -> 40; 4 -> 8; else -> 1 }
                count += talk(store, r, "pair:$id", listOf(id to name), n, now, unreadChance = 0.35)
            }
            repeat(groupNames.size) { g ->
                val gid = "grp:" + id(r)
                val members = devices.shuffled(r).take(r.nextInt(3, 13))
                store.saveGroup(Group(gid, groupNames[g], null, members.first().first, now - 60L * 86_400_000, now - 60L * 86_400_000,
                    listOf(self) + members.map { it.first }, members.associate { it }))
                count += talk(store, r, gid, members, listOf(1500, 600, 200, 60, 15)[g % 5], now, unreadChance = 0.5)
            }
            count += talk(store, r, LOUNGE_CHAT_ID, devices.shuffled(r).take(20), 800, now, unreadChance = 0.6)
            count += loungeMedia(store, devices, now)
            count += hereFiles(store, now)
        }
        return count
    }

    /**
     * The Lounge's files in each state they can be in, newest in the chat, each captioned with which it is: someone
     * else's on their device, asked for, downloaded, stopped, expired, failed, an album, and this phone's own.
     */
    private fun loungeMedia(store: Store, devices: List<Pair<String, String>>, now: Long): Int {
        val (holder, who) = devices.first()
        var t = now - 80 * 60_000L
        var n = 0
        fun add(mine: Boolean, name: String, mime: String, caption: String?, status: String = "remote", seconds: Int? = null,
                wanted: Boolean = false, stopped: Boolean = false, expires: Long? = null, hue: Int = 0, picture: Boolean = true,
                gap: Long = 3 * 60_000L) {
            t += gap
            val id = MARK + "m" + java.util.UUID.randomUUID().toString().replace("-", "")
            val ratio = if (mime.startsWith("video/")) 16f / 9f else 4f / 3f
            if (status == "ready") store.file(id).also { it.parentFile?.mkdirs() }.outputStream().use { picture(hue, 1200).compress(android.graphics.Bitmap.CompressFormat.JPEG, 85, it) }
            val a = Attachment(
                name, if (status == "ready") store.file(id).length() else 2_400_000L + hue * 10_000L, mime, null, status,
                ratio = ratio.takeIf { picture }, seconds = seconds, expiresAt = expires, holder = if (mine) null else holder,
                wanted = wanted, stopped = stopped, thumb = if (picture) thumb(hue) else null,
            )
            val (sid, sname) = if (mine) "self" to "You" else holder to who
            store.addMessage(Message(id, LOUNGE_CHAT_ID, sid, sname, t, null, null, delivered = true, attachment = a))
            if (caption != null) store.addMessage(Message(MARK + "m" + java.util.UUID.randomUUID().toString().replace("-", ""), LOUNGE_CHAT_ID, sid, sname, t + 1_000, caption, null, delivered = true))
            n += if (caption != null) 2 else 1
        }
        add(false, "Beach.jpg", "image/jpeg", "① Photo on their device: tap Download", hue = 200)
        add(false, "Trip.mp4", "video/mp4", "② Video on their device", seconds = 48, hue = 20)
        add(false, "Sunset.jpg", "image/jpeg", "③ Asked for: waits for them to come back", wanted = true, hue = 30)
        add(false, "Garden.jpg", "image/jpeg", "④ Downloaded: on this phone now", status = "ready", hue = 120)
        add(false, "Party.jpg", "image/jpeg", "⑤ They stopped sharing it", stopped = true, hue = 300)
        add(false, "Old.jpg", "image/jpeg", "⑥ Expired (from a laptop that set an end)", expires = now - 3_600_000, hue = 260)
        add(false, "Notes.txt", "text/plain", "⑦ A text file on their device: tap to read it from them", picture = false)
        add(false, "Report Q4.pdf", "application/pdf", "⑧ A PDF on their device: tap to read it from them", picture = false)
        add(false, "Backup.zip", "application/zip", "⑧b A zip on their device", picture = false)
        add(false, "Setup.apk", "application/vnd.android.package-archive", "⑧c A file AirVite can't show", picture = false)
        add(false, "Voice message.m4a", "audio/mp4", "⑨ Voice note: comes by itself when they're back", seconds = 14, wanted = true, picture = false)
        // An album: pictures from one person within a minute of each other, the caption after the last.
        for (i in 0 until 5) add(false, "Album $i.jpg", "image/jpeg", if (i == 4) "⑩ An album of five" else null, hue = 40 + i * 50, gap = if (i == 0) 3 * 60_000L else 5_000L)
        add(true, "My photo.jpg", "image/jpeg", "⑪ Yours, shared", status = "ready", hue = 160)
        add(true, "Holiday.jpg", "image/jpeg", "⑫ Yours, you stopped sharing it", status = "ready", stopped = true, hue = 340)
        return n
    }

    /** Files on the device that's "here", to open from it: a PDF, text, a table, code, and a zip that can only be saved. */
    private fun hereFiles(store: Store, now: Long): Int {
        store.add(HERE, "Test sender (here)", PairCrypto.newIdentity().publicKey, "http://127.0.0.1:9")
        var t = now - 5 * 60_000L
        fun add(name: String, mime: String, caption: String, write: (java.io.File) -> Unit) {
            t += 40_000L
            val id = MARK + "m" + java.util.UUID.randomUUID().toString().replace("-", "")
            val f = store.file(id).also { it.parentFile?.mkdirs() }
            write(f)
            store.addMessage(Message(id, LOUNGE_CHAT_ID, HERE, "Test sender (here)", t, null, null, delivered = true,
                attachment = Attachment(name, f.length(), mime, null, "remote", holder = HERE)))
            store.addMessage(Message(MARK + "m" + java.util.UUID.randomUUID().toString().replace("-", ""), LOUNGE_CHAT_ID, HERE, "Test sender (here)", t + 1_000, caption, null, delivered = true))
        }
        add("Menu.pdf", "application/pdf", "Ⓐ A PDF from someone here: tap to read it from them") { pdf(it, 12) }
        add("Big manual.pdf", "application/pdf", "Ⓑ A long PDF: the ring shows while it comes") { pdf(it, 240) }
        add("Readme.txt", "text/plain", "Ⓒ Text from someone here") { f -> f.writeText((1..120).joinToString("\n") { "Line $it: " + lines[it % lines.size].replace('\n', ' ') }) }
        add("Prices.csv", "text/csv", "Ⓓ A table from someone here") { f -> f.writeText("Item,Price,Qty\n" + (1..60).joinToString("\n") { "Item $it,${it * 3}.50,${it % 7 + 1}" }) }
        add("Main.kt", "text/plain", "Ⓔ Code from someone here") { f -> f.writeText("fun main() {\n" + (1..80).joinToString("\n") { "    println(\"line $it\")" } + "\n}\n") }
        add("Everything.zip", "application/zip", "Ⓕ A zip of every kind of file, in folders: opens its list") { f -> everything(f) }
        add("Installer.apk", "application/vnd.android.package-archive", "Ⓖ A file AirVite can't show: tap asks to save it") { f -> f.writeBytes(ByteArray(48_000) { (it % 251).toByte() }) }
        return 14
    }

    /** A zip with a bit of everything in folders: photos, PDFs, a table, notes, code, music, a video, a nested zip. */
    private fun everything(f: java.io.File) {
        fun jpg(hue: Int, png: Boolean = false) = java.io.ByteArrayOutputStream().also {
            picture(hue, 900).compress(if (png) android.graphics.Bitmap.CompressFormat.PNG else android.graphics.Bitmap.CompressFormat.JPEG, 85, it)
        }.toByteArray()
        fun pdfBytes(pages: Int) = java.io.File.createTempFile("seed", ".pdf").let { t -> pdf(t, pages); t.readBytes().also { t.delete() } }
        val nested = java.io.ByteArrayOutputStream().also { b ->
            java.util.zip.ZipOutputStream(b).use { z -> z.putNextEntry(java.util.zip.ZipEntry("old.txt")); z.write("old notes".toByteArray()); z.closeEntry() }
        }.toByteArray()
        val entries = listOf(
            "Trip 2026/Day 1/Beach.jpg" to jpg(200), "Trip 2026/Day 1/Sunset.jpg" to jpg(20), "Trip 2026/Day 2/Hike.png" to jpg(120, png = true),
            "Trip 2026/Day 2/Camp.jpg" to jpg(280), "Trip 2026/Itinerary.pdf" to pdfBytes(3),
            "Work/Report Q4.pdf" to pdfBytes(8), "Work/Budget.csv" to ("Month,Spent,Left\n" + (1..12).joinToString("\n") { "Month $it,${it * 120},${2000 - it * 120}" }).toByteArray(),
            "Work/Notes.md" to "# Notes\n\n- Ship the build\n- Test on the S25\n- Write it up\n".toByteArray(),
            "Work/Slides.pptx" to ByteArray(20_000) { 7 }, "Work/Contract.docx" to ByteArray(14_000) { 3 },
            "Code/README.md" to "# AirVite test\n\nA little project.\n".toByteArray(),
            "Code/src/Main.kt" to "fun main() {\n    println(\"Hello from the zip\")\n}\n".toByteArray(),
            "Code/src/app.ts" to "export const hello = (name: string) => `Hi ${'$'}{name}`;\n".toByteArray(),
            "Code/package.json" to "{\n  \"name\": \"seed\",\n  \"version\": \"1.0.0\"\n}\n".toByteArray(),
            "Code/styles.css" to "body { margin: 0; font-family: sans-serif; }\n".toByteArray(),
            "Music/Tune.wav" to tune(), "Videos/Clip.mp4" to clip(),
            "Backup/old.zip" to nested, "Setup.apk" to ByteArray(40_000) { 1 }, "cover.jpg" to jpg(320),
        )
        java.util.zip.ZipOutputStream(f.outputStream()).use { z -> for ((path, bytes) in entries) { z.putNextEntry(java.util.zip.ZipEntry(path)); z.write(bytes); z.closeEntry() } }
    }

    /** A few seconds of a little tune, as a WAV: something real to play. */
    private fun tune(): ByteArray {
        val rate = 22_050
        val notes = listOf(523.25, 587.33, 659.25, 698.46, 783.99, 698.46, 659.25, 587.33, 523.25)
        val samples = ShortArray(notes.size * rate / 3)
        for (i in samples.indices) {
            val n = i / (rate / 3)
            val t = (i % (rate / 3)).toDouble() / rate
            val fade = minOf(1.0, t * 40) * minOf(1.0, (1.0 / 3 - t) * 20)
            samples[i] = (Math.sin(2 * Math.PI * notes[n] * i / rate) * 9000 * fade).toInt().toShort()
        }
        val data = java.nio.ByteBuffer.allocate(44 + samples.size * 2).order(java.nio.ByteOrder.LITTLE_ENDIAN)
        data.put("RIFF".toByteArray()).putInt(36 + samples.size * 2).put("WAVE".toByteArray())
        data.put("fmt ".toByteArray()).putInt(16).putShort(1).putShort(1).putInt(rate).putInt(rate * 2).putShort(2).putShort(16)
        data.put("data".toByteArray()).putInt(samples.size * 2)
        samples.forEach { data.putShort(it) }
        return data.array()
    }

    /** Two seconds of a moving picture, encoded as a real MP4 here; empty if this phone can't encode one. */
    private fun clip(): ByteArray = runCatching {
        val w = 320; val h = 240; val fps = 30; val frames = 60
        val out = java.io.File.createTempFile("seed", ".mp4")
        val format = android.media.MediaFormat.createVideoFormat("video/avc", w, h).apply {
            setInteger(android.media.MediaFormat.KEY_COLOR_FORMAT, android.media.MediaCodecInfo.CodecCapabilities.COLOR_FormatYUV420Flexible)
            setInteger(android.media.MediaFormat.KEY_BIT_RATE, 800_000)
            setInteger(android.media.MediaFormat.KEY_FRAME_RATE, fps)
            setInteger(android.media.MediaFormat.KEY_I_FRAME_INTERVAL, 1)
        }
        val codec = android.media.MediaCodec.createEncoderByType("video/avc")
        codec.configure(format, null, null, android.media.MediaCodec.CONFIGURE_FLAG_ENCODE)
        codec.start()
        val muxer = android.media.MediaMuxer(out.path, android.media.MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
        val bmp = android.graphics.Bitmap.createBitmap(w, h, android.graphics.Bitmap.Config.ARGB_8888)
        val canvas = android.graphics.Canvas(bmp)
        val dot = android.graphics.Paint().apply { color = android.graphics.Color.WHITE; isAntiAlias = true }
        val argb = IntArray(w * h)
        val info = android.media.MediaCodec.BufferInfo()
        var track = -1
        var frame = 0
        var sent = false
        try {
            while (true) {
                if (!sent) {
                    val i = codec.dequeueInputBuffer(10_000)
                    if (i >= 0) {
                        val at = frame * 1_000_000L / fps
                        if (frame == frames) {
                            codec.queueInputBuffer(i, 0, 0, at, android.media.MediaCodec.BUFFER_FLAG_END_OF_STREAM); sent = true
                        } else {
                            canvas.drawColor(android.graphics.Color.HSVToColor(floatArrayOf(frame * 6f % 360f, 0.6f, 0.9f)))
                            canvas.drawCircle(40f + frame * 4f, h / 2f, 30f, dot)
                            bmp.getPixels(argb, 0, w, 0, 0, w, h)
                            val image = codec.getInputImage(i)!!
                            val planes = image.planes
                            for (y in 0 until h) for (x in 0 until w) {
                                val p = argb[y * w + x]
                                val r = (p shr 16) and 255; val g = (p shr 8) and 255; val b = p and 255
                                planes[0].buffer.put(y * planes[0].rowStride + x * planes[0].pixelStride, (((66 * r + 129 * g + 25 * b + 128) shr 8) + 16).toByte())
                                if (y % 2 == 0 && x % 2 == 0) {
                                    planes[1].buffer.put((y / 2) * planes[1].rowStride + (x / 2) * planes[1].pixelStride, (((-38 * r - 74 * g + 112 * b + 128) shr 8) + 128).toByte())
                                    planes[2].buffer.put((y / 2) * planes[2].rowStride + (x / 2) * planes[2].pixelStride, (((112 * r - 94 * g - 18 * b + 128) shr 8) + 128).toByte())
                                }
                            }
                            codec.queueInputBuffer(i, 0, w * h * 3 / 2, at, 0)
                            frame++
                        }
                    }
                }
                val o = codec.dequeueOutputBuffer(info, 10_000)
                if (o == android.media.MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) { track = muxer.addTrack(codec.outputFormat); muxer.start() }
                else if (o >= 0) {
                    val buf = codec.getOutputBuffer(o)!!
                    if (info.flags and android.media.MediaCodec.BUFFER_FLAG_CODEC_CONFIG != 0) info.size = 0
                    if (info.size > 0 && track >= 0) muxer.writeSampleData(track, buf, info)
                    codec.releaseOutputBuffer(o, false)
                    if (info.flags and android.media.MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0) break
                }
            }
        } finally {
            codec.stop(); codec.release()
            runCatching { muxer.stop() }; muxer.release()
        }
        out.readBytes().also { out.delete() }
    }.getOrElse { ByteArray(0) }

    /** A PDF of `pages` pages, each a title and some lines, as a real one would have. */
    private fun pdf(f: java.io.File, pages: Int) {
        val doc = android.graphics.pdf.PdfDocument()
        val title = android.graphics.Paint().apply { textSize = 28f; isFakeBoldText = true }
        val body = android.graphics.Paint().apply { textSize = 13f; color = 0xFF333333.toInt() }
        for (p in 1..pages) {
            val page = doc.startPage(android.graphics.pdf.PdfDocument.PageInfo.Builder(595, 842, p).create())
            val c = page.canvas
            c.drawRect(0f, 0f, 595f, 90f, android.graphics.Paint().apply { color = android.graphics.Color.HSVToColor(floatArrayOf((p * 37f) % 360f, 0.4f, 0.95f)) })
            c.drawText("Page $p of $pages", 40f, 60f, title)
            for (l in 0 until 40) c.drawText(lines[(p + l) % lines.size].replace('\n', ' ').take(80), 40f, 130f + l * 17f, body)
            doc.finishPage(page)
        }
        f.outputStream().use(doc::writeTo)
        doc.close()
    }

    /** A plain picture to stand in for a photo: a soft gradient of one hue. */
    private fun picture(hue: Int, width: Int): android.graphics.Bitmap {
        val h = width * 3 / 4
        val b = android.graphics.Bitmap.createBitmap(width, h, android.graphics.Bitmap.Config.ARGB_8888)
        val c = android.graphics.Canvas(b)
        val from = android.graphics.Color.HSVToColor(floatArrayOf(hue.toFloat(), 0.55f, 0.95f))
        val to = android.graphics.Color.HSVToColor(floatArrayOf((hue + 40f) % 360f, 0.75f, 0.55f))
        c.drawPaint(android.graphics.Paint().apply { shader = android.graphics.LinearGradient(0f, 0f, width.toFloat(), h.toFloat(), from, to, android.graphics.Shader.TileMode.CLAMP) })
        c.drawCircle(width * 0.72f, h * 0.3f, h * 0.12f, android.graphics.Paint().apply { color = 0x88FFFFFF.toInt(); isAntiAlias = true })
        return b
    }

    /** Its small preview, as a sender's travels with a Lounge message: a JPEG data URL. */
    private fun thumb(hue: Int): String {
        val out = java.io.ByteArrayOutputStream()
        picture(hue, 96).compress(android.graphics.Bitmap.CompressFormat.JPEG, 70, out)
        return "data:image/jpeg;base64," + android.util.Base64.encodeToString(out.toByteArray(), android.util.Base64.NO_WRAP)
    }

    /** `n` messages between this phone and `people`, newest at about now, going back in bursts and quiet spells. */
    private fun talk(store: Store, r: Random, chatId: String, people: List<Pair<String, String>>, n: Int, now: Long, unreadChance: Double): Int {
        // When each was sent, newest at about now and back from there; then made oldest first, so a reply quotes an earlier one.
        var t = now - r.nextLong(0, 3 * 3_600_000)
        val times = List(n) {
            t -= when (r.nextInt(10)) { in 0..6 -> r.nextLong(5_000, 180_000); in 7..8 -> r.nextLong(600_000, 6 * 3_600_000); else -> r.nextLong(12 * 3_600_000, 3 * 86_400_000) }
            t
        }.asReversed()
        // Left unread here: the last few, which are then all theirs, as they would be.
        val unread = if (r.nextDouble() < unreadChance) r.nextInt(1, 25).coerceAtMost(n) else 0
        val ordered = ArrayList<Message>(n)
        for ((i, at) in times.withIndex()) {
            val mine = i < n - unread && r.nextInt(100) < 40
            val (who, whoName) = if (mine) "self" to "You" else people[r.nextInt(people.size)]
            val reply = ordered.takeIf { it.size > 3 && r.nextInt(100) < 8 }?.let { it[r.nextInt(maxOf(0, it.size - 30), it.size)] }?.takeIf { !it.deleted }
            ordered += Message(
                MARK + "m" + java.util.UUID.randomUUID().toString().replace("-", ""), chatId, who, whoName, at, lines[r.nextInt(lines.size)],
                reply?.let { ReplyTo(it.id, it.senderId, it.senderName, it.text.orEmpty().take(120)) }, delivered = true,
                deleted = r.nextInt(100) < 2, editedAt = if (r.nextInt(100) < 4) at + 60_000 else null,
            )
        }
        ordered.forEach { store.addMessage(it) }
        val newest = ordered.maxOf { it.createdAt }
        // Read here up to the unread ones; they've read yours (blue ticks) up to a little before the end.
        store.markRead(chatId, "self", ordered.getOrNull(ordered.size - 1 - unread)?.createdAt ?: newest)
        if (chatId != LOUNGE_CHAT_ID) for ((id, _) in people) store.markRead(chatId, id, newest - r.nextLong(0, 3_600_000))
        return n
    }

    /** Takes out everything [fill] added. */
    fun remove(store: Store) = store.batch {
        val db = store.writableDatabase
        db.execSQL("DELETE FROM messages WHERE id LIKE '${MARK}m%' OR chat_id LIKE 'pair:$MARK%' OR chat_id LIKE 'grp:$MARK%'")
        db.execSQL("DELETE FROM reads WHERE chat_id LIKE 'pair:$MARK%' OR chat_id LIKE 'grp:$MARK%' OR device_id LIKE '$MARK%'")
        db.execSQL("DELETE FROM group_members WHERE group_id LIKE 'grp:$MARK%'")
        db.execSQL("DELETE FROM groups WHERE id LIKE 'grp:$MARK%'")
        db.execSQL("DELETE FROM chat_events WHERE device_id LIKE '$MARK%'")
        db.execSQL("DELETE FROM routes WHERE device_id LIKE '$MARK%'")
        db.execSQL("DELETE FROM outbox WHERE device_id LIKE '$MARK%'")
        db.execSQL("DELETE FROM devices WHERE id LIKE '$MARK%'")
        chatFile(store.filesDir, MARK).parentFile?.listFiles { f -> f.name.startsWith(MARK) }?.forEach { it.delete() }
        // Copies of test files opened or peeked at, and what came out of a zip: kept by name, so a changed test file
        // would otherwise open as its old copy. It's only cache; anything real is fetched again when next opened.
        store.cacheDir.listFiles { f -> f.name.startsWith("open-") || f.name.startsWith("zip-") }?.forEach { it.delete() }
        java.io.File(store.cacheDir, "peek").listFiles { f -> f.name.startsWith(MARK) }?.forEach { it.delete() }
    }
}
