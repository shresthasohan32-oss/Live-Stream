package com.exclusivemirror.app

import android.app.Activity
import android.content.Intent
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.Gravity
import android.view.ViewGroup
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.launch

/**
 * Exclusive Mirror Native Android App — Dark Gaming UI (#050B16 / #0EA5E9)
 * matching the 4 connection tabs: USB Debugging, Wi-Fi, Wireless ADB, Bluetooth.
 */
class MainActivity : AppCompatActivity() {
    private lateinit var connectionManager: ConnectionManager
    private lateinit var networkDiscovery: NetworkDiscovery
    private lateinit var bluetoothService: BluetoothDiscoveryService
    private lateinit var webRtcEngine: WebRtcEngine

    private lateinit var statusLabel: TextView
    private lateinit var metricsLabel: TextView
    private lateinit var infoCardText: TextView
    private lateinit var serverInput: EditText
    private lateinit var roomCodeInput: EditText

    private var selectedMethod: ConnectionMethod = ConnectionMethod.WIFI

    private val permissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { results ->
        val denied = results.filterValues { !it }.keys
        if (denied.isNotEmpty()) {
            infoCardText.text = "Missing permissions: ${denied.joinToString()}. Grant them in Android Settings."
        } else {
            runBluetoothScan()
        }
    }

