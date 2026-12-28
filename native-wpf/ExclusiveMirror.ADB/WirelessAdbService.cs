using System;
using System.Linq;
using System.Net;
using System.Net.Sockets;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using ExclusiveMirror.Core.Models;

namespace ExclusiveMirror.ADB
{
    public sealed class WirelessAdbOutcome
    {
        public bool Ok { get; set; }
        public bool Paired { get; set; }
        public bool Connected { get; set; }
        public bool Authorized { get; set; }
        public string? Endpoint { get; set; }
        public string? AndroidVersion { get; set; }
        public bool SupportsAndroid11Wireless { get; set; }
        public string Message { get; set; } = string.Empty;
    }

    /// <summary>
    /// Android 11+ Wireless Debugging workflow service supporting dynamic pairing ports,
    /// 6-digit pairing codes, dynamic connect ports, USB->TCP/IP handoff, authorization
    /// verification, and real device capability detection.
    /// </summary>
    public sealed class WirelessAdbService
    {
        private readonly AdbEngine _adb;

        public WirelessAdbService(AdbEngine adb)
        {
            _adb = adb ?? throw new ArgumentNullException(nameof(adb));
        }

        public static bool IsValidHost(string host) =>
            !string.IsNullOrWhiteSpace(host) &&
            IPAddress.TryParse(host.Trim(), out var ip) &&
            ip.AddressFamily == AddressFamily.InterNetwork &&
            !host.Trim().StartsWith("127.", StringComparison.Ordinal) &&
            !host.Trim().StartsWith("169.254.", StringComparison.Ordinal);

        public static bool IsValidPort(int port) => port >= 1 && port <= 65535;

        public async Task<WirelessAdbOutcome> PairAndConnectAsync(
            string host,
            int? pairingPort,
            string? pairingCode,
            int? connectPort,
            CancellationToken cancellationToken = default)
        {
            var cleanHost = host.Trim();
            if (!IsValidHost(cleanHost))
            {
                return new WirelessAdbOutcome
                {
                    Ok = false,
                    Message = "Enter a valid local IPv4 address from Android Wireless debugging."
                };
            }

            var paired = false;
            if (pairingPort.HasValue && !string.IsNullOrWhiteSpace(pairingCode))
            {
                if (!IsValidPort(pairingPort.Value) || !Regex.IsMatch(pairingCode.Trim(), @"^\d{6}$"))
                {
                    return new WirelessAdbOutcome
                    {
                        Ok = false,
                        Message = "Pairing requires a valid port (1-65535) and the 6-digit pairing code."
                    };
                }

                var pairRes = await _adb.PairWirelessAsync(cleanHost, pairingPort.Value, pairingCode.Trim(), cancellationToken)
                    .ConfigureAwait(false);
                var combined = $"{pairRes.StdOut}\n{pairRes.StdErr}".ToLowerInvariant();
                if (!pairRes.Ok || combined.Contains("failed") || combined.Contains("error"))
                {
                    return new WirelessAdbOutcome
                    {
                        Ok = false,
                        Message = string.IsNullOrWhiteSpace(pairRes.ErrorMessage)
                            ? "Wireless ADB pairing failed. Re-open Pair device with pairing code and verify the port and 6-digit code."
                            : pairRes.ErrorMessage
                    };
                }
                paired = true;
            }

            if (!connectPort.HasValue)
            {
                return new WirelessAdbOutcome
                {
                    Ok = paired,
                    Paired = paired,
                    Message = paired
                        ? "Device paired successfully. Enter the Connect Port shown under IP address & Port to finish connecting."
                        : "Enter either a Pairing Port + 6-digit code or a Connect Port."
                };
            }

            if (!IsValidPort(connectPort.Value))
            {
                return new WirelessAdbOutcome
                {
                    Ok = false,
                    Paired = paired,
                    Message = "Connect Port must be between 1 and 65535."
                };
            }

            var endpoint = $"{cleanHost}:{connectPort.Value}";
            var connRes = await _adb.ConnectWirelessAsync(cleanHost, connectPort.Value, cancellationToken)
                .ConfigureAwait(false);
            var connText = $"{connRes.StdOut}\n{connRes.StdErr}".ToLowerInvariant();
            if (!connRes.Ok || connText.Contains("cannot connect") || connText.Contains("failed") || connText.Contains("refused"))
            {
                return new WirelessAdbOutcome
                {
                    Ok = false,
                    Paired = paired,
                    Endpoint = endpoint,
                    Message = string.IsNullOrWhiteSpace(connRes.ErrorMessage)
                        ? $"Unable to connect to {endpoint}. Verify both devices share the same Wi-Fi and Wireless debugging is enabled."
                        : connRes.ErrorMessage
                };
            }

            var devices = await _adb.ScanDevicesAsync(cancellationToken).ConfigureAwait(false);
            var matched = devices.FirstOrDefault(d => string.Equals(d.Serial, endpoint, StringComparison.OrdinalIgnoreCase));
            var authorized = matched?.IsAuthorized ?? false;

            string? androidVer = null;
            bool supports11 = false;
            if (authorized)
            {
                var verRes = await _adb.RunAsync(
                    new[] { "-s", endpoint, "shell", "getprop", "ro.build.version.release" },
                    5_000,
                    cancellationToken).ConfigureAwait(false);
                if (verRes.Ok && !string.IsNullOrWhiteSpace(verRes.StdOut))
                {
                    androidVer = verRes.StdOut.Trim();
                    if (int.TryParse(androidVer.Split('.')[0], out var major))
                        supports11 = major >= 11;
                }
            }

            return new WirelessAdbOutcome
            {
                Ok = true,
                Paired = paired,
                Connected = true,
                Authorized = authorized,
                Endpoint = endpoint,
                AndroidVersion = androidVer,
                SupportsAndroid11Wireless = supports11,
                Message = authorized
                    ? $"Connected and authorized wirelessly at {endpoint}{(androidVer != null ? $" (Android {androidVer})" : string.Empty)}."
                    : $"Connected to {endpoint}, waiting for USB/Wireless debugging authorization prompt on phone."
            };
        }

        public async Task<WirelessAdbOutcome> EnableTcpIpFromUsbAsync(
            string usbSerial,
            int tcpPort = 5555,
            CancellationToken cancellationToken = default)
        {
            if (string.IsNullOrWhiteSpace(usbSerial) || !IsValidPort(tcpPort))
            {
                return new WirelessAdbOutcome
                {
                    Ok = false,
                    Message = "Provide a connected USB device serial and valid TCP port."
                };
            }

            var res = await _adb.RunAsync(
                new[] { "-s", usbSerial.Trim(), "tcpip", tcpPort.ToString() },
                10_000,
                cancellationToken).ConfigureAwait(false);

            return new WirelessAdbOutcome
            {
                Ok = res.Ok,
                Endpoint = res.Ok ? $"tcp:{tcpPort}" : null,
                Message = res.Ok
                    ? $"Wireless ADB enabled on port {tcpPort}. You may now unplug USB and connect using the phone's Wi-Fi IP."
                    : (string.IsNullOrWhiteSpace(res.ErrorMessage) ? "Failed to enable TCP/IP mode on USB device." : res.ErrorMessage)
            };
        }
    }
}
