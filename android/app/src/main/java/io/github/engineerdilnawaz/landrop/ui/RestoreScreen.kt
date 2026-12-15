package io.github.engineerdilnawaz.landrop.ui

import android.content.Intent
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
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
import androidx.compose.material3.LinearProgressIndicator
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
 * The first start after a new install or Clear storage: an offer to bring back the chats kept in Documents/LANDrop.
 * Android lets the app back into that folder with All files access: Restore asks for that switch once, then finds the
 * backup by itself (straight away when the switch is already on, as it stays through Clear storage). Only when there's none there does it offer the system's picker, for a backup moved elsewhere.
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
    var asked by remember { mutableStateOf(false) }
    fun done() = node.save { store.setSetting("restore_offer", "done") }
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
    // Access kept through Clear storage, and a backup there: no question, it just comes back.
    androidx.compose.runtime.LaunchedEffect(Unit) { if (withContext(Dispatchers.IO) { Backup.found() }) fromHome() }
    // Back from the switch: on, and it restores straight away.
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) {
        if (asked && progress == null && Backup.hasAccess()) { asked = false; fromHome() }
    }
    BackHandler {}
    // Over everything, and taps don't reach the app underneath.
    Box(
        Modifier.fillMaxSize().background(colors.panel).clickable(remember { MutableInteractionSource() }, indication = null) {}
            .statusBarsPadding().navigationBarsPadding().padding(32.dp),
    ) {
        Column(Modifier.align(Alignment.Center).fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
            Box(Modifier.size(72.dp).clip(Squircle(22.dp)).background(colors.chipOn), contentAlignment = Alignment.Center) {
                Icon(Ico.History, null, Modifier.size(36.dp), tint = colors.chipOnInk)
            }
            Spacer(Modifier.height(20.dp))
            Text("Restore your chats?", fontSize = 22.sp, fontWeight = FontWeight.Bold, color = colors.foreground)
            Spacer(Modifier.height(10.dp))
            Text(
                "If you've used LANDrop on this phone before, your chats, pairings and files are kept in Documents/LANDrop. " +
                    "Tap Restore and turn on All files access: LANDrop finds them and brings them back.",
                fontSize = 14.5.sp, lineHeight = 21.sp, color = colors.muted, textAlign = TextAlign.Center,
            )
            problem?.let {
                Spacer(Modifier.height(14.dp))
                Text(it, fontSize = 14.sp, lineHeight = 20.sp, color = colors.danger, textAlign = TextAlign.Center)
            }
            Spacer(Modifier.height(28.dp))
            val now = progress
            if (now != null) {
                val (done, of) = now
                Text(if (of == 0) "Restoring your chats…" else "Restoring files: $done of $of", fontSize = 14.sp, color = colors.foreground)
                Spacer(Modifier.height(10.dp))
                if (of == 0) LinearProgressIndicator(Modifier.fillMaxWidth(), color = colors.accent, trackColor = colors.field)
                else LinearProgressIndicator({ done.toFloat() / of }, Modifier.fillMaxWidth(), color = colors.accent, trackColor = colors.field)
            } else {
                if (notFound) FilledAction("Pick the folder", Modifier.fillMaxWidth()) { pick.launch(Backup.folder) }
                else FilledAction("Restore", Modifier.fillMaxWidth()) {
                    if (Backup.hasAccess()) fromHome() else { asked = true; Backup.openAccess(context) }
                }
                Spacer(Modifier.height(8.dp))
                TextAction("Skip, start fresh") { done() }
            }
        }
    }
}
