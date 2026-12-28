import os from 'node:os';
import net from 'node:net';

export type NetworkAdapterKind =
  | 'wifi'
  | 'ethernet'
  | 'tether'
  | 'vpn'
  | 'virtual'
  | 'loopback'
  | 'unknown';

export interface DiscoveredNetworkInterface {
  name: string;
  address: string;
  netmask: string;
  cidr: string | null;
  mac: string;
  kind: NetworkAdapterKind;
  isPrivateLan: boolean;
  isRoutableLan: boolean;
  score: number;
  subnetPrefix: string | null;
}

export interface NetworkDiscoverySnapshot {
  timestamp: string;
  primaryLan: DiscoveredNetworkInterface | null;
  interfaces: DiscoveredNetworkInterface[];
  allIpv4Count: number;
  hasActiveLan: boolean;
  isCloudSandbox: boolean;
  diagnostic: string;
  remediationSteps: string[];
}

export function isValidIpv4(ip: string): boolean {
  const parts = ip.trim().split('.');
  if (parts.length !== 4) return false;
  return parts.every((p) => /^\d{1,3}$/.test(p) && Number(p) >= 0 && Number(p) <= 255);
}

export function isPrivateRfc1918Ipv4(ip: string): boolean {
  if (!isValidIpv4(ip)) return false;
  return (
    ip.startsWith('192.168.') ||
    ip.startsWith('10.') ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(ip)
  );
}

export function isLinkLocalOrLoopback(ip: string): boolean {
  return (
    !ip ||
    ip === '0.0.0.0' ||
    ip.startsWith('127.') ||
    ip.startsWith('169.254.') ||
    ip.startsWith('224.') ||
    ip.startsWith('240.')
  );
}

export function classifyAdapter(name: string, address: string): NetworkAdapterKind {
  const lower = name.toLowerCase();
  if (/^(lo|loopback)/.test(lower) || address.startsWith('127.')) return 'loopback';
  if (/wi-?fi|wlan|airport|wireless|wlp|en0/i.test(name) && !/virtual|direct/i.test(lower)) {
    return 'wifi';
  }
  if (/bluetooth|bnep|pan|rmnet|wwan|cellular|lte|5g|pdp_ip/i.test(lower)) {
    return 'tether';
  }
  if (/tun|tap|wg|wireguard|tailscale|zerotier|openvpn|vpn|nord|proton|warp|utun|ppp/i.test(lower)) {
    return 'vpn';
  }
  if (/docker|veth|br-|vmnet|vbox|hyper-v|wsl|virbr|podman|cni|flannel|kube|teredo|isatap|virtual/i.test(lower)) {
    return 'virtual';
  }
  if (/eth|enp|eno|ens|ethernet|lan|local area connection/i.test(lower)) {
    return 'ethernet';
  }
  return 'unknown';
}

function ipv4ToInt(ip: string): number {
  const [a, b, c, d] = ip.split('.').map(Number);
  return (((a << 24) | (b << 16) | (c << 8) | d) >>> 0);
}

export function isSameSubnet(ipA: string, ipB: string, netmask: string): boolean {
  if (!isValidIpv4(ipA) || !isValidIpv4(ipB) || !isValidIpv4(netmask)) return false;
  const mask = ipv4ToInt(netmask);
  if (mask === 0) return false;
  return (ipv4ToInt(ipA) & mask) === (ipv4ToInt(ipB) & mask);
}

function getSubnetPrefix(cidr: string | null, address: string): string | null {
  if (cidr && cidr.includes('/')) return cidr;
  const octets = address.split('.');
  if (octets.length === 4) return `${octets[0]}.${octets[1]}.${octets[2]}.0/24`;
  return null;
}

function scoreInterface(kind: NetworkAdapterKind, ip: string): number {
  let score = 0;
  if (kind === 'wifi') score += 50;
  else if (kind === 'ethernet') score += 45;
  else if (kind === 'unknown') score += 25;
  else if (kind === 'tether') score += 10;
  else if (kind === 'vpn') score += 8;
  else if (kind === 'virtual') score += 5;
  else return -100;

  if (ip.startsWith('192.168.')) score += 30;
  else if (ip.startsWith('10.')) score += 20;
  else if (/^172\.(1[6-9]|2\d|3[01])\./.test(ip)) score += 12;
  else if (ip.startsWith('100.')) score += 4; // CGNAT / Tailscale range
  else score += 1;

  return score;
}

/**
 * Enumerates active OS IPv4 interfaces, classifies physical LAN vs virtual/VPN/loopback,
 * and returns clear diagnostic guidance when no reachable local LAN IPv4 is available.
 */
