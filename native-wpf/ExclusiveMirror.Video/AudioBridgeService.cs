using System;
using System.Collections.Generic;

namespace ExclusiveMirror.Video
{
    public enum AudioBridgeMode
    {
        CompanionVoiceChat,  // Mode D — Works now without root via Opus WebRTC companion
        NativeAudioBridge,   // Mode A — Streams Opus/PCM to apps supporting external input
        BluetoothHfpHeadset, // Mode B — Requires Windows BT HFP Audio Gateway driver support
        UsbAudioDevice       // Mode C — Requires USB Audio Class (UAC) hardware/OTG interface
    }

    public sealed class AudioBridgeSettings
    {
        public AudioBridgeMode Mode { get; set; } = AudioBridgeMode.CompanionVoiceChat;
        public string InputDeviceId { get; set; } = string.Empty;
        public string OutputDeviceId { get; set; } = string.Empty;
        public bool Muted { get; set; }
        public bool NoiseSuppression { get; set; } = true;
        public bool EchoCancellation { get; set; } = true;
        public bool AutoGainControl { get; set; } = true;
        public int OpusBitrateKbps { get; set; } = 64;
        public float GameAudioVolume { get; set; } = 0.85f;
        public float VoiceChatVolume { get; set; } = 0.90f;
        /// <summary>Strictly defaults to false to prevent microphone feedback howl.</summary>
        public bool MonitoringEnabled { get; set; } = false;
        public float MonitoringVolume { get; set; } = 0.25f;
    }

    public sealed class AudioBridgeModeCapability
    {
        public AudioBridgeMode Mode { get; init; }
        public string Title { get; init; } = string.Empty;
        public bool WorksWithClosedThirdPartyGames { get; init; }
        public bool RequiresRoot { get; init; }
        public bool RequiresSpecialHardwareOrDriver { get; init; }
        public string Notes { get; init; } = string.Empty;
    }

    /// <summary>
    /// Architecture descriptor & settings coordinator for the native Windows WASAPI
    /// PC Microphone -> Android Audio Bridge. Explicitly avoids faking mic injection
    /// into isolated third-party Android games.
    /// </summary>
    public sealed class AudioBridgeService
    {
        public AudioBridgeSettings Settings { get; } = new();

        public IReadOnlyList<AudioBridgeModeCapability> DescribeSupportedModes() => new[]
        {
            new AudioBridgeModeCapability
            {
                Mode = AudioBridgeMode.CompanionVoiceChat,
                Title = "Mode D — Companion Voice Chat",
                WorksWithClosedThirdPartyGames = false,
                RequiresRoot = false,
                RequiresSpecialHardwareOrDriver = false,
                Notes = "Real-time full-duplex Opus voice chat using your PC mic and headphones alongside any Android game."
            },
            new AudioBridgeModeCapability
            {
                Mode = AudioBridgeMode.NativeAudioBridge,
                Title = "Mode A — Native Audio Bridge",
                WorksWithClosedThirdPartyGames = false,
                RequiresRoot = false,
                RequiresSpecialHardwareOrDriver = false,
                Notes = "Delivers 48kHz Opus/PCM from WASAPI to Android companion clients supporting external AudioRecord input."
            },
            new AudioBridgeModeCapability
            {
                Mode = AudioBridgeMode.BluetoothHfpHeadset,
                Title = "Mode B — Compatible Bluetooth Headset (HFP)",
                WorksWithClosedThirdPartyGames = true,
                RequiresRoot = false,
                RequiresSpecialHardwareOrDriver = true,
                Notes = "Requires compatible Windows Bluetooth Hands-Free Profile Audio Gateway stack. Standard BLE/RFCOMM discovery alone cannot route mic audio."
            },
            new AudioBridgeModeCapability
            {
                Mode = AudioBridgeMode.UsbAudioDevice,
                Title = "Mode C — Supported USB Audio Device",
                WorksWithClosedThirdPartyGames = true,
                RequiresRoot = false,
                RequiresSpecialHardwareOrDriver = true,
                Notes = "Requires physical USB Audio Class (UAC) microphone/adapter on the phone via OTG."
            }
        };
    }
}
