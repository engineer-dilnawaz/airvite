package io.github.engineerdilnawaz.landrop.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.alpha
import kotlinx.coroutines.launch
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.github.engineerdilnawaz.landrop.core.AutoShare
import io.github.engineerdilnawaz.landrop.core.clearCopied
import io.github.engineerdilnawaz.landrop.core.clipboardSettings
import io.github.engineerdilnawaz.landrop.core.setClipboardSettings
import io.github.engineerdilnawaz.landrop.core.copied
import io.github.engineerdilnawaz.landrop.core.ClipboardSettings
import io.github.engineerdilnawaz.landrop.core.KEEP_DAYS
import io.github.engineerdilnawaz.landrop.core.KEEP_ITEMS
import io.github.engineerdilnawaz.landrop.core.MAX_WORDS
import io.github.engineerdilnawaz.landrop.core.MAX_WORD_LENGTH

/** Each "share automatically" choice in plain words, with an example, as on the laptops. */
private val rules: List<Triple<String, String, String>> = listOf(
    Triple("links", "Web links", "https://example.com"),
    Triple("emails", "Email addresses", "name@example.com"),
    Triple("phones", "Phone numbers", "+92 300 1234567"),
    Triple("colors", "Colour codes", "#3BB87F"),
)

private fun AutoShare.on(id: String) = when (id) { "links" -> links; "emails" -> emails; "phones" -> phones; else -> colors }
private fun AutoShare.flip(id: String) = when (id) {
    "links" -> copy(links = !links); "emails" -> copy(emails = !emails); "phones" -> copy(phones = !phones); else -> copy(colors = !colors)
}

