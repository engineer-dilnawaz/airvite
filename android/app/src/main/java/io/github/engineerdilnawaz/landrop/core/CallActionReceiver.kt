package io.github.engineerdilnawaz.landrop.core

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import io.github.engineerdilnawaz.landrop.LanDropApp

/** Decline on an incoming call's notification: turned down, if that call is still the one ringing. */
class CallActionReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        runCatching {
            val calls = (context.applicationContext as LanDropApp).node.calls
            val s = calls.state.value
            if (s is CallState.Incoming && s.id == intent.getStringExtra(CALL)) calls.decline()
        }
    }

    companion object {
        const val CALL = "call"
    }
}
