package io.github.engineerdilnawaz.landrop.ui

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.material3.TextButton
import androidx.compose.runtime.DisposableEffect
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.Dispatchers
import io.github.engineerdilnawaz.landrop.core.LOUNGE_CHAT_ID
import io.github.engineerdilnawaz.landrop.core.loungeOn
import io.github.engineerdilnawaz.landrop.core.captureClipboard
import io.github.engineerdilnawaz.landrop.core.clipboardSettings
import io.github.engineerdilnawaz.landrop.core.shouldAutoShare
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.foundation.background
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.animateContentSize
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.spring
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Stable
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavHostController
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import io.github.engineerdilnawaz.landrop.LanDropApp
import io.github.engineerdilnawaz.landrop.core.PairView
import io.github.engineerdilnawaz.landrop.core.pairChatId
import io.github.engineerdilnawaz.landrop.core.MAX_TEXT_LENGTH

enum class Tab(val label: String) { Chats("Chats"), Devices("Devices"), Clipboard("Clipboard"), Settings("Settings") }

/** A tab's icon: Iconsax Linear, or Bold when it's the open tab. */
@Composable
private fun Tab.icon(on: Boolean): ImageVector = when (this) {
    Tab.Chats -> if (on) Ico.ChatsBold else Ico.Chats
    Tab.Devices -> if (on) Ico.DevicesBold else Ico.Devices
    Tab.Clipboard -> if (on) Ico.ClipboardBold else Ico.Clipboard
    Tab.Settings -> if (on) Ico.SettingsBold else Ico.Settings
}

/** Where a screen can send the person: the tabs, a chat, its files, notifications, your profile, settings. */
@Stable
class Go(private val nav: NavHostController, private val setTab: (Tab) -> Unit) {
    /** Notifications waiting to be seen, for the bell's badge. */
    var alerts by mutableIntStateOf(0)

    fun tab(tab: Tab) = setTab(tab)
    /** A tab, from wherever you are: whatever is open over the tabs closes first. */
    fun home(tab: Tab) { nav.popBackStack("home", inclusive = false); setTab(tab) }
    /** Tapping the tab that's already open: its list goes back to the top. */
    val toTop = kotlinx.coroutines.flow.MutableSharedFlow<Tab>(extraBufferCapacity = 1)
    fun chat(chatId: String) = nav.navigate("chat/$chatId") { launchSingleTop = true }
    fun files(chatId: String) = nav.navigate("files/$chatId") { launchSingleTop = true }
    fun trash(chatId: String) = nav.navigate("trash/$chatId") { launchSingleTop = true }
    fun notifications() = nav.navigate("notifications") { launchSingleTop = true }
    /** Connecting by QR code; `scan` opens straight on the camera, for when it's the other device's code to read. */
    fun connect(scan: Boolean = false) = nav.navigate(if (scan) "connect/scan" else "connect") { launchSingleTop = true }
    fun newGroup() = nav.navigate("group/new") { launchSingleTop = true }
    fun profile() = nav.navigate("profile") { launchSingleTop = true }
    fun editProfile() = nav.navigate("profile/edit") { launchSingleTop = true }
    fun settings(page: String) = nav.navigate("settings/$page") { launchSingleTop = true }
    /** Share links: the list, a new one (with files shared into the app, `seed`), and one link's page. */
    fun shares() = nav.navigate("shares") { launchSingleTop = true }
    fun newShare(seed: Shared? = null) { shareSeed = seed; nav.navigate("share-new") { launchSingleTop = true } }
    fun share(id: String) = nav.navigate("share/$id") { launchSingleTop = true }
    /** Files shared into the app for New link, taken by it once it opens. */
    var shareSeed: Shared? = null
    fun back() = nav.popBackStack()

    /** Where a notification asked to land inside a screen; that screen takes it once it's open, and clears it. */
    var landing by mutableStateOf<Landing?>(null)
}

/** A spot inside a screen that a notification opens on. */
sealed interface Landing {
    /** A message, brought into view and flashed. */
    data class Message(val chatId: String, val id: String) : Landing
    /** A paired chat with their history question open, to allow or decline. */
    data class Ask(val chatId: String) : Landing
    /** A device's row on Devices, brought into view and flashed. */
    data class Device(val id: String) : Landing
    /** A pairing request's card at the top of Devices. */
    data class Request(val requestId: String) : Landing
    /** Clipboard › Shared, with this phone's shared clip [id] brought into view and flashed; null for just the tab. */
    data class Clip(val id: String?) : Landing
}

