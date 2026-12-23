package io.github.engineerdilnawaz.landrop.ui

import android.content.Intent
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.ui.draw.scale
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.github.engineerdilnawaz.landrop.core.Backup
import io.github.engineerdilnawaz.landrop.core.Node
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * The first start after a new install or Clear storage, when there's a backup in Documents/LANDrop: the user chooses.
 * Android lets the app back into that folder once the user hands it back through the system's picker, opened right
 * there: Restore then reads the backup and starts again with it; Start fresh removes it so the new chats replace it.
 */
@Composable
fun RestoreOffer(node: Node) {
    val pending = query(node, false) { node.store.setting("restore_offer") == "pending" }
    if (!pending) return
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var progress by remember { mutableStateOf<Pair<Int, Int>?>(null) }
    var problem by remember { mutableStateOf<String?>(null) }
    fun done() = node.save { store.setSetting("restore_offer", "done"); start() }
    // Nothing to bring back: a new user never sees this.
    androidx.compose.runtime.LaunchedEffect(Unit) { if (!withContext(Dispatchers.IO) { Backup.exists() }) done() }
    // A locked backup: the folder already handed back, waiting for its recovery key.
    var locked by remember { mutableStateOf<android.net.Uri?>(null) }
    var typed by remember { mutableStateOf("") }
    fun restoreFrom(tree: android.net.Uri, recovery: String?) {
        progress = 0 to 0
        problem = null
        scope.launch {
            val failed = withContext(Dispatchers.IO) { Backup.restoreFrom(context, tree, recovery) { done, of -> progress = done to of } }
            if (failed == Backup.LOCKED) locked = tree
            if (failed != null) {
                progress = null
                problem = failed.takeIf { it != Backup.LOCKED }
                return@launch
            }
            // Starts again, so the restored chats open in place of this fresh start's.
            context.packageManager.getLaunchIntentForPackage(context.packageName)?.let {
                context.startActivity(it.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK))
            }
            Runtime.getRuntime().exit(0)
        }
    }
    val restore = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocumentTree()) { tree -> if (tree != null) restoreFrom(tree, null) }
    // Start fresh goes on whatever's picked; with the folder handed back, the old backup goes and the new chats replace
    // it, otherwise Settings says the backup is paused.
    val fresh = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocumentTree()) { tree ->
        scope.launch {
            if (tree != null) withContext(Dispatchers.IO) { Backup.clearOld(context, tree) }
            done()
        }
    }
    BackHandler {}
    val saved by androidx.compose.runtime.produceState<Pair<Long, Long>?>(null) { value = withContext(Dispatchers.IO) { Backup.saved() } }
    val now = progress
    val tree = locked
    // Start fresh replaces the backup: said in a sheet first, gone ahead with only on Continue.
    var confirmFresh by remember { mutableStateOf(false) }
    if (confirmFresh) Sheet(
        onDismiss = { confirmFresh = false }, title = "Start fresh?",
        subtitle = "Your new chats will replace this backup. The chats in it can't be brought back afterwards.",
    ) {
        Column(Modifier.padding(horizontal = 24.dp, vertical = 12.dp)) {
            BigButton("Continue") { confirmFresh = false; fresh.launch(Backup.folder) }
            Spacer(Modifier.height(10.dp))
            BigButton("Cancel", secondary = true) { confirmFresh = false }
        }
    }
    // Over everything, and taps don't reach the app underneath. The foot keeps its place: the keyboard covers it.
    Box(Modifier.fillMaxSize().background(colors.panel).clickable(remember { MutableInteractionSource() }, indication = null) {}) {
        // A soft wash of the accent behind the top, fading into the page.
        Box(Modifier.fillMaxWidth().height(420.dp).background(Brush.verticalGradient(listOf(colors.accent.copy(alpha = 0.16f), Color.Transparent))))
        Column(
            Modifier.fillMaxSize().statusBarsPadding().windowInsetsPadding(androidx.compose.foundation.layout.WindowInsets.navigationBars)
                .padding(horizontal = 24.dp).padding(bottom = 16.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            if (tree != null && now == null) Unlock(typed, problem, onChange = { typed = it }, onDone = { restoreFrom(tree, typed) })
            else Intro(now, saved, problem)
            if (now == null) {
                if (tree != null) {
                    BigButton("Unlock and restore", enabled = typed.length == 32) { restoreFrom(tree, typed) }
                    Spacer(Modifier.height(10.dp))
                    BigButton("Back", secondary = true) { locked = null; typed = ""; problem = null }
                } else {
                    BigButton("Restore my chats") { restore.launch(Backup.folder) }
                    Spacer(Modifier.height(10.dp))
                    BigButton("Start fresh", secondary = true) { confirmFresh = true }
                }
            }
        }
    }
}

