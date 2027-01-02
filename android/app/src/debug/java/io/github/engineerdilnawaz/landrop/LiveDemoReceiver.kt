package io.github.engineerdilnawaz.landrop

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.util.Base64
import android.util.Log
import io.github.engineerdilnawaz.landrop.core.Message
import io.github.engineerdilnawaz.landrop.core.PROTOCOL_VERSION
import io.github.engineerdilnawaz.landrop.core.Seen
import io.github.engineerdilnawaz.landrop.core.pairChatId
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject

/**
 * Debug builds only: pairs this phone with a demo laptop on the same computer, for recording a real conversation between
 * the two with the emulator cut off from every network (adb reverse / adb forward join them).
 *   adb shell am broadcast -n io.github.engineerdilnawaz.landrop/.LiveDemoReceiver            logs "me <id> <public key>"
 *   adb shell am broadcast -n io.github.engineerdilnawaz.landrop/.LiveDemoReceiver --es link <base64 JSON>
 * The JSON: name (this phone's), id, key, laptop, url, photo, and messages [{id, mine, at, text}].
 */
class LiveDemoReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val node = (context.applicationContext as LanDropApp).node
        val store = node.store
        Log.i("LiveDemo", "me ${store.identity.id} ${store.identity.publicKey}")
        val link = JSONObject(String(Base64.decode(intent.getStringExtra("link") ?: return, Base64.DEFAULT)))
        keeping?.cancel()
        keeping = scope.launch {
            val id = link.getString("id")
            val laptop = link.getString("laptop")
            val chat = pairChatId(id)
            withContext(node.loop) {
                store.setSetting("name_source", "Own")
                store.setName(link.getString("name"))
                store.add(id, laptop, link.getString("key"), link.getString("url"))
                store.writableDatabase.execSQL("UPDATE chat_events SET at = at - 2592000000 WHERE device_id = ?", arrayOf<Any>(id))
                val said = link.getJSONArray("messages")
                for (i in 0 until said.length()) said.getJSONObject(i).let { m ->
                    val mine = m.getBoolean("mine")
                    store.addMessage(Message(m.getString("id"), chat, if (mine) "self" else id, if (mine) "You" else laptop, m.getLong("at"), m.getString("text"), null, delivered = true))
                }
                store.markRead(chat, "self", System.currentTimeMillis())
                store.markRead(chat, id, System.currentTimeMillis())
            }
            Log.i("LiveDemo", "linked $chat")
            while (true) {
                withContext(node.loop) { node.peers.sighted(Seen(id, laptop, link.getString("url"), PROTOCOL_VERSION, null, link.getLong("photo"))) }
                delay(5_000)
            }
        }
    }

    private companion object {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        var keeping: Job? = null
    }
}