/** Runs `scroll` (back to the top) when this tab is tapped while it's already open. */
@Composable
fun ToTopOnRetap(go: Go, tab: Tab, scroll: suspend () -> Unit) {
    LaunchedEffect(go, tab) { go.toTop.collect { if (it == tab) scroll() } }
}

/** Room at the foot of a tab's list, so its last row scrolls clear of the floating tab bar. */
val BarSpace = 112.dp

/** Four tabs in a floating pill (Chats, Devices, Clipboard, Settings); notifications and your profile open from the header, chats and pages over everything. */
@Composable
fun App(app: LanDropApp, route: MutableState<String?>, shared: MutableState<Shared?>) {
    val node = app.node
    val nav = rememberNavController()
    var tab by rememberSaveable { mutableStateOf(Tab.Chats) }
    val go = remember(nav) { Go(nav) { tab = it } }
    val toaster = remember { Toaster() }
    val views by node.pairing.views.collectAsStateWithLifecycle()
    val incoming = views.values.filter { it.stage == PairView.Stage.Incoming }
    val asks by node.paired.asks.collectAsStateWithLifecycle()
    go.alerts = incoming.size + asks.size
    val unread = query(node, 0) {
        val groups = node.store.groups().filter { it.has(node.store.identity.id) }.map { it.id }
        (node.store.paired().map { pairChatId(it.id) } + groups).sumOf { node.store.unread(it) }
    }

    // What this phone copies is noted for the Clipboard tab: on coming to the front, and while open.
    val context = androidx.compose.ui.platform.LocalContext.current
    val focused = androidx.compose.ui.platform.LocalWindowInfo.current.isWindowFocused
    // Text the Clipboard settings say to share automatically goes to every paired device as soon as it's noted.
    fun capture() = node.scope.launch(Dispatchers.IO) {
        captureClipboard(context, node.store)?.let { if (shouldAutoShare(it, node.store.clipboardSettings().autoShare)) node.paired.shareClip(it) }
    }
    LaunchedEffect(focused) { if (focused) capture() }
    DisposableEffect(Unit) {
        val manager = context.getSystemService(android.content.ClipboardManager::class.java)
        val listener = android.content.ClipboardManager.OnPrimaryClipChangedListener { capture() }
        manager.addPrimaryClipChangedListener(listener)
        onDispose { manager.removePrimaryClipChangedListener(listener) }
    }

    // How a history this phone asked for ended.
    LaunchedEffect(Unit) { node.paired.historyNews.collect { toaster.show(it.text, alert = it.alert) } }
    LaunchedEffect(Unit) { node.store.storageNews.collect { toaster.show(it, alert = true) } }
    // Said once after the app started over on purpose (Settings → Storage → Clear all content now).
    LaunchedEffect(Unit) {
        val after = io.github.engineerdilnawaz.landrop.core.Wipe.TOAST_AFTER_RESTART
        withContext(Dispatchers.IO) { node.store.setting(after)?.also { node.store.clearSetting(after) } }?.let { toaster.show(it) }
    }

    // Developer mode notes each screen opened, so a log reads as the steps taken.
    DisposableEffect(nav) {
        val listener = androidx.navigation.NavController.OnDestinationChangedListener { _, destination, args ->
            io.github.engineerdilnawaz.landrop.core.DevLog.note("screen ${destination.route}${args?.getString("chatId")?.let { " $it" }.orEmpty()}${args?.getString("page")?.let { " $it" }.orEmpty()}")
        }
        nav.addOnDestinationChangedListener(listener)
        onDispose { nav.removeOnDestinationChangedListener(listener) }
    }
    LaunchedEffect(tab) { io.github.engineerdilnawaz.landrop.core.DevLog.note("tab ${tab.label}") }

    // Counts taps on the update notification, each opening the update sheet.
    var updateAsked by remember { mutableIntStateOf(0) }
    // A notification's destination.
    LaunchedEffect(route.value) {
        val to = route.value ?: return@LaunchedEffect
        route.value = null
        when {
            to == "devices" -> tab = Tab.Devices
            // A guest waiting to be let in: their question, open again over Chats.
            to == "guest-ask" -> { node.guests.reopen(null); go.home(Tab.Chats) }
            to == "notifications" -> go.notifications()
            // A share request's notification: that link's page, with its requests.
            to.startsWith("share/") -> go.share(to.removePrefix("share/"))
            to == "update" -> updateAsked++
            // "chat/<chatId>/<messageId>": the chat, at that message.
            to.startsWith("chat/") -> {
                val chatId = to.removePrefix("chat/").substringBefore("/")
                // An old Lounge notification, tapped after the Lounge was turned off: the app opens as it is.
                if (chatId == LOUNGE_CHAT_ID && !withContext(Dispatchers.IO) { node.store.loungeOn() }) return@LaunchedEffect
                to.removePrefix("chat/").substringAfter("/", "").takeIf { it.isNotEmpty() }?.let { go.landing = Landing.Message(chatId, it) }
                go.chat(chatId)
            }
            // Their history question: the paired chat, with Allow and Decline open.
            to.startsWith("ask/") -> {
                val chatId = pairChatId(to.removePrefix("ask/"))
                go.landing = Landing.Ask(chatId)
                go.chat(chatId)
            }
            to.startsWith("device/") -> { go.landing = Landing.Device(to.removePrefix("device/")); go.home(Tab.Devices) }
            to.startsWith("pair/") -> { go.landing = Landing.Request(to.removePrefix("pair/")); go.home(Tab.Devices) }
            // "clip/<clipId>", or "clip/" for Shared alone.
            to.startsWith("clip/") -> { go.landing = Landing.Clip(to.removePrefix("clip/").ifEmpty { null }); go.home(Tab.Clipboard) }
            // From a computer's page in the browser: that computer, joined as Join with a link does, lit up in Devices.
            to.startsWith("join/") -> {
                val at = to.removePrefix("join/")
                go.home(Tab.Devices)
                // Not tied to this effect, which starts over as the route is cleared.
                node.scope.launch {
                    val id = node.addByAddress(at)
                    kotlinx.coroutines.withContext(Dispatchers.Main) {
                        if (id != null) go.landing = Landing.Device(id)
                        else toaster.show("No AirVite answered at $at. Check that it's open and on this Wi-Fi.", alert = true)
                    }
                }
            }
        }
    }

    // Every link in the app opens in a browser tab over LANDrop, coloured like it, instead of leaving for the browser.
    val linkContext = androidx.compose.ui.platform.LocalContext.current
    val bar = colors.panel
    val dark = colors.dark
    val browser = remember(linkContext, bar, dark) { InAppBrowser(linkContext, bar, dark) }
    val offline by node.peers.offline.collectAsStateWithLifecycle()
    val connecting = remember(offline) { offline.filterValues { it.connecting }.keys }
    CompositionLocalProvider(LocalToaster provides toaster, androidx.compose.ui.platform.LocalUriHandler provides browser, LocalConnecting provides connecting) {
        Box(Modifier.fillMaxSize().background(colors.panel)) {
          // There's nowhere on a phone for the warning to retreat to, so it stays up for as long as the VPN is on.
          val vpn by node.vpn.on.collectAsStateWithLifecycle()
          // Wi-Fi changing, missing, or only mobile data: one slim line, the app still usable under it.
          val net = netShow(node)
          Column(Modifier.fillMaxSize()) {
            if (vpn) VpnBanner()
            val netShown = NetBanner(net, underStatusBar = !vpn)
            // Storage too full to take more: said in a sheet when it first fills, then a pill until there's room.
            val full by node.store.full.collectAsStateWithLifecycle()
            var fullSheet by remember { mutableStateOf(false) }
            // Opens by itself once a run; after that the pill's tap opens it, so it never nags.
            var fullTold by remember { mutableStateOf(false) }
            LaunchedEffect(full) { if (full && !fullTold) { fullTold = true; fullSheet = true } }
            val fullShown = StorageBanner(full, underStatusBar = !vpn && !netShown) { fullSheet = true }
            if (fullSheet) StorageFullSheet { fullSheet = false }
            // The backup's pill under it, taking the status bar's room only when it's the first.
            val banner = BackupBanner(underStatusBar = !vpn && !netShown && !fullShown) || fullShown || netShown || vpn
            // The banner has taken the top of the screen, so the screen under it doesn't leave room for it again.
            Box(Modifier.weight(1f).then(if (banner) Modifier.consumeWindowInsets(WindowInsets.statusBars) else Modifier)) {
            NavHost(
                nav, startDestination = "home",
                enterTransition = { slideInHorizontally { it / 4 } + fadeIn() },
                exitTransition = { fadeOut() },
                popEnterTransition = { fadeIn() },
                popExitTransition = { slideOutHorizontally { it / 4 } + fadeOut() },
            ) {
                composable("home") {
                    // Back on another tab comes home to Chats; on Chats, the first back only warns, so a stray one
                    // doesn't drop you out of LANDrop. Screens' own backs (search, picking) come first.
                    val activity = androidx.activity.compose.LocalActivity.current
                    var warnedAt by remember { mutableLongStateOf(0L) }
                    androidx.activity.compose.BackHandler {
                        val now = System.currentTimeMillis()
                        when {
                            tab != Tab.Chats -> tab = Tab.Chats
                            now - warnedAt < 2_000 -> activity?.finish()
                            else -> { warnedAt = now; toaster.show("Press back again to leave AirVite") }
                        }
                    }
                    Box(Modifier.fillMaxSize()) {
                        when (tab) {
                            Tab.Chats -> ChatsScreen(node, incoming, go, Modifier)
                            Tab.Devices -> DevicesScreen(node, incoming, go, Modifier)
                            Tab.Clipboard -> ClipboardScreen(node, go, Modifier)
                            Tab.Settings -> SettingsScreen(node, go, Modifier)
                        }
                        // A see-through veil of the page's colour behind the tab bar: the list still shows, softened, so it
                        // doesn't clash with the bar's pill.
                        Box(
                            Modifier.align(Alignment.BottomCenter).fillMaxWidth()
                                .background(Brush.verticalGradient(0f to colors.panel.copy(alpha = 0f), 0.5f to colors.panel.copy(alpha = if (colors.dark) 0.85f else 0.6f), 1f to colors.panel.copy(alpha = if (colors.dark) 0.95f else 0.75f)))
                                .navigationBarsPadding().height(112.dp)
                        )
                        TabBar(tab, unread, Modifier.align(Alignment.BottomCenter)) { if (it == tab) go.toTop.tryEmit(it) else tab = it }
                    }
                }
                composable("connect") { ConnectScreen(node, go) }
                composable("connect/scan") { ConnectScreen(node, go, start = "scan") }
                composable("group/new") {
                    val devices = query(node, emptyList()) { node.store.paired().filter { !it.unpaired } }
                    val heard by node.peers.here.collectAsStateWithLifecycle()
                    NewGroupScreen(devices, heard.keys, onFindDevices = { go.back(); go.tab(Tab.Devices) }, onDismiss = { go.back() }, cantJoin = devices.filter { node.paired.cantDoGroups(it.id) }.map { it.id }.toSet()) { name, icon, members ->
                        // Straight into the new group, as on the laptops; the members hear of it as they're reached.
                        val id = node.paired.createGroup(name, icon, members)
                        go.back()
                        go.chat(id)
                    }
                }
                composable("notifications") { NotificationsScreen(node, incoming, asks.values.toList(), go) }
                composable("profile") { ProfileScreen(node, go) }
                composable("profile/edit") { EditProfileScreen(node, go) }
                composable("chat/{chatId}") { entry ->
                    val chatId = entry.arguments?.getString("chatId") ?: return@composable
                    ChatScreen(app, chatId, go)
                }
                composable("files/{chatId}") { entry ->
                    val chatId = entry.arguments?.getString("chatId") ?: return@composable
                    ChatFilesScreen(node, chatId, go)
                }
                composable("trash/{chatId}") { entry ->
                    val chatId = entry.arguments?.getString("chatId") ?: return@composable
                    TrashScreen(node, chatId, go)
                }
                composable("shares") { SharesScreen(node, go) }
                composable("share-new") {
                    val seed = remember { go.shareSeed.also { go.shareSeed = null } }
                    NewShareScreen(node, go, seed)
                }
                composable("share/{id}") { entry ->
                    val id = entry.arguments?.getString("id") ?: return@composable
                    ShareDetailScreen(node, go, id)
                }
                composable("settings/{page}") { entry ->
                    val page = entry.arguments?.getString("page") ?: return@composable
                    SettingsPage(node, page, go)
                }
            }
            }
          }

            // From the share sheet: pick a chat, a group or the Lounge, and it opens with what was shared in its composer,
            // as a forward does: Copy or Stream as Settings say, a message or more files to add, then Send.
            shared.value?.let { s ->
                val chats = query(node, emptyList()) { node.store.paired().filter { !it.unpaired } }
                val groups = query(node, emptyList()) {
                    listOf(ForwardGroup(LOUNGE_CHAT_ID, "Wi-Fi Lounge", lounge = true)).filter { node.store.loungeOn() } +
                        node.store.groups().filter { it.has(node.store.identity.id) }.map { ForwardGroup(it.id, it.name, it.icon) }
                }
                val last = query(node, emptyMap()) { node.store.lastMessages() }
                val count = s.uris.size.coerceAtLeast(1)
                val order = query(node, emptyList()) { forwardedTo(node.store) }
                fun shareTo(toChat: String) {
                    // The Lounge's files go only where this phone is: their bytes stay here for whoever asks.
                    if (toChat == LOUNGE_CHAT_ID && s.uris.isNotEmpty() && node.loungeNetwork() == null) {
                        toaster.show("Photos and files go in the Lounge once you're on its Wi-Fi", alert = true)
                        return
                    }
                    shared.value = null
                    node.save { forwardedTo(store, toChat) }
                    // Words too long for a message are left out rather than put in cut short.
                    val words = s.text?.takeIf { it.length <= MAX_TEXT_LENGTH }.orEmpty()
                    // On the main thread, as the chat it opens must be: only reading the files is done aside.
                    node.scope.launch(Dispatchers.Main) {
                        val picks = kotlinx.coroutines.withContext(Dispatchers.IO) { s.uris.mapNotNull { describeFile(context, it) } }
                        if (picks.isEmpty() && words.isEmpty()) {
                            toaster.show(if (s.text != null) "That's too long for a message" else "Couldn't read that", alert = true)
                            return@launch
                        }
                        if (picks.size < s.uris.size) toaster.show("Couldn't read ${(s.uris.size - picks.size).let { if (it == 1) "a file" else "${it.grouped()} files" }}", alert = true)
                        forwarding[toChat] = picks to words
                        go.chat(toChat)
                    }
                }
                ForwardScreen(
                    count, chats, last, onDismiss = { shared.value = null }, title = if (count == 1) "Send to" else "Send ${count.grouped()} files to",
                    groups = groups, onGroup = { shareTo(it.chatId) }, forwardedTo = order,
                    // Files shared in can go out as a share link instead, to anyone on this Wi-Fi.
                    onShareLink = { shared.value = null; go.newShare(s) },
                ) { to -> shareTo(pairChatId(to.id)) }
            }
            PairSheet(node, views.values.filter { it.stage != PairView.Stage.Incoming }, go::chat)
            GuestAskSheet(node)
            RestoreOffer(node)
            StorageCapQuestion(node)
            UpdatePrompt(node, updateAsked)
            DevMonitor()
            DevBubble()
            // A call covers everything while there is one; its toasts still show over it.
            CallOverlay(node)
            ToastHost(toaster, Modifier.align(Alignment.BottomCenter))
        }
    }
}

