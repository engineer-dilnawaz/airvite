package io.github.engineerdilnawaz.landrop

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RadialGradient
import android.graphics.Shader
import android.util.Log
import io.github.engineerdilnawaz.landrop.core.Attachment
import io.github.engineerdilnawaz.landrop.core.CallOutcome
import io.github.engineerdilnawaz.landrop.core.CallRecord
import io.github.engineerdilnawaz.landrop.core.LOUNGE_CHAT_ID
import io.github.engineerdilnawaz.landrop.core.Message
import io.github.engineerdilnawaz.landrop.core.Node
import io.github.engineerdilnawaz.landrop.core.PROTOCOL_VERSION
import io.github.engineerdilnawaz.landrop.core.ReplyTo
import io.github.engineerdilnawaz.landrop.core.Seen
import io.github.engineerdilnawaz.landrop.core.Share
import io.github.engineerdilnawaz.landrop.core.ShareFile
import io.github.engineerdilnawaz.landrop.core.Store
import io.github.engineerdilnawaz.landrop.core.chatFile
import io.github.engineerdilnawaz.landrop.core.pairChatId
import io.github.engineerdilnawaz.landrop.crypto.GuestCrypto
import io.github.engineerdilnawaz.landrop.crypto.PairCrypto
import java.io.File
import kotlin.random.Random
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * Debug builds only: invented demo data for marketing screenshots, written through the app's own Store.
 *   adb shell am broadcast -n io.github.engineerdilnawaz.landrop/.DemoSeedReceiver [--es theme dark|light]
 * Devices' ids start with "de70", messages' and share links' with "demo-": a second run takes out only those, then adds
 * them again. `--es theme` only sets the app's theme (no reseed). Some devices are kept "here" for 20 minutes.
 */
class DemoSeedReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val node = (context.applicationContext as LanDropApp).node
        intent.getStringExtra("theme")?.let { node.store.setSetting("theme", it); return }
        val done = goAsync()
        scope.launch {
            runCatching { withContext(node.loop) { clear(node.store) }; seed(context, node) }
                .onSuccess { Log.i(TAG, "seeded") }.onFailure { Log.w(TAG, "seed failed", it) }
            done.finish()
            keepHere(node)
        }
    }

    private class Dev(val n: Int, val name: String, val online: Boolean) {
        val id = "de70" + n.toString().padStart(28, '0')
        val chat = pairChatId(id)
    }

    private val sara = Dev(1, "Sara's iPhone", true)
    private val ali = Dev(2, "Ali's Pixel", true)
    private val studio = Dev(3, "Studio MacBook", true)
    private val hamza = Dev(4, "Hamza's Galaxy", false)
    private val living = Dev(5, "Living room PC", true)
    private val maya = Dev(6, "Maya's iPad", false)
    private val devices = listOf(sara, ali, studio, hamza, living, maya)

    /** Takes out only what an earlier run added. */
    private fun clear(store: Store) = store.batch {
        val db = store.writableDatabase
        db.execSQL("DELETE FROM reactions WHERE message_id LIKE 'demo-%'")
        db.execSQL("DELETE FROM messages WHERE id LIKE 'demo-%' OR chat_id LIKE 'pair:de70%'")
        db.execSQL("DELETE FROM reads WHERE chat_id LIKE 'pair:de70%' OR device_id LIKE 'de70%'")
        for (t in listOf("chat_events", "routes", "outbox")) db.execSQL("DELETE FROM $t WHERE device_id LIKE 'de70%'")
        db.execSQL("DELETE FROM devices WHERE id LIKE 'de70%'")
        chatFile(store.filesDir, "demo-x").parentFile?.listFiles { f -> f.name.startsWith("demo-") }?.forEach { it.delete() }
        store.shareSummaries().filter { it.share.id.startsWith("demo-") }.forEach { store.deleteShare(it.share.id) }
        store.setList("pinned_chats", store.list("pinned_chats").filterNot { it.startsWith("pair:de70") })
    }

    private suspend fun seed(context: Context, node: Node) {
        val store = node.store
        val now = System.currentTimeMillis()
        val min = 60_000L
        val day = 24 * 60 * min
        var n = 0
        fun mid() = "demo-" + (n++).toString().padStart(4, '0') + "-" + java.util.UUID.randomUUID().toString().take(8)
        fun jpeg(id: String, scene: Int, w: Int = 1200, h: Int = 900): Long {
            val f = store.file(id).also { it.parentFile?.mkdirs() }
            f.outputStream().use { scene(scene, w, h).compress(Bitmap.CompressFormat.JPEG, 88, it) }
            return f.length()
        }
        fun say(d: Dev?, chat: String, at: Long, text: String?, a: Attachment? = null, reply: ReplyTo? = null, album: String? = null,
                count: Int? = null, call: CallRecord? = null, network: String? = null, id: String = mid()): String {
            store.addMessage(Message(id, chat, d?.id ?: "self", d?.name ?: "You", at, text, reply, delivered = true, attachment = a,
                albumId = album, albumCount = count, call = call, network = network))
            return id
        }

        withContext(node.loop) {
            store.setSetting("name_source", "Own")
            store.setName("My Pixel")
            // Developer mode's "calls" test switch, so the chats show their call button.
            store.setSetting(io.github.engineerdilnawaz.landrop.core.CALLS_TEST_SETTING, "on")
            for ((i, d) in devices.withIndex()) {
                store.add(d.id, d.name, PairCrypto.newIdentity().publicKey, "http://127.0.0.1:9")
                store.setSetting("calls:${d.id}", "1")
                val paired = now - (40 - i * 3) * day
                store.writableDatabase.execSQL("UPDATE devices SET paired_at = ?, last_seen = ? WHERE id = ?",
                    arrayOf<Any>(paired, if (d.online) now else now - (i + 1) * 5 * 3_600_000L, d.id))
                store.writableDatabase.execSQL("UPDATE chat_events SET at = ? WHERE device_id = ?", arrayOf<Any>(paired, d.id))
            }
        }

        // ---- Sara: the rich chat ----
        val s = sara.chat
        val y = now - day
        say(sara, s, y - 70 * min, "Are you still at the office? The Wi-Fi here is so much faster 😄")
        say(null, s, y - 69 * min, "Yep, packing up. Need anything?")
        say(sara, s, y - 67 * min, "Could you drop the brand deck in here? Mine's on the old laptop")
        val pdfId = mid()
        val pdf = store.file(pdfId).also { it.parentFile?.mkdirs(); pdf(it) }
        say(null, s, y - 66 * min, null, Attachment("Brand guidelines 2027.pdf", pdf.length(), "application/pdf", null, "ready"), id = pdfId)
        val thanks = say(sara, s, y - 65 * min, "Got it, thanks! 🙌")
        store.react(pdfId, sara.id, "🙏", y - 65 * min)
        say(sara, s, y - 10 * min, null, call = CallRecord(false, CallOutcome.Missed))
        val t = now - 32 * min
        say(null, s, t, null, call = CallRecord(true, CallOutcome.Talked, 252))
        val album = "demo-album-lake"
        val scenes = listOf(0, 1, 2, 3, 4)
        var first = ""
        for ((i, sc) in scenes.withIndex()) {
            val id = mid()
            if (i == 0) first = id
            val size = jpeg(id, sc)
            say(sara, s, t + 6 * min + i, null, Attachment("IMG_24${10 + i}.jpg", size, "image/jpeg", null, "ready", ratio = 4f / 3f),
                album = album, count = scenes.size, id = id)
        }
        val caption = say(sara, s, t + 6 * min + 10, "From the weekend at the lake 🌅")
        store.react(first, "self", "😍", t + 7 * min)
        say(null, s, t + 8 * min, "These are unreal. The second one is wallpaper material", reply = ReplyTo(caption, sara.id, sara.name, "From the weekend at the lake 🌅"))
        say(sara, s, t + 9 * min, "Haha take it! Sending the drone video too")
        val vid = mid()
        val vf = store.file(vid).also { it.parentFile?.mkdirs(); video(it) }
        say(sara, s, t + 11 * min, null, Attachment("Lake drone.mp4", vf.length(), "video/mp4", null, "ready", ratio = 16f / 9f, seconds = 38), id = vid)
        val voice = mid()
        val wf = store.file(voice).also { it.parentFile?.mkdirs(); it.writeBytes(wav(14)) }
        say(null, s, t + 14 * min, null, Attachment("Voice message.m4a", wf.length(), "audio/wav", null, "ready", seconds = 14), id = voice)
        val drone = say(sara, s, t + 16 * min, "😂 ok ok, I'll bring the drone on Saturday")
        store.react(drone, "self", "👍", t + 17 * min)
        store.react(thanks, "self", "❤️", y - 64 * min)
        // Streamed from this phone: kept here, played from here.
        val stream = "demo-album-stream"
        val streamScenes = listOf(5, 6, 7, 8)
        val sharedDir = File(context.filesDir, "shared").apply { mkdirs() }
        for ((i, sc) in streamScenes.withIndex()) {
            val f = File(sharedDir, "demo-stream-$i.jpg")
            f.outputStream().use { scene(sc, 1200, 900).compress(Bitmap.CompressFormat.JPEG, 88, it) }
            say(null, s, t + 20 * min + i, null, Attachment("IMG_25${20 + i}.jpg", f.length(), "image/jpeg", null, "live", source = android.net.Uri.fromFile(f).toString(), ratio = 4f / 3f),
                album = stream, count = streamScenes.size)
        }
        say(null, s, t + 20 * min + 10, "Streaming the full set from my phone, no copying needed")
        val last = say(sara, s, now - 4 * min, "Opening them now, no waiting at all ✨")

        // ---- The other chats ----
        say(null, ali.chat, now - 95 * min, "Did the build go through?")
        say(ali, ali.chat, now - 90 * min, "Yes! Sending the APK over now")
        say(ali, ali.chat, now - 14 * min, "Also, who's in for lunch?")
        say(ali, ali.chat, now - 13 * min, "The new ramen place opened downstairs")
        say(ali, ali.chat, now - 12 * min, "Lunch at 1? 🍜")
        say(studio, studio.chat, now - 3 * 3_600_000L, "Rendering the last scene, 10 more minutes")
        val cut = mid()
        val cf = store.file(cut).also { it.parentFile?.mkdirs(); video(it) }
        say(null, studio.chat, now - 45 * min, null, Attachment("Final cut v3.mp4", cf.length(), "video/mp4", null, "ready", ratio = 16f / 9f, seconds = 154), id = cut)
        say(null, studio.chat, now - 44 * min, "Final cut is on your desktop 🎬")
        say(living, living.chat, now - 6 * 3_600_000L, "Movie night list is ready")
        val list = mid()
        val lf = store.file(list).also { it.parentFile?.mkdirs(); pdf(it) }
        say(living, living.chat, now - 6 * 3_600_000L + 1000, null, Attachment("Movie night playlist.pdf", lf.length(), "application/pdf", null, "ready"), id = list)
        say(null, hamza.chat, y - 3 * 3_600_000L, null, call = CallRecord(true, CallOutcome.Talked, 95))
        val ham = mid()
        jpeg(ham, 3)
        say(null, hamza.chat, y - 2 * 3_600_000L, null, Attachment("IMG_2391.jpg", store.file(ham).length(), "image/jpeg", null, "ready", ratio = 4f / 3f), id = ham)
        say(hamza, hamza.chat, y - 2 * 3_600_000L + 5 * min, "Thanks for the photos! 🙏")
        say(maya, maya.chat, now - 2 * day - 3 * 3_600_000L, "Can you send me the recipe again?")
        say(null, maya.chat, now - 2 * day - 2 * 3_600_000L, "Sure, here it is 🍰")
        say(maya, maya.chat, now - 2 * day, null, call = CallRecord(false, CallOutcome.Missed))

        // Read here up to these; unread after: Sara 1, Ali 3, Maya's missed call 1.
        withContext(node.loop) {
            store.markRead(s, "self", now - 5 * min)
            store.markRead(ali.chat, "self", now - 89 * min)
            store.markRead(studio.chat, "self", now)
            store.markRead(living.chat, "self", now)
            store.markRead(hamza.chat, "self", now)
            store.markRead(maya.chat, "self", now - 2 * day - 1)
            for (d in devices) store.markRead(d.chat, d.id, now)
            store.setList("pinned_chats", listOf(sara.chat, living.chat) + store.list("pinned_chats"))
        }
        check(last.isNotEmpty())

        // ---- Wi-Fi Lounge ----
        val net = node.loungeWifi.value?.here
        val g = LOUNGE_CHAT_ID
        say(hamza, g, now - 58 * min, "Who left a blue umbrella in the kitchen? ☂️", network = net)
        say(ali, g, now - 41 * min, "Printer on floor 2 is fixed 🖨️", network = net)
        say(null, g, now - 40 * min, "Thank you Ali! 🙌", network = net)
        val lunch = mid()
        val ls = jpeg(lunch, 9)
        say(sara, g, now - 22 * min, null, Attachment("Team lunch.jpg", ls, "image/jpeg", null, "ready", ratio = 4f / 3f, holder = sara.id), network = net, id = lunch)
        say(sara, g, now - 22 * min + 1000, "Pizza's here! 🍕 Come grab a slice", network = net)
        say(studio, g, now - 9 * min, "Anyone up for a coffee run? ☕", network = net)
        store.react(lunch, "self", "🔥", now - 20 * min)

        // ---- A share link: photos, a Markdown note and JSON ----
        fun kept(name: String, write: (File) -> Unit, mime: String, ratio: Float? = null): ShareFile {
            val f = File(sharedDir, "demo-share-$name").also(write)
            val uri = androidx.core.content.FileProvider.getUriForFile(context, "${context.packageName}.files", f).toString()
            return ShareFile(PairCrypto.b64(GuestCrypto.random(12)), name, f.length(), mime, ratio, null, uri)
        }
        fun pic(sc: Int): (File) -> Unit = { f -> f.outputStream().use { scene(sc, 1200, 900).compress(Bitmap.CompressFormat.JPEG, 88, it) } }
        val files = listOf(
            kept("Lake sunset.jpg", pic(0), "image/jpeg", 4f / 3f),
            kept("Ridge at dawn.jpg", pic(1), "image/jpeg", 4f / 3f),
            kept("Boat dock.jpg", pic(2), "image/jpeg", 4f / 3f),
            kept("Trip notes.md", { it.writeText("# Lake weekend\n\n- Leave Friday 6 pm\n- Cabin key under the blue pot\n- Bring the drone 🚁\n\n## Food\n\nSara: breakfast · Ali: BBQ · Hamza: snacks\n") }, "text/markdown"),
            kept("Itinerary.json", { it.writeText("{\n  \"trip\": \"Lake weekend\",\n  \"days\": [\"Sat: hike + swim\", \"Sun: drone + brunch\"],\n  \"people\": 6\n}\n") }, "application/json"),
        )
        val share = Share("demo-" + PairCrypto.b64(GuestCrypto.random(12)), PairCrypto.b64(GuestCrypto.random(32)),
            "Lake weekend: photos and the plan 🏕️", files, false, now + day - 3 * 3_600_000L, now - 3 * 3_600_000L, lasts = day)
        withContext(node.loop) {
            store.addShare(share)
            store.addShareView(share.id, "demo-v1", sara.name, "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari", now - 2 * 3_600_000L)
            store.addShareView(share.id, "demo-v2", ali.name, "Mozilla/5.0 (Linux; Android 16) Chrome", now - 50 * min)
            store.addShareView(share.id, "demo-v3", hamza.name, "Mozilla/5.0 (Linux; Android 15) Chrome", now - 20 * min)
        }
    }

    /** Keeps the "online" ones shown here: told again every 10 s, for 20 minutes. */
    private suspend fun keepHere(node: Node) {
        keeping?.cancel()
        keeping = scope.launch {
            repeat(120) {
                withContext(node.loop) {
                    for (d in devices.filter { it.online }) node.peers.sighted(Seen(d.id, d.name, "http://127.0.0.1:9", PROTOCOL_VERSION, null))
                    // CallDemo's phone too, so its chat offers a call.
                    node.peers.sighted(Seen(CallDemo.PHONE, "Demo phone", "http://127.0.0.1:9", PROTOCOL_VERSION, null))
                }
                delay(10_000)
            }
        }
    }

    // ---------- Pictures ----------

    /** A pleasant made-up photo: 0 sunset sea, 1 mountains, 2 lake dock, 3 city bokeh, 4 dunes, 5 aurora, 6 forest, 7 beach, 8 hills, 9 warm table. */
    private fun scene(kind: Int, w: Int, h: Int): Bitmap {
        val b = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
        val c = Canvas(b)
        val p = Paint(Paint.ANTI_ALIAS_FLAG)
        val r = Random(kind * 31 + 7)
        fun sky(vararg colors: Int) { p.shader = LinearGradient(0f, 0f, 0f, h.toFloat(), colors, null, Shader.TileMode.CLAMP); c.drawRect(0f, 0f, w.toFloat(), h.toFloat(), p); p.shader = null }
        fun glow(x: Float, y: Float, rad: Float, color: Int) { p.shader = RadialGradient(x, y, rad, color, color and 0x00FFFFFF, Shader.TileMode.CLAMP); c.drawCircle(x, y, rad, p); p.shader = null }
        fun ridge(base: Float, amp: Float, color: Int, step: Int = 7) {
            val path = Path().apply { moveTo(0f, h.toFloat()); var x = 0f; lineTo(0f, base)
                val k = r.nextFloat() * 6
                while (x <= w) { lineTo(x, base - amp * (0.5f + 0.5f * kotlin.math.sin(x / w * step + k).toFloat()) - r.nextFloat() * amp * 0.25f); x += w / 40f }
                lineTo(w.toFloat(), h.toFloat()); close() }
            p.color = color; c.drawPath(path, p)
        }
        fun water(top: Float, a: Int, b2: Int) { p.shader = LinearGradient(0f, top, 0f, h.toFloat(), a, b2, Shader.TileMode.CLAMP); c.drawRect(0f, top, w.toFloat(), h.toFloat(), p); p.shader = null }
        fun shimmer(top: Float, x: Float, color: Int) { p.color = color; repeat(26) { i -> val yy = top + i * (h - top) / 26f; val ww = w * (0.05f + 0.25f * r.nextFloat()) * (1 + i / 20f); c.drawRect(x - ww / 2, yy, x + ww / 2, yy + 3f + i / 6f, p) } }
        when (kind) {
            0 -> { sky(0xFF2B1B4A.toInt(), 0xFF8E3B6B.toInt(), 0xFFF2865E.toInt(), 0xFFFFC978.toInt()); glow(w * .5f, h * .6f, h * .5f, 0x88FFD9A0.toInt())
                p.color = 0xFFFFE3A8.toInt(); c.drawCircle(w * .5f, h * .6f, h * .09f, p)
                water(h * .62f, 0xFF6B3A63.toInt(), 0xFF1E1638.toInt()); shimmer(h * .63f, w * .5f, 0x66FFD9A0) }
            1 -> { sky(0xFF7FB3E8.toInt(), 0xFFBFD9F2.toInt(), 0xFFF7E6D0.toInt()); glow(w * .78f, h * .22f, h * .3f, 0x66FFFFFF)
                ridge(h * .5f, h * .22f, 0xFF8EA6C8.toInt(), 5); ridge(h * .6f, h * .18f, 0xFF5E7BA3.toInt(), 9); ridge(h * .72f, h * .12f, 0xFF3A5478.toInt(), 13)
                water(h * .8f, 0xFF7E9CC4.toInt(), 0xFF2E4466.toInt()) }
            2 -> { sky(0xFF0F2A4A.toInt(), 0xFF3F6E9E.toInt(), 0xFFE7B98A.toInt()); ridge(h * .55f, h * .1f, 0xFF1D3350.toInt(), 6)
                water(h * .56f, 0xFF4F78A0.toInt(), 0xFF0D1E33.toInt()); shimmer(h * .57f, w * .3f, 0x55FFE0B0)
                p.color = 0xFF2A1C14.toInt(); c.drawRect(w * .55f, h * .7f, w.toFloat(), h * .74f, p)
                for (i in 0..5) c.drawRect(w * (.58f + i * .08f), h * .72f, w * (.585f + i * .08f), h * .9f, p) }
            3 -> { sky(0xFF070B1E.toInt(), 0xFF1A1440.toInt(), 0xFF3A1E4E.toInt())
                repeat(60) { val col = listOf(0xAAFFB347.toInt(), 0x99FF6F91.toInt(), 0x9966D9FF.toInt(), 0xAAFFE08A.toInt())[r.nextInt(4)]
                    glow(r.nextFloat() * w, r.nextFloat() * h * .8f, 20f + r.nextFloat() * 70f, col) }
                p.color = 0xFF05060F.toInt(); var x = 0f
                while (x < w) { val bw = 60f + r.nextFloat() * 110f; val bh = h * (.18f + r.nextFloat() * .3f); c.drawRect(x, h - bh, x + bw, h.toFloat(), p); x += bw + 6f }
            }
            4 -> { sky(0xFFF6C28B.toInt(), 0xFFF4A261.toInt(), 0xFFE76F51.toInt()); p.color = 0xFFFFF1D6.toInt(); c.drawCircle(w * .25f, h * .3f, h * .07f, p)
                ridge(h * .6f, h * .15f, 0xFFD98245.toInt(), 3); ridge(h * .75f, h * .12f, 0xFFB85C30.toInt(), 4); ridge(h * .9f, h * .1f, 0xFF8C3F22.toInt(), 5) }
            5 -> { sky(0xFF02101C.toInt(), 0xFF06283D.toInt(), 0xFF0B3B4F.toInt())
                for (i in 0..4) { p.shader = LinearGradient(0f, h * .1f, 0f, h * .6f, intArrayOf(0x0040FFB0, 0x8840FFB0.toInt(), 0x0040FFB0), null, Shader.TileMode.CLAMP)
                    val path = Path().apply { moveTo(0f, h * (.25f + i * .05f)); cubicTo(w * .3f, h * (.05f + i * .08f), w * .6f, h * (.5f - i * .04f), w.toFloat(), h * (.2f + i * .06f)); lineTo(w.toFloat(), h * (.3f + i * .06f)); cubicTo(w * .6f, h * (.6f - i * .04f), w * .3f, h * (.15f + i * .08f), 0f, h * (.35f + i * .05f)); close() }
                    c.drawPath(path, p) }
                p.shader = null; p.color = Color.WHITE; repeat(90) { c.drawCircle(r.nextFloat() * w, r.nextFloat() * h * .6f, r.nextFloat() * 2.2f, p) }
                ridge(h * .82f, h * .08f, 0xFF010A12.toInt(), 8) }
            6 -> { sky(0xFFE8F1E4.toInt(), 0xFFB7D3B0.toInt(), 0xFF7FA98A.toInt()); glow(w * .5f, h * .2f, h * .5f, 0x66FFFFE0)
                for (layer in 0..2) { p.color = listOf(0xFF6E9C80.toInt(), 0xFF3F6E55.toInt(), 0xFF1F4433.toInt())[layer]
                    var x = -40f; while (x < w + 40) { val th = h * (.25f + r.nextFloat() * .2f) * (1 + layer * .3f); val base = h * (.65f + layer * .12f)
                        c.drawPath(Path().apply { moveTo(x, base); lineTo(x + th * .22f, base - th); lineTo(x + th * .44f, base); close() }, p); c.drawRect(x, base, x + th * .44f, h.toFloat(), p); x += th * .3f } } }
            7 -> { sky(0xFF4FC3F7.toInt(), 0xFFA8E6F5.toInt(), 0xFFE0F7FA.toInt()); water(h * .5f, 0xFF26A6C9.toInt(), 0xFF7FD8D8.toInt())
                p.color = 0xFFF5DEB3.toInt(); c.drawPath(Path().apply { moveTo(0f, h * .78f); cubicTo(w * .4f, h * .7f, w * .7f, h * .85f, w.toFloat(), h * .76f); lineTo(w.toFloat(), h.toFloat()); lineTo(0f, h.toFloat()); close() }, p)
                p.color = 0xCCFFFFFF.toInt(); p.strokeWidth = 5f; p.style = Paint.Style.STROKE
                c.drawPath(Path().apply { moveTo(0f, h * .76f); cubicTo(w * .4f, h * .68f, w * .7f, h * .83f, w.toFloat(), h * .74f) }, p); p.style = Paint.Style.FILL }
            8 -> { sky(0xFFFFE0B2.toInt(), 0xFFFFCCBC.toInt(), 0xFFD1C4E9.toInt()); glow(w * .7f, h * .35f, h * .35f, 0x99FFF3E0.toInt())
                ridge(h * .55f, h * .12f, 0xFFB39DDB.toInt(), 4); ridge(h * .68f, h * .12f, 0xFF9575CD.toInt(), 6); ridge(h * .82f, h * .1f, 0xFF5E4B8B.toInt(), 8) }
            else -> { sky(0xFF5D3A1A.toInt(), 0xFF8B5A2B.toInt(), 0xFFA9743F.toInt())
                for ((x, y, rad, col) in listOf(Quad(.3f, .45f, .22f, 0xFFF4D03F.toInt()), Quad(.7f, .55f, .2f, 0xFFE67E22.toInt()), Quad(.5f, .8f, .15f, 0xFFF5F5F5.toInt()))) {
                    p.color = 0xFFEEE6D8.toInt(); c.drawCircle(w * x, h * y, h * (rad + .03f), p); p.color = col; c.drawCircle(w * x, h * y, h * rad, p)
                    p.color = 0xFFC0392B.toInt(); repeat(7) { c.drawCircle(w * x + (r.nextFloat() - .5f) * h * rad * 1.3f, h * y + (r.nextFloat() - .5f) * h * rad * 1.3f, h * .02f, p) } }
                glow(w * .5f, h * .1f, h * .6f, 0x44FFE0B0) }
        }
        return b
    }

    private data class Quad(val a: Float, val b: Float, val c: Float, val d: Int)

    /** A four-page brand PDF: coloured cover, then pages of headings and lines. */
    private fun pdf(f: File) {
        val doc = android.graphics.pdf.PdfDocument()
        val ink = Paint(Paint.ANTI_ALIAS_FLAG)
        for (n in 1..4) {
            val page = doc.startPage(android.graphics.pdf.PdfDocument.PageInfo.Builder(595, 842, n).create())
            val c = page.canvas
            if (n == 1) {
                ink.shader = LinearGradient(0f, 0f, 595f, 842f, 0xFF1B998B.toInt(), 0xFF2D3047.toInt(), Shader.TileMode.CLAMP); c.drawRect(0f, 0f, 595f, 842f, ink); ink.shader = null
                ink.color = Color.WHITE; ink.textSize = 44f; ink.isFakeBoldText = true; c.drawText("Brand guidelines", 48f, 380f, ink)
                ink.textSize = 22f; ink.isFakeBoldText = false; c.drawText("2027 edition", 48f, 420f, ink)
            } else {
                ink.color = 0xFF2D3047.toInt(); ink.textSize = 26f; ink.isFakeBoldText = true; c.drawText(listOf("Colour", "Type", "Voice")[n - 2], 48f, 90f, ink)
                ink.isFakeBoldText = false; ink.color = 0xFFDDDDDD.toInt()
                for (l in 0 until 24) c.drawRect(48f, 130f + l * 26f, 48f + 300f + (l * 53 % 200), 140f + l * 26f, ink)
            }
            doc.finishPage(page)
        }
        f.outputStream().use(doc::writeTo)
        doc.close()
    }

    /** A soft hum with a rise and fall, like speech, as a WAV. */
    private fun wav(seconds: Int): ByteArray {
        val rate = 16_000
        val s = ShortArray(rate * seconds)
        for (i in s.indices) { val t = i.toDouble() / rate; val env = 0.5 + 0.5 * Math.sin(t * 7) * Math.sin(t * 1.3); s[i] = (Math.sin(2 * Math.PI * 180 * t) * 5000 * env).toInt().toShort() }
        val d = java.nio.ByteBuffer.allocate(44 + s.size * 2).order(java.nio.ByteOrder.LITTLE_ENDIAN)
        d.put("RIFF".toByteArray()).putInt(36 + s.size * 2).put("WAVE".toByteArray()).put("fmt ".toByteArray()).putInt(16).putShort(1).putShort(1)
            .putInt(rate).putInt(rate * 2).putShort(2).putShort(16).put("data".toByteArray()).putInt(s.size * 2)
        s.forEach { d.putShort(it) }
        return d.array()
    }

    /** A short real MP4 panning across the mountain picture, so its first frame makes the chat's preview. Empty if it can't encode. */
    private fun video(out: File) = runCatching {
        val w = 640; val h = 360; val fps = 24; val frames = 36
        val src = scene(1, 960, 540)
        val format = android.media.MediaFormat.createVideoFormat("video/avc", w, h).apply {
            setInteger(android.media.MediaFormat.KEY_COLOR_FORMAT, android.media.MediaCodecInfo.CodecCapabilities.COLOR_FormatYUV420Flexible)
            setInteger(android.media.MediaFormat.KEY_BIT_RATE, 1_500_000); setInteger(android.media.MediaFormat.KEY_FRAME_RATE, fps)
            setInteger(android.media.MediaFormat.KEY_I_FRAME_INTERVAL, 1)
        }
        val codec = android.media.MediaCodec.createEncoderByType("video/avc")
        codec.configure(format, null, null, android.media.MediaCodec.CONFIGURE_FLAG_ENCODE); codec.start()
        val muxer = android.media.MediaMuxer(out.path, android.media.MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
        val bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888); val canvas = Canvas(bmp); val argb = IntArray(w * h)
        val info = android.media.MediaCodec.BufferInfo(); var track = -1; var frame = 0; var sent = false
        try {
            while (true) {
                if (!sent) {
                    val i = codec.dequeueInputBuffer(10_000)
                    if (i >= 0) {
                        val at = frame * 1_000_000L / fps
                        if (frame == frames) { codec.queueInputBuffer(i, 0, 0, at, android.media.MediaCodec.BUFFER_FLAG_END_OF_STREAM); sent = true } else {
                            val dx = frame * 4
                            canvas.drawBitmap(src, android.graphics.Rect(dx, 30, dx + 800, 480), android.graphics.Rect(0, 0, w, h), null)
                            bmp.getPixels(argb, 0, w, 0, 0, w, h)
                            val pl = codec.getInputImage(i)!!.planes
                            for (yy in 0 until h) for (x in 0 until w) {
                                val px = argb[yy * w + x]; val r = (px shr 16) and 255; val g = (px shr 8) and 255; val b = px and 255
                                pl[0].buffer.put(yy * pl[0].rowStride + x * pl[0].pixelStride, (((66 * r + 129 * g + 25 * b + 128) shr 8) + 16).toByte())
                                if (yy % 2 == 0 && x % 2 == 0) {
                                    pl[1].buffer.put((yy / 2) * pl[1].rowStride + (x / 2) * pl[1].pixelStride, (((-38 * r - 74 * g + 112 * b + 128) shr 8) + 128).toByte())
                                    pl[2].buffer.put((yy / 2) * pl[2].rowStride + (x / 2) * pl[2].pixelStride, (((112 * r - 94 * g - 18 * b + 128) shr 8) + 128).toByte())
                                }
                            }
                            codec.queueInputBuffer(i, 0, w * h * 3 / 2, at, 0); frame++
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
        } finally { codec.stop(); codec.release(); runCatching { muxer.stop() }; muxer.release() }
    }.onFailure { Log.w(TAG, "video failed", it) }

    private companion object {
        const val TAG = "DemoSeed"
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        @Volatile var keeping: Job? = null
    }
}
