package io.github.engineerdilnawaz.landrop

import okio.Path.Companion.toPath
import android.app.Application
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Intent
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import io.github.engineerdilnawaz.landrop.core.LOUNGE_CHAT_ID
import io.github.engineerdilnawaz.landrop.core.LOUNGE_NAME
import io.github.engineerdilnawaz.landrop.core.Message
import io.github.engineerdilnawaz.landrop.core.Node
import io.github.engineerdilnawaz.landrop.core.NoteKind
import io.github.engineerdilnawaz.landrop.core.Notifier
import io.github.engineerdilnawaz.landrop.core.PairView
import io.github.engineerdilnawaz.landrop.core.PairedDevice

/**
 * Whether Android shows this app's notifications. Not a POST_NOTIFICATIONS check: that permission only exists from
 * Android 13, and asked about on 12 or older it always reads denied, which kept every notification off there.
 */
fun android.content.Context.mayNotify(): Boolean = NotificationManagerCompat.from(this).areNotificationsEnabled()

/** The process: one Node (this phone as a LANDrop) for the app's screens and its background service alike. */
class LanDropApp : Application(), Notifier, coil3.SingletonImageLoader.Factory {
    lateinit var node: Node
        private set
    /**
     * Why the chats couldn't be opened at start (storage full, the file unreadable): the app then shows a screen that
     * says so, with Try again, rather than crashing each time it opens. Nothing is deleted or started over.
     */
    var startProblem: Throwable? = null
        private set
    /** Whether the Node is up; everything that runs without a screen (service, jobs) waits for it. */
    val started: Boolean get() = ::node.isInitialized
    /** The chat open on screen now, whose messages need no notification. */
    @Volatile var openChat: String? = null

    /**
     * How pictures are read for the screens. A streamed one comes through this phone's own stream proxy, given up on as
     * openFile does, and is never kept on disk: it stays its sender's. Three read at once: each holds its whole file
     * while it's read, and a screen of streamed photos read all together ran the app out of memory.
     */
    override fun newImageLoader(context: coil3.PlatformContext) = coil3.ImageLoader.Builder(context)
        .components {
            add(coil3.network.okhttp.OkHttpNetworkFetcherFactory(callFactory = {
                okhttp3.OkHttpClient.Builder().connectTimeout(8, java.util.concurrent.TimeUnit.SECONDS).readTimeout(45, java.util.concurrent.TimeUnit.SECONDS)
                    .followRedirects(false).followSslRedirects(false).build()
            }))
            add(io.github.engineerdilnawaz.landrop.core.VideoStillDecoder.Factory())
            // Drawings (SVG) too, on a backing that shows them, as the laptops do.
            add(io.github.engineerdilnawaz.landrop.core.BackedSvgDecoder.Factory())
            // Photos, drawings and videos inside a zip, read from it and kept in memory like any other picture.
            add(io.github.engineerdilnawaz.landrop.ui.ZipEntryFetcher.Factory())
            add(io.github.engineerdilnawaz.landrop.ui.ZipEntryFetcher.Keyer())
        }
        // Only the small pictures streamed files' senders make are kept on disk (rememberStill's `keep`), capped, and
        // gone with their message or Clear cache; nothing else read is kept.
        .diskCache { coil3.disk.DiskCache.Builder().directory(context.cacheDir.resolve(THUMBS_DIR).absolutePath.toPath()).maxSizeBytes(THUMBS_BYTES).build() }
        .diskCachePolicy(coil3.request.CachePolicy.DISABLED)
        .fetcherCoroutineContext(kotlinx.coroutines.Dispatchers.IO.limitedParallelism(6))
        .decoderCoroutineContext(kotlinx.coroutines.Dispatchers.IO.limitedParallelism(3))
        .build()

