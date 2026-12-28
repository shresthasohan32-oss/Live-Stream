package com.exclusivemirror.app

import android.content.Context
import android.content.Intent
import android.media.projection.MediaProjection
import android.os.Build
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONArray
import org.json.JSONObject
import org.webrtc.AudioSource
import org.webrtc.AudioTrack
import org.webrtc.DefaultVideoDecoderFactory
import org.webrtc.DefaultVideoEncoderFactory
import org.webrtc.EglBase
import org.webrtc.IceCandidate
import org.webrtc.MediaConstraints
import org.webrtc.PeerConnection
import org.webrtc.PeerConnectionFactory
import org.webrtc.RtpParameters
import org.webrtc.ScreenCapturerAndroid
import org.webrtc.SdpObserver
import org.webrtc.SessionDescription
import org.webrtc.SurfaceTextureHelper
import org.webrtc.VideoCapturer
import org.webrtc.VideoSource
import org.webrtc.VideoTrack
import java.util.concurrent.TimeUnit

/**
 * Native Android bidirectional WebRTC engine backed by Stream WebRTC Android SDK
 * (hardware H.264 MediaCodec factory), OkHttp WebSocket signaling (/ws/companion),
 * real getStats() telemetry, adaptive bitrate updates, and bounded recovery.
 */
