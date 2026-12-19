package io.github.engineerdilnawaz.landrop.core

import kotlin.random.Random

/**
 * Test data for debug builds (Settings → Developer mode): paired devices that aren't really there, groups of them, and
 * thousands of messages in their chats and the Wi-Fi Lounge, to try the app with a full history. Every id starts with
 * 5eed, so it all comes out again with [remove] and never mixes with real chats.
 */
object Seed {
    private const val MARK = "5eed"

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
                store.add(id, name, "seed-key", "http://127.0.0.1:9")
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
        }
        return count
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
    }
}