    override fun onCreate() {
        super.onCreate()
        // The call's sound process (CallSoundService) runs nothing else of the app: no database, no network, no Node.
        if (getProcessName().endsWith(":call")) return
        // Debug builds name every disk or network touch on the main thread, and anything left unclosed, in the log
        // (tag StrictMode); never a crash.
        if (BuildConfig.DEBUG) {
            android.os.StrictMode.setThreadPolicy(android.os.StrictMode.ThreadPolicy.Builder().detectDiskReads().detectDiskWrites().detectNetwork().penaltyLog().build())
            android.os.StrictMode.setVmPolicy(android.os.StrictMode.VmPolicy.Builder().detectLeakedClosableObjects().detectLeakedSqlLiteObjects().penaltyLog().build())
        }
        val manager = getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(NotificationChannel(ON, "AirVite is on", NotificationManager.IMPORTANCE_MIN).apply { setShowBadge(false) })
        manager.createNotificationChannel(NotificationChannel(MESSAGES, "Messages", NotificationManager.IMPORTANCE_HIGH))
        manager.createNotificationChannel(NotificationChannel(PAIRING, "Pairing", NotificationManager.IMPORTANCE_HIGH))
        manager.createNotificationChannel(NotificationChannel(HISTORY, "Chat history", NotificationManager.IMPORTANCE_HIGH))
        manager.createNotificationChannel(NotificationChannel(GUESTS, "Guests", NotificationManager.IMPORTANCE_HIGH))
        manager.createNotificationChannel(NotificationChannel(SHARES, "Share requests", NotificationManager.IMPORTANCE_HIGH))
        manager.createNotificationChannel(NotificationChannel(CLIPBOARD, "Clipboard", NotificationManager.IMPORTANCE_DEFAULT))
        manager.createNotificationChannel(NotificationChannel(GROUPS, "Groups", NotificationManager.IMPORTANCE_DEFAULT))
        manager.createNotificationChannel(NotificationChannel(NETWORK, "Network", NotificationManager.IMPORTANCE_DEFAULT))
        manager.createNotificationChannel(NotificationChannel(UPDATES, "Updates", NotificationManager.IMPORTANCE_LOW))
        manager.createNotificationChannel(NotificationChannel(TRANSFERS, "Files moving", NotificationManager.IMPORTANCE_LOW).apply { setShowBadge(false) })
        // A call ringing here pops up but stays silent: the app rings itself, as the phone's ringer is set (CallRinger).
        manager.createNotificationChannel(NotificationChannel(CALLS, "Calls", NotificationManager.IMPORTANCE_HIGH).apply { setSound(null, null); enableVibration(false) })
        manager.createNotificationChannel(NotificationChannel(ON_CALL, "On a call", NotificationManager.IMPORTANCE_LOW).apply { setShowBadge(false) })
        forgetWebApp(manager)
        // Chats restored from Documents/LANDrop wait to be swapped in here, before the database opens.
        io.github.engineerdilnawaz.landrop.core.Backup.swapInRestored(this)
        try {
            // The chats' one store, opened once: the wipe checks it and the Node keeps it.
            val store = io.github.engineerdilnawaz.landrop.core.Store(this)
            // AirVite's go-live: what was kept before is deleted once, settings and paired devices kept, before the chats open.
            io.github.engineerdilnawaz.landrop.core.Wipe.runOnce(this, store)
            io.github.engineerdilnawaz.landrop.core.LocalRoute.start(this)
            node = Node(this, this, store)
        } catch (e: Exception) {
            runCatching { android.util.Log.e("LANDrop", "couldn't open the chats", e) }
            startProblem = e
            return
        }
        // Debug builds only: seeds the demo phone for trying calls. Never set in a release.
        io.github.engineerdilnawaz.landrop.core.DebugHooks.calls?.started(node)
        io.github.engineerdilnawaz.landrop.core.Journal.open(this) {
            io.github.engineerdilnawaz.landrop.core.JournalDevice(
                node.store.identity.id, node.selfName(), io.github.engineerdilnawaz.landrop.core.Journal.model(),
                io.github.engineerdilnawaz.landrop.core.Journal.os(), io.github.engineerdilnawaz.landrop.core.Journal.app(), node.net.mode.value.summary(),
            )
        }
        io.github.engineerdilnawaz.landrop.core.Journal.busy = { node.paired.progress.value.isNotEmpty() }
        io.github.engineerdilnawaz.landrop.core.DevLog.header = { since ->
            val t = java.text.SimpleDateFormat("HH:mm:ss", java.util.Locale.US)
            val kept = io.github.engineerdilnawaz.landrop.core.Journal.lines().firstOrNull()?.at
            val j = io.github.engineerdilnawaz.landrop.core.Journal
            "AirVite ${j.app()} · ${j.model()} · ${j.os()} · id ${node.store.identity.id.take(6)} · Developer mode on since ${since?.let { t.format(java.util.Date(it)) } ?: "?"} (log kept since ${kept?.let { t.format(java.util.Date(it)) } ?: "?"})\n" +
                "Network now: ${node.net.mode.value.summary()} · server :${node.port.value}"
        }
        io.github.engineerdilnawaz.landrop.core.journal("app started")
        io.github.engineerdilnawaz.landrop.core.DevLog.name = { node.store.name() }
        if (node.store.switch("dev_mode", false)) io.github.engineerdilnawaz.landrop.core.DevLog.start(this)
        io.github.engineerdilnawaz.landrop.core.DevMetrics.show(node.store.switch("perf_monitor", false))
        io.github.engineerdilnawaz.landrop.core.UpdateCheck.schedule(this)
        io.github.engineerdilnawaz.landrop.core.BackupWork.let { it.schedule(this, it.every(node.store)) }
    }

