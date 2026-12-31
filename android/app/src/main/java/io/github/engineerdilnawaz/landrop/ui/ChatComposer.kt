package io.github.engineerdilnawaz.landrop.ui

import io.github.engineerdilnawaz.landrop.core.copied
import androidx.compose.foundation.content.contentReceiver
import androidx.compose.foundation.content.hasMediaType
import androidx.compose.foundation.content.consume
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.layout.layout
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.vectorResource
import androidx.compose.ui.unit.Constraints
import androidx.compose.foundation.verticalScroll
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.animation.shrinkVertically
import androidx.compose.animation.expandVertically
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.animation.animateContentSize
import kotlinx.coroutines.delay
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.snapshotFlow
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.foundation.gestures.detectTapGestures
import io.github.engineerdilnawaz.landrop.core.MAX_TEXT_LENGTH
import androidx.compose.foundation.rememberScrollState
import io.github.engineerdilnawaz.landrop.core.Message
import io.github.engineerdilnawaz.landrop.core.Paired
import kotlinx.coroutines.launch
import androidx.compose.runtime.MutableState

/**
 * What's typed, as the other side and the store see it: read here, apart from the chat, so a keystroke re-runs only this
 * and the message box, not the whole chat.
 */
@Composable
internal fun ChatDraftEffects(
    node: io.github.engineerdilnawaz.landrop.core.Node, chatId: String, many: Boolean,
    draftState: MutableState<String>, editingState: MutableState<Message?>, tray: List<Picked>,
) {
    var draft by draftState
    val editing by editingState
    // Tells the other side while this phone types or has files picked, with the draft and what's picked too when Live
    // typing is on. "typing…" alone goes at most every few seconds; a live draft goes on every change, so it appears
    // letter by letter there.
    val live = query(node, true) { node.store.switch("live_typing", true) }
    var told by remember { mutableStateOf<Pair<Long, Boolean>?>(null) }
    val pickedWords = pickedSummary(tray)
    LaunchedEffect(draft, pickedWords, live) {
        if (many) return@LaunchedEffect
        val typing = draft.isNotBlank() || pickedWords != null
        if (!typing) {
            if (told?.second == true) { node.paired.sendTyping(chatId, false, null, null); told = System.currentTimeMillis() to false }
            return@LaunchedEffect
        }
        told?.takeIf { it.second && !live }?.let { delay((it.first + TYPING_EVERY_MS - System.currentTimeMillis()).coerceAtLeast(0)) }
        node.paired.sendTyping(chatId, true, if (live) draft else null, if (live) pickedWords else null)
        told = System.currentTimeMillis() to true
    }
    // Leaving the chat stops typing there.
    val stillTyping by rememberUpdatedState(told?.second == true)
    DisposableEffect(chatId) { onDispose { if (stillTyping && !many) node.paired.sendTyping(chatId, false, null, null) } }
    var draftLoaded by remember(chatId) { mutableStateOf(false) }
    var keptDraft by remember(chatId) { mutableStateOf("") }
    LaunchedEffect(chatId) {
        val saved = withContext(Dispatchers.IO) { node.store.setting("draft:$chatId") }.orEmpty()
        if (draft.isEmpty()) draft = saved
        keptDraft = saved
        draftLoaded = true
    }
    fun keepDraft(words: String) {
        // Written only when it's changed: every write tells every screen the store changed.
        if (!draftLoaded || editing != null || words.trim() == keptDraft.trim()) return
        keptDraft = words
        node.save { store.setDraft(chatId, words) }
    }
    LaunchedEffect(draft, draftLoaded) { delay(600); keepDraft(draft) }
    val keepNow by rememberUpdatedState({ keepDraft(draft) })
    DisposableEffect(chatId) { onDispose { keepNow() } }
}

/** "typing…" alone is refreshed this often, as on the laptops. */
private const val TYPING_EVERY_MS = 3_000L

/**
 * What the message box and what floats over it (ChatComposer) read, change and do, handed down from ChatScreen as it is:
 * its state stays remembered there, so a draft, a reply or what's picked carries on exactly as it did.
 */
