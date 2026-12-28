using System;
using System.Collections.Generic;
using System.Text.RegularExpressions;

namespace ExclusiveMirror.Core.Models
{
    public sealed class DeviceCapabilityProfile
    {
        public string Manufacturer { get; init; } = "Android";
        public string Model { get; init; } = "Android Device";
        public string AndroidVersion { get; init; } = "Unknown";
        public int NativeWidth { get; init; } = 1080;
        public int NativeHeight { get; init; } = 2400;
        public int MaxRefreshRate { get; init; } = 60;
        public int? MemoryMb { get; init; }
        public List<string> SupportedCodecs { get; init; } = new() { "h264" };
        public int SafeMaxSize { get; init; } = 1600;
        public int SafeMaxBitrateMbps { get; init; } = 14;
        public bool RequiresSecurityDebuggingForInput { get; init; }
        public string CompatibilityNote { get; init; } = string.Empty;
    }

    /// <summary>
    /// Universal Android OEM compatibility detector covering Samsung, Xiaomi, Redmi,
    /// POCO, Infinix, TECNO, OPPO, vivo, OnePlus, Google Pixel, and Motorola.
    /// Aligns dimensions to 16px macroblocks and prefers stable 60 FPS over forced high resolution.
    /// </summary>
    public static class DeviceCapabilityService
    {
        private static readonly (Regex Match, int MaxSize, int MaxBitrate, bool NeedsSecDebug, string Note)[] Rules =
        {
            (new(@"infinix|itel", RegexOptions.IgnoreCase | RegexOptions.Compiled), 1920, 22, false, "Infinix/MediaTek AVC handles 1080p 60–120 FPS smoothly with 16px alignment."),
            (new(@"tecno", RegexOptions.IgnoreCase | RegexOptions.Compiled), 1920, 18, false, "TECNO HiOS works best with 16px-aligned 1080p via native scrcpy."),
            (new(@"samsung|sm-[a-z]\d", RegexOptions.IgnoreCase | RegexOptions.Compiled), 1600, 16, false, "Samsung Exynos/Snapdragon encoders prefer 16px alignment and moderate bitrate caps."),
            (new(@"xiaomi|redmi|poco|mi\s", RegexOptions.IgnoreCase | RegexOptions.Compiled), 1600, 16, true, "Enable 'USB debugging (Security settings)' on Xiaomi/Redmi/POCO for touch injection."),
            (new(@"oppo|cph\d|realme|rmx\d", RegexOptions.IgnoreCase | RegexOptions.Compiled), 1600, 16, false, "ColorOS encoders are most stable at 720p–1080p with staged bitrate fallback."),
            (new(@"oneplus|le\d{4}", RegexOptions.IgnoreCase | RegexOptions.Compiled), 1920, 22, false, "OnePlus Snapdragon encoders support crisp 1080p 60–90 FPS over USB."),
            (new(@"vivo|iqoo|v2\d{3}", RegexOptions.IgnoreCase | RegexOptions.Compiled), 1600, 14, false, "vivo/iQOO benefits from conservative bitrate bursts and extended startup timeout."),
            (new(@"google|pixel", RegexOptions.IgnoreCase | RegexOptions.Compiled), 1920, 24, false, "Google Pixel Tensor/Snapdragon supports low-latency H.264/HEVC cleanly."),
            (new(@"motorola|moto\s", RegexOptions.IgnoreCase | RegexOptions.Compiled), 1600, 16, false, "Motorola MyUX runs smoothly at 16px-aligned 720p–1080p."),
        };

        public static int Align16(int value) => Math.Max(240, (int)Math.Round(value / 16.0) * 16);

        public static DeviceCapabilityProfile Evaluate(
            string manufacturer,
            string model,
            string androidVersion,
            int nativeWidth,
            int nativeHeight,
            int maxRefreshRate,
            int? memoryMb,
            IEnumerable<string>? codecs = null)
        {
            var combined = $"{manufacturer} {model}";
            int safeMaxSize = 1280;
            int safeBitrate = 12;
            bool needsSec = false;
            string note = "Universal 16px-aligned H.264 baseline with automatic fallback ladder.";

            foreach (var r in Rules)
            {
                if (r.Match.IsMatch(combined))
                {
                    safeMaxSize = r.MaxSize;
                    safeBitrate = r.MaxBitrate;
                    needsSec = r.NeedsSecDebug;
                    note = r.Note;
                    break;
                }
            }

            if (memoryMb.HasValue && memoryMb.Value > 0 && memoryMb.Value <= 4200)
            {
                safeMaxSize = Math.Min(safeMaxSize, 1280);
                safeBitrate = Math.Min(safeBitrate, 10);
            }

            var codecList = new List<string>();
            if (codecs != null) codecList.AddRange(codecs);
            if (codecList.Count == 0) codecList.Add("h264");

            return new DeviceCapabilityProfile
            {
                Manufacturer = string.IsNullOrWhiteSpace(manufacturer) ? "Android" : manufacturer.Trim(),
                Model = string.IsNullOrWhiteSpace(model) ? "Android Device" : model.Trim(),
                AndroidVersion = string.IsNullOrWhiteSpace(androidVersion) ? "Unknown" : androidVersion.Trim(),
                NativeWidth = nativeWidth > 0 ? nativeWidth : 1080,
                NativeHeight = nativeHeight > 0 ? nativeHeight : 2400,
                MaxRefreshRate = maxRefreshRate > 0 ? maxRefreshRate : 60,
                MemoryMb = memoryMb,
                SupportedCodecs = codecList,
                SafeMaxSize = safeMaxSize,
                SafeMaxBitrateMbps = safeBitrate,
                RequiresSecurityDebuggingForInput = needsSec,
                CompatibilityNote = note,
            };
        }
    }
}
