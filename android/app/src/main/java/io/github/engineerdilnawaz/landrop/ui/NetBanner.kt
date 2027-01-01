package io.github.engineerdilnawaz.landrop.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.SizeTransform
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.MutableTransitionState
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.windowInsetsTopHeight
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
import androidx.compose.ui.unit.IntSize
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.height
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.ui.graphics.StrokeCap
import io.github.engineerdilnawaz.landrop.core.Backup
import io.github.engineerdilnawaz.landrop.core.NetWatch.Net
import io.github.engineerdilnawaz.landrop.core.Node
import kotlinx.coroutines.delay

/** What the network strip says, if anything. */
enum class NetShow { Switching, NoWifi, Data, Back }

/** The strip for this moment: nothing on a local network, except a short "Back on Wi-Fi" after being off one. */
@Composable
fun netShow(node: Node): NetShow? {
    val net by node.net.state.collectAsStateWithLifecycle()
    var back by remember { mutableStateOf(false) }
    var before by remember { mutableStateOf(net) }
    LaunchedEffect(net) {
        val returned = net == Net.Local && before != Net.Local
        before = net
        back = returned
        if (returned) {
            delay(BACK_MS)
            back = false
        }
    }
    return when (net) {
        Net.Switching -> NetShow.Switching
        Net.None -> NetShow.NoWifi
        Net.Data -> NetShow.Data
        Net.Local -> if (back) NetShow.Back else null
    }
}

/**
 * A slim pill under the status bar while the network changes or is missing: the app underneath stays usable, chats
 * open and messages wait. It springs in, its words and icon slide from one state to the next, the warning's halo
 * breathes and the tick pops in. Returns whether it's on screen, sliding away included, so the screen under it
 * doesn't take the status bar's room back too soon.
 */
@Composable
fun NetBanner(show: NetShow?, underStatusBar: Boolean): Boolean {
    // Kept while it slides away, so the words don't vanish before the pill does.
    var last by remember { mutableStateOf(show ?: NetShow.Back) }
    if (show != null) last = show
    val visible = remember { MutableTransitionState(show != null) }
    visible.targetState = show != null
    val shown = visible.currentState || visible.targetState
    // The status bar's room stays put while the pill comes and goes; only the pill's own row grows and shrinks, so the
    // screen under it never slides beneath the status bar. Handed back to the screen in the same frame it's dropped.
    if (underStatusBar && shown) Spacer(Modifier.windowInsetsTopHeight(WindowInsets.statusBars))
    val size = tween<IntSize>(320, easing = FastOutSlowInEasing)
    AnimatedVisibility(
        visible,
        enter = expandVertically(size, expandFrom = Alignment.Top) + fadeIn(tween(320)),
        exit = shrinkVertically(size, shrinkTowards = Alignment.Top) + fadeOut(tween(220)),
    ) {
        Box(Modifier.fillMaxWidth().padding(top = 6.dp, bottom = 4.dp), contentAlignment = Alignment.Center) {
            val fill by animateColorAsState(
                when (last) { NetShow.Back -> colors.accentFill; NetShow.Switching -> colors.bar; else -> colors.banner }, tween(350), label = "fill",
            )
            val ink by animateColorAsState(
                when (last) { NetShow.Back -> Color.White; NetShow.Switching -> colors.foreground; else -> colors.bannerInk }, tween(350), label = "ink",
            )
            Row(
                Modifier.clip(RoundedCornerShape(50)).background(fill).padding(start = 6.dp, end = 16.dp, top = 6.dp, bottom = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                AnimatedContent(
                    last, label = "net",
                    // One smooth change of width between states, no overshoot.
                    transitionSpec = {
                        ((slideInVertically(tween(280)) { it } + fadeIn(tween(280))) togetherWith (slideOutVertically(tween(220)) { -it } + fadeOut(tween(180))))
                            .using(SizeTransform(clip = false) { _, _ -> tween(320, easing = FastOutSlowInEasing) })
                    },
                ) { state ->
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Mark(state, ink)
                        Spacer(Modifier.width(10.dp))
                        Text(
                            when (state) {
                                NetShow.Switching -> "Switching networks…"
                                NetShow.NoWifi -> "No Wi-Fi · messages will wait"
                                NetShow.Data -> "On mobile data · messages wait for Wi-Fi"
                                NetShow.Back -> "Back on Wi-Fi"
                            },
                            color = ink, fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold, maxLines = 1,
                        )
                    }
                }
            }
        }
    }
    return shown
}