internal class ChatComposerState(
    val node: io.github.engineerdilnawaz.landrop.core.Node,
    val chatId: String,
    val name: String,
    val lounge: Boolean,
    val context: android.content.Context,
    val scope: kotlinx.coroutines.CoroutineScope,
    val toaster: Toaster,
    val pullStarts: Int,
    val offerAt: Long,
    val offerNoted: io.github.engineerdilnawaz.landrop.core.Copied?,
    val reading: Int?,
    val streams: Boolean,
    val showWay: Boolean,
    val streamTray: Boolean,
    val pickers: Pickers,
    val system: android.content.ClipboardManager?,
    val attachFor: (Message) -> Attach?,
    val composerFocus: androidx.compose.ui.focus.FocusRequester,
    draft: MutableState<String>,
    replyTo: MutableState<Message?>,
    editing: MutableState<Message?>,
    tray: MutableState<List<Picked>>,
    trayAll: MutableState<Boolean>,
    trayViewing: MutableState<Int?>,
    composerFocused: MutableState<Boolean>,
    offer: MutableState<String?>,
    pasteStrip: MutableState<Int>,
    copyViewing: MutableState<MediaItem?>,
    attach: MutableState<Boolean>,
    attachMore: MutableState<Boolean>,
    /** The emoji picker is open in the keyboard's place (ChatScreen's calm closes it with the keyboard). */
    emojiOpen: MutableState<Boolean>,
    val calm: () -> Unit,
    val chooseWay: (Boolean) -> Unit,
    val pasteCopy: (words: String?) -> Unit,
    /** Messages edited, streams stopped: stacked with the offer over the message box. */
    val stackNotes: List<StackNote>,
    val pasteOffer: () -> Unit,
    val previewPicked: (Picked, Preview) -> Unit,
    val jumpTo: (String) -> Unit,
    val loungeTo: () -> String?,
    val loungeSay: (String, String?) -> Boolean,
) {
    var draft by draft
    var replyTo by replyTo
    var editing by editing
    var tray by tray
    var trayAll by trayAll
    var trayViewing by trayViewing
    var composerFocused by composerFocused
    var offer by offer
    var pasteStrip by pasteStrip
    var copyViewing by copyViewing
    var attach by attach
    var attachMore by attachMore
    var emojiOpen by emojiOpen
}

/** At the foot of the chat: the copy or screenshot offered to send, and the message box with what's picked, the reply and
 * the mic; what's typed is read here alone, so a keystroke re-runs only this. */
