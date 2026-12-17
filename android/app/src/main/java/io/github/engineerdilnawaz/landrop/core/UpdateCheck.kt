package io.github.engineerdilnawaz.landrop.core

import android.content.Context
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import io.github.engineerdilnawaz.landrop.LanDropApp
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.CancellationException

/** The newest build a notification has already told of, so each version is told once. */
private const val NOTIFIED = "update_notified"

/**
 * Looks for a newer LANDrop every few hours, even with the app closed or after a restart (WorkManager), and says so
 * once per version in a notification. GitHub always; the laptops here only when LANDrop is already running and has
 * found them, so nothing is woken up to look.
 */
class UpdateCheck(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        try {
            val app = applicationContext as LanDropApp
            val store = app.node.store
            val offer = Updates.check(app.node.peers.here.value.values) ?: return Result.success()
            if (store.setting(NOTIFIED) == "${offer.versionCode}") return Result.success()
            // Release notes that can't be had leave it a soft update.
            val hard = Updates.details(offer).required
            if (app.updateOut(offer.version, hard)) store.setSetting(NOTIFIED, "${offer.versionCode}")
        } catch (e: CancellationException) {
            throw e
        } catch (_: Throwable) {}
        // Never retried early: the next check comes round anyway.
        return Result.success()
    }

    companion object {
        /** Once at start; a check already planned is kept, so opening the app doesn't push it back. */
        fun schedule(context: Context) = runCatching {
            val work = PeriodicWorkRequestBuilder<UpdateCheck>(8, TimeUnit.HOURS)
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .build()
            WorkManager.getInstance(context).enqueueUniquePeriodicWork("update-check", ExistingPeriodicWorkPolicy.KEEP, work)
        }
    }
}
