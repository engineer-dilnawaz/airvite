package io.github.engineerdilnawaz.landrop

import android.Manifest
import android.bluetooth.BluetoothAdapter
import android.app.UiModeManager
import android.content.Intent
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.mutableStateOf
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import io.github.engineerdilnawaz.landrop.core.Bluetooth
import io.github.engineerdilnawaz.landrop.ui.App
import io.github.engineerdilnawaz.landrop.ui.LanDropTheme
import io.github.engineerdilnawaz.landrop.ui.Look
import io.github.engineerdilnawaz.landrop.ui.look
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** The one screen: the splash with LANDrop's mark, then the app. */
class MainActivity : ComponentActivity() {
    /** Where a notification asked to go ("chat/<id>", "devices"). */
    private val route = mutableStateOf<String?>(null)
    /** "Nearby devices", asked once notifications are answered: one system prompt at a time. */
    private val askNearby = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
        val node = (application as LanDropApp).node
        node.nearbyAllowed()
        // Allowed, but Bluetooth is off: the system asks to turn it on, which an app can't do by itself.
        if (node.bluetooth.state.value == Bluetooth.State.Off) askOn.launch(Intent(BluetoothAdapter.ACTION_REQUEST_ENABLE))
    }
    private val askOn = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) {
        (application as LanDropApp).node.bluetooth.start()
    }
    private val askNotifications = registerForActivityResult(ActivityResultContracts.RequestPermission()) {
        // Also when only the direct link's part is missing: it's in the same "Nearby devices", so no new question.
        if (Bluetooth.PERMISSIONS.any { checkSelfPermission(it) != android.content.pm.PackageManager.PERMISSION_GRANTED }) askNearby.launch(Bluetooth.PERMISSIONS)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        // On the way out the mark grows a touch and fades with the splash, over the app already drawn behind it.
        installSplashScreen().setOnExitAnimationListener { splash ->
            val icon = splash.iconView
            icon.animate().scaleX(1.15f).scaleY(1.15f).alpha(0f).setDuration(260).start()
            splash.view.animate().alpha(0f).setDuration(260).withEndAction { splash.remove() }.start()
        }
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        route.value = intent.getStringExtra(ROUTE)
        LanDropService.start(this)
        askNotifications.launch(Manifest.permission.POST_NOTIFICATIONS)
        val app = application as LanDropApp
        setContent {
            // The look is read off the main thread, again whenever a setting changes.
            val version by app.node.store.changes.collectAsState()
            val look by produceState(Look(), version) {
                value = withContext(Dispatchers.IO) { app.node.store.look() }
                splashFollows(value.theme)
            }
            LanDropTheme(look) { App(app, route) }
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
        intent.getStringExtra(ROUTE)?.let { route.value = it }
    }

    companion object {
        const val ROUTE = "route"
    }
}
