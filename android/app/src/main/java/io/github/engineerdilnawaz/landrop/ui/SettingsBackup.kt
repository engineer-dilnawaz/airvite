package io.github.engineerdilnawaz.landrop.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.engineerdilnawaz.landrop.core.Backup
import io.github.engineerdilnawaz.landrop.core.BackupWork
import io.github.engineerdilnawaz.landrop.core.Node
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** The schedule's choices, as WhatsApp's: what it's saved as, its name, and what it means. */
private val schedules = listOf(
    Triple("off", "Off", "Only when you tap Back up"),
    Triple("daily", "Daily", null),
    Triple("weekly", "Weekly", null),
    Triple("monthly", "Monthly", null),
)

fun scheduleLabel(every: String) = schedules.firstOrNull { it.first == every }?.second ?: "Daily"

/**
 * Settings → Chat backup: when the last one was written and how big, Back up now, how often it's done by itself, and
 * the backup lock. While one is being written its progress shows here and in the pill over the app.
 */
@Composable
fun ChatBackupPage(node: Node, go: Go) {
    val context = LocalContext.current
    val state by Backup.progress.collectAsStateWithLifecycle()
    val running = state as? Backup.Progress.Running
    // Read again each time one ends, so the time and size are the new one's.
    val saved by produceState<Pair<Long, Long>?>(null, running == null) { value = withContext(Dispatchers.IO) { Backup.saved() } }
    val every = query(node, BackupWork.DEFAULT) { BackupWork.every(node.store) }
    val locked = query(node, false) { node.store.setting(Backup.LOCK) != null }
    // After Clear storage or a reinstall the old copy isn't this install's to replace until its folder is handed back.
    val blocked = query(node, false) { node.store.setting("backup_blocked") != null }
    val unblock = androidx.activity.compose.rememberLauncherForActivityResult(androidx.activity.result.contract.ActivityResultContracts.OpenDocumentTree()) { tree ->
        if (tree != null) node.scope.launch(Dispatchers.IO) { if (Backup.clearOld(context, tree)) Backup.write(context, node.store) }
    }
    if (blocked) Box(Modifier.padding(horizontal = 16.dp, vertical = 6.dp)) {
        ListGroup {
            ListRow(Ico.History, Color(0xFFDC2626), "Backup paused", "Tap, then Use this folder, so AirVite can keep your chats safe") { unblock.launch(Backup.folder) }
        }
    }

    Card {
        Column(Modifier.padding(horizontal = 20.dp, vertical = 16.dp)) {
            Text("Last backup", fontSize = 13.sp, color = colors.muted)
            Text(saved?.let { (at, size) -> "${shortTime(at)} · ${bytes(size)}" } ?: "Never", fontSize = 17.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground)
            Spacer(Modifier.height(8.dp))
            Text(
                "Your chats, profile photos and clipboard pictures, encrypted, in Documents on this phone, beside the chats' " +
                    "files. They're still there after Clear storage or reinstalling AirVite.",
                fontSize = 13.sp, lineHeight = 18.sp, color = colors.muted,
            )
        }
    }
    Box(Modifier.padding(horizontal = 16.dp, vertical = 10.dp)) {
        BigButton(running?.let { "Backing up… ${(it.done * 100).toInt()}%" } ?: "Back up", enabled = running == null) {
            node.scope.launch(Dispatchers.IO) { Backup.write(context, node.store) }
        }
    }

    SectionLabel("Back up automatically", Modifier.padding(start = 32.dp, top = 18.dp, bottom = 4.dp))
    Card {
        for ((id, label, hint) in schedules) RadioRow(label, hint, every == id) {
            node.save { store.setSetting(BackupWork.EVERY, id) }
            BackupWork.schedule(context, id, replace = true)
        }
    }
    Text(
        "At night, while the phone is charging.",
        Modifier.padding(horizontal = 32.dp, vertical = 4.dp), fontSize = 13.sp, color = colors.muted,
    )

    Spacer(Modifier.height(18.dp))
    Box(Modifier.padding(horizontal = 16.dp)) {
        ListGroup {
            ListRow(Ico.Lock, Color(0xFF059669), "Backup lock", if (locked) "Only your recovery key opens your backup" else "Lock your backup with a recovery key", if (locked) "On" else "Off") { go.settings("backup") }
        }
    }
}