    /**
     * Up to 0.2.15 the app was a web page in a frame: its settings, its page's storage (the old device secret among
     * it) and its two notification channels are never used again, so an update clears them once.
     */
    private fun forgetWebApp(manager: NotificationManager) {
        val data = java.io.File(applicationInfo.dataDir)
        java.io.File(data, "shared_prefs/landrop.xml").delete()
        java.io.File(data, "app_webview").takeIf { it.exists() }?.deleteRecursively()
        java.io.File(cacheDir, "WebView").takeIf { it.exists() }?.deleteRecursively()
        listOf("listening", "alerts").forEach { if (manager.getNotificationChannel(it) != null) manager.deleteNotificationChannel(it) }
    }

    private fun open(route: String) = PendingIntent.getActivity(
        this, route.hashCode(),
        Intent(this, MainActivity::class.java).putExtra(MainActivity.ROUTE, route).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )

    private fun post(id: Int, notification: android.app.Notification) {
        if (!mayNotify()) return
        NotificationManagerCompat.from(this).notify(id, notification)
    }

    /**
     * Settings › Notifications: banners of this kind wanted. Nothing when they're off altogether; otherwise each kind
     * has its own switch under Notify me about, on until turned off.
     */
    private fun wants(kind: String) = node.store.switch("notify", true) && node.store.switch(kind, true)

    /**
     * Whether a message is about you: it @mentions you or replies to one of yours. Those come through on Mentions and
     * replies even with Messages or Wi-Fi Lounge off, so being asked something directly isn't missed.
     */
    private fun aboutMe(message: Message) =
        message.replyTo?.senderId.let { it == "self" || it == node.store.identity.id } ||
            runCatching { io.github.engineerdilnawaz.landrop.ui.mentionsMe(message.text, node.selfName()) }.getOrDefault(false)

    override fun message(message: Message, from: PairedDevice) = said(message, from.name, "notify_messages")

    override fun relayMessage(message: Message) = said(message, message.senderName, "notify_messages")

    override fun groupMessage(message: Message, group: io.github.engineerdilnawaz.landrop.core.Group) = said(message, "${group.name} · ${message.senderName}${mentioned(message)}", "notify_messages")

    override fun loungeMessage(message: Message) = said(message, "$LOUNGE_NAME · ${message.senderName}${mentioned(message)}", "notify_lounge")

    /**
     * A reaction to one of your own messages, in a chat that isn't on screen: "Sam reacted ❤️ to: …", under the same
     * switch the chat's messages follow (Messages, or Wi-Fi Lounge), so a chat kind turned off stays silent. Each chat
     * keeps one, replaced by the next; taking a reaction back never notifies.
     */
    override fun reaction(message: Message, who: String, emoji: String) {
        if (openChat == message.chatId) return
        if (!wants(if (message.chatId == LOUNGE_CHAT_ID) "notify_lounge" else "notify_messages")) return
        val preview = message.text?.takeIf { it.isNotBlank() }?.replace('\n', ' ')?.take(80) ?: message.attachment?.name ?: "your message"
        val text = if (node.store.switch("notify_text", true)) "$who reacted $emoji to: $preview" else "$who reacted $emoji"
        post(
            "react:${message.chatId}".hashCode(),
            NotificationCompat.Builder(this, MESSAGES)
                .setSmallIcon(R.drawable.ic_notify)
                .setContentTitle(who)
                .setContentText(text)
                .setStyle(NotificationCompat.BigTextStyle().bigText(text))
                .setCategory(NotificationCompat.CATEGORY_MESSAGE)
                .setContentIntent(open("chat/${message.chatId}/${message.id}"))
                .setAutoCancel(true)
                .build(),
        )
    }

