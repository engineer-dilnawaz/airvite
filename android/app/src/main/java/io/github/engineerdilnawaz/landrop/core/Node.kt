package io.github.engineerdilnawaz.landrop.core

import io.github.engineerdilnawaz.landrop.crypto.PairCrypto
import android.content.Context
import android.os.Build
import android.provider.Settings
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext

/**
 * This phone as a LANDrop: its store, its server, Bonjour, pairing and paired chats, wired together and started once
 * per process. The phone's counterpart of a laptop's startHost.
 */
class Node(private val context: Context, private val notify: Notifier, val store: Store) {
    @OptIn(ExperimentalCoroutinesApi::class)
    val loop = Dispatchers.IO.limitedParallelism(1)
    // Rule one: the app never crashes. Background work that fails is written down and the rest carries on.
    val scope = CoroutineScope(SupervisorJob() + loop + Survive)
    val discovery = Discovery(context)
    /** Every other LANDrop by who it is, and whether it's here: what every screen reads, never Bonjour directly. */
    val peers: PeerDirectory = PeerDirectory(store, scope, network = ::network, onHealth = { id, health -> paired.heardHealth(id, health); heardMode(id, health) })

    /** Each paired device's connection mode as it last said (Health.mode): journaled when it changes. */
    private val peerModes = java.util.concurrent.ConcurrentHashMap<String, String>()
    private fun heardMode(id: String, health: Health) {
        val mode = health.mode?.take(160)?.let(::shortMode) ?: return
        if (peerModes.put(id, mode) != mode) journal("${who(health.name ?: store.byId(id)?.name, id)} · their mode: $mode")
    }

    /** When each paired device last answered the Wi-Fi broadcast, and was last seen over Bluetooth: for Restore's line. */
    private val broadcastHeard = java.util.concurrent.ConcurrentHashMap<String, Long>()
    private val bluetoothSeen = java.util.concurrent.ConcurrentHashMap<String, Long>()
    /** Paired devices the Wi-Fi was asked about for a failed delivery, until one gets through: noted once each time. */
    private val whereAsked = java.util.concurrent.ConcurrentHashMap.newKeySet<String>()
    private fun askedWhere(id: String) {
        if (!whereAsked.add(id)) return
        val at = System.currentTimeMillis()
        val name = store.byId(id)?.name
        journal("asked the Wi-Fi where ${who(name, id)} is (broadcast)")
        scope.launch {
            kotlinx.coroutines.delay(Broadcast.ASK_EVERY_MS)
            if ((broadcastHeard[id] ?: 0L) < at) journal("no answer from ${who(name, id)} on the Wi-Fi")
        }
    }

    /** The other device's last known mode, for Restore's check (its address says more: see [blockers]). */
    fun peerMode(id: String): String? = peerModes[id]
    val avatars = Avatars(context)
    /** Finds paired devices nearby where the Wi-Fi hides them, and swaps addresses with them. */
    /**
     * Asking the Wi-Fi who runs LANDrop, where Bonjour isn't heard. An answer is only an address: what's there is
     * asked who it is. A paired device's is tried as its route, kept only once it proves it; any other is listed as
     * Bonjour would have listed it, so a phone whose Bonjour hears no one (a Huawei on Android 12) still sees who's here.
     */
    private val broadcast = Broadcast({ _port.value }) { url ->
        scope.launch {
            val health = Net.health(url)
            // Its own answer, heard back off the Wi-Fi: nothing to find, nor to write down every round.
            if (health?.id == store.identity.id) return@launch
            health?.id?.let { broadcastHeard[it] = System.currentTimeMillis() }
            journal(health?.id?.let { "found ${who(health.name, it)} at ${hostPort(url)} via broadcast" } ?: "broadcast answer from ${hostPort(url)}, but nothing answers there")
            val id = health?.id?.takeIf { it != store.identity.id } ?: return@launch
            if (store.byId(id)?.unpaired == false) {
                if (worthTrying(true, peers.here.value[id]?.url, url)) peers.hinted(id, url, "broadcast")
            } else if (peers.here.value[id]?.url != url) withContext(loop) {
                peers.sighted(Seen(id, health.name ?: health.host.removeSuffix(".local"), url, health.protocolVersion, health.face, health.avatarAt), "broadcast")
            }
        }
    }
    /** Asked while a paired device is away: on start, and whenever who's here changes. */
    /** Pulled down on Devices: Bonjour listens afresh, the Wi-Fi is asked who's here, and paired devices are tried again. */
    suspend fun lookAgain() {
        if (net.state.value != NetWatch.Net.Local) return
        discovery.rescan()
        kotlinx.coroutines.withContext(Dispatchers.IO) { askWhoIsHere(everyone = true) }
        // On the loop, as everything else that changes the directory: from the screen's thread it could change it
        // while the loop was mid-way through it.
        withContext(loop) {
            peers.reconnect()
            for (id in store.withNews()) paired.reachable(id)
        }
    }

    /** Asked of everyone on start, on joining a Wi-Fi and on a pull-down; otherwise only while a paired device is away. */
    private fun askWhoIsHere(everyone: Boolean = false) {
        if (everyone || store.paired().any { !it.unpaired && it.id !in peers.here.value }) broadcast.ask()
    }

