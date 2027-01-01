package io.github.engineerdilnawaz.landrop

import android.Manifest
import android.bluetooth.BluetoothAdapter
import android.app.UiModeManager
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.mutableStateOf
import androidx.core.content.IntentCompat
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import io.github.engineerdilnawaz.landrop.core.Bluetooth
import io.github.engineerdilnawaz.landrop.ui.App
import io.github.engineerdilnawaz.landrop.ui.Intro
import io.github.engineerdilnawaz.landrop.ui.LanDropTheme
import io.github.engineerdilnawaz.landrop.ui.Shared
import io.github.engineerdilnawaz.landrop.ui.Look
import io.github.engineerdilnawaz.landrop.ui.look
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.coroutines.launch
import androidx.lifecycle.lifecycleScope

/** The one screen: the opening (Intro), then the app. */
class MainActivity : ComponentActivity() {
    /** Where a notification asked to go ("chat/<id>", "devices"). */
    private val route = mutableStateOf<String?>(null)
    /** What another app shared to LANDrop, waiting for a chat to be picked. */
    private val shared = mutableStateOf<Shared?>(null)
    /** "Nearby devices", asked once notifications are answered: one system prompt at a time. */
    private val askNearby = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
        val node = (application as LanDropApp).node
        node.nearbyAllowed()
        // Allowed, but Bluetooth is off: the system asks to turn it on, which an app can't do by itself.
        if (node.bluetooth.canAskOn()) runCatching { askOn.launch(Intent(BluetoothAdapter.ACTION_REQUEST_ENABLE)) }.onFailure { askBackground() }
        else askBackground()
    }
    private val askOn = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) {
        (application as LanDropApp).node.bluetooth.start()
        askBackground()
    }

    /**
     * Once, last of the start-up questions: Android's own "let LANDrop run in the background?", so waiting messages
     * still go with the app closed. Samsung and others stop background apps quickly unless they're let off.
     */
    private fun askBackground() {
        val node = (application as LanDropApp).node
        if (node.store.setting("asked_background") != null) return
        if (getSystemService(android.os.PowerManager::class.java)?.isIgnoringBatteryOptimizations(packageName) != false) return
        node.scope.launch { node.store.setSetting("asked_background", "1") }
        runCatching { startActivity(Intent(android.provider.Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, android.net.Uri.parse("package:$packageName"))) }
    }
    private val askNotifications = registerForActivityResult(ActivityResultContracts.RequestPermission()) {
        // Also when only the direct link's part is missing: it's in the same "Nearby devices", so no new question.
        if (Bluetooth.PERMISSIONS.any { checkSelfPermission(it) != android.content.pm.PackageManager.PERMISSION_GRANTED }) askNearby.launch(Bluetooth.PERMISSIONS)
        else askBackground()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        // Android's splash is only the background: the opening (Intro) is drawn on the same colour, so it goes at once.
        installSplashScreen().setOnExitAnimationListener { it.remove() }
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        // The chats couldn't be opened: this says so, with Try again, in place of the app.
        (application as LanDropApp).startProblem?.let { problem ->
            setContent { LanDropTheme(Look()) { io.github.engineerdilnawaz.landrop.ui.StartProblem(problem) } }
            return
        }
        route.value = routeOf(intent)
        shared.value = sharedOf(intent)
        answerFrom(intent)
        followCalls()
        LanDropService.start(this)
        // Its floating bubble, if it's on: back after a restart of the phone, but not once dragged away; that's put back in Settings.
        // The app's colour is the home-screen icon's (Settings → Appearance → App icon).
        AppIcon.current(this).let { if (app().node.store.setting("accent") != it) app().node.store.setSetting("accent", it) }
        if (app().node.store.switch(Floating.SETTING, false)) Floating.restore(this)
        val app = application as LanDropApp
        // The opening plays when the app starts fresh; not when coming back to it, nor when opened to go somewhere
        // (a notification, something shared to it).
        val intro = mutableStateOf(savedInstanceState == null && route.value == null && shared.value == null)
        // Android's questions wait for the app itself: none over the opening.
        val ask = { askNotifications.launch(Manifest.permission.POST_NOTIFICATIONS) }
        if (!intro.value) ask()
        val purple = AppIcon.current(this) == AppIcon.PURPLE
        setContent {
            // The look is read off the main thread, again whenever a setting changes.
            val version by app.node.store.changes.collectAsState()
            val look by produceState(Look(), version) {
                value = withContext(Dispatchers.IO) { app.node.store.look() }
                splashFollows(value.theme)
            }
            LanDropTheme(look) {
                androidx.compose.foundation.layout.Box {
                    App(app, route, shared)
                    if (intro.value) Intro(purple) { if (intro.value) { intro.value = false; ask() } }
                }
            }
        }
    }

    /** Tells Android the app's own light or dark, so the next splash opens in it (Android 12 and later). */
    private fun splashFollows(theme: String) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return
        val mode = when (theme) {
            "light" -> UiModeManager.MODE_NIGHT_NO
            "dark" -> UiModeManager.MODE_NIGHT_YES
            else -> UiModeManager.MODE_NIGHT_AUTO
        }
        val ui = getSystemService(UiModeManager::class.java)
        if (ui.nightMode != mode) ui.setApplicationNightMode(mode)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        if (!(application as LanDropApp).started) return
        routeOf(intent)?.let { route.value = it }
        sharedOf(intent)?.let { shared.value = it }
        answerFrom(intent)
    }

    /**
     * While a call rings here or runs, the app shows over the lock screen (and a ringing one wakes the screen), as a phone
     * call does; once it's over, the lock screen is back in front.
     */
    private fun followCalls() {
        val calls = (application as LanDropApp).node.calls
        lifecycleScope.launch {
            calls.state.collect { s ->
                val on = s !is io.github.engineerdilnawaz.landrop.core.CallState.Idle && s !is io.github.engineerdilnawaz.landrop.core.CallState.Ended
                runCatching {
                    setShowWhenLocked(on)
                    setTurnScreenOn(s is io.github.engineerdilnawaz.landrop.core.CallState.Incoming)
                }
            }
        }
    }

    /** Answer on an incoming call's notification: picked up here, if that call is still the one ringing. */
    private fun answerFrom(intent: Intent?) {
        val id = intent?.getStringExtra(ANSWER_CALL) ?: return
        intent.removeExtra(ANSWER_CALL)
        val calls = (application as LanDropApp).node.calls
        val s = calls.state.value
        if (s is io.github.engineerdilnawaz.landrop.core.CallState.Incoming && s.id == id) runCatching { calls.accept() }
    }

    /**
     * Where an intent opens the app: a notification's route, or "join/<address>" from a computer's page opened in the
     * browser (airvite://join?at=192.168.0.42:4545), whose address must be a plain host and port.
     */
    private fun routeOf(intent: Intent?): String? = intent?.getStringExtra(ROUTE) ?: runCatching {
        val link = intent?.data?.takeIf { intent.action == Intent.ACTION_VIEW && it.scheme == "airvite" && it.host == "join" } ?: return null
        link.getQueryParameter("at")?.takeIf { Regex("^[A-Za-z0-9.-]+(:\\d{1,5})?$").matches(it) }?.let { "join/$it" }
    }.getOrNull()

    /** The files or words in a share sheet's intent; null for any other intent, or one that can't be read. */
    private fun sharedOf(intent: Intent?): Shared? = runCatching {
        val uris = when (intent?.action) {
            Intent.ACTION_SEND -> listOfNotNull(IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri::class.java))
            Intent.ACTION_SEND_MULTIPLE -> IntentCompat.getParcelableArrayListExtra(intent, Intent.EXTRA_STREAM, Uri::class.java).orEmpty()
            else -> return null
        }
        val text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString()?.trim()?.takeIf { it.isNotEmpty() }
        Shared(uris, text).takeIf { uris.isNotEmpty() || text != null }
    }.getOrNull()

    private fun app() = application as LanDropApp

    companion object {
        const val ROUTE = "route"
        const val ANSWER_CALL = "answer_call"
    }
}
