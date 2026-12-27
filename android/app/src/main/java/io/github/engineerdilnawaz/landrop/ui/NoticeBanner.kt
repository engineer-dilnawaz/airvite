package io.github.engineerdilnawaz.landrop.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.pager.VerticalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.util.lerp
import androidx.compose.ui.zIndex

/**
 * Something a chat wants you to see under its header: a small label (`title`), one line (`body`), and what a tap does.
 * `progress` draws a thin bar under it; `onClose` adds a dismiss button. `urgent`: it has to be answered, so while the
 * bar is folded its dome keeps stirring until it's opened.
 */
class Notice(
    val key: String,
    val icon: ImageVector,
    val title: String,
    val body: String,
    val progress: Float? = null,
    val urgent: Boolean = false,
    val onClose: (() -> Unit)? = null,
    val onAction: () -> Unit,
)

/**
 * The bar under a chat's header, as the pinned message always was. With more than one notice it's a carousel: swipe up
 * or down for the next, one at a time, and a slim track at the left shows which one of how many you're on. Swiped up
 * past the last one, or left alone for 10 s, it folds away to a small chevron under the header; a new notice
 * stirs the chevron rather than bringing it out.
 */
@Composable
fun NoticeBanner(notices: List<Notice>, below: (@Composable () -> Unit)? = null) {
    // The last ones shown, so the bar can fold away showing what it was rather than going blank.
    var shown by remember { mutableStateOf(notices) }
    if (notices.isNotEmpty()) shown = notices
    // [below] (the Lounge's Wi-Fi pill) folds with the notices as one block, and coming up counts as something new.
    val more = below != null
    val keys = remember(notices, more) { notices.mapTo(HashSet()) { it.key }.apply { if (more) add("below") } }
    // Counts the times something new came: only that brings the bar out again, not one going away.
    val before = remember { arrayOf<Set<String>>(emptySet()) }
    val arrivals = remember { IntArray(1) }
    if (keys.any { it !in before[0] }) arrivals[0]++
    before[0] = keys
    // Over the messages below, so its chevron, which takes no room, draws and takes taps above them.
    AnimatedVisibility(notices.isNotEmpty() || more, Modifier.zIndex(1f), enter = expandVertically() + fadeIn(), exit = shrinkVertically() + fadeOut()) {
        val pager = rememberPagerState { shown.size }
        // Folded until it's opened: a chat opens with only the dome showing.
        Foldable(FoldEdge.Top, show = "Show notice", key = arrivals[0], attention = notices.any { it.urgent }, state = rememberFoldState(Fold.Away)) {
            Column {
                // While it closes with nothing left, it keeps showing what it was.
                if (notices.isNotEmpty() || !more) Row(Modifier.fillMaxWidth().height(60.dp).background(colors.panel), verticalAlignment = Alignment.CenterVertically) {
                    Track(shown.size, pager.currentPage + pager.currentPageOffsetFraction)
                    VerticalPager(pager, Modifier.weight(1f).fillMaxHeight(), key = { shown[it].key }) { i ->
                        Line(shown[i])
                    }
                }
                below?.invoke()
            }
        }
    }
}

/** Which of how many (notices, or the cards stacked on the message box): a segment each down the left edge, the
 * current one in the accent. */
@Composable
internal fun Track(count: Int, at: Float) {
    Column(
        Modifier.padding(start = 12.dp).width(3.dp).height(40.dp),
        verticalArrangement = Arrangement.spacedBy(3.dp),
    ) {
        repeat(count) { i ->
            val on by animateFloatAsState(if (kotlin.math.abs(at - i) < 0.5f) 1f else 0f, label = "track")
            Box(
                Modifier.weight(1f).fillMaxWidth().clip(Pill)
                    .background(androidx.compose.ui.graphics.lerp(colors.muted.copy(alpha = 0.25f), colors.accentFill, on)),
            )
        }
    }
}

@Composable
private fun Line(n: Notice) {
    Box(Modifier.fillMaxWidth().fillMaxHeight().clickable(onClick = n.onAction)) {
        Row(Modifier.fillMaxHeight().padding(start = 10.dp, end = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            IconTile(n.icon, background = colors.chipOn, tint = colors.chipOnInk, size = 34)
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f).padding(end = if (n.onClose == null) 12.dp else 0.dp)) {
                Text(n.title, fontSize = 12.sp, fontWeight = FontWeight.Medium, color = colors.accent, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(n.body, fontSize = 14.sp, color = colors.foreground, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            n.onClose?.let { close -> IconButton(onClick = close) { Icon(Ico.Close, "Dismiss", tint = colors.muted) } }
        }
        n.progress?.let { p ->
            val f by animateFloatAsState(p.coerceIn(0f, 1f), label = "progress")
            Box(Modifier.align(Alignment.BottomStart).fillMaxWidth(f).height(2.dp).background(colors.accentFill))
        }
    }
}