/** The offer, and the progress once restoring: the hero, what the backup holds, and what the picker is for. */
@Composable
private fun ColumnScope.Intro(now: Pair<Int, Int>?, saved: Pair<Long, Long>?, problem: String?) {
    Spacer(Modifier.weight(1f))
    Hero(now)
    Spacer(Modifier.height(28.dp))
    AnimatedContent(now != null, label = "restore") { restoring ->
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Text(
                if (restoring) "Bringing your chats back" else "Welcome back",
                fontSize = 28.sp, fontWeight = FontWeight.Bold, color = colors.foreground, textAlign = TextAlign.Center,
            )
            Spacer(Modifier.height(8.dp))
            val (done, of) = now ?: (0 to 0)
            Text(
                when {
                    !restoring -> "AirVite found a backup of your chats on this phone."
                    of == 0 -> "Unpacking your chats and pairings…"
                    else -> "Restoring files: ${done.grouped()} of ${of.grouped()}"
                },
                fontSize = 15.sp, lineHeight = 22.sp, color = colors.muted, textAlign = TextAlign.Center,
            )
        }
    }
    Spacer(Modifier.height(28.dp))
    if (now == null) {
        Column(Modifier.fillMaxWidth().clip(Squircle(22.dp)).background(colors.bar).padding(vertical = 6.dp)) {
            saved?.let { (at, size) -> Fact(Ico.Clock, "Saved", "${shortTime(at)} · ${bytes(size)}") }
            Fact(Ico.Chats, "Inside", "Chats, pairings and files")
            Fact(Ico.Folder, "Kept in", "Documents/LANDrop")
        }
    }
    Spacer(Modifier.weight(1f))
    if (now == null) {
        problem?.let {
            Text(it, fontSize = 14.sp, lineHeight = 20.sp, color = colors.danger, textAlign = TextAlign.Center)
            Spacer(Modifier.height(14.dp))
        }
        // What the picker is for, said before it opens.
        Row(Modifier.fillMaxWidth().padding(horizontal = 4.dp), verticalAlignment = Alignment.Top) {
            Icon(Ico.Lock, null, Modifier.padding(top = 2.dp).size(16.dp), tint = colors.chipOnInk)
            Spacer(Modifier.width(10.dp))
            Text(
                "Next, Android opens Documents/LANDrop: tap Use this folder, then Allow. AirVite can open only that folder, nothing else on your phone.",
                fontSize = 13.sp, lineHeight = 19.sp, color = colors.muted,
            )
        }
        Spacer(Modifier.height(18.dp))
    }
}

/** A locked backup: its own step, at the top so the field stays above the keyboard. */
@Composable
private fun ColumnScope.Unlock(typed: String, problem: String?, onChange: (String) -> Unit, onDone: () -> Unit) {
    Spacer(Modifier.height(48.dp))
    Box(Modifier.size(72.dp).clip(Squircle(22.dp)).background(colors.accentFill), contentAlignment = Alignment.Center) {
        Icon(Ico.Lock, null, Modifier.size(34.dp), tint = Color.White)
    }
    Spacer(Modifier.height(24.dp))
    Text("Unlock your backup", fontSize = 26.sp, fontWeight = FontWeight.Bold, color = colors.foreground, textAlign = TextAlign.Center)
    Spacer(Modifier.height(6.dp))
    Text("Type the recovery key you saved.", fontSize = 15.sp, color = colors.muted, textAlign = TextAlign.Center)
    Spacer(Modifier.height(28.dp))
    RecoveryField(typed, onDone = onDone, onChange = onChange)
    problem?.let { Text(it, Modifier.padding(top = 12.dp), fontSize = 13.sp, lineHeight = 19.sp, color = colors.danger, textAlign = TextAlign.Center) }
    Spacer(Modifier.weight(1f))
}

