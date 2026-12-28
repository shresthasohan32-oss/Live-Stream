import type { AdbDeviceSummary } from '../types';

export interface DesktopBinaryInfo {
  available: boolean;
  path: string | null;
  version: string | null;
}

export interface DesktopUpdaterSupport {
  supported: boolean;
  packageType: string;
  reason: string;
}

export interface DesktopPostRestartVerification {
  verified: boolean;
  version: string;
  previousVersion?: string | null;
  expectedVersion?: string;
  error?: string;
}

export interface DesktopVersionInfo {
  ok: boolean;
  version: string;
  isPackaged: boolean;
  updaterConfigured: boolean;
  updaterSupport?: DesktopUpdaterSupport;
  repository: string | null;
  updateServerUrl?: string;
  postRestartVerification?: DesktopPostRestartVerification | null;
  platform: string;
  arch: string;
}

export interface DesktopSettingsPayload {
  ok: boolean;
  autoUpdates: boolean;
  updateChannel: 'stable' | 'beta';
  version: string;
  updaterConfigured: boolean;
  updaterSupport?: DesktopUpdaterSupport;
  repository: string | null;
  updateServerUrl?: string;
  postRestartVerification?: DesktopPostRestartVerification | null;
}

export interface DesktopInfoPayload {
  platform: string;
  arch: string;
  version?: string;
  isPackaged?: boolean;
  updaterConfigured?: boolean;
  repository?: string | null;
  toolsDir: string;
  userDataDir?: string;
  bundledBinDir?: string;
  adb: DesktopBinaryInfo;
  scrcpy: DesktopBinaryInfo;
  ffmpeg?: DesktopBinaryInfo;
}

export interface UpdateReleaseInfo {
  version?: string;
  releaseDate?: string;
  releaseNotes?: string;
  fileName?: string;
  sizeBytes?: number;
}

export type UpdateStatusPayload =
  | { status: 'checking' }
  | { status: 'available'; info?: UpdateReleaseInfo; autoDownload?: boolean }
  | { status: 'not-available'; info?: UpdateReleaseInfo }
  | { status: 'unconfigured'; error: string }
  | { status: 'error'; error: string }
  | {
      status: 'progress';
      progress: {
        percent: number;
        transferred: number;
        total: number;
        bytesPerSecond?: number;
      };
    }
  | { status: 'verifying' }
  | { status: 'downloaded'; info?: UpdateReleaseInfo };

export interface DesktopBridge {
  isDesktop: boolean;
  getAppVersion?: () => Promise<DesktopVersionInfo>;
  getDesktopSettings?: () => Promise<DesktopSettingsPayload>;
  setAutoUpdates?: (enabled: boolean) => Promise<{ ok: boolean; autoUpdates?: boolean; error?: string }>;
  getDesktopInfo: () => Promise<DesktopInfoPayload>;
  startAdb: () => Promise<{ ok: boolean; message?: string; error?: string }>;
  restartAdb: () => Promise<{ ok: boolean; message?: string; error?: string }>;
  adbDevices?: () => Promise<{ ok: boolean; devices: AdbDeviceSummary[]; error?: string }>;
  adbPair?: (payload: {
    host: string;
    port: number;
    code: string;
    connectPort?: number;
  }) => Promise<{
    ok: boolean;
    paired?: boolean;
    connected?: boolean;
    endpoint?: string;
    output?: string;
    error?: string;
  }>;
  adbConnect?: (payload: {
    host: string;
    port: number;
  }) => Promise<{ ok: boolean; endpoint?: string; output?: string; error?: string }>;
  adbDisconnect?: (endpoint?: string) => Promise<{ ok: boolean; output?: string; error?: string }>;
  installDependencies: () => Promise<{ ok: boolean; error?: string; message?: string }>;
  launchScrcpy: (options?: {
    serial?: string;
    fps?: number;
    bitrateMbps?: number;
    codec?: string;
    maxSize?: number;
    audioForwarding?: boolean;
    lowLatency?: boolean;
  }) => Promise<{ ok: boolean; message?: string; error?: string }>;
  checkForUpdates: () => Promise<{
    ok: boolean;
    unconfigured?: boolean;
    updateInfo?: UpdateReleaseInfo;
    error?: string;
  }>;
  downloadUpdate?: () => Promise<{ ok: boolean; unconfigured?: boolean; error?: string }>;
  downloadOfficialUpdate?: (payload: {
    version: string;
    downloadUrl: string;
    fileName: string;
    expectedSha256: string;
    ed25519Signature: string;
    publicKeyPem: string;
  }) => Promise<{
    ok: boolean;
    version?: string;
    fileName?: string;
    sizeBytes?: number;
    sha256?: string;
    error?: string;
  }>;
  setUpdateChannel?: (channel: 'stable' | 'beta') => Promise<{ ok: boolean; channel?: string }>;
  installUpdate: () => Promise<{ ok: boolean; error?: string }>;
  installOfficialUpdate?: (payload?: { targetVersion?: string }) => Promise<{ ok: boolean; installing?: boolean; error?: string }>;
  retryBackend?: () => Promise<{ ok: boolean; error?: string }>;
  openExternal?: (url: string) => Promise<{ ok: boolean; error?: string }>;
  getCaptureSources?: () => Promise<{
    ok: boolean;
    sources: Array<{ id: string; name: string; kind: 'screen' | 'window'; thumbnail: string }>;
    error?: string;
  }>;
  setCaptureSource?: (sourceId: string | null) => Promise<{ ok: boolean; sourceId?: string | null; error?: string }>;
  getNetworkInterfaces?: () => Promise<{
    ok: boolean;
    interfaces: Array<{
      name: string;
      address: string;
      netmask: string;
      cidr: string | null;
      mac: string;
      kind: 'wifi' | 'ethernet' | 'tether' | 'vpn' | 'virtual' | 'loopback' | 'unknown';
      isPrivateLan: boolean;
      isRoutableLan: boolean;
    }>;
  }>;
  onUpdateStatus: (callback: (payload: UpdateStatusPayload) => void) => () => void;
  onDevicesChanged: (callback: (lines: string[]) => void) => () => void;
}

declare global {
  interface Window {
    exclusiveMirrorDesktop?: DesktopBridge;
  }
}

export function getDesktopBridge(): DesktopBridge | null {
  if (typeof window === 'undefined') return null;
  return window.exclusiveMirrorDesktop?.isDesktop ? window.exclusiveMirrorDesktop : null;
}