    private val mediaProjectionLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        if (result.resultCode == Activity.RESULT_OK && result.data != null) {
            val serverUrl = serverInput.text.toString().trim()
            val roomCode = roomCodeInput.text.toString().trim()
            if (serverUrl.isEmpty() || roomCode.length < 4) {
                infoCardText.text = "Enter the PC Server URL and 6-digit Pairing Room Code first."
                return@registerForActivityResult
            }
            connectionManager.saveTrustedHost(
                TrustedHost(
                    hostId = "wifi:$serverUrl",
                    name = serverUrl,
                    serverUrl = serverUrl,
                    transport = ConnectionMethod.WIFI,
                    lastConnectedMs = System.currentTimeMillis()
                )
            )
            webRtcEngine.startSession(serverUrl, roomCode, result.data!!)
        } else {
            statusLabel.text = "Permission denied"
            infoCardText.text = "Screen capture permission was cancelled. Tap Start Live Mirror to retry."
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        connectionManager = ConnectionManager(this)
        networkDiscovery = NetworkDiscovery(this)
        bluetoothService = BluetoothDiscoveryService(this)
        webRtcEngine = WebRtcEngine(this, connectionManager, networkDiscovery) { msg ->
            runOnUiThread { infoCardText.text = msg }
        }

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.parseColor("#050B16"))
            setPadding(40, 56, 40, 40)
        }

        val title = TextView(this).apply {
            text = "Exclusive Mirror"
            textSize = 24f
            setTextColor(Color.WHITE)
        }
        val subtitle = TextView(this).apply {
            text = "PRO STUDIO · Native Android Companion v2.0.5"
            textSize = 12f
            setTextColor(Color.parseColor("#38BDF8"))
            setPadding(0, 4, 0, 28)
        }

        statusLabel = TextView(this).apply {
            text = "Disconnected"
            textSize = 13f
            setTextColor(Color.parseColor("#FBBF24"))
        }
        metricsLabel = TextView(this).apply {
            text = "LAN IP: ${networkDiscovery.getActiveLanIpv4() ?: "Unavailable"}"
            textSize = 12f
            setTextColor(Color.parseColor("#94A3B8"))
            setPadding(0, 6, 0, 20)
        }

        val tabRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(0, 0, 0, 24)
        }
        ConnectionMethod.entries.forEach { method ->
            val btn = Button(this).apply {
                text = method.label.split(" ").first()
                textSize = 11f
                setTextColor(Color.WHITE)
                background = roundedBox(if (method == selectedMethod) "#0EA5E9" else "#0D1D34", 16f)
                setOnClickListener {
                    selectedMethod = method
                    renderMethodHint(method)
                }
            }
            tabRow.addView(btn, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
                setMargins(6, 0, 6, 0)
            })
        }

        serverInput = EditText(this).apply {
            hint = "PC Server URL (e.g. http://<pc-lan-ip>:3000)"
            setHintTextColor(Color.parseColor("#64748B"))
            setTextColor(Color.WHITE)
            background = roundedBox("#081322", 18f)
            setPadding(32, 26, 32, 26)
        }
        roomCodeInput = EditText(this).apply {
            hint = "6-Digit Pairing Room Code"
            setHintTextColor(Color.parseColor("#64748B"))
            setTextColor(Color.WHITE)
            background = roundedBox("#081322", 18f)
            setPadding(32, 26, 32, 26)
        }

        val startBtn = Button(this).apply {
            text = "Start Live Mirror"
            setTextColor(Color.WHITE)
            background = roundedBox("#0EA5E9", 24f)
            setOnClickListener { requestScreenCapture() }
        }
        val stopBtn = Button(this).apply {
            text = "Stop Mirror"
            setTextColor(Color.parseColor("#FCA5A5"))
            background = roundedBox("#2A141A", 24f)
            setOnClickListener { webRtcEngine.stopSession() }
        }

        infoCardText = TextView(this).apply {
            textSize = 13f
            setTextColor(Color.parseColor("#CBD5E1"))
            background = roundedBox("#081322", 20f)
            setPadding(32, 28, 32, 28)
        }

        root.addView(title)
        root.addView(subtitle)
        root.addView(statusLabel)
        root.addView(metricsLabel)
        root.addView(tabRow)
        root.addView(serverInput, marginLp(0, 14))
        root.addView(roomCodeInput, marginLp(0, 18))
        root.addView(startBtn, marginLp(0, 12))
        root.addView(stopBtn, marginLp(0, 20))
        root.addView(infoCardText)

        setContentView(ScrollView(this).apply {
            setBackgroundColor(Color.parseColor("#050B16"))
            addView(root)
        })

        renderMethodHint(selectedMethod)
        observeState()
        networkDiscovery.startNsdDiscovery { hosts ->
            if (hosts.isNotEmpty() && serverInput.text.isNullOrBlank()) {
                runOnUiThread {
                    val first = hosts.first()
                    serverInput.setText("http://${first.hostIp}:${first.port}")
                    infoCardText.text = "Discovered PC host ${first.serviceName} at ${first.hostIp}:${first.port}."
                }
            }
        }
    }

    private fun renderMethodHint(method: ConnectionMethod) {
        infoCardText.text = when (method) {
            ConnectionMethod.USB ->
                "USB Debugging: Plug your phone into the PC with a data cable and enable USB debugging in Developer options."
            ConnectionMethod.WIFI ->
                "Wi-Fi Mirror: Active LAN IP is ${networkDiscovery.getActiveLanIpv4() ?: "unavailable"}. Enter your PC URL and 6-digit pairing room code, then tap Start Live Mirror."
            ConnectionMethod.WIRELESS_ADB -> {
                startActivity(Intent(Settings.ACTION_APPLICATION_DEVELOPMENT_SETTINGS))
                "Wireless ADB: Open Developer options -> Wireless debugging to view your dynamic IP, Connect Port, and Pairing Code."
            }
            ConnectionMethod.BLUETOOTH -> {
                requestBluetoothScanWithPermissions()
                "Bluetooth Discovery: Scanning paired/nearby devices for discovery only. High-speed video always hands off to Wi-Fi WebRTC."
            }
        }
    }

    private fun requestBluetoothScanWithPermissions() {
        if (bluetoothService.hasPermissions()) {
            runBluetoothScan()
            return
        }
        val perms = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            arrayOf(android.Manifest.permission.BLUETOOTH_SCAN, android.Manifest.permission.BLUETOOTH_CONNECT)
        } else {
            arrayOf(android.Manifest.permission.BLUETOOTH)
        }
        permissionLauncher.launch(perms)
    }

    private fun runBluetoothScan() {
        bluetoothService.startBleScan(
            onUpdated = { peers ->
                runOnUiThread {
                    infoCardText.text = if (peers.isEmpty()) {
                        "Bluetooth ready. No nearby peers discovered yet — you can also enter the PC URL for Wi-Fi WebRTC."
                    } else {
                        "Bluetooth peers (video hands off to Wi-Fi WebRTC):\n" +
                            peers.joinToString("\n") { "• ${it.name} (${it.address})" }
                    }
                }
            },
            onError = { err -> runOnUiThread { infoCardText.text = err } }
        )
    }

    private fun requestScreenCapture() {
        val projMgr = getSystemService(MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
        mediaProjectionLauncher.launch(projMgr.createScreenCaptureIntent())
    }

    private fun observeState() {
        lifecycleScope.launch {
            connectionManager.session.collectLatest { sess ->
                statusLabel.text = sess?.let {
                    "${it.state.label} · ${it.transport.label}${it.lastError?.let { e -> " ($e)" } ?: ""}"
                } ?: "Disconnected"
            }
        }
        lifecycleScope.launch {
            connectionManager.metrics.collectLatest { m ->
                metricsLabel.text = if (m.active) {
                    "${m.width}x${m.height} · ${m.fps} FPS · ${m.bitrateMbps} Mbps · ${m.codec}"
                } else {
                    "LAN IP: ${networkDiscovery.getActiveLanIpv4() ?: "Unavailable"}"
                }
            }
        }
    }

    private fun roundedBox(hex: String, radius: Float) = GradientDrawable().apply {
        setColor(Color.parseColor(hex))
        cornerRadius = radius
    }

    private fun marginLp(top: Int, bottom: Int) =
        LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
            .apply { setMargins(0, top, 0, bottom) }

    override fun onDestroy() {
        super.onDestroy()
        networkDiscovery.stopNsdDiscovery()
        bluetoothService.stopBleScan()
        webRtcEngine.stopSession()
    }
}