/** The pill's icon in its round chip: a spinner, a breathing warning, or a tick that pops in. */
@Composable
private fun Mark(state: NetShow, ink: Color) {
    val breath = rememberInfiniteTransition(label = "breath")
    val halo by breath.animateFloat(0.14f, 0.30f, infiniteRepeatable(tween(1100), RepeatMode.Reverse), label = "halo")
    val pop = remember { Animatable(if (state == NetShow.Back) 0f else 1f) }
    LaunchedEffect(state) { if (state == NetShow.Back) pop.animateTo(1f, spring(dampingRatio = 0.45f, stiffness = Spring.StiffnessMedium)) }
    val warn = state == NetShow.NoWifi || state == NetShow.Data
    Box(
        Modifier.size(26.dp).clip(CircleShape).background(ink.copy(alpha = if (warn) halo else 0.16f)),
        contentAlignment = Alignment.Center,
    ) {
        when (state) {
            NetShow.Switching -> CircularProgressIndicator(Modifier.size(14.dp), color = colors.accent, strokeWidth = 2.dp)
            NetShow.Back -> Icon(Ico.Tick, null, Modifier.size(15.dp).scale(pop.value), tint = ink)
            NetShow.NoWifi -> Icon(Ico.Wifi, null, Modifier.size(15.dp), tint = ink)
            NetShow.Data -> Icon(Ico.Mobile, null, Modifier.size(15.dp), tint = ink)
        }
    }
}

private const val BACK_MS = 2_000L

/**
 * While the chats are backed up, a pill like the network's under it: how far, in words and a thin bar; then for a moment
 * "Chats backed up", or that it couldn't be. Returns whether it's on screen, as [NetBanner] does.
 */
