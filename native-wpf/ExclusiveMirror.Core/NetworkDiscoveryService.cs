using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Threading;
using System.Threading.Tasks;
using ExclusiveMirror.Core.Models;

namespace ExclusiveMirror.Core.Services
{
    public sealed class ReachabilityCheckResult
    {
        public string TargetIp { get; set; } = string.Empty;
        public int? Port { get; set; }
        public bool SameSubnet { get; set; }
        public string? MatchedInterface { get; set; }
        public bool? TcpReachable { get; set; }
        public long? RttMs { get; set; }
        public string Message { get; set; } = string.Empty;
    }

    /// <summary>
    /// Native OS IPv4 LAN interface discovery, adapter classification, subnet verification,
    /// and direct TCP reachability diagnostics with zero hardcoded IP addresses.
    /// </summary>
    public static class NetworkDiscoveryService
    {
        public static NetworkDiscoveryReport Discover()
        {
            var discovered = new List<NetworkInterfaceInfo>();

            foreach (var nic in NetworkInterface.GetAllNetworkInterfaces())
            {
                if (nic.OperationalStatus != OperationalStatus.Up)
                    continue;
                if (nic.NetworkInterfaceType == NetworkInterfaceType.Loopback)
                    continue;

                var props = nic.GetIPProperties();
                foreach (var uni in props.UnicastAddresses)
                {
                    if (uni.Address.AddressFamily != AddressFamily.InterNetwork)
                        continue;

                    var ip = uni.Address.ToString();
                    if (IsLinkLocalOrLoopback(ip))
                        continue;

                    var mask = uni.IPv4Mask?.ToString() ?? "255.255.255.0";
                    var kind = ClassifyAdapter(nic, ip);
                    var isPrivate = IsPrivateRfc1918(ip);
                    var isRoutable = isPrivate && kind is not NetworkAdapterKind.Virtual and not NetworkAdapterKind.Loopback;

                    discovered.Add(new NetworkInterfaceInfo
                    {
                        Name = nic.Name,
                        Description = nic.Description,
                        Address = ip,
                        Netmask = mask,
                        SubnetPrefix = ComputeSubnetPrefix(uni.Address, uni.IPv4Mask),
                        Kind = kind,
                        IsPrivateLan = isPrivate,
                        IsRoutableLan = isRoutable,
                        Score = ScoreAdapter(kind, ip)
                    });
                }
            }

            discovered = discovered.OrderByDescending(i => i.Score).ToList();
            var physical = discovered.FirstOrDefault(i => i.IsRoutableLan && i.Kind is not NetworkAdapterKind.Vpn and not NetworkAdapterKind.Tether);
            var primary = physical ?? discovered.FirstOrDefault(i => i.IsPrivateLan) ?? discovered.FirstOrDefault();

            var report = new NetworkDiscoveryReport
            {
                PrimaryLan = primary,
                Interfaces = discovered,
                HasActiveLan = primary != null
            };

            if (physical != null)
            {
                report.Diagnostic = $"Active {physical.Kind} LAN interface ready on {physical.Name} ({physical.Address}).";
            }
            else if (primary != null && primary.Kind == NetworkAdapterKind.Vpn)
            {
                report.Diagnostic = $"Only VPN tunnel adapter ({primary.Name} · {primary.Address}) detected. Direct LAN discovery may be blocked.";
                report.RemediationSteps.Add("Pause your VPN or enable Allow Local Network Access.");
                report.RemediationSteps.Add("Connect both PC and Android phone to the same Wi-Fi network.");
                report.RemediationSteps.Add("Set the Windows Wi-Fi network profile to Private.");
            }
            else if (primary != null && primary.Kind == NetworkAdapterKind.Virtual)
            {
                report.Diagnostic = $"Only virtual adapter ({primary.Name} · {primary.Address}) detected.";
                report.RemediationSteps.Add("Connect this PC to physical Wi-Fi or Ethernet (or use Windows Mobile Hotspot).");
                report.RemediationSteps.Add("Allow Exclusive Mirror through Windows Defender Firewall on Private networks.");
            }
            else if (primary != null)
            {
                report.Diagnostic = $"Non-standard IPv4 adapter detected ({primary.Name} · {primary.Address}).";
                report.RemediationSteps.Add("Ensure AP/Client Isolation is disabled on your Wi-Fi router.");
            }
            else
            {
                report.Diagnostic = "No active non-loopback IPv4 LAN interface was detected.";
                report.RemediationSteps.Add("Connect this PC to Wi-Fi or Ethernet (disable Airplane mode).");
                report.RemediationSteps.Add("Run ipconfig /renew if your adapter displays 169.254.x.x.");
            }

            return report;
        }

