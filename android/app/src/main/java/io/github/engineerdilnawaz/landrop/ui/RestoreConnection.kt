package io.github.engineerdilnawaz.landrop.ui

import android.content.Intent
import android.provider.Settings
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.github.engineerdilnawaz.landrop.core.Blocker
import io.github.engineerdilnawaz.landrop.core.Node
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * Restore connection, from Devices or a chat whose device is offline: what's likely in the way (a VPN, no Wi-Fi,
 * another network than the device's) is asked to be fixed first in a sheet, with Open settings and Restore anyway;
 * with nothing in the way it starts at once. Its result is said in the one Toast. Returns how to start it: with a
 * paired device's id, or null for all of them.
 */
@Composable
fun rememberRestore(node: Node): (String?) -> Unit {
    val toaster = LocalToaster.current
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var asking by remember { mutableStateOf<Pair<String?, List<Blocker>>?>(null) }

    fun run(only: String?) {
        scope.launch {
            toaster.show("Restoring connection…")
            val where = only?.let { "chat with ${node.store.byId(it)?.name}" } ?: "Devices"
            val result = node.restoreConnection(only, where) ?: return@launch toaster.show("Already restoring the connection")
            val name = only?.let { node.store.byId(it)?.name }
            toaster.show(
                when {
                    result.still.isEmpty() && result.back.isEmpty() -> "Connection restored"
                    result.still.isEmpty() -> "Back in touch with ${name ?: names(result.back)}"
                    else -> "Still can't reach ${name ?: names(result.still.map { it.first })} — is it on this Wi-Fi?"
                },
                alert = result.still.isNotEmpty(),
            )
        }
    }

    asking?.let { (only, found) ->
        Sheet({ asking = null }, "Fix this first?", "Restoring may not help while this is so.") {
            Column(Modifier.padding(horizontal = 24.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                for (b in found) {
                    Text(b.text, color = colors.foreground, fontSize = 15.sp)
                    settingsFor(b.kind)?.let { action ->
                        TextAction("Open settings", Modifier.padding(bottom = 4.dp)) {
                            runCatching { context.startActivity(Intent(action).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
                                .onFailure { runCatching { context.startActivity(Intent(Settings.ACTION_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) } }
                        }
                    }
                }
                BigButton("Restore anyway") { asking = null; run(only) }
                BigButton("Cancel", secondary = true) { asking = null }
            }
        }
    }

    return remember(node) {
        { only: String? ->
            if (node.restoreRunning.value) toaster.show("Already restoring the connection")
            else scope.launch {
                val found = withContext(Dispatchers.IO) { runCatching { node.restoreBlockers(only) }.getOrDefault(emptyList()) }
                if (found.isEmpty()) run(only)
                else {
                    io.github.engineerdilnawaz.landrop.core.journal("restore: blockers shown: ${found.joinToString("; ") { it.kind.name }}")
                    asking = only to found
                }
            }
        }
    }
}

private fun names(list: List<String>) = when (list.size) {
    0 -> "everyone"
    1 -> list[0]
    else -> "${list[0]} and ${list.size - 1} more"
}

private fun settingsFor(kind: Blocker.Kind): String? = when (kind) {
    Blocker.Kind.Vpn -> Settings.ACTION_VPN_SETTINGS
    Blocker.Kind.NotOnWifi, Blocker.Kind.NoAddress, Blocker.Kind.DifferentNetworks -> Settings.ACTION_WIFI_SETTINGS
}