    /** Named with an @mention: the notification says so, so it isn't lost among the group's others. */
    private fun mentioned(message: Message) =
        if (runCatching { io.github.engineerdilnawaz.landrop.ui.mentionsMe(message.text, node.selfName()) }.getOrDefault(false)) " mentioned you" else ""

    /**
     * A message arrived in a chat that isn't the one on screen: who wrote, and their words unless they're kept back.
     * [kind] is the switch it follows (Messages or Wi-Fi Lounge), unless it's about you and Mentions and replies is on.
     */
    private fun said(message: Message, title: String, kind: String) {
        // Settings → Notifications: none at all, only some kinds, or only who wrote.
        if (openChat == message.chatId) return
        if (!(wants(kind) || (aboutMe(message) && wants("notify_mentions")))) return
        val text = if (node.store.switch("notify_text", true)) message.text else "New message"
        post(
            message.chatId.hashCode(),
            NotificationCompat.Builder(this, MESSAGES)
                .setSmallIcon(R.drawable.ic_notify)
                .setContentTitle(title)
                .setContentText(text)
                .setStyle(NotificationCompat.BigTextStyle().bigText(text))
                .setCategory(NotificationCompat.CATEGORY_MESSAGE)
                .setContentIntent(open("chat/${message.chatId}/${message.id}"))
                .setAutoCancel(true)
                .build(),
        )
    }

    /** Streams stopped or shared again where you aren't looking: "3 media stream off", as the chat's pill says it. */
    override fun streamNews(chatId: String, title: String) {
        if (openChat == chatId || !wants("notify_messages")) return
        val news = node.store.unseenStreamNews(chatId).takeIf { it.isNotEmpty() } ?: return
        post(
            "stream:$chatId".hashCode(),
            NotificationCompat.Builder(this, MESSAGES)
                .setSmallIcon(R.drawable.ic_notify)
                .setContentTitle(title)
                .setContentText(io.github.engineerdilnawaz.landrop.ui.streamNewsText(news))
                .setCategory(NotificationCompat.CATEGORY_MESSAGE)
                .setOnlyAlertOnce(true)
                .setContentIntent(open("chat/$chatId/${news.first().id}"))
                .setAutoCancel(true)
                .build(),
        )
    }

    /**
     * A browser joining as a guest, waiting for the owner to say whether it's someone from before: the app's own sheet
     * asks while it's on screen (this then comes quietly); the notification stays, and a tap opens the question again,
     * until it's answered. Gone once no one is waiting.
     */
    override fun guestJoining(waiting: Boolean) {
        val id = "guest-joining".hashCode()
        if (!waiting) return NotificationManagerCompat.from(this).cancel(id)
        val foreground = runCatching {
            android.app.ActivityManager.RunningAppProcessInfo().also(android.app.ActivityManager::getMyMemoryState).importance <=
                android.app.ActivityManager.RunningAppProcessInfo.IMPORTANCE_FOREGROUND
        }.getOrDefault(false)
        if (!wants("notify_pairing")) return
        post(
            id,
            NotificationCompat.Builder(this, GUESTS)
                .setSmallIcon(R.drawable.ic_notify)
                .setContentTitle("A guest is joining")
                .setContentText("Is this someone you've chatted with before? They wait until you answer.")
                .setContentIntent(open("guest-ask"))
                .setOnlyAlertOnce(true)
                .setSilent(foreground)
                .build(),
        )
    }

