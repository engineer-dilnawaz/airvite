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
 * primitives where the phone has them, its predefined clicks where it has those, and short pulses of our own where
 * it has neither. They count as touch feedback, so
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
        } else if (predefined(v)) when (feel) {
            Feel.Tick, Feel.Threshold -> VibrationEffect.createPredefined(VibrationEffect.EFFECT_TICK)
            Feel.Tap -> VibrationEffect.createPredefined(VibrationEffect.EFFECT_CLICK)
            Feel.Press -> VibrationEffect.createPredefined(VibrationEffect.EFFECT_HEAVY_CLICK)
            Feel.Success -> VibrationEffect.createPredefined(VibrationEffect.EFFECT_DOUBLE_CLICK)
            Feel.Error -> VibrationEffect.createWaveform(longArrayOf(0, 30, 60, 30, 60, 30), -1)
        } else pulses(v, feel)
    }.getOrNull()

    /**
     * Whether the phone plays the predefined clicks. Some don't (a Huawei on Android 12 felt nothing at all): asked
     * where Android can say, and taken as yes on Android 10, where it can't.
     */
    private fun predefined(v: Vibrator): Boolean = Build.VERSION.SDK_INT < 30 || v.areAllEffectsSupported(
        VibrationEffect.EFFECT_TICK, VibrationEffect.EFFECT_CLICK, VibrationEffect.EFFECT_HEAVY_CLICK, VibrationEffect.EFFECT_DOUBLE_CLICK,
    ) == Vibrator.VIBRATION_EFFECT_SUPPORT_YES

    /** The same feels as short pulses, which every vibrator plays: stronger or longer where it can't vary strength. */
    private fun pulses(v: Vibrator, feel: Feel): VibrationEffect {
        val strength = v.hasAmplitudeControl()
        fun one(ms: Long, amplitude: Int) = VibrationEffect.createOneShot(ms, if (strength) amplitude else VibrationEffect.DEFAULT_AMPLITUDE)
        return when (feel) {
            Feel.Tick -> one(if (strength) 12 else 10, 110)
            Feel.Threshold -> one(if (strength) 14 else 12, 200)
            Feel.Tap -> one(if (strength) 18 else 14, 170)
            Feel.Press -> one(30, 255)
            Feel.Success -> if (strength) VibrationEffect.createWaveform(longArrayOf(0, 16, 70, 24), intArrayOf(0, 140, 0, 255), -1)
                else VibrationEffect.createWaveform(longArrayOf(0, 14, 70, 20), -1)
            Feel.Error -> VibrationEffect.createWaveform(longArrayOf(0, 30, 60, 30, 60, 30), -1)
        }
    }
}