/**
 * The tabs: a floating light pill; the open one widens into a soft accent pill with its icon and name in the
 * accent's ink, darkened a touch in light mode so it reads at 4.5:1 or more on every accent.
 */
@Composable
private fun TabBar(tab: Tab, unread: Int, modifier: Modifier, onTab: (Tab) -> Unit) {
    val ink = if (colors.dark) colors.chipOnInk else lerp(colors.chipOnInk, Color.Black, 0.15f)
    Row(
        // The pill takes every touch on it, so a tap between two tabs doesn't fall through to the list behind.
        modifier.navigationBarsPadding().padding(bottom = 16.dp).clip(Pill).background(colors.field)
            .pointerInput(Unit) { awaitPointerEventScope { while (true) awaitPointerEvent() } }.padding(6.dp),
        horizontalArrangement = Arrangement.spacedBy(4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        for (t in Tab.entries) {
            val on = t == tab
            val fill by animateColorAsState(if (on) colors.accent.copy(alpha = 0.12f) else Color.Transparent, label = "tab")
            Row(
                Modifier.height(48.dp).clip(Pill).background(fill).clickable { onTab(t) }.animateContentSize(spring(stiffness = Spring.StiffnessMediumLow))
                    .padding(horizontal = if (on) 18.dp else 16.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box {
                    Icon(t.icon(on), t.label, Modifier.size(22.dp), tint = if (on) ink else colors.muted)
                    // Unread chats: a dot on Chats when it isn't the open tab.
                    if (t == Tab.Chats && unread > 0 && !on) {
                        Box(Modifier.align(Alignment.TopEnd).offset(4.dp, (-3).dp).size(10.dp).clip(CircleShape).background(colors.field).padding(1.5.dp).clip(CircleShape).background(colors.accent))
                    }
                }
                if (on) {
                    Spacer(Modifier.width(8.dp))
                    Text(t.label, color = ink, fontSize = 14.sp, fontWeight = FontWeight.SemiBold, maxLines = 1)
                }
            }
        }
    }
}

/** The Chats tab's header: this phone's avatar on the left opens your profile, the bell on the right opens notifications. */
@Composable
fun HomeHeader(node: io.github.engineerdilnawaz.landrop.core.Node, go: Go, actions: @Composable androidx.compose.foundation.layout.RowScope.() -> Unit = {}) {
    Row(
        Modifier.fillMaxWidth().background(colors.panel).statusBarsPadding().height(64.dp).padding(horizontal = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.size(44.dp).clip(CircleShape).clickable { go.profile() }, contentAlignment = Alignment.Center) {
            SelfAvatar(node, 38.dp)
        }
        Spacer(Modifier.weight(1f))
        actions()
        IconButton(onClick = go::notifications) {
            BadgedBox(badge = { if (go.alerts > 0) Badge(containerColor = colors.accentFill, contentColor = Color.White) { Text("${go.alerts}") } }) {
                Icon(Ico.Bell, "Notifications", tint = colors.foreground)
            }
        }
    }
}

/** Opens links in a Custom Tab: a browser inside LANDrop with its own colours, closed with back to return here. */
private class InAppBrowser(private val context: android.content.Context, private val bar: androidx.compose.ui.graphics.Color, private val dark: Boolean) :
    androidx.compose.ui.platform.UriHandler {
    override fun openUri(uri: String) {
        val colours = androidx.browser.customtabs.CustomTabColorSchemeParams.Builder().setToolbarColor(bar.toArgb()).setNavigationBarColor(bar.toArgb()).build()
        val tab = androidx.browser.customtabs.CustomTabsIntent.Builder()
            .setDefaultColorSchemeParams(colours)
            .setColorScheme(if (dark) androidx.browser.customtabs.CustomTabsIntent.COLOR_SCHEME_DARK else androidx.browser.customtabs.CustomTabsIntent.COLOR_SCHEME_LIGHT)
            .setShowTitle(true)
            .setShareState(androidx.browser.customtabs.CustomTabsIntent.SHARE_STATE_ON)
            .setUrlBarHidingEnabled(true)
            .build()
        runCatching { tab.launchUrl(context, android.net.Uri.parse(uri)) }
    }
}

private fun androidx.compose.ui.graphics.Color.toArgb() = android.graphics.Color.argb((alpha * 255).toInt(), (red * 255).toInt(), (green * 255).toInt(), (blue * 255).toInt())

/**
 * Shown across the whole app, on every screen, while this phone is on a VPN: devices stop finding each other,
 * because a VPN takes LANDrop's announcements down its tunnel instead of over the Wi-Fi.
 */
/**
 * What a full storage means and what to do: nothing saved before is lost, files wait, and Android's storage settings
 * are a tap away. The pill stays until there's room again.
 */
@Composable
private fun StorageFullSheet(onDismiss: () -> Unit) {
    val context = androidx.compose.ui.platform.LocalContext.current
    Sheet(
        onDismiss, "This phone's storage is full",
        "Everything saved before is safe. AirVite keeps a little room free so your chats always save, and files wait to come until there's more. Free up some space and they'll carry on by themselves.",
    ) {
        SheetItem("Open storage settings", Ico.Storage) {
            onDismiss()
            runCatching { context.startActivity(android.content.Intent(android.provider.Settings.ACTION_INTERNAL_STORAGE_SETTINGS).addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK)) }
        }
        SheetItem("OK", Ico.Close, onClick = onDismiss)
    }
}

@Composable
private fun VpnBanner() {
    Row(
        Modifier.fillMaxWidth().background(colors.banner).statusBarsPadding().padding(start = 12.dp, end = 16.dp, top = 10.dp, bottom = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        // The warning colours the Devices tab already uses for its own notice, so the two read as one voice.
        Box(Modifier.padding(end = 12.dp).size(38.dp).clip(CircleShape).background(colors.bannerInk.copy(alpha = 0.15f)), contentAlignment = Alignment.Center) {
            Icon(Ico.Wifi, null, Modifier.size(20.dp), tint = colors.bannerInk)
        }
        Column(Modifier.weight(1f)) {
            Text("A VPN is on", color = colors.bannerInk, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
            Text(
                "Devices may stop finding each other: a VPN takes AirVite's announcements down its tunnel. Turn it off, or add a device by its address.",
                color = colors.bannerInk, fontSize = 13.sp, lineHeight = 18.sp,
            )
        }
    }
}

/** Files or words another app shared to LANDrop through the share sheet. */
data class Shared(val uris: List<android.net.Uri>, val text: String?)
