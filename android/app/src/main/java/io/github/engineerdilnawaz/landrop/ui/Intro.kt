package io.github.engineerdilnawaz.landrop.ui

import android.graphics.drawable.AnimatedVectorDrawable
import android.graphics.drawable.Animatable2
import android.graphics.drawable.Drawable
import android.widget.ImageView
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Modifier
import androidx.compose.ui.viewinterop.AndroidView
import io.github.engineerdilnawaz.landrop.R

/**
 * The opening, when the app starts fresh: on the same background as Android's own splash (so there's no seam), the
 * A and V draw in crossed, then the name grows out of them, AirVite, and fades into the app, already loaded behind it.
 * About 2.7 s; a tap skips it.
 *
 * It's an animated vector (intro_green / intro_purple), which Android plays on its render thread: it stays smooth
 * even while the app is busy starting up on the main thread, as it is right then.
 */
@Composable
fun Intro(purple: Boolean, onDone: () -> Unit) {
    val done by rememberUpdatedState(onDone)
    AndroidView(
        factory = { context ->
            ImageView(context).apply {
                scaleType = ImageView.ScaleType.CENTER_CROP
                setOnClickListener { done() }
                val intro = context.getDrawable(if (purple) R.drawable.intro_purple else R.drawable.intro_green) as? AnimatedVectorDrawable
                if (intro == null) post { done() }
                else {
                    setImageDrawable(intro)
                    intro.registerAnimationCallback(object : Animatable2.AnimationCallback() {
                        override fun onAnimationEnd(drawable: Drawable?) { done() }
                    })
                    intro.start()
                }
            }
        },
        modifier = Modifier.fillMaxSize(),
    )
}
