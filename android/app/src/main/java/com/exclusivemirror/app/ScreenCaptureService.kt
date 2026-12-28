package com.exclusivemirror.app

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaFormat
import android.os.Build
import android.os.Bundle
import android.os.IBinder
import androidx.core.app.NotificationCompat

data class ActiveEncoderSession(
    val codec: MediaCodec,
    val mimeType: String,
    val width: Int,
    val height: Int,
    val fps: Int,
    val bitrateBps: Int
)

/**
 * Android Foreground Service holding the MediaProjection execution slot required
 * on Android 10–15 for uninterrupted low-latency hardware screen mirroring.
 */
class ScreenCaptureService : Service() {
    companion object {
        const val CHANNEL_ID = "exclusive_mirror_capture"
        const val NOTIFICATION_ID = 2051
        const val ACTION_START = "com.exclusivemirror.app.action.START_CAPTURE"
        const val ACTION_STOP = "com.exclusivemirror.app.action.STOP_CAPTURE"

        fun align16(value: Int, minValue: Int = 320): Int {
            return maxOf(minValue, (value / 16) * 16)
        }

        /**
         * Creates a 16px-aligned hardware MediaCodec surface encoder with H.264/HEVC
         * selection and automatic safe fallback to H.264 when HEVC fails on older OEM SoCs.
         */
        fun createBestHardwareEncoder(
            requestedWidth: Int,
            requestedHeight: Int,
            requestedFps: Int,
            bitrateBps: Int,
            preferHevc: Boolean = false
        ): ActiveEncoderSession {
            val safeW = align16(requestedWidth)
            val safeH = align16(requestedHeight)
            val safeFps = requestedFps.coerceIn(15, 120)
            val safeBitrate = bitrateBps.coerceIn(500_000, 40_000_000)

            val candidateMimes = if (preferHevc) {
                listOf(MediaFormat.MIMETYPE_VIDEO_HEVC, MediaFormat.MIMETYPE_VIDEO_AVC)
            } else {
                listOf(MediaFormat.MIMETYPE_VIDEO_AVC)
            }

            var lastError: Throwable? = null
            for (mime in candidateMimes) {
                try {
                    val format = buildFormat(mime, safeW, safeH, safeFps, safeBitrate)
                    val codec = MediaCodec.createEncoderByType(mime).apply {
                        configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
                    }
                    return ActiveEncoderSession(
                        codec = codec,
                        mimeType = mime,
                        width = safeW,
                        height = safeH,
                        fps = safeFps,
                        bitrateBps = safeBitrate
                    )
                } catch (err: Throwable) {
                    lastError = err
                }
            }

            // Conservative 720p H.264 fallback ladder if device encoder rejects native panel size
            val fallbackW = align16(minOf(safeW, 720))
            val fallbackH = align16(minOf(safeH, 1280))
            val fallbackFormat = buildFormat(
                MediaFormat.MIMETYPE_VIDEO_AVC,
                fallbackW,
                fallbackH,
                minOf(safeFps, 60),
                minOf(safeBitrate, 6_000_000)
            )
            val fallbackCodec = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_VIDEO_AVC).apply {
                configure(fallbackFormat, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
            }
            return ActiveEncoderSession(
                codec = fallbackCodec,
                mimeType = MediaFormat.MIMETYPE_VIDEO_AVC,
                width = fallbackW,
                height = fallbackH,
                fps = minOf(safeFps, 60),
                bitrateBps = minOf(safeBitrate, 6_000_000)
            ).also { _ ->
                if (lastError != null) {
                    android.util.Log.w("ExclusiveMirror", "Fell back to 720p H.264 encoder: ${lastError.message}")
                }
            }
        }

        fun createHardwareH264Encoder(
            width: Int,
            height: Int,
            fps: Int,
            bitrateBps: Int
        ): MediaCodec {
            return createBestHardwareEncoder(width, height, fps, bitrateBps, preferHevc = false).codec
        }

        fun updateBitrateLive(codec: MediaCodec, bitrateBps: Int) {
            val params = Bundle().apply {
                putInt(MediaCodec.PARAMETER_KEY_VIDEO_BITRATE, bitrateBps.coerceIn(500_000, 40_000_000))
            }
            codec.setParameters(params)
        }

        fun requestSyncKeyFrame(codec: MediaCodec) {
            val params = Bundle().apply {
                putInt(MediaCodec.PARAMETER_KEY_REQUEST_SYNC_FRAME, 0)
            }
            codec.setParameters(params)
        }

        private fun buildFormat(
            mime: String,
            width: Int,
            height: Int,
            fps: Int,
            bitrateBps: Int
        ): MediaFormat {
            return MediaFormat.createVideoFormat(mime, width, height).apply {
                setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface)
                setInteger(MediaFormat.KEY_BIT_RATE, bitrateBps)
                setInteger(MediaFormat.KEY_FRAME_RATE, fps)
                setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 1)
                setInteger(MediaFormat.KEY_BITRATE_MODE, MediaCodecInfo.EncoderCapabilities.BITRATE_MODE_CBR)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    setInteger(MediaFormat.KEY_OPERATING_RATE, fps)
                    setInteger(MediaFormat.KEY_PRIORITY, 0) // real-time priority
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    setInteger(MediaFormat.KEY_LOW_LATENCY, 1)
                }
            }
        }
    }

    override fun onCreate() {
        super.onCreate()
        val mgr = getSystemService(NotificationManager::class.java)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && mgr.getNotificationChannel(CHANNEL_ID) == null) {
            mgr.createNotificationChannel(
                NotificationChannel(
                    CHANNEL_ID,
                    "Exclusive Mirror Screen Capture",
                    NotificationManager.IMPORTANCE_LOW
                )
            )
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
            return START_NOT_STICKY
        }

        val notification: Notification = NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle("Exclusive Mirror is active")
            .setContentText("Hardware screen mirroring session in progress")
            .setSmallIcon(android.R.drawable.ic_media_play)
            .setOngoing(true)
            .build()

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION)
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }

        return START_NOT_STICKY
    }

    override fun onBind(intent: Intent?): IBinder? = null
}
