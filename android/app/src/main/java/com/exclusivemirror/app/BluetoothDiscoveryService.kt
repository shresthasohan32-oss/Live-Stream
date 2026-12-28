package com.exclusivemirror.app

import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothManager
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanResult
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.content.ContextCompat

data class DiscoveredBluetoothPeer(
    val name: String,
    val address: String,
    val rssi: Int?
)

/**
 * Native Android Bluetooth / BLE discovery service (discovery & pairing metadata only).
 * Screen video is NEVER streamed over Bluetooth — mirroring always hands off to Wi-Fi WebRTC.
 */
class BluetoothDiscoveryService(private val context: Context) {
    private val btManager = context.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager
    private val adapter: BluetoothAdapter? = btManager?.adapter
    private var activeCallback: ScanCallback? = null
    private val peers = mutableMapOf<String, DiscoveredBluetoothPeer>()

    fun isSupported(): Boolean = adapter != null

    fun isEnabled(): Boolean = adapter?.isEnabled == true

    fun hasPermissions(): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            ContextCompat.checkSelfPermission(context, android.Manifest.permission.BLUETOOTH_SCAN) == PackageManager.PERMISSION_GRANTED &&
                ContextCompat.checkSelfPermission(context, android.Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED
        } else {
            ContextCompat.checkSelfPermission(context, android.Manifest.permission.BLUETOOTH) == PackageManager.PERMISSION_GRANTED
        }
    }

    @SuppressLint("MissingPermission")
    fun listBondedDevices(): List<DiscoveredBluetoothPeer> {
        if (!hasPermissions() || !isEnabled()) return emptyList()
        return adapter?.bondedDevices?.map { device ->
            DiscoveredBluetoothPeer(
                name = device.name ?: "Paired Device",
                address = device.address,
                rssi = null
            )
        } ?: emptyList()
    }

    @SuppressLint("MissingPermission")
    fun startBleScan(onUpdated: (List<DiscoveredBluetoothPeer>) -> Unit, onError: (String) -> Unit) {
        if (adapter == null) {
            onError("Bluetooth hardware is not available on this device.")
            return
        }
        if (!adapter.isEnabled) {
            onError("Bluetooth is turned off. Enable Bluetooth in Android Settings.")
            return
        }
        if (!hasPermissions()) {
            onError("Grant Nearby Devices / Bluetooth permissions first.")
            return
        }

        val scanner = adapter.bluetoothLeScanner
        if (scanner == null) {
            onError("BLE scanner is unavailable. Use Wi-Fi QR handoff instead.")
            return
        }

        stopBleScan()
        peers.clear()
        listBondedDevices().forEach { peers[it.address] = it }
        onUpdated(peers.values.toList())

        val callback = object : ScanCallback() {
            override fun onScanResult(callbackType: Int, result: ScanResult) {
                val device = result.device ?: return
                val addr = device.address ?: return
                val name = runCatching { device.name }.getOrNull() ?: "Bluetooth Peer"
                peers[addr] = DiscoveredBluetoothPeer(name = name, address = addr, rssi = result.rssi)
                onUpdated(peers.values.toList())
            }

            override fun onScanFailed(errorCode: Int) {
                onError("Bluetooth scan failed (code $errorCode).")
            }
        }
        activeCallback = callback
        runCatching { scanner.startScan(callback) }.onFailure { err ->
            onError(err.message ?: "Unable to start Bluetooth scan.")
        }
    }

    @SuppressLint("MissingPermission")
    fun stopBleScan() {
        val cb = activeCallback ?: return
        activeCallback = null
        if (hasPermissions()) {
            runCatching { adapter?.bluetoothLeScanner?.stopScan(cb) }
        }
    }
}
