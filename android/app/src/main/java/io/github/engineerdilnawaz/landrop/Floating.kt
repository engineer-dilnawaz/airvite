package io.github.engineerdilnawaz.landrop

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Shader
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.Person
import androidx.core.content.ContextCompat
import androidx.core.content.pm.ShortcutInfoCompat
import androidx.core.content.pm.ShortcutManagerCompat
import androidx.core.graphics.drawable.IconCompat
import io.github.engineerdilnawaz.landrop.ui.App
import io.github.engineerdilnawaz.landrop.ui.LanDropTheme
import io.github.engineerdilnawaz.landrop.ui.Look
import io.github.engineerdilnawaz.landrop.ui.look
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/**
 * LANDrop floating over other apps, as Android's own bubble (the one Messenger uses): a round LANDrop mark at the
 * screen's edge that opens the whole app in a small window, so something can be sent to a laptop without leaving the
 * app in use. Turned on in Settings → Chats; Android asks nothing more, but the person can turn bubbles off for
 * LANDrop, or (on Samsung) have floating notifications set to something else, and then it doesn't show.
 */
object Floating {
    const val SETTING = "floating"
    private const val CHANNEL = "floating"
    private const val SHORTCUT = "floating"
    private const val ID = 0x5eed_b0b

    /** Android lets LANDrop's bubble show: bubbles on for the phone and not turned off for LANDrop. */
    fun allowed(context: Context): Boolean {
        val manager = context.getSystemService(NotificationManager::class.java) ?: return false
        return when {
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.S -> manager.bubblePreference != NotificationManager.BUBBLE_PREFERENCE_NONE
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.R -> @Suppress("DEPRECATION") manager.areBubblesAllowed()
            else -> false
        }
    }

    /**
     * Whether the bubble is up as a bubble right now. Android can take it as a plain (hidden) notification instead: on
     * Samsung when floating notifications are set to Smart pop-up view, or once it was dragged to ✕.
     */
    fun showing(context: Context): Boolean = Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && runCatching {
        context.getSystemService(NotificationManager::class.java).activeNotifications
            .any { it.id == ID && it.notification.flags and android.app.Notification.FLAG_BUBBLE != 0 }
    }.getOrDefault(false)

    /**
     * Whether its notification is posted at all, bubble or not: once dragged to ✕ it stays posted, hidden, and the bubble
     * isn't put back up until asked for in Settings. Gone only after a restart of the phone, or turning it off.
     */
    private fun posted(context: Context): Boolean = Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && runCatching {
        context.getSystemService(NotificationManager::class.java).activeNotifications.any { it.id == ID }
    }.getOrDefault(false)

    /** Opening the app puts the bubble back only where it isn't posted at all (after a restart of the phone), never one dragged away. */
    fun restore(context: Context) {
        if (!posted(context)) show(context)
    }

    /** Android's page for LANDrop's bubbles, where they're turned on. */
    fun settings(context: Context) = runCatching {
        context.startActivity(
            Intent(android.provider.Settings.ACTION_APP_NOTIFICATION_BUBBLE_SETTINGS)
                .putExtra(android.provider.Settings.EXTRA_APP_PACKAGE, context.packageName).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        )
    }.isSuccess

    /** Puts the bubble up (again): its notification is hidden, so all that shows is the bubble. */
    fun show(context: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return
        if (context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return
        runCatching {
            val manager = context.getSystemService(NotificationManager::class.java)
            manager.createNotificationChannel(NotificationChannel(CHANNEL, "Floating AirVite", NotificationManager.IMPORTANCE_HIGH).apply {
                setShowBadge(false)
                setSound(null, null)
                enableVibration(false)
            })
            val icon = avatar(context)
            val me = Person.Builder().setName("AirVite").setIcon(icon).setImportant(true).build()
            // A bubble belongs to a conversation, which Android knows by a long-lived shortcut.
            ShortcutManagerCompat.pushDynamicShortcut(
                context,
                ShortcutInfoCompat.Builder(context, SHORTCUT)
                    .setShortLabel("AirVite").setLongLived(true).setIcon(icon).setPerson(me)
                    .setIntent(Intent(context, MainActivity::class.java).setAction(Intent.ACTION_VIEW))
                    .build(),
            )
            val open = PendingIntent.getActivity(
                context, ID, Intent(context, FloatingActivity::class.java),
                PendingIntent.FLAG_MUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
            )
            val notification = NotificationCompat.Builder(context, CHANNEL)
                .setSmallIcon(R.drawable.ic_notify)
                .setContentTitle("AirVite")
                .setContentText("Tap the bubble to send to your devices")
                .setShortcutId(SHORTCUT)
                .setCategory(NotificationCompat.CATEGORY_MESSAGE)
                .setStyle(NotificationCompat.MessagingStyle(me).addMessage("Tap the bubble to send to your devices", System.currentTimeMillis(), me))
                .setContentIntent(open)
                .setSilent(true)
                .setBubbleMetadata(
                    NotificationCompat.BubbleMetadata.Builder(open, icon)
                        .setDesiredHeight(640)
                        .setSuppressNotification(true)
                        .build(),
                )
                .build()
            NotificationManagerCompat.from(context).notify(ID, notification)
        }.onFailure { android.util.Log.w("Floating", "couldn't float", it) }
    }

    /**
     * The app's mark on the home-screen icon's colour, for the bubble's face. Android puts the app's own icon (the AV
     * mark, as on the home screen) on the bubble's corner.
     */
    private fun avatar(context: Context): IconCompat {
        val size = (108 * context.resources.displayMetrics.density).toInt()
        val bitmap = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)
        val shades = if (AppIcon.current(context) == AppIcon.PURPLE) intArrayOf(0xFF8B9CFF.toInt(), 0xFF7C3AED.toInt(), 0xFF5B21B6.toInt())
            else intArrayOf(0xFF5EEAB0.toInt(), 0xFF10B981.toInt(), 0xFF047857.toInt())
        canvas.drawPaint(Paint().apply { shader = LinearGradient(0f, 0f, size * 0.6f, size.toFloat(), shades, null, Shader.TileMode.CLAMP) })
        ContextCompat.getDrawable(context, R.drawable.ic_launcher_foreground)?.mutate()?.run {
            setBounds(0, 0, size, size)
            draw(canvas)
        }
        return IconCompat.createWithAdaptiveBitmap(bitmap)
    }

    /**
     * Puts the bubble up again with a new face (the app icon's colour changed), if it's up: one dragged away stays away.
     * Android keeps a bubble's picture while it's only updated, so it's taken down and put back a moment later.
     */
    fun refresh(context: Context) {
        if (!showing(context)) return
        hide(context)
        android.os.Handler(android.os.Looper.getMainLooper()).postDelayed({ show(context.applicationContext) }, 400)
    }

    fun hide(context: Context) {
        runCatching { NotificationManagerCompat.from(context).cancel(ID) }
    }
}

/** The bubble's window: the whole of LANDrop, small, over whatever app is open. */
class FloatingActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        val app = application as LanDropApp
        LanDropService.start(this)
        setContent {
            val version by app.node.store.changes.collectAsState()
            val look by produceState(Look(), version) { value = withContext(Dispatchers.IO) { app.node.store.look() } }
            val route = androidx.compose.runtime.remember { mutableStateOf<String?>(null) }
            val shared = androidx.compose.runtime.remember { mutableStateOf<io.github.engineerdilnawaz.landrop.ui.Shared?>(null) }
            LanDropTheme(look) { App(app, route, shared) }
        }
    }
}