    /** A Wi-Fi link straight to a paired phone: the last way left, opened only when nothing else reaches it. */
    val direct = DirectLink(context)
    val bluetooth = Bluetooth(
        context, store, scope,
        self = { address()?.let { NearbyInfo(store.identity.id, selfName(), PROTOCOL_VERSION, listOf(it), d = direct.available().takeIf { it }) } },
        away = { store.paired().filter { it.id !in peers.here.value } },
        // Found nearby: tried at each address it gave, and here once one answers. Its photo stays as it was known.
        found = { info, askLink ->
            scope.launch {
                bluetoothSeen[info.id] = System.currentTimeMillis()
                journal("found ${who(info.name, info.id)} at ${info.urls.joinToString { hostPort(it) }} via bluetooth")
                val known = peers.get(info.id)
                for (url in info.urls) {
                    // The other kind of build (test or real) answering there is skipped; one not answering yet is still tried.
                    if (Net.anyHealth(url)?.let(Net::sameBuild) == false) continue
                    peers.sighted(Seen(info.id, info.name, url, info.v, known?.face, known?.photo), "bluetooth")
                }
                if (info.d == true) linkIfStillAway(info, askLink)
            }
        },
        // A paired phone nearby can't reach this one any other way: opened for it, if nothing else is open.
        openLink = { id -> if (id in peers.here.value) null else direct.host(id)?.also { scope.launch { watchLink() } } },
        onRenamed = { phoneRenamed() },
    )
    /** On a VPN, devices stop finding each other: the app says so, wherever you are in it. */
    val vpn = VpnWatch(context)
    /** Wi-Fi, mobile data or nothing, for the banner at the top of the app. */
    val net = NetWatch(context, scope, ::network)
    private val _port = MutableStateFlow(0)
    val port: StateFlow<Int> = _port

    /**
     * What this phone is called to others, by the choice in Edit profile: its Bluetooth name, the phone's name, or one
     * typed in LANDrop. Before a choice, a name typed in LANDrop, else the Bluetooth name, else the phone's.
     */
    fun selfName(): String = when (nameSource()) {
        NameSource.Bluetooth -> bluetooth.name() ?: phoneName()
        NameSource.Phone -> phoneName()
        NameSource.Own -> store.name() ?: phoneName()
        null -> store.name() ?: bluetooth.name() ?: phoneName()
    }

    /**
     * A paired phone found over Bluetooth whose Wi-Fi addresses still don't answer after a moment (no Wi-Fi in
     * common, or one that keeps its devices apart): asked to open a direct link, joined, and tried there.
     */
    private suspend fun linkIfStillAway(info: NearbyInfo, askLink: suspend () -> LinkInfo?) {
        kotlinx.coroutines.delay(LINK_AFTER_MS)
        if (info.id in peers.here.value || direct.open != null || !direct.available()) return
        val port = info.urls.firstNotNullOfOrNull { runCatching { java.net.URI(it).port }.getOrNull()?.takeIf { p -> p > 0 } } ?: return
        val link = askLink() ?: return
        val host = direct.join(info.id, link) ?: return
        // Kept as a route only once it proves it's that phone there.
        peers.hinted(info.id, "http://$host:$port", "direct")
        watchLink()
    }

    private var linkWatch: kotlinx.coroutines.Job? = null

    /**
     * While a link is open: closed once the Wi-Fi reaches that phone again, or when nothing came over it for a while,
     * so it never holds the radio longer than it's needed.
     */
    private fun watchLink() {
        if (linkWatch?.isActive == true) return
        linkWatch = scope.launch {
            while (true) {
                kotlinx.coroutines.delay(LINK_CHECK_MS)
                val open = direct.open ?: break
                val wifi = peers.get(open.peerId)?.routes.orEmpty().filter { !it.url.contains("//${DirectLink.SUBNET}") }
                val wifiWorks = wifi.any { peers.proves(open.peerId, it.url) }
                val overLink = peers.here.value[open.peerId]?.url?.contains("//${DirectLink.SUBNET}") == true
                val idle = !overLink && System.currentTimeMillis() - open.since > LINK_UNUSED_MS
                if (wifiWorks || idle || store.byId(open.peerId)?.unpaired != false) {
                    direct.close()
                    // Back to its Wi-Fi address, now the link is gone.
                    if (wifiWorks) peers.reconnect()
                    break
                }
            }
        }
    }

    fun nameSource(): NameSource? = store.setting("name_source")?.let { s -> NameSource.entries.firstOrNull { it.name == s } }

    /** The phone's own name, as Settings → About phone has it; its model where it has none. */
    fun phoneName(): String =
        Settings.Global.getString(context.contentResolver, Settings.Global.DEVICE_NAME)?.takeIf { it.isNotBlank() } ?: Build.MODEL

    /** Edit profile's choice: follow the Bluetooth name or the phone's, or use `own`. */
    fun useName(source: NameSource, own: String?) = scope.launch {
        if (source == NameSource.Own && !own.isNullOrBlank()) store.setName(own.trim())
        store.setSetting("name_source", source.name)
        announce()
    }

    /** The phone was renamed in its settings: a name that follows it changes here and on every device. */
    private fun phoneRenamed() {
        store.touch()
        scope.launch { announce() }
    }

    /** What happened, for the Notifications list: kept across restarts. */
    val notes = NoteLog(store)

    val pairing = Pairing(
        store, scope,
        heard = { peers.here.value[it] },
        selfName = ::selfName,
        port = { _port.value },
        onPaired = { device ->
            device.url?.let { url ->
                peers.worked(device.id, url, "inbound", device.name)
                // What it can do (play streams, join groups) is only kept for paired devices: hear it now it is one.
                scope.launch { peers.proves(device.id, url) }
            }
            paired.reachable(device.id)
        },
        onIncoming = notify::pairRequest,
        log = notes,
        onAnswered = notify::pairAnswered,
    )
    /** The current call's sound routing, set while a call runs; null when there is none. */
    val callAudio = kotlinx.coroutines.flow.MutableStateFlow<CallAudio?>(null)

