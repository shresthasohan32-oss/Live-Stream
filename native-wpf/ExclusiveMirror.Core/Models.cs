using System;

namespace ExclusiveMirror.Core.Models
{
    public enum ConnectionMethod { Usb, WirelessAdb, Wifi, Bluetooth }
    public enum VideoCodec { H264, Hevc, Av1 }
    public enum ResolutionPreset { Auto, P720, P1080, P1440, P2160 }
    public enum NavSection { Dashboard, Mirror, Devices, Recording, LiveStreaming, Performance, Settings, About }

    public class DeviceInfo
    {
        public string Serial { get; set; } = string.Empty;
        public string Model { get; set; } = "Android Device";
        public string AndroidVersion { get; set; } = "14.0";
        public int BatteryLevel { get; set; } = 100;
        public string IpAddress { get; set; } = string.Empty;
        public ConnectionMethod ConnectionType { get; set; } = ConnectionMethod.Usb;
        public bool IsAuthorized { get; set; } = true;
    }

    public class StreamMetrics
    {
        public bool Active { get; set; }
        public int Width { get; set; }
        public int Height { get; set; }
        public double CurrentFps { get; set; }
        public double AverageFps { get; set; }
        public long DroppedFrames { get; set; }
        public long TotalFrames { get; set; }
        public double FrameTimeMs { get; set; }
        public double EstimatedBitrateMbps { get; set; }
        public double CpuUsagePercent { get; set; }
        public double GpuUsagePercent { get; set; }
    }
}
