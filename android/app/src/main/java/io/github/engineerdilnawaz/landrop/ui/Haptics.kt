package io.github.engineerdilnawaz.landrop.ui

import android.content.Context
import android.media.AudioAttributes
import android.os.Build
import android.os.VibrationAttributes
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import androidx.compose.ui.hapticfeedback.HapticFeedback
import androidx.compose.ui.hapticfeedback.HapticFeedbackType

/**
 * Every haptic in the app, felt on every phone. Compose's own feedback goes through the system's touch feedback, and
 * Samsung phones quietly skip most of its newer kinds (segment tick, toggle, confirm, reject), so taps, tabs and
 * errors were felt on some phones and not on others. This plays them on the vibrator itself, with the system's crisp
 * primitives where the phone has them and its predefined clicks where it doesn't. They count as touch feedback, so
 * the phone's own touch vibration setting still decides whether they're felt.
 *
 * Installed once at the app's root as LocalHapticFeedback, so every existing performHapticFeedback goes through it.
 */
class AppHaptics(context: Context) : HapticFeedback {
    private val vibrator: Vibrator? = runCatching {
        if (Build.VERSION.SDK_INT >= 31) (context.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as VibratorManager).defaultVibrator
        else @Suppress("DEPRECATION") context.getSystemService(Context.VIBRATOR_SERVICE) as Vibrator
    }.getOrNull()?.takeIf { it.hasVibrator() }

    /** How each kind feels: light for picking, a firm click for pressing, two rising taps for done, three for wrong. */
    private enum class Feel { Tick, Tap, Press, Threshold, Success, Error }

    private val effects = HashMap<Feel, VibrationEffect?>()

    override fun performHapticFeedback(hapticFeedbackType: HapticFeedbackType) {
        play(
            when (hapticFeedbackType) {
                HapticFeedbackType.SegmentTick, HapticFeedbackType.SegmentFrequentTick, HapticFeedbackType.TextHandleMove,
                HapticFeedbackType.ToggleOff -> Feel.Tick
                HapticFeedbackType.ToggleOn, HapticFeedbackType.ContextClick, HapticFeedbackType.VirtualKey,
                HapticFeedbackType.KeyboardTap -> Feel.Tap
                HapticFeedbackType.LongPress -> Feel.Press
                HapticFeedbackType.GestureThresholdActivate, HapticFeedbackType.GestureEnd -> Feel.Threshold
                HapticFeedbackType.Confirm -> Feel.Success
                HapticFeedbackType.Reject -> Feel.Error
                else -> Feel.Tap
            },
        )
    }

    private fun play(feel: Feel) {
        val v = vibrator ?: return
        val effect = effects.getOrPut(feel) { effectOf(v, feel) } ?: return
        runCatching {
            if (Build.VERSION.SDK_INT >= 33) v.vibrate(effect, VibrationAttributes.createForUsage(VibrationAttributes.USAGE_TOUCH))
            else @Suppress("DEPRECATION") v.vibrate(effect, AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ASSISTANCE_SONIFICATION).build())
        }
    }

    private fun effectOf(v: Vibrator, feel: Feel): VibrationEffect? = runCatching {
        val tick = VibrationEffect.Composition.PRIMITIVE_TICK
        val click = VibrationEffect.Composition.PRIMITIVE_CLICK
        if (Build.VERSION.SDK_INT >= 30 && v.areAllPrimitivesSupported(tick, click)) {
            val c = VibrationEffect.startComposition()
            when (feel) {
                Feel.Tick -> c.addPrimitive(tick, 0.6f)
                Feel.Tap -> c.addPrimitive(click, 0.5f)
                Feel.Press -> c.addPrimitive(click, 1f)
                Feel.Threshold -> c.addPrimitive(tick, 1f)
                Feel.Success -> c.addPrimitive(click, 0.5f).addPrimitive(click, 1f, 70)
                Feel.Error -> c.addPrimitive(click, 1f).addPrimitive(click, 1f, 60).addPrimitive(click, 1f, 60)
            }
            c.compose()
        } else when (feel) {
            Feel.Tick, Feel.Threshold -> VibrationEffect.createPredefined(VibrationEffect.EFFECT_TICK)
            Feel.Tap -> VibrationEffect.createPredefined(VibrationEffect.EFFECT_CLICK)
            Feel.Press -> VibrationEffect.createPredefined(VibrationEffect.EFFECT_HEAVY_CLICK)
            Feel.Success -> VibrationEffect.createPredefined(VibrationEffect.EFFECT_DOUBLE_CLICK)
            Feel.Error -> VibrationEffect.createWaveform(longArrayOf(0, 30, 60, 30, 60, 30), -1)
        }
    }.getOrNull()
}
