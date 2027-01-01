package io.github.engineerdilnawaz.landrop.core

import android.app.Notification
import android.app.PendingIntent
import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import io.github.engineerdilnawaz.landrop.LanDropApp
import io.github.engineerdilnawaz.landrop.mayNotify
import io.github.engineerdilnawaz.landrop.MainActivity
import io.github.engineerdilnawaz.landrop.R
import java.util.concurrent.ConcurrentHashMap
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch

/**
 * Files someone sent, saved or downloaded with a tap, shown in a notification with a progress bar until they're done.
 * From Android 14 each batch is a user-initiated data transfer job (Android's own kind for this: listed in its Task
 * Manager, not cut short by battery limits); before that, or if Android won't start one, the same notification alone.
 * The files themselves move as before: this only follows them (by `progress`, what's moving, by message).
 */
class Transfers(private val context: Context, private val scope: CoroutineScope, private val progress: StateFlow<Map<String, Float>>) {
    private class Batch(val ids: Set<String>, val title: String)

    /** Batches handed to Android as jobs, waiting for it to start them. */
    private val waiting = ConcurrentHashMap<Int, Batch>()
    private var made = 0

    /** Follows the files of messages `ids` until they've moved, under `title` ("Sending 3 files"). */
    fun follow(ids: Collection<String>, title: String) {
        if (ids.isEmpty()) return
        val batch = Batch(ids.toSet(), title)
        val id = "transfer:${made++}:${System.currentTimeMillis()}".hashCode()
        if (Build.VERSION.SDK_INT >= 34 && asJob(id, batch)) {
            // Not started soon (no Wi-Fi it counts, on this phone's own hotspot say): the notification alone instead.
            scope.launch {
                delay(JOB_START_MS)
                if (waiting.remove(id) != null) {
                    runCatching { context.getSystemService(JobScheduler::class.java).cancel(id) }
                    alone(id, batch)
                }
            }
            return
        }
        alone(id, batch)
    }

    private fun alone(id: Int, batch: Batch) = scope.launch {
        watch(batch) { post(id, it) }
        runCatching { NotificationManagerCompat.from(context).cancel(id) }
    }

    @androidx.annotation.RequiresApi(34)
    private fun asJob(id: Int, batch: Batch): Boolean = runCatching {
        waiting[id] = batch
        val info = JobInfo.Builder(id, ComponentName(context, TransferJob::class.java))
            .setUserInitiated(true)
            // Over the Wi-Fi, which needn't reach the internet: the files go to devices on it.
            .setRequiredNetwork(
                NetworkRequest.Builder().addTransportType(NetworkCapabilities.TRANSPORT_WIFI)
                    .removeCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET).build(),
            )
            .build()
        context.getSystemService(JobScheduler::class.java).schedule(info) == JobScheduler.RESULT_SUCCESS
    }.getOrDefault(false).also { if (!it) waiting.remove(id) }

    /** A job Android started: its batch followed, shown by `show`; null if it isn't one waiting here. */
    internal fun run(id: Int, show: (Notification) -> Unit): Job? {
        val batch = waiting.remove(id) ?: return null
        show(notification(batch, 0f))
        return scope.launch { watch(batch, show) }
    }

    /**
     * Shows the batch's progress until none of it has moved for a little while: each file counts once it's started and
     * stopped, as done (sent, saved, or given up on, which its message shows).
     */
    private suspend fun watch(batch: Batch, show: (Notification) -> Unit) {
        val best = mutableMapOf<String, Float>()
        var shown = -1
        val done = CompletableDeferred<Unit>()
        // Off the app's own thread: a batch can be hundreds of files.
        val following = scope.launch(Dispatchers.Default) {
            progress.map { now -> now.filterKeys { it in batch.ids } }.distinctUntilChanged().collectLatest { now ->
                for ((id, f) in now) best[id] = maxOf(best[id] ?: 0f, f)
                // Started and no longer moving: as far as it goes.
                for (id in best.keys) if (id !in now) best[id] = 1f
                // Shown again only when its percent changes: Android drops a notification updated too often.
                val percent = (best.values.sum() * 100 / batch.ids.size).toInt()
                if (percent != shown) { shown = percent; show(notification(batch, percent / 100f)) }
                if (now.isEmpty()) {
                    delay(if (best.isEmpty()) START_WAIT_MS else QUIET_MS)
                    done.complete(Unit)
                }
            }
        }
        done.await()
        following.cancel()
    }

    private fun notification(title: String, fraction: Float): Notification {
        val percent = (fraction * 100).toInt().coerceIn(0, 100)
        return NotificationCompat.Builder(context, LanDropApp.TRANSFERS)
            .setSmallIcon(R.drawable.ic_notify)
            .setContentTitle(title)
            .setContentText("$percent%")
            .setProgress(100, percent, false)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setCategory(NotificationCompat.CATEGORY_PROGRESS)
            .setContentIntent(PendingIntent.getActivity(context, 0, Intent(context, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE))
            .build()
    }

    private fun notification(batch: Batch, fraction: Float) = notification(batch.title, fraction)

    private fun post(id: Int, notification: Notification) {
        if (!context.mayNotify()) return
        runCatching { NotificationManagerCompat.from(context).notify(id, notification) }
    }

    private companion object {
        /** How long a batch waits for its first file to start moving (a send copies it in first). */
        const val START_WAIT_MS = 60_000L
        /** How long a batch stays once nothing of it is moving, for a file that moves again (sent once copied in). */
        const val QUIET_MS = 10_000L
        /** How long Android has to start a batch's job before the notification is shown without one. */
        const val JOB_START_MS = 5_000L
    }
}

/** Android's side of a batch from Transfers, from Android 14: its notification, kept up to date until it's done. */
class TransferJob : JobService() {
    private val running = ConcurrentHashMap<Int, Job>()

    override fun onStartJob(params: JobParameters): Boolean {
        if (Build.VERSION.SDK_INT < 34) return false
        val show = { n: Notification -> runCatching { setNotification(params, params.jobId, n, JOB_END_NOTIFICATION_POLICY_REMOVE) }; Unit }
        val app = application as LanDropApp
        if (!app.started) return false
        val job = app.node.transfers.run(params.jobId, show) ?: return false
        running[params.jobId] = job
        job.invokeOnCompletion { running.remove(params.jobId); runCatching { jobFinished(params, false) } }
        return true
    }

    override fun onStopJob(params: JobParameters): Boolean {
        running.remove(params.jobId)?.cancel()
        return false
    }
}
