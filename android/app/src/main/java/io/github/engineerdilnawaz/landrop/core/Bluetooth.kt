package io.github.engineerdilnawaz.landrop.core

import android.Manifest
import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothGattCallback
import android.bluetooth.BluetoothGattCharacteristic
import android.bluetooth.BluetoothGattServer
import android.bluetooth.BluetoothGattServerCallback
import android.bluetooth.BluetoothGattService
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothProfile
import android.bluetooth.le.AdvertiseCallback
import android.bluetooth.le.AdvertiseData
import android.bluetooth.le.AdvertiseSettings
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanFilter
import android.bluetooth.le.ScanResult
import android.bluetooth.le.ScanSettings
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.os.Build
import android.os.ParcelUuid
import io.github.engineerdilnawaz.landrop.crypto.PairCrypto
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withTimeoutOrNull
import java.security.SecureRandom
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import kotlin.coroutines.resume

/**
 * Bluetooth finds paired devices nearby where the Wi-Fi hides them, and swaps their addresses on the Wi-Fi, so they
 * connect there as usual. This phone advertises LANDrop's service (nothing about who it is), answers hellos written
 * to it, and, while a paired device is away, looks for others nearby. See Handshake for what goes over the air.
 *
 * Needs "Nearby devices" (Android 12 and later). Before that, looking would need the location permission, so an
 * older phone only lets itself be found: a laptop looking for it still finds it.
 */