        public static async Task<ReachabilityCheckResult> VerifyReachabilityAsync(
            string targetIp,
            int? port = null,
            int timeoutMs = 1800,
            CancellationToken cancellationToken = default)
        {
            var cleanIp = targetIp.Trim();
            if (!IPAddress.TryParse(cleanIp, out var parsedIp) ||
                parsedIp.AddressFamily != AddressFamily.InterNetwork ||
                IsLinkLocalOrLoopback(cleanIp))
            {
                return new ReachabilityCheckResult
                {
                    TargetIp = cleanIp,
                    Port = port,
                    SameSubnet = false,
                    TcpReachable = false,
                    Message = "Enter a valid local IPv4 address assigned by your Wi-Fi router."
                };
            }

            var report = Discover();
            var matched = report.Interfaces.FirstOrDefault(i =>
                IPAddress.TryParse(i.Address, out var localIp) &&
                IPAddress.TryParse(i.Netmask, out var maskIp) &&
                IsSameSubnet(localIp, parsedIp, maskIp));

            bool? tcpOk = null;
            long? rtt = null;

            if (port.HasValue && port.Value >= 1 && port.Value <= 65535)
            {
                var sw = Stopwatch.StartNew();
                using var tcp = new TcpClient();
                using var timeoutCts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
                timeoutCts.CancelAfter(timeoutMs);
                try
                {
                    await tcp.ConnectAsync(parsedIp, port.Value, timeoutCts.Token).ConfigureAwait(false);
                    sw.Stop();
                    tcpOk = true;
                    rtt = Math.Max(1, sw.ElapsedMilliseconds);
                }
                catch
                {
                    tcpOk = false;
                }
            }

            if (tcpOk == true)
            {
                return new ReachabilityCheckResult
                {
                    TargetIp = cleanIp,
                    Port = port,
                    SameSubnet = matched != null,
                    MatchedInterface = matched?.Name,
                    TcpReachable = true,
                    RttMs = rtt,
                    Message = $"Device {cleanIp}:{port} is reachable ({rtt} ms){(matched != null ? $" via {matched.Name}" : string.Empty)}."
                };
            }

            if (matched == null)
            {
                return new ReachabilityCheckResult
                {
                    TargetIp = cleanIp,
                    Port = port,
                    SameSubnet = false,
                    TcpReachable = tcpOk,
                    Message = report.PrimaryLan != null
                        ? $"{cleanIp} is not on the same subnet as {report.PrimaryLan.Name} ({report.PrimaryLan.SubnetPrefix}). Connect both devices to the same Wi-Fi network."
                        : "No active local LAN interface is available to reach this device."
                };
            }

            if (port.HasValue && tcpOk == false)
            {
                return new ReachabilityCheckResult
                {
                    TargetIp = cleanIp,
                    Port = port,
                    SameSubnet = true,
                    MatchedInterface = matched.Name,
                    TcpReachable = false,
                    Message = $"Same subnet ({matched.Name}), but port {port} did not answer. Confirm Wireless Debugging is on and router AP isolation is disabled."
                };
            }

            return new ReachabilityCheckResult
            {
                TargetIp = cleanIp,
                Port = port,
                SameSubnet = true,
                MatchedInterface = matched.Name,
                TcpReachable = null,
                Message = $"{cleanIp} shares subnet {matched.SubnetPrefix} on {matched.Name}."
            };
        }

