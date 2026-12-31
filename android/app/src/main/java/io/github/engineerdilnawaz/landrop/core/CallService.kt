package io.github.engineerdilnawaz.landrop.core

import android.Manifest
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import io.github.engineerdilnawaz.landrop.LanDropApp
import io.github.engineerdilnawaz.landrop.MainActivity
import io.github.engineerdilnawaz.landrop.R

/**
 * Keeps a call going with the screen off or the app in the background: Android lets an app use the mic there only
 * while it shows it's on a call. Runs from calling (or picking up) until the call is over, with "On a call with …".
 */
class CallService : Service() {
    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val name = intent?.getStringExtra(NAME) ?: "a paired phone"
        val notification = NotificationCompat.Builder(this, LanDropApp.ON_CALL)
            .setSmallIcon(R.drawable.ic_notify)
            .setContentTitle("On a call with $name")
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setOngoing(true)
            .setContentIntent(open(this, intent?.getStringExtra(PEER)))
            .build()
        // The mic's kind needs the mic allowed; without it the call still shows as one. Neither allowed: no service.
        val kinds = buildList {
            if (Build.VERSION.SDK_INT >= 30) add(ServiceInfo.FOREGROUND_SERVICE_TYPE_PHONE_CALL or ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)
            add(ServiceInfo.FOREGROUND_SERVICE_TYPE_PHONE_CALL)
        }
        if (kinds.none { runCatching { startForeground(ONGOING_ID, notification, it) }.isSuccess }) {
            journal("calls: Android didn't allow the call to keep going in the background")
            stopSelf()
        }
        return START_NOT_STICKY
    }

    companion object {
        private const val NAME = "name"
        private const val PEER = "peer"
        private const val ONGOING_ID = 7_301
        private const val INCOMING_ID = 7_302
        private const val MISSED_ID = 7_303
        private const val ANSWER_ID = 7_304
        private const val DECLINE_ID = 7_305

        /** The chat with the other phone, where the call shows. */
        private fun open(context: Context, peer: String?) = PendingIntent.getActivity(
            context, ONGOING_ID,
            Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP)
                .apply { if (peer != null) putExtra(MainActivity.ROUTE, "chat/pair:$peer") },
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )

        /** The service while a call is placed, picked up or talking; and the notice while one rings here. */
        fun follow(context: Context, s: CallState, running: Boolean, nameOf: (String) -> String): Boolean {
            val app = context.applicationContext
            val peer = Calls.peerOf(s)
            if (s is CallState.Incoming) ringing(app, s.peer, s.id, nameOf(s.peer)) else runCatching { NotificationManagerCompat.from(app).cancel(INCOMING_ID) }
            if (s is CallState.Ended && s.reason == CallEnd.Missed) missed(app, s.peer, nameOf(s.peer))
            val wanted = s is CallState.Outgoing || s is CallState.Connecting || s is CallState.Active
            if (wanted && !running && peer != null) {
                return runCatching {
                    app.startForegroundService(Intent(app, CallService::class.java).putExtra(NAME, nameOf(peer)).putExtra(PEER, peer))
                }.onFailure { journal("calls: couldn't start the call's service (${it.javaClass.simpleName})") }.isSuccess
            }
            if (!wanted && running) runCatching { app.stopService(Intent(app, CallService::class.java)) }
            return wanted && running
        }

        /** A missed call stays in the notifications after its screen has gone, until tapped (opening the chat) or cleared. */
        private fun missed(context: Context, peer: String, name: String) {
            if (context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return
            val notification = NotificationCompat.Builder(context, LanDropApp.CALLS)
                .setSmallIcon(R.drawable.ic_notify)
                .setContentTitle("Missed call")
                .setContentText(name)
                .setCategory(NotificationCompat.CATEGORY_MISSED_CALL)
                .setAutoCancel(true)
                .setWhen(System.currentTimeMillis())
                .setShowWhen(true)
                .setContentIntent(open(context, peer))
                .build()
            runCatching { NotificationManagerCompat.from(context).notify(MISSED_ID, notification) }
        }

        /**
         * A call ringing here: with the phone locked (or the screen off) the call screen opens over the lock screen at
         * once; with it in use, Android shows a call banner with Answer and Decline, as for a phone call.
         */
        private fun ringing(context: Context, peer: String, id: String, name: String) {
            if (context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return
            val full = open(context, peer)
            val answer = PendingIntent.getActivity(
                context, ANSWER_ID,
                Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP)
                    .putExtra(MainActivity.ROUTE, "chat/pair:$peer").putExtra(MainActivity.ANSWER_CALL, id),
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
            )
            val decline = PendingIntent.getBroadcast(
                context, DECLINE_ID,
                Intent(context, CallActionReceiver::class.java).putExtra(CallActionReceiver.CALL, id),
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
            )
            if (Build.VERSION.SDK_INT >= 34 && !context.getSystemService(android.app.NotificationManager::class.java).canUseFullScreenIntent())
                journal("calls: Android doesn't let this app open the call screen over the lock screen (full-screen notifications off)")
            val caller = androidx.core.app.Person.Builder().setName(name).setImportant(true).build()
            val notification = NotificationCompat.Builder(context, LanDropApp.CALLS)
                .setSmallIcon(R.drawable.ic_notify)
                .setContentTitle(name)
                .setContentText("Calling you on AirVite")
                .setCategory(NotificationCompat.CATEGORY_CALL)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setOngoing(true)
                .setContentIntent(full)
                .setFullScreenIntent(full, true)
                .setStyle(NotificationCompat.CallStyle.forIncomingCall(caller, decline, answer))
                .build()
            runCatching { NotificationManagerCompat.from(context).notify(INCOMING_ID, notification) }
        }
    }
}