    val paired = Paired(
        context, store, scope,
        selfName = ::selfName,
        onMessage = notify::message,
        // What a paired device shares lands on this phone's clipboard, ready to paste: words, or a picture any app can paste.
        onClip = { clip ->
            android.os.Handler(android.os.Looper.getMainLooper()).post {
                runCatching {
                    if (clip.image != null) copyPicture(context, java.io.File(clipsDir(context), clip.id))
                    else context.getSystemService(android.content.ClipboardManager::class.java)
                        ?.setPrimaryClip(android.content.ClipData.newPlainText(INCOMING_LABEL, clip.text))
                }
            }
        },
        // Not reached where it's known to be, even if it's shown here: the Wi-Fi is asked where it is now (its port may
        // have changed), at most every few seconds.
        onUnreachable = { scope.launch { peers.failed(it, "couldn't deliver"); askedWhere(it); launch(Dispatchers.IO) { broadcast.ask() } } },
        onReached = { id, url -> scope.launch { whereAsked.remove(id); peers.worked(id, url, "inbound") } },
        onHeardFrom = { id, address -> peers.heardFrom(id, address) },
        onHistoryAsk = notify::historyRequest,
        onHistoryAnswer = notify::historyAnswer,
        onUnpaired = notify::unpaired,
        log = notes,
        isHere = { it in peers.here.value },
        urlOf = { peers.here.value[it]?.url },
        onHint = { id, url -> scope.launch { peers.hinted(id, url) } },
        onGroupMessage = notify::groupMessage,
        onRevoked = ::forgetStreamed,
        onClipCopied = notify::clipCopied,
        onClipUnshared = notify::clipUnshared,
        onGroupAdded = notify::groupAdded,
        onStreamNews = { chatId, from -> notify.streamNews(chatId, store.group(chatId)?.let { "${from.name} in ${it.name}" } ?: from.name) },
        onReaction = notify::reaction,
    )
    /**
     * Voice calls with paired phones (`calls.state`, `start`, `accept`, `decline`, `hangUp`, `mute`), their sound over
     * WebRTC; Android's call system, the ringing and the call's service follow its state.
     */
    val calls: Calls = Calls(
        selfId = { store.identity.id },
        // A debug build's demo phone (DebugHooks) gets its own script; in a release the hook is never set.
        media = { peer ->
            DebugHooks.calls?.media(peer)
                // The sound in its own process: whatever breaks there ends this call only, never the app.
                ?: RemoteCallMedia(
                    context,
                    onRoute = { route -> Calls.peerOf(calls.state.value)?.let { journal("call with ${callName(it)}: connected via $route") } },
                    onStats = { q -> journal("call with ${callName(peer)}: sounded $q") },
                    onLost = { calls.mediaLost(it) },
                    onReport = { why -> journal("call with ${callName(peer)}: $why"); Journal.soon() },
                    dscp = store.switch(CALL_DSCP_SETTING, true),
                    lowLatencyWifi = store.switch(CALL_LOW_LATENCY_SETTING, true),
                ).also { journal("call with ${callName(peer)}: voice marking ${if (store.switch(CALL_DSCP_SETTING, true)) "on" else "off"}, low-latency Wi-Fi ${if (store.switch(CALL_LOW_LATENCY_SETTING, true)) "on" else "off"}") }
        },
        send = { id, event -> DebugHooks.calls?.send(id, event) ?: paired.sendCall(id, event) },
        scope = scope,
    ).also { paired.calls = it }
    private val callTelecom = CallTelecom(context, calls, scope, ::callName) { callAudio.value = it }
    private val callRinger = CallRinger(context)

    /** Voice calls are switched on here (Settings → Chats, a test for now): only then does this phone say it takes them. */
    fun callsOn() = runCatching { store.switch(CALLS_TEST_SETTING, false) }.getOrDefault(false)

    private fun callName(peer: String) = store.byId(peer)?.name?.takeIf { it.isNotBlank() } ?: "a paired phone"

    init {
        // A save that failed for want of room, anywhere it was caught: the person is told their storage is full.
        Space.onFull = { store.noRoom() }
        // While storage is full, looked at each minute: once the smallest file that waited fits, the banner goes and waiting files come.
        scope.launch {
            store.full.collect { full ->
                if (!full) return@collect
                while (!Space.hasRoom(store.filesDir, store.neededBytes)) kotlinx.coroutines.delay(60_000)
                store.roomAgain()
                paired.retryNow()
            }
        }
        // Each step of a call, in order: Telecom, the ringing, the service, and a line in the journal (never the SDP).
        scope.launch {
            var last: CallState = CallState.Idle
            var service = false
            // The current call's states so far and when it began, for its row in the chat once it ends.
            val seen = mutableListOf<CallState>()
            var startedAt = 0L
            calls.state.collect { s ->
                runCatching { callHistory(s, seen, startedAt)?.let { startedAt = it } }
                runCatching { callTelecom.follow(s) }
                runCatching { callRinger.follow(s) }
                service = runCatching { CallService.follow(context, s, service, ::callName) }.getOrDefault(service)
                callStep(last, s)?.let { step -> Calls.peerOf(s)?.let { journal("call with ${who(callName(it), it)}: $step") } }
                // Voice calls are a test for now: a failed one goes up to the developer within a minute.
                if (s is CallState.Ended && (s.reason == CallEnd.Failed || s.reason == CallEnd.Away) && last !is CallState.Ended) runCatching { Journal.soon() }
                last = s
            }
        }
    }

    /**
     * Follows one call's states and, when it ends, writes its row in the chat with that phone, once per call: only here,
     * never queued or sent, and delivered so nothing waits on it. Returns when a new call began, when one did.
     */
    private fun callHistory(s: CallState, seen: MutableList<CallState>, startedAt: Long): Long? {
        val id = Calls.idOf(s) ?: return null
        val peer = Calls.peerOf(s) ?: return null
        val new = seen.firstOrNull()?.let(Calls::idOf) != id
        if (new) seen.clear()
        if (seen.lastOrNull() is CallState.Ended) return null
        seen += s
        val at = if (new) System.currentTimeMillis() else startedAt
        val record = callRecord(seen, System.currentTimeMillis()) ?: return at.takeIf { new }
        val outgoing = record.outgoing
        store.addMessage(Message(
            "call:$id", pairChatId(peer), if (outgoing) "self" else peer, if (outgoing) selfName() else callName(peer),
            at, null, null, delivered = true, call = record,
        ))
        return at.takeIf { new }
    }

