package io.github.engineerdilnawaz.landrop.core

import android.content.Context
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.os.Build
import android.util.Log
import java.net.Inet4Address
import java.util.concurrent.Executors
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update

/** Another LANDrop heard on the Wi-Fi, and where it answers now; `photo` is the version of its photo, when it has one. */
data class Seen(val id: String, val name: String, val url: String, val v: Int, val face: String?, val photo: Long? = null)

/**
 * Finding LANDrops by who they are rather than where they are, over Bonjour (`_landrop._tcp`), as the laptops do
 * (apps/lan-server/src/discovery.ts): each announces its id, name and protocol version in TXT, and hears the others'.
 */
class Discovery(context: Context) {
    private val nsd = context.getSystemService(NsdManager::class.java)
    private val executor = Executors.newSingleThreadExecutor()
    private val _heard = MutableStateFlow<Map<String, Seen>>(emptyMap())
    /** The LANDrops here now, by id. */
    val heard: StateFlow<Map<String, Seen>> = _heard
    private var mine: String? = null
    private var registered: NsdManager.RegistrationListener? = null
    private var announced: List<Any?>? = null
    /** Which id each Bonjour service name stands for, so a lost service can be dropped by id. */
    private val ids = java.util.concurrent.ConcurrentHashMap<String, String>()
    private val watching = java.util.concurrent.ConcurrentHashMap<String, NsdManager.ServiceInfoCallback>()
    private val _blocked = MutableStateFlow(false)
    /**
     * Android won't let LANDrop use the Wi-Fi's local network: on Android 17 that's part of "Nearby devices", so
     * turning that off in Settings stops Bonjour too. Nothing is found or announced until it's allowed again.
     */
    val blocked: StateFlow<Boolean> = _blocked
    private var browsingOn = false
    private var restarting = false

    /** Announcing again with something new replaces the last announcement. */
    @Synchronized
    fun announce(id: String, name: String, port: Int, photo: Long?) {
        val key = listOf(id, name, port, photo)
        if (key == announced) return
        announced = key
        mine = id
        registered?.let { runCatching { nsd.unregisterService(it) } }
        registered = null
        val info = NsdServiceInfo().apply {
            // Unique on the Wi-Fi by its id; the person's name travels in TXT.
            serviceName = "LANDrop ${id.take(12)}"
            serviceType = TYPE
            setPort(port)
            setAttribute("id", id)
            setAttribute("name", name)
            setAttribute("v", PROTOCOL_VERSION.toString())
            setAttribute("f", id)
            // So the laptops draw this as a phone.
            setAttribute("k", "phone")
            // When it changes, the others fetch the photo again.
            photo?.let { setAttribute("a", it.toString()) }
        }
        val listener = object : NsdManager.RegistrationListener {
            override fun onServiceRegistered(info: NsdServiceInfo) {}
            override fun onRegistrationFailed(info: NsdServiceInfo, code: Int) = Log.w(TAG, "announce failed: $code").let {}
            override fun onServiceUnregistered(info: NsdServiceInfo) {}
            override fun onUnregistrationFailed(info: NsdServiceInfo, code: Int) {}
        }
        if (!allowedTo { nsd.registerService(info, NsdManager.PROTOCOL_DNS_SD, listener) }) {
            // Announced again once it's allowed.
            announced = null
            return
        }
        registered = listener
    }

    /** Runs one Bonjour call; false, and marked blocked, when Android won't allow the local network. */
    private fun allowedTo(call: () -> Unit): Boolean = try {
        call()
        _blocked.value = false
        true
    } catch (e: SecurityException) {
        Log.w(TAG, "local network not allowed: ${e.message}")
        _blocked.value = true
        false
    } catch (e: Exception) {
        // Android's own refusals (a listener it still holds, a service it can't take): some come on its thread, where
        // a throw would close the app. Tried again at the next rescan.
        Log.w(TAG, "Bonjour refused: ${e.message}")
        false
    }

    private val browsing = object : NsdManager.DiscoveryListener {
        override fun onStartDiscoveryFailed(type: String, code: Int) {
            Log.w(TAG, "browse failed: $code")
            // Tried again when "Nearby devices" is allowed: on Android 17 its refusal arrives here, not as an exception.
            synchronized(this@Discovery) { browsingOn = false }
        }
        // Still browsing: a rescan waiting on the stop would otherwise wait for good, and every later one with it.
        override fun onStopDiscoveryFailed(type: String, code: Int) { synchronized(this@Discovery) { restarting = false } }
        override fun onDiscoveryStarted(type: String) {}
        override fun onDiscoveryStopped(type: String) {
            synchronized(this@Discovery) {
                browsingOn = false
                if (restarting) { restarting = false; start() }
            }
        }
        override fun onServiceFound(info: NsdServiceInfo) = resolve(info)
        override fun onServiceLost(info: NsdServiceInfo) = lost(info.serviceName)
    }

