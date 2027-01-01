package io.github.engineerdilnawaz.landrop

import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat

/**
 * Keeps this phone a LANDrop while its screens are closed: its server answers, Bonjour announces it, and news waiting
 * for paired devices goes out. Android allows that only with a notification showing, kept as quiet as it can be.
 */
class LanDropService : Service() {
    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val notification = NotificationCompat.Builder(this, LanDropApp.ON)
            .setSmallIcon(R.drawable.ic_notify)
            .setContentTitle("AirVite is on")
            .setContentText("Paired devices can reach this phone on the Wi-Fi.")
            .setOngoing(true)
            .setContentIntent(PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE))
            .build()
        // Restarted by Android in the background (after the app was closed by force, say), it may not show its
        // notification, and without one it may not run: it stops, and starts again when LANDrop is next opened.
        val allowed = runCatching {
            if (Build.VERSION.SDK_INT >= 34) startForeground(1, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING)
            else startForeground(1, notification)
        }.isSuccess
        if (!allowed) {
            stopSelf()
            return START_NOT_STICKY
        }
        // The chats couldn't be opened: nothing to run until the app is opened again.
        val app = application as LanDropApp
        if (!app.started) {
            stopSelf()
            return START_NOT_STICKY
        }
        app.node.start()
        return START_STICKY
    }

    companion object {
        fun start(context: Context) = context.startForegroundService(Intent(context, LanDropService::class.java))
    }
}
