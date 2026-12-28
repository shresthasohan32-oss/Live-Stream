import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Battery,
  Bluetooth,
  Camera,
  Check,
  Copy,
  Download,
  ExternalLink,
  KeyRound,
  MonitorPlay,
  Play,
  QrCode,
  RefreshCw,
  RotateCw,
  ShieldCheck,
  Smartphone,
  Trash2,
  Unplug,
  Usb,
  Wifi,
} from 'lucide-react';
import {
  enableWebUsbWirelessAdb,
  probeWebUsbAvailability,
  WebUsbPolicyError,
  type WebUsbAvailability,
  type WebUsbDeviceDetails,
} from '../services/webUsbAdb';
import {
  getDesktopBridge,
  type DesktopInfoPayload,
} from '../services/desktopBridge';
import type {
  CompanionConnectionPhase,
  CompanionPhoneInfo,
} from '../services/webrtcCompanion';
import {
  formatConnectionStateLabel,
  sharedConnectionManager,
  type ManagedDeviceSession,
  type WebRtcLiveMetrics,
} from '../services/connectionManager';
import type {
  AdbDeviceSummary,
  ConnectionMethod,
  DesktopEngineStatus,
  HardwareCapabilities,
  SystemStatus,
  TrustedDevice,
  UpgradePromptPayload,
  VideoQualitySettings,
} from '../types';

interface ConnectViewProps {
  systemStatus: SystemStatus | null;
  adbDevices: AdbDeviceSummary[];
  capabilities: HardwareCapabilities | null;
  trustedDevices: TrustedDevice[];
  activeDeviceId: string | null;
  autoReconnect: boolean;
  quality: VideoQualitySettings;
  onToggleAutoReconnect: (next: boolean) => void;
  onRefreshAdb: () => Promise<void>;
  onSelectActiveDevice: (deviceId: string) => void;
  onRenameDevice: (deviceId: string, name: string) => void;
  onRemoveDevice: (deviceId: string) => void;
  onAddTrustedDevice: (device: TrustedDevice) => void;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
  authFetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  onUpgradeRequired?: (prompt: UpgradePromptPayload) => void;
  webUsbConnection: WebUsbDeviceDetails | null;
  isStreamActive: boolean;
  onConnectWebUsb: () => Promise<WebUsbDeviceDetails | null>;
  onDisconnectWebUsb: () => Promise<void>;
  onStartWebUsbMirror: () => Promise<void>;
  onStartHostAdbMirror: (serial: string) => Promise<void>;
  onCaptureScreenshot: () => Promise<void>;
  onOpenMirrorView: () => void;
  companionSession: {
    code: string;
    joinUrl: string;
    qrDataUrl: string | null;
    expiresAt: string;
  } | null;
  companionPhase: CompanionConnectionPhase | 'idle';
  companionPhoneInfo: CompanionPhoneInfo | null;
  onStartCompanionSession: () => Promise<void>;
  onStopCompanionSession: () => void;
}

function isLanIpv4(address: string): boolean {
  if (!address || address.startsWith('169.254.') || address.startsWith('127.') || address === '0.0.0.0') {
    return false;
  }
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(address);
}

