package com.exclusivemirror.app

import android.content.Context
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.min
import kotlin.math.pow

enum class ConnectionMethod(val label: String) {
    USB("USB Debugging"),
    WIFI("Wi-Fi"),
    WIRELESS_ADB("Wireless ADB"),
    BLUETOOTH("Bluetooth")
}

enum class ConnectionState(val label: String) {
    SEARCHING("Searching"),
    DEVICE_DETECTED("Device detected"),
    PAIRING_REQUIRED("Pairing required"),
    CONNECTING("Connecting"),
    CONNECTED("Connected"),
    STARTING_STREAM("Starting stream"),
    STREAMING("Streaming"),
    RECONNECTING("Reconnecting"),
    DISCONNECTED("Disconnected"),
    PERMISSION_DENIED("Permission denied"),
    CONNECTION_FAILED("Connection failed")
}

data class ManagedSession(
    val deviceId: String,
    val name: String,
    val transport: ConnectionMethod,
    val endpoint: String? = null,
    val state: ConnectionState = ConnectionState.DISCONNECTED,
    val authorized: Boolean = false,
    val lastError: String? = null,
    val retryAttempt: Int = 0,
    val maxRetries: Int = 4,
    val updatedAtMs: Long = System.currentTimeMillis()
)

data class LiveStreamMetrics(
    val active: Boolean = false,
    val width: Int = 0,
    val height: Int = 0,
    val fps: Int = 0,
    val bitrateMbps: Double = 0.0,
    val latencyMs: Long? = null,
    val packetLossPercent: Double = 0.0,
    val candidateType: String = "unknown",
    val codec: String = "H264",
    val networkQuality: String = "unknown"
)

data class TrustedHost(
    val hostId: String,
    val name: String,
    val serverUrl: String,
    val transport: ConnectionMethod,
    val lastConnectedMs: Long
)

/**
 * Shared 11-state Android Device Connection Manager with session deduplication,
 * trusted host persistence, and bounded exponential backoff recovery.
 */
class ConnectionManager(context: Context) {
    private val prefs = context.getSharedPreferences("em_connection_store", Context.MODE_PRIVATE)
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val retryJobs = mutableMapOf<String, Job>()

    private val _session = MutableStateFlow<ManagedSession?>(null)
    val session: StateFlow<ManagedSession?> = _session.asStateFlow()

    private val _metrics = MutableStateFlow(LiveStreamMetrics())
    val metrics: StateFlow<LiveStreamMetrics> = _metrics.asStateFlow()

    fun updateSession(
        deviceId: String,
        name: String,
        transport: ConnectionMethod,
        state: ConnectionState,
        endpoint: String? = null,
        authorized: Boolean = false,
        lastError: String? = null
    ) {
        if (state == ConnectionState.CONNECTED || state == ConnectionState.STREAMING || state == ConnectionState.DISCONNECTED) {
            cancelRetry(deviceId)
        }
        val prev = _session.value
        val resetRetry = state == ConnectionState.CONNECTED || state == ConnectionState.STREAMING || state == ConnectionState.DISCONNECTED
        _session.value = ManagedSession(
            deviceId = deviceId,
            name = name.ifBlank { prev?.name ?: "PC Host" },
            transport = transport,
            endpoint = endpoint ?: prev?.endpoint,
            state = state,
            authorized = authorized || prev?.authorized == true,
            lastError = lastError ?: if (resetRetry) null else prev?.lastError,
            retryAttempt = if (resetRetry) 0 else prev?.retryAttempt ?: 0,
            maxRetries = prev?.maxRetries ?: 4,
            updatedAtMs = System.currentTimeMillis()
        )
    }

    fun scheduleReconnect(
        deviceId: String,
        reason: String? = null,
        action: suspend () -> Boolean
    ): Boolean {
        val current = _session.value ?: return false
        if (current.deviceId != deviceId) return false
        if (current.retryAttempt >= current.maxRetries) {
            cancelRetry(deviceId)
            _session.value = current.copy(
                state = ConnectionState.CONNECTION_FAILED,
                lastError = reason ?: "Reconnect failed after ${current.maxRetries} attempts.",
                updatedAtMs = System.currentTimeMillis()
            )
            return false
        }

        cancelRetry(deviceId)
        val nextAttempt = current.retryAttempt + 1
        val delayMs = min(15_000L, (1000.0 * 2.0.pow(nextAttempt - 1)).toLong())
        _session.value = current.copy(
            state = ConnectionState.RECONNECTING,
            retryAttempt = nextAttempt,
            lastError = reason ?: "Connection lost. Retrying ($nextAttempt/${current.maxRetries})…",
            updatedAtMs = System.currentTimeMillis()
        )

        retryJobs[deviceId] = scope.launch {
            delay(delayMs)
            val ok = try {
                action()
            } catch (err: Exception) {
                false
            }
            if (!ok) {
                scheduleReconnect(deviceId, reason, action)
            }
        }
        return true
    }

    fun updateMetrics(next: LiveStreamMetrics) {
        _metrics.value = next
    }

    fun saveTrustedHost(host: TrustedHost) {
        val existing = loadTrustedHosts().toMutableList()
        existing.removeAll { it.hostId == host.hostId }
        existing.add(0, host)
        val arr = JSONArray()
        existing.take(12).forEach { item ->
            arr.put(
                JSONObject()
                    .put("hostId", item.hostId)
                    .put("name", item.name)
                    .put("serverUrl", item.serverUrl)
                    .put("transport", item.transport.name)
                    .put("lastConnectedMs", item.lastConnectedMs)
            )
        }
        prefs.edit().putString("trusted_hosts", arr.toString()).apply()
    }

    fun loadTrustedHosts(): List<TrustedHost> {
        val raw = prefs.getString("trusted_hosts", null) ?: return emptyList()
        return try {
            val arr = JSONArray(raw)
            buildList {
                for (i in 0 until arr.length()) {
                    val obj = arr.getJSONObject(i)
                    val method = runCatching { ConnectionMethod.valueOf(obj.getString("transport")) }
                        .getOrDefault(ConnectionMethod.WIFI)
                    add(
                        TrustedHost(
                            hostId = obj.getString("hostId"),
                            name = obj.getString("name"),
                            serverUrl = obj.getString("serverUrl"),
                            transport = method,
                            lastConnectedMs = obj.optLong("lastConnectedMs", 0L)
                        )
                    )
                }
            }
        } catch (_: Exception) {
            emptyList()
        }
    }

    fun cancelRetry(deviceId: String) {
        retryJobs.remove(deviceId)?.cancel()
    }

    fun clear() {
        retryJobs.values.forEach { it.cancel() }
        retryJobs.clear()
        _metrics.value = LiveStreamMetrics()
        _session.value = null
    }
}
