package io.github.engineerdilnawaz.landrop.ui

import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.ui.draw.rotate
import android.os.Build
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.KeyboardOptions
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
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.github.engineerdilnawaz.landrop.BuildConfig
import io.github.engineerdilnawaz.landrop.core.Feedback
import io.github.engineerdilnawaz.landrop.core.FeedbackDevice
import io.github.engineerdilnawaz.landrop.core.sendFeedback
import java.util.Locale
import kotlinx.coroutines.launch

// What each choice is called on the dashboard, beside the words shown here.
private val parts = mapOf(
    "Joining or pairing" to "joining", "Sending files" to "sending", "Chat and messages" to "chat",
    "Clipboard" to "clipboard", "Installing or updating" to "install", "Something else" to "other",
)
private val problems = mapOf(
    "Won't connect" to "wont-connect", "Too slow" to "slow", "Froze or crashed" to "froze",
    "File didn't arrive" to "failed", "Confusing" to "confusing", "Looks wrong" to "looks-wrong",
)
private val often = mapOf("Every time" to "always", "Sometimes" to "sometimes", "Just once" to "once")

/**
 * Send feedback, as its own screen: what kind, which part, what happened and a few words, all in the app's own quiet
 * style. The form makes room for the keyboard; the Send button stays put at the foot and the keyboard covers it while
 * you type. Only your choices, your words and this phone's details are sent, never chats or files.
 */