@Composable
fun BackupBanner(underStatusBar: Boolean): Boolean {
    val state by Backup.progress.collectAsStateWithLifecycle()
    // An ended one shows for a moment after it ends, never on coming back to the app later.
    var recent by remember { mutableStateOf(false) }
    LaunchedEffect(state) {
        val ended = (state as? Backup.Progress.Done)?.at ?: (state as? Backup.Progress.Failed)?.at
        recent = ended != null && System.currentTimeMillis() - ended < ENDED_MS
        if (recent) {
            delay(ENDED_MS)
            recent = false
        }
    }
    val show = state.takeIf { it is Backup.Progress.Running || recent }
    // Kept while it slides away, so the words don't vanish before the pill does.
    var last by remember { mutableStateOf(show ?: Backup.Progress.Done(0)) }
    if (show != null) last = show
    val visible = remember { MutableTransitionState(show != null) }
    visible.targetState = show != null
    val shown = visible.currentState || visible.targetState
    if (underStatusBar && shown) Spacer(Modifier.windowInsetsTopHeight(WindowInsets.statusBars))
    val size = tween<IntSize>(320, easing = FastOutSlowInEasing)
    AnimatedVisibility(
        visible,
        enter = expandVertically(size, expandFrom = Alignment.Top) + fadeIn(tween(320)),
        exit = shrinkVertically(size, shrinkTowards = Alignment.Top) + fadeOut(tween(220)),
    ) {
        Box(Modifier.fillMaxWidth().padding(top = 6.dp, bottom = 4.dp), contentAlignment = Alignment.Center) {
            val now = last
            val fill by animateColorAsState(
                when (now) { is Backup.Progress.Done -> colors.accentFill; is Backup.Progress.Running -> colors.bar; else -> colors.banner }, tween(350), label = "fill",
            )
            val ink by animateColorAsState(
                when (now) { is Backup.Progress.Done -> Color.White; is Backup.Progress.Running -> colors.foreground; else -> colors.bannerInk }, tween(350), label = "ink",
            )
            val done by animateFloatAsState((now as? Backup.Progress.Running)?.done ?: 1f, tween(300), label = "done")
            Row(
                Modifier.clip(RoundedCornerShape(50)).background(fill).padding(start = 6.dp, end = 16.dp, top = 6.dp, bottom = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(Modifier.size(26.dp).clip(CircleShape).background(ink.copy(alpha = 0.16f)), contentAlignment = Alignment.Center) {
                    when (now) {
                        is Backup.Progress.Running -> CircularProgressIndicator(Modifier.size(14.dp), color = colors.accent, strokeWidth = 2.dp)
                        is Backup.Progress.Done -> Icon(Ico.Tick, null, Modifier.size(15.dp), tint = ink)
                        is Backup.Progress.Failed -> Icon(Ico.History, null, Modifier.size(15.dp), tint = ink)
                    }
                }
                Spacer(Modifier.width(10.dp))
                // As wide as its words, the bar under them; even digits, so the pill doesn't twitch as the number grows.
                Column(Modifier.width(IntrinsicSize.Max)) {
                    Text(
                        when (now) {
                            is Backup.Progress.Running -> "Backing up chats · ${(now.done * 100).toInt()}%"
                            is Backup.Progress.Done -> "Chats backed up"
                            is Backup.Progress.Failed -> "Couldn't back up · try again in Settings"
                        },
                        color = ink, fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold, maxLines = 1,
                        style = androidx.compose.ui.text.TextStyle(fontFeatureSettings = "tnum"),
                    )
                    if (now is Backup.Progress.Running) {
                        Spacer(Modifier.height(4.dp))
                        LinearProgressIndicator(
                            progress = { done }, Modifier.fillMaxWidth().height(3.dp),
                            color = colors.accent, trackColor = ink.copy(alpha = 0.15f), strokeCap = StrokeCap.Round, gapSize = 0.dp, drawStopIndicator = {},
                        )
                    }
                }
            }
        }
    }
    return shown
}

private const val ENDED_MS = 2_500L

/**
 * While this phone's storage is too full to take more, a pill like the network's: files wait and the chats keep
 * saving into the room kept free. A tap says what to do. Returns whether it's on screen, as [NetBanner] does.
 */
@Composable
fun StorageBanner(full: Boolean, underStatusBar: Boolean, onTap: () -> Unit): Boolean {
    val visible = remember { MutableTransitionState(full) }
    visible.targetState = full
    val shown = visible.currentState || visible.targetState
    if (underStatusBar && shown) Spacer(Modifier.windowInsetsTopHeight(WindowInsets.statusBars))
    val size = tween<IntSize>(320, easing = FastOutSlowInEasing)
    AnimatedVisibility(
        visible,
        enter = expandVertically(size, expandFrom = Alignment.Top) + fadeIn(tween(320)),
        exit = shrinkVertically(size, shrinkTowards = Alignment.Top) + fadeOut(tween(220)),
    ) {
        Box(Modifier.fillMaxWidth().padding(top = 6.dp, bottom = 4.dp), contentAlignment = Alignment.Center) {
            Row(
                Modifier.clip(RoundedCornerShape(50)).background(colors.banner).clickable(onClick = onTap)
                    .padding(start = 6.dp, end = 16.dp, top = 6.dp, bottom = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(Modifier.size(26.dp).clip(CircleShape).background(colors.bannerInk.copy(alpha = 0.16f)), contentAlignment = Alignment.Center) {
                    Icon(Ico.Storage, null, Modifier.size(15.dp), tint = colors.bannerInk)
                }
                Spacer(Modifier.width(10.dp))
                Text("Storage full · files wait for room", color = colors.bannerInk, fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold, maxLines = 1)
            }
        }
    }
    return shown
}