export function discoverNetworkInterfaces(): NetworkDiscoverySnapshot {
  const raw = os.networkInterfaces();
  const discovered: DiscoveredNetworkInterface[] = [];
  let allIpv4Count = 0;
  let linkLocalOnlyCount = 0;

  for (const [name, entries] of Object.entries(raw)) {
    if (!entries) continue;
    for (const entry of entries) {
      if (entry.family !== 'IPv4') continue;
      allIpv4Count += 1;
      if (entry.internal) continue;
      if (isLinkLocalOrLoopback(entry.address)) {
        if (entry.address.startsWith('169.254.')) {
          linkLocalOnlyCount += 1;
        }
        continue;
      }

      const kind = classifyAdapter(name, entry.address);
      const isPrivateLan = isPrivateRfc1918Ipv4(entry.address);
      const isRoutableLan =
        isPrivateLan && kind !== 'virtual' && kind !== 'loopback';

      discovered.push({
        name,
        address: entry.address,
        netmask: entry.netmask || '255.255.255.0',
        cidr: entry.cidr || null,
        mac: entry.mac || '',
        kind,
        isPrivateLan,
        isRoutableLan,
        score: scoreInterface(kind, entry.address),
        subnetPrefix: getSubnetPrefix(entry.cidr || null, entry.address),
      });
    }
  }

  discovered.sort((a, b) => b.score - a.score);

  // Prefer genuine Wi-Fi / Ethernet private LAN adapters; only fall back to other non-loopback IPv4 if none exist
  const physicalLan = discovered.find((n) => n.isRoutableLan && n.kind !== 'tether' && n.kind !== 'vpn') || null;
  const fallbackLan = physicalLan || discovered.find((n) => n.isPrivateLan) || discovered[0] || null;
  const hasActiveLan = Boolean(fallbackLan && !isLinkLocalOrLoopback(fallbackLan.address));

  const isCloudSandbox = !hasActiveLan && linkLocalOnlyCount > 0;

  let diagnostic = '';
  const remediationSteps: string[] = [];

  if (physicalLan) {
    diagnostic = `Active ${physicalLan.kind === 'wifi' ? 'Wi-Fi' : physicalLan.kind === 'ethernet' ? 'Ethernet' : 'LAN'} interface detected on ${physicalLan.name} (${physicalLan.address}).`;
  } else if (fallbackLan) {
    if (fallbackLan.kind === 'vpn') {
      diagnostic = `Only a VPN tunnel interface (${fallbackLan.name} · ${fallbackLan.address}) was detected. Direct LAN discovery may be blocked while VPN is active.`;
      remediationSteps.push(
        'Pause your VPN or enable "Allow Local Network / LAN Access" in VPN settings.',
        'Connect both this PC and your Android phone to the same Wi-Fi router (disable mobile data on the phone).',
        'On Windows, set the Wi-Fi network profile to Private so local discovery and WebRTC LAN traffic are permitted.'
      );
    } else if (fallbackLan.kind === 'virtual') {
      diagnostic = `Only a virtual/container adapter (${fallbackLan.name} · ${fallbackLan.address}) is visible in this environment.`;
      remediationSteps.push(
        'Cloud/container sandboxes do not share your home Wi-Fi subnet; run the installed Windows Exclusive Mirror app for direct LAN discovery.',
        'Connect both PC and phone to the same Wi-Fi network (or enable a Windows Mobile Hotspot as a temporary direct LAN).',
        'Allow Exclusive Mirror through Windows Defender Firewall on Private networks.'
      );
    } else {
      diagnostic = `Non-standard IPv4 interface detected (${fallbackLan.name} · ${fallbackLan.address}). Ensure your phone can reach this address on the same local network.`;
      remediationSteps.push(
        'Verify your phone is on Wi-Fi (not cellular data) and connected to the same router.',
        'Disable AP/Client Isolation on your Wi-Fi router if devices cannot reach each other.'
      );
    }
  } else if (isCloudSandbox) {
    diagnostic =
      'Running in a cloud/container preview server — it has no access to your local home Wi-Fi subnet (192.168.x.x).';
    remediationSteps.push(
      'Use "Start Wi-Fi QR Pairing" above to mirror wirelessly from your phone browser right now (no LAN ADB needed).',
      'Or use the USB Debugging tab with a data cable in Chrome/Edge (WebUSB).',
      'For direct LAN Wi-Fi ADB (192.168.x.x:5555), run the installed Exclusive Mirror desktop app locally on your Windows PC.'
    );
  } else {
    diagnostic =
      'No active non-loopback IPv4 LAN interface was detected on this host.';
    remediationSteps.push(
      'Connect this PC to a Wi-Fi network or Ethernet cable (avoid offline/Airplane mode).',
      'If using a phone hotspot, wait a few seconds for DHCP to assign a valid IPv4 address (not 169.254.x.x).',
      'On Windows, run `ipconfig /renew` if your adapter shows an APIPA address (169.254.x.x).',
      'Ensure firewall rules allow local Private network discovery.'
    );
  }

  return {
    timestamp: new Date().toISOString(),
    primaryLan: fallbackLan,
    interfaces: discovered,
    allIpv4Count,
    hasActiveLan,
    isCloudSandbox,
    diagnostic,
    remediationSteps,
  };
}

