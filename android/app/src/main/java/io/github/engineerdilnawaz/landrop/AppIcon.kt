package io.github.engineerdilnawaz.landrop

import android.content.ComponentName
import android.content.Context
import android.content.pm.PackageManager

/**
 * The icon on the home screen, green or purple: the manifest has the app under each (an activity-alias), and only the
 * picked one is turned on. Android remembers which, so nothing is kept in the store. Switching may take the icon off
 * the home screen for a moment, as the launcher swaps it; the app keeps running.
 */
object AppIcon {
    const val GREEN = "green"
    const val PURPLE = "purple"

    private fun alias(context: Context, id: String) =
        ComponentName(context, MainActivity::class.java.name.substringBeforeLast('.') + if (id == PURPLE) ".IconPurple" else ".IconGreen")

    fun current(context: Context): String = runCatching {
        val state = context.packageManager.getComponentEnabledSetting(alias(context, PURPLE))
        if (state == PackageManager.COMPONENT_ENABLED_STATE_ENABLED) PURPLE else GREEN
    }.getOrDefault(GREEN)

    /** Turns the picked icon on first, then the other off, so there's never a moment with no way to open the app. */
    fun set(context: Context, id: String) {
        if (id == current(context)) return
        val other = if (id == PURPLE) GREEN else PURPLE
        runCatching {
            val pm = context.packageManager
            pm.setComponentEnabledSetting(alias(context, id), PackageManager.COMPONENT_ENABLED_STATE_ENABLED, PackageManager.DONT_KILL_APP)
            pm.setComponentEnabledSetting(alias(context, other), PackageManager.COMPONENT_ENABLED_STATE_DISABLED, PackageManager.DONT_KILL_APP)
        }.onFailure { android.util.Log.w("AppIcon", "couldn't switch", it) }
    }
}