    /** What the journal says of a call moving from `last` to `s`, or null when nothing worth a line changed. */
    private fun callStep(last: CallState, s: CallState): String? = when {
        s is CallState.Outgoing && last !is CallState.Outgoing -> "calling"
        s is CallState.Outgoing && s.ringing && (last as? CallState.Outgoing)?.ringing == false -> "ringing"
        s is CallState.Incoming && last !is CallState.Incoming -> "ringing here"
        s is CallState.Connecting && last !is CallState.Connecting -> "picked up, connecting"
        s is CallState.Active && last !is CallState.Active -> "connected"
        s is CallState.Active && s.reconnecting && (last as? CallState.Active)?.reconnecting == false -> "voices stopped, reconnecting"
        s is CallState.Active && !s.reconnecting && (last as? CallState.Active)?.reconnecting == true -> "reconnected"
        s is CallState.Ended && last !is CallState.Ended -> "ended: ${s.reason}"
        else -> null
    }

    /** Sharp previews of photos and videos not here yet, made from the file while its sender is here. */
    val previews = Previews(context, scope, { store.setting(PREVIEW_SIZE_SETTING) }) { store.touch() }
    /** The Wi-Fi Lounge: the public channel this phone shares with every LANDrop on this Wi-Fi. */
    val lounge = Lounge(
        context, store, scope,
        selfName = ::selfName,
        peers = { peers.here.value.values },
        onMessage = notify::loungeMessage,
        moved = paired::moved,
        onRevoked = ::forgetStreamed,
        onTransfer = { ids, title -> transfers.follow(ids, title) },
        onReaction = notify::reaction,
    )
    /** Files moving because of a tap, in a notification with a progress bar (Android's transfer jobs from 14). */
    val transfers = Transfers(context, scope, paired.progress)
    /** Browsers on this Wi-Fi this phone hosts as guests, from Devices → Invite a guest. */
    val guests = Guests(context, store, scope, loop, ::selfName, ::address, ::hotspotUrl, onMessage = notify::relayMessage, onAsking = notify::guestJoining, onReaction = notify::reaction)
    /** Share links (Devices → Share links): read-only bundles this phone serves over the guest channel. */
    val shares = Shares(context, store, scope, loop, guests, ::selfName, ::address, ::hotspotUrl, onRequest = notify::shareRequest, onAnswered = notify::shareAnswered)
        .also { guests.shares = it }

    /** This phone's person reacted to a message with `emoji`, or took theirs back (null): the Lounge's way, or the chats'. */
    fun react(m: Message, emoji: String?) { if (m.chatId == LOUNGE_CHAT_ID) lounge.react(m.id, emoji) else paired.react(m.id, emoji) }

    /** Clears this phone's copy of the Wi-Fi Lounge, on every Wi-Fi, with what was streamed or previewed of its files. */
    suspend fun clearLounge() {
        val ids = lounge.clearAll().await()
        withContext(Dispatchers.IO) { for (id in ids) { StreamCache.forget(id); previews.forget(id) } }
    }

    /**
     * Settings → Chats → Wi-Fi Lounge, at once, no restart. On: every LANDrop here is followed and caught up on, as if
     * just found. Off: nobody is followed any more, and this phone's copy of the Lounge goes (as Clear Wi-Fi Lounge now).
     */
    suspend fun setLoungeOn(on: Boolean) {
        store.setSetting(LOUNGE_SETTING, if (on) "on" else "off")
        if (on) {
            val here = peers.here.value
            // Those here now were already here: none of them is told as joining.
            lounge.networkChanged()
            lounge.follow(here)
            for (seen in here.values) lounge.catchUp(seen.url)
        } else {
            lounge.stop()
            clearLounge()
        }
    }

    /**
     * A file not on this phone, stopped by its sender (streamed here, or a Wi-Fi Lounge one): what's been read of it
     * and its sharp preview go, so nothing of it plays or shows any more.
     */
    private fun forgetStreamed(messageId: String) {
        scope.launch(Dispatchers.IO) {
            StreamCache.forget(messageId)
            previews.forget(messageId)
            // A copy being saved of it, part-way: it won't be shared again to finish.
            store.partFile(messageId).delete()
        }
    }

    /** One run at a time of Remove old files, whether the hour came round or the setting just changed. */
    private val cleaning = kotlinx.coroutines.sync.Mutex()

    init {
        store.loungeNetwork = ::loungeNetwork
        // What survives Clear storage: files from before move to Documents/LANDrop, and the copy there is written on its
        // schedule (BackupWork) or when asked. Once now when there's none yet, as after a restore, which removes the old.
        scope.launch(Dispatchers.IO) { store.filesSettled = Backup.moveOldFiles(context, store.filesDir) }
        scope.launch(Dispatchers.IO) { previews.sweep { store.message(it) != null }; StreamCache.dropOld(context) }
        // Messages from before search had its index: indexed in the background; search reads them all until it's done.
        scope.launch(Dispatchers.IO) { runCatching { store.buildSearchIndex() }.onFailure { android.util.Log.w("Node", "search index", it) } }
        // Chats' info counts and tabs from before they were kept: built in the background; info counts until it's done.
        scope.launch(Dispatchers.IO) { runCatching { store.buildKeptCounts() }.onFailure { android.util.Log.w("Node", "kept counts", it) } }
        // Not while a restore is still on offer: this fresh start's empty chats would only be a copy of nothing.
        scope.launch(Dispatchers.IO) { if (!Backup.exists() && store.setting("restore_offer") != "pending") Backup.write(context, store) }
        // This phone's own Lounge files are offered once they're copied in.
        paired.onLoungeFile = { lounge.offer(it) }
        paired.onTransfer = transfers::follow
        // A guest's chat goes over their socket, and their files are pulled through it.
        paired.toGuest = { m, album -> guests.sent(m, album) }
        paired.guestPieces = guests::pieces
        // Once, on the first start with the Lounge off by default: the Lounge history kept before goes (Wipe.LOUNGE_DROPPED).
        scope.launch {
            if (store.setting(Wipe.LOUNGE_DROPPED) == "1") return@launch
            runCatching { clearLounge(); store.setSetting(Wipe.LOUNGE_DROPPED, "1") }
                .onFailure { if (it is kotlinx.coroutines.CancellationException) throw it; android.util.Log.w("Node", "dropping the old Lounge", it) }
        }
        // Auto-clean: the Lounge keeps only as many days as it's set to, and chats' files too, checked now and every hour.
        scope.launch {
            while (true) {
                val days = store.setting("lounge_clean")?.toIntOrNull() ?: 0
                if (days > 0) lounge.clean(System.currentTimeMillis() - days * 86_400_000L)
                cleanFiles().join()
                kotlinx.coroutines.delay(3_600_000)
            }
        }
    }

