using System;
using System.Collections.Generic;

namespace ExclusiveMirror.Core.Models
{
    public enum ConnectionMethod { Usb, WirelessAdb, Wifi, Bluetooth }
    public enum VideoCodec { H264, Hevc, Av1 }
    public enum ResolutionPreset { Auto, P720, P1080, P1440, P2160 }
    public enum NavSection { Dashboard, Mirror, Devices, Recording, LiveStreaming, Performance, Settings, About }

    public enum ConnectionState
    {
        Searching,
        DeviceDetected,
        PairingRequired,
        Connecting,
        Connected,
        StartingStream,
        Streaming,
        Reconnecting,
        Disconnected,
        PermissionDenied,
        ConnectionFailed
    }

    public enum MirrorDirection
    {
        AndroidToPc,
        PcToAndroid,
        Bidirectional
    }

    public enum NetworkAdapterKind
    {
        Wifi,
        Ethernet,
        Tether,
        Vpn,
        Virtual,
        Loopback,
        Unknown
    }

    public class DeviceInfo
    {
        public string Serial { get; set; } = string.Empty;
        public string Model { get; set; } = "Android Device";
        public string AndroidVersion { get; set; } = "Unknown";
        public int? BatteryLevel { get; set; }
        public string IpAddress { get; set; } = string.Empty;
        public ConnectionMethod ConnectionType { get; set; } = ConnectionMethod.Usb;
        public bool IsAuthorized { get; set; }
        public bool SupportsWirelessAdb { get; set; }
        public string Resolution { get; set; } = "Auto";
    }

    public class TrustedDeviceRecord
    {
        public string DeviceId { get; set; } = string.Empty;
        public string Name { get; set; } = "Android Device";
        public string? Endpoint { get; set; }
        public ConnectionMethod Transport { get; set; } = ConnectionMethod.Usb;
        public string LastConnectedUtc { get; set; } = DateTime.UtcNow.ToString("O");
    }

    public class ManagedDeviceSession
    {
        public string DeviceId { get; set; } = string.Empty;
        public string Name { get; set; } = "Android Device";
        public ConnectionMethod Transport { get; set; } = ConnectionMethod.Usb;
        public string? Endpoint { get; set; }
        public ConnectionState State { get; set; } = ConnectionState.Disconnected;
        public MirrorDirection Direction { get; set; } = MirrorDirection.AndroidToPc;
        public bool Authorized { get; set; }
        public string? LastError { get; set; }
        public int RetryAttempt { get; set; }
        public int MaxRetries { get; set; } = 4;
        public DateTimeOffset? NextRetryAt { get; set; }
        public DateTimeOffset UpdatedAt { get; set; } = DateTimeOffset.UtcNow;
    }

    public class NetworkInterfaceInfo
    {
        public string Name { get; set; } = string.Empty;
        public string Description { get; set; } = string.Empty;
        public string Address { get; set; } = string.Empty;
        public string Netmask { get; set; } = "255.255.255.0";
        public string SubnetPrefix { get; set; } = string.Empty;
        public NetworkAdapterKind Kind { get; set; } = NetworkAdapterKind.Unknown;
        public bool IsPrivateLan { get; set; }
        public bool IsRoutableLan { get; set; }
        public int Score { get; set; }
    }

    public class NetworkDiscoveryReport
    {
        public NetworkInterfaceInfo? PrimaryLan { get; set; }
        public List<NetworkInterfaceInfo> Interfaces { get; set; } = new();
        public bool HasActiveLan { get; set; }
        public string Diagnostic { get; set; } = string.Empty;
        public List<string> RemediationSteps { get; set; } = new();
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
        public double? LatencyMs { get; set; }
        public double PacketLossPercent { get; set; }
        public double JitterMs { get; set; }
        public string CandidateType { get; set; } = "unknown";
        public string Codec { get; set; } = "H264";
        public string Encoder { get; set; } = "Auto";
        public string Decoder { get; set; } = "Auto";
        public string NetworkQuality { get; set; } = "unknown";
        public double CpuUsagePercent { get; set; }
        public double GpuUsagePercent { get; set; }
    }
}
