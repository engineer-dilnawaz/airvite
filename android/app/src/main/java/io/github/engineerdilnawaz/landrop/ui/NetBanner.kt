package io.github.engineerdilnawaz.landrop.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.animateContentSize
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
    val spring = spring<IntSize>(dampingRatio = Spring.DampingRatioMediumBouncy, stiffness = Spring.StiffnessMediumLow)
    AnimatedVisibility(
        visible,
        enter = expandVertically(spring, expandFrom = Alignment.Top) + fadeIn() + slideInVertically { -it / 2 },
        exit = shrinkVertically(shrinkTowards = Alignment.Top) + fadeOut() + slideOutVertically { -it / 2 },
    ) {
        Box(
            Modifier.fillMaxWidth().then(if (underStatusBar) Modifier.statusBarsPadding() else Modifier).padding(top = 6.dp, bottom = 4.dp),
            contentAlignment = Alignment.Center,
        ) {
            val fill by animateColorAsState(
                when (last) { NetShow.Back -> colors.accentFill; NetShow.Switching -> colors.bar; else -> colors.banner }, tween(350), label = "fill",
            )
            val ink by animateColorAsState(
                when (last) { NetShow.Back -> Color.White; NetShow.Switching -> colors.foreground; else -> colors.bannerInk }, tween(350), label = "ink",
            )
            Row(
                Modifier.clip(RoundedCornerShape(50)).background(fill).animateContentSize(spring(stiffness = Spring.StiffnessMediumLow))
                    .padding(start = 6.dp, end = 16.dp, top = 6.dp, bottom = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                AnimatedContent(
                    last, label = "net",
                    transitionSpec = { (slideInVertically { it } + fadeIn()) togetherWith (slideOutVertically { -it } + fadeOut()) },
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
    return visible.currentState || visible.targetState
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