@Composable
internal fun ChatComposerState.ChatComposer() {
    // A voice note goes like any picked audio file: the chat copies it in and sends it on. In the Lounge it's
    // shared like other files there, and the others fetch it as soon as its card arrives.
    val sendVoice = { f: java.io.File, ms: Long ->
        val pick = Paired.Pick(android.net.Uri.fromFile(f).toString(), f.name, f.length(), "audio/mp4", null, voiceSeconds(ms))
        node.paired.sendFiles(chatId, listOf(pick), "", replyToId = replyTo?.id)
        replyTo = null
    }
    val voice = rememberVoice(chatId, sendVoice)
    // While a voice note records, the other side's header says "recording audio…", refreshed as "typing…" is; it stops
    // once it's sent, thrown away or the chat is left. Not in groups or the Lounge, where typing isn't sent either.
    val recording = voice.phase != VoicePhase.Idle && !lounge && !io.github.engineerdilnawaz.landrop.core.isGroupId(chatId)
    LaunchedEffect(chatId, recording) {
        if (!recording) return@LaunchedEffect
        try {
            while (true) { node.paired.sendTyping(chatId, true, null, null, recording = true); delay(TYPING_EVERY_MS) }
        } finally { node.paired.sendTyping(chatId, false, null, null) }
    }
    // Pulled past the newest message and held: recording, hands-free, as a tap on the mic does. The microphone not
    // allowed yet: Android asks, and allowed, recording starts at once, as if it had been allowed all along.
    fun pullRecord() {
        calm()
        if (voice.start()) voice.lock() else toaster.show("Couldn't start recording", alert = true)
    }
    val askMic = androidx.activity.compose.rememberLauncherForActivityResult(androidx.activity.result.contract.ActivityResultContracts.RequestPermission()) { granted ->
        if (granted) { if (voice.phase == VoicePhase.Idle) pullRecord() }
        else toaster.show("Allow the microphone in Settings to record voice notes", alert = true)
    }
    LaunchedEffect(pullStarts) {
        if (pullStarts == 0 || voice.phase != VoicePhase.Idle) return@LaunchedEffect
        if (androidx.core.content.ContextCompat.checkSelfPermission(context, android.Manifest.permission.RECORD_AUDIO) != android.content.pm.PackageManager.PERMISSION_GRANTED)
            return@LaunchedEffect askMic.launch(android.Manifest.permission.RECORD_AUDIO)
        pullRecord()
    }
    // A screenshot just taken or something just copied: put in the message in a tap, for what's on another app's screen
    // right now. While typing, a copy is offered to paste into the message instead (over the message box).
    if (editing == null && tray.isEmpty() && !composerFocused) SendOffer(
        notes = stackNotes,
        copied = offer?.let { Copied(it, offerAt, offerNoted?.text?.takeIf { _ -> it == "text" }, offerNoted?.image?.takeIf { _ -> it != "text" }?.let { f -> java.io.File(io.github.engineerdilnawaz.landrop.core.copiedDir(context), f) }) },
        onPasteShot = pickers.adopt,
        onPasteCopy = pasteCopy,
        onView = { copyViewing = it },
    )
    Composer(
        voice = voice.takeIf { editing == null },
        // A voice note you were recording when you left: kept, to send or throw away.
        voiceDraft = Drafts.voice[chatId],
        onVoiceDraft = { send ->
            Drafts.voice.remove(chatId)?.let { d -> if (send) sendVoice(d.file, d.ms) else d.file.delete() }
        },
        draft = draft,
        picked = tray,
        reading = reading,
        onRemovePicked = { i -> tray = tray.filterIndexed { j, _ -> j != i } },
        onClearPicked = { tray = emptyList() },
        // What's picked opens over the chat: the keyboard goes down for it.
        onOpenPicked = { i -> calm(); openPicked(context, tray, i, onFail = { toaster.show(it, alert = true) }, preview = previewPicked) { trayViewing = i } },
        onViewAllPicked = { calm(); trayAll = true },
        streaming = if (streams && showWay) streamTray to chooseWay else null,
        paste = offer.takeIf { composerFocused },
        onPaste = pasteOffer,
        onImages = { uris -> keepInserted(context, scope, uris, pickers.adopt) { toaster.show("Couldn't add that", alert = true) } },
        onPasteHeight = { pasteStrip = it },
        onSkipPaste = { PasteOffer.handled = system?.primaryClipDescription?.timestamp ?: 0L; offer = null },
        onFocus = { composerFocused = it },
        onDraft = { draft = it },
        replyTo = editing ?: replyTo,
        editing = editing != null,
        replyPreview = (editing ?: replyTo)?.let { previewOf(it, attachFor(it)) }.orEmpty(),
        replyAttach = (editing ?: replyTo)?.let { attachFor(it) },
        onQuote = { (editing ?: replyTo)?.let { calm(); jumpTo(it.id) } },
        onCancelReply = { if (editing != null) { editing = null; draft = "" } else replyTo = null },
        onAttach = { calm(); attachMore = false; attach = true },
        focusRequester = composerFocus,
        emojiOpen = emojiOpen,
        onEmojiOpen = { emojiOpen = it },
        onSend = send@{
            val words = draft.trim()
            editing?.let { was ->
                if (words.isEmpty()) return@send
                if (words.length > MAX_TEXT_LENGTH) { toaster.show("That's too long for a message", alert = true); return@send }
                if (lounge) node.lounge.edit(was.id, words) else node.paired.edit(was.id, words)
                editing = null
                draft = ""
                return@send
            }
            // Too long to be a message: on its own it goes as a file, which has no limit and opens in
            // the viewer; as a caption, or in the Lounge, there's nowhere for it to go.
            if (words.length > MAX_TEXT_LENGTH) {
                when {
                    lounge -> toaster.show("That's too long for a message in the Lounge", alert = true)
                    tray.isNotEmpty() -> toaster.show("Those words are too long to go with a file. Send them on their own.", alert = true)
                    else -> {
                        scope.launch {
                            node.paired.sendFiles(chatId, listOf(textAsFile(context, words)), "")
                            toaster.show("That's too long for a message (over ${MAX_TEXT_LENGTH / 1024} KB), so it went as a file")
                        }
                        draft = ""
                        replyTo = null
                    }
                }
                return@send
            }
            // The Lounge's files go only where this phone is: their bytes stay here for whoever asks.
            if (lounge && tray.isNotEmpty() && loungeTo().let { it == null || it != node.loungeNetwork() }) {
                toaster.show("Photos and files go in the Lounge once you're on its Wi-Fi", alert = true)
                return@send
            }
            // Words alone with nowhere to go yet: they stay in the box while a Wi-Fi is picked for them.
            if (lounge && tray.isEmpty() && !loungeSay(draft.trim(), replyTo?.id)) return@send
            // Picked things go with the words as their caption; words alone go to the other device.
            if (lounge && tray.isNotEmpty()) {
                // Each file's card goes to everyone once it's copied in; the bytes stay here until someone asks.
                // The words are timed just after the files, as in a chat, so they show as their caption.
                val at = System.currentTimeMillis()
                // The quote goes on the first file, as in a chat, so the words still show as their caption.
                node.paired.sendFiles(chatId, tray.map { Paired.Pick(it.uri, it.name, it.size, it.mime, it.ratio, it.seconds, streams && (streamTray || it.tooBigToCopy)) }, "", replyToId = replyTo?.id, at = at)
                if (draft.isNotBlank()) node.lounge.say(draft.trim(), null, at + tray.size)
                tray = emptyList()
            }
            else if (tray.isNotEmpty()) {
                node.paired.sendFiles(chatId, tray.map { Paired.Pick(it.uri, it.name, it.size, it.mime, it.ratio, it.seconds, streams && (streamTray || it.tooBigToCopy)) }, draft.trim(), replyToId = replyTo?.id)
                tray = emptyList()
            }
            else if (!lounge) node.paired.sendText(chatId, draft.trim(), replyTo?.id)
            draft = ""
            replyTo = null
        },
    )
}

