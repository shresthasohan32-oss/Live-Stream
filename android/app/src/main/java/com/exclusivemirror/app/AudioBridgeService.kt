package com.exclusivemirror.app

import android.annotation.SuppressLint
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioPlaybackCaptureConfiguration
import android.media.AudioRecord
import android.media.projection.MediaProjection
import android.os.Build

enum class AudioBridgeMode(
    val id: String,
    val title: String,
    val supportsThirdPartyGameMic: Boolean,
    val limitation: String
) {
    COMPANION_VOICE(
        id = "companion-voice",
        title = "Companion Voice Chat (Mode D)",
        supportsThirdPartyGameMic = false,
        limitation = "Routes PC mic to Exclusive Mirror voice room via Opus/WebRTC without root. Android blocks injecting this into isolated third-party games."
    ),
    NATIVE_BRIDGE(
        id = "native-bridge",
        title = "Native Audio Bridge (Mode A)",
        supportsThirdPartyGameMic = false,
        limitation = "Captures Android game audio via AudioPlaybackCapture (Android 10+) when apps allow capture; cannot override another game's mic input without OS privilege."
    ),
    BLUETOOTH_HFP(
        id = "bluetooth-hfp",
        title = "Bluetooth HFP Headset (Mode B)",
        supportsThirdPartyGameMic = true,
        limitation = "Uses standard Bluetooth Hands-Free Profile when Windows/dongle exposes a BT headset sink to Android (lower voice bandwidth)."
    ),
    USB_AUDIO(
        id = "usb-audio",
        title = "USB Audio Class Hardware (Mode C)",
        supportsThirdPartyGameMic = true,
        limitation = "Requires an external USB audio interface/capture link exposing a hardware microphone input to Android."
    )
}

/**
 * Android-side audio capture and honest PC-to-Android microphone capability layer.
 * Explicitly respects Android's audio isolation sandbox (no root required, no fake injection).
 */
class AudioBridgeService {
    companion object {
        const val DEFAULT_SAMPLE_RATE = 48_000
        const val DEFAULT_OPUS_BITRATE_BPS = 64_000

        fun describeMode(modeId: String): AudioBridgeMode {
            return AudioBridgeMode.values().firstOrNull { it.id == modeId } ?: AudioBridgeMode.COMPANION_VOICE
        }
    }

    private var gameAudioRecord: AudioRecord? = null

    /**
     * Starts Android 10+ AudioPlaybackCapture for game audio streaming to PC.
     * Note: Apps setting allowAudioPlaybackCapture="false" remain silent per Android policy.
     */
    @SuppressLint("MissingPermission")
    fun startGameAudioCapture(
        mediaProjection: MediaProjection,
        sampleRate: Int = DEFAULT_SAMPLE_RATE
    ): Result<AudioRecord> {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
            return Result.failure(UnsupportedOperationException("AudioPlaybackCapture requires Android 10 or newer."))
        }

        return runCatching {
            val captureConfig = AudioPlaybackCaptureConfiguration.Builder(mediaProjection)
                .addMatchingUsage(AudioAttributes.USAGE_MEDIA)
                .addMatchingUsage(AudioAttributes.USAGE_GAME)
                .addMatchingUsage(AudioAttributes.USAGE_UNKNOWN)
                .build()

            val format = AudioFormat.Builder()
                .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                .setSampleRate(sampleRate)
                .setChannelMask(AudioFormat.CHANNEL_IN_STEREO)
                .build()

            val minBuf = AudioRecord.getMinBufferSize(
                sampleRate,
                AudioFormat.CHANNEL_IN_STEREO,
                AudioFormat.ENCODING_PCM_16BIT
            ).coerceAtLeast(3840)

            val record = AudioRecord.Builder()
                .setAudioFormat(format)
                .setBufferSizeInBytes(minBuf * 2)
                .setAudioPlaybackCaptureConfig(captureConfig)
                .build()

            if (record.state != AudioRecord.STATE_INITIALIZED) {
                record.release()
                error("Android rejected AudioPlaybackCapture initialization.")
            }

            record.startRecording()
            gameAudioRecord = record
            record
        }
    }

    fun stopGameAudioCapture() {
        val active = gameAudioRecord ?: return
        gameAudioRecord = null
        runCatching {
            if (active.recordingState == AudioRecord.RECORDSTATE_RECORDING) {
                active.stop()
            }
        }
        runCatching { active.release() }
    }
}