    /** Starts listening, and again once the local network is allowed after being blocked. */
    @Synchronized
    fun start() {
        if (browsingOn) return
        browsingOn = allowedTo { nsd.discoverServices(TYPE, NsdManager.PROTOCOL_DNS_SD, browsing) }
    }

    /** Listens afresh, as after a change of Wi-Fi Android can leave browsing on the network that was. */
    @Synchronized
    fun rescan() {
        if (!browsingOn || restarting) return start()
        restarting = true
        if (runCatching { nsd.stopServiceDiscovery(browsing) }.isFailure) { restarting = false; browsingOn = false; start() }
    }

    /** Takes in a resolved service: its TXT says who it is, its address where. */
    private fun heard(info: NsdServiceInfo) {
        val txt = info.attributes.mapValues { (_, v) -> v?.decodeToString() }
        val id = txt["id"] ?: return Log.i(TAG, "resolved ${info.serviceName} without an id: dropped").let {}
        if (id == mine) return
        val addresses = if (Build.VERSION.SDK_INT >= 34) info.hostAddresses else listOfNotNull(info.host)
        // Logged, as the journal can't tell this apart from Bonjour never hearing it (a Huawei on Android 12 didn't).
        val address = addresses.firstOrNull { it is Inet4Address } ?: return Log.i(TAG, "resolved ${info.serviceName} with no IPv4 address ($addresses): dropped").let {}
        ids[info.serviceName] = id
        hear(Seen(id, txt["name"] ?: info.serviceName, "http://${address.hostAddress}:${info.port}", txt["v"]?.toIntOrNull() ?: 0, txt["f"], txt["a"]?.toLongOrNull()?.takeIf { it > 0 }))
    }

    /** Also how a device is learned of without Bonjour: a request from it, or one added by address. */
    fun hear(seen: Seen) = _heard.update { it + (seen.id to seen) }

    fun gone(id: String) = _heard.update { it - id }

    private fun lost(serviceName: String) {
        ids.remove(serviceName)?.let(::gone)
        if (Build.VERSION.SDK_INT >= 34) watching.remove(serviceName)?.let { runCatching { nsd.unregisterServiceInfoCallback(it) } }
    }

    private fun resolve(info: NsdServiceInfo) {
        if (Build.VERSION.SDK_INT >= 34) {
            // Kept up to date as it changes address or name, until it's lost.
            if (watching.containsKey(info.serviceName)) return
            val callback = object : NsdManager.ServiceInfoCallback {
                override fun onServiceInfoCallbackRegistrationFailed(code: Int) = Log.i(TAG, "watching ${info.serviceName} failed: $code").let {}
                override fun onServiceUpdated(updated: NsdServiceInfo) = heard(updated)
                override fun onServiceLost() = lost(info.serviceName)
                override fun onServiceInfoCallbackUnregistered() {}
            }
            watching[info.serviceName] = callback
            if (!allowedTo { nsd.registerServiceInfoCallback(info, executor, callback) }) watching.remove(info.serviceName)
        } else {
            // Before Android 14 one resolve runs at a time.
            executor.execute {
                val done = java.util.concurrent.CountDownLatch(1)
                val asked = allowedTo {
                    @Suppress("DEPRECATION")
                    nsd.resolveService(info, object : NsdManager.ResolveListener {
                        override fun onResolveFailed(info: NsdServiceInfo, code: Int) = Log.i(TAG, "resolve of ${info.serviceName} failed: $code").also { done.countDown() }.let {}
                        override fun onServiceResolved(info: NsdServiceInfo) = heard(info).also { done.countDown() }
                    })
                }
                if (!asked) return@execute
                if (!done.await(5, java.util.concurrent.TimeUnit.SECONDS)) Log.i(TAG, "resolve of ${info.serviceName} got no answer in 5s")
            }
        }
    }

    companion object {
        /** A test build has its own service type, so it and real AirVites never find each other (the laptops' "airvite-test"). */
        private val TYPE = if (Net.TEST_NETWORK) "_airvite-test._tcp" else "_landrop._tcp"
        private const val TAG = "LANDrop"
    }
}