@Composable
fun FeedbackScreen(go: Go) {
    val toaster = LocalToaster.current
    var kind by remember { mutableStateOf("problem") }
    var part by remember { mutableStateOf<String?>(null) }
    var tags by remember { mutableStateOf(setOf<String>()) }
    var howOften by remember { mutableStateOf<String?>(null) }
    var words by remember { mutableStateOf("") }
    var email by remember { mutableStateOf("") }
    var details by remember { mutableStateOf(false) }
    var picking by remember { mutableStateOf<String?>(null) }
    var sent by remember { mutableStateOf(false) }
    var sending by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val screen = LocalContext.current.resources.displayMetrics.run { "${widthPixels}x$heightPixels" }
    // Tapping a choice, a tab or the details while typing puts the keyboard away first, so the sheet or change
    // shows on a settled screen rather than under a keyboard on its way down.
    val focus = LocalFocusManager.current
    fun pick(what: String) { focus.clearFocus(); picking = what }
    val ready = words.trim().length >= 3 || (kind == "problem" && tags.isNotEmpty())

    fun send() {
        val feedback = Feedback(
            kind = kind,
            area = part?.let(parts::get),
            frequency = howOften?.takeIf { kind == "problem" }?.let(often::get),
            tags = tags.takeIf { kind == "problem" && it.isNotEmpty() }?.mapNotNull(problems::get),
            message = words.trim().ifEmpty { null },
            email = email.ifEmpty { null },
            device = FeedbackDevice(
                device = "${Build.MANUFACTURER} ${Build.MODEL}".take(40),
                os = "Android ${Build.VERSION.RELEASE}".take(40),
                screen = screen.take(16),
                language = Locale.getDefault().toLanguageTag().take(16),
            ),
            version = BuildConfig.VERSION_NAME,
            source = "app",
            platform = "android",
            test = if (BuildConfig.TEST_APP) true else null,
        )
        sending = true
        scope.launch {
            val problem = sendFeedback(feedback)
            sending = false
            if (problem == null) sent = true else toaster.show(problem, alert = true)
        }
    }

    Column(Modifier.fillMaxSize().background(colors.panel)) {
        Header("Send feedback", back = { go.back() })
        if (sent) {
            Column(Modifier.fillMaxWidth().padding(horizontal = 32.dp, vertical = 56.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                Box(Modifier.size(88.dp).clip(CircleShape).background(colors.chipOn), contentAlignment = Alignment.Center) {
                    Icon(Ico.Tick, null, Modifier.size(42.dp), tint = colors.chipOnInk)
                }
                Spacer(Modifier.height(20.dp))
                Text("Thank you", fontSize = 20.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground)
                Spacer(Modifier.height(6.dp))
                Text("It reached the developer, who reads every one.", fontSize = 14.sp, color = colors.muted, textAlign = TextAlign.Center)
                Spacer(Modifier.height(20.dp))
                FilledAction("Send another") {
                    kind = "problem"; part = null; tags = emptySet(); howOften = null; words = ""; email = ""; sent = false
                }
            }
            return@Column
        }
        Box(Modifier.weight(1f)) {
            // imePadding before the scroll: the visible part shrinks above the keyboard, so a field you tap scrolls into view.
            Column(Modifier.fillMaxSize().imePadding().verticalScroll(rememberScrollState())) {
                Segmented(
                    listOf("problem" to "Problem", "idea" to "Idea", "other" to "Something else"), kind,
                    Modifier.padding(start = 16.dp, end = 16.dp, top = 4.dp),
                ) { focus.clearFocus(); kind = it }

                // The choices as rows; each opens a sheet to pick from. Only the words are typed here.
                GroupLabel("Details")
                Card {
                    PickRow("Which part?", part, "Choose one") { pick("part") }
                    if (kind == "problem") {
                        InfoDivider()
                        PickRow("What happened?", tags.takeIf { it.isNotEmpty() }?.let { if (it.size == 1) it.first() else "${it.size.grouped()} picked" }, "Pick all that fit") { pick("happened") }
                        InfoDivider()
                        PickRow("How often?", howOften, "Choose one") { pick("often") }
                    }
                }

                GroupLabel("Tell us more")
                SettingsField(
                    words, { words = it },
                    when (kind) { "problem" -> "What were you trying to do?"; "idea" -> "What would make AirVite better for you?"; else -> "Anything you like" },
                    Modifier.padding(horizontal = 16.dp), max = 2000, singleLine = false, minHeight = 120.dp,
                )
                Spacer(Modifier.height(10.dp))
                SettingsField(
                    email, { email = it.trim() }, "Email, only if you'd like a reply", Modifier.padding(horizontal = 16.dp),
                    keyboard = KeyboardOptions(keyboardType = KeyboardType.Email),
                )

                // What never goes with it, then exactly what does: this phone's details, folded until you look.
                Row(Modifier.fillMaxWidth().padding(start = 20.dp, end = 20.dp, top = 18.dp, bottom = 4.dp), verticalAlignment = Alignment.Top) {
                    Icon(Ico.Lock, null, Modifier.padding(top = 1.dp).size(16.dp), tint = colors.muted)
                    Spacer(Modifier.width(10.dp))
                    Text(
                        "Never your chats or files. Only your choices, your words and this phone's details.",
                        fontSize = 13.sp, lineHeight = 18.sp, color = colors.muted,
                    )
                }
                Card {
                    val turn by animateFloatAsState(if (details) 180f else 0f, label = "details")
                    Row(
                        Modifier.fillMaxWidth().clickable { focus.clearFocus(); details = !details }.padding(horizontal = 18.dp, vertical = 14.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Icon(Ico.Mobile, null, Modifier.size(20.dp), tint = colors.muted)
                        Spacer(Modifier.width(12.dp))
                        Text("Phone details", Modifier.weight(1f), fontSize = 16.sp, color = colors.foreground)
                        Text(if (details) "Hide" else "Show", fontSize = 14.sp, color = colors.muted)
                        Spacer(Modifier.width(6.dp))
                        Icon(Ico.ArrowDown, null, Modifier.size(18.dp).rotate(turn), tint = colors.muted)
                    }
                    AnimatedVisibility(details) {
                        Column {
                            InfoDivider()
                            InfoRow("App", "AirVite ${BuildConfig.VERSION_NAME} (${BuildConfig.VERSION_CODE})")
                            InfoDivider()
                            InfoRow("Device", "${Build.MANUFACTURER} ${Build.MODEL}")
                            InfoDivider()
                            InfoRow("Android", "${Build.VERSION.RELEASE} (API ${Build.VERSION.SDK_INT})")
                            InfoDivider()
                            InfoRow("Screen", screen)
                            InfoDivider()
                            InfoRow("Language", Locale.getDefault().toLanguageTag())
                        }
                    }
                }
                // Room so the last line scrolls clear of the Send button floating over the form.
                Spacer(Modifier.navigationBarsPadding().height(110.dp))
            }

            // Send, at the foot over a fade of the page; solid even when it can't be pressed yet.
            Column(
                Modifier.align(Alignment.BottomCenter).fillMaxWidth()
                    .background(Brush.verticalGradient(0f to colors.panel.copy(alpha = 0f), 0.3f to colors.panel))
                    .padding(horizontal = 16.dp).padding(top = 24.dp).navigationBarsPadding().padding(bottom = 10.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                Box(
                    Modifier.fillMaxWidth().height(54.dp).clip(Pill)
                        .background(if (ready) colors.accentFill else lerp(colors.panel, colors.accentFill, 0.4f))
                        .clickable(enabled = ready && !sending) { send() },
                    contentAlignment = Alignment.Center,
                ) { Text(if (sending) "Sending…" else "Send", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = Color.White) }
                Text(
                    if (ready) "It goes straight to the developer." else if (kind == "problem") "Pick what happened, or write a few words." else "Write a few words to send.",
                    Modifier.padding(top = 8.dp), fontSize = 12.5.sp, color = colors.muted,
                )
            }
        }
    }
    when (picking) {
        "part" -> ChoiceSheet("Which part?", parts.keys.toList(), part, { picking = null }) { part = it; picking = null }
        "often" -> ChoiceSheet("How often?", often.keys.toList(), howOften, { picking = null }) { howOften = it; picking = null }
        "happened" -> Sheet(onDismiss = { picking = null }, title = "What happened?", subtitle = "Pick all that fit.") {
            for (t in problems.keys) {
                val on = t in tags
                Row(
                    Modifier.fillMaxWidth().clickable { tags = if (on) tags - t else tags + t }.padding(horizontal = 24.dp, vertical = 14.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(t, Modifier.weight(1f), fontSize = 16.sp, color = colors.foreground)
                    PickMark(on)
                }
            }
            Box(
                Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 12.dp).height(50.dp).clip(Pill).background(colors.accentFill).clickable { picking = null },
                contentAlignment = Alignment.Center,
            ) { Text(if (tags.isEmpty()) "Done" else "Done · ${tags.size.grouped()}", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = Color.White) }
        }
    }
}

/** A choice on the form: its name, what's picked (or a muted prompt), and an arrow to the sheet that picks it. */
@Composable
private fun PickRow(title: String, value: String?, prompt: String, onClick: () -> Unit) {
    Row(Modifier.fillMaxWidth().clickable(onClick = onClick).padding(horizontal = 18.dp, vertical = 16.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(title, fontSize = 16.sp, color = colors.foreground)
        Spacer(Modifier.width(12.dp))
        Text(
            value ?: prompt, Modifier.weight(1f), fontSize = 15.sp, color = if (value != null) colors.chipOnInk else colors.muted,
            fontWeight = if (value != null) FontWeight.Medium else FontWeight.Normal,
            maxLines = 1, overflow = TextOverflow.Ellipsis, textAlign = TextAlign.End,
        )
        Spacer(Modifier.width(6.dp))
        Icon(Ico.ArrowRight, null, Modifier.size(18.dp), tint = colors.muted)
    }
}

/** Pick one: tap a choice to take it and close; tap the picked one to clear it. */
@Composable
private fun ChoiceSheet(title: String, choices: List<String>, picked: String?, onDismiss: () -> Unit, onPick: (String?) -> Unit) {
    Sheet(onDismiss = onDismiss, title = title) {
        for (c in choices) {
            Row(
                Modifier.fillMaxWidth().clickable { onPick(if (c == picked) null else c) }.padding(horizontal = 24.dp, vertical = 14.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(c, Modifier.weight(1f), fontSize = 16.sp, color = if (c == picked) colors.chipOnInk else colors.foreground, fontWeight = if (c == picked) FontWeight.SemiBold else FontWeight.Normal)
                if (c == picked) Icon(Ico.Tick, "Picked", Modifier.size(20.dp), tint = colors.accent)
            }
        }
        Spacer(Modifier.height(12.dp))
    }
}