/** The backup's icon in rings of the accent; while restoring, a ring around it fills and the rings breathe. */
@Composable
internal fun Hero(progress: Pair<Int, Int>?, icon: androidx.compose.ui.graphics.vector.ImageVector = Ico.History) {
    val breath = rememberInfiniteTransition(label = "breath")
    val scale by breath.animateFloat(1f, if (progress != null) 1.08f else 1f, infiniteRepeatable(tween(1100), RepeatMode.Reverse), label = "scale")
    Box(Modifier.size(168.dp), contentAlignment = Alignment.Center) {
        Box(Modifier.size(168.dp).scale(scale).clip(CircleShape).background(colors.accent.copy(alpha = 0.08f)))
        Box(Modifier.size(128.dp).clip(CircleShape).background(colors.accent.copy(alpha = 0.14f)))
        if (progress != null) {
            val (done, of) = progress
            if (of == 0) CircularProgressIndicator(Modifier.size(128.dp), color = colors.accent, strokeWidth = 3.dp, trackColor = Color.Transparent)
            else CircularProgressIndicator({ done.toFloat() / of }, Modifier.size(128.dp), color = colors.accent, strokeWidth = 3.dp, trackColor = Color.Transparent)
        }
        Box(Modifier.size(84.dp).clip(Squircle(26.dp)).background(colors.accentFill), contentAlignment = Alignment.Center) {
            Icon(icon, null, Modifier.size(40.dp), tint = Color.White)
        }
    }
}

@Composable
internal fun Fact(icon: androidx.compose.ui.graphics.vector.ImageVector, label: String, value: String) {
    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(36.dp).clip(Squircle(12.dp)).background(colors.chipOn), contentAlignment = Alignment.Center) {
            Icon(icon, null, Modifier.size(18.dp), tint = colors.chipOnInk)
        }
        Spacer(Modifier.width(14.dp))
        Column {
            Text(label, fontSize = 12.5.sp, color = colors.muted)
            Text(value, fontSize = 15.sp, fontWeight = FontWeight.Medium, color = colors.foreground)
        }
    }
}

