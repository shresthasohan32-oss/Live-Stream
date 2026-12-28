package com.exclusivemirror.app

import android.app.ActivityManager
import android.content.Context
import android.media.MediaCodecList
import android.media.MediaFormat
import android.os.Build
import android.view.Display
import android.view.WindowManager

data class AndroidDeviceCapability(
    val brand: String,
    val manufacturer: String,
    val model: String,
    val androidVersion: String,
    val sdkInt: Int,
    val panelWidth: Int,
    val panelHeight: Int,
    val maxRefreshRateHz: Int,
    val totalRamMb: Int,
    val isLowRamDevice: Boolean,
    val hardwareEncoders: List<String>,
    val hardwareDecoders: List<String>,
    val safeMaxSize: Int,
    val safeMaxFps: Int,
    val safeBitrateMbps: Int,
    val preferredCodec: String,
    val quirkNote: String
)

/**
 * Inspects real Android hardware capabilities (MediaCodecList, Display modes, RAM)
 * and applies conservative 16px-aligned caps across all 11 supported OEM families.
 */
object DeviceCapabilityDetector {
    private data class BrandPolicy(
        val label: String,
        val defaultMaxSize: Int,
        val defaultMaxFps: Int,
        val defaultBitrateMbps: Int,
        val preferH264First: Boolean,
        val note: String
    )

    private fun resolvePolicy(manufacturer: String, brand: String, model: String): BrandPolicy {
        val id = "$manufacturer $brand $model".lowercase()
        return when {
            "infinix" in id -> BrandPolicy("Infinix", 1920, 120, 16, true, "Transsion HiOS/XOS — allow 90/120 Hz on GT/Note series with H.264 default.")
            "tecno" in id -> BrandPolicy("TECNO", 1600, 90, 12, true, "Transsion HiOS — disable background restriction for uninterrupted MediaProjection.")
            "poco" in id -> BrandPolicy("POCO", 1920, 90, 16, true, "HyperOS/MIUI — enable USB debugging (Security settings) for touch injection.")
            "redmi" in id -> BrandPolicy("Redmi", 1600, 60, 12, true, "MIUI/HyperOS — prefer 16px-aligned H.264 to avoid MediaTek encoder stalls.")
            "xiaomi" in id -> BrandPolicy("Xiaomi", 1920, 90, 16, false, "HyperOS — hardware HEVC available on flagship SoCs; fallback to H.264 if unstable.")
            "samsung" in id -> BrandPolicy("Samsung", 1920, 90, 16, false, "One UI — cap virtual display slightly under WQHD+ for sustained 60/90 FPS thermals.")
            "oneplus" in id -> BrandPolicy("OnePlus", 1920, 90, 16, false, "OxygenOS — solid AVC/HEVC hardware path; enable high-refresh mode when wired.")
            "oppo" in id -> BrandPolicy("OPPO", 1600, 60, 12, true, "ColorOS — disable Permission Monitoring in Developer Options for control.")
            "vivo" in id -> BrandPolicy("vivo", 1600, 60, 12, true, "FuntouchOS — lock app in recents to keep foreground capture service alive.")
            "pixel" in id || "google" in id -> BrandPolicy("Google Pixel", 1920, 90, 16, false, "Pixel stock Android — clean MediaCodec surface encoding with low-latency flags.")
            "motorola" in id || "moto" in id -> BrandPolicy("Motorola", 1600, 60, 12, true, "MyUX — stick to H.264 60 FPS for predictable frame pacing on Snapdragon/Dimensity.")
            else -> BrandPolicy("Android Generic", 1600, 60, 10, true, "Conservative 16px-aligned H.264 baseline for universal compatibility.")
        }
    }

    fun align16(value: Int, minValue: Int = 320): Int {
        val aligned = (value / 16) * 16
        return maxOf(minValue, aligned)
    }

    fun detect(context: Context): AndroidDeviceCapability {
        val manufacturer = Build.MANUFACTURER ?: "Unknown"
        val brand = Build.BRAND ?: manufacturer
        val model = Build.MODEL ?: "Android Device"
        val policy = resolvePolicy(manufacturer, brand, model)

        val am = context.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
        val memInfo = ActivityManager.MemoryInfo()
        am.getMemoryInfo(memInfo)
        val totalRamMb = (memInfo.totalMem / (1024L * 1024L)).toInt()
        val isLowRam = am.isLowRamDevice || totalRamMb in 1..4200

        val wm = context.getSystemService(Context.WINDOW_SERVICE) as WindowManager
        @Suppress("DEPRECATION")
        val display: Display? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            runCatching { context.display }.getOrNull() ?: wm.defaultDisplay
        } else {
            wm.defaultDisplay
        }

        val (panelW, panelH, maxHz) = if (display != null) {
            val bestMode = display.supportedModes.maxByOrNull { it.refreshRate }
            val w = bestMode?.physicalWidth ?: display.mode?.physicalWidth ?: 1080
            val h = bestMode?.physicalHeight ?: display.mode?.physicalHeight ?: 2400
            val hz = (bestMode?.refreshRate ?: display.refreshRate).toInt().coerceIn(30, 144)
            Triple(align16(minOf(w, h)), align16(maxOf(w, h)), hz)
        } else {
            Triple(1080, 2400, 60)
        }

        val codecList = MediaCodecList(MediaCodecList.REGULAR_CODECS)
        val hwEnc = linkedSetOf<String>()
        val hwDec = linkedSetOf<String>()
        val targets = mapOf(
            MediaFormat.MIMETYPE_VIDEO_AVC to "h264",
            MediaFormat.MIMETYPE_VIDEO_HEVC to "h265",
            MediaFormat.MIMETYPE_VIDEO_AV1 to "av1"
        )

        for (info in codecList.codecInfos) {
            val isHardware = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                info.isHardwareAccelerated && !info.isSoftwareOnly
            } else {
                !info.name.lowercase().startsWith("omx.google.") && !info.name.lowercase().startsWith("c2.android.")
            }
            if (!isHardware) continue
            for (type in info.supportedTypes) {
                val label = targets[type.lowercase()] ?: continue
                if (info.isEncoder) hwEnc.add(label) else hwDec.add(label)
            }
        }

        val safeMaxSize = if (isLowRam) minOf(1280, policy.defaultMaxSize) else minOf(maxOf(panelW, panelH), policy.defaultMaxSize)
        val safeMaxFps = if (isLowRam) minOf(60, maxHz) else minOf(policy.defaultMaxFps, maxHz)
        val safeBitrate = if (isLowRam) minOf(8, policy.defaultBitrateMbps) else policy.defaultBitrateMbps
        val preferredCodec = if (!policy.preferH264First && hwEnc.contains("h265")) "h265" else "h264"

        return AndroidDeviceCapability(
            brand = policy.label,
            manufacturer = manufacturer,
            model = model,
            androidVersion = Build.VERSION.RELEASE ?: "Unknown",
            sdkInt = Build.VERSION.SDK_INT,
            panelWidth = panelW,
            panelHeight = panelH,
            maxRefreshRateHz = maxHz,
            totalRamMb = totalRamMb,
            isLowRamDevice = isLowRam,
            hardwareEncoders = hwEnc.ifEmpty { listOf("h264") }.toList(),
            hardwareDecoders = hwDec.ifEmpty { listOf("h264") }.toList(),
            safeMaxSize = align16(safeMaxSize, 640),
            safeMaxFps = safeMaxFps,
            safeBitrateMbps = safeBitrate,
            preferredCodec = preferredCodec,
            quirkNote = policy.note
        )
    }
}
