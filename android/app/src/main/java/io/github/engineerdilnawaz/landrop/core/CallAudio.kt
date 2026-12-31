package io.github.engineerdilnawaz.landrop.core

import kotlinx.coroutines.flow.StateFlow

/** Where a call's sound plays, from the system's call audio: the earpiece by default, the speaker on request. */
interface CallAudio {
    /** True while the call plays through the loudspeaker. */
    val speaker: StateFlow<Boolean>
    fun setSpeaker(on: Boolean)
}