    /** Remove old files: others' files older than the setting go from this phone, a slice at a time, off the main thread. */
    fun cleanFiles() = scope.launch(Dispatchers.IO) {
        cleaning.withLock {
            val days = store.setting("files_clean")?.toIntOrNull() ?: 0
            runCatching { cleanOldFiles(days, System.currentTimeMillis(), store::dueToClean) { store.removeFiles(it) } }
                .onFailure { if (it is kotlinx.coroutines.CancellationException) throw it; android.util.Log.w("Node", "remove old files", it) }
        }
    }
    private val server = PeerServer(
        loop, pairing, paired, lounge,
        health = { challenge ->
            Health(
                ok = true, protocolVersion = PROTOCOL_VERSION, host = selfName(), id = store.identity.id, name = selfName(), face = store.identity.id,
                avatarAt = photoVersion(), proof = challenge?.let { PairCrypto.proveHealth(store.identity, it) }, kind = "phone", streams = true, calls = callsOn(),
                test = true.takeIf { Net.TEST_NETWORK }, mode = net.mode.value.summary(),
            )
        },
        photo = { avatars.served(store.setting("avatar")) },
        guests = guests,
    )

    private var started = false

    /** Plays files streamed to this phone, on this phone alone. */
    private val streams = StreamProxy(paired, store)

    /** Where a player reads a file streamed to this phone. */
    fun streamUrl(messageId: String): String? = streams.url(messageId)
    fun thumbUrl(messageId: String): String? = streams.thumbUrl(messageId, GRID_THUMB_PX)

    /**
     * Not while the Restore screen waits for its answer: this fresh start would show up on the Wi-Fi as a new phone and
     * take the Lounge in as unread, notifying for each message. Start fresh starts it; Restore starts the app again.
     */
    @Synchronized
    fun start() {
        if (started || (store.setting("restore_offer") == "pending" && Backup.exists())) return
        started = true
        TransferLocks(context).follow(scope, paired.progress)
        scope.launch(Dispatchers.IO) { avatars.load() }
        scope.launch {
            paired.loadAsks()
            _port.value = server.start(store.setting("last_port")?.toIntOrNull())
            store.setSetting("last_port", _port.value.toString())
            runCatching { streams.start() }
            announce()
            peers.load()
            discovery.start()
            // Those known from before are tried where they were, without waiting for anyone to announce them.
            peers.reconnect()
            scope.launch(Dispatchers.IO) { broadcast.start(); askWhoIsHere(everyone = true) }
            // A link held open to each paired device here, so it hears at once when this app ends (Paired.holdLink).
            launch { peers.here.collect { here -> for (id in here.keys) if (store.byId(id)?.unpaired == false) paired.holdLink(id) } }
            pairing.watch()
            bluetooth.start()
            paired.retry()
            paired.resumeFiles()
            autoRestore()
        }
        vpn.start()
        net.start()
        // Back on a local network (or onto another one): what's waiting goes now, not at the next retry or when Bonjour
        // next hears the device, and known devices are tried where they were.
        scope.launch {
            var before = net.state.value
            var on = network()
            net.state.collect { now ->
                // Off the local network, or onto another: who was here was heard on the last one.
                val network = network()
                val moved = network != on
                // One change that fails is written down; the next is still followed.
                keepGoing {
                    if (moved || (before == NetWatch.Net.Local && now != NetWatch.Net.Local)) peers.networkChanged()
                    // Onto a network, or another: whoever's found there in the next few seconds was already there, not joining.
                    if (moved || now != before) lounge.networkChanged()
                    if (now == NetWatch.Net.Local && (before != NetWatch.Net.Local || moved)) {
                        // Asked who's here afresh: a device the router gave a new address is found without waiting.
                        discovery.rescan()
                        launch(Dispatchers.IO) { askWhoIsHere(everyone = true) }
                    }
                    if (now == NetWatch.Net.Local && before != NetWatch.Net.Local) {
                        peers.reconnect()
                        for (id in store.withNews()) paired.reachable(id)
                    }
                }
                on = network
                before = now
            }
        }
        // Renamed in Settings → About phone: followed like a Bluetooth rename.
        context.contentResolver.registerContentObserver(
            Settings.Global.getUriFor(Settings.Global.DEVICE_NAME), false,
            object : android.database.ContentObserver(android.os.Handler(android.os.Looper.getMainLooper())) {
                override fun onChange(selfChange: Boolean) = phoneRenamed()
            },
        )
        // A VPN coming on is the usual reason devices stop finding each other, so it's worth saying out loud.
        scope.launch { vpn.on.collect { net.refreshMode(); if (it) notify.vpnOn() } }
        // What Bonjour hears goes to the directory: a LANDrop found (or changed) is here at once; one it lost is only
        // checked once it has been quiet for the grace period, so a missed announcement doesn't flicker it away.
        scope.launch {
            var before = emptyMap<String, Seen>()
            discovery.heard.collect { now ->
                keepGoing {
                    for ((id, seen) in now) if (before[id] != seen) peers.sighted(seen).also { if (before[id]?.url != seen.url) journal("found ${who(seen.name, id)} at ${hostPort(seen.url)} via Bonjour") }
                    for (id in before.keys - now.keys) peers.quiet(id).also { journal("lost ${who(before[id]?.name, id)} on Bonjour") }
                }
                before = now
            }
        }
        // A paired device heard (again, or somewhere new): keep where it is, and send it what's waiting.
        scope.launch {
            var before = emptyMap<String, Seen>()
            peers.here.collect { now ->
                keepGoing {
                    // The journal: who came and went, where, and why one went, to tell a closed app from a wrong address.
                    for ((id, seen) in now) if (before[id]?.url != seen.url) journal("${who(seen.name, id)} here · ${hostPort(seen.url)}${peerModes[id]?.let { " · their mode: $it" }.orEmpty()}")
                    for (id in before.keys - now.keys) {
                        journal("${who(before[id]?.name, id)} away · last error: ${peers.get(id)?.lastError ?: "none"} · last seen ${peers.get(id)?.lastSeenAt?.let { java.text.SimpleDateFormat("HH:mm:ss", java.util.Locale.US).format(java.util.Date(it)) } ?: "?"}")
                        if (store.byId(id)?.unpaired == false) Journal.soon()
                    }
                    // Every LANDrop here is followed, so its Lounge reaches this phone even when it can't reach back.
                    lounge.follow(now)
                    // Bluetooth looks while a paired device is away.
                    bluetooth.update()
                    for ((id, seen) in now) {
                        if (before[id] == seen) continue
                        // A LANDrop just found, or found somewhere new: catch up on what the Lounge said while it wasn't heard.
                        if (before[id]?.url != seen.url) lounge.catchUp(seen.url)
                        // Its photo, fetched once per version it announces. Heard over Bonjour (whose TXT always
                        // carries a face seed) without one: it went back to its default face.
                        if (seen.photo != null) scope.launch { avatars.fetch(id, seen.url, seen.photo) }
                        else if (seen.face != null) avatars.forget(id)
                        val device = store.byId(id) ?: continue
                        store.seen(id, seen.url, seen.face)
                        store.rename(id, seen.name)
                        paired.reachable(device.id)
                    }
                    // Gossip: one arrived or went, and the paired devices here are asked where the others are.
                    if (now.keys != before.keys) for (id in now.keys) if (store.byId(id)?.unpaired == false) paired.askWhere(id)
                    // One went: the Wi-Fi is asked who's on it.
                    if (!now.keys.containsAll(before.keys)) askWhoIsHere()
                }
                before = now
            }
        }
    }

