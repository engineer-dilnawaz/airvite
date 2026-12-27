package io.github.engineerdilnawaz.landrop

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.util.Log
import io.github.engineerdilnawaz.landrop.core.pairChatId
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

/**
 * Debug builds only: with `--es kind media`, fills "Message yourself" with `count` messages, mostly real photo files
 * (single photos, albums of 4–60 and one of 3,000), with some texts and small files, oldest first:
 *   adb shell am broadcast -n io.github.engineerdilnawaz.landrop/.DumpReceiver --es kind media --ei count 30000
 * With `--es kind copy`, adds the photos and videos pushed into the app's cache/seed-media `--ei rounds` times over
 * (videos only `--ei videoRounds` times), each its own file, as singles and albums of 20–40:
 *   adb shell am broadcast -n io.github.engineerdilnawaz.landrop/.DumpReceiver --es kind copy --ei rounds 4 --ei videoRounds 2
 * With `--es kind album`, one album of `count` of those photos, the newest in "Message yourself".
 * Otherwise sends `count` texts from this phone to its first paired device, one after another, as typed ones go.
 *   adb shell am broadcast -n io.github.engineerdilnawaz.landrop/.DumpReceiver --ei count 1000000 --es prefix phone
 * Progress is logged under the tag "Dump" every 10,000.
 */
class DumpReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val node = (context.applicationContext as LanDropApp).node
        val count = intent.getIntExtra("count", 10)
        if (intent.getStringExtra("kind") == "copy") return scope.launch { copies(context, node, intent.getIntExtra("rounds", 1), intent.getIntExtra("videoRounds", 1)) }.let { }
        if (intent.getStringExtra("kind") == "album") return scope.launch { album(node, count) }.let { }
        if (intent.getStringExtra("kind") == "media") return scope.launch { media(node, count) }.let { }
        val prefix = intent.getStringExtra("prefix") ?: "phone"
        val device = node.store.paired().firstOrNull { !it.unpaired } ?: return Log.w("Dump", "not paired").let { }
        scope.launch {
            val start = System.currentTimeMillis()
            for (i in 1..count) {
                node.paired.sendText(pairChatId(device.id), "$prefix $i").join()
                if (i % 10_000 == 0) Log.i("Dump", "$i sent, ${i * 1000L / (System.currentTimeMillis() - start)}/s")
            }
            Log.i("Dump", "done: $count in ${System.currentTimeMillis() - start} ms")
        }
    }

    /** A 480×360 JPEG of its own colour and number, ~20 KB, as a phone photo shrunk would be. */
    private fun photo(file: java.io.File, i: Int) {
        val b = android.graphics.Bitmap.createBitmap(480, 360, android.graphics.Bitmap.Config.ARGB_8888)
        val c = android.graphics.Canvas(b)
        c.drawColor(android.graphics.Color.HSVToColor(floatArrayOf((i * 37 % 360).toFloat(), 0.45f, 0.85f)))
        val p = android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG).apply { textSize = 96f; color = android.graphics.Color.WHITE }
        for (k in 0 until 6) c.drawCircle((i * 53 + k * 97 % 480).toFloat() % 480, (k * 61 + i % 300).toFloat(), 30f + k * 6, p.apply { alpha = 90 })
        c.drawText("#$i", 40f, 220f, p.apply { alpha = 255 })
        file.outputStream().use { b.compress(android.graphics.Bitmap.CompressFormat.JPEG, 70, it) }
        b.recycle()
    }

    private suspend fun media(node: io.github.engineerdilnawaz.landrop.core.Node, count: Int) {
        val store = node.store
        val chat = io.github.engineerdilnawaz.landrop.core.MINE_CHAT_ID
        val start = System.currentTimeMillis()
        // Oldest first, a minute apart, ending now.
        var at = start - count * 60_000L
        var i = 0
        var bigAlbum = false
        var fileNs = 0L
        var dbNs = 0L
        // Its file is written first, so the message carries its real size.
        fun add(text: String?, attachment: io.github.engineerdilnawaz.landrop.core.Attachment?, album: String? = null, albumCount: Int? = null, write: ((java.io.File) -> Unit)? = null): String {
            val id = java.util.UUID.randomUUID().toString()
            val file = store.file(id).also { it.parentFile?.mkdirs() }
            val t0 = System.nanoTime()
            write?.invoke(file)
            val t1 = System.nanoTime(); fileNs += t1 - t0
            store.addMessage(io.github.engineerdilnawaz.landrop.core.Message(id, chat, "self", "You", at, text, null, true, attachment?.copy(size = file.length()), albumId = album, albumCount = albumCount))
            dbNs += System.nanoTime() - t1
            at += 60_000L; i++
            if (i % 1_000 == 0) Log.i("Dump", "media $i of $count, ${i * 1000L / (System.currentTimeMillis() - start).coerceAtLeast(1)}/s, per message: file ${fileNs / 1_000 / 1_000} µs, db ${dbNs / 1_000 / 1_000} µs").also { fileNs = 0; dbNs = 0 }
            return id
        }
        fun picture(n: Int) = io.github.engineerdilnawaz.landrop.core.Attachment("IMG_$n.jpg", 0, "image/jpeg", null, "ready", ratio = 4f / 3f)
        val rnd = java.util.Random(42)
        while (i < count) {
            val roll = rnd.nextInt(100)
            when {
                // Halfway, one album of 3,000.
                !bigAlbum && i > count / 2 -> {
                    bigAlbum = true
                    val album = java.util.UUID.randomUUID().toString()
                    repeat(minOf(3_000, count - i)) { val n = i; add(null, picture(n), album, 3_000) { photo(it, n) } }
                }
                roll < 55 -> { val n = i; add(null, picture(n)) { photo(it, n) } }
                roll < 70 -> {
                    val size = 4 + rnd.nextInt(57)
                    val album = java.util.UUID.randomUUID().toString()
                    repeat(minOf(size, count - i)) { val n = i; add(null, picture(n), album, size) { photo(it, n) } }
                }
                roll < 92 -> add("message ${i + 1}", null)
                else -> {
                    val n = i
                    add(null, io.github.engineerdilnawaz.landrop.core.Attachment("notes_$n.txt", 0, "text/plain", null, "ready")) { it.writeText("File $n\n".repeat(40)) }
                }
            }
        }
        Log.i("Dump", "media done: $count in ${System.currentTimeMillis() - start} ms")
    }

    private fun album(node: io.github.engineerdilnawaz.landrop.core.Node, count: Int) {
        val store = node.store
        val album = java.util.UUID.randomUUID().toString()
        val start = System.currentTimeMillis()
        for (n in 0 until count) {
            val id = java.util.UUID.randomUUID().toString()
            val file = store.file(id).also { it.parentFile?.mkdirs() }
            photo(file, n)
            val a = io.github.engineerdilnawaz.landrop.core.Attachment("IMG_A$n.jpg", file.length(), "image/jpeg", null, "ready", ratio = 4f / 3f)
            store.addMessage(io.github.engineerdilnawaz.landrop.core.Message(id, io.github.engineerdilnawaz.landrop.core.MINE_CHAT_ID, "self", "You", start + n, null, null, true, a, albumId = album, albumCount = count))
        }
        Log.i("Dump", "album done: $count in ${System.currentTimeMillis() - start} ms")
    }

    private suspend fun copies(context: Context, node: io.github.engineerdilnawaz.landrop.core.Node, rounds: Int, videoRounds: Int) {
        val store = node.store
        val chat = io.github.engineerdilnawaz.landrop.core.MINE_CHAT_ID
        val seeds = java.io.File(context.cacheDir, "seed-media").listFiles().orEmpty().sortedBy { it.name }
        fun mime(f: java.io.File) = when (f.extension) {
            "jpg", "jpeg" -> "image/jpeg"; "png" -> "image/png"; "heic" -> "image/heic"; "webp" -> "image/webp"; "gif" -> "image/gif"
            "mp4", "m4v" -> "video/mp4"; "mov" -> "video/quicktime"; "webm" -> "video/webm"; else -> "application/octet-stream"
        }
        // Measured once each, as a picked file would be.
        val measured = seeds.associateWith { io.github.engineerdilnawaz.landrop.core.measure(context, android.net.Uri.fromFile(it), mime(it)) }
        val start = System.currentTimeMillis()
        var at = start
        var n = 0
        val rnd = java.util.Random(7)
        for (round in 1..rounds) {
            val pool = seeds.filter { round <= videoRounds || !mime(it).startsWith("video/") }
            var k = 0
            while (k < pool.size) {
                // A third of the time an album of 20–40 pictures, else one on its own.
                val take = if (rnd.nextInt(3) == 0) 20 + rnd.nextInt(21) else 1
                val group = pool.subList(k, minOf(pool.size, k + take)).let { g -> if (g.size > 1) g.filter { !mime(it).startsWith("video/") }.ifEmpty { g.take(1) } else g }
                k += take
                val album = if (group.size > 1) java.util.UUID.randomUUID().toString() else null
                for (f in group) {
                    val id = java.util.UUID.randomUUID().toString()
                    val dest = store.file(id).also { it.parentFile?.mkdirs() }
                    f.copyTo(dest, overwrite = true)
                    val m = measured.getValue(f)
                    val kind = if (mime(f).startsWith("video/")) "VID" else "IMG"
                    val a = io.github.engineerdilnawaz.landrop.core.Attachment("${kind}_$n.${f.extension}", dest.length(), mime(f), null, "ready", ratio = m.ratio, seconds = m.seconds)
                    store.addMessage(io.github.engineerdilnawaz.landrop.core.Message(id, chat, "self", "You", at++, null, null, true, a, albumId = album, albumCount = album?.let { group.size }))
                    n++
                }
            }
            Log.i("Dump", "copy round $round done: $n so far, ${System.currentTimeMillis() - start} ms")
        }
        Log.i("Dump", "copy done: $n in ${System.currentTimeMillis() - start} ms")
    }

    private companion object {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    }
}