    /**
     * Someone asks to open one of this phone's private share links: Allow and Reject right on it (ShareActionReceiver),
     * and a tap opens that link's page with its requests. Replaced, quietly, when the same browser asks again.
     */
    override fun shareRequest(share: io.github.engineerdilnawaz.landrop.core.Share, request: io.github.engineerdilnawaz.landrop.core.ShareRequest) {
        if (!wants("notify_pairing")) return
        fun action(allow: Boolean) = PendingIntent.getBroadcast(
            this, "share:${share.id}:${request.who}:$allow".hashCode(),
            Intent(this, ShareActionReceiver::class.java).putExtra(ShareActionReceiver.SHARE, share.id).putExtra(ShareActionReceiver.WHO, request.who).putExtra(ShareActionReceiver.ALLOW, allow),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        post(
            shareNote(share.id, request.who),
            NotificationCompat.Builder(this, SHARES)
                .setSmallIcon(R.drawable.ic_notify)
                .setContentTitle("${request.name} wants to open your link")
                .setContentText(io.github.engineerdilnawaz.landrop.core.Shares.title(share))
                .setContentIntent(open("share/${share.id}"))
                .addAction(0, "Allow", action(true))
                .addAction(0, "Reject", action(false))
                .setOnlyAlertOnce(true)
                .setAutoCancel(true)
                .build(),
        )
    }

    override fun shareAnswered(shareId: String, who: String) = NotificationManagerCompat.from(this).cancel(shareNote(shareId, who))

    private fun shareNote(shareId: String, who: String) = "share-request:$shareId:$who".hashCode()

    override fun pairRequest(view: PairView) {
        if (!wants("notify_pairing")) return
        post(
            view.requestId.hashCode(),
            NotificationCompat.Builder(this, PAIRING)
                .setSmallIcon(R.drawable.ic_notify)
                .setContentTitle("${view.name} wants to pair")
                .setContentText("Waiting for your answer. Open AirVite to allow or decline.")
                .setContentIntent(open("pair/${view.requestId}"))
                .setAutoCancel(true)
                .setTimeoutAfter(10 * 60 * 1000L)
                .build(),
        )
    }

    override fun pairAnswered(requestId: String, deviceId: String, name: String, kind: NoteKind) {
        val (title, text) = when (kind) {
            NoteKind.Paired -> "Paired with $name" to "You can chat now."
            NoteKind.PairDeclined -> "You declined $name" to "Not paired. Nothing was shared."
            else -> "$name's pairing request ended" to "It was cancelled or ran out of time. Not paired."
        }
        if (!wants("notify_pairing")) return
        // Same id as the request's notification, so it's replaced rather than added; quietly.
        post(
            requestId.hashCode(),
            NotificationCompat.Builder(this, PAIRING)
                .setSmallIcon(R.drawable.ic_notify)
                .setContentTitle(title)
                .setContentText(text)
                // Paired opens the new chat; declined or ended, that device on Devices.
                .setContentIntent(open(if (kind == NoteKind.Paired) "chat/pair:$deviceId" else "device/$deviceId"))
                .setSilent(true)
                .setAutoCancel(true)
                .build(),
        )
    }

    override fun historyRequest(from: PairedDevice) {
        if (!wants("notify_pairing")) return
        post(
            "history:${from.id}".hashCode(),
            NotificationCompat.Builder(this, HISTORY)
                .setSmallIcon(R.drawable.ic_notify)
                .setContentTitle("${from.name} asks for your chat history")
                .setContentText("Open AirVite to allow or decline.")
                .setContentIntent(open("ask/${from.id}"))
                .setAutoCancel(true)
                .build(),
        )
    }

    override fun historyAnswer(from: PairedDevice, text: String) {
        if (openChat == "pair:${from.id}" || !wants("notify_pairing")) return
        post(
            "history-answer:${from.id}".hashCode(),
            NotificationCompat.Builder(this, HISTORY)
                .setSmallIcon(R.drawable.ic_notify)
                .setContentTitle("Chat history from ${from.name}")
                .setContentText(text)
                .setContentIntent(open("chat/pair:${from.id}"))
                .setAutoCancel(true)
                .build(),
        )
    }

    override fun unpaired(from: PairedDevice) {
        if (!wants("notify_pairing")) return
        post(
            "unpaired:${from.id}".hashCode(),
            NotificationCompat.Builder(this, PAIRING)
                .setSmallIcon(R.drawable.ic_notify)
                .setContentTitle("${from.name} unpaired")
                .setContentText("Your chat stays to read. Pair again to keep talking.")
                .setContentIntent(open("chat/pair:${from.id}"))
                .setAutoCancel(true)
                .build(),
        )
    }

    /** A paired device copied what this phone shared: tapped, Clipboard › Shared opens at that clip, flashed. */
    override fun clipCopied(clip: io.github.engineerdilnawaz.landrop.core.Clip, by: PairedDevice) {
        if (!wants("notify_clipboard")) return
        // Its words only when banners may show what was written, as for messages.
        val what = if (clip.text.isEmpty()) "Picture" else if (node.store.switch("notify_text", true)) clip.text else "A clip you shared"
        post(
            "clip-copied:${clip.id}".hashCode(),
            NotificationCompat.Builder(this, CLIPBOARD)
                .setSmallIcon(R.drawable.ic_notify)
                .setContentTitle("${by.name} copied what you shared")
                .setContentText(what)
                .setContentIntent(open("clip/${clip.id}"))
                .setAutoCancel(true)
                .build(),
        )
    }

    /** A paired device stopped sharing a clip: it's gone, so tapped, Clipboard › Shared opens. */
    override fun clipUnshared(by: PairedDevice) {
        if (!wants("notify_clipboard")) return
        post(
            "clip-unshared:${by.id}".hashCode(),
            NotificationCompat.Builder(this, CLIPBOARD)
                .setSmallIcon(R.drawable.ic_notify)
                .setContentTitle("${by.name} stopped sharing a clip")
                .setContentText("It's no longer on your Clipboard.")
                .setContentIntent(open("clip/"))
                .setAutoCancel(true)
                .build(),
        )
    }

    /** A member put this phone in a group: tapped, that group's chat opens. */
    override fun groupAdded(group: io.github.engineerdilnawaz.landrop.core.Group, by: PairedDevice) {
        if (!wants("notify_groups")) return
        post(
            "group-added:${group.id}".hashCode(),
            NotificationCompat.Builder(this, GROUPS)
                .setSmallIcon(R.drawable.ic_notify)
                .setContentTitle("${by.name} added you to ${group.name}")
                .setContentText("Open the group to chat.")
                .setContentIntent(open("chat/${group.id}"))
                .setAutoCancel(true)
                .build(),
        )
    }

    /**
     * A VPN came on. It's told whether or not notifications are wanted for messages: devices quietly failing to
     * find each other is the kind of thing nobody works out on their own. One notification, replaced if it comes
     * on again, and it goes to Devices, where a device can still be added by its address.
     */
    override fun vpnOn() {
        post(
            "vpn".hashCode(),
            NotificationCompat.Builder(this, NETWORK)
                .setSmallIcon(R.drawable.ic_notify)
                .setContentTitle("A VPN is on")
                .setContentText("Devices may stop finding each other. Turn it off, or add one by its address.")
                .setStyle(NotificationCompat.BigTextStyle().bigText("Devices may stop finding each other while a VPN is on: it takes AirVite's announcements down its tunnel instead of over your Wi-Fi. Turn it off, or add a device by its address."))
                .setContentIntent(open("devices"))
                .setAutoCancel(true)
                .build(),
        )
    }

    /**
     * A newer LANDrop, found with the app closed: one quiet notification, replaced by a newer one, that opens the
     * update sheet. False when notifications aren't allowed, so it's told again once they are.
     */
    fun updateOut(version: String, hard: Boolean): Boolean {
        if (!mayNotify()) return false
        post(
            "update".hashCode(),
            NotificationCompat.Builder(this, UPDATES)
                .setSmallIcon(R.drawable.ic_notify)
                .setContentTitle("AirVite $version is out")
                .setContentText(if (hard) "This update is needed to keep using AirVite with others" else "Tap to update")
                .setContentIntent(open("update"))
                .setAutoCancel(true)
                .build(),
        )
        return true
    }

    companion object {
        const val ON = "on"
        const val MESSAGES = "messages"
        const val PAIRING = "pairing"
        const val HISTORY = "history"
        const val GUESTS = "guests"
        const val SHARES = "shares"
        const val CLIPBOARD = "clipboard"
        const val GROUPS = "groups"
        const val NETWORK = "network"
        const val UPDATES = "updates"
        const val TRANSFERS = "transfers"
        const val CALLS = "calls"
        const val ON_CALL = "on_call"
    }
}

/** Where streamed files' small pictures are kept (Coil's disk cache), and at most how much of them. */
const val THUMBS_DIR = "thumbs"
private const val THUMBS_BYTES = 100L * 1024 * 1024

/** Allow or Reject on a share request's notification, without opening the app. */
class ShareActionReceiver : android.content.BroadcastReceiver() {
    override fun onReceive(context: android.content.Context, intent: Intent) {
        runCatching {
            val share = intent.getStringExtra(SHARE) ?: return
            val who = intent.getStringExtra(WHO) ?: return
            (context.applicationContext as LanDropApp).node.shares.answer(share, who, intent.getBooleanExtra(ALLOW, false))
        }
    }

    companion object {
        const val SHARE = "share"
        const val WHO = "who"
        const val ALLOW = "allow"
    }
}