/**
 * Clipboard settings, a page of its own (from Settings, or the cog on the Clipboard tab), the laptops' own choices:
 * keep a history, and for how long; what to share automatically; and clearing it all. Everything shows at once and
 * applies at once.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun ClipboardSettingsPage(node: io.github.engineerdilnawaz.landrop.core.Node) {
    val context = androidx.compose.ui.platform.LocalContext.current
    val toaster = LocalToaster.current
    val settings = query(node, ClipboardSettings()) { node.store.clipboardSettings() }
    val entries = query(node, 0) { node.store.copied().size }
    val dir = remember { io.github.engineerdilnawaz.landrop.core.copiedDir(context) }
    fun onChange(next: ClipboardSettings) { node.scope.launch(kotlinx.coroutines.Dispatchers.IO) { node.store.setClipboardSettings(next, dir) } }
    var confirming by remember { mutableStateOf(false) }
    val share = settings.autoShare
    // With no history kept, the rest doesn't apply: dimmed, and left alone.
    val rest = if (settings.on) 1f else 0.4f

    PageSection("History") {
        SwitchRow("Keep a history", "Text and pictures you copy, on this phone only. Passwords are skipped.", settings.on) { onChange(settings.copy(on = it)) }
        Column(Modifier.alpha(rest).padding(horizontal = 16.dp, vertical = 8.dp)) {
            Text("How long to keep it", fontSize = 15.sp, fontWeight = FontWeight.Medium, color = colors.foreground)
            Text(if (settings.keepBy == "days") "Entries older than this are removed on their own." else "Older entries drop off first.", fontSize = 13.sp, color = colors.muted)
            Spacer(Modifier.height(10.dp))
            Segmented(listOf("days" to "By days", "count" to "By count"), settings.keepBy) { if (settings.on) onChange(settings.copy(keepBy = it)) }
            Spacer(Modifier.height(10.dp))
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                if (settings.keepBy == "days") for (d in KEEP_DAYS) FilterChip("$d days", settings.keepDays == d) { if (settings.on) onChange(settings.copy(keepDays = d)) }
                else for (n in KEEP_ITEMS) FilterChip("%,d entries".format(n), settings.keepItems == n) { if (settings.on) onChange(settings.copy(keepItems = n)) }
            }
        }
    }

    PageSection("Share with paired devices automatically", "Goes to every paired device as soon as it’s copied. Only whole copies count, not text that mentions one.", Modifier.alpha(rest)) {
        for ((id, label, example) in rules) {
            SwitchRow(label, example, share.on(id), enabled = settings.on) { onChange(settings.copy(autoShare = share.flip(id))) }
        }
        Column(Modifier.padding(horizontal = 16.dp, vertical = 8.dp)) {
            Text("Text with these words", fontSize = 15.sp, fontWeight = FontWeight.Medium, color = colors.foreground)
            Text("Whole words, any case. “invoice” matches “Invoice #42”.", fontSize = 13.sp, color = colors.muted)
            Spacer(Modifier.height(10.dp))
            var word by remember { mutableStateOf("") }
            fun add() {
                val w = word.trim().take(MAX_WORD_LENGTH)
                if (settings.on && w.isNotEmpty() && share.words.none { it.equals(w, ignoreCase = true) } && share.words.size < MAX_WORDS) {
                    onChange(settings.copy(autoShare = share.copy(words = share.words + w)))
                }
                word = ""
            }
            if (share.words.size < MAX_WORDS) SettingsField(
                word, { word = it.take(MAX_WORD_LENGTH) }, "Add a word or phrase",
                keyboard = KeyboardOptions(imeAction = ImeAction.Done), onDone = ::add,
            )
            if (share.words.isNotEmpty()) FlowRow(Modifier.padding(top = 10.dp), horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                for (w in share.words) Row(
                    Modifier.clip(Squircle(10.dp)).background(colors.chipOn)
                        .clickable(onClickLabel = "Remove $w") { onChange(settings.copy(autoShare = share.copy(words = share.words - w))) }
                        .padding(start = 10.dp, end = 6.dp, top = 6.dp, bottom = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(w, fontSize = 13.sp, fontWeight = FontWeight.Medium, color = colors.chipOnInk, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Spacer(Modifier.width(4.dp))
                    Icon(Ico.Close, null, Modifier.size(14.dp), tint = colors.chipOnInk)
                }
            }
        }
    }

    // Set apart at the end, in red, asking first.
    Row(
        Modifier.padding(start = 16.dp, end = 16.dp, top = 20.dp).fillMaxWidth().clip(Squircle(22.dp)).background(colors.bar)
            .clickable(enabled = entries > 0) { confirming = true }.padding(horizontal = 16.dp, vertical = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(Ico.Trash, null, Modifier.size(22.dp), tint = colors.danger.copy(alpha = if (entries > 0) 1f else 0.4f))
        Spacer(Modifier.width(14.dp))
        Column {
            Text("Clear history", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = colors.danger.copy(alpha = if (entries > 0) 1f else 0.4f))
            Text(if (entries > 0) "Removes all ${"%,d".format(entries)} entries from this phone" else "Nothing copied yet", fontSize = 13.sp, color = colors.muted)
        }
    }

    if (confirming) Sheet(
        { confirming = false }, title = "Clear all ${"%,d".format(entries)} entries?",
        subtitle = "Everything copied on this phone is removed from the history. What you already shared stays shared. This can’t be undone.",
    ) {
        SheetButtons("Clear history", danger = true, onCancel = { confirming = false }) {
            confirming = false
            node.scope.launch(kotlinx.coroutines.Dispatchers.IO) { node.store.clearCopied(dir) }
            toaster.show("Cleared")
        }
    }
}

/** A titled section of a settings page, its rows on one rounded panel. */
@Composable
internal fun PageSection(title: String, hint: String? = null, modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    Column(modifier.padding(start = 16.dp, end = 16.dp, top = 16.dp)) {
        Text(title.uppercase(), Modifier.padding(start = 8.dp, bottom = 4.dp), fontSize = 12.sp, fontWeight = FontWeight.SemiBold, letterSpacing = 0.8.sp, color = colors.muted)
        if (hint != null) Text(hint, Modifier.padding(start = 8.dp, end = 8.dp, bottom = 8.dp), fontSize = 13.sp, lineHeight = 18.sp, color = colors.muted)
        Column(Modifier.fillMaxWidth().clip(Squircle(22.dp)).background(colors.bar).padding(vertical = 6.dp)) { content() }
    }
}