@SuppressLint("MissingPermission")
class Bluetooth(
    private val context: Context,
    private val store: Store,
    private val scope: CoroutineScope,
    private val self: () -> NearbyInfo?,
    private val away: () -> List<PairedDevice>,
    /** Found nearby: what it said, and a way to ask it, over Bluetooth again, to open a direct link for this phone. */
    private val found: (NearbyInfo, askLink: suspend () -> LinkInfo?) -> Unit,
    /** Asked by paired phone `id` to open a direct link for it: its name and passphrase, or null not to. */
    private val openLink: (id: String) -> LinkInfo? = { null },
    /** The phone's Bluetooth name was changed in its settings. */
    private val onRenamed: () -> Unit = {},
) {
    private val manager = context.getSystemService(BluetoothManager::class.java)
    private val random = SecureRandom()
    private val keys = ConcurrentHashMap<String, ByteArray>()
    private fun keyOf(d: PairedDevice) = keys.getOrPut(d.publicKey) { PairCrypto.sharedKey(store.identity, d.publicKey) }

    private var server: BluetoothGattServer? = null
    private var advertiser: AdvertiseCallback? = null
    private var scanner: ScanCallback? = null
    private var watching = false
    /**
     * Looking pauses while the screen is off: a phone in a pocket for days with a laptop away would scan all that
     * time. It still advertises, so a laptop or phone looking finds it; it looks again once the screen is on.
     */
    @Volatile private var screenOn = true
    // As the one answering: per device, the challenge it was given, what it wrote, and the answer to read.
    private val challenges = ConcurrentHashMap<String, ByteArray>()
    private val hellos = ConcurrentHashMap<String, ByteArray>()
    private val replies = ConcurrentHashMap<String, ByteArray>()
    private val tried = HashMap<String, Long>()
    private val one = Mutex()

    /** Whether Bluetooth can help here: the Devices screen asks for what's missing. */
    enum class State { Unsupported, NotAllowed, Off, On }
    private val _state = MutableStateFlow(State.Off)
    val state: StateFlow<State> = _state

    fun refresh() {
        val adapter = manager?.adapter
        _state.value = when {
            adapter == null || !context.packageManager.hasSystemFeature(PackageManager.FEATURE_BLUETOOTH_LE) -> State.Unsupported
            !allowed() -> State.NotAllowed
            !adapter.isEnabled -> State.Off
            else -> State.On
        }
    }

    /**
     * The name the phone's person gave it in Bluetooth settings, like "Sam's Galaxy": often more theirs than the
     * model name. Null until "Nearby devices" is allowed.
     */
    fun name(): String? = if (!allowed()) null else try {
        manager?.adapter?.name?.takeIf { it.isNotBlank() }
    } catch (_: SecurityException) {
        null
    }

    fun allowed(): Boolean = Build.VERSION.SDK_INT < Build.VERSION_CODES.S || NEEDED.all {
        context.checkSelfPermission(it) == PackageManager.PERMISSION_GRANTED
    }

    /**
     * Whether to ask Android to turn Bluetooth on: allowed and off, read now, not from [state], which may not have caught
     * up with a permission just answered. Asking without "Nearby devices" is refused, and closed the app.
     */
    fun canAskOn(): Boolean = allowed() && runCatching { manager?.adapter?.isEnabled == false }.getOrDefault(false)

    /** Starts what it can: called at start, once "Nearby devices" is allowed, and when Bluetooth comes on. */
    @Synchronized
    fun start() {
        if (!watching) {
            watching = true
            context.registerReceiver(object : BroadcastReceiver() {
                override fun onReceive(c: Context, i: Intent) {
                    if (i.action == BluetoothAdapter.ACTION_LOCAL_NAME_CHANGED) return onRenamed()
                    if (i.action == Intent.ACTION_SCREEN_OFF || i.action == Intent.ACTION_SCREEN_ON) {
                        screenOn = i.action == Intent.ACTION_SCREEN_ON
                        return update()
                    }
                    when (i.getIntExtra(BluetoothAdapter.EXTRA_STATE, 0)) {
                        BluetoothAdapter.STATE_ON -> start()
                        BluetoothAdapter.STATE_TURNING_OFF, BluetoothAdapter.STATE_OFF -> stop()
                    }
                }
            }, IntentFilter(BluetoothAdapter.ACTION_STATE_CHANGED).apply {
                addAction(BluetoothAdapter.ACTION_LOCAL_NAME_CHANGED)
                addAction(Intent.ACTION_SCREEN_OFF)
                addAction(Intent.ACTION_SCREEN_ON)
            })
        }
        refresh()
        val adapter = manager?.adapter ?: return
        if (!allowed() || !adapter.isEnabled || server != null) return
        server = manager.openGattServer(context, serving) ?: return
        server!!.addService(BluetoothGattService(SERVICE, BluetoothGattService.SERVICE_TYPE_PRIMARY).apply {
            addCharacteristic(BluetoothGattCharacteristic(CHALLENGE, BluetoothGattCharacteristic.PROPERTY_READ, BluetoothGattCharacteristic.PERMISSION_READ))
            addCharacteristic(BluetoothGattCharacteristic(HELLO,
                BluetoothGattCharacteristic.PROPERTY_READ or BluetoothGattCharacteristic.PROPERTY_WRITE,
                BluetoothGattCharacteristic.PERMISSION_READ or BluetoothGattCharacteristic.PERMISSION_WRITE))
        })
        advertiser = object : AdvertiseCallback() {}
        adapter.bluetoothLeAdvertiser?.startAdvertising(
            AdvertiseSettings.Builder().setAdvertiseMode(AdvertiseSettings.ADVERTISE_MODE_LOW_POWER).setConnectable(true).setTimeout(0).build(),
            // Only the service: no name, nothing that says whose it is.
            AdvertiseData.Builder().addServiceUuid(ParcelUuid(SERVICE)).setIncludeDeviceName(false).setIncludeTxPowerLevel(false).build(),
            advertiser,
        )
        update()
    }

    @Synchronized
    private fun stop() {
        val adapter = manager?.adapter
        advertiser?.let { adapter?.bluetoothLeAdvertiser?.stopAdvertising(it) }
        scanner?.let { adapter?.bluetoothLeScanner?.stopScan(it) }
        server?.close()
        advertiser = null
        scanner = null
        server = null
        refresh()
    }

    /** Looks while a paired device is away, and stops once none is: looking costs battery. */
    @Synchronized
    fun update() {
        val adapter = manager?.adapter ?: return
        val canLook = server != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && allowed() && adapter.isEnabled
        val look = canLook && screenOn && away().any { !it.unpaired }
        if (look && scanner == null) {
            val callback = object : ScanCallback() {
                override fun onScanResult(type: Int, result: ScanResult) {
                    scope.launch { meet(result.device) }
                }
            }
            scanner = callback
            adapter.bluetoothLeScanner?.startScan(
                listOf(ScanFilter.Builder().setServiceUuid(ParcelUuid(SERVICE)).build()),
                ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_LOW_POWER).build(),
                callback,
            )
        } else if (!look && scanner != null) {
            adapter.bluetoothLeScanner?.stopScan(scanner)
            scanner = null
        }
    }

    private suspend fun meet(device: BluetoothDevice) {
        val now = System.currentTimeMillis()
        synchronized(tried) {
            if (now - (tried[device.address] ?: Long.MIN_VALUE / 2) < RETRY_MS) return
            tried.entries.removeAll { now - it.value >= RETRY_MS }
            tried[device.address] = now
        }
        val wanted = away().filter { !it.unpaired }.take(Handshake.MAX_HINTS).map { it.id to keyOf(it) }
        if (wanted.isEmpty()) return
        one.withLock {
            var challenge = ByteArray(0)
            val reply = exchange(device) { c -> challenge = c; Handshake.hello(c, wanted.map { it.second }) } ?: return
            val info = Handshake.opened(reply, challenge, wanted) ?: return
            val key = wanted.first { it.first == info.id }
            found(info) { askLink(device, key) }
        }
    }

    /** Asks the paired phone found as `device` to open a direct link for this phone: its name and passphrase. */
    private suspend fun askLink(device: BluetoothDevice, key: Pair<String, ByteArray>): LinkInfo? = one.withLock {
        var challenge = ByteArray(0)
        val reply = exchange(device) { c -> challenge = c; Handshake.hello(c, listOf(key.second), link = true) } ?: return@withLock null
        Handshake.opened(reply, challenge, listOf(key))?.link
    }

    /** Connects to one nearby, reads its challenge, writes our hello, and reads the answer. Null when any step fails. */
    private suspend fun exchange(device: BluetoothDevice, hello: (ByteArray) -> ByteArray): ByteArray? = withTimeoutOrNull(15_000) {
        suspendCancellableCoroutine { done ->
            var finished = false
            var gatt: BluetoothGatt? = null
            fun finish(g: BluetoothGatt?, value: ByteArray?) {
                if (finished) return
                finished = true
                g?.disconnect()
                g?.close()
                done.resume(value)
            }
            fun read(g: BluetoothGatt, id: UUID) {
                val c = g.getService(SERVICE)?.getCharacteristic(id) ?: return finish(g, null)
                if (!g.readCharacteristic(c)) finish(g, null)
            }
            fun got(g: BluetoothGatt, c: BluetoothGattCharacteristic, value: ByteArray, status: Int) {
                if (status != BluetoothGatt.GATT_SUCCESS) return finish(g, null)
                when (c.uuid) {
                    CHALLENGE -> {
                        val h = g.getService(SERVICE)?.getCharacteristic(HELLO) ?: return finish(g, null)
                        val bytes = hello(value)
                        val sent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                            g.writeCharacteristic(h, bytes, BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT) == BluetoothGatt.GATT_SUCCESS
                        } else {
                            @Suppress("DEPRECATION")
                            h.writeType = BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT
                            @Suppress("DEPRECATION")
                            h.value = bytes
                            @Suppress("DEPRECATION")
                            g.writeCharacteristic(h)
                        }
                        if (!sent) finish(g, null)
                    }
                    HELLO -> finish(g, value)
                }
            }
            val callback = object : BluetoothGattCallback() {
                override fun onConnectionStateChange(g: BluetoothGatt, status: Int, state: Int) {
                    if (state == BluetoothProfile.STATE_CONNECTED) { if (!g.requestMtu(517)) g.discoverServices() }
                    else if (state == BluetoothProfile.STATE_DISCONNECTED) finish(g, null)
                }
                override fun onMtuChanged(g: BluetoothGatt, mtu: Int, status: Int) { g.discoverServices() }
                override fun onServicesDiscovered(g: BluetoothGatt, status: Int) { read(g, CHALLENGE) }
                override fun onCharacteristicRead(g: BluetoothGatt, c: BluetoothGattCharacteristic, value: ByteArray, status: Int) = got(g, c, value, status)
                @Deprecated("Before Android 13")
                override fun onCharacteristicRead(g: BluetoothGatt, c: BluetoothGattCharacteristic, status: Int) {
                    @Suppress("DEPRECATION")
                    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) got(g, c, c.value ?: ByteArray(0), status)
                }
                override fun onCharacteristicWrite(g: BluetoothGatt, c: BluetoothGattCharacteristic, status: Int) {
                    if (status == BluetoothGatt.GATT_SUCCESS) read(g, HELLO) else finish(g, null)
                }
            }
            gatt = device.connectGatt(context, false, callback, BluetoothDevice.TRANSPORT_LE)
            done.invokeOnCancellation { gatt?.close() }
        }
    }

    private val serving = object : BluetoothGattServerCallback() {
        override fun onCharacteristicReadRequest(device: BluetoothDevice, requestId: Int, offset: Int, c: BluetoothGattCharacteristic) {
            val who = device.address
            val value = when (c.uuid) {
                CHALLENGE -> {
                    if (offset == 0) {
                        challenges[who] = ByteArray(Handshake.CHALLENGE_BYTES).also(random::nextBytes)
                        hellos[who] = ByteArray(0)
                        replies.remove(who)
                    }
                    challenges[who]
                }
                HELLO -> {
                    val challenge = challenges[who]
                    if (offset == 0 && challenge != null) {
                        val devices = store.paired().filter { !it.unpaired }
                        val paired = devices.map(::keyOf)
                        val me = self()
                        replies[who] = if (me == null) ByteArray(0) else Handshake.answer(challenge, hellos[who] ?: ByteArray(0), paired, me) { key ->
                            devices.firstOrNull { keyOf(it).contentEquals(key) }?.let { openLink(it.id) }
                        }
                    }
                    replies[who]
                }
                else -> null
            }
            val server = server ?: return
            if (value == null || offset > value.size) server.sendResponse(device, requestId, BluetoothGatt.GATT_INVALID_OFFSET, offset, null)
            else server.sendResponse(device, requestId, BluetoothGatt.GATT_SUCCESS, offset, value.copyOfRange(offset, value.size))
        }

        override fun onCharacteristicWriteRequest(
            device: BluetoothDevice, requestId: Int, c: BluetoothGattCharacteristic,
            preparedWrite: Boolean, responseNeeded: Boolean, offset: Int, value: ByteArray?,
        ) {
            val who = device.address
            val before = if (offset == 0) ByteArray(0) else hellos[who] ?: ByteArray(0)
            val ok = c.uuid == HELLO && value != null && offset <= before.size && offset + value.size <= MAX_VALUE
            if (ok) hellos[who] = before.copyOf(offset) + value!!
            if (responseNeeded) server?.sendResponse(device, requestId, if (ok) BluetoothGatt.GATT_SUCCESS else BluetoothGatt.GATT_INVALID_OFFSET, offset, value)
        }

        override fun onExecuteWrite(device: BluetoothDevice, requestId: Int, execute: Boolean) {
            server?.sendResponse(device, requestId, BluetoothGatt.GATT_SUCCESS, 0, null)
        }
    }

    companion object {
        val SERVICE: UUID = UUID.fromString("8f3a6c10-5b2e-4d7a-9c41-6e2f0b7d1a30")
        val CHALLENGE: UUID = UUID.fromString("8f3a6c10-5b2e-4d7a-9c41-6e2f0b7d1a31")
        val HELLO: UUID = UUID.fromString("8f3a6c10-5b2e-4d7a-9c41-6e2f0b7d1a32")
        /** A nearby device that didn't lead to one being looked for isn't asked again for this long. */
        const val RETRY_MS = 120_000L
        private const val MAX_VALUE = 512
        /**
         * "Nearby devices", on Android 12 and later. On Android 17 the local network is part of it too: asked with
         * the rest, so allowing it again also lets LANDrop find devices on the Wi-Fi.
         */
        private val NEEDED = when {
            Build.VERSION.SDK_INT >= 37 -> arrayOf(Manifest.permission.BLUETOOTH_SCAN, Manifest.permission.BLUETOOTH_ADVERTISE, Manifest.permission.BLUETOOTH_CONNECT, "android.permission.ACCESS_LOCAL_NETWORK")
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.S -> arrayOf(Manifest.permission.BLUETOOTH_SCAN, Manifest.permission.BLUETOOTH_ADVERTISE, Manifest.permission.BLUETOOTH_CONNECT)
            else -> emptyArray()
        }
        /**
         * What's asked for: those, and on Android 13 and later what a direct link between phones needs, in the same
         * "Nearby devices". Bluetooth works without that last one, so it isn't needed for it (allowed()).
         */
        val PERMISSIONS = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) NEEDED + Manifest.permission.NEARBY_WIFI_DEVICES else NEEDED
    }
}