    // ---------- Restore connection ----------

    /** What a Restore found: the paired devices back in touch, and those still not, with why. */
    data class Restored(val back: List<String>, val still: List<Pair<String, String>>)

    private val restoring = kotlinx.coroutines.sync.Mutex()
    private val _restoreRunning = MutableStateFlow(false)
    /** A Restore is going: the buttons show it and wait. */
    val restoreRunning: StateFlow<Boolean> = _restoreRunning
    private val lastAuto = mutableMapOf<String, Long>()

    /**
     * Restore connection, from the Devices tab or a chat (`only`: that paired device), or run quietly ("auto") when
     * messages are stuck: reads the network again, starts this phone's server again on the same port (the automatic
     * run only when it doesn't answer at its own Wi-Fi address, so guests and streams aren't cut for nothing), announces
     * it again (Bonjour and broadcast), drops who it believed was here and finds them again (their routes, the
     * broadcast's answers, Bluetooth, and asking those here), and sends everything waiting now. Each step and the
     * outcome go in the journal. Null when one is already going.
     */
    suspend fun restoreConnection(only: String? = null, why: String = "asked"): Restored? = withContext(Dispatchers.IO) {
        if (!restoring.tryLock()) return@withContext null
        try {
            _restoreRunning.value = true
            val started = System.currentTimeMillis()
            if (why != "auto") journal("Restore connection tapped ($why)")
            else journal("restore: started quietly${only?.let { " for ${who(store.byId(it)?.name, it)}" }.orEmpty()}")
            net.refreshMode()
            val mode = net.mode.value
            journal("restore: network ${net.state.value} · ${mode.summary()}")
            val seen = blockers(mode, only?.let { id -> (store.byId(id)?.name ?: "it") to (peers.url(id) ?: store.byId(id)?.url) })
            journal("restore: blockers: ${seen.joinToString("; ") { it.text }.ifEmpty { "none" }}${only?.let { id -> peerModes[id]?.let { " · ${store.byId(id)?.name} last mode: $it" } }.orEmpty()}")
            val port = _port.value
            val answers = port > 0 && address()?.let { Net.health(it, 1_500) != null } == true
            if (why == "auto" && answers) journal("restore: server answers at ${address()}, kept running")
            else runCatching {
                server.stop()
                val now = server.start(store.setting("last_port")?.toIntOrNull(), same = port.takeIf { it > 0 })
                withContext(loop) { _port.value = now; store.setSetting("last_port", "$now") }
                journal("restore: server restarted on port $now${if (now != port) " (was $port)" else ""}${if (!answers) "; it didn't answer at ${address()} before" else ""}")
            }.onFailure { journal("restore: server didn't start again: ${it.javaClass.simpleName}: ${it.message}") }
            announce()
            discovery.rescan()
            broadcast.ask(force = true)
            journal("restore: announced again (Bonjour, broadcast)")
            withContext(loop) { peers.restore() }
            bluetooth.update()
            withContext(loop) { for (id in store.withNews()) paired.reachable(id) }
            val targets = store.paired().filter { !it.unpaired && (only == null || it.id == only) }
            suspend fun waitFor(ms: Long) {
                val until = System.currentTimeMillis() + ms
                while (System.currentTimeMillis() < until && targets.any { it.id !in peers.here.value }) kotlinx.coroutines.delay(400)
            }
            waitFor(8_000)
            // Those still away: the devices here are asked where they are, then waited for a moment more.
            if (targets.any { it.id !in peers.here.value }) {
                withContext(loop) { for (id in peers.here.value.keys) if (store.byId(id)?.unpaired == false) paired.askWhere(id) }
                waitFor(4_000)
            }
            withContext(loop) { for (id in store.withNews()) if (id in peers.here.value) paired.reachable(id) }
            val back = targets.filter { it.id in peers.here.value }
            val still = targets.filter { it.id !in peers.here.value }.map { it.name to (peers.get(it.id)?.lastError ?: "not heard") }
            val took = "%.1f s".format(java.util.Locale.US, (System.currentTimeMillis() - started) / 1000.0)
            if (back.isNotEmpty()) journal("restore: back in touch with ${back.joinToString { who(it.name, it.id) }} ($took)")
            for (d in targets.filter { it.id !in peers.here.value }) {
                val nearby = peers.offline.value[d.id]?.why == AwayReason.Nearby
                val now = System.currentTimeMillis()
                journal(restoreMissLine(who(d.name, d.id), bonjour = d.id in discovery.heard.value, broadcast = (broadcastHeard[d.id] ?: 0L) >= started,
                    bluetooth = nearby, bluetoothAgoMs = bluetoothSeen[d.id]?.let { now - it }))
            }
            if (targets.isEmpty()) journal("restore: done, no paired devices ($took)")
            Journal.soon()
            Restored(back.map { it.name }, still)
        } finally {
            _restoreRunning.value = false
            restoring.unlock()
        }
    }

    /** What Restore should ask to be fixed first, for a chat's device (`only`) or for all. */
    fun restoreBlockers(only: String? = null): List<Blocker> {
        net.refreshMode()
        return blockers(net.mode.value, only?.let { id -> (store.byId(id)?.name ?: "it") to (peers.url(id) ?: store.byId(id)?.url) })
    }

    /**
     * Messages stuck for a paired device that looks reachable (here, or nearby over Bluetooth) for over a minute: a
     * Restore runs once, quietly, at most every five minutes for each device.
     */
    private fun autoRestore() = scope.launch {
        while (true) {
            kotlinx.coroutines.delay(AUTO_RESTORE_CHECK_MS)
            keepGoing {
                val at = System.currentTimeMillis()
                val stuck = store.paired().firstOrNull { d ->
                    !d.unpaired && autoRestoreDue(paired.waitingSince(d.id), d.id in peers.here.value || peers.offline.value[d.id]?.why == AwayReason.Nearby, lastAuto[d.id], at)
                }
                if (stuck != null) {
                    lastAuto[stuck.id] = at
                    journal("auto-restore with ${who(stuck.name, stuck.id)}: messages waiting ${(at - (paired.waitingSince(stuck.id) ?: at)) / 1000} s")
                    scope.launch(Dispatchers.IO) { restoreConnection(stuck.id, "auto") }
                }
            }
        }
    }

    /** "Nearby devices" was just allowed (or may have been, in Settings): Bluetooth, and Bonjour if it was blocked. */
    fun nearbyAllowed() = scope.launch {
        bluetooth.start()
        discovery.start()
        // Its Bluetooth name may now be readable too: what this phone is called if no name was set in LANDrop.
        announce()
    }

    fun announce() {
        if (_port.value > 0) discovery.announce(store.identity.id, selfName(), _port.value, photoVersion())
    }

    /** When this phone's photo last changed, announced so others fetch it again; null while it has the default face. */
    private fun photoVersion(): Long? =
        if (avatars.hasOwn() || store.setting("avatar") != null) store.setting("avatar_at")?.toLongOrNull() ?: 1 else null

    /** One of the animals becomes this phone's face, in place of any photo. */
    fun pickAvatar(id: String) = scope.launch {
        avatars.removeOwn()
        store.setSetting("avatar", id)
        store.setSetting("avatar_at", System.currentTimeMillis().toString())
        announce()
    }

    /** The person's own photo becomes this phone's face. False when the image couldn't be read. */
    suspend fun usePhoto(uri: android.net.Uri, frame: PhotoFrame? = null): Boolean {
        if (!avatars.setOwn(uri, frame)) return false
        withContext(loop) {
            store.clearSetting("avatar")
            store.setSetting("avatar_at", System.currentTimeMillis().toString())
            announce()
        }
        return true
    }

    /** Back to the face this phone's id picks. */
    fun removePhoto() = scope.launch {
        avatars.removeOwn()
        store.clearSetting("avatar")
        store.clearSetting("avatar_at")
        announce()
    }

    fun rename(name: String) = useName(NameSource.Own, name)

    /**
     * Adds a LANDrop by its address, for a Wi-Fi where Bonjour isn't heard (and the emulator, which can't hear it).
     * The id of the one that answered there, or null when none did.
     */
    suspend fun addByAddress(address: String): String? = withContext(loop) {
        val url = if (address.startsWith("http")) address.trimEnd('/') else "http://${address.trim()}".let { if (Regex(":\\d+$").containsMatchIn(it)) it else "$it:4545" }
        val health = Net.health(url, 3_000) ?: return@withContext null
        val id = health.id ?: return@withContext null
        peers.sighted(Seen(id, health.name ?: health.host.removeSuffix(".local"), url, health.protocolVersion, health.face, health.avatarAt), "manual")
        id
    }

    /**
     * This phone's own address on the Wi-Fi, like http://192.168.0.42:4545, for another device to join it by: the
     * Wi-Fi's or this phone's hotspot's private IPv4 address, never the mobile network's. Null while the server isn't up or there's
     * no such network.
     */
    fun address(): String? {
        val port = _port.value.takeIf { it > 0 } ?: return null
        val ip = NetWatch.localIp() ?: return null
        return "http://${ip.hostAddress}:$port"
    }

    /**
     * This phone's address on the hotspot it gives out, like http://10.42.0.1:4545, when it's on a Wi-Fi too and
     * [address] is that Wi-Fi's: devices on the hotspot can't reach the Wi-Fi's address, only this. Null otherwise.
     */
    fun hotspotUrl(): String? {
        val port = _port.value.takeIf { it > 0 } ?: return null
        val ip = NetWatch.hotspotAddress()?.substringBefore('/') ?: return null
        return "http://$ip:$port".takeIf { it != address() }
    }

    /**
     * Which Wi-Fi the Lounge's messages are tagged with now: "hotspot" for one this phone gives out, else the router's
     * address and size. Its name is kept for the filter chip when Android tells it (only with the location permission).
     */
    fun loungeNetwork(): String? = runCatching {
        // On mobile data the carrier's router isn't a Wi-Fi: no Lounge network here, rather than one named after it.
        val router = net.wifi.value ?: return@runCatching null
        if (net.onHotspot()) return@runCatching LOUNGE_HOTSPOT
        router.takeIf { it != "unknown" }?.also { id -> net.wifiName()?.let { store.setNetworkName(id, it) } }
    }.getOrNull()

    /** The Wi-Fis the Lounge has messages from (most recently used first), the one this phone is on, and the one it shows (null: All). */
    data class LoungeWifi(val networks: List<String>, val here: String?, val shown: String?)

    /** Counts the Lounge's Wi-Fi picks, so [loungeWifi] is read again for each. */
    private val loungePicks = MutableStateFlow(0)

    /**
     * The Lounge's Wi-Fis and the one it shows, read in one place and again only when what it's read from changes: the
     * Wi-Fi this phone settles on, the Lounge's messages, or a pick. Null until first read.
     */
    val loungeWifi: StateFlow<LoungeWifi?> =
        combine(net.wifi, store.chatChanges(LOUNGE_CHAT_ID), loungePicks) { _, _, _ ->
            val networks = store.loungeNetworks()
            val here = loungeNetwork()
            LoungeWifi(networks, here, loungeFilter(store.setting("lounge_network"), networks, here, store.setting("lounge_network_on")))
        }.flowOn(Dispatchers.IO).stateIn(scope, SharingStarted.Eagerly, null)

    /** Shows the Lounge's messages from one Wi-Fi, or from all ([LOUNGE_ALL_NETWORKS]); kept for next time. */
    fun pickLoungeNetwork(value: String) {
        store.setSetting("lounge_network", value)
        // Where it was picked: the pick lasts only while the phone stays on that Wi-Fi (loungeFilter).
        store.setSetting("lounge_network_on", loungeNetwork().orEmpty())
        loungePicks.value++
    }

    /**
     * Which Wi-Fi this is, to rank each device's addresses by where they were found: its router's address and the
     * network's size. Naming it (the Wi-Fi's name) would take the location permission, which this doesn't need.
     */
    private fun network(): String = runCatching {
        val cm = context.getSystemService(android.net.ConnectivityManager::class.java) ?: return@runCatching "unknown"
        val active = cm.activeNetwork
        // Every network, not only the way out: a Wi-Fi without internet (a phone's hotspot with no data) leaves mobile
        // data as the way out, and a VPN takes its place, yet the devices are on that Wi-Fi.
        @Suppress("DEPRECATION")
        val links = cm.allNetworks.mapNotNull { n ->
            val caps = cm.getNetworkCapabilities(n) ?: return@mapNotNull null
            val link = cm.getLinkProperties(n) ?: return@mapNotNull null
            NetWatch.Link(
                active = n == active,
                local = NetWatch.isLocal(caps),
                router = link.routes.firstOrNull { it.isDefaultRoute && it.gateway is java.net.Inet4Address }?.gateway?.hostAddress,
                prefix = link.linkAddresses.firstOrNull { it.address is java.net.Inet4Address }?.prefixLength,
            )
        }
        NetWatch.networkId(links, NetWatch.hotspotAddress())
    }.getOrDefault("unknown")

    /** Everything the Devices screen lists: LANDrops here now, and paired ones here or away. */
    val devices = combine(peers.here, store.changes) { heard, _ -> heard to store.paired() }
}

/** How often the automatic Restore looks for stuck messages. */
private const val AUTO_RESTORE_CHECK_MS = 15_000L
/** How long a paired phone found over Bluetooth gets to answer at its Wi-Fi addresses before a direct link is tried. */
private const val LINK_AFTER_MS = 8_000L
/** How often an open link is checked, and how long one nothing came over is kept. */
private const val LINK_CHECK_MS = 30_000L
private const val LINK_UNUSED_MS = 90_000L

/** Where this phone's name comes from, as picked in Edit profile. */
enum class NameSource { Bluetooth, Phone, Own }

/** How this phone tells its person about news while they're elsewhere. */
interface Notifier {
    /** A VPN came on: devices may stop finding each other while it is. */
    fun vpnOn()
    fun message(message: Message, from: PairedDevice)
    /** A guest this phone hosts in a browser said something (see Guests). */
    fun relayMessage(message: Message)
    /** A member said something in a group. */
    fun groupMessage(message: Message, group: Group)
    /** Someone (`who`) reacted with `emoji` to one of this phone's own messages; never for a reaction taken back. */
    fun reaction(message: Message, who: String, emoji: String)
    /** Someone said something in the Wi-Fi Lounge, which belongs to no device. */
    fun loungeMessage(message: Message)
    fun pairRequest(view: PairView)
    /** A pairing request to this phone was answered or ended: its notification says how. */
    fun pairAnswered(requestId: String, deviceId: String, name: String, kind: NoteKind)
    fun historyRequest(from: PairedDevice)
    /** A device answered the history this phone asked for: declined, had none, or finished sending. */
    fun historyAnswer(from: PairedDevice, text: String)
    /** A paired device unpaired from this phone. */
    fun unpaired(from: PairedDevice)
    /** A paired device copied one of this phone's shared clips. */
    fun clipCopied(clip: Clip, by: PairedDevice)
    /** A paired device stopped sharing one of its clips. */
    fun clipUnshared(by: PairedDevice)
    /** A member put this phone in a group. */
    fun groupAdded(group: Group, by: PairedDevice)
    /** Streams in a chat stopped or shared again by their sender, `title` who: one notice for those not looked at yet. */
    fun streamNews(chatId: String, title: String)
    /** A browser guest is waiting to be let in (Guests.asks), or no one is any more. */
    fun guestJoining(waiting: Boolean)
    /** Someone asks to open a private share link (Shares). */
    fun shareRequest(share: Share, request: ShareRequest)
    /** A share link's request was answered: its notification goes. */
    fun shareAnswered(shareId: String, who: String)
}

/** A grid tile's picture from its sender's computer, on its longer side: sharp at a third of a phone's width. */
const val GRID_THUMB_PX = 480