@Composable
/** The screen's main button; [secondary] is its grey companion (Back, Cancel), the same size; [danger] for one that removes. */
internal fun BigButton(text: String, enabled: Boolean = true, secondary: Boolean = false, danger: Boolean = false, soft: Boolean = false, onClick: () -> Unit) {
    // Soft danger: red words on a faint red, for a sheet where a solid red block would shout.
    val softDanger = danger && soft && !secondary
    Box(
        Modifier.fillMaxWidth().height(56.dp).alpha(if (enabled) 1f else 0.4f).clip(Squircle(18.dp))
            .background(if (secondary) colors.field else if (softDanger) colors.danger.copy(alpha = 0.12f) else if (danger) colors.danger else colors.accentFill)
            .clickable(enabled = enabled, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) { Text(text, color = if (secondary) colors.foreground else if (softDanger) colors.danger else if (danger) colors.panel else Color.White, fontSize = 16.sp, fontWeight = FontWeight.SemiBold) }
}

/**
 * The recovery key as typed: kept as its 32 characters, shown in groups of four like the key itself, in big
 * monospaced type. No suggestions, so the keyboard neither changes what's typed nor learns the key.
 */
@Composable
private fun RecoveryField(value: String, onDone: () -> Unit, onChange: (String) -> Unit) {
    val focus = remember { androidx.compose.ui.focus.FocusRequester() }
    androidx.compose.runtime.LaunchedEffect(Unit) { focus.requestFocus() }
    val context = androidx.compose.ui.platform.LocalContext.current
    val clipboard = remember { context.getSystemService(android.content.ClipboardManager::class.java) }
    val toaster = LocalToaster.current
    /** Takes the key out of text pasted or copied (the key alone, or the whole message it was saved in), then clears it from the clipboard. */
    fun take(text: String): Boolean {
        val key = io.github.engineerdilnawaz.landrop.core.BackupLock.findKey(text) ?: return false
        onChange(key)
        runCatching { if (io.github.engineerdilnawaz.landrop.core.BackupLock.findKey(clipboard?.primaryClip?.getItemAt(0)?.coerceToText(context)?.toString().orEmpty()) == key) clipboard?.clearPrimaryClip() }
        return true
    }
    Box(Modifier.fillMaxWidth().clip(Squircle(18.dp)).background(colors.field).padding(horizontal = 16.dp, vertical = 16.dp), contentAlignment = Alignment.Center) {
        if (value.isEmpty()) Text(
            "XXXX XXXX XXXX XXXX\nXXXX XXXX XXXX XXXX", fontFamily = androidx.compose.ui.text.font.FontFamily.Monospace,
            fontSize = 18.sp, lineHeight = 28.sp, fontWeight = FontWeight.SemiBold, color = colors.muted.copy(alpha = 0.5f), textAlign = TextAlign.Center,
        )
        androidx.compose.foundation.text.BasicTextField(
            value, { if (!take(it)) onChange(io.github.engineerdilnawaz.landrop.core.BackupLock.normalize(it).take(32)) },
            Modifier.fillMaxWidth().focusRequester(focus),
            textStyle = androidx.compose.ui.text.TextStyle(
                fontFamily = androidx.compose.ui.text.font.FontFamily.Monospace, fontSize = 18.sp, lineHeight = 28.sp,
                fontWeight = FontWeight.SemiBold, color = colors.foreground, textAlign = TextAlign.Center,
            ),
            cursorBrush = androidx.compose.ui.graphics.SolidColor(colors.accent),
            visualTransformation = GroupsOfFour,
            keyboardOptions = androidx.compose.foundation.text.KeyboardOptions(
                capitalization = androidx.compose.ui.text.input.KeyboardCapitalization.Characters, autoCorrectEnabled = false,
                keyboardType = androidx.compose.ui.text.input.KeyboardType.Password, imeAction = androidx.compose.ui.text.input.ImeAction.Done,
            ),
            keyboardActions = androidx.compose.foundation.text.KeyboardActions(onDone = { onDone() }),
        )
    }
    // Something copied that may be the key: one tap pastes it (only what kind it is is looked at until then).
    if (value.isEmpty() && clipboard?.primaryClipDescription?.hasMimeType("text/*") == true) Row(
        Modifier.padding(top = 12.dp).clip(Pill).background(colors.chipOn).clickable {
            val text = runCatching { clipboard.primaryClip?.getItemAt(0)?.coerceToText(context)?.toString() }.getOrNull().orEmpty()
            if (!take(text)) toaster.show("What you copied isn't a recovery key", alert = true)
        }.padding(horizontal = 16.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(Ico.Clipboard, null, Modifier.size(18.dp), tint = colors.chipOnInk)
        Spacer(Modifier.width(8.dp))
        Text("Paste recovery key", fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = colors.chipOnInk)
    }
}

/** "ABCDEFGH" shown as "ABCD EFGH" (a new line after the fourth group), the cursor kept on the same character. */
private val GroupsOfFour = androidx.compose.ui.text.input.VisualTransformation { text ->
    val raw = text.text
    // Four groups a line, like the key as it was shown.
    val shown = raw.chunked(4).withIndex().joinToString("") { (i, g) -> (if (i == 0) "" else if (i == 4) "\n" else " ") + g }
    androidx.compose.ui.text.input.TransformedText(
        androidx.compose.ui.text.AnnotatedString(shown),
        object : androidx.compose.ui.text.input.OffsetMapping {
            override fun originalToTransformed(offset: Int) = if (offset == 0) 0 else offset + (offset - 1) / 4
            override fun transformedToOriginal(offset: Int) = (offset - offset / 5).coerceIn(0, raw.length)
        },
    )
}
