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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import io.github.engineerdilnawaz.landrop.core.Backup
import io.github.engineerdilnawaz.landrop.core.Node
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * The first start after a new install or Clear storage, when there's a backup in Documents/LANDrop: the user chooses.
 * Restore asks for All files access (Android's way back into that folder) if it's off, then reads the backup and starts
 * again with it. Start fresh lets the backup be replaced by the new chats, which also needs that switch. The system's
 * picker is offered only if the backup can't be found where it should be.
 */
@Composable
fun RestoreOffer(node: Node) {
    val pending = query(node, false) { node.store.setting("restore_offer") == "pending" }
    if (!pending) return
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var progress by remember { mutableStateOf<Pair<Int, Int>?>(null) }
    var problem by remember { mutableStateOf<String?>(null) }
    var notFound by remember { mutableStateOf(false) }
    // Which button sent the user to the switch: "restore" or "fresh".
    var asked by remember { mutableStateOf<String?>(null) }
    fun done() = node.save { store.setSetting("restore_offer", "done") }
    // Nothing to bring back: a new user never sees this.
    androidx.compose.runtime.LaunchedEffect(Unit) { if (!withContext(Dispatchers.IO) { Backup.exists() }) done() }
    fun run(restore: suspend () -> String?) {
        progress = 0 to 0
        problem = null
        scope.launch {
            val failed = withContext(Dispatchers.IO) { restore() }
            if (failed != null) {
                progress = null
                problem = failed
                notFound = failed == Backup.NOT_FOUND
                return@launch
            }
            // Starts again, so the restored chats open in place of this fresh start's.
            context.packageManager.getLaunchIntentForPackage(context.packageName)?.let {
                context.startActivity(it.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK))
            }
            Runtime.getRuntime().exit(0)
        }
    }
    fun fromHome() = run { Backup.restoreFromHome(context) { done, of -> progress = done to of } }
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocumentTree()) { tree ->
        if (tree != null) run { Backup.restoreFrom(context, tree) { done, of -> progress = done to of } }
    }
    fun fresh() = if (Backup.hasAccess()) done() else { asked = "fresh"; Backup.openAccess(context) }
    // Back from the switch. Restore goes on once it's on; Start fresh goes on either way (left off, Settings says the
    // backup is paused, since the old one can't be replaced).
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) {
        when (asked) {
            "restore" -> if (progress == null && Backup.hasAccess()) { asked = null; fromHome() }
            "fresh" -> { asked = null; done() }
        }
    }
    BackHandler {}
    val saved by androidx.compose.runtime.produceState<Pair<Long, Long>?>(null) { value = withContext(Dispatchers.IO) { Backup.saved() } }
    val now = progress
    // Over everything, and taps don't reach the app underneath.
    Box(Modifier.fillMaxSize().background(colors.panel).clickable(remember { MutableInteractionSource() }, indication = null) {}) {
        // A soft wash of the accent behind the top, fading into the page.
        Box(Modifier.fillMaxWidth().height(420.dp).background(Brush.verticalGradient(listOf(colors.accent.copy(alpha = 0.16f), Color.Transparent))))
        Column(
            Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding().padding(horizontal = 24.dp).padding(bottom = 16.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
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
                            !restoring -> "LANDrop found a backup of your chats on this phone."
                            of == 0 -> "Unpacking your chats and pairings…"
                            else -> "Restoring files: $done of $of"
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
                // Said before Android's own page, which can only call the switch "All files access".
                Row(Modifier.fillMaxWidth().padding(horizontal = 4.dp), verticalAlignment = Alignment.Top) {
                    Icon(Ico.Lock, null, Modifier.padding(top = 2.dp).size(16.dp), tint = colors.chipOnInk)
                    Spacer(Modifier.width(10.dp))
                    Text(
                        "Android will ask for \"All files access\". LANDrop uses it only to open its own backup in " +
                            "Documents/LANDrop, never your photos or other files.",
                        fontSize = 13.sp, lineHeight = 19.sp, color = colors.muted,
                    )
                }
                Spacer(Modifier.height(18.dp))
                BigButton(if (notFound) "Find my backup" else "Restore my chats") {
                    if (notFound) pick.launch(Backup.folder)
                    else if (Backup.hasAccess()) fromHome() else { asked = "restore"; Backup.openAccess(context) }
                }
                Spacer(Modifier.height(6.dp))
                Column(
                    Modifier.fillMaxWidth().clip(Squircle(16.dp)).clickable { fresh() }.padding(vertical = 10.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    Text("Start fresh", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = colors.chipOnInk)
                    Text("Your new chats replace this backup", fontSize = 12.5.sp, color = colors.muted)
                }
            }
        }
    }
}

/** The backup's icon in rings of the accent; while restoring, a ring around it fills and the rings breathe. */
@Composable
private fun Hero(progress: Pair<Int, Int>?) {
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
            Icon(Ico.History, null, Modifier.size(40.dp), tint = Color.White)
        }
    }
}

@Composable
private fun Fact(icon: androidx.compose.ui.graphics.vector.ImageVector, label: String, value: String) {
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
private fun BigButton(text: String, onClick: () -> Unit) {
    Box(
        Modifier.fillMaxWidth().height(56.dp).clip(Squircle(18.dp)).background(colors.accentFill).clickable(onClick = onClick),
        contentAlignment = Alignment.Center,
    ) { Text(text, color = Color.White, fontSize = 16.sp, fontWeight = FontWeight.SemiBold) }
}