/** Where messages are written: attach, the field (with the message being answered), send. */
@OptIn(androidx.compose.foundation.ExperimentalFoundationApi::class)
@Composable
private fun Composer(
    voice: VoiceState?,
    voiceDraft: VoiceDraft?,
    onVoiceDraft: (send: Boolean) -> Unit,
    draft: String, picked: List<Picked>, reading: Int?, onRemovePicked: (Int) -> Unit, onClearPicked: () -> Unit, onOpenPicked: (Int) -> Unit, onViewAllPicked: () -> Unit,
    streaming: Pair<Boolean, (Boolean) -> Unit>? = null,
    paste: String?, onPaste: () -> Unit, onImages: (List<android.net.Uri>) -> Unit, onSkipPaste: () -> Unit, onPasteHeight: (Int) -> Unit, onFocus: (Boolean) -> Unit,
    onDraft: (String) -> Unit, replyTo: Message?, editing: Boolean, replyPreview: String, replyAttach: Attach?, onQuote: () -> Unit, onCancelReply: () -> Unit, onAttach: () -> Unit, focusRequester: FocusRequester,
    emojiOpen: Boolean, onEmojiOpen: (Boolean) -> Unit, onSend: () -> Unit) {
    val canSend = draft.isNotBlank() || picked.isNotEmpty()
    // The field keeps its own state (that's what lets the keyboard hand it pictures); the draft follows it, and a
    // change from outside (sent, pasted) is put back into it.
    val field = androidx.compose.foundation.text.input.rememberTextFieldState(draft)
    // What the field last told the draft. The draft coming back as that is only its echo, a frame late: putting it
    // back would undo the letters typed since, so only a draft that differs (sent, pasted) goes into the field.
    var told by remember { mutableStateOf(draft) }
    LaunchedEffect(draft) { if (draft != told && field.text.toString() != draft) { told = draft; field.edit { replace(0, length, draft) } } }
    val follow by androidx.compose.runtime.rememberUpdatedState(onDraft)
    LaunchedEffect(field) { snapshotFlow { field.text.toString() }.collect { told = it; follow(it) } }
    // The emoji picker takes the keyboard's place, at the keyboard's height: the room under the box is whichever is
    // taller, so swapping one for the other never moves the box. Opening it lets the keyboard go down behind it; the
    // keyboard coming back up (a tap on the words, or the keyboard button) closes it once it's nearly all the way up.
    val keyboard = androidx.compose.ui.platform.LocalSoftwareKeyboardController.current
    val imeInsets = WindowInsets.ime
    val navInsets = WindowInsets.navigationBars
    val density = androidx.compose.ui.platform.LocalDensity.current
    // The keyboard's full height over the navigation bar, as last seen: the picker's height (a guess until then).
    val keyboardHeight = remember { intArrayOf(0) }
    val openNow by androidx.compose.runtime.rememberUpdatedState(emojiOpen)
    // The picker's search field has the keyboard: the picker shrinks to the field and a row of results over it, and
    // the keyboard rising doesn't close it.
    val searchingState = remember { mutableStateOf(false) }
    var searching by searchingState
    LaunchedEffect(emojiOpen) {
        if (!emojiOpen) { searching = false; return@LaunchedEffect }
        var last = (imeInsets.getBottom(density) - navInsets.getBottom(density)).coerceAtLeast(0)
        var rising = false
        snapshotFlow { (imeInsets.getBottom(density) - navInsets.getBottom(density)).coerceAtLeast(0) }.collect { now ->
            if (searchingState.value) { last = now; rising = false; return@collect }
            if (now > last && !rising) {
                rising = true
                // Back however tall it is: once nearly up, or shortly after it started, whichever comes first.
                launch { delay(600); onEmojiOpen(false) }
            }
            if (rising && keyboardHeight[0] > 0 && now >= keyboardHeight[0] * 9 / 10) onEmojiOpen(false)
            last = now
        }
    }
    androidx.activity.compose.BackHandler(emojiOpen) { onEmojiOpen(false) }
    val insertEmoji = { e: String ->
        val from = minOf(field.selection.start, field.selection.end)
        val to = maxOf(field.selection.start, field.selection.end)
        field.edit { replace(from, to, e); selection = androidx.compose.ui.text.TextRange(from + e.length) }
    }
    Column(Modifier.fillMaxWidth().navigationBarsPadding()) {
    val mentionInk = colors.mention
    val tint = LocalMentions.current?.let { here ->
        remember(here, mentionInk) {
            androidx.compose.foundation.text.input.OutputTransformation {
                val words = asCharSequence().toString()
                for (f in findMentions(words, here.people, here.selfName)) if (f.who != null && f.range.last < length) {
                    addStyle(androidx.compose.ui.text.SpanStyle(color = mentionInk), f.range.first, f.range.last + 1)
                }
            }
        }
    }
    // Typing "@" in a group or the Lounge: who it could be, to tap in. Two with the same name are told apart by their
    // pictures; the message says just the name, and a tap on it asks which one.
    val mentions = LocalMentions.current
    val typed = mentions?.let { mentionTyped(field.text.toString(), field.selection.end) }
    val matches = if (typed == null || mentions == null) emptyList() else mentions.people
        .filter { it.name.contains(typed, ignoreCase = true) }
        .sortedBy { if (it.name.startsWith(typed, ignoreCase = true)) 0 else 1 }
    // Kept while it fades out, so the card doesn't empty first.
    var shown by remember { mutableStateOf(matches) }
    if (matches.isNotEmpty()) shown = matches
    // Just copied something: a small pill over the message box, tap to paste it, drag it down to leave it be.
    // Out of the way while the @ list is up, which floats where it was; it comes back after.
    AnimatedVisibility(paste != null && matches.isEmpty(), enter = fadeIn(tween(160)) + expandVertically(tween(200)), exit = fadeOut(tween(120)) + shrinkVertically(tween(160))) {
        val scope = rememberCoroutineScope()
        val drag = remember { androidx.compose.animation.core.Animatable(0f) }
        val away = with(androidx.compose.ui.platform.LocalDensity.current) { 32.dp.toPx() }
        DisposableEffect(Unit) { onDispose { onPasteHeight(0) } }
        Box(Modifier.fillMaxWidth().onSizeChanged { onPasteHeight(it.height) }.padding(top = 6.dp), contentAlignment = Alignment.Center) {
            Row(
                Modifier.offset { androidx.compose.ui.unit.IntOffset(0, drag.value.toInt()) }
                    .graphicsLayer { alpha = 1f - (drag.value / (away * 2)).coerceIn(0f, 0.8f) }
                    .draggable(
                        rememberDraggableState { scope.launch { drag.snapTo((drag.value + it).coerceAtLeast(0f)) } },
                        Orientation.Vertical,
                        onDragStopped = { if (drag.value > away) onSkipPaste() else drag.animateTo(0f) },
                    )
                    .clip(Pill).background(if (colors.dark) colors.field else colors.panel).clickable(onClick = onPaste)
                    .padding(start = 12.dp, end = 16.dp, top = 9.dp, bottom = 9.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                val picture = paste == "image" || paste == "gif"
                Icon(if (picture) Ico.Gallery else Ico.Clipboard, null, Modifier.size(18.dp), tint = colors.chipOnInk)
                Spacer(Modifier.width(8.dp))
                Text(
                    when (paste) { "gif" -> "Tap to paste GIF"; "image" -> "Tap to paste image"; else -> "Tap to paste text" },
                    fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground,
                )
            }
        }
    }
    // Floats over the messages just above the message box, like WhatsApp's: it takes no room of its own, so the box
    // and the messages behind it don't move. After the paste suggestion, so it covers that too.
    Box(Modifier.fillMaxWidth().layout { measurable, constraints ->
        val list = measurable.measure(constraints.copy(minHeight = 0, maxHeight = Constraints.Infinity))
        layout(list.width, 0) { list.place(0, -list.height) }
    }) {
        androidx.compose.animation.AnimatedVisibility(matches.isNotEmpty(), enter = fadeIn(tween(140)), exit = fadeOut(tween(100))) {
            Column(
                // About four and a half rows, then it scrolls.
                Modifier.fillMaxWidth().padding(horizontal = 12.dp).padding(bottom = 6.dp).heightIn(max = 224.dp).clip(Squircle(20.dp))
                    .background(if (colors.dark) colors.field else colors.panel).verticalScroll(rememberScrollState()).padding(vertical = 4.dp),
            ) {
                for (who in shown) Row(
                    Modifier.fillMaxWidth().clickable {
                        val end = field.selection.end
                        val at = field.text.lastIndexOf('@', end - 1)
                        if (at >= 0) field.edit { replace(at, end, "@${who.name} ") }
                    }.padding(horizontal = 14.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Avatar(who.name, who.id, 28.dp, deviceId = who.id)
                    Spacer(Modifier.width(12.dp))
                    Text(who.name, fontSize = 15.sp, color = colors.foreground, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            }
        }
    }
    // One container holds it all: what you're replying to, what you picked, then +, the words and send. The whole of it
    // grows and shrinks smoothly as picks come and go, not just the text field.
    Column(
        // Floats like the tab bar: the same fill, rounded the same way, off the edges.
        // Every tap on it is its own: none falls through to a bubble behind it.
        Modifier.fillMaxWidth().padding(start = 12.dp, end = 12.dp, top = 4.dp, bottom = 12.dp)
            .clip(Squircle(28.dp)).background(if (colors.dark) colors.field else colors.panel).clickable(interactionSource = null, indication = null) {}
            .animateContentSize(tween(220)),
    ) {
        replyTo?.let { r -> ReplyBar(r, editing, replyPreview, replyAttach, onQuote, onCancelReply) }
        if (picked.isNotEmpty() || reading != null) PickedTray(picked, onRemove = onRemovePicked, onClear = onClearPicked, onOpen = onOpenPicked, onViewAll = onViewAllPicked, streaming = streaming, reading = reading)
        Row(Modifier.fillMaxWidth().padding(6.dp), verticalAlignment = Alignment.Bottom) {
            if (voice != null && (voice.phase != VoicePhase.Idle || voice.binning)) RecordingBar(voice, Modifier.weight(1f))
            else if (voiceDraft != null) { VoiceDraftBar(voiceDraft, onVoiceDraft); return@Row } else {
            Box(Modifier.size(44.dp).clip(CircleShape).clickable(onClick = onAttach), contentAlignment = Alignment.Center) {
                Icon(Ico.Add, "Attach", tint = colors.muted)
            }
            Box(Modifier.weight(1f).heightIn(min = 44.dp).padding(start = 0.dp, end = 0.dp, top = 11.dp, bottom = 11.dp), contentAlignment = Alignment.CenterStart) {
                if (draft.isEmpty()) Text(if (picked.isEmpty()) "Type a message" else "Add a caption", color = colors.muted, style = chatText)
                BasicTextField(
                    field,
                    Modifier.fillMaxWidth().focusRequester(focusRequester).onFocusChanged { onFocus(it.isFocused); if (it.isFocused && searchingState.value) onEmojiOpen(false) }
                        // Pictures and GIFs from the keyboard (its clipboard, GIFs, stickers) come with leave to read them.
                        .contentReceiver { content ->
                            if (!content.hasMediaType(androidx.compose.foundation.content.MediaType.Image)) return@contentReceiver content
                            val uris = mutableListOf<android.net.Uri>()
                            content.consume { item -> item.uri?.let { uris += it } != null }.also { if (uris.isNotEmpty()) onImages(uris) }
                        },
                    textStyle = chatText.copy(color = colors.foreground), cursorBrush = SolidColor(colors.accent),
                    // A whole "@Name" of someone here shows in the mention colour as it's typed, as in WhatsApp; the
                    // words themselves don't change, and a name cut short goes back to plain.
                    outputTransformation = tint,
                    lineLimits = androidx.compose.foundation.text.input.TextFieldLineLimits.MultiLine(maxHeightInLines = 6),
                    keyboardOptions = KeyboardOptions(capitalization = androidx.compose.ui.text.input.KeyboardCapitalization.Sentences),
                )
            }
            // Emoji ↔ keyboard, at the end of the words as in WhatsApp; the picker opens in the keyboard's place.
            Box(
                Modifier.size(44.dp).clip(CircleShape).clickable(onClickLabel = if (emojiOpen) "Keyboard" else "Emoji") {
                    if (emojiOpen) { focusRequester.requestFocus(); keyboard?.show() }
                    else { onEmojiOpen(true); keyboard?.hide() }
                },
                contentAlignment = Alignment.Center,
            ) {
                androidx.compose.animation.Crossfade(emojiOpen, label = "emoji") { open ->
                    Icon(
                        ImageVector.vectorResource(if (open) io.github.engineerdilnawaz.landrop.R.drawable.ic_keyboard else io.github.engineerdilnawaz.landrop.R.drawable.ic_emoji),
                        if (open) "Keyboard" else "Emoji", Modifier.size(24.dp), tint = colors.muted,
                    )
                }
            }
            }
            // Nothing typed or picked: the mic, to hold for a voice note. It stays while recording, under the thumb.
            if (voice != null && (!canSend || voice.phase != VoicePhase.Idle)) { MicButton(voice); return@Row }
            // It wakes as you type: brightening and growing a touch, instead of switching on.
            val awake by androidx.compose.animation.core.animateFloatAsState(if (canSend) 1f else 0f, tween(180), label = "send")
            // Sent: one crisp confirming click under the thumb.
            val sendHaptics = androidx.compose.ui.platform.LocalHapticFeedback.current
            Box(
                Modifier.size(44.dp).graphicsLayer { alpha = 0.4f + 0.6f * awake; scaleX = 0.92f + 0.08f * awake; scaleY = scaleX }
                    .clip(CircleShape).background(colors.accentFill).clickable(enabled = canSend) { sendHaptics.performHapticFeedback(androidx.compose.ui.hapticfeedback.HapticFeedbackType.Confirm); onEmojiOpen(false); onSend() },
                contentAlignment = Alignment.Center,
            ) { Icon(Ico.SendBold, "Send", Modifier.size(20.dp).offset(x = 1.dp), tint = Color.White) }
        }
    }
    // The keyboard's room, or the picker's: whichever is taller, worked out as the keyboard moves (layout only, so
    // nothing here is composed again on each frame of it).
    Box(
        Modifier.fillMaxWidth().layout { measurable, constraints ->
            val ime = (imeInsets.getBottom(this) - navInsets.getBottom(this)).coerceAtLeast(0)
            if (ime > keyboardHeight[0]) keyboardHeight[0] = ime
            if (openNow && searchingState.value) {
                // Searching: the field and one row of results sit on top of the keyboard.
                val compact = 112.dp.roundToPx()
                val p = measurable.measure(constraints.copy(minHeight = compact, maxHeight = compact))
                return@layout layout(p.width, ime + compact) { p.place(0, 0) }
            }
            val picker = if (openNow) keyboardHeight[0].takeIf { it > 0 } ?: 280.dp.roundToPx() else 0
            val h = maxOf(ime, picker)
            val p = measurable.measure(constraints.copy(minHeight = h, maxHeight = h))
            layout(p.width, h) { p.place(0, 0) }
        },
    ) {
        if (emojiOpen) EmojiPicker(Modifier.fillMaxSize().background(if (colors.dark) colors.field else colors.panel), onSearching = { searching = it }) { insertEmoji(it) }
    }
    }
}

/**
 * Over the composer, what you're answering (or editing): who, and what it says, with its picture when it has one.
 * A tap goes to it in the chat; the cross lets it go.
 */
@Composable
private fun ReplyBar(r: Message, editing: Boolean, preview: String, quoted: Attach?, onQuote: () -> Unit, onCancel: () -> Unit) {
    // Your own in the accent, as you are everywhere; others in the colour their name keeps.
    val tint = if (editing || r.senderId == "self") colors.chipOnInk else nameColour(r.senderId)
    Row(
        Modifier.padding(start = 6.dp, end = 6.dp, top = 6.dp).fillMaxWidth().height(androidx.compose.foundation.layout.IntrinsicSize.Min).clip(Squircle(22.dp))
            .background(tint.copy(alpha = 0.1f)).clickable(onClick = onQuote).padding(start = 12.dp, top = 8.dp, bottom = 8.dp, end = 2.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.width(3.dp).fillMaxHeight().clip(Pill).background(tint))
        Spacer(Modifier.width(10.dp))
        Column(Modifier.weight(1f)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(if (editing) Ico.Edit else Ico.Reply, null, Modifier.size(14.dp), tint = tint)
                Spacer(Modifier.width(5.dp))
                Text(
                    if (editing) "Editing message" else if (r.senderId == "self") "Replying to yourself" else "Replying to ${r.senderName}",
                    fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = tint, maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
            }
            Spacer(Modifier.height(2.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                quotedIcon(quoted)?.let { Icon(it, null, Modifier.size(15.dp), tint = colors.muted); Spacer(Modifier.width(4.dp)) }
                Text(preview, fontSize = 14.sp, color = colors.foreground.copy(alpha = 0.8f), maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
        QuoteThumb(quoted, Modifier.padding(start = 8.dp))
        IconButton(onClick = onCancel, Modifier.size(40.dp)) {
            Icon(Ico.Close, if (editing) "Cancel edit" else "Cancel reply", Modifier.size(18.dp), tint = colors.muted)
        }
    }
}

/**
 * A voice note kept from when you left mid-recording: the bin, play to hear it first, its waveform (what's played in the
 * accent, the bars about the playhead bobbing while it plays; a tap goes there), its time, and Send.
 */
@Composable
private fun androidx.compose.foundation.layout.RowScope.VoiceDraftBar(draft: VoiceDraft, onDone: (send: Boolean) -> Unit) {
    val player = remember(draft.file) { runCatching { android.media.MediaPlayer().apply { setDataSource(draft.file.path); prepare() } }.getOrNull() }
    var playing by remember(draft.file) { mutableStateOf(false) }
    var at by remember(draft.file) { mutableStateOf(0L) }
    val ms = draft.ms.coerceAtLeast(1)
    DisposableEffect(player) {
        player?.setOnCompletionListener { playing = false; at = 0L }
        onDispose { player?.release() }
    }
    LaunchedEffect(playing) {
        if (player == null) return@LaunchedEffect
        if (!playing) { runCatching { if (player.isPlaying) player.pause() }; return@LaunchedEffect }
        runCatching { player.start() }.onFailure { playing = false; return@LaunchedEffect }
        while (playing) { at = runCatching { player.currentPosition.toLong() }.getOrDefault(at); androidx.compose.runtime.withFrameMillis { } }
    }
    // The bars rise in when it appears, and bob about the playhead while it plays.
    val rise = remember(draft.file) { androidx.compose.animation.core.Animatable(0f) }
    LaunchedEffect(draft.file) { rise.animateTo(1f, tween(420)) }
    val bob by androidx.compose.animation.core.rememberInfiniteTransition(label = "bob")
        .animateFloat(0f, (2 * Math.PI).toFloat(), androidx.compose.animation.core.infiniteRepeatable(tween(900, easing = androidx.compose.animation.core.LinearEasing)), label = "bob")
    val played = colors.chipOnInk
    val rest = colors.muted.copy(alpha = 0.45f)
    val share = (at.toFloat() / ms).coerceIn(0f, 1f)
    Box(Modifier.size(44.dp).clip(CircleShape).clickable { playing = false; onDone(false) }, contentAlignment = Alignment.Center) {
        Icon(Ico.Trash, "Throw away voice note", Modifier.size(22.dp), tint = colors.danger)
    }
    Box(
        Modifier.align(Alignment.CenterVertically).padding(start = 2.dp).size(38.dp).clip(CircleShape).background(colors.chipOn).clickable(enabled = player != null) { playing = !playing },
        contentAlignment = Alignment.Center,
    ) { Icon(if (playing) Ico.PauseBold else Ico.PlayBold, if (playing) "Pause" else "Listen", Modifier.size(16.dp), tint = colors.chipOnInk) }
    androidx.compose.foundation.Canvas(
        Modifier.weight(1f).height(44.dp).padding(horizontal = 10.dp)
            .pointerInput(player) {
                detectTapGestures { p ->
                    val to = ((p.x / size.width).coerceIn(0f, 1f) * ms).toLong()
                    runCatching { player?.seekTo(to.toInt()) }; at = to
                }
            },
    ) {
        val n = draft.bars.size.coerceAtLeast(1)
        val step = size.width / n
        val w = (step * 0.55f).coerceAtMost(3.5.dp.toPx())
        val tallest = size.height * 0.7f
        draft.bars.forEachIndexed { i, l ->
            val x = step * i + step / 2
            val near = playing && kotlin.math.abs(i.toFloat() / n - share) < 0.08f
            val lift = if (near) 0.18f * (1f + kotlin.math.sin(bob + i)) else 0f
            val h = (3.dp.toPx() + (l + lift).coerceAtMost(1f) * tallest) * rise.value
            drawLine(
                if (i.toFloat() / n < share) played else rest,
                androidx.compose.ui.geometry.Offset(x, size.height / 2 - h / 2), androidx.compose.ui.geometry.Offset(x, size.height / 2 + h / 2),
                strokeWidth = w, cap = androidx.compose.ui.graphics.StrokeCap.Round,
            )
        }
    }
    Text(
        (if (playing || at > 0) at else ms).let { "%d:%02d".format(it / 60000, it / 1000 % 60) },
        Modifier.align(Alignment.CenterVertically).padding(end = 8.dp), fontSize = 13.sp, color = colors.muted, maxLines = 1,
    )
    Box(Modifier.size(44.dp).clip(CircleShape).background(colors.accentFill).clickable { playing = false; onDone(true) }, contentAlignment = Alignment.Center) {
        Icon(Ico.SendBold, "Send voice note", Modifier.size(20.dp).offset(x = 1.dp), tint = Color.White)
    }
}
