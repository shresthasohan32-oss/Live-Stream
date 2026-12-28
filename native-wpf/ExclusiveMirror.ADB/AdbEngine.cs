using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Threading;
using System.Threading.Tasks;
using ExclusiveMirror.Core.Models;

namespace ExclusiveMirror.ADB
{
    public sealed class AdbCommandResult
    {
        public bool Ok { get; set; }
        public int ExitCode { get; set; }
        public string StdOut { get; set; } = string.Empty;
        public string StdErr { get; set; } = string.Empty;
        public string ErrorMessage { get; set; } = string.Empty;
    }

    /// <summary>
    /// Safe native ADB process wrapper using ArgumentList (no shell injection),
    /// strict timeouts, and truthful device/error reporting (zero mock devices).
    /// </summary>
    public class AdbEngine
    {
        private readonly string _adbPath;

        public AdbEngine(string adbPath = "adb")
        {
            _adbPath = string.IsNullOrWhiteSpace(adbPath) ? "adb" : adbPath;
        }

        public async Task<AdbCommandResult> RunAsync(
            IEnumerable<string> arguments,
            int timeoutMs = 10_000,
            CancellationToken cancellationToken = default)
        {
            var psi = new ProcessStartInfo
            {
                FileName = _adbPath,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                UseShellExecute = false,
                CreateNoWindow = true
            };

            foreach (var arg in arguments)
                psi.ArgumentList.Add(arg);

            try
            {
                using var process = Process.Start(psi);
                if (process == null)
                {
                    return new AdbCommandResult
                    {
                        Ok = false,
                        ErrorMessage = $"Failed to launch ADB executable ({_adbPath})."
                    };
                }

                using var timeoutCts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
                timeoutCts.CancelAfter(timeoutMs);

                var stdOutTask = process.StandardOutput.ReadToEndAsync(timeoutCts.Token);
                var stdErrTask = process.StandardError.ReadToEndAsync(timeoutCts.Token);

                await process.WaitForExitAsync(timeoutCts.Token).ConfigureAwait(false);
                var stdOut = (await stdOutTask.ConfigureAwait(false)).Trim();
                var stdErr = (await stdErrTask.ConfigureAwait(false)).Trim();

                return new AdbCommandResult
                {
                    Ok = process.ExitCode == 0,
                    ExitCode = process.ExitCode,
                    StdOut = stdOut,
                    StdErr = stdErr,
                    ErrorMessage = process.ExitCode == 0 ? string.Empty : (string.IsNullOrWhiteSpace(stdErr) ? stdOut : stdErr)
                };
            }
            catch (OperationCanceledException)
            {
                return new AdbCommandResult
                {
                    Ok = false,
                    ErrorMessage = $"ADB command timed out after {timeoutMs} ms."
                };
            }
            catch (Exception ex)
            {
                return new AdbCommandResult
                {
                    Ok = false,
                    ErrorMessage = $"ADB unavailable ({ex.Message}). Install Android Platform Tools or bundle adb.exe with Exclusive Mirror."
                };
            }
        }

        public async Task<List<DeviceInfo>> ScanDevicesAsync(CancellationToken cancellationToken = default)
        {
            var list = new List<DeviceInfo>();
            var res = await RunAsync(new[] { "devices", "-l" }, 8_000, cancellationToken).ConfigureAwait(false);
            if (!res.Ok || string.IsNullOrWhiteSpace(res.StdOut))
                return list;

            var lines = res.StdOut.Split(new[] { '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries);
            for (var i = 1; i < lines.Length; i++)
            {
                var line = lines[i].Trim();
                if (string.IsNullOrEmpty(line)) continue;
                var parts = line.Split(new[] { ' ', '\t' }, StringSplitOptions.RemoveEmptyEntries);
                if (parts.Length < 2) continue;

                var serial = parts[0];
                var state = parts[1];
                if (state != "device" && state != "unauthorized") continue;

                var model = "Android Device";
                foreach (var part in parts)
                {
                    if (part.StartsWith("model:", StringComparison.Ordinal))
                        model = part.Substring(6).Replace('_', ' ');
                }

                list.Add(new DeviceInfo
                {
                    Serial = serial,
                    Model = model,
                    ConnectionType = serial.Contains(":", StringComparison.Ordinal)
                        ? ConnectionMethod.WirelessAdb
                        : ConnectionMethod.Usb,
                    IsAuthorized = state == "device"
                });
            }

            return list;
        }

        public async Task<AdbCommandResult> PairWirelessAsync(
            string host,
            int port,
            string pairingCode,
            CancellationToken cancellationToken = default)
        {
            return await RunAsync(
                new[] { "pair", $"{host.Trim()}:{port}", pairingCode.Trim() },
                15_000,
                cancellationToken).ConfigureAwait(false);
        }

        public async Task<AdbCommandResult> ConnectWirelessAsync(
            string host,
            int port,
            CancellationToken cancellationToken = default)
        {
            return await RunAsync(
                new[] { "connect", $"{host.Trim()}:{port}" },
                12_000,
                cancellationToken).ConfigureAwait(false);
        }

        public async Task<AdbCommandResult> DisconnectWirelessAsync(
            string? endpoint = null,
            CancellationToken cancellationToken = default)
        {
            var args = string.IsNullOrWhiteSpace(endpoint)
                ? new[] { "disconnect" }
                : new[] { "disconnect", endpoint.Trim() };
            return await RunAsync(args, 8_000, cancellationToken).ConfigureAwait(false);
        }
    }
}