export const ConnectView: React.FC<ConnectViewProps> = ({
  systemStatus,
  adbDevices,
  capabilities,
  trustedDevices,
  activeDeviceId,
  autoReconnect,
  quality,
  onToggleAutoReconnect,
  onRefreshAdb,
  onSelectActiveDevice,
  onRenameDevice,
  onRemoveDevice,
  onAddTrustedDevice,
  onNotify,
  authFetch,
  onUpgradeRequired,
  webUsbConnection,
  isStreamActive,
  onConnectWebUsb,
  onDisconnectWebUsb,
  onStartWebUsbMirror,
  onStartHostAdbMirror,
  onCaptureScreenshot,
  onOpenMirrorView,
  companionSession,
  companionPhase,
  companionPhoneInfo,
  onStartCompanionSession,
  onStopCompanionSession,
}) => {
  const desktopBridge = getDesktopBridge();
  const [method, setMethod] = useState<ConnectionMethod>('usb');
  const [scanningAdb, setScanningAdb] = useState(false);
  const [engineStatus, setEngineStatus] = useState<DesktopEngineStatus | null>(null);
  const [desktopInfo, setDesktopInfo] = useState<DesktopInfoPayload | null>(null);
  const [engineBusy, setEngineBusy] = useState<'start' | 'restart' | 'launch' | 'install' | null>(null);

  const [usbAvailability, setUsbAvailability] = useState<WebUsbAvailability>({
    supported: Boolean(capabilities?.webUsbSupported),
    policyBlocked: false,
    inIframe: false,
  });
  const [usbBusy, setUsbBusy] = useState<'connect' | 'mirror' | 'tcpip' | null>(null);
  const [usbWirelessResult, setUsbWirelessResult] = useState<string | null>(null);
  const [companionBusy, setCompanionBusy] = useState(false);

  // Direct Wi-Fi / LAN IP state
  const [wifiHost, setWifiHost] = useState('');
  const [wifiPort, setWifiPort] = useState('5555');
  const [connectingWifi, setConnectingWifi] = useState(false);

  // Android 11+ Two-Step Wireless ADB state
  const [pairHost, setPairHost] = useState('');
  const [pairPort, setPairPort] = useState('');
  const [pairCode, setPairCode] = useState('');
  const [connectPort, setConnectPort] = useState('');
  const [autoLaunchMirror, setAutoLaunchMirror] = useState(true);
  const [pairingBusy, setPairingBusy] = useState(false);

  // Bluetooth state
  const [btDetected, setBtDetected] = useState<
    Array<{ name: string; id: string; batteryLevel: number | null }>
  >([]);
  const [btScanning, setBtScanning] = useState(false);
  const [btAvailability, setBtAvailability] = useState<'checking' | 'available' | 'unavailable' | 'unsupported'>('checking');
  const [btLastError, setBtLastError] = useState<string | null>(null);
  const [editingNameId, setEditingNameId] = useState<string | null>(null);
  const [editingNameVal, setEditingNameVal] = useState('');

  // Shared connection manager + live WebRTC metrics + reachability probe
  const [activeManagedSession, setActiveManagedSession] = useState<ManagedDeviceSession | null>(null);
  const [liveMetrics, setLiveMetrics] = useState<WebRtcLiveMetrics | null>(null);
  const [reachabilityBusy, setReachabilityBusy] = useState(false);
  const [refreshingNet, setRefreshingNet] = useState(false);
  const [localNetSnapshot, setLocalNetSnapshot] = useState<{
    interfaces: Array<{ name: string; address: string; kind?: string }>;
    hasActiveLan: boolean;
    isCloudSandbox?: boolean;
    diagnostic: string;
    remediationSteps: string[];
  } | null>(null);
  const [reachabilityResult, setReachabilityResult] = useState<{
    targetIp: string;
    port: number | null;
    sameSubnet: boolean;
    tcpReachable: boolean | null;
    rttMs: number | null;
    message: string;
  } | null>(null);

  useEffect(() => {
    return sharedConnectionManager.subscribe(({ activeSession, metrics }) => {
      setActiveManagedSession(activeSession);
      setLiveMetrics(metrics);
    });
  }, []);

  useEffect(() => {
    const nav = navigator as Navigator & {
      bluetooth?: { getAvailability?: () => Promise<boolean> };
    };
    if (!nav.bluetooth) {
      setBtAvailability('unsupported');
      return;
    }
    if (typeof nav.bluetooth.getAvailability !== 'function') {
      setBtAvailability('available');
      return;
    }
    nav.bluetooth
      .getAvailability()
      .then((ok) => setBtAvailability(ok ? 'available' : 'unavailable'))
      .catch(() => setBtAvailability('available'));
  }, []);

  useEffect(() => {
    if (webUsbConnection) {
      sharedConnectionManager.upsertSession({
        deviceId: `usb:${webUsbConnection.serial}`,
        name: webUsbConnection.name,
        transport: 'usb',
        endpoint: webUsbConnection.serial,
        state: isStreamActive ? 'streaming' : 'connected',
        authorized: true,
      });
    }
  }, [webUsbConnection, isStreamActive]);

  useEffect(() => {
    adbDevices.forEach((dev) => {
      const state =
        dev.state === 'device'
          ? isStreamActive && activeDeviceId === `adb-${dev.serial}`
            ? 'streaming'
            : 'connected'
          : dev.state === 'unauthorized'
            ? 'permission_denied'
            : 'disconnected';
      sharedConnectionManager.upsertSession({
        deviceId: `adb:${dev.serial}`,
        name: dev.model,
        transport: dev.transport === 'usb' ? 'usb' : 'wireless-adb',
        endpoint: dev.serial,
        state,
        authorized: dev.state === 'device',
      });
    });
  }, [adbDevices, isStreamActive, activeDeviceId]);

  const loadEngineStatus = useCallback(async () => {
    try {
      const [res, desktopData] = await Promise.all([
        authFetch('/api/desktop/status'),
        desktopBridge ? desktopBridge.getDesktopInfo().catch(() => null) : Promise.resolve(null),
      ]);
      if (desktopData) setDesktopInfo(desktopData);
      if (res.ok) {
        setEngineStatus((await res.json()) as DesktopEngineStatus);
      }
    } catch {
      // ignore transient poll error
    }
  }, [authFetch, desktopBridge]);

  useEffect(() => {
    loadEngineStatus();
    probeWebUsbAvailability().then(setUsbAvailability).catch(() => {});
  }, [loadEngineStatus]);

  useEffect(() => {
    if (!desktopBridge?.onDevicesChanged) return;
    return desktopBridge.onDevicesChanged(() => {
      void onRefreshAdb();
    });
  }, [desktopBridge, onRefreshAdb]);

  const hostAdbReady = Boolean(
    desktopInfo?.adb.available || engineStatus?.adbAvailable || systemStatus?.adb.available
  );
  const mirrorEngineReady = true;
  const activeLanInterfaces = (systemStatus?.networks || []).filter((n) => isLanIpv4(n.address));

  const launchNativeMirrorForSerial = useCallback(
    async (serial?: string) => {
      if (serial) {
        onOpenMirrorView();
        await onStartHostAdbMirror(serial);
        return;
      }
      if (webUsbConnection) {
        onOpenMirrorView();
        await onStartWebUsbMirror();
        return;
      }
      onOpenMirrorView();
      onNotify(
        'Connect an Android phone via USB ADB, Wireless ADB, or Wi-Fi QR first to start mobile mirroring.',
        'info'
      );
    },
    [onOpenMirrorView, onStartHostAdbMirror, webUsbConnection, onStartWebUsbMirror, onNotify]
  );

  const handleScanAdb = async () => {
    setScanningAdb(true);
    try {
      await Promise.all([onRefreshAdb(), loadEngineStatus()]);
      onNotify('ADB device scan completed.', 'info');
    } finally {
      setScanningAdb(false);
    }
  };

  const handleInAppWebUsbConnect = async () => {
    setUsbBusy('connect');
    try {
      await onConnectWebUsb();
    } catch (err) {
      if (err instanceof WebUsbPolicyError) {
        setUsbAvailability((prev) => ({ ...prev, policyBlocked: true }));
        onNotify(err.message, 'error');
      } else {
        onNotify(err instanceof Error ? err.message : 'Unable to connect USB phone.', 'error');
      }
    } finally {
      setUsbBusy(null);
    }
  };

  const handleInAppWebUsbMirror = async () => {
    setUsbBusy('mirror');
    try {
      await onStartWebUsbMirror();
    } catch (err) {
      if (err instanceof WebUsbPolicyError) {
        setUsbAvailability((prev) => ({ ...prev, policyBlocked: true }));
      }
      onNotify(err instanceof Error ? err.message : 'Unable to start USB mirroring.', 'error');
    } finally {
      setUsbBusy(null);
    }
  };

  const handleEnableWirelessFromUsb = async () => {
    if (!webUsbConnection?.adb) {
      onNotify('Connect a USB phone first to switch it into Wireless ADB.', 'info');
      return;
    }
    setUsbBusy('tcpip');
    try {
      const res = await enableWebUsbWirelessAdb(webUsbConnection.adb, 5555);
      setUsbWirelessResult(res.endpoint || 'Port 5555 active');
      if (res.endpoint) {
        const [ip] = res.endpoint.split(':');
        setWifiHost(ip);
        setPairHost(ip);
        setConnectPort('5555');
        onAddTrustedDevice({
          id: `wadb-${res.endpoint}`,
          name: `${webUsbConnection.name} (Wireless)`,
          model: webUsbConnection.model,
          manufacturer: webUsbConnection.manufacturer,
          androidVersion: webUsbConnection.androidVersion,
          resolution: webUsbConnection.resolution,
          batteryLevel: webUsbConnection.batteryLevel,
          connectionType: 'wireless-adb',
          endpoint: res.endpoint,
          lastConnectedAt: new Date().toISOString(),
          trusted: true,
        });
      }
      onNotify(
        res.endpoint
          ? `Wireless ADB enabled at ${res.endpoint}`
          : 'Wireless ADB port 5555 enabled on phone.',
        'success'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to enable Wireless ADB.', 'error');
    } finally {
      setUsbBusy(null);
    }
  };

  const handleLaunchQrCompanion = async (switchToWifiTab = false) => {
    setCompanionBusy(true);
    try {
      await onStartCompanionSession();
      if (switchToWifiTab) setMethod('wifi');
    } finally {
      setCompanionBusy(false);
    }
  };

  const handleRefreshNetworkInterfaces = async () => {
    setRefreshingNet(true);
    try {
      if (desktopBridge?.getNetworkInterfaces) {
        const res = await desktopBridge.getNetworkInterfaces();
        if (res && Array.isArray(res.interfaces) && res.interfaces.length > 0) {
          setLocalNetSnapshot({
            interfaces: res.interfaces.map((i: { name: string; address: string; kind?: string }) => ({
              name: i.name,
              address: i.address,
              kind: i.kind,
            })),
            hasActiveLan: true,
            isCloudSandbox: false,
            diagnostic: `Detected ${res.interfaces.length} local network interface(s) via desktop host.`,
            remediationSteps: [],
          });
          onNotify('Local network interfaces refreshed.', 'success');
          return;
        }
      }
      const res = await authFetch('/api/network/interfaces');
      const data = await res.json();
      if (res.ok) {
        setLocalNetSnapshot({
          interfaces: Array.isArray(data.interfaces) ? data.interfaces : [],
          hasActiveLan: Boolean(data.hasActiveLan),
          isCloudSandbox: Boolean(data.isCloudSandbox),
          diagnostic: data.diagnostic || '',
          remediationSteps: Array.isArray(data.remediationSteps) ? data.remediationSteps : [],
        });
        onNotify(data.hasActiveLan ? 'LAN interfaces updated.' : 'No local LAN adapter detected on this host.', 'info');
      }
    } catch {
      onNotify('Could not refresh network interfaces.', 'error');
    } finally {
      setRefreshingNet(false);
    }
  };

  const handleCheckReachability = async (rawHost: string, rawPort?: string) => {
    const targetIp = rawHost.trim();
    if (!targetIp) {
      onNotify('Enter the phone IP address shown in Wi-Fi or Wireless debugging first.', 'error');
      return;
    }
    const parsedPort = rawPort && rawPort.trim() ? Number(rawPort.trim()) : undefined;
    setReachabilityBusy(true);
    setReachabilityResult(null);
    try {
      const res = await authFetch('/api/network/verify-reachability', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetIp,
          ...(parsedPort && Number.isFinite(parsedPort) ? { port: parsedPort } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        onNotify(data.error || 'Reachability check failed.', 'error');
        return;
      }
      setReachabilityResult(data);
      onNotify(
        data.message || 'Reachability check complete.',
        data.tcpReachable === true || (data.sameSubnet && data.tcpReachable === null)
          ? 'success'
          : 'info'
      );
    } catch {
      onNotify('Unable to contact backend network verifier.', 'error');
    } finally {
      setReachabilityBusy(false);
    }
  };

  const handleWebBluetoothScan = async () => {
    setBtLastError(null);
    const nav = navigator as Navigator & {
      bluetooth?: {
        getAvailability?: () => Promise<boolean>;
        requestDevice: (opts: {
          acceptAllDevices: boolean;
          optionalServices?: string[];
        }) => Promise<{
          name?: string;
          id: string;
          gatt?: {
            connect: () => Promise<{
              getPrimaryService: (svc: string) => Promise<{
                getCharacteristic: (ch: string) => Promise<{
                  readValue: () => Promise<DataView>;
                }>;
              }>;
              disconnect: () => void;
            }>;
          };
        }>;
      };
    };
    if (!nav.bluetooth) {
      const msg =
        'Web Bluetooth is unavailable in this browser. Use Chrome, Edge, or the installed Desktop app — or launch Wi-Fi QR handoff directly.';
      setBtAvailability('unsupported');
      setBtLastError(msg);
      sharedConnectionManager.upsertSession({
        deviceId: 'bluetooth:discovery',
        name: 'Bluetooth Adapter',
        transport: 'bluetooth',
        state: 'connection_failed',
        lastError: msg,
      });
      onNotify(msg, 'error');
      return;
    }
    if (typeof nav.bluetooth.getAvailability === 'function') {
      const available = await nav.bluetooth.getAvailability().catch(() => true);
      if (!available) {
        const msg =
          'No active Bluetooth adapter detected. Turn on Bluetooth in Windows/OS settings and retry, or use Wi-Fi QR handoff.';
        setBtAvailability('unavailable');
        setBtLastError(msg);
        sharedConnectionManager.upsertSession({
          deviceId: 'bluetooth:discovery',
          name: 'Bluetooth Adapter',
          transport: 'bluetooth',
          state: 'connection_failed',
          lastError: msg,
        });
        onNotify(msg, 'error');
        return;
      }
      setBtAvailability('available');
    }

    setBtScanning(true);
    sharedConnectionManager.upsertSession({
      deviceId: 'bluetooth:discovery',
      name: 'Bluetooth Discovery',
      transport: 'bluetooth',
      state: 'searching',
    });
    try {
      const device = await nav.bluetooth.requestDevice({
        acceptAllDevices: true,
        optionalServices: ['battery_service', 'device_information', 'generic_access'],
      });
      const label = device.name || 'Bluetooth Phone';
      let batteryLevel: number | null = null;
      if (device.gatt) {
        try {
          const server = await Promise.race([
            device.gatt.connect(),
            new Promise<never>((_, reject) =>
              window.setTimeout(() => reject(new Error('GATT_TIMEOUT')), 3500)
            ),
          ]);
          try {
            const batSvc = await server.getPrimaryService('battery_service');
            const batChar = await batSvc.getCharacteristic('battery_level');
            const val = await batChar.readValue();
            batteryLevel = val.getUint8(0);
          } catch {
            // BLE device did not expose battery_service
          } finally {
            server.disconnect();
          }
        } catch {
          // Classic BT phone or GATT timeout
        }
      }

      setBtDetected((prev) =>
        prev.some((d) => d.id === device.id)
          ? prev
          : [...prev, { name: label, id: device.id, batteryLevel }]
      );
      sharedConnectionManager.upsertSession({
        deviceId: `bt:${device.id}`,
        name: label,
        transport: 'bluetooth',
        endpoint: device.id.slice(0, 14),
        state: 'device_detected',
        authorized: true,
      });
      onAddTrustedDevice({
        id: `bt-${device.id}`,
        name: label,
        model: label,
        manufacturer: 'Bluetooth',
        androidVersion: 'BLE Paired',
        resolution: 'Wireless',
        batteryLevel,
        connectionType: 'bluetooth',
        endpoint: device.id.slice(0, 14),
        lastConnectedAt: new Date().toISOString(),
        trusted: true,
      });
      onNotify(
        `Discovered ${label}. Tap "Start Wireless Mirror" to hand off high-speed video to Wi-Fi WebRTC.`,
        'success'
      );
    } catch (err) {
      if (err instanceof DOMException && err.name === 'NotFoundError') {
        sharedConnectionManager.transitionState('bluetooth:discovery', 'disconnected');
        return;
      }
      if (err instanceof DOMException && err.name === 'NotAllowedError') {
        const msg = 'Bluetooth permission denied. Allow Bluetooth access in your browser/OS settings.';
        setBtLastError(msg);
        sharedConnectionManager.upsertSession({
          deviceId: 'bluetooth:discovery',
          name: 'Bluetooth Discovery',
          transport: 'bluetooth',
          state: 'permission_denied',
          lastError: msg,
        });
        onNotify(msg, 'error');
        return;
      }
      const msg = err instanceof Error ? err.message : 'Bluetooth scan cancelled.';
      setBtLastError(msg);
      sharedConnectionManager.upsertSession({
        deviceId: 'bluetooth:discovery',
        name: 'Bluetooth Discovery',
        transport: 'bluetooth',
        state: 'connection_failed',
        lastError: msg,
      });
      onNotify(msg, 'error');
    } finally {
      setBtScanning(false);
    }
  };

  const handleAdbAction = async (action: 'start' | 'restart') => {
    setEngineBusy(action);
    try {
      if (desktopBridge) {
        const result =
          action === 'start' ? await desktopBridge.startAdb() : await desktopBridge.restartAdb();
        if (!result.ok) {
          onNotify(result.error || `ADB ${action} failed.`, 'error');
          return;
        }
        onNotify(
          result.message || `ADB server ${action === 'start' ? 'started' : 'restarted'}.`,
          'success'
        );
        await Promise.all([onRefreshAdb(), loadEngineStatus()]);
        return;
      }

      const endpoint = action === 'start' ? '/api/adb/start-server' : '/api/adb/restart-server';
      const res = await authFetch(endpoint, { method: 'POST' });
      const data = await res.json();
      if (!res.ok) {
        onNotify(data.error || `ADB ${action} failed.`, 'error');
        return;
      }
      onNotify(data.message || `ADB server ${action === 'start' ? 'started' : 'restarted'}.`, 'success');
      await Promise.all([onRefreshAdb(), loadEngineStatus()]);
    } catch {
      onNotify('Network error communicating with backend engine.', 'error');
    } finally {
      setEngineBusy(null);
    }
  };

  const handleLaunchNativeMirror = async () => {
    setEngineBusy('launch');
    try {
      const serial = adbDevices.find((d) => d.state === 'device')?.serial;
      await launchNativeMirrorForSerial(serial);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not launch in-app mirror session.', 'error');
    } finally {
      setEngineBusy(null);
    }
  };

  const handleInstallDesktopDeps = async () => {
    if (!desktopBridge) return;
    setEngineBusy('install');
    try {
      const res = await desktopBridge.installDependencies();
      if (res.ok) {
        onNotify(res.message || 'Bundled desktop tools verified and ready.', 'success');
        await Promise.all([loadEngineStatus(), onRefreshAdb()]);
      } else {
        onNotify(res.error || 'Unable to install missing tools automatically.', 'error');
      }
    } finally {
      setEngineBusy(null);
    }
  };

  const handleConnectWifi = async (e: React.FormEvent) => {
    e.preventDefault();
    const host = wifiHost.trim();
    const port = Number(wifiPort) || 5555;
    if (!host) {
      onNotify('Enter your Android device IP address first.', 'error');
      return;
    }
    setConnectingWifi(true);
    try {
      if (desktopBridge?.adbConnect) {
        const result = await desktopBridge.adbConnect({ host, port });
        if (!result.ok) {
          onNotify(result.error || result.output || 'Wi-Fi ADB connection failed.', 'error');
          return;
        }
        const endpoint = result.endpoint || `${host}:${port}`;
        onNotify(`Connected to ${endpoint}`, 'success');
        onAddTrustedDevice({
          id: `wifi-${endpoint}`,
          name: `Android (${host})`,
          model: 'Wireless Device',
          manufacturer: 'Android',
          androidVersion: 'Wireless ADB',
          resolution: 'Auto',
          batteryLevel: null,
          connectionType: 'wifi',
          endpoint,
          lastConnectedAt: new Date().toISOString(),
          trusted: true,
        });
        await onRefreshAdb();
        if (mirrorEngineReady) {
          await launchNativeMirrorForSerial(endpoint).catch(() => {});
        }
        return;
      }

      const res = await authFetch('/api/adb/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ host, port }),
      });
      const data = await res.json();
      if (res.status === 403 && data.code === 'UPGRADE_REQUIRED' && onUpgradeRequired) {
        onUpgradeRequired({
          feature: data.feature,
          requiredPlan: data.requiredPlan,
          requiredPlanName: data.requiredPlanName,
          requiredPriceNpr: data.requiredPriceNpr,
          message: data.error,
        });
        return;
      }
      if (!res.ok) {
        onNotify(data.error || data.output || 'Connection failed.', 'error');
        return;
      }
      onNotify(`Connected to ${data.endpoint}`, 'success');
      onAddTrustedDevice({
        id: `wifi-${data.endpoint}`,
        name: `Android (${host})`,
        model: 'Wireless Device',
        manufacturer: 'Android',
        androidVersion: 'Wireless ADB',
        resolution: 'Auto',
        batteryLevel: null,
        connectionType: 'wifi',
        endpoint: data.endpoint,
        lastConnectedAt: new Date().toISOString(),
        trusted: true,
      });
      await onRefreshAdb();
      if (mirrorEngineReady) {
        await launchNativeMirrorForSerial(data.endpoint).catch(() => {});
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Network error.', 'error');
    } finally {
      setConnectingWifi(false);
    }
  };

  const handleWirelessPairAndConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    const host = pairHost.trim();
    const hasPairingStep = Boolean(pairPort.trim() && pairCode.trim());
    const hasConnectStep = Boolean(connectPort.trim());

    if (!host) {
      onNotify('Enter your Android device IP address.', 'error');
      return;
    }
    if (!hasPairingStep && !hasConnectStep) {
      onNotify('Enter Pairing Port + 6-digit code, or a Connect Port.', 'error');
      return;
    }

    setPairingBusy(true);
    try {
      let connectedEndpoint: string | null = null;

      if (hasPairingStep) {
        if (desktopBridge?.adbPair) {
          const result = await desktopBridge.adbPair({
            host,
            port: Number(pairPort),
            code: pairCode.trim(),
            connectPort: hasConnectStep ? Number(connectPort) : undefined,
          });
          if (!result.ok) {
            onNotify(result.error || result.output || 'Wireless ADB pairing failed.', 'error');
            return;
          }
          connectedEndpoint = result.connected ? result.endpoint || `${host}:${connectPort}` : null;
          onNotify(
            connectedEndpoint
              ? `Paired and connected to ${connectedEndpoint}`
              : `Wireless ADB paired: ${result.output || 'Ready'}`,
            'success'
          );
        } else {
          const res = await authFetch('/api/adb/pair', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              host,
              port: Number(pairPort),
              code: pairCode.trim(),
              ...(hasConnectStep ? { connectPort: Number(connectPort) } : {}),
            }),
          });
          const data = await res.json();
          if (res.status === 403 && data.code === 'UPGRADE_REQUIRED' && onUpgradeRequired) {
            onUpgradeRequired({
              feature: data.feature,
              requiredPlan: data.requiredPlan,
              requiredPlanName: data.requiredPlanName,
              requiredPriceNpr: data.requiredPriceNpr,
              message: data.error,
            });
            return;
          }
          if (!res.ok) {
            onNotify(data.error || data.output || 'Wireless pairing failed.', 'error');
            return;
          }
          connectedEndpoint = data.connected ? data.endpoint || `${host}:${connectPort}` : null;
          onNotify(
            connectedEndpoint
              ? `Paired and connected to ${connectedEndpoint}`
              : `Wireless ADB paired: ${data.output}`,
            'success'
          );
        }
      } else if (hasConnectStep) {
        // Already paired previously — execute direct Connect Port step
        if (desktopBridge?.adbConnect) {
          const result = await desktopBridge.adbConnect({ host, port: Number(connectPort) });
          if (!result.ok) {
            onNotify(result.error || result.output || 'Wireless ADB connect failed.', 'error');
            return;
          }
          connectedEndpoint = result.endpoint || `${host}:${connectPort}`;
          onNotify(`Connected wirelessly to ${connectedEndpoint}`, 'success');
        } else {
          const res = await authFetch('/api/adb/connect', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ host, port: Number(connectPort) }),
          });
          const data = await res.json();
          if (!res.ok) {
            onNotify(data.error || data.output || 'Wireless connect failed.', 'error');
            return;
          }
          connectedEndpoint = data.endpoint || `${host}:${connectPort}`;
          onNotify(`Connected wirelessly to ${connectedEndpoint}`, 'success');
        }
      }

      const endpointLabel = connectedEndpoint || `${host}:${pairPort.trim()}`;
      onAddTrustedDevice({
        id: `wadb-${endpointLabel}`,
        name: `Android (${host})`,
        model: 'Wireless ADB Device',
        manufacturer: 'Android',
        androidVersion: '11+',
        resolution: 'Auto',
        batteryLevel: null,
        connectionType: 'wireless-adb',
        endpoint: endpointLabel,
        lastConnectedAt: new Date().toISOString(),
        trusted: true,
      });

      await onRefreshAdb();

      if (connectedEndpoint && autoLaunchMirror && mirrorEngineReady) {
        await launchNativeMirrorForSerial(connectedEndpoint).catch((err) => {
          onNotify(
            err instanceof Error ? err.message : 'Connected wirelessly, launch mirror manually.',
            'info'
          );
        });
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Wireless pairing failed.', 'error');
    } finally {
      setPairingBusy(false);
    }
  };

  const copyText = (text: string) => {
    navigator.clipboard?.writeText(text).then(() => onNotify('Copied to clipboard.', 'info'));
  };

  const tabs: Array<{ id: ConnectionMethod; label: string; icon: React.ReactNode }> = [
    { id: 'usb', label: 'USB Debugging', icon: <Usb className="h-4 w-4" /> },
    { id: 'wifi', label: 'Wi-Fi', icon: <Wifi className="h-4 w-4" /> },
    { id: 'wireless-adb', label: 'Wireless ADB', icon: <KeyRound className="h-4 w-4" /> },
    { id: 'bluetooth', label: 'Bluetooth', icon: <Bluetooth className="h-4 w-4" /> },
  ];

  const companionStatusLabel =
    companionPhase === 'streaming'
      ? 'Streaming live'
      : companionPhase === 'negotiating'
        ? 'Phone paired · waiting for video stream from phone'
        : companionPhase === 'waiting'
          ? 'Waiting for phone to scan QR'
          : companionPhase === 'connecting'
            ? 'Opening signaling room…'
            : companionPhase === 'error'
              ? 'Room error'
              : 'Idle';

  const standaloneUrl = typeof window !== 'undefined' ? window.location.href : '/';

  return (
    <div className="space-y-6">
      {/* Connection Method Segmented Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="inline-flex flex-wrap items-center gap-1 rounded-xl bg-[#081322] p-1 panel-border">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setMethod(tab.id)}
              className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                method === tab.id
                  ? 'bg-[#0EA5E9] text-white'
                  : 'text-[#94A3B8] hover:text-white hover:bg-white/5'
              }`}
            >
              {tab.icon}
              {tab.label}
            </button>
          ))}
        </div>

        <label className="inline-flex items-center gap-2.5 text-xs text-[#94A3B8] cursor-pointer select-none">
          <input
            type="checkbox"
            checked={autoReconnect}
            onChange={(e) => onToggleAutoReconnect(e.target.checked)}
            className="h-4 w-4 rounded accent-[#0EA5E9]"
          />
          Auto-reconnect trusted devices
        </label>
      </div>

      {/* Shared Connection Manager Status & Live WebRTC Metrics */}
      {(activeManagedSession || liveMetrics?.active) && (
        <div className="rounded-xl bg-[#081322] px-4 py-3 panel-border flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              className={`h-2 w-2 rounded-full shrink-0 ${
                activeManagedSession?.state === 'streaming'
                  ? 'bg-[#4ADE80]'
                  : activeManagedSession?.state === 'connected' || activeManagedSession?.state === 'device_detected'
                    ? 'bg-[#38BDF8]'
                    : activeManagedSession?.state === 'connection_failed' || activeManagedSession?.state === 'permission_denied'
                      ? 'bg-[#F87171]'
                      : 'bg-[#FBBF24]'
              }`}
            />
            <span className="font-medium text-white truncate">
              {activeManagedSession ? formatConnectionStateLabel(activeManagedSession.state) : 'Disconnected'}
            </span>
            {activeManagedSession && (
              <span className="text-[#94A3B8] truncate">
                {activeManagedSession.name} · {activeManagedSession.transport.toUpperCase()}
                {activeManagedSession.endpoint ? ` · ${activeManagedSession.endpoint}` : ''}
              </span>
            )}
            {activeManagedSession?.lastError && (
              <span className="text-[#FCA5A5] truncate max-w-[320px]">
                {activeManagedSession.lastError}
              </span>
            )}
          </div>
          {liveMetrics?.active && (
            <div className="flex flex-wrap items-center gap-3 font-mono tabular-nums text-[11px] text-[#CBD5E1]">
              <span>{liveMetrics.width}×{liveMetrics.height}</span>
              <span>{liveMetrics.fps} FPS</span>
              <span>{liveMetrics.bitrateMbps} Mbps</span>
              <span>RTT {liveMetrics.latencyMs !== null ? `${liveMetrics.latencyMs} ms` : '—'}</span>
              <span>Loss {liveMetrics.packetLossPercent}%</span>
              <span>Jitter {liveMetrics.jitterMs} ms</span>
              <span>{liveMetrics.codec} · {liveMetrics.candidateType}</span>
              <span className="capitalize text-[#38BDF8]">{liveMetrics.networkQuality}</span>
            </div>
          )}
        </div>
      )}

      {/* Method Detail Panels */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        <div className="xl:col-span-7 rounded-xl bg-[#081322] p-6 panel-border">
          {method === 'usb' && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <h2 className="text-lg font-semibold text-white">USB Debugging (ADB)</h2>
                  <p className="mt-1 text-sm text-[#94A3B8]">
                    Built-in USB mirroring via native in-app Direct3D / WebGL engine or browser WebUSB ADB.
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={handleScanAdb}
                    disabled={scanningAdb}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#112540] px-3.5 py-2 text-xs font-medium text-white panel-border hover:bg-[#1E2940] disabled:opacity-60 whitespace-nowrap"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${scanningAdb ? 'animate-spin' : ''}`} />
                    Scan Host ADB
                  </button>
                  <button
                    type="button"
                    disabled={usbBusy !== null}
                    onClick={handleInAppWebUsbConnect}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#0EA5E9] px-4 py-2 text-xs font-medium text-white hover:bg-[#0284C7] disabled:opacity-60 whitespace-nowrap"
                  >
                    <Usb className="h-3.5 w-3.5" />
                    {usbBusy === 'connect' ? 'Connecting…' : webUsbConnection ? 'Switch USB Phone' : 'Connect USB Phone'}
                  </button>
                </div>
              </div>

              {/* Embedded Iframe Permissions-Policy Warning with Direct Standalone Link */}
              {usbAvailability.policyBlocked && !desktopBridge && (
                <div className="rounded-lg bg-[#2A1D0D] p-4 panel-border text-xs text-[#FDE68A] flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-start gap-2.5 flex-1 min-w-[220px]">
                    <AlertCircle className="h-4 w-4 text-[#FBBF24] shrink-0 mt-0.5" />
                    <div className="space-y-1">
                      <p className="font-medium text-white">USB blocked inside embedded preview frame</p>
                      <p className="text-[#FDE68A]/90">
                        Browser security blocks <span className="font-mono">navigator.usb</span> inside nested frames. Open the standalone window (with <span className="font-mono">Permissions-Policy: usb=(self)</span>) or run the native Windows/macOS/Linux Desktop app.
                      </p>
                    </div>
                  </div>
                  <a
                    href={standaloneUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#0EA5E9] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#0284C7] whitespace-nowrap shrink-0"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    Open Standalone App
                  </a>
                </div>
              )}

              {/* Built-in ADB & In-App Mirror Engine Panel (Zero Terminal) */}
              <div className="rounded-lg bg-[#060F1E] p-4 panel-border text-xs space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#94A3B8]">Built-in / Host ADB</span>
                  <span className={hostAdbReady ? 'text-[#4ADE80] font-medium' : 'text-[#FBBF24] font-medium'}>
                    {hostAdbReady
                      ? desktopInfo?.adb.version || engineStatus?.adbVersion || systemStatus?.adb.version || 'Ready'
                      : desktopBridge
                        ? 'Bundled setup ready'
                        : 'Unavailable in cloud sandbox'}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#94A3B8]">Native In-App Mirror Engine</span>
                  <span className="text-[#4ADE80] font-medium">
                    Ready (Direct3D 11 / WebGL)
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#94A3B8]">In-App WebUSB ADB</span>
                  <span
                    className={
                      usbAvailability.policyBlocked
                        ? 'text-[#FBBF24] font-medium'
                        : usbAvailability.supported || capabilities?.webUsbSupported
                          ? 'text-[#4ADE80] font-medium'
                          : 'text-[#94A3B8]'
                    }
                  >
                    {usbAvailability.policyBlocked
                      ? 'Blocked in iframe — open standalone window'
                      : usbAvailability.supported || capabilities?.webUsbSupported
                        ? 'Ready in browser'
                        : 'Requires Chrome / Edge'}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-2.5 border-t border-white/8">
                  <button
                    type="button"
                    disabled={engineBusy !== null}
                    onClick={() => handleAdbAction('start')}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#112540] px-3 py-1.5 text-[11px] font-medium text-[#E2E8F0] panel-border hover:bg-[#1E2940] disabled:opacity-50 whitespace-nowrap"
                  >
                    <Play className="h-3 w-3 text-[#4ADE80]" />
                    {engineBusy === 'start' ? 'Starting…' : 'Start ADB Server'}
                  </button>
                  <button
                    type="button"
                    disabled={engineBusy !== null}
                    onClick={() => handleAdbAction('restart')}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#112540] px-3 py-1.5 text-[11px] font-medium text-[#E2E8F0] panel-border hover:bg-[#1E2940] disabled:opacity-50 whitespace-nowrap"
                  >
                    <RotateCw className={`h-3 w-3 text-[#38BDF8] ${engineBusy === 'restart' ? 'animate-spin' : ''}`} />
                    {engineBusy === 'restart' ? 'Restarting…' : 'Restart & Recover ADB'}
                  </button>
                  <button
                    type="button"
                    disabled={engineBusy !== null}
                    onClick={handleLaunchNativeMirror}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#0EA5E9] px-3 py-1.5 text-[11px] font-medium text-white hover:bg-[#0284C7] disabled:opacity-50 whitespace-nowrap"
                  >
                    <Play className="h-3 w-3" />
                    {engineBusy === 'launch' ? 'Launching…' : 'Start In-App Mirror'}
                  </button>
                  {desktopBridge && !hostAdbReady && (
                    <button
                      type="button"
                      disabled={engineBusy !== null}
                      onClick={handleInstallDesktopDeps}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#1E293B] px-3 py-1.5 text-[11px] font-medium text-[#93C5FD] panel-border hover:bg-[#273549] disabled:opacity-50 whitespace-nowrap"
                    >
                      <Download className="h-3 w-3" />
                      {engineBusy === 'install' ? 'Installing…' : 'Auto-Install Tools'}
                    </button>
                  )}
                </div>
              </div>

              {/* Connected In-App WebUSB Phone Card */}
              {webUsbConnection && (
                <div className="rounded-lg bg-[#0D1D34] p-4 panel-border space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="text-sm font-semibold text-white">{webUsbConnection.name}</p>
                      <p className="mt-0.5 text-xs text-[#94A3B8] font-mono tabular-nums">
                        {webUsbConnection.androidVersion} · {webUsbConnection.resolution}
                        {webUsbConnection.batteryLevel !== null ? ` · ${webUsbConnection.batteryLevel}% battery` : ''}
                        {webUsbConnection.wifiIp ? ` · ${webUsbConnection.wifiIp}` : ''}
                      </p>
                      <p className="mt-0.5 text-[11px] font-mono text-[#64748B]">
                        Serial {webUsbConnection.serial}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={onDisconnectWebUsb}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#2A141A] px-3 py-1.5 text-xs font-medium text-[#FCA5A5] hover:bg-[#3A1B23]"
                    >
                      <Unplug className="h-3.5 w-3.5" />
                      Disconnect
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-white/8">
                    <button
                      type="button"
                      disabled={usbBusy !== null}
                      onClick={handleInAppWebUsbMirror}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#0EA5E9] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#0284C7] disabled:opacity-60"
                    >
                      <MonitorPlay className="h-3.5 w-3.5" />
                      {usbBusy === 'mirror' ? 'Starting stream…' : 'Mirror Screen in App'}
                    </button>
                    {isStreamActive && (
                      <button
                        type="button"
                        onClick={onOpenMirrorView}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#112540] px-3.5 py-2 text-xs font-medium text-[#E2E8F0] panel-border hover:bg-[#1E2940]"
                      >
                        Open Mirror Stage
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={onCaptureScreenshot}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#112540] px-3.5 py-2 text-xs font-medium text-[#E2E8F0] panel-border hover:bg-[#1E2940]"
                    >
                      <Camera className="h-3.5 w-3.5 text-[#38BDF8]" />
                      Screenshot
                    </button>
                    <button
                      type="button"
                      disabled={usbBusy !== null}
                      onClick={handleEnableWirelessFromUsb}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#112540] px-3.5 py-2 text-xs font-medium text-[#E2E8F0] panel-border hover:bg-[#1E2940] disabled:opacity-60"
                    >
                      <Wifi className="h-3.5 w-3.5 text-[#4ADE80]" />
                      {usbBusy === 'tcpip' ? 'Enabling…' : 'Enable Wireless ADB'}
                    </button>
                  </div>

                  {usbWirelessResult && (
                    <p className="text-xs text-[#4ADE80] font-mono">
                      Wireless ADB ready: {usbWirelessResult}
                    </p>
                  )}
                </div>
              )}

              {/* Detected Host / Bundled ADB Devices */}
              {adbDevices.length > 0 && (
                <div className="space-y-2.5">
                  <h3 className="text-xs font-medium text-[#94A3B8]">Connected ADB Devices</h3>
                  {adbDevices.map((dev) => (
                    <div
                      key={dev.serial}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-[#0D1D34] p-3.5 panel-border"
                    >
                      <div>
                        <p className="text-sm font-medium text-white">{dev.model}</p>
                        <p className="text-xs font-mono text-[#64748B]">
                          {dev.serial} · {dev.state} · {dev.transport}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        {mirrorEngineReady && dev.state === 'device' && (
                          <button
                            type="button"
                            onClick={() =>
                              launchNativeMirrorForSerial(dev.serial).catch((err) =>
                                onNotify(
                                  err instanceof Error ? err.message : 'Mirror failed.',
                                  'error'
                                )
                              )
                            }
                            className="inline-flex items-center gap-1.5 rounded-lg bg-[#0EA5E9] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#0284C7]"
                          >
                            <Play className="h-3 w-3" />
                            Mirror In-App
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            onAddTrustedDevice({
                              id: `adb-${dev.serial}`,
                              name: dev.model,
                              model: dev.model,
                              manufacturer: dev.product,
                              androidVersion: 'ADB linked',
                              resolution: 'Auto',
                              batteryLevel: null,
                              connectionType: dev.transport === 'usb' ? 'usb' : 'wireless-adb',
                              endpoint: dev.serial,
                              lastConnectedAt: new Date().toISOString(),
                              trusted: true,
                            });
                            onSelectActiveDevice(`adb-${dev.serial}`);
                            onNotify(`Selected ${dev.model}`, 'success');
                          }}
                          className="rounded-lg bg-[#0EA5E9] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#0284C7]"
                        >
                          Use Device
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {!webUsbConnection && adbDevices.length === 0 && (
                <div className="rounded-lg bg-[#0A0E16] p-4 panel-border space-y-2 text-xs text-[#94A3B8]">
                  <p className="font-medium text-white">Enable USB Debugging on Android</p>
                  <p>1. Open Settings → About phone and tap Build number 7 times to unlock Developer options.</p>
                  <p>2. Turn on USB debugging inside Developer options (and USB debugging security settings on Xiaomi/HyperOS).</p>
                  <p>3. Connect a data USB cable, tap Allow on your phone, then click Scan Host ADB or Connect USB Phone above.</p>
                </div>
              )}
            </div>
          )}

          {method === 'wifi' && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <h2 className="text-lg font-semibold text-white">Wi-Fi Connection &amp; QR Mirror</h2>
                  <p className="mt-1 text-sm text-[#94A3B8]">
                    Scan the QR code for instant zero-cable mirroring, or connect directly to your phone over LAN ADB.
                  </p>
                </div>
                {companionSession ? (
                  <button
                    type="button"
                    onClick={onStopCompanionSession}
                    className="rounded-lg bg-[#2A141A] px-3.5 py-2 text-xs font-medium text-[#FCA5A5] hover:bg-[#3A1B23] whitespace-nowrap"
                  >
                    Close Pairing Room
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={companionBusy}
                    onClick={() => handleLaunchQrCompanion(false)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#0EA5E9] px-4 py-2 text-xs font-medium text-white hover:bg-[#0284C7] disabled:opacity-60 whitespace-nowrap"
                  >
                    <QrCode className="h-3.5 w-3.5" />
                    {companionBusy ? 'Generating QR…' : 'Start Wi-Fi QR Pairing'}
                  </button>
                )}
              </div>

              {/* Active LAN Interfaces (169.254.x.x link-local filtered out) */}
              <div className="rounded-lg bg-[#060F1E] p-4 panel-border text-xs space-y-2">
                <div className="flex items-center justify-between gap-3">
                  <p className="font-medium text-white">Active LAN IPv4 Interfaces</p>
                  <button
                    type="button"
                    disabled={refreshingNet}
                    onClick={handleRefreshNetworkInterfaces}
                    className="inline-flex items-center gap-1 rounded-md bg-[#0D1D34] px-2.5 py-1 text-[11px] font-medium text-[#CBD5E1] panel-border hover:text-white hover:bg-[#142947] disabled:opacity-50"
                  >
                    <RefreshCw className={`h-3 w-3 ${refreshingNet ? 'animate-spin' : ''}`} />
                    {refreshingNet ? 'Scanning…' : 'Refresh'}
                  </button>
                </div>
                {(() => {
                  const shownIfaces = localNetSnapshot ? localNetSnapshot.interfaces : activeLanInterfaces;
                  const shownDiag = localNetSnapshot ? localNetSnapshot.diagnostic : systemStatus?.networkDiagnostic;
                  const shownHasLan = localNetSnapshot ? localNetSnapshot.hasActiveLan : Boolean(systemStatus?.hasActiveLan);
                  const shownSteps = localNetSnapshot ? localNetSnapshot.remediationSteps : systemStatus?.networkRemediation || [];
                  return (
                    <>
                      {shownIfaces.length ? (
                        shownIfaces.map((net) => (
                          <div key={`${net.name}-${net.address}`} className="flex items-center justify-between gap-3">
                            <span className="text-[#94A3B8]">
                              {net.name}
                              {net.kind ? (
                                <span className="ml-2 uppercase text-[10px] font-mono text-[#38BDF8]">
                                  {net.kind}
                                </span>
                              ) : null}
                            </span>
                            <div className="flex items-center gap-2 font-mono tabular-nums text-[#E2E8F0]">
                              <span>{net.address}</span>
                              <button
                                type="button"
                                onClick={() => copyText(net.address)}
                                className="text-[#64748B] hover:text-white"
                                title="Copy IP"
                              >
                                <Copy className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>
                        ))
                      ) : (
                        <p className="text-[#64748B]">
                          No active LAN IPv4 interface detected (virtual 169.254.x.x adapters hidden).
                        </p>
                      )}
                      {shownDiag && (
                        <p
                          className={`pt-2 border-t border-white/8 text-[11px] leading-relaxed ${
                            shownHasLan ? 'text-[#94A3B8]' : 'text-[#FBBF24]'
                          }`}
                        >
                          {shownDiag}
                        </p>
                      )}
                      {shownSteps.length > 0 && (
                        <ul className="space-y-1 pl-4 list-disc text-[11px] text-[#CBD5E1]">
                          {shownSteps.map((step) => (
                            <li key={step}>{step}</li>
                          ))}
                        </ul>
                      )}
                    </>
                  );
                })()}
                {capabilities?.networkEffectiveType && (
                  <div className="flex items-center justify-between gap-3 pt-2 border-t border-white/8">
                    <span className="text-[#94A3B8]">Link Quality</span>
                    <span className="font-mono tabular-nums text-[#E2E8F0]">
                      {capabilities.networkEffectiveType.toUpperCase()} · {capabilities.networkDownlinkMbps ?? '—'} Mbps · {capabilities.networkRttMs ?? '—'} ms RTT
                    </span>
                  </div>
                )}
              </div>

              {/* QR & 6-Digit WebRTC Wireless Mirror */}
              {companionSession && (
                <div className="rounded-lg bg-[#060F1E] p-5 panel-border grid grid-cols-1 sm:grid-cols-12 gap-5 items-center">
                  <div className="sm:col-span-5 flex flex-col items-center justify-center">
                    {companionSession.qrDataUrl ? (
                      <img
                        src={companionSession.qrDataUrl}
                        alt="Scan with phone to mirror over Wi-Fi"
                        className="h-44 w-44 rounded-lg panel-border bg-[#060F1E]"
                      />
                    ) : (
                      <div className="h-44 w-44 rounded-lg bg-[#0D1D34] flex items-center justify-center text-xs text-[#94A3B8]">
                        Use code below
                      </div>
                    )}
                  </div>
                  <div className="sm:col-span-7 space-y-3">
                    <div>
                      <p className="text-xs text-[#94A3B8]">6-Digit Pairing Room</p>
                      <p className="mt-1 font-mono text-2xl font-semibold tracking-[0.22em] tabular-nums text-white">
                        {companionSession.code}
                      </p>
                      <p className="mt-1 text-xs text-[#38BDF8]">{companionStatusLabel}</p>
                      {/\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i.test(companionSession.joinUrl) && (
                        <p className="mt-1.5 text-[11px] leading-snug text-[#FBBF24]">
                          This link points to localhost, so a phone cannot reach it over Wi-Fi. Connect both devices to the same LAN or use USB / Wireless ADB instead.
                        </p>
                      )}
                    </div>

                    {companionPhoneInfo && (
                      <div className="rounded-lg bg-[#0D1D34] p-3 panel-border text-xs text-[#CBD5E1] space-y-0.5">
                        <p className="font-medium text-white flex items-center gap-1.5">
                          <Smartphone className="h-3.5 w-3.5 text-[#4ADE80]" />
                          {companionPhoneInfo.name || 'Android Phone'}
                        </p>
                        <p className="text-[#94A3B8] font-mono tabular-nums">
                          {companionPhoneInfo.platform || 'Android'} · {companionPhoneInfo.resolution || 'Auto'}
                          {typeof companionPhoneInfo.batteryLevel === 'number'
                            ? ` · ${companionPhoneInfo.batteryLevel}%`
                            : ''}
                        </p>
                      </div>
                    )}

                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => copyText(companionSession.joinUrl)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#112540] px-3 py-2 text-xs font-medium text-white panel-border hover:bg-[#1E2940]"
                      >
                        <Copy className="h-3.5 w-3.5" />
                        Copy Phone Link
                      </button>
                      <button
                        type="button"
                        disabled={companionBusy}
                        onClick={() => handleLaunchQrCompanion(false)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#112540] px-3 py-2 text-xs font-medium text-[#CBD5E1] panel-border hover:bg-[#1E2940]"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                        New Code
                      </button>
                      {isStreamActive && (
                        <button
                          type="button"
                          onClick={onOpenMirrorView}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-[#0EA5E9] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#0284C7]"
                        >
                          <MonitorPlay className="h-3.5 w-3.5" />
                          Open Mirror Stage
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* Direct LAN ADB Connect Form */}
              <form onSubmit={handleConnectWifi} className="pt-2 grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs text-[#94A3B8] mb-1.5">Android LAN IP Address</label>
                  <input
                    type="text"
                    value={wifiHost}
                    onChange={(e) => setWifiHost(e.target.value)}
                    placeholder="Phone IP from Wi-Fi settings"
                    className="w-full rounded-lg bg-[#060F1E] px-3.5 py-2.5 text-sm font-mono text-white placeholder-[#475569] panel-border focus:border-[#0EA5E9] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#94A3B8] mb-1.5">Port</label>
                  <input
                    type="text"
                    value={wifiPort}
                    onChange={(e) => setWifiPort(e.target.value)}
                    placeholder="ADB TCP port"
                    className="w-full rounded-lg bg-[#060F1E] px-3.5 py-2.5 text-sm font-mono tabular-nums text-white placeholder-[#475569] panel-border focus:border-[#0EA5E9] focus:outline-none"
                  />
                </div>
                <div className="sm:col-span-3 flex flex-wrap gap-2.5 pt-1">
                  <button
                    type="submit"
                    disabled={connectingWifi}
                    className="rounded-lg bg-[#112540] px-4 py-2.5 text-xs font-medium text-white panel-border hover:bg-[#1E2940] disabled:opacity-60"
                  >
                    {connectingWifi ? 'Connecting…' : 'Connect over Wi-Fi ADB'}
                  </button>
                  <button
                    type="button"
                    disabled={reachabilityBusy || !wifiHost.trim()}
                    onClick={() => handleCheckReachability(wifiHost, wifiPort)}
                    className="rounded-lg bg-[#060F1E] px-4 py-2.5 text-xs font-medium text-[#38BDF8] panel-border hover:bg-[#0D1D34] disabled:opacity-50"
                  >
                    {reachabilityBusy ? 'Checking…' : 'Check Reachability'}
                  </button>
                </div>
                {reachabilityResult && (
                  <p
                    className={`sm:col-span-3 text-[11px] leading-relaxed ${
                      reachabilityResult.tcpReachable === true ||
                      (reachabilityResult.sameSubnet && reachabilityResult.tcpReachable === null)
                        ? 'text-[#4ADE80]'
                        : 'text-[#FBBF24]'
                    }`}
                  >
                    {reachabilityResult.message}
                  </p>
                )}
              </form>
            </div>
          )}

          {method === 'wireless-adb' && (
            <div className="space-y-5">
              <div>
                <h2 className="text-lg font-semibold text-white">Wireless ADB (Android 11+)</h2>
                <p className="mt-1 text-sm text-[#94A3B8]">
                  Two-step wireless connection: pair with Pairing Port + 6-digit code, then connect on your phone’s Connect Port and mirror automatically.
                </p>
              </div>

              <form onSubmit={handleWirelessPairAndConnect} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs text-[#94A3B8] mb-1.5">Phone IP Address</label>
                    <input
                      type="text"
                      required
                      value={pairHost}
                      onChange={(e) => setPairHost(e.target.value)}
                      placeholder="Phone IP from Wireless debugging"
                      className="w-full rounded-lg bg-[#060F1E] px-3.5 py-2.5 text-sm font-mono text-white placeholder-[#475569] panel-border focus:border-[#0EA5E9] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-[#94A3B8] mb-1.5">Step 2 · Connect Port</label>
                    <input
                      type="text"
                      value={connectPort}
                      onChange={(e) => setConnectPort(e.target.value.replace(/\D/g, '').slice(0, 5))}
                      placeholder="Port shown under IP & Port"
                      className="w-full rounded-lg bg-[#060F1E] px-3.5 py-2.5 text-sm font-mono tabular-nums text-white placeholder-[#475569] panel-border focus:border-[#0EA5E9] focus:outline-none"
                    />
                  </div>
                </div>

                {connectPort.trim() === '5555' && pairCode.trim().length > 0 && (
                  <p className="text-[11px] leading-relaxed text-[#FBBF24]">
                    On Android 11+ Wireless debugging, Step 2 Connect Port is the random port next to your IP address (not 5555, unless enabled over USB first).
                  </p>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs text-[#94A3B8] mb-1.5">Step 1 · Pairing Port (Optional if already paired)</label>
                    <input
                      type="text"
                      value={pairPort}
                      onChange={(e) => setPairPort(e.target.value.replace(/\D/g, '').slice(0, 5))}
                      placeholder="Dynamic pairing port"
                      className="w-full rounded-lg bg-[#060F1E] px-3.5 py-2.5 text-sm font-mono tabular-nums text-white placeholder-[#475569] panel-border focus:border-[#0EA5E9] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-[#94A3B8] mb-1.5">Step 1 · 6-Digit Pairing Code</label>
                    <input
                      type="text"
                      maxLength={6}
                      value={pairCode}
                      onChange={(e) => setPairCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      placeholder="6-digit code from phone"
                      className="w-full rounded-lg bg-[#060F1E] px-3.5 py-2.5 text-sm font-mono tabular-nums text-white placeholder-[#475569] panel-border focus:border-[#0EA5E9] focus:outline-none"
                    />
                  </div>
                </div>

                <label className="inline-flex items-center gap-2 text-xs text-[#CBD5E1] cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={autoLaunchMirror}
                    onChange={(e) => setAutoLaunchMirror(e.target.checked)}
                    className="h-4 w-4 rounded accent-[#0EA5E9]"
                  />
                  Auto-launch mirroring once connected
                </label>

                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="submit"
                    disabled={pairingBusy}
                    className="inline-flex items-center gap-2 rounded-lg bg-[#0EA5E9] px-4 py-2.5 text-xs font-medium text-white hover:bg-[#0284C7] disabled:opacity-60"
                  >
                    <ShieldCheck className="h-4 w-4" />
                    {pairingBusy
                      ? 'Pairing & Connecting…'
                      : pairPort && pairCode
                        ? connectPort
                          ? 'Pair, Connect & Mirror'
                          : 'Pair Device'
                        : 'Connect Wireless ADB'}
                  </button>
                  <button
                    type="button"
                    disabled={reachabilityBusy || !pairHost.trim()}
                    onClick={() => handleCheckReachability(pairHost, connectPort || pairPort)}
                    className="inline-flex items-center gap-2 rounded-lg bg-[#060F1E] px-4 py-2.5 text-xs font-medium text-[#38BDF8] panel-border hover:bg-[#0D1D34] disabled:opacity-50"
                  >
                    {reachabilityBusy ? 'Checking…' : 'Check Reachability'}
                  </button>
                  <button
                    type="button"
                    disabled={companionBusy}
                    onClick={() => handleLaunchQrCompanion(true)}
                    className="inline-flex items-center gap-2 rounded-lg bg-[#112540] px-4 py-2.5 text-xs font-medium text-[#E2E8F0] panel-border hover:bg-[#1E2940]"
                  >
                    <QrCode className="h-4 w-4" />
                    Cable-Free QR Mirror
                  </button>
                </div>
                {reachabilityResult && (
                  <p
                    className={`text-[11px] leading-relaxed ${
                      reachabilityResult.tcpReachable === true ||
                      (reachabilityResult.sameSubnet && reachabilityResult.tcpReachable === null)
                        ? 'text-[#4ADE80]'
                        : 'text-[#FBBF24]'
                    }`}
                  >
                    {reachabilityResult.message}
                  </p>
                )}
              </form>

              {/* 1-Click USB -> Wireless Switch */}
              <div className="rounded-lg bg-[#060F1E] p-4 panel-border space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-xs font-medium text-white">1-Click USB → Wireless ADB</p>
                    <p className="mt-0.5 text-xs text-[#94A3B8]">
                      {webUsbConnection
                        ? `USB connected: ${webUsbConnection.name}${webUsbConnection.wifiIp ? ` (${webUsbConnection.wifiIp})` : ''}`
                        : 'Prefer automatic setup? Connect via USB once to switch on Wireless port 5555.'}
                    </p>
                  </div>
                  {webUsbConnection ? (
                    <button
                      type="button"
                      disabled={usbBusy !== null}
                      onClick={handleEnableWirelessFromUsb}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#112540] px-3 py-1.5 text-xs font-medium text-white panel-border hover:bg-[#1E2940]"
                    >
                      <Wifi className="h-3.5 w-3.5 text-[#4ADE80]" />
                      {usbBusy === 'tcpip' ? 'Enabling…' : 'Enable Port 5555'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handleInAppWebUsbConnect}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#112540] px-3 py-1.5 text-xs font-medium text-white panel-border hover:bg-[#1E2940]"
                    >
                      <Usb className="h-3.5 w-3.5" />
                      Connect USB
                    </button>
                  )}
                </div>
              </div>

              <div className="rounded-lg bg-[#0A0E16] p-4 panel-border text-xs text-[#94A3B8] space-y-1.5">
                <p className="font-medium text-white">Android 11+ Two-Port Guide</p>
                <p>1. Open Settings → Developer options → Wireless debugging on your phone.</p>
                <p>2. Copy the IP &amp; Port shown at the top into <span className="text-white">Step 2 · Connect Port</span>.</p>
                <p>3. Tap <span className="text-white">Pair device with pairing code</span> and enter the Pairing Port + 6-digit code in Step 1.</p>
              </div>
            </div>
          )}

          {method === 'bluetooth' && (
            <div className="space-y-5">
              <div>
                <h2 className="text-lg font-semibold text-white">Bluetooth Discovery &amp; Instant Wireless Handoff</h2>
                <p className="mt-1 text-sm text-[#94A3B8]">
                  Discover nearby phones via Web Bluetooth, read BLE battery telemetry, and hand off directly to Wi-Fi WebRTC mirroring.
                </p>
              </div>

              <div className="rounded-lg bg-[#060F1E] p-4 panel-border text-xs leading-relaxed text-[#CBD5E1] space-y-2">
                <p>
                  Bluetooth radio links handle discovery, pairing, and BLE battery telemetry only — Exclusive Mirror always hands off 60–120 FPS screen video to Wi-Fi WebRTC for low-latency playback.
                </p>
                <div className="flex items-center justify-between pt-2 border-t border-white/8">
                  <span className="text-[#94A3B8]">Bluetooth Adapter</span>
                  <span
                    className={
                      btAvailability === 'available'
                        ? 'text-[#4ADE80] font-medium'
                        : btAvailability === 'checking'
                          ? 'text-[#94A3B8]'
                          : 'text-[#FBBF24] font-medium'
                    }
                  >
                    {btAvailability === 'available'
                      ? 'Ready'
                      : btAvailability === 'checking'
                        ? 'Checking…'
                        : btAvailability === 'unavailable'
                          ? 'Adapter off / unavailable'
                          : 'Unsupported browser'}
                  </span>
                </div>
                {btLastError && <p className="text-[#FCA5A5]">{btLastError}</p>}
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  disabled={btScanning}
                  onClick={handleWebBluetoothScan}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#0D9488] px-4 py-2.5 text-xs font-medium text-white hover:bg-[#0F766E] disabled:opacity-60"
                >
                  <Bluetooth className="h-4 w-4" />
                  {btScanning ? 'Scanning…' : 'Scan Nearby Devices'}
                </button>
                <button
                  type="button"
                  disabled={companionBusy}
                  onClick={() => handleLaunchQrCompanion(true)}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#112540] px-4 py-2.5 text-xs font-medium text-[#E2E8F0] panel-border hover:bg-[#1E2940]"
                >
                  <QrCode className="h-4 w-4" />
                  Open Wireless QR Handoff
                </button>
              </div>

              {btDetected.length > 0 && (
                <div className="space-y-2">
                  <p className="text-xs font-medium text-[#94A3B8]">Discovered Bluetooth Devices</p>
                  {btDetected.map((d) => (
                    <div
                      key={d.id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-[#0D1D34] p-3 panel-border"
                    >
                      <div>
                        <p className="text-sm font-medium text-white flex items-center gap-2">
                          <span>{d.name}</span>
                          {d.batteryLevel !== null && (
                            <span className="inline-flex items-center gap-1 text-xs font-mono text-[#4ADE80]">
                              <Battery className="h-3.5 w-3.5" />
                              {d.batteryLevel}%
                            </span>
                          )}
                        </p>
                        <p className="text-[11px] font-mono text-[#64748B] truncate max-w-[260px]">{d.id}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleLaunchQrCompanion(true)}
                        className="rounded-lg bg-[#0EA5E9] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#0284C7]"
                      >
                        Start Wireless Mirror
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Trusted Device Registry */}
        <div className="xl:col-span-5 rounded-xl bg-[#081322] p-6 panel-border flex flex-col">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-base font-semibold text-white">Trusted Devices</h2>
            <span className="text-xs font-mono tabular-nums text-[#64748B]">
              {trustedDevices.length} saved
            </span>
          </div>
          <p className="mt-1 text-xs text-[#94A3B8]">
            Previously paired devices are stored locally in your browser profile.
          </p>

          <div className="mt-5 flex-1 space-y-3">
            {trustedDevices.length === 0 ? (
              <div className="rounded-lg bg-[#060F1E] p-6 text-center panel-border">
                <p className="text-sm font-medium text-[#E2E8F0]">No trusted devices yet</p>
                <p className="mt-1 text-xs text-[#64748B]">
                  Connect via USB ADB, Wi-Fi, Wireless ADB, or Bluetooth to save a device for quick reconnection.
                </p>
              </div>
            ) : (
              trustedDevices.map((dev) => {
                const isConnected =
                  Boolean(
                    webUsbConnection &&
                      (dev.id === `webusb-${webUsbConnection.serial}` ||
                        dev.endpoint === webUsbConnection.serial)
                  ) ||
                  adbDevices.some(
                    (d) =>
                      d.state === 'device' &&
                      (dev.id === `adb-${d.serial}` || dev.endpoint === d.serial)
                  ) ||
                  Boolean(
                    companionSession &&
                      (companionPhase === 'negotiating' || companionPhase === 'streaming') &&
                      dev.id === `wifi-qr-${companionSession.code}`
                  );
                const isActive = isConnected && dev.id === activeDeviceId;
                return (
                  <div
                    key={dev.id}
                    className={`rounded-lg p-4 transition-colors ${
                      isActive
                        ? 'bg-[#121D33] accent-focus-border'
                        : 'bg-[#0D1D34] panel-border'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        {editingNameId === dev.id ? (
                          <div className="flex items-center gap-2">
                            <input
                              type="text"
                              value={editingNameVal}
                              onChange={(e) => setEditingNameVal(e.target.value)}
                              className="w-full rounded bg-[#060F1E] px-2 py-1 text-xs text-white panel-border"
                            />
                            <button
                              type="button"
                              onClick={() => {
                                if (editingNameVal.trim()) onRenameDevice(dev.id, editingNameVal.trim());
                                setEditingNameId(null);
                              }}
                              className="text-[#4ADE80] p-1"
                              title="Save name"
                            >
                              <Check className="h-4 w-4" />
                            </button>
                          </div>
                        ) : (
                          <p className="text-sm font-medium text-white truncate">{dev.name}</p>
                        )}
                        <p className="mt-0.5 text-xs text-[#94A3B8] truncate">
                          {dev.connectionType.replace('-', ' ')} · {dev.endpoint}
                          {isConnected && dev.batteryLevel !== null ? ` · ${dev.batteryLevel}%` : ''}
                          {!isConnected ? ' · Offline' : ''}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={!isConnected}
                          onClick={() => {
                            if (isConnected) onSelectActiveDevice(dev.id);
                          }}
                          title={isConnected ? 'Set active connected device' : 'Phone is not currently connected'}
                          className={`rounded-md px-2.5 py-1 text-xs font-medium ${
                            isActive
                              ? 'bg-[#0EA5E9] text-white'
                              : isConnected
                                ? 'bg-[#1B2438] text-[#E2E8F0] hover:bg-[#25314C]'
                                : 'bg-[#0A1628] text-[#64748B] border border-white/10 cursor-not-allowed'
                          }`}
                        >
                          {isActive ? 'Active' : isConnected ? 'Select' : 'Offline'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingNameId(dev.id);
                            setEditingNameVal(dev.name);
                          }}
                          className="rounded-md px-2 py-1 text-xs text-[#94A3B8] hover:text-white"
                        >
                          Rename
                        </button>
                        <button
                          type="button"
                          onClick={() => onRemoveDevice(dev.id)}
                          className="rounded-md p-1 text-[#94A3B8] hover:text-[#F87171]"
                          title="Remove trusted device"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
