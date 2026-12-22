package io.github.engineerdilnawaz.landrop.ui

import android.app.KeyguardManager
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.hardware.biometrics.BiometricManager
import android.hardware.biometrics.BiometricPrompt
import android.os.Build
import android.os.CancellationSignal
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.ui.focus.focusRequester
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.github.engineerdilnawaz.landrop.core.Backup
import io.github.engineerdilnawaz.landrop.core.BackupLock
import io.github.engineerdilnawaz.landrop.core.Node

/**
 * Settings → Backup lock. On, the backup in Documents/LANDrop opens only with a recovery key the user keeps: shown once
 * when the lock goes on, to save somewhere safe, and again later only after the phone's fingerprint or screen lock.
 * One step at a time, with its button at the foot, above the keyboard.
 */
@Composable
internal fun BackupLockScreen(node: Node, go: Go) {
    val context = LocalContext.current
    val toaster = LocalToaster.current
    val on = query(node, false) { node.store.setting(Backup.LOCK) != null }
    // Setting up: the new key, and whether it's being saved or checked. Or, with the lock on, the key shown again.
    var key by remember { mutableStateOf<String?>(null) }
    var step by remember { mutableStateOf(Step.None) }
    var check by remember { mutableStateOf("") }
    // Copied or shared: only then can setup go on, so it's never just next, next, done.
    var kept by remember { mutableStateOf(false) }
    fun reset() { key = null; step = Step.None; check = ""; kept = false }
    val matches = check.length == 4 && key?.let { BackupLock.normalize(it).endsWith(BackupLock.normalize(check)) } == true
    fun lock() {
        val sealed = key ?: return
        if (!matches) return
        node.save { store.setSetting(Backup.LOCK, BackupLock.seal(sealed)) }
        reset()
        toaster.show("Backup locked")
    }
    androidx.activity.compose.BackHandler(step != Step.None || key != null) { if (step == Step.Check) step = Step.Save else reset() }

    Column(Modifier.fillMaxSize().background(colors.panel).windowInsetsPadding(WindowInsets.navigationBars)) {
        Header("Backup lock", back = { go.back() })
        Column(
            Modifier.weight(1f).fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = 24.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            val shown = key
            when {
                step == Step.Save && shown != null -> {
                    Title("Save your recovery key", "Copy it, or save it to your password manager or notes.")
                    KeyCard(shown, onCopy = { copySecret(context, shown); kept = true; toaster.show("Recovery key copied") }, onShare = { shareKey(context, shown); kept = true })
                }
                step == Step.Check && shown != null -> {
                    Title("Confirm your key", "Type its last four characters.")
                    val wrong = check.length == 4 && !BackupLock.normalize(shown).endsWith(BackupLock.normalize(check))
                    // The key stays in sight: this checks it was seen, it isn't a memory test.
                    KeyCard(shown, highlightLast = true)
                    Spacer(Modifier.height(20.dp))
                    LastFour(check, onDone = ::lock) { check = it }
                    if (wrong) Text("That's not it. Check your key.", Modifier.padding(top = 12.dp), fontSize = 13.sp, color = colors.danger)
                }
                on -> {
                    Spacer(Modifier.height(12.dp))
                    Hero(null, Ico.Lock)
                    Title("Your backup is locked", "Only your recovery key opens it.")
                    if (shown != null) KeyCard(shown, onCopy = { copySecret(context, shown); toaster.show("Recovery key copied") }, onShare = { shareKey(context, shown) })
                    else Column(Modifier.fillMaxWidth().clip(Squircle(22.dp)).background(colors.bar).padding(vertical = 6.dp)) {
                        SettingsRow(Ico.Eye, "Show recovery key", "With your fingerprint or screen lock") {
                            confirmIt(context, "Show recovery key") { key = node.store.setting(Backup.LOCK)?.let(BackupLock::open) }
                        }
                        SettingsRow(Ico.Lock, "Turn off the lock", "Back to AirVite's built-in key", tint = colors.danger) {
                            confirmIt(context, "Turn off the backup lock") {
                                node.save { store.clearSetting(Backup.LOCK) }
                                toaster.show("Backup lock off")
                            }
                        }
                    }
                }
                else -> {
                    Spacer(Modifier.height(12.dp))
                    Hero(null, Ico.Lock)
                    Title("Lock your backup", "Only a recovery key you keep will open it.")
                    Column(Modifier.fillMaxWidth().clip(Squircle(22.dp)).background(colors.bar).padding(vertical = 6.dp)) {
                        Fact(Ico.Lock, "Encrypted", "With a key only you keep")
                        Fact(Ico.History, "To restore", "You type your recovery key")
                        Fact(Ico.Danger, "If it's lost", "No one can open the backup")
                    }
                }
            }
            Spacer(Modifier.height(24.dp))
        }
        // The foot: the step's button, always in reach.
        Column(Modifier.fillMaxWidth().padding(horizontal = 24.dp).padding(top = 8.dp, bottom = 16.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            when {
                step == Step.Save -> {
                    BigButton("I've saved it", enabled = kept) { step = Step.Check }
                    Spacer(Modifier.height(10.dp))
                    BigButton("Cancel", secondary = true) { reset() }
                }
                step == Step.Check -> {
                    BigButton("Turn on the lock", enabled = matches) { lock() }
                    Spacer(Modifier.height(10.dp))
                    BigButton("Back", secondary = true) { step = Step.Save }
                }
                on && key != null -> BigButton("Done") { key = null }
                !on -> BigButton("Set up the lock") { key = BackupLock.newRecoveryKey(); step = Step.Save }
            }
        }
    }
}

private enum class Step { None, Save, Check }

@Composable
private fun Title(title: String, line: String) {
    Spacer(Modifier.height(20.dp))
    Text(title, fontSize = 26.sp, fontWeight = FontWeight.Bold, color = colors.foreground, textAlign = TextAlign.Center)
    Spacer(Modifier.height(6.dp))
    Text(line, fontSize = 15.sp, lineHeight = 22.sp, color = colors.muted, textAlign = TextAlign.Center)
    Spacer(Modifier.height(28.dp))
}

/** Four big characters, focused straight away; no suggestions, so the keyboard neither adds to them nor learns the key. */
@Composable
private fun LastFour(value: String, onDone: () -> Unit, onChange: (String) -> Unit) {
    val focus = remember { androidx.compose.ui.focus.FocusRequester() }
    androidx.compose.runtime.LaunchedEffect(Unit) { focus.requestFocus() }
    androidx.compose.foundation.text.BasicTextField(
        value, { typed -> onChange(BackupLock.normalize(typed).take(4)) },
        Modifier.width(220.dp).focusRequester(focus).clip(Squircle(18.dp)).background(colors.field).padding(vertical = 16.dp),
        singleLine = true,
        textStyle = androidx.compose.ui.text.TextStyle(
            fontFamily = FontFamily.Monospace, fontSize = 30.sp, fontWeight = FontWeight.SemiBold, letterSpacing = 8.sp,
            color = colors.foreground, textAlign = TextAlign.Center,
        ),
        cursorBrush = androidx.compose.ui.graphics.SolidColor(colors.accent),
        keyboardOptions = androidx.compose.foundation.text.KeyboardOptions(
            capitalization = androidx.compose.ui.text.input.KeyboardCapitalization.Characters, autoCorrectEnabled = false,
            keyboardType = androidx.compose.ui.text.input.KeyboardType.Password, imeAction = androidx.compose.ui.text.input.ImeAction.Done,
        ),
        // The keyboard covers the buttons: its ✓ turns the lock on once the four match.
        keyboardActions = androidx.compose.foundation.text.KeyboardActions(onDone = { onDone() }),
    )
}

/** The key in two lines of four groups; with [highlightLast], its last group stands out, for the check. */
@Composable
private fun KeyCard(key: String, highlightLast: Boolean = false, onCopy: (() -> Unit)? = null, onShare: (() -> Unit)? = null) {
    Column(
        Modifier.fillMaxWidth().clip(Squircle(22.dp)).background(colors.chipOn).padding(20.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        // Two lines of four groups: easy to read out and copy by hand.
        val groups = key.split("-")
        val text = androidx.compose.ui.text.buildAnnotatedString {
            groups.forEachIndexed { i, g ->
                if (i > 0) append(if (i % 4 == 0) "\n" else "  ")
                if (highlightLast && i == groups.lastIndex) withStyle(androidx.compose.ui.text.SpanStyle(color = colors.chipOnInk, fontWeight = FontWeight.Bold)) { append(g) }
                else withStyle(androidx.compose.ui.text.SpanStyle(color = if (highlightLast) colors.muted else colors.foreground)) { append(g) }
            }
        }
        Text(
            text,
            fontFamily = FontFamily.Monospace, fontSize = 19.sp, lineHeight = 30.sp, fontWeight = FontWeight.SemiBold,
            color = colors.foreground, textAlign = TextAlign.Center,
        )
        if (onCopy != null && onShare != null) {
            Spacer(Modifier.height(14.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                ChipAction("Copy") { onCopy() }
                ChipAction("Save or share") { onShare() }
            }
        }
    }
}

/** Copied marked sensitive: hidden in Android's copy preview and never kept in LANDrop's clipboard history. */
private fun copySecret(context: Context, text: String) {
    val clip = ClipData.newPlainText("AirVite recovery key", text)
    clip.description.extras = android.os.PersistableBundle().apply { putBoolean("android.content.extra.IS_SENSITIVE", true) }
    context.getSystemService(ClipboardManager::class.java)?.setPrimaryClip(clip)
}

private fun shareKey(context: Context, key: String) {
    val send = Intent(Intent.ACTION_SEND).setType("text/plain")
        .putExtra(Intent.EXTRA_SUBJECT, "AirVite recovery key")
        .putExtra(Intent.EXTRA_TEXT, "AirVite recovery key (${Build.MODEL}): $key\nNeeded to restore a locked AirVite backup.")
    context.startActivity(Intent.createChooser(send, "Save your recovery key").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
}

/**
 * The phone's own fingerprint, face or screen lock before something sensitive. A phone with no screen lock has nothing
 * to ask, so it goes ahead.
 */
internal fun confirmIt(context: Context, title: String, then: () -> Unit) {
    val secure = context.getSystemService(KeyguardManager::class.java)?.isDeviceSecure == true
    if (!secure || Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return then()
    BiometricPrompt.Builder(context)
        .setTitle(title)
        .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG or BiometricManager.Authenticators.DEVICE_CREDENTIAL)
        .build()
        .authenticate(CancellationSignal(), context.mainExecutor, object : BiometricPrompt.AuthenticationCallback() {
            override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) = then()
        })
}