        private static bool IsLinkLocalOrLoopback(string ip) =>
            string.IsNullOrWhiteSpace(ip) ||
            ip == "0.0.0.0" ||
            ip.StartsWith("127.", StringComparison.Ordinal) ||
            ip.StartsWith("169.254.", StringComparison.Ordinal) ||
            ip.StartsWith("224.", StringComparison.Ordinal) ||
            ip.StartsWith("240.", StringComparison.Ordinal);

        private static bool IsPrivateRfc1918(string ip)
        {
            if (ip.StartsWith("192.168.", StringComparison.Ordinal) || ip.StartsWith("10.", StringComparison.Ordinal))
                return true;
            var parts = ip.Split('.');
            return parts.Length == 4 &&
                   parts[0] == "172" &&
                   int.TryParse(parts[1], out var second) &&
                   second is >= 16 and <= 31;
        }

        private static NetworkAdapterKind ClassifyAdapter(NetworkInterface nic, string ip)
        {
            var combined = $"{nic.Name} {nic.Description}".ToLowerInvariant();
            if (nic.NetworkInterfaceType == NetworkInterfaceType.Loopback || ip.StartsWith("127.", StringComparison.Ordinal))
                return NetworkAdapterKind.Loopback;
            if (combined.Contains("tailscale") || combined.Contains("wireguard") || combined.Contains("zerotier") ||
                combined.Contains("openvpn") || combined.Contains("tun") || combined.Contains("tap") || combined.Contains("vpn"))
                return NetworkAdapterKind.Vpn;
            if (combined.Contains("hyper-v") || combined.Contains("vethernet") || combined.Contains("wsl") ||
                combined.Contains("vmware") || combined.Contains("virtualbox") || combined.Contains("docker") || combined.Contains("virtual"))
                return NetworkAdapterKind.Virtual;
            if (nic.NetworkInterfaceType == NetworkInterfaceType.Wireless80211 || combined.Contains("wi-fi") || combined.Contains("wireless"))
                return NetworkAdapterKind.Wifi;
            if (nic.NetworkInterfaceType == NetworkInterfaceType.Ethernet || combined.Contains("ethernet"))
                return NetworkAdapterKind.Ethernet;
            if (combined.Contains("bluetooth") || combined.Contains("cellular") || combined.Contains("wwan"))
                return NetworkAdapterKind.Tether;
            return NetworkAdapterKind.Unknown;
        }

        private static int ScoreAdapter(NetworkAdapterKind kind, string ip)
        {
            var score = kind switch
            {
                NetworkAdapterKind.Wifi => 50,
                NetworkAdapterKind.Ethernet => 45,
                NetworkAdapterKind.Unknown => 25,
                NetworkAdapterKind.Tether => 10,
                NetworkAdapterKind.Vpn => 8,
                NetworkAdapterKind.Virtual => 5,
                _ => -100
            };

            if (ip.StartsWith("192.168.", StringComparison.Ordinal)) score += 30;
            else if (ip.StartsWith("10.", StringComparison.Ordinal)) score += 20;
            else if (IsPrivateRfc1918(ip)) score += 12;
            return score;
        }

        private static bool IsSameSubnet(IPAddress a, IPAddress b, IPAddress mask)
        {
            var ba = a.GetAddressBytes();
            var bb = b.GetAddressBytes();
            var bm = mask.GetAddressBytes();
            for (var i = 0; i < 4; i++)
            {
                if ((ba[i] & bm[i]) != (bb[i] & bm[i]))
                    return false;
            }
            return true;
        }

        private static string ComputeSubnetPrefix(IPAddress address, IPAddress? mask)
        {
            var ba = address.GetAddressBytes();
            var bm = mask?.GetAddressBytes() ?? new byte[] { 255, 255, 255, 0 };
            var prefixLen = 0;
            foreach (var b in bm)
            {
                for (var bit = 7; bit >= 0; bit--)
                {
                    if ((b & (1 << bit)) != 0) prefixLen++;
                }
            }
            return $"{ba[0] & bm[0]}.{ba[1] & bm[1]}.{ba[2] & bm[2]}.{ba[3] & bm[3]}/{prefixLen}";
        }
    }
}
