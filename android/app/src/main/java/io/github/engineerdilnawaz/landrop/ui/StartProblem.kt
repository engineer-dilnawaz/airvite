package io.github.engineerdilnawaz.landrop.ui

import android.content.Intent
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.github.engineerdilnawaz.landrop.core.Space

/**
 * In place of the app when its chats couldn't be opened at start: what happened, that nothing was deleted, and what to
 * do, with Try again (the app starts over) rather than a crash each time it opens.
 */
@Composable
fun StartProblem(problem: Throwable) {
    val context = LocalContext.current
    val full = Space.isFull(problem)
    Column(
        Modifier.fillMaxSize().background(colors.panel).statusBarsPadding().windowInsetsPadding(WindowInsets.navigationBars)
            .padding(horizontal = 24.dp).padding(bottom = 16.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Spacer(Modifier.weight(1f))
        Icon(if (full) Ico.Storage else Ico.Danger, null, Modifier.size(44.dp), tint = colors.danger)
        Spacer(Modifier.height(20.dp))
        Text(
            if (full) "This phone's storage is full" else "AirVite can't open your chats",
            fontSize = 22.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground, textAlign = TextAlign.Center,
        )
        Spacer(Modifier.height(10.dp))
        Text(
            if (full) "AirVite needs a little free space to open your chats. Nothing has been deleted. Free up some space, then try again."
            else "Something on this phone stopped AirVite opening them. Nothing has been deleted. Try again, or restart your phone if it keeps happening.",
            fontSize = 15.sp, color = colors.muted, textAlign = TextAlign.Center,
        )
        Spacer(Modifier.weight(1f))
        Box(Modifier.fillMaxWidth()) {
            Column {
                BigButton("Try again") {
                    context.packageManager.getLaunchIntentForPackage(context.packageName)?.let {
                        context.startActivity(it.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK))
                    }
                    Runtime.getRuntime().exit(0)
                }
                if (full) {
                    Spacer(Modifier.height(10.dp))
                    BigButton("Open storage settings", secondary = true) {
                        runCatching { context.startActivity(Intent(android.provider.Settings.ACTION_INTERNAL_STORAGE_SETTINGS)) }
                    }
                }
            }
        }
    }
}