export function getPreferredLanIpv4(): string | null {
  return discoverNetworkInterfaces().primaryLan?.address || null;
}

export interface ReachabilityResult {
  targetIp: string;
  port: number | null;
  sameSubnet: boolean;
  matchedInterface: string | null;
  tcpReachable: boolean | null;
  rttMs: number | null;
  message: string;
}

/**
 * Checks whether a target Android IP shares a local subnet with an active PC interface
 * and optionally performs a short direct TCP probe to verify port reachability.
 */
export async function verifyLanReachability(
  targetIp: string,
  port?: number | null,
  timeoutMs = 1800
): Promise<ReachabilityResult> {
  const cleanIp = targetIp.trim();
  if (!isValidIpv4(cleanIp) || isLinkLocalOrLoopback(cleanIp)) {
    return {
      targetIp: cleanIp,
      port: port ?? null,
      sameSubnet: false,
      matchedInterface: null,
      tcpReachable: false,
      rttMs: null,
      message: 'Enter a valid local IPv4 address assigned by your Wi-Fi router.',
    };
  }

  const snapshot = discoverNetworkInterfaces();
  const matched = snapshot.interfaces.find((iface) =>
    isSameSubnet(iface.address, cleanIp, iface.netmask)
  );

  const safePort =
    typeof port === 'number' && Number.isInteger(port) && port >= 1 && port <= 65535
      ? port
      : null;

  if (!snapshot.hasActiveLan) {
    return {
      targetIp: cleanIp,
      port: safePort,
      sameSubnet: false,
      matchedInterface: null,
      tcpReachable: false,
      rttMs: null,
      message: snapshot.isCloudSandbox
        ? `This cloud preview server cannot reach your private Wi-Fi IP (${cleanIp}${safePort ? `:${safePort}` : ''}). Use Wi-Fi QR Pairing / Cable-Free QR Mirror to connect from your phone browser, or run the Windows desktop app locally for direct LAN ADB.`
        : 'No active local Wi-Fi or Ethernet interface is available on this host to reach this device.',
    };
  }

  let tcpReachable: boolean | null = null;
  let rttMs: number | null = null;

  if (safePort !== null) {
    const start = Date.now();
    tcpReachable = await new Promise<boolean>((resolve) => {
      const socket = new net.Socket();
      let settled = false;
      const done = (ok: boolean) => {
        if (settled) return;
        settled = true;
        socket.destroy();
        resolve(ok);
      };
      socket.setTimeout(timeoutMs);
      socket.once('connect', () => {
        rttMs = Math.max(1, Date.now() - start);
        done(true);
      });
      socket.once('timeout', () => done(false));
      socket.once('error', () => done(false));
      socket.connect(safePort, cleanIp);
    });
  }

  if (tcpReachable === true) {
    return {
      targetIp: cleanIp,
      port: safePort,
      sameSubnet: Boolean(matched),
      matchedInterface: matched?.name || null,
      tcpReachable: true,
      rttMs,
      message: `Device ${cleanIp}:${safePort} is reachable (${rttMs} ms)${matched ? ` via ${matched.name}` : ''}.`,
    };
  }

  if (!matched) {
    return {
      targetIp: cleanIp,
      port: safePort,
      sameSubnet: false,
      matchedInterface: null,
      tcpReachable,
      rttMs: null,
      message: snapshot.primaryLan
        ? `${cleanIp} is not on the same subnet as ${snapshot.primaryLan.name} (${snapshot.primaryLan.subnetPrefix || snapshot.primaryLan.address}). Connect both devices to the same Wi-Fi network.`
        : 'No active local LAN interface is available to reach this device.',
    };
  }

  if (safePort !== null && tcpReachable === false) {
    return {
      targetIp: cleanIp,
      port: safePort,
      sameSubnet: true,
      matchedInterface: matched.name,
      tcpReachable: false,
      rttMs: null,
      message: `Same subnet (${matched.name}), but port ${safePort} did not answer. Confirm Wireless Debugging is enabled and router AP isolation is off.`,
    };
  }

  return {
    targetIp: cleanIp,
    port: safePort,
    sameSubnet: true,
    matchedInterface: matched.name,
    tcpReachable: null,
    rttMs: null,
    message: `${cleanIp} shares subnet ${matched.subnetPrefix || matched.address} on ${matched.name}.`,
  };
}
