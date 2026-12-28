using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;

namespace ExclusiveMirror.Desktop.Services
{
    public sealed class BluetoothDeviceEntry
    {
        public string Name { get; set; } = string.Empty;
        public string InstanceId { get; set; } = string.Empty;
        public string Status { get; set; } = string.Empty;
    }

    public sealed class BluetoothDiscoveryResult
    {
        public bool AdapterAvailable { get; set; }
        public bool PermissionRequired { get; set; }
        public string Message { get; set; } = string.Empty;
        public List<BluetoothDeviceEntry> Devices { get; set; } = new();
    }

    /// <summary>
    /// Native Windows Bluetooth discovery service (discovery/pairing/control only).
    /// High-bandwidth screen mirroring video is always handed off to Wi-Fi WebRTC —
    /// never streamed over Bluetooth.
    /// </summary>
    public sealed class NativeBluetoothService
    {
        public async Task<BluetoothDiscoveryResult> DiscoverPairedDevicesAsync(CancellationToken cancellationToken = default)
        {
            var result = new BluetoothDiscoveryResult();
            if (!OperatingSystem.IsWindows())
            {
                result.Message = "Native Windows Bluetooth discovery requires Windows 10/11.";
                return result;
            }

            try
            {
                var script = "Get-PnpDevice -Class Bluetooth -ErrorAction SilentlyContinue | Select-Object FriendlyName,InstanceId,Status | ConvertTo-Json -Compress";
                var psi = new ProcessStartInfo
                {
                    FileName = "powershell.exe",
                    Arguments = $"-NoProfile -NonInteractive -Command \"{script}\"",
                    RedirectStandardOutput = true,
                    RedirectStandardError = true,
                    UseShellExecute = false,
                    CreateNoWindow = true
                };

                using var proc = Process.Start(psi);
                if (proc == null)
                {
                    result.Message = "Unable to query Windows Bluetooth device subsystem.";
                    return result;
                }

                var output = await proc.StandardOutput.ReadToEndAsync(cancellationToken).ConfigureAwait(false);
                var err = await proc.StandardError.ReadToEndAsync(cancellationToken).ConfigureAwait(false);
                await proc.WaitForExitAsync(cancellationToken).ConfigureAwait(false);

                if (string.IsNullOrWhiteSpace(output))
                {
                    result.AdapterAvailable = false;
                    result.Message = string.IsNullOrWhiteSpace(err)
                        ? "No Bluetooth adapter or paired devices found. Enable Bluetooth in Windows Settings."
                        : err.Trim();
                    return result;
                }

                result.AdapterAvailable = true;
                using var doc = JsonDocument.Parse(output.Trim());
                if (doc.RootElement.ValueKind == JsonValueKind.Array)
                {
                    foreach (var item in doc.RootElement.EnumerateArray())
                        AddEntry(result.Devices, item);
                }
                else if (doc.RootElement.ValueKind == JsonValueKind.Object)
                {
                    AddEntry(result.Devices, doc.RootElement);
                }

                result.Message = result.Devices.Count > 0
                    ? $"Found {result.Devices.Count} Bluetooth device(s). Select a phone to hand off mirroring over Wi-Fi WebRTC."
                    : "Bluetooth adapter is active, but no paired devices were found.";
                return result;
            }
            catch (Exception ex)
            {
                result.Message = $"Bluetooth check failed: {ex.Message}";
                return result;
            }
        }

        private static void AddEntry(List<BluetoothDeviceEntry> target, JsonElement item)
        {
            var name = item.TryGetProperty("FriendlyName", out var n) ? n.GetString() : null;
            var id = item.TryGetProperty("InstanceId", out var i) ? i.GetString() : null;
            var status = item.TryGetProperty("Status", out var s) ? s.GetString() : null;
            if (string.IsNullOrWhiteSpace(name)) return;
            target.Add(new BluetoothDeviceEntry
            {
                Name = name,
                InstanceId = id ?? string.Empty,
                Status = status ?? "Unknown"
            });
        }
    }
}
