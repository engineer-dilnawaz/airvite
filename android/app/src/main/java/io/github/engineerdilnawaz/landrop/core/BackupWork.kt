package io.github.engineerdilnawaz.landrop.core

import android.content.Context
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import io.github.engineerdilnawaz.landrop.LanDropApp
import java.util.Calendar
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/**
 * The backup on its schedule, as WhatsApp's: daily, weekly or monthly, at night while the phone charges, even with the
 * app closed (WorkManager). Rewriting it after every change kept the phone busy copying the whole history all day.
 */
class BackupWork(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        val app = applicationContext as LanDropApp
        // The chats couldn't be opened: nothing to copy this time.
        if (!app.started) return Result.success()
        // Not while a restore is still on offer: this fresh start's empty chats would only be a copy of nothing.
        if (app.node.store.setting("restore_offer") != "pending") withContext(Dispatchers.IO) { Backup.write(app, app.node.store) }
        // Never retried early: the next night comes round anyway.
        return Result.success()
    }

    companion object {
        /** How often: "off" (only when Back up is tapped), "daily", "weekly" or "monthly". */
        const val EVERY = "backup_every"
        const val DEFAULT = "daily"
        private const val NAME = "backup"
        /** Around 2 at night, when the phone is most likely charging and nobody's using it. */
        private const val HOUR = 2

        fun every(store: Store) = store.setting(EVERY) ?: DEFAULT

        /** At start keeps what's planned, so opening the app doesn't push it back; a new choice replaces it. */
        fun schedule(context: Context, every: String, replace: Boolean = false) = runCatching {
            val manager = WorkManager.getInstance(context)
            val days = when (every) { "daily" -> 1L; "weekly" -> 7L; "monthly" -> 30L; else -> null }
                ?: return@runCatching manager.cancelUniqueWork(NAME)
            val work = PeriodicWorkRequestBuilder<BackupWork>(days, TimeUnit.DAYS)
                .setInitialDelay(untilNight(), TimeUnit.MILLISECONDS)
                .setConstraints(Constraints.Builder().setRequiresCharging(true).setRequiresBatteryNotLow(true).build())
                .build()
            manager.enqueueUniquePeriodicWork(NAME, if (replace) ExistingPeriodicWorkPolicy.CANCEL_AND_REENQUEUE else ExistingPeriodicWorkPolicy.KEEP, work)
        }

        private fun untilNight(): Long {
            val now = Calendar.getInstance()
            val night = (now.clone() as Calendar).apply {
                set(Calendar.HOUR_OF_DAY, HOUR); set(Calendar.MINUTE, 0); set(Calendar.SECOND, 0); set(Calendar.MILLISECOND, 0)
                if (!after(now)) add(Calendar.DAY_OF_MONTH, 1)
            }
            return night.timeInMillis - now.timeInMillis
        }
    }
}
