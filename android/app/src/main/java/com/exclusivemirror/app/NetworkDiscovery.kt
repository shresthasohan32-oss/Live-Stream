package com.exclusivemirror.app

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import java.net.Inet4Address
import java.net.NetworkInterface

data class DiscoveredHost(
    val serviceName: String,
    val hostIp: String,
    val port: Int
)

/**
 * Real Android LAN IPv4 discovery and mDNS/NSD host discovery (_exclusivemirror._tcp.).
 * Filters out loopback, link-local (169.254.x.x), and inactive interfaces.
 */
class NetworkDiscovery(private val context: Context) {
    private val nsdManager = context.getSystemService(Context.NSD_SERVICE) as? NsdManager
    private var discoveryListener: NsdManager.DiscoveryListener? = null
    private val discovered = mutableMapOf<String, DiscoveredHost>()

    fun getActiveLanIpv4(): String? {
        return try {
            val interfaces = NetworkInterface.getNetworkInterfaces() ?: return null
            val candidates = mutableListOf<Pair<Int, String>>()
            for (nic in interfaces) {
                if (!nic.isUp || nic.isLoopback) continue
                val name = nic.name.lowercase()
                val score = when {
                    name.contains("wlan") -> 50
                    name.contains("eth") -> 45
                    name.contains("tun") || name.contains("wg") || name.contains("ppp") -> 5
                    else -> 20
                }
                for (addr in nic.inetAddresses) {
                    if (addr is Inet4Address && !addr.isLoopbackAddress) {
                        val ip = addr.hostAddress ?: continue
                        if (ip.startsWith("169.254.") || ip.startsWith("127.")) continue
                        val bonus = when {
                            ip.startsWith("192.168.") -> 30
                            ip.startsWith("10.") -> 20
                            else -> 5
                        }
                        candidates.add((score + bonus) to ip)
                    }
                }
            }
            candidates.maxByOrNull { it.first }?.second
        } catch (_: Exception) {
            null
        }
    }

    fun isWifiConnected(): Boolean {
        val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return false
        val network = cm.activeNetwork ?: return false
        val caps = cm.getNetworkCapabilities(network) ?: return false
        return caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) ||
            caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)
    }

    fun startNsdDiscovery(onUpdated: (List<DiscoveredHost>) -> Unit) {
        stopNsdDiscovery()
        val manager = nsdManager ?: return
        val listener = object : NsdManager.DiscoveryListener {
            override fun onDiscoveryStarted(regType: String) {}
            override fun onDiscoveryStopped(serviceType: String) {}
            override fun onStartDiscoveryFailed(serviceType: String, errorCode: Int) {}
            override fun onStopDiscoveryFailed(serviceType: String, errorCode: Int) {}

            override fun onServiceFound(service: NsdServiceInfo) {
                if (!service.serviceType.contains("_exclusivemirror")) return
                manager.resolveService(
                    service,
                    object : NsdManager.ResolveListener {
                        override fun onResolveFailed(serviceInfo: NsdServiceInfo, errorCode: Int) {}
                        override fun onServiceResolved(serviceInfo: NsdServiceInfo) {
                            val host = serviceInfo.host?.hostAddress ?: return
                            if (host.startsWith("127.") || host.startsWith("169.254.")) return
                            discovered[serviceInfo.serviceName] = DiscoveredHost(
                                serviceName = serviceInfo.serviceName,
                                hostIp = host,
                                port = serviceInfo.port
                            )
                            onUpdated(discovered.values.toList())
                        }
                    }
                )
            }

            override fun onServiceLost(service: NsdServiceInfo) {
                discovered.remove(service.serviceName)
                onUpdated(discovered.values.toList())
            }
        }
        discoveryListener = listener
        runCatching {
            manager.discoverServices("_exclusivemirror._tcp.", NsdManager.PROTOCOL_DNS_SD, listener)
        }
    }

    fun stopNsdDiscovery() {
        val listener = discoveryListener ?: return
        discoveryListener = null
        runCatching {
            nsdManager?.stopServiceDiscovery(listener)
        }
    }
}