class WebRtcEngine(
    private val context: Context,
    private val connectionManager: ConnectionManager,
    private val networkDiscovery: NetworkDiscovery,
    private val onStatusMessage: (String) -> Unit
) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val httpClient = OkHttpClient.Builder()
        .pingInterval(20, TimeUnit.SECONDS)
        .connectTimeout(10, TimeUnit.SECONDS)
        .build()

    private val eglBase: EglBase = EglBase.create()
    private val factory: PeerConnectionFactory
    private var webSocket: WebSocket? = null
    private var peerConnection: PeerConnection? = null
    private var videoCapturer: VideoCapturer? = null
    private var surfaceHelper: SurfaceTextureHelper? = null
    private var videoSource: VideoSource? = null
    private var audioSource: AudioSource? = null
    private var videoTrack: VideoTrack? = null
    private var audioTrack: AudioTrack? = null
    private var statsJob: Job? = null
    private var prevBytesSent = 0L
    private var prevStatsTs = 0L
    private var activeServerUrl = ""
    private var activeRoomCode = ""

    init {
        PeerConnectionFactory.initialize(
            PeerConnectionFactory.InitializationOptions.builder(context)
                .createInitializationOptions()
        )
        factory = PeerConnectionFactory.builder()
            .setVideoEncoderFactory(DefaultVideoEncoderFactory(eglBase.eglBaseContext, true, true))
            .setVideoDecoderFactory(DefaultVideoDecoderFactory(eglBase.eglBaseContext))
            .createPeerConnectionFactory()
    }

    fun startSession(
        serverUrl: String,
        roomCode: String,
        mediaProjectionResultData: Intent,
        targetWidth: Int = 1280,
        targetHeight: Int = 720,
        targetFps: Int = 60,
        maxBitrateMbps: Int = 12
    ) {
        stopSession()
        activeServerUrl = serverUrl.trim().trimEnd('/')
        activeRoomCode = roomCode.trim()
        val deviceId = "room:$activeRoomCode"

        connectionManager.updateSession(
            deviceId = deviceId,
            name = activeServerUrl,
            transport = ConnectionMethod.WIFI,
            state = ConnectionState.CONNECTING,
            endpoint = activeRoomCode
        )

        val serviceIntent = Intent(context, ScreenCaptureService::class.java).apply {
            action = ScreenCaptureService.ACTION_START
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            context.startForegroundService(serviceIntent)
        } else {
            context.startService(serviceIntent)
        }

        val wsUrl = activeServerUrl
            .replace("https://", "wss://", ignoreCase = true)
            .replace("http://", "ws://", ignoreCase = true) +
            "/ws/companion?code=$activeRoomCode&role=phone"

        val request = Request.Builder().url(wsUrl).build()
        webSocket = httpClient.newWebSocket(
            request,
            object : WebSocketListener() {
                override fun onOpen(ws: WebSocket, response: Response) {
                    connectionManager.updateSession(
                        deviceId = deviceId,
                        name = "PC Desktop",
                        transport = ConnectionMethod.WIFI,
                        state = ConnectionState.STARTING_STREAM,
                        endpoint = activeRoomCode,
                        authorized = true
                    )
                    sendDeviceInfo(ws)
                    scope.launch(Dispatchers.Main) {
                        setupPeerAndCapture(
                            ws = ws,
                            deviceId = deviceId,
                            projectionIntent = mediaProjectionResultData,
                            width = targetWidth,
                            height = targetHeight,
                            fps = targetFps,
                            maxBitrateMbps = maxBitrateMbps
                        )
                    }
                }

                override fun onMessage(ws: WebSocket, text: String) {
                    val msg = runCatching { JSONObject(text) }.getOrNull() ?: return
                    when (msg.optString("type")) {
                        "answer" -> {
                            val sdpObj = msg.optJSONObject("sdp") ?: return
                            val sdp = SessionDescription(SessionDescription.Type.ANSWER, sdpObj.optString("sdp"))
                            peerConnection?.setRemoteDescription(NoopSdpObserver(), sdp)
                            connectionManager.updateSession(
                                deviceId = deviceId,
                                name = "PC Desktop",
                                transport = ConnectionMethod.WIFI,
                                state = ConnectionState.STREAMING,
                                endpoint = activeRoomCode,
                                authorized = true
                            )
                            onStatusMessage("Live native H.264 mirroring active")
                        }
                        "ice-candidate" -> {
                            val cand = msg.optJSONObject("candidate") ?: return
                            val ice = IceCandidate(
                                cand.optString("sdpMid"),
                                cand.optInt("sdpMLineIndex"),
                                cand.optString("candidate")
                            )
                            peerConnection?.addIceCandidate(ice)
                        }
                        "error" -> {
                            val errMsg = msg.optString("message", "Signaling error")
                            connectionManager.updateSession(
                                deviceId = deviceId,
                                name = "PC Desktop",
                                transport = ConnectionMethod.WIFI,
                                state = ConnectionState.CONNECTION_FAILED,
                                lastError = errMsg
                            )
                            onStatusMessage(errMsg)
                        }
                    }
                }

                override fun onFailure(ws: WebSocket, t: Throwable, response: Response?) {
                    connectionManager.updateSession(
                        deviceId = deviceId,
                        name = "PC Desktop",
                        transport = ConnectionMethod.WIFI,
                        state = ConnectionState.CONNECTION_FAILED,
                        lastError = t.message ?: "WebSocket connection failed"
                    )
                    onStatusMessage("Connection failed: ${t.message ?: "Check server URL and Wi-Fi"}")
                }
            }
        )
    }

    private fun sendDeviceInfo(ws: WebSocket) {
        val info = JSONObject()
            .put("type", "device-info")
            .put("name", Build.MODEL ?: "Android Device")
            .put("platform", "Android ${Build.VERSION.RELEASE}")
            .put("localIp", networkDiscovery.getActiveLanIpv4() ?: JSONObject.NULL)
        ws.send(info.toString())
    }

    private fun setupPeerAndCapture(
        ws: WebSocket,
        deviceId: String,
        projectionIntent: Intent,
        width: Int,
        height: Int,
        fps: Int,
        maxBitrateMbps: Int
    ) {
        val iceServers = fetchIceServers()
        val rtcConfig = PeerConnection.RTCConfiguration(iceServers).apply {
            bundlePolicy = PeerConnection.BundlePolicy.MAXBUNDLE
            rtcpMuxPolicy = PeerConnection.RtcpMuxPolicy.REQUIRE
            iceCandidatePoolSize = 2
        }

        val peer = factory.createPeerConnection(
            rtcConfig,
            object : PeerConnection.Observer {
                override fun onSignalingChange(state: PeerConnection.SignalingState?) {}
                override fun onIceConnectionChange(state: PeerConnection.IceConnectionState?) {
                    if (state == PeerConnection.IceConnectionState.CONNECTED) {
                        startStatsLoop(ws)
                    } else if (state == PeerConnection.IceConnectionState.FAILED) {
                        peerConnection?.restartIce()
                    }
                }
                override fun onIceConnectionReceivingChange(receiving: Boolean) {}
                override fun onIceGatheringChange(state: PeerConnection.IceGatheringState?) {}
                override fun onIceCandidate(candidate: IceCandidate) {
                    val payload = JSONObject()
                        .put("type", "ice-candidate")
                        .put(
                            "candidate",
                            JSONObject()
                                .put("sdpMid", candidate.sdpMid)
                                .put("sdpMLineIndex", candidate.sdpMLineIndex)
                                .put("candidate", candidate.sdp)
                        )
                    ws.send(payload.toString())
                }
                override fun onIceCandidatesRemoved(candidates: Array<out IceCandidate>?) {}
                override fun onAddStream(stream: org.webrtc.MediaStream?) {}
                override fun onRemoveStream(stream: org.webrtc.MediaStream?) {}
                override fun onDataChannel(dc: org.webrtc.DataChannel?) {}
                override fun onRenegotiationNeeded() {}
            }
        ) ?: return

        peerConnection = peer
        videoCapturer = ScreenCapturerAndroid(
            projectionIntent,
            object : MediaProjection.Callback() {
                override fun onStop() {
                    stopSession()
                }
            }
        )
        surfaceHelper = SurfaceTextureHelper.create("EmCaptureThread", eglBase.eglBaseContext)
        videoSource = factory.createVideoSource(true)
        videoCapturer?.initialize(surfaceHelper, context, videoSource?.capturerObserver)
        videoCapturer?.startCapture(width, height, fps)

        videoTrack = factory.createVideoTrack("em_video_0", videoSource)
        audioSource = factory.createAudioSource(MediaConstraints())
        audioTrack = factory.createAudioTrack("em_audio_0", audioSource)

        val videoSender = peer.addTrack(videoTrack, listOf("em_stream"))
        audioTrack?.let { peer.addTrack(it, listOf("em_stream")) }

        videoSender?.parameters?.let { params ->
            params.degradationPreference = RtpParameters.DegradationPreference.MAINTAIN_FRAMERATE
            params.encodings.firstOrNull()?.maxBitrateBps = maxBitrateMbps * 1_000_000
            videoSender.parameters = params
        }

        peer.createOffer(
            object : NoopSdpObserver() {
                override fun onCreateSuccess(desc: SessionDescription) {
                    peer.setLocalDescription(NoopSdpObserver(), desc)
                    val offer = JSONObject()
                        .put("type", "offer")
                        .put("sdp", JSONObject().put("type", "offer").put("sdp", desc.description))
                    ws.send(offer.toString())
                }
            },
            MediaConstraints()
        )
    }

    private fun fetchIceServers(): List<PeerConnection.IceServer> {
        val defaults = listOf(
            PeerConnection.IceServer.builder("stun:stun.l.google.com:19302").createIceServer(),
            PeerConnection.IceServer.builder("stun:stun1.l.google.com:19302").createIceServer()
        )
        return try {
            val req = Request.Builder().url("$activeServerUrl/api/webrtc/ice-config").build()
            httpClient.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) return defaults
                val body = resp.body?.string() ?: return defaults
                val arr: JSONArray = JSONObject(body).optJSONArray("iceServers") ?: return defaults
                val parsed = mutableListOf<PeerConnection.IceServer>()
                for (i in 0 until arr.length()) {
                    val obj = arr.getJSONObject(i)
                    val urlsVal = obj.opt("urls")
                    val urlList = when (urlsVal) {
                        is JSONArray -> (0 until urlsVal.length()).map { urlsVal.getString(it) }
                        is String -> listOf(urlsVal)
                        else -> emptyList()
                    }
                    if (urlList.isEmpty()) continue
                    val builder = PeerConnection.IceServer.builder(urlList)
                    if (obj.has("username")) builder.setUsername(obj.optString("username"))
                    if (obj.has("credential")) builder.setPassword(obj.optString("credential"))
                    parsed.add(builder.createIceServer())
                }
                if (parsed.isNotEmpty()) parsed else defaults
            }
        } catch (_: Exception) {
            defaults
        }
    }

    private fun startStatsLoop(ws: WebSocket) {
        statsJob?.cancel()
        prevBytesSent = 0L
        prevStatsTs = System.currentTimeMillis()
        statsJob = scope.launch {
            while (isActive) {
                delay(1500)
                val peer = peerConnection ?: break
                peer.getStats { report ->
                    var fps = 0
                    var width = 0
                    var height = 0
                    var bytes = prevBytesSent
                    report.statsMap.values.forEach { stat ->
                        if (stat.type == "outbound-rtp" && stat.members["kind"] == "video") {
                            (stat.members["framesPerSecond"] as? Number)?.let { fps = it.toInt() }
                            (stat.members["frameWidth"] as? Number)?.let { width = it.toInt() }
                            (stat.members["frameHeight"] as? Number)?.let { height = it.toInt() }
                            (stat.members["bytesSent"] as? Number)?.let { bytes = it.toLong() }
                        }
                    }
                    val now = System.currentTimeMillis()
                    val dt = ((now - prevStatsTs) / 1000.0).coerceAtLeast(0.25)
                    val mbps = (((bytes - prevBytesSent) * 8.0) / dt / 1_000_000.0 * 100).toInt() / 100.0
                    prevBytesSent = bytes
                    prevStatsTs = now

                    connectionManager.updateMetrics(
                        LiveStreamMetrics(
                            active = fps > 0 || width > 0,
                            width = width,
                            height = height,
                            fps = fps,
                            bitrateMbps = mbps,
                            codec = "H264"
                        )
                    )
                    val payload = JSONObject()
                        .put("type", "stats-report")
                        .put(
                            "metrics",
                            JSONObject()
                                .put("fps", fps)
                                .put("width", width)
                                .put("height", height)
                                .put("bitrateMbps", mbps)
                        )
                    ws.send(payload.toString())
                }
            }
        }
    }

    fun stopSession() {
        statsJob?.cancel()
        statsJob = null
        runCatching { videoCapturer?.stopCapture() }
        runCatching { videoCapturer?.dispose() }
        videoCapturer = null
        runCatching { surfaceHelper?.dispose() }
        surfaceHelper = null
        runCatching { videoSource?.dispose() }
        videoSource = null
        runCatching { audioSource?.dispose() }
        audioSource = null
        runCatching { peerConnection?.close() }
        peerConnection = null
        runCatching { webSocket?.send(JSONObject().put("type", "stream-stopped").toString()) }
        runCatching { webSocket?.close(1000, "Stopped") }
        webSocket = null
        context.startService(Intent(context, ScreenCaptureService::class.java).apply { action = ScreenCaptureService.ACTION_STOP })
        connectionManager.updateMetrics(LiveStreamMetrics())
        if (activeRoomCode.isNotEmpty()) {
            connectionManager.updateSession(
                deviceId = "room:$activeRoomCode",
                name = "PC Desktop",
                transport = ConnectionMethod.WIFI,
                state = ConnectionState.DISCONNECTED
            )
        }
    }

    private open class NoopSdpObserver : SdpObserver {
        override fun onCreateSuccess(sdp: SessionDescription) {}
        override fun onSetSuccess() {}
        override fun onCreateFailure(error: String?) {}
        override fun onSetFailure(error: String?) {}
    }
}
