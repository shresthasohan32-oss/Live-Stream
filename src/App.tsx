import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Disc,
  FolderSync,
  Info,
  LayoutDashboard,
  Link2,
  Menu,
  MonitorPlay,
  Settings,
  X,
  CheckCircle2,
  AlertCircle,
  Download,
  Radio,
  LogOut,
  Loader2,
  User,
  CreditCard,
  Shield,
  RefreshCw,
} from 'lucide-react';
import type {
  ActiveUploadItem,
  AdbDeviceSummary,
  AppPreferences,
  AudioSettings,
  AuthMeta,
  AuthUser,
  CapturedRecording,
  DeviceHardwareProfile,
  FpsPreset,
  HardwareCapabilities,
  KeyMapBinding,
  NavSection,
  PipelineLogEntry,
  PlanDefinition,
  PlanId,
  StreamTelemetry,
  SystemStatus,
  TransferFileRecord,
  TrustedDevice,
  UpdateCheckResponse,
  UpgradePromptPayload,
  UserSubscription,
  VideoQualitySettings,
} from './types';
import {
  chooseRecordingMimeType,
  DEFAULT_KEY_MAPPINGS,
  detectHardwareCapabilities,
  resolutionToConstraints,
} from './lib/capabilities';
import {
  computeRecommendedSettings,
  getAllowedResolutionFpsPairs,
  isCombinationSupported,
  resolutionToMaxSize,
} from './lib/deviceProfiles';
import {
  sharedConnectionManager,
  type WebRtcLiveMetrics,
} from './services/connectionManager';
import { DashboardView } from './components/DashboardView';
import { ConnectView } from './components/ConnectView';
import { MirrorView } from './components/MirrorView';
import { RecordingView } from './components/RecordingView';
import { TransferView } from './components/TransferView';
import { SettingsView } from './components/SettingsView';
import { AboutView } from './components/AboutView';
import { DownloadCenterView } from './components/DownloadCenterView';
import { LiveStudioView } from './components/live/LiveStudioView';
import { AuthGate } from './components/AuthGate';
import { ProfileView } from './components/ProfileView';
import { SubscriptionView } from './components/SubscriptionView';
import { AdminConsoleView } from './components/AdminConsoleView';
import { UpgradeDialog } from './components/UpgradeDialog';
import { PublicWatchView } from './components/PublicWatchView';
import { MobileCompanionView } from './components/MobileCompanionView';
import {
  captureWebUsbScreenshot,
  connectWebUsbAdb,
  sendWebUsbInput,
  startWebUsbLiveStream,
  type WebUsbDeviceDetails,
  type WebUsbMirrorHandle,
} from './services/webUsbAdb';
import {
  createHostCompanionBridge,
  type CompanionConnectionPhase,
  type CompanionPhoneInfo,
  type HostCompanionBridge,
} from './services/webrtcCompanion';
import { UpdateModal } from './components/UpdateModal';
import {
  MandatoryUpdateScreen,
  type UpdateGateStatus,
} from './components/MandatoryUpdateScreen';
import { WhatsNewModal } from './components/WhatsNewModal';
import {
  startHostAdbLiveStream,
  type HostAdbMirrorHandle,
} from './services/adbLiveMirror';
import { getDesktopBridge } from './services/desktopBridge';
import {
  checkOfficialUpdateServer,
  getRuntimeClientHeaders,
  setRuntimeClientIdentity,
} from './services/updateClient';
import { toFriendlyMessage } from './lib/friendlyMessage';
import {
  APP_FALLBACK_VERSION,
  captureStartupSnapshot,
  checkPostUpdateLaunch,
  markVersionSeen,
  type StartupSnapshot,
} from './lib/appDiagnostics';

import emblemImg from './assets/images/exclusive_mirror_emblem_1797998586654.jpg';

const DEFAULT_QUALITY: VideoQualitySettings = {
  resolution: '1080p',
  fps: 60,
  bitrateMbps: 14,
  customBitrate: false,
  codec: 'h264',
  hardwareAcceleration: true,
  adaptiveBitrate: true,
  adaptiveResolution: true,
  lowLatencyMode: true,
  framePacing: true,
  colorAccuracy: true,
  preserveAspectRatio: true,
  performanceProfile: 'auto',
  qualityPreset: 'high',
  displayScaleMode: 'fit',
};

const DEFAULT_AUDIO: AudioSettings = {
  muted: false,
  volume: 0.85,
  outputDeviceId: '',
  source: 'stream',
  syncOffsetMs: 0,
};

const DEFAULT_PREFERENCES: AppPreferences = {
  startupSection: 'dashboard',
  defaultConnection: 'usb',
  autoReconnect: true,
  accentColor: 'blue',
  language: 'en-US',
  recordingFormat: 'auto',
  recordingSaveLabel: 'Downloads',
  reduceAnimationsInGaming: true,
};

function readStorage<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return { ...(typeof fallback === 'object' && !Array.isArray(fallback) ? fallback : {}), ...JSON.parse(raw) } as T;
  } catch {
    return fallback;
  }
}

function readStorageArray<T>(key: string, fallback: T[]): T[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : fallback;
  } catch {
    return fallback;
  }
}

const NAV_ITEMS: Array<{ id: NavSection; label: string; icon: React.ReactNode; adminOnly?: boolean }> = [
  { id: 'dashboard', label: 'Dashboard', icon: <LayoutDashboard className="h-4 w-4" /> },
  { id: 'connect', label: 'Connect Device', icon: <Link2 className="h-4 w-4" /> },
  { id: 'mirror', label: 'Screen Mirroring', icon: <MonitorPlay className="h-4 w-4" /> },
  { id: 'live-studio', label: 'Exclusive Live Studio', icon: <Radio className="h-4 w-4" /> },
  { id: 'recording', label: 'Screen Recording', icon: <Disc className="h-4 w-4" /> },
  { id: 'transfer', label: 'File Transfer', icon: <FolderSync className="h-4 w-4" /> },
  { id: 'download', label: 'Download App', icon: <Download className="h-4 w-4" /> },
  { id: 'profile', label: 'Profile', icon: <User className="h-4 w-4" /> },
  { id: 'subscription', label: 'Plans & Billing', icon: <CreditCard className="h-4 w-4" /> },
  { id: 'admin', label: 'Admin Console', icon: <Shield className="h-4 w-4" />, adminOnly: true },
  { id: 'settings', label: 'Settings', icon: <Settings className="h-4 w-4" /> },
  { id: 'about', label: 'About', icon: <Info className="h-4 w-4" /> },
];

export default function App() {
  // Authentication state (token kept strictly in React memory — never localStorage)
  const [authLoading, setAuthLoading] = useState(true);
  const [authMeta, setAuthMeta] = useState<AuthMeta>({
    bootstrapRequired: false,
    allowPublicRegistration: false,
    userCount: 0,
  });
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [authToken, setAuthToken] = useState<string | null>(null);
  const authTokenRef = useRef<string | null>(null);
  const [subscription, setSubscription] = useState<UserSubscription | null>(null);
  const [effectivePlan, setEffectivePlan] = useState<PlanDefinition | null>(null);
  const [upgradePrompt, setUpgradePrompt] = useState<UpgradePromptPayload | null>(null);
  const [preselectedPlan, setPreselectedPlan] = useState<PlanId | null>(null);

  const publicWatchToken = (() => {
    try {
      return new URLSearchParams(window.location.search).get('watch');
    } catch {
      return null;
    }
  })();

  const companionCode = (() => {
    try {
      return new URLSearchParams(window.location.search).get('companion');
    } catch {
      return null;
    }
  })();

  useEffect(() => {
    authTokenRef.current = authToken;
  }, [authToken]);

  const authFetch = useCallback(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const headers = new Headers(init.headers || {});
    const clientHeaders = getRuntimeClientHeaders();
    for (const [k, v] of Object.entries(clientHeaders)) {
      if (!headers.has(k)) headers.set(k, v);
    }
    if (authTokenRef.current && !headers.has('Authorization')) {
      headers.set('Authorization', `Bearer ${authTokenRef.current}`);
    }
    const res = await fetch(input, {
      ...init,
      headers,
      credentials: 'include',
    });
    if (res.status === 426) {
      stopMirrorRef.current();
      stopCompanionRef.current();
      setUpdateGateLocked(true);
      setUpdateGateStatus('mandatory_locked');
      void runMandatoryCheckRef.current();
    }
    if (res.status === 401 && String(input).startsWith('/api/') && !String(input).startsWith('/api/auth/')) {
      setAuthUser(null);
      setAuthToken(null);
      authTokenRef.current = null;
    }
    return res;
  }, []);

  const refreshAuthMeta = useCallback(async () => {
    try {
      const res = await fetch('/api/auth/meta', { credentials: 'include' });
      if (res.ok) {
        setAuthMeta((await res.json()) as AuthMeta);
      }
    } catch {
      // ignore transient boot error
    }
  }, []);

  useEffect(() => {
    let active = true;
    const initAuth = async () => {
      try {
        const [metaRes, meRes] = await Promise.all([
          fetch('/api/auth/meta', { credentials: 'include' }),
          fetch('/api/auth/me', { credentials: 'include' }),
        ]);
        if (!active) return;
        if (metaRes.ok) {
          setAuthMeta((await metaRes.json()) as AuthMeta);
        }
        if (meRes.ok) {
          const data = await meRes.json();
          if (data.authenticated && data.user) {
            setAuthUser(data.user as AuthUser);
          }
        }
      } catch {
        // leave unauthenticated so AuthGate renders
      } finally {
        if (active) setAuthLoading(false);
      }
    };
    initAuth();
    return () => {
      active = false;
    };
  }, []);

  const handleAuthenticated = useCallback((user: AuthUser, token: string) => {
    setAuthUser(user);
    setAuthToken(token);
    authTokenRef.current = token;
  }, []);

  const refreshAuthUser = useCallback(async () => {
    try {
      const res = await authFetch('/api/auth/me');
      if (res.ok) {
        const data = await res.json();
        if (data.authenticated && data.user) {
          setAuthUser(data.user as AuthUser);
        }
      }
    } catch {
      // ignore transient refresh failure
    }
  }, [authFetch]);

  const handleLogout = useCallback(async () => {
    try {
      await authFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    setAuthUser(null);
    setAuthToken(null);
    setSubscription(null);
    setEffectivePlan(null);
    authTokenRef.current = null;
    await refreshAuthMeta();
  }, [authFetch, refreshAuthMeta]);

  const handleLogoutAll = useCallback(async () => {
    try {
      await authFetch('/api/profile/logout-all', { method: 'POST' });
    } catch {
      // ignore
    }
    setAuthUser(null);
    setAuthToken(null);
    setSubscription(null);
    setEffectivePlan(null);
    authTokenRef.current = null;
    await refreshAuthMeta();
  }, [authFetch, refreshAuthMeta]);

  const refreshSubscription = useCallback(async () => {
    try {
      const res = await authFetch('/api/subscriptions/me');
      if (res.ok) {
        const data = await res.json();
        setSubscription(data.subscription || null);
        setEffectivePlan(data.effectivePlan || null);
      }
    } catch {
      // ignore
    }
  }, [authFetch]);

  const [preferences, setPreferences] = useState<AppPreferences>(() =>
    readStorage('em_preferences', DEFAULT_PREFERENCES)
  );
  const [section, setSection] = useState<NavSection>(() => {
    try {
      const payment = new URLSearchParams(window.location.search).get('payment');
      if (payment === 'esewa_return' || payment === 'esewa_failed') {
        return 'subscription';
      }
    } catch {
      // ignore URL parsing errors
    }
    const savedStart = preferences.startupSection as string;
    return savedStart && savedStart !== 'gaming' ? (savedStart as NavSection) : 'dashboard';
  });
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [deferredPrompt, setDeferredPrompt] = useState<any>(null);

  useEffect(() => {
    const handler = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e);
    };
    window.addEventListener('beforeinstallprompt', handler);
    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, []);

  const handleInstallApp = async () => {
    if (deferredPrompt) {
      deferredPrompt.prompt();
      const { outcome } = await deferredPrompt.userChoice;
      if (outcome === 'accepted') {
        setDeferredPrompt(null);
      }
    } else {
      notify('To install Exclusive Mirror Pro as a desktop app, open your browser menu and select "Install app" or "Add to Home Screen".', 'info');
    }
  };

  const [quality, setQuality] = useState<VideoQualitySettings>(() => {
    const saved = readStorage('em_quality', DEFAULT_QUALITY);
    return {
      ...DEFAULT_QUALITY,
      ...saved,
      performanceProfile: saved.performanceProfile || 'auto',
      qualityPreset: saved.qualityPreset || 'high',
      displayScaleMode: saved.displayScaleMode || 'fit',
    };
  });
  const [audio, setAudio] = useState<AudioSettings>(() =>
    readStorage('em_audio', DEFAULT_AUDIO)
  );
  const [trustedDevices, setTrustedDevices] = useState<TrustedDevice[]>(() =>
    readStorageArray('em_trusted_devices', [])
  );
  const [activeDeviceId, setActiveDeviceId] = useState<string | null>(null);
  const [keyMappings, setKeyMappings] = useState<KeyMapBinding[]>(() =>
    readStorageArray('em_key_mappings', DEFAULT_KEY_MAPPINGS)
  );

  // Backend & hardware status
  const [systemStatus, setSystemStatus] = useState<SystemStatus | null>(null);
  const [adbDevices, setAdbDevices] = useState<AdbDeviceSummary[]>([]);
  const [capabilities, setCapabilities] = useState<HardwareCapabilities | null>(null);

  // Live Mirror Stream & Refs
  const [stream, setStream] = useState<MediaStream | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);

  // In-App Browser WebUSB ADB & Wireless Companion state
  const [webUsbConnection, setWebUsbConnection] = useState<WebUsbDeviceDetails | null>(null);
  const webUsbMirrorHandleRef = useRef<WebUsbMirrorHandle | null>(null);
  const hostAdbMirrorHandleRef = useRef<HostAdbMirrorHandle | null>(null);
  const activeHostAdbSerialRef = useRef<string | null>(null);
  const adbDeviceSizeRef = useRef<{ width: number; height: number }>({ width: 1080, height: 2400 });
  const [desktopTouchEnabled, setDesktopTouchEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem('em_desktop_touch') !== '0';
    } catch {
      return true;
    }
  });
  const [adbAudioActive, setAdbAudioActive] = useState<boolean>(false);
  const adbAudioActiveRef = useRef<boolean>(false);
  const mirrorSessionIdRef = useRef<number>(0);
  const audioMutedRef = useRef<boolean>(audio.muted);
  useEffect(() => {
    audioMutedRef.current = audio.muted;
  }, [audio.muted]);
  useEffect(() => {
    adbAudioActiveRef.current = adbAudioActive;
  }, [adbAudioActive]);
  useEffect(() => {
    try {
      localStorage.setItem('em_desktop_touch', desktopTouchEnabled ? '1' : '0');
    } catch {
      // ignore
    }
  }, [desktopTouchEnabled]);
  const [updateModalOpen, setUpdateModalOpen] = useState(false);
  const [updateModalTab, setUpdateModalTab] = useState<'overview' | 'history'>('overview');
  const [availableUpdateVersion, setAvailableUpdateVersion] = useState<string | null>(null);
  const [installedVersion, setInstalledVersion] = useState<string>(APP_FALLBACK_VERSION);
  const [versionReady, setVersionReady] = useState<boolean>(false);
  const [updateGateStatus, setUpdateGateStatus] = useState<UpdateGateStatus>('checking_initial');
  const [updateGateLocked, setUpdateGateLocked] = useState<boolean>(true);
  const [officialUpdateInfo, setOfficialUpdateInfo] = useState<UpdateCheckResponse | null>(null);
  const [updateGateError, setUpdateGateError] = useState<string | null>(null);
  const [updateServerBaseUrl, setUpdateServerBaseUrl] = useState<string>('');
  const [adminRecoveryActive, setAdminRecoveryActive] = useState<boolean>(false);
  const stopMirrorRef = useRef<() => void>(() => {});
  const stopCompanionRef = useRef<() => void>(() => {});
  const runMandatoryCheckRef = useRef<
    (verOverride?: string, baseOverride?: string) => Promise<void>
  >(async () => {});
  const [startupSnapshot, setStartupSnapshot] = useState<StartupSnapshot | null>(null);
  const [whatsNewOpen, setWhatsNewOpen] = useState(false);
  const [whatsNewMode, setWhatsNewMode] = useState<'post-update' | 'manual'>('post-update');
  const [whatsNewPrevVersion, setWhatsNewPrevVersion] = useState<string | null>(null);
  const postUpdateCheckedRef = useRef(false);
  const [companionSession, setCompanionSession] = useState<{
    code: string;
    joinUrl: string;
    qrDataUrl: string | null;
    expiresAt: string;
  } | null>(null);
  const [companionPhase, setCompanionPhase] = useState<CompanionConnectionPhase | 'idle'>('idle');
  const [companionPhoneInfo, setCompanionPhoneInfo] = useState<CompanionPhoneInfo | null>(null);
  const companionBridgeRef = useRef<HostCompanionBridge | null>(null);

  const [activeDeviceProfile, setActiveDeviceProfile] = useState<DeviceHardwareProfile | null>(null);
  const [webrtcStats, setWebrtcStats] = useState<WebRtcLiveMetrics | null>(null);
  const liveStatsRef = useRef<{
    measuredBitrateMbps: number | null;
    decodeQueueSize: number | null;
    decodeTimeMs: number | null;
    captureFps: number;
    receivedFps: number;
    displayedFps: number;
    droppedFrames: number;
    pipelineDelayMs: number | null;
    pipelineLogs: PipelineLogEntry[];
    codec: string | null;
    decoderMode: 'hardware' | 'software' | 'unknown';
    transportMode: 'h264-ws' | 'webrtc' | 'frame-fallback' | 'webusb' | 'screen-capture' | null;
    warnings: string[];
  }>({
    measuredBitrateMbps: null,
    decodeQueueSize: null,
    decodeTimeMs: null,
    captureFps: 0,
    receivedFps: 0,
    displayedFps: 0,
    droppedFrames: 0,
    pipelineDelayMs: null,
    pipelineLogs: [],
    codec: null,
    decoderMode: 'unknown',
    transportMode: null,
    warnings: [],
  });
  const qualityRef = useRef<VideoQualitySettings>(quality);
  const capabilitiesRef = useRef<HardwareCapabilities | null>(capabilities);
  useEffect(() => {
    qualityRef.current = quality;
  }, [quality]);
  useEffect(() => {
    capabilitiesRef.current = capabilities;
  }, [capabilities]);

  const [telemetry, setTelemetry] = useState<StreamTelemetry>({
    active: false,
    sourceLabel: '',
    width: 0,
    height: 0,
    currentFps: 0,
    averageFps: 0,
    captureFps: 0,
    receivedFps: 0,
    displayedFps: 0,
    pipelineDelayMs: null,
    pipelineLogs: [],
    droppedFrames: 0,
    totalFrames: 0,
    frameTimeMs: 0,
    estimatedBitrateMbps: 0,
    measuredBitrateMbps: null,
    decodeQueueSize: null,
    decodeTimeMs: null,
    codec: null,
    decoderMode: 'unknown',
    transportMode: null,
    warnings: [],
    audioActive: false,
    audioLevel: 0,
    audioLatencyMs: null,
    audioStatus: 'idle',
    captureStartedAt: null,
    lastError: null,
  });

  // Recording state
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordChunksRef = useRef<Blob[]>([]);
  const recordStartRef = useRef<number>(0);
  const recordTimerRef = useRef<number | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const [isRecording, setIsRecording] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [recordingDuration, setRecordingDuration] = useState(0);
  const [recordingBytes, setRecordingBytes] = useState(0);
  const [recordings, setRecordings] = useState<CapturedRecording[]>([]);

  // File Transfer state
  const [transferFiles, setTransferFiles] = useState<TransferFileRecord[]>([]);
  const [activeUploads, setActiveUploads] = useState<ActiveUploadItem[]>([]);
  const uploadXhrMapRef = useRef<Map<string, XMLHttpRequest>>(new Map());

  // UI feedback & Setup guide
  const [toast, setToast] = useState<{ id: number; msg: string; tone: 'info' | 'success' | 'error' } | null>(null);
  const lastToastRef = useRef<{ msg: string; tone: string; at: number } | null>(null);
  const [wizardOpen, setWizardOpen] = useState(false);
  const [emblemFailed, setEmblemFailed] = useState(false);

  const notify = useCallback((msg: string, tone: 'info' | 'success' | 'error' = 'info') => {
    const clean =
      tone === 'error'
        ? toFriendlyMessage(msg, 'Something went wrong. Please try again.')
        : msg.replace(/^(update error|error)\s*:\s*/i, '').trim();
    if (!clean) return;
    const now = Date.now();
    if (
      lastToastRef.current &&
      lastToastRef.current.msg === clean &&
      lastToastRef.current.tone === tone &&
      now - lastToastRef.current.at < 2500
    ) {
      return;
    }
    lastToastRef.current = { msg: clean, tone, at: now };
    setToast({ id: now, msg: clean, tone });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 3600);
    return () => window.clearTimeout(t);
  }, [toast]);

  // Persist local preferences
  useEffect(() => {
    localStorage.setItem('em_preferences', JSON.stringify(preferences));
  }, [preferences]);
  useEffect(() => {
    localStorage.setItem('em_quality', JSON.stringify(quality));
  }, [quality]);
  useEffect(() => {
    localStorage.setItem('em_audio', JSON.stringify(audio));
  }, [audio]);
  useEffect(() => {
    localStorage.setItem('em_trusted_devices', JSON.stringify(trustedDevices));
  }, [trustedDevices]);
  useEffect(() => {
    if (activeDeviceId) localStorage.setItem('em_active_device_id', activeDeviceId);
    else localStorage.removeItem('em_active_device_id');
  }, [activeDeviceId]);
  useEffect(() => {
    localStorage.setItem('em_key_mappings', JSON.stringify(keyMappings));
  }, [keyMappings]);

  const isDeviceCurrentlyConnected = useCallback(
    (dev: TrustedDevice): boolean => {
      if (webUsbConnection) {
        if (
          dev.id === `usb-adb-${webUsbConnection.serial}` ||
          dev.id === `webusb-${webUsbConnection.serial}` ||
          dev.endpoint === webUsbConnection.serial
        ) {
          return true;
        }
      }
      const adbLive = adbDevices.some(
        (d) =>
          d.state === 'device' &&
          (dev.id === `adb-${d.serial}` || dev.endpoint === d.serial)
      );
      if (adbLive) return true;
      if (
        companionSession &&
        (companionPhase === 'negotiating' || companionPhase === 'streaming') &&
        dev.id === `wifi-qr-${companionSession.code}`
      ) {
        return true;
      }
      return false;
    },
    [webUsbConnection, adbDevices, companionSession, companionPhase]
  );

  const selectedTrustedDevice = trustedDevices.find((d) => d.id === activeDeviceId) || null;
  const activeDevice =
    selectedTrustedDevice && isDeviceCurrentlyConnected(selectedTrustedDevice)
      ? selectedTrustedDevice
      : null;
  const activeAdbSerial =
    adbDevices.find((d) => d.state === 'device')?.serial ?? null;

  const refreshSystemStatus = useCallback(async () => {
    if (!authUser) return;
    try {
      const res = await authFetch('/api/system/status');
      if (res.ok) {
        const data: SystemStatus = await res.json();
        setSystemStatus(data);
      }
    } catch {
      // Ignore transient network poll error
    }
  }, [authFetch, authUser]);

  const refreshAdbDevices = useCallback(async () => {
    if (!authUser) return;
    const desktopBridge = getDesktopBridge();
    if (desktopBridge?.adbDevices) {
      try {
        const ipcRes = await desktopBridge.adbDevices();
        if (ipcRes.ok && Array.isArray(ipcRes.devices)) {
          setAdbDevices(ipcRes.devices);
          return;
        }
      } catch {
        // Fallback to HTTP endpoint
      }
    }
    try {
      const res = await authFetch('/api/adb/devices');
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.devices)) {
          setAdbDevices(data.devices);
        }
      }
    } catch {
      // Ignore transient poll error
    }
  }, [authFetch, authUser]);

  const refreshTransfers = useCallback(async () => {
    if (!authUser) return;
    try {
      const res = await authFetch('/api/transfers');
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.files)) {
          setTransferFiles(data.files);
        }
      }
    } catch {
      // Ignore
    }
  }, [authFetch, authUser]);

  useEffect(() => {
    detectHardwareCapabilities().then(setCapabilities).catch(() => {});
  }, []);

  const runMandatoryUpdateCheck = useCallback(
    async (verOverride?: string, baseOverride?: string) => {
      const ver = verOverride || installedVersion;
      const base = baseOverride ?? updateServerBaseUrl;
      setUpdateGateError(null);
      try {
        const res = await checkOfficialUpdateServer({
          version: ver,
          channel: 'stable',
          baseUrl: base,
          authToken: authTokenRef.current,
        });
        setOfficialUpdateInfo(res);
        if (res.mandatoryRequired) {
          stopMirrorRef.current();
          stopCompanionRef.current();
          setAvailableUpdateVersion(res.latestVersion);
          setUpdateGateLocked(true);
          setUpdateGateStatus('mandatory_locked');
          return;
        }
        setUpdateGateLocked(false);
        setAdminRecoveryActive(false);
        if (res.updateAvailable && res.latestVersion) {
          setAvailableUpdateVersion(res.latestVersion);
        } else {
          setAvailableUpdateVersion(null);
        }
      } catch (err) {
        stopMirrorRef.current();
        stopCompanionRef.current();
        setUpdateGateLocked(true);
        setUpdateGateStatus('connection_error');
        setUpdateGateError(
          err instanceof Error && err.message
            ? `${err.message} Check your internet connection or update server and retry.`
            : 'Unable to reach the official update server. Connection is required before launching features.'
        );
      }
    },
    [installedVersion, updateServerBaseUrl]
  );

  useEffect(() => {
    runMandatoryCheckRef.current = runMandatoryUpdateCheck;
  }, [runMandatoryUpdateCheck]);

  useEffect(() => {
    const onUpdateRequired = () => {
      stopMirrorRef.current();
      stopCompanionRef.current();
      setUpdateGateLocked(true);
      setUpdateGateStatus('mandatory_locked');
      void runMandatoryCheckRef.current();
    };
    window.addEventListener('em:update-required', onUpdateRequired);
    return () => window.removeEventListener('em:update-required', onUpdateRequired);
  }, []);

  // Capture startup timing, resolve installed version, and verify updates on every launch
  useEffect(() => {
    let active = true;
    const desktopBridge = getDesktopBridge();
    const applyVersionAndCheck = (
      ver: string,
      opts?: {
        platform?: string;
        arch?: string;
        transport?: 'desktop' | 'web';
        serverBase?: string;
        postRestartError?: string | null;
      }
    ) => {
      if (!active) return;
      setInstalledVersion(ver);
      setRuntimeClientIdentity({
        version: ver,
        platform: opts?.platform,
        arch: opts?.arch,
        transport: opts?.transport || 'web',
      });
      if (opts?.serverBase) setUpdateServerBaseUrl(opts.serverBase);
      setStartupSnapshot(captureStartupSnapshot(ver));
      setVersionReady(true);
      if (opts?.postRestartError) {
        setUpdateGateLocked(true);
        setUpdateGateStatus('failed');
        setUpdateGateError(opts.postRestartError);
        return;
      }
      setUpdateGateStatus('checking_initial');
      void runMandatoryCheckRef.current(ver, opts?.serverBase || '');
    };
    if (desktopBridge?.getAppVersion) {
      desktopBridge
        .getAppVersion()
        .then((res) =>
          applyVersionAndCheck(res?.version || APP_FALLBACK_VERSION, {
            platform: res?.platform,
            arch: res?.arch,
            transport: 'desktop',
            serverBase: res?.updateServerUrl || '',
            postRestartError:
              res?.postRestartVerification && !res.postRestartVerification.verified
                ? res.postRestartVerification.error || 'Post-update version verification failed.'
                : null,
          })
        )
        .catch(() => applyVersionAndCheck(APP_FALLBACK_VERSION));
    } else {
      applyVersionAndCheck(APP_FALLBACK_VERSION, { transport: 'web' });
    }
    return () => {
      active = false;
    };
  }, []);

  // One-time post-update "What's New" popup after sign-in when running a newer version
  useEffect(() => {
    if (!authUser || !versionReady || postUpdateCheckedRef.current) return;
    postUpdateCheckedRef.current = true;
    const result = checkPostUpdateLaunch(installedVersion);
    if (result.shouldShow) {
      setWhatsNewPrevVersion(result.previousVersion);
      setWhatsNewMode('post-update');
      setWhatsNewOpen(true);
    }
  }, [authUser, versionReady, installedVersion]);

  // Notify-first listener for background desktop update checks
  useEffect(() => {
    const desktopBridge = getDesktopBridge();
    if (!desktopBridge?.onUpdateStatus) return;
    return desktopBridge.onUpdateStatus((payload) => {
      if (payload.status === 'available' && payload.info?.version) {
        const ver = payload.info.version;
        setAvailableUpdateVersion(ver);
        if (!updateModalOpen) {
          notify(`Update v${ver} is available. Open Software Updates to review changes.`, 'info');
        }
      } else if (payload.status === 'not-available') {
        setAvailableUpdateVersion(null);
      }
    });
  }, [updateModalOpen, notify]);

  useEffect(() => {
    if (!authUser) return;
    refreshSystemStatus();
    refreshAdbDevices();
    refreshTransfers();
    refreshSubscription();
    // Auto-route payment gateway return callbacks to Plans & Billing
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get('payment')) {
        setSection('subscription');
      }
    } catch {
      // ignore
    }
    const poll = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void refreshSystemStatus();
      }
    }, 10000);
    const adbPoll = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void refreshAdbDevices();
      }
    }, 3500);
    return () => {
      window.clearInterval(poll);
      window.clearInterval(adbPoll);
    };
  }, [authUser, refreshSystemStatus, refreshAdbDevices, refreshTransfers, refreshSubscription]);

  // Zero live backdrop blur while mirroring is active
  useEffect(() => {
    document.documentElement.dataset.mirroring = stream ? 'true' : 'false';
    return () => {
      delete document.documentElement.dataset.mirroring;
    };
  }, [stream]);

  // Enforce plan + hardware resolution/FPS bounds automatically whenever limits change
  useEffect(() => {
    if (!effectivePlan && !activeDeviceProfile && !capabilities) return;
    const planMaxRes = effectivePlan?.entitlements.maxResolution || '2160p';
    const planMaxFps = effectivePlan?.entitlements.maxFps || 120;
    const transport =
      activeAdbSerial?.includes(':')
        ? 'wireless-adb'
        : companionBridgeRef.current
          ? 'wifi'
          : activeDevice?.connectionType || 'usb';
    const check = isCombinationSupported(
      quality.resolution,
      quality.fps,
      activeDeviceProfile,
      transport,
      capabilities,
      planMaxRes,
      planMaxFps
    );
    if (!check.supported) {
      const allowed = getAllowedResolutionFpsPairs(
        activeDeviceProfile,
        capabilities,
        planMaxRes,
        planMaxFps as 30 | 60 | 90 | 120,
        transport
      ).filter((p) => p.supported);
      const fallback = allowed[allowed.length - 1] || { resolution: '720p' as const, fps: 30 as const };
      setQuality((prev) => ({
        ...prev,
        resolution: prev.resolution === 'auto' ? 'auto' : fallback.resolution,
        fps: Math.min(prev.fps, fallback.fps) as FpsPreset,
        qualityPreset: 'custom',
      }));
    }
  }, [effectivePlan, activeDeviceProfile, capabilities, activeAdbSerial, activeDevice?.connectionType, quality.resolution, quality.fps]);

  // Real-time stream telemetry (throttled cleanly at 500ms; no per-frame React state churn)
  useEffect(() => {
    if (!stream) {
      setTelemetry((prev) => ({
        ...prev,
        active: false,
        currentFps: 0,
        captureFps: 0,
        receivedFps: 0,
        displayedFps: 0,
        pipelineDelayMs: null,
        audioLevel: 0,
        audioActive: false,
      }));
      return;
    }

    const audioTracks = stream.getAudioTracks();
    let audioCtx: AudioContext | null = null;
    let analyser: AnalyserNode | null = null;
    let freqData: Uint8Array<ArrayBuffer> | null = null;

    if (audioTracks.length > 0 && typeof AudioContext !== 'undefined') {
      try {
        audioCtx = new AudioContext();
        const src = audioCtx.createMediaStreamSource(new MediaStream([audioTracks[0]]));
        analyser = audioCtx.createAnalyser();
        analyser.fftSize = 256;
        src.connect(analyser);
        freqData = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
        audioCtxRef.current = audioCtx;
        analyserRef.current = analyser;
      } catch {
        // Audio metering unavailable
      }
    }

    let rafId = 0;
    let lastSample = performance.now();
    let lastFrameCount = 0;
    let lastPaintTime = performance.now();
    const startWall = performance.now();
    let smoothedDelta = 16.7;

    const tick = (now: number) => {
      const video = videoRef.current;
      const frameDelta = Math.max(0, now - lastPaintTime);
      lastPaintTime = now;
      smoothedDelta = smoothedDelta * 0.85 + frameDelta * 0.15;

      if (now - lastSample >= 500 && video) {
        const dtSec = (now - lastSample) / 1000;
        let audioLevel = 0;
        if (analyser && freqData && !audioMutedRef.current) {
          analyser.getByteFrequencyData(freqData);
          let sum = 0;
          for (let i = 0; i < freqData.length; i++) sum += freqData[i];
          audioLevel = Math.min(1, sum / (freqData.length * 140));
        }

        const qualityInfo =
          typeof video.getVideoPlaybackQuality === 'function'
            ? video.getVideoPlaybackQuality()
            : null;
        const total = qualityInfo?.totalVideoFrames ?? 0;
        const compDropped = qualityInfo?.droppedVideoFrames ?? 0;

        lastSample = now;

        const w = video.videoWidth || 0;
        const h = video.videoHeight || 0;
        const hasAudio = audioTracks.length > 0;

        const rtcMetrics =
          companionBridgeRef.current?.getLatestStats() ||
          sharedConnectionManager.getSnapshot().metrics ||
          null;
        const isRtcActive = Boolean(companionBridgeRef.current && rtcMetrics?.active);
        if (isRtcActive && rtcMetrics) {
          setWebrtcStats(rtcMetrics);
        }

        const live = liveStatsRef.current;
        const isWebCodecsLive =
          live.transportMode === 'h264-ws' || live.transportMode === 'webusb';
        const compFps = total > 0 ? Math.round((total - lastFrameCount) / dtSec) : 0;
        lastFrameCount = total;

        const nextFps = Math.max(
          0,
          isWebCodecsLive
            ? live.displayedFps || compFps
            : total > 0
              ? compFps
              : live.displayedFps || 0
        );
        const elapsedSec = Math.max(0.5, (now - startWall) / 1000);
        const avgFps = total > 0 ? Math.round(total / elapsedSec) : nextFps;
        const totalDropped = compDropped + (live.droppedFrames || 0);

        const realBitrate =
          isRtcActive && rtcMetrics ? rtcMetrics.bitrateMbps : live.measuredBitrateMbps;
        const realCodec = isRtcActive && rtcMetrics?.codec ? rtcMetrics.codec : live.codec;
        const realTransport = isRtcActive ? 'webrtc' : live.transportMode;

        setTelemetry((prev) => ({
          ...prev,
          active: true,
          width: w || prev.width,
          height: h || prev.height,
          currentFps: nextFps,
          averageFps: avgFps,
          captureFps: isWebCodecsLive ? live.captureFps : nextFps,
          receivedFps: isWebCodecsLive ? live.receivedFps : nextFps,
          displayedFps: isWebCodecsLive ? live.displayedFps || compFps : nextFps,
          pipelineDelayMs: live.pipelineDelayMs,
          pipelineLogs: live.pipelineLogs,
          droppedFrames: totalDropped,
          totalFrames: total,
          frameTimeMs: smoothedDelta,
          estimatedBitrateMbps: realBitrate ?? 0,
          measuredBitrateMbps: realBitrate,
          decodeQueueSize: live.decodeQueueSize,
          decodeTimeMs: live.decodeTimeMs,
          codec: realCodec,
          decoderMode: live.decoderMode,
          transportMode: realTransport,
          warnings: live.warnings.length ? [...live.warnings] : [],
          audioActive: hasAudio,
          audioLevel,
        }));
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(rafId);
      if (audioCtx) {
        audioCtx.close().catch(() => {});
      }
      audioCtxRef.current = null;
      analyserRef.current = null;
    };
  }, [stream]);

  const stopRecording = useCallback(() => {
    const rec = mediaRecorderRef.current;
    if (rec && rec.state !== 'inactive') {
      rec.stop();
    }
    if (recordTimerRef.current) {
      window.clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach((t) => t.stop());
      micStreamRef.current = null;
    }
    setIsRecording(false);
    setIsPaused(false);
  }, []);

  const setHostPhoneAudio = useCallback(
    async (enabled: boolean, serial: string | null, silentOnMissing = false) => {
      if (!enabled) {
        setAdbAudioActive(false);
        try {
          await authFetch('/api/adb/audio/stop', { method: 'POST' });
        } catch {
          // ignore cleanup errors
        }
        return false;
      }
      if (!serial) {
        setAdbAudioActive(false);
        if (!silentOnMissing) {
          notify('Connect your Android phone first to play phone audio on desktop.', 'info');
        }
        return false;
      }
      try {
        const res = await authFetch('/api/adb/audio/start', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ serial }),
        });
        const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; code?: string };
        if (!res.ok || !data.ok) {
          setAdbAudioActive(false);
          if (!(res.status === 409 && silentOnMissing)) {
            notify(data.error || 'Could not enable phone audio on desktop.', 'error');
          }
          return false;
        }
        setAdbAudioActive(true);
        return true;
      } catch {
        setAdbAudioActive(false);
        if (!silentOnMissing) {
          notify('Unable to reach phone audio service.', 'error');
        }
        return false;
      }
    },
    [authFetch, notify]
  );

  const stopMirror = useCallback(() => {
    mirrorSessionIdRef.current += 1;
    activeHostAdbSerialRef.current = null;
    stopRecording();
    if (webUsbMirrorHandleRef.current) {
      webUsbMirrorHandleRef.current.stop();
      webUsbMirrorHandleRef.current = null;
    }
    if (hostAdbMirrorHandleRef.current) {
      hostAdbMirrorHandleRef.current.stop();
      hostAdbMirrorHandleRef.current = null;
    }
    if (adbAudioActiveRef.current) {
      void setHostPhoneAudio(false, null, true);
    }
    if (stream) {
      stream.getTracks().forEach((t) => t.stop());
    }
    setStream(null);
    setActiveDeviceProfile(null);
    setWebrtcStats(null);
    liveStatsRef.current = {
      measuredBitrateMbps: null,
      decodeQueueSize: null,
      decodeTimeMs: null,
      captureFps: 0,
      receivedFps: 0,
      displayedFps: 0,
      droppedFrames: 0,
      pipelineDelayMs: null,
      pipelineLogs: [],
      codec: null,
      decoderMode: 'unknown',
      transportMode: null,
      warnings: [],
    };
    setTelemetry((prev) => ({
      ...prev,
      active: false,
      currentFps: 0,
      captureFps: 0,
      receivedFps: 0,
      displayedFps: 0,
      pipelineDelayMs: null,
      measuredBitrateMbps: null,
      decodeQueueSize: null,
      decodeTimeMs: null,
      codec: null,
      decoderMode: 'unknown',
      transportMode: null,
      warnings: [],
    }));
    notify('Screen mirroring stopped.', 'info');
  }, [stream, stopRecording, setHostPhoneAudio, notify]);

  useEffect(() => {
    stopMirrorRef.current = stopMirror;
  }, [stopMirror]);

  // Watchdog: cleanly stop mirroring if mirrored ADB cable is unplugged
  useEffect(() => {
    const mirroredSerial = activeHostAdbSerialRef.current;
    if (!stream || !hostAdbMirrorHandleRef.current || !mirroredSerial) return;
    const stillOnline = adbDevices.some(
      (d) => d.serial === mirroredSerial && d.state === 'device'
    );
    if (!stillOnline) {
      stopMirror();
      setTelemetry((prev) => ({
        ...prev,
        active: false,
        lastError: 'Phone disconnected (USB cable unplugged or ADB offline).',
      }));
    }
  }, [adbDevices, stream, stopMirror]);

  const handleConnectWebUsb = useCallback(async (): Promise<WebUsbDeviceDetails | null> => {
    if (webUsbConnection) {
      try {
        await webUsbConnection.adb.close();
      } catch {
        // ignore
      }
      setWebUsbConnection(null);
    }
    const details = await connectWebUsbAdb();
    if (!details) return null;
    setWebUsbConnection(details);

    const devId = `usb-adb-${details.serial}`;
    const newDev: TrustedDevice = {
      id: devId,
      name: details.name,
      model: details.model,
      manufacturer: details.manufacturer,
      androidVersion: details.androidVersion,
      resolution: details.resolution,
      batteryLevel: details.batteryLevel,
      connectionType: 'usb',
      endpoint: details.serial,
      lastConnectedAt: details.connectedAt,
      trusted: true,
    };
    setTrustedDevices((prev) => {
      const exists = prev.find((d) => d.id === devId);
      if (exists) {
        return prev.map((d) => (d.id === devId ? { ...d, ...newDev } : d));
      }
      return [newDev, ...prev];
    });
    setActiveDeviceId(devId);

    details.adb.disconnected
      .then(() => {
        setWebUsbConnection((curr) => (curr?.serial === details.serial ? null : curr));
        setActiveDeviceId((curr) =>
          curr === `usb-adb-${details.serial}` || curr === `webusb-${details.serial}` ? null : curr
        );
        if (webUsbMirrorHandleRef.current) {
          webUsbMirrorHandleRef.current.stop();
          webUsbMirrorHandleRef.current = null;
          setStream(null);
          setActiveDeviceProfile(null);
          setTelemetry((prev) => ({
            ...prev,
            active: false,
            lastError: 'USB phone disconnected.',
          }));
          notify('USB phone disconnected.', 'info');
        }
      })
      .catch(() => {});

    notify(`USB ADB connected to ${details.name}`, 'success');
    return details;
  }, [webUsbConnection, notify]);

  const handleDisconnectWebUsb = useCallback(async () => {
    if (webUsbMirrorHandleRef.current) {
      webUsbMirrorHandleRef.current.stop();
      webUsbMirrorHandleRef.current = null;
      setStream(null);
    }
    if (webUsbConnection) {
      const disconnectedSerial = webUsbConnection.serial;
      try {
        await webUsbConnection.adb.close();
      } catch {
        // ignore
      }
      setWebUsbConnection(null);
      setActiveDeviceId((curr) =>
        curr === `usb-adb-${disconnectedSerial}` || curr === `webusb-${disconnectedSerial}` ? null : curr
      );
      notify('Disconnected USB ADB device.', 'info');
    }
  }, [webUsbConnection, notify]);

  const handleStartWebUsbMirror = useCallback(async () => {
    let target = webUsbConnection;
    if (!target) {
      target = await handleConnectWebUsb();
      if (!target) return;
    }
    stopRecording();
    if (webUsbMirrorHandleRef.current) {
      webUsbMirrorHandleRef.current.stop();
      webUsbMirrorHandleRef.current = null;
    }
    if (stream) {
      stream.getTracks().forEach((t) => t.stop());
    }
    const currentQuality = qualityRef.current;
    liveStatsRef.current = {
      measuredBitrateMbps: null,
      decodeQueueSize: null,
      decodeTimeMs: null,
      captureFps: 0,
      receivedFps: 0,
      displayedFps: 0,
      droppedFrames: 0,
      pipelineDelayMs: null,
      pipelineLogs: [],
      codec: null,
      decoderMode: 'unknown',
      transportMode: 'webusb',
      warnings: [],
    };
    const maxSize = resolutionToMaxSize(currentQuality.resolution);
    const handle = await startWebUsbLiveStream(target.adb, {
      targetFps: Math.max(15, Math.min(120, currentQuality.fps)),
      maxSize,
      bitrateMbps: Math.max(1, Math.min(80, currentQuality.bitrateMbps)),
      hardwareAcceleration: currentQuality.hardwareAcceleration,
      onMetaChange: (meta) => {
        setTelemetry((prev) => ({
          ...prev,
          width: meta.videoWidth || prev.width,
          height: meta.videoHeight || prev.height,
        }));
      },
      onStats: (stats) => {
        liveStatsRef.current = {
          ...liveStatsRef.current,
          measuredBitrateMbps: stats.measuredBitrateMbps,
          decodeQueueSize: stats.decodeQueueSize,
          decodeTimeMs: stats.decodeTimeMs,
          captureFps: stats.captureFps,
          receivedFps: stats.receivedFps,
          displayedFps: stats.displayedFps,
          droppedFrames: stats.droppedFrames,
          pipelineDelayMs: stats.pipelineDelayMs,
          pipelineLogs: stats.pipelineLogs,
          codec: stats.codec,
          decoderMode: stats.decoderMode,
          transportMode: stats.transportMode,
        };
      },
      onWarning: (warningMsg) => {
        const prev = liveStatsRef.current.warnings;
        if (!prev.includes(warningMsg)) {
          liveStatsRef.current.warnings = [...prev.slice(-2), warningMsg];
        }
      },
      onError: (errMsg) => {
        webUsbMirrorHandleRef.current = null;
        setStream(null);
        setActiveDeviceProfile(null);
        setTelemetry((prev) => ({ ...prev, active: false, lastError: errMsg }));
        notify(`USB Mirror stopped: ${errMsg}`, 'error');
      },
    });
    webUsbMirrorHandleRef.current = handle;
    setStream(handle.stream);
    const modeLabel = handle.mode === 'h264-webusb' ? 'WebUSB H.264' : 'WebUSB Fallback';
    setTelemetry((prev) => ({
      ...prev,
      active: true,
      sourceLabel: `${target.name} (${modeLabel})`,
      width: handle.width,
      height: handle.height,
      transportMode: handle.mode === 'h264-webusb' ? 'webusb' : 'frame-fallback',
      captureStartedAt: Date.now(),
      lastError: null,
    }));
    notify(`USB mirroring started (${modeLabel} — ${target.name}).`, 'success');
  }, [webUsbConnection, handleConnectWebUsb, stopRecording, stream, notify]);

  const stopCompanionSession = useCallback(() => {
    if (companionBridgeRef.current) {
      companionBridgeRef.current.close();
      companionBridgeRef.current = null;
    }
    setCompanionSession(null);
    setCompanionPhase('idle');
    setCompanionPhoneInfo(null);
    setActiveDeviceId((curr) => (curr && curr.startsWith('wifi-qr-') ? null : curr));
  }, []);

  const startCompanionSession = useCallback(async () => {
    stopCompanionSession();
    setCompanionPhase('connecting');
    try {
      const res = await authFetch('/api/companion/session', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Unable to create wireless QR room.');
      }
      setCompanionSession({
        code: data.code,
        joinUrl: data.joinUrl,
        qrDataUrl: data.qrDataUrl || null,
        expiresAt: data.expiresAt,
      });

      const bridge = createHostCompanionBridge({
        code: data.code,
        onPhaseChange: (phase) => setCompanionPhase(phase),
        onPhoneJoined: () => {
          notify('Phone connected! Tap "Mirror Phone Screen" on your Android phone.', 'success');
        },
        onDeviceInfo: (info) => {
          setCompanionPhoneInfo(info);
          const devId = `wifi-qr-${data.code}`;
          const label = info.name || 'Wireless Android Phone';
          const newDev: TrustedDevice = {
            id: devId,
            name: label,
            model: label,
            manufacturer: 'Android',
            androidVersion: info.platform || 'Wireless',
            resolution: info.resolution || 'Auto',
            batteryLevel: info.batteryLevel ?? null,
            connectionType: 'wifi',
            endpoint: `Room ${data.code}`,
            lastConnectedAt: new Date().toISOString(),
            trusted: true,
          };
          setTrustedDevices((prev) => {
            const exists = prev.find((d) => d.id === devId);
            if (exists) return prev.map((d) => (d.id === devId ? { ...d, ...newDev } : d));
            return [newDev, ...prev];
          });
          setActiveDeviceId(devId);
        },
        onStream: (remoteStream) => {
          stopRecording();
          if (webUsbMirrorHandleRef.current) {
            webUsbMirrorHandleRef.current.stop();
            webUsbMirrorHandleRef.current = null;
          }
          if (hostAdbMirrorHandleRef.current) {
            hostAdbMirrorHandleRef.current.stop();
            hostAdbMirrorHandleRef.current = null;
          }
          void setHostPhoneAudio(false, null, true);
          setStream((prevStream) => {
            if (prevStream && prevStream !== remoteStream) {
              prevStream.getTracks().forEach((t) => t.stop());
            }
            return remoteStream;
          });
          const trackLabel = remoteStream.getVideoTracks()[0]?.label || 'Wireless Phone Mirror';
          setTelemetry((prev) => ({
            ...prev,
            active: true,
            sourceLabel: trackLabel,
            captureStartedAt: Date.now(),
            lastError: null,
          }));
          setSection('mirror');
          notify('Wireless Android screen stream is now live!', 'success');
        },
        onStreamStopped: () => {
          stopRecording();
          setStream(null);
          notify('Phone stopped wireless screen mirroring.', 'info');
        },
        onPhoneLeft: () => {
          stopRecording();
          setStream(null);
          setActiveDeviceId((curr) => (curr === `wifi-qr-${data.code}` ? null : curr));
        },
        onError: (msg) => {
          notify(msg, 'error');
        },
      });
      companionBridgeRef.current = bridge;
    } catch (err) {
      setCompanionPhase('error');
      notify(err instanceof Error ? err.message : 'Unable to start wireless QR session.', 'error');
    }
  }, [authFetch, notify, stopCompanionSession, stopRecording]);

  useEffect(() => {
    stopCompanionRef.current = stopCompanionSession;
  }, [stopCompanionSession]);

  useEffect(() => {
    return () => {
      companionBridgeRef.current?.close();
      webUsbMirrorHandleRef.current?.stop();
      hostAdbMirrorHandleRef.current?.stop();
      fetch('/api/adb/audio/stop', { method: 'POST', keepalive: true, credentials: 'include' }).catch(() => {});
    };
  }, []);

  const startScreenCapture = useCallback(async () => {
    if (!navigator.mediaDevices?.getDisplayMedia) {
      const msg =
        'Screen capture is unavailable in this window. Connect your Android phone via USB/Wireless ADB to mirror directly inside the app.';
      setTelemetry((prev) => ({ ...prev, lastError: msg }));
      notify(msg, 'error');
      return;
    }
    try {
      const dims = resolutionToConstraints(quality.resolution);
      const captureStream = await navigator.mediaDevices.getDisplayMedia({
        video: {
          ...(dims.width ? { width: { ideal: dims.width } } : {}),
          ...(dims.height ? { height: { ideal: dims.height } } : {}),
          frameRate: { ideal: quality.fps, max: quality.fps },
        },
        audio: audio.source === 'stream',
      });

      const videoTrack = captureStream.getVideoTracks()[0];
      const label = videoTrack?.label || 'Live Display Stream';
      videoTrack?.addEventListener('ended', () => {
        stopRecording();
        setStream(null);
      });

      if (hostAdbMirrorHandleRef.current) {
        hostAdbMirrorHandleRef.current.stop();
        hostAdbMirrorHandleRef.current = null;
      }
      if (adbAudioActive) {
        void setHostPhoneAudio(false, null, true);
      }
      if (webUsbMirrorHandleRef.current) {
        webUsbMirrorHandleRef.current.stop();
        webUsbMirrorHandleRef.current = null;
      }
      setStream(captureStream);
      setTelemetry((prev) => ({
        ...prev,
        active: true,
        sourceLabel: label,
        captureStartedAt: Date.now(),
        lastError: null,
      }));
      notify(`Mirroring started (${label}).`, 'success');
    } catch (err) {
      if (err instanceof DOMException && err.name === 'NotAllowedError') {
        notify('Screen capture permission was cancelled.', 'info');
        return;
      }
      const isNotSupported =
        (err instanceof DOMException && err.name === 'NotSupportedError') ||
        (err instanceof Error && /not supported/i.test(err.message));
      const message = isNotSupported
        ? 'Direct desktop capture is unavailable in this older app build. Update Exclusive Mirror Pro or connect your phone via ADB to mirror directly inside the app.'
        : err instanceof Error
          ? err.message
          : 'Unable to start screen capture.';
      setTelemetry((prev) => ({ ...prev, lastError: message }));
      notify(message, 'error');
    }
  }, [quality.resolution, quality.fps, audio.source, stopRecording, notify]);

  const startHostAdbMirror = useCallback(
    async (serial: string) => {
      const sessionId = ++mirrorSessionIdRef.current;
      stopRecording();
      if (webUsbMirrorHandleRef.current) {
        webUsbMirrorHandleRef.current.stop();
        webUsbMirrorHandleRef.current = null;
      }
      if (hostAdbMirrorHandleRef.current) {
        hostAdbMirrorHandleRef.current.stop();
        hostAdbMirrorHandleRef.current = null;
      }
      if (stream) {
        stream.getTracks().forEach((t) => t.stop());
      }
      liveStatsRef.current = {
        measuredBitrateMbps: null,
        decodeQueueSize: null,
        decodeTimeMs: null,
        captureFps: 0,
        receivedFps: 0,
        displayedFps: 0,
        droppedFrames: 0,
        pipelineDelayMs: null,
        pipelineLogs: [],
        codec: null,
        decoderMode: 'unknown',
        transportMode: null,
        warnings: [],
      };
      activeHostAdbSerialRef.current = serial;
      setActiveDeviceProfile(null);
      setTelemetry((prev) => ({
        ...prev,
        lastError: null,
        measuredBitrateMbps: null,
        decodeQueueSize: null,
        captureFps: 0,
        receivedFps: 0,
        displayedFps: 0,
        pipelineDelayMs: null,
        pipelineLogs: [],
        warnings: [],
      }));
      notify('Starting live Android screen mirror via ADB...', 'info');
      try {
        const currentQuality = qualityRef.current;
        const maxSize = resolutionToMaxSize(currentQuality.resolution);
        const handle = await startHostAdbLiveStream({
          serial,
          authFetch,
          targetFps: Math.max(15, Math.min(120, currentQuality.fps)),
          maxSize,
          bitrateMbps: Math.max(1, Math.min(80, currentQuality.bitrateMbps)),
          lowLatencyMode: currentQuality.lowLatencyMode,
          hardwareAcceleration: currentQuality.hardwareAcceleration,
          onMetaChange: (meta) => {
            if (mirrorSessionIdRef.current !== sessionId) return;
            adbDeviceSizeRef.current = {
              width: meta.deviceWidth,
              height: meta.deviceHeight,
            };
            setTelemetry((prev) => ({
              ...prev,
              width: meta.videoWidth || meta.deviceWidth || prev.width,
              height: meta.videoHeight || meta.deviceHeight || prev.height,
            }));
          },
          onProfile: (profile) => {
            if (mirrorSessionIdRef.current !== sessionId) return;
            setActiveDeviceProfile(profile);
            // If Auto Mode is active, gently tune resolution/bitrate to match detected phone hardware
            if (qualityRef.current.performanceProfile === 'auto') {
              const transport = serial.includes(':') ? 'wireless-adb' : 'usb';
              const rec = computeRecommendedSettings(
                'auto',
                profile,
                capabilitiesRef.current,
                transport
              );
              const nextMax = resolutionToMaxSize(
                rec.resolution || '1080p',
                Math.max(profile.nativeWidth, profile.nativeHeight)
              );
              const nextBr = rec.bitrateMbps || 14;
              const nextFps = rec.fps || 60;
              setQuality((prev) => ({
                ...prev,
                ...rec,
                performanceProfile: 'auto',
              }));
              hostAdbMirrorHandleRef.current?.reconfigure({
                maxSize: nextMax,
                bitrateMbps: nextBr,
                targetFps: nextFps,
              });
            }
          },
          onStats: (stats) => {
            if (mirrorSessionIdRef.current !== sessionId) return;
            liveStatsRef.current = {
              ...liveStatsRef.current,
              measuredBitrateMbps: stats.measuredBitrateMbps,
              decodeQueueSize: stats.decodeQueueSize,
              decodeTimeMs: stats.decodeTimeMs ?? liveStatsRef.current.decodeTimeMs,
              captureFps: stats.captureFps,
              receivedFps: stats.receivedFps,
              displayedFps: stats.displayedFps,
              droppedFrames: stats.droppedFrames,
              pipelineDelayMs: stats.pipelineDelayMs,
              pipelineLogs: stats.pipelineLogs,
              codec: stats.codec,
              decoderMode: stats.decoderMode,
              transportMode: stats.transportMode,
            };
          },
          onWarning: (warningMsg) => {
            if (mirrorSessionIdRef.current !== sessionId) return;
            const prev = liveStatsRef.current.warnings;
            if (!prev.includes(warningMsg)) {
              liveStatsRef.current.warnings = [...prev.slice(-2), warningMsg];
            }
          },
          onError: (msg) => {
            if (mirrorSessionIdRef.current !== sessionId) return;
            activeHostAdbSerialRef.current = null;
            hostAdbMirrorHandleRef.current = null;
            void setHostPhoneAudio(false, null, true);
            setStream(null);
            setActiveDeviceProfile(null);
            setTelemetry((prev) => ({ ...prev, active: false, lastError: msg }));
            notify(`Mirror stopped: ${msg}`, 'error');
          },
        });
        if (mirrorSessionIdRef.current !== sessionId) {
          handle.stop();
          return;
        }
        hostAdbMirrorHandleRef.current = handle;
        adbDeviceSizeRef.current = {
          width: handle.deviceWidth,
          height: handle.deviceHeight,
        };
        liveStatsRef.current.transportMode = handle.mode;
        setStream(handle.stream);
        const modeTag = handle.mode === 'h264-ws' ? 'In-App H.264' : 'In-App ADB';
        const label = activeDevice?.name ? `${activeDevice.name} (${modeTag})` : `${serial} (${modeTag})`;
        setTelemetry((prev) => ({
          ...prev,
          active: true,
          sourceLabel: label,
          width: handle.width,
          height: handle.height,
          transportMode: handle.mode,
          captureStartedAt: Date.now(),
          lastError: null,
        }));
        if (!audioMutedRef.current) {
          void setHostPhoneAudio(true, serial, true);
        }
        notify(`Live mirroring started (${label}).`, 'success');
      } catch (err) {
        if (mirrorSessionIdRef.current !== sessionId) return;
        const msg =
          err instanceof Error
            ? err.message
            : 'Unable to read frames from your Android device over ADB. Unlock the phone and confirm USB Debugging is authorized.';
        setTelemetry((prev) => ({ ...prev, lastError: msg }));
        notify(msg, 'error');
      }
    },
    [authFetch, stream, stopRecording, activeDevice?.name, setHostPhoneAudio, notify]
  );

  // Live quality reconfiguration without disconnecting active mirror sessions
  const liveReconfigTimerRef = useRef<number | null>(null);
  useEffect(() => {
    if (!stream) return;
    if (liveReconfigTimerRef.current) {
      window.clearTimeout(liveReconfigTimerRef.current);
    }
    liveReconfigTimerRef.current = window.setTimeout(() => {
      const nativeLong = activeDeviceProfile
        ? Math.max(activeDeviceProfile.nativeWidth, activeDeviceProfile.nativeHeight)
        : 1920;
      const maxSize = resolutionToMaxSize(quality.resolution, nativeLong);
      if (hostAdbMirrorHandleRef.current) {
        hostAdbMirrorHandleRef.current.reconfigure({
          maxSize,
          bitrateMbps: Math.max(1, Math.min(80, quality.bitrateMbps)),
          targetFps: Math.max(15, Math.min(120, quality.fps)),
        });
      }
      if (webUsbMirrorHandleRef.current) {
        webUsbMirrorHandleRef.current.reconfigure({
          maxSize,
          bitrateMbps: Math.max(1, Math.min(80, quality.bitrateMbps)),
          targetFps: Math.max(15, Math.min(120, quality.fps)),
        });
      }
      if (companionBridgeRef.current) {
        void companionBridgeRef.current.setTargetBitrateMbps(
          Math.max(1, Math.min(80, quality.bitrateMbps))
        );
      }
    }, 180);
    return () => {
      if (liveReconfigTimerRef.current) {
        window.clearTimeout(liveReconfigTimerRef.current);
      }
    };
  }, [stream, quality.resolution, quality.fps, quality.bitrateMbps, activeDeviceProfile]);

  const handleResetQuality = useCallback(() => {
    const transport = activeDevice?.connectionType || 'usb';
    if (activeDeviceProfile) {
      const rec = computeRecommendedSettings('auto', activeDeviceProfile, capabilitiesRef.current, transport);
      setQuality({
        ...DEFAULT_QUALITY,
        ...rec,
        performanceProfile: 'auto',
        qualityPreset: 'high',
        displayScaleMode: 'fit',
      });
      notify('Quality reset to recommended settings for this phone.', 'info');
    } else {
      setQuality(DEFAULT_QUALITY);
      notify('Quality reset to default settings.', 'info');
    }
  }, [activeDevice?.connectionType, activeDeviceProfile, notify]);

  const startMirror = useCallback(async () => {
    // Prefer Host ADB H.264 stream first (fastest hardware codec pipeline);
    // fall back to WebUSB H.264 when only browser USB permission is active.
    if (activeAdbSerial) {
      await startHostAdbMirror(activeAdbSerial);
      return;
    }
    if (webUsbConnection) {
      try {
        await handleStartWebUsbMirror();
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'USB ADB mirroring failed.';
        setTelemetry((prev) => ({ ...prev, lastError: msg }));
        notify(msg, 'error');
      }
      return;
    }
    await startScreenCapture();
  }, [activeAdbSerial, webUsbConnection, startHostAdbMirror, handleStartWebUsbMirror, startScreenCapture, notify]);

  const toggleRecord = useCallback(async () => {
    if (isRecording) {
      stopRecording();
      return;
    }
    if (!stream) {
      notify('Start live mirroring before recording.', 'info');
      return;
    }
    try {
      const tracks: MediaStreamTrack[] = [...stream.getVideoTracks()];
      if (audio.source === 'stream') {
        tracks.push(...stream.getAudioTracks());
      } else if (audio.source === 'microphone' && navigator.mediaDevices?.getUserMedia) {
        try {
          const mic = await navigator.mediaDevices.getUserMedia({ audio: true });
          micStreamRef.current = mic;
          tracks.push(...mic.getAudioTracks());
        } catch {
          notify('Microphone access denied; recording video only.', 'info');
        }
      }

      const mixed = new MediaStream(tracks);
      const chosen = chooseRecordingMimeType(preferences.recordingFormat, quality.codec);
      const recorder = new MediaRecorder(mixed, {
        mimeType: chosen.mimeType,
        videoBitsPerSecond: quality.bitrateMbps * 1_000_000,
      });

      recordChunksRef.current = [];
      let totalBytes = 0;
      recordStartRef.current = Date.now();
      setRecordingDuration(0);
      setRecordingBytes(0);

      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          recordChunksRef.current.push(event.data);
          totalBytes += event.data.size;
          setRecordingBytes(totalBytes);
        }
      };

      recorder.onstop = () => {
        const blob = new Blob(recordChunksRef.current, { type: chosen.mimeType });
        const url = URL.createObjectURL(blob);
        const duration = Math.max(1, Math.round((Date.now() - recordStartRef.current) / 1000));
        const recItem: CapturedRecording = {
          id: `rec-${Date.now()}`,
          name: `exclusive-mirror-${new Date().toISOString().replace(/[:.]/g, '-')}.${chosen.ext}`,
          url,
          sizeBytes: blob.size,
          durationSec: duration,
          codec: chosen.label,
          resolution: telemetry.width ? `${telemetry.width}×${telemetry.height}` : quality.resolution,
          fps: telemetry.currentFps || quality.fps,
          createdAt: new Date().toISOString(),
          kind: 'video',
        };
        setRecordings((prev) => [recItem, ...prev]);
        notify('Recording saved to Session Captures.', 'success');
      };

      recorder.start(1000);
      mediaRecorderRef.current = recorder;
      setIsRecording(true);
      setIsPaused(false);
      recordTimerRef.current = window.setInterval(() => {
        setRecordingDuration((d) => d + 1);
      }, 1000);
      notify(`Recording started (${chosen.label}).`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to start MediaRecorder.', 'error');
    }
  }, [isRecording, stopRecording, stream, audio.source, preferences.recordingFormat, quality.codec, quality.bitrateMbps, quality.resolution, quality.fps, telemetry.width, telemetry.height, telemetry.currentFps, notify]);

  const togglePauseRecord = useCallback(() => {
    const rec = mediaRecorderRef.current;
    if (!rec) return;
    if (rec.state === 'recording') {
      rec.pause();
      setIsPaused(true);
      if (recordTimerRef.current) {
        window.clearInterval(recordTimerRef.current);
        recordTimerRef.current = null;
      }
    } else if (rec.state === 'paused') {
      rec.resume();
      setIsPaused(false);
      recordTimerRef.current = window.setInterval(() => {
        setRecordingDuration((d) => d + 1);
      }, 1000);
    }
  }, []);

  const captureScreenshot = useCallback(async () => {
    const video = videoRef.current;
    if (video && stream && video.videoWidth > 0) {
      const canvas = document.createElement('canvas');
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      canvas.toBlob((blob) => {
        if (!blob) return;
        const url = URL.createObjectURL(blob);
        const item: CapturedRecording = {
          id: `shot-${Date.now()}`,
          name: `exclusive-mirror-shot-${Date.now()}.png`,
          url,
          sizeBytes: blob.size,
          durationSec: 0,
          codec: 'PNG',
          resolution: `${canvas.width}×${canvas.height}`,
          fps: 0,
          createdAt: new Date().toISOString(),
          kind: 'screenshot',
        };
        setRecordings((prev) => [item, ...prev]);
        notify(`Captured ${canvas.width}×${canvas.height} screenshot.`, 'success');
      }, 'image/png');
      return;
    }

    if (webUsbConnection?.adb) {
      try {
        const blob = await captureWebUsbScreenshot(webUsbConnection.adb);
        const url = URL.createObjectURL(blob);
        setRecordings((prev) => [
          {
            id: `shot-${Date.now()}`,
            name: `exclusive-mirror-usb-${Date.now()}.png`,
            url,
            sizeBytes: blob.size,
            durationSec: 0,
            codec: 'PNG (USB ADB)',
            resolution: webUsbConnection.resolution || 'Device native',
            fps: 0,
            createdAt: new Date().toISOString(),
            kind: 'screenshot',
          },
          ...prev,
        ]);
        notify(`Captured screenshot from ${webUsbConnection.name} via USB ADB.`, 'success');
      } catch (err) {
        notify(err instanceof Error ? err.message : 'USB ADB screenshot failed.', 'error');
      }
      return;
    }

    if (activeAdbSerial) {
      try {
        const res = await authFetch(`/api/adb/screenshot?serial=${encodeURIComponent(activeAdbSerial)}`);
        if (!res.ok) throw new Error('ADB screenshot failed');
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        setRecordings((prev) => [
          {
            id: `shot-${Date.now()}`,
            name: `exclusive-mirror-adb-${Date.now()}.png`,
            url,
            sizeBytes: blob.size,
            durationSec: 0,
            codec: 'PNG (ADB)',
            resolution: 'Device native',
            fps: 0,
            createdAt: new Date().toISOString(),
            kind: 'screenshot',
          },
          ...prev,
        ]);
        notify('Captured screenshot directly via ADB.', 'success');
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Screenshot failed.', 'error');
      }
      return;
    }

    notify('Start live mirroring or connect a USB ADB device to take a screenshot.', 'info');
  }, [stream, webUsbConnection, activeAdbSerial, authFetch, notify]);

  const sendAdbInput = useCallback(
    async (payload: Record<string, unknown>, quiet = false) => {
      if (webUsbConnection?.adb) {
        try {
          await sendWebUsbInput(webUsbConnection.adb, payload);
        } catch (err) {
          if (!quiet) {
            notify(err instanceof Error ? err.message : 'USB input command failed.', 'error');
          }
        }
        return;
      }

      if (!webUsbConnection?.adb && hostAdbMirrorHandleRef.current?.sendInput(payload)) {
        return;
      }

      if (!activeAdbSerial) {
        if (!quiet) notify('Connect your phone via In-App USB ADB to send hardware controls.', 'info');
        return;
      }
      try {
        const res = await authFetch('/api/adb/input', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ serial: activeAdbSerial, ...payload }),
        });
        const data = await res.json();
        if (!res.ok && !quiet) notify(data.error || 'Input dispatch failed.', 'error');
      } catch {
        if (!quiet) notify('Unable to dispatch ADB input.', 'error');
      }
    },
    [webUsbConnection, activeAdbSerial, authFetch, notify]
  );

  const toggleDesktopTouch = useCallback(() => {
    setDesktopTouchEnabled((prev) => {
      const next = !prev;
      notify(
        next ? 'Desktop touch control is ON.' : 'Desktop touch control is OFF (view-only).',
        'info'
      );
      return next;
    });
  }, [notify]);

  const togglePhoneAudio = useCallback(async () => {
    const isAdbVideoOnly = Boolean(
      stream && activeAdbSerial && !webUsbConnection && stream.getAudioTracks().length === 0
    );
    const currentlyOn = isAdbVideoOnly ? adbAudioActiveRef.current : !audio.muted;
    const nextEnabled = !currentlyOn;
    setAudio((prev) => ({ ...prev, muted: !nextEnabled }));
    if (activeAdbSerial && !webUsbConnection) {
      const ok = await setHostPhoneAudio(nextEnabled, activeAdbSerial, false);
      if (ok && nextEnabled) {
        notify('Phone sound is now playing on your desktop.', 'success');
      } else if (!nextEnabled) {
        notify('Phone sound muted on desktop.', 'info');
      } else {
        setAudio((prev) => ({ ...prev, muted: true }));
      }
    } else {
      notify(nextEnabled ? 'Desktop sound output ON.' : 'Desktop sound output OFF.', 'info');
    }
  }, [stream, audio.muted, activeAdbSerial, webUsbConnection, setHostPhoneAudio, notify]);

  const handleStageTap = useCallback(
    (nx: number, ny: number) => {
      if (!desktopTouchEnabled) return;
      const targetW = hostAdbMirrorHandleRef.current
        ? adbDeviceSizeRef.current.width
        : telemetry.width || 1080;
      const targetH = hostAdbMirrorHandleRef.current
        ? adbDeviceSizeRef.current.height
        : telemetry.height || 2400;
      sendAdbInput({ type: 'tap', x: Math.round(nx * targetW), y: Math.round(ny * targetH) }, true);
    },
    [desktopTouchEnabled, sendAdbInput, telemetry.width, telemetry.height]
  );

  const handleStageSwipe = useCallback(
    (x1: number, y1: number, x2: number, y2: number) => {
      if (!desktopTouchEnabled) return;
      const targetW = hostAdbMirrorHandleRef.current
        ? adbDeviceSizeRef.current.width
        : telemetry.width || 1080;
      const targetH = hostAdbMirrorHandleRef.current
        ? adbDeviceSizeRef.current.height
        : telemetry.height || 2400;
      sendAdbInput(
        {
          type: 'swipe',
          x1: Math.round(x1 * targetW),
          y1: Math.round(y1 * targetH),
          x2: Math.round(x2 * targetW),
          y2: Math.round(y2 * targetH),
          duration: 180,
        },
        true
      );
    },
    [desktopTouchEnabled, sendAdbInput, telemetry.width, telemetry.height]
  );

  const handleClipboardSync = useCallback(async () => {
    if (!navigator.clipboard?.readText) {
      notify('Clipboard API unavailable in this browser context.', 'error');
      return;
    }
    try {
      const text = await navigator.clipboard.readText();
      if (!text.trim()) {
        notify('Clipboard is currently empty.', 'info');
        return;
      }
      if (webUsbConnection?.adb || activeAdbSerial) {
        await sendAdbInput({ type: 'text', text: text.trim().slice(0, 120) });
        notify('Synced clipboard text to connected Android device.', 'success');
      } else {
        notify('Clipboard text read. Connect USB ADB to push directly to Android.', 'info');
      }
    } catch {
      notify('Clipboard permission denied.', 'error');
    }
  }, [webUsbConnection, activeAdbSerial, sendAdbInput, notify]);

  const uploadFiles = useCallback(
    (fileList: FileList | File[], direction: 'pc-to-android' | 'android-to-pc', pushAdb: boolean) => {
      const items = Array.from(fileList);
      items.forEach((file) => {
        const id = `up-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const entry: ActiveUploadItem = {
          id,
          name: file.name,
          size: file.size,
          progress: 0,
          speedMbps: 0,
          status: 'uploading',
          direction,
          file,
        };
        setActiveUploads((prev) => [entry, ...prev]);

        const xhr = new XMLHttpRequest();
        uploadXhrMapRef.current.set(id, xhr);
        const startTime = performance.now();

        xhr.upload.onprogress = (ev) => {
          if (!ev.lengthComputable) return;
          const pct = Math.round((ev.loaded / ev.total) * 100);
          const sec = Math.max(0.05, (performance.now() - startTime) / 1000);
          const speed = ev.loaded / (1024 * 1024) / sec;
          setActiveUploads((prev) =>
            prev.map((u) => (u.id === id ? { ...u, progress: pct, speedMbps: speed } : u))
          );
        };

        xhr.onload = () => {
          uploadXhrMapRef.current.delete(id);
          if (xhr.status >= 200 && xhr.status < 300) {
            setActiveUploads((prev) => prev.filter((u) => u.id !== id));
            refreshTransfers();
            notify(`Uploaded ${file.name}.`, 'success');
          } else {
            setActiveUploads((prev) =>
              prev.map((u) => (u.id === id ? { ...u, status: 'error', error: 'Upload rejected' } : u))
            );
          }
        };

        xhr.onerror = () => {
          uploadXhrMapRef.current.delete(id);
          setActiveUploads((prev) =>
            prev.map((u) => (u.id === id ? { ...u, status: 'error', error: 'Network error' } : u))
          );
        };

        xhr.onabort = () => {
          uploadXhrMapRef.current.delete(id);
          setActiveUploads((prev) =>
            prev.map((u) => (u.id === id ? { ...u, status: 'cancelled' } : u))
          );
        };

        const form = new FormData();
        form.append('file', file);
        form.append('direction', direction);
        if (pushAdb && activeAdbSerial) {
          form.append('serial', activeAdbSerial);
        }

        xhr.open('POST', '/api/transfers/upload');
        xhr.withCredentials = true;
        if (authTokenRef.current) {
          xhr.setRequestHeader('Authorization', `Bearer ${authTokenRef.current}`);
        }
        xhr.send(form);
      });
    },
    [activeAdbSerial, refreshTransfers, notify]
  );

  const cancelUpload = useCallback((id: string) => {
    const xhr = uploadXhrMapRef.current.get(id);
    if (xhr) xhr.abort();
  }, []);

  const retryUpload = useCallback(
    (item: ActiveUploadItem) => {
      setActiveUploads((prev) => prev.filter((u) => u.id !== item.id));
      uploadFiles([item.file], item.direction, Boolean(activeAdbSerial));
    },
    [uploadFiles, activeAdbSerial]
  );

  const deleteTransferFile = useCallback(
    async (id: string) => {
      try {
        const res = await authFetch(`/api/transfers/${encodeURIComponent(id)}`, { method: 'DELETE' });
        if (!res.ok) throw new Error('Delete failed');
        setTransferFiles((prev) => prev.filter((f) => f.id !== id));
        notify('Removed staged file.', 'info');
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Unable to delete file.', 'error');
      }
    },
    [authFetch, notify]
  );

  const activeNav = NAV_ITEMS.find((i) => i.id === section) || NAV_ITEMS[0];

  const handleStageDrop = useCallback(
    (files: FileList) => {
      uploadFiles(files, 'pc-to-android', Boolean(activeAdbSerial));
      setSection('transfer');
    },
    [uploadFiles, activeAdbSerial]
  );

  const renderView = () => {
    switch (section) {
      case 'dashboard':
        return (
          <DashboardView
            stream={stream}
            videoRef={videoRef}
            telemetry={telemetry}
            systemStatus={systemStatus}
            activeDevice={activeDevice}
            quality={quality}
            audio={audio}
            isRecording={isRecording}
            isPaused={isPaused}
            recordingDuration={recordingDuration}
            adbDevicesCount={adbDevices.length}
            transferCount={transferFiles.length}
            onStartMirror={startMirror}
            onStopMirror={stopMirror}
            onScreenshot={captureScreenshot}
            onToggleRecord={toggleRecord}
            onTogglePauseRecord={togglePauseRecord}
            onNavigate={setSection}
            onRefreshSystem={refreshSystemStatus}
            onFileDrop={handleStageDrop}
            onStageTap={handleStageTap}
            onStageSwipe={handleStageSwipe}
            desktopTouchEnabled={desktopTouchEnabled}
            onToggleDesktopTouch={toggleDesktopTouch}
            phoneAudioActive={adbAudioActive}
            onTogglePhoneAudio={togglePhoneAudio}
            onToggleFillScreen={() =>
              setQuality((q) => ({ ...q, preserveAspectRatio: !q.preserveAspectRatio }))
            }
          />
        );
      case 'connect':
        return (
          <ConnectView
            systemStatus={systemStatus}
            adbDevices={adbDevices}
            capabilities={capabilities}
            trustedDevices={trustedDevices}
            activeDeviceId={activeDeviceId}
            autoReconnect={preferences.autoReconnect}
            quality={quality}
            onToggleAutoReconnect={(next) =>
              setPreferences((p) => ({ ...p, autoReconnect: next }))
            }
            onRefreshAdb={refreshAdbDevices}
            onSelectActiveDevice={setActiveDeviceId}
            onRenameDevice={(id, name) =>
              setTrustedDevices((prev) =>
                prev.map((d) => (d.id === id ? { ...d, name } : d))
              )
            }
            onRemoveDevice={(id) => {
              setTrustedDevices((prev) => prev.filter((d) => d.id !== id));
              if (activeDeviceId === id) setActiveDeviceId(null);
            }}
            onAddTrustedDevice={(device) => {
              setTrustedDevices((prev) => {
                const exists = prev.find((d) => d.id === device.id);
                if (exists) {
                  return prev.map((d) =>
                    d.id === device.id ? { ...d, lastConnectedAt: device.lastConnectedAt } : d
                  );
                }
                return [device, ...prev];
              });
              setActiveDeviceId(device.id);
            }}
            onNotify={notify}
            authFetch={authFetch}
            onUpgradeRequired={setUpgradePrompt}
            webUsbConnection={webUsbConnection}
            isStreamActive={Boolean(stream)}
            onConnectWebUsb={handleConnectWebUsb}
            onDisconnectWebUsb={handleDisconnectWebUsb}
            onStartWebUsbMirror={handleStartWebUsbMirror}
            onStartHostAdbMirror={startHostAdbMirror}
            onCaptureScreenshot={captureScreenshot}
            onOpenMirrorView={() => setSection('mirror')}
            companionSession={companionSession}
            companionPhase={companionPhase}
            companionPhoneInfo={companionPhoneInfo}
            onStartCompanionSession={startCompanionSession}
            onStopCompanionSession={stopCompanionSession}
          />
        );
      case 'mirror':
        return (
          <MirrorView
            stream={stream}
            videoRef={videoRef}
            telemetry={telemetry}
            systemStatus={systemStatus}
            capabilities={capabilities}
            activeDevice={activeDevice}
            quality={quality}
            audio={audio}
            isRecording={isRecording}
            isPaused={isPaused}
            recordingDuration={recordingDuration}
            onChangeQuality={(patch) => setQuality((q) => ({ ...q, ...patch }))}
            onChangeAudio={(patch) => setAudio((a) => ({ ...a, ...patch }))}
            onStartMirror={startMirror}
            onStartScreenCapture={startScreenCapture}
            onOpenConnect={() => setSection('connect')}
            hasConnectedPhone={Boolean(webUsbConnection || activeAdbSerial)}
            onStopMirror={stopMirror}
            onScreenshot={captureScreenshot}
            onToggleRecord={toggleRecord}
            onTogglePauseRecord={togglePauseRecord}
            onHardwareKey={(key) => sendAdbInput({ type: 'keyevent', key })}
            onSendText={(text) => sendAdbInput({ type: 'text', text })}
            onClipboardSync={handleClipboardSync}
            onFileDrop={handleStageDrop}
            onStageTap={handleStageTap}
            onStageSwipe={handleStageSwipe}
            desktopTouchEnabled={desktopTouchEnabled}
            onToggleDesktopTouch={toggleDesktopTouch}
            phoneAudioActive={adbAudioActive}
            onTogglePhoneAudio={togglePhoneAudio}
            effectivePlan={effectivePlan}
            onUpgradeRequired={setUpgradePrompt}
            deviceProfile={activeDeviceProfile}
            webrtcMetrics={webrtcStats}
            activeTransport={
              activeAdbSerial?.includes(':')
                ? 'wireless-adb'
                : companionBridgeRef.current
                  ? 'wifi'
                  : activeDevice?.connectionType || 'usb'
            }
            onResetQuality={handleResetQuality}
          />
        );
      case 'live-studio':
        return (
          <LiveStudioView
            stream={stream}
            telemetry={telemetry}
            systemStatus={systemStatus}
            capabilities={capabilities}
            isRecording={isRecording}
            recordingDuration={recordingDuration}
            recordingBytes={recordingBytes}
            recordings={recordings}
            onStartMirror={startMirror}
            onToggleRecord={toggleRecord}
            onDeleteRecording={(id) =>
              setRecordings((prev) => {
                const target = prev.find((r) => r.id === id);
                if (target) URL.revokeObjectURL(target.url);
                return prev.filter((r) => r.id !== id);
              })
            }
            onNotify={notify}
            authFetch={authFetch}
            authUser={authUser}
            onUserUpdated={setAuthUser}
            onRefreshUser={refreshAuthUser}
            effectivePlan={effectivePlan}
            onUpgradeRequired={setUpgradePrompt}
          />
        );
      case 'recording':
        return (
          <RecordingView
            stream={stream}
            telemetry={telemetry}
            quality={quality}
            audio={audio}
            preferences={preferences}
            isRecording={isRecording}
            isPaused={isPaused}
            recordingDuration={recordingDuration}
            recordingBytes={recordingBytes}
            recordings={recordings}
            onChangeQuality={(patch) => setQuality((q) => ({ ...q, ...patch }))}
            onChangeAudio={(patch) => setAudio((a) => ({ ...a, ...patch }))}
            onChangePreferences={(patch) => setPreferences((p) => ({ ...p, ...patch }))}
            onStartMirror={startMirror}
            onToggleRecord={toggleRecord}
            onTogglePauseRecord={togglePauseRecord}
            onScreenshot={captureScreenshot}
            onDeleteRecording={(id) =>
              setRecordings((prev) => {
                const target = prev.find((r) => r.id === id);
                if (target) URL.revokeObjectURL(target.url);
                return prev.filter((r) => r.id !== id);
              })
            }
          />
        );
      case 'transfer':
        return (
          <TransferView
            files={transferFiles}
            activeUploads={activeUploads}
            activeAdbSerial={activeAdbSerial}
            onUploadFiles={uploadFiles}
            onCancelUpload={cancelUpload}
            onRetryUpload={retryUpload}
            onDeleteFile={deleteTransferFile}
            onRefresh={refreshTransfers}
          />
        );
      case 'download':
        return (
          <DownloadCenterView
            installedVersion={installedVersion}
            onNotify={notify}
            onInstallPwa={handleInstallApp}
          />
        );
      case 'settings':
        return (
          <SettingsView
            preferences={preferences}
            quality={quality}
            authUser={authUser!}
            authFetch={authFetch}
            onLogout={handleLogout}
            onMetaUpdated={setAuthMeta}
            onChangePreferences={(patch) => setPreferences((p) => ({ ...p, ...patch }))}
            onChangeQuality={(patch) => setQuality((q) => ({ ...q, ...patch }))}
            onOpenWizard={() => setWizardOpen(true)}
            onOpenUpdatesModal={(tab = 'overview') => {
              setUpdateModalTab(tab);
              setUpdateModalOpen(true);
            }}
            onOpenWhatsNew={() => {
              setWhatsNewMode('manual');
              setWhatsNewPrevVersion(null);
              setWhatsNewOpen(true);
            }}
            onResetDefaults={() => {
              setPreferences(DEFAULT_PREFERENCES);
              setQuality(DEFAULT_QUALITY);
              setAudio(DEFAULT_AUDIO);
              notify('Settings restored to defaults.', 'info');
            }}
            onNotify={notify}
          />
        );
      case 'profile':
        return (
          <ProfileView
            authUser={authUser!}
            effectivePlan={effectivePlan}
            subscription={subscription}
            authFetch={authFetch}
            onUserUpdated={setAuthUser}
            onUpgradeRequired={setUpgradePrompt}
            onNavigateSubscription={() => setSection('subscription')}
            onLogoutAll={handleLogoutAll}
            onNotify={notify}
          />
        );
      case 'subscription':
        return (
          <SubscriptionView
            authFetch={authFetch}
            preselectedPlan={preselectedPlan}
            onSubscriptionChanged={refreshSubscription}
            onNotify={notify}
          />
        );
      case 'admin':
        return authUser?.role === 'admin' ? (
          <AdminConsoleView
            authFetch={authFetch}
            onNotify={notify}
            onPolicyUpdated={refreshAuthMeta}
          />
        ) : (
          <div className="rounded-xl bg-[#081322]/90 p-8 panel-border text-sm text-[#93B4D3]">
            Administrator access is required to view this console.
          </div>
        );
      case 'about':
        return (
          <AboutView
            systemStatus={systemStatus}
            capabilities={capabilities}
            onCheckUpdates={() => {
              setUpdateModalTab('overview');
              setUpdateModalOpen(true);
            }}
          />
        );
    }
  };

  const sidebarContent = (
    <div className="flex h-full flex-col bg-[#060F1E]/95 backdrop-blur-xl border-r border-sky-200/10">
      <div className="flex items-center gap-3 px-5 py-5 border-b border-sky-200/10">
        <div className="h-9 w-9 rounded-xl overflow-hidden bg-[#040914] border border-sky-300/25 shadow-[0_6px_18px_rgba(2,132,199,0.28)] shrink-0 flex items-center justify-center">
          {!emblemFailed ? (
            <img
              src={emblemImg}
              alt="Exclusive Mirror"
              referrerPolicy="no-referrer"
              onError={() => setEmblemFailed(true)}
              className="h-full w-full object-cover"
            />
          ) : (
            <MonitorPlay className="h-5 w-5 text-[#38BDF8]" />
          )}
        </div>
        <div className="min-w-0">
          <span className="block font-display text-base font-semibold tracking-tight text-white whitespace-nowrap">
            Exclusive Mirror
          </span>
          <span className="block text-[10px] font-medium uppercase tracking-[0.14em] text-sky-300/70">
            Pro Studio
          </span>
        </div>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
        {NAV_ITEMS.filter((item) => !item.adminOnly || authUser?.role === 'admin').map((item) => {
          const active = section === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setSection(item.id);
                setMobileMenuOpen(false);
              }}
              className={`w-full flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium transition-all whitespace-nowrap ${
                active
                  ? 'bg-gradient-to-r from-[#0C2D52] via-[#0B334E] to-[#0A313D] text-white accent-focus-border shadow-[0_4px_16px_rgba(2,132,199,0.18)]'
                  : 'text-[#93B0CE] hover:text-white hover:bg-sky-400/[0.07]'
              }`}
            >
              <span className={active ? 'text-[#38BDF8]' : 'text-[#5C7A99]'}>{item.icon}</span>
              {item.label}
            </button>
          );
        })}
      </nav>

      <div className="px-4 py-3.5 border-t border-sky-200/10 text-xs space-y-2.5 bg-[#050C18]/60">
        <button
          type="button"
          onClick={() => {
            setUpdateModalTab('overview');
            setUpdateModalOpen(true);
            setMobileMenuOpen(false);
          }}
          className="w-full inline-flex items-center justify-between gap-2 rounded-xl bg-[#0D1E35] px-3 py-2 text-xs font-medium text-[#CBE4FA] panel-border hover:bg-[#132B4A] hover:text-white transition-colors cursor-pointer"
        >
          <span className="inline-flex items-center gap-2">
            <RefreshCw className="h-3.5 w-3.5 text-[#38BDF8]" />
            Check for Updates
          </span>
          {availableUpdateVersion && (
            <span className="h-2 w-2 rounded-full bg-[#34D399] shadow-[0_0_8px_rgba(52,211,153,0.7)]" title={`v${availableUpdateVersion} available`} />
          )}
        </button>
        <div className="px-1 space-y-0.5">
          <p className="text-[#93B4D3] truncate">
            {activeDevice ? activeDevice.name : stream ? 'Live Capture Active' : 'No Device Selected'}
          </p>
          <p className="font-mono text-[11px] tabular-nums text-[#5E7C99]">
            {stream ? `${telemetry.width}×${telemetry.height} · ${telemetry.currentFps} FPS` : `${quality.resolution} · ${quality.fps} FPS target`}
          </p>
        </div>
      </div>
    </div>
  );

  if (publicWatchToken) {
    return <PublicWatchView token={publicWatchToken} />;
  }

  if (companionCode) {
    return <MobileCompanionView code={companionCode} />;
  }

  // Enforce Mandatory Update Gate BEFORE AuthGate & all features unless authenticated Admin opens Owner Recovery
  if (updateGateLocked && !(adminRecoveryActive && authUser?.role === 'admin')) {
    return (
      <MandatoryUpdateScreen
        gateStatus={updateGateStatus}
        installedVersion={installedVersion}
        checkResult={officialUpdateInfo}
        errorMessage={updateGateError}
        isDesktop={Boolean(getDesktopBridge()?.isDesktop)}
        canOpenAdminRecovery={authUser?.role === 'admin'}
        onRetryCheck={() => {
          setUpdateGateStatus('checking_initial');
          void runMandatoryUpdateCheck();
        }}
        onSetGateStatus={setUpdateGateStatus}
        onSetError={setUpdateGateError}
        onOpenAdminRecovery={() => setAdminRecoveryActive(true)}
        onNotify={notify}
      />
    );
  }

  if (adminRecoveryActive && authUser?.role === 'admin') {
    return (
      <div className="min-h-screen bg-[#050B16] text-[#EAF2FB] p-4 sm:p-6 space-y-5">
        <div className="max-w-7xl mx-auto glass-panel p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Shield className="h-5 w-5 text-[#38BDF8]" />
            <div>
              <p className="font-display text-sm font-semibold text-white">
                Owner Release Recovery Console
              </p>
              <p className="text-xs text-[#94A3B8]">
                Normal app features stay locked under v{installedVersion} mandatory policy. Disable or roll back faulty releases below.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              setAdminRecoveryActive(false);
              setUpdateGateStatus('checking_initial');
              void runMandatoryUpdateCheck();
            }}
            className="btn-primary-gradient inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold cursor-pointer"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Re-Verify Update Status
          </button>
        </div>
        <div className="max-w-7xl mx-auto">
          <AdminConsoleView
            authFetch={authFetch}
            initialTab="updates"
            onNotify={notify}
            onPolicyUpdated={async () => {
              await refreshAuthMeta();
              await runMandatoryUpdateCheck();
            }}
          />
        </div>
      </div>
    );
  }

  if (authLoading) {
    return (
      <div className="min-h-screen w-full bg-[#040914] text-[#CBE4FA] flex items-center justify-center">
        <div className="flex flex-col items-center gap-4">
          <div className="h-14 w-14 rounded-2xl overflow-hidden border border-sky-300/30 shadow-[0_12px_32px_rgba(2,132,199,0.28)]">
            <img src={emblemImg} alt="Exclusive Mirror Pro" className="h-full w-full object-cover" />
          </div>
          <div className="flex items-center gap-2.5 text-sm text-[#93B4D3]">
            <Loader2 className="h-4 w-4 animate-spin text-[#38BDF8]" />
            <span>Initializing Exclusive Mirror Pro…</span>
          </div>
        </div>
      </div>
    );
  }

  if (!authUser) {
    return (
      <AuthGate
        meta={authMeta}
        onAuthenticated={handleAuthenticated}
        onMetaRefresh={refreshAuthMeta}
      />
    );
  }

  return (
    <div className="min-h-screen text-[#EAF2FB] flex relative">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-[252px] shrink-0 sticky top-0 h-screen z-20">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-[#02060F]/75 backdrop-blur-sm"
            onClick={() => setMobileMenuOpen(false)}
          />
          <div className="relative z-10 w-[264px] max-w-[82vw] h-full">
            {sidebarContent}
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-6 border-b border-sky-200/10 bg-[#060F1E]/82 px-4 sm:px-6 lg:px-8 backdrop-blur-xl">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden rounded-lg p-2 text-[#93B4D3] hover:text-white hover:bg-sky-400/10"
              aria-label="Open navigation"
            >
              <Menu className="h-5 w-5" />
            </button>
            <h1 className="font-display text-lg font-semibold tracking-tight text-white whitespace-nowrap truncate">
              {activeNav.label}
            </h1>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => setSection('profile')}
              title={`${authUser.displayName} (${effectivePlan?.name || 'BASIC'})`}
              className="hidden sm:inline-flex items-center gap-2 rounded-xl bg-[#0A182B]/90 px-3 py-1.5 text-xs text-[#D5E7F8] panel-border hover:bg-[#112642] whitespace-nowrap cursor-pointer transition-colors"
            >
              {authUser.avatarUrl ? (
                <img
                  src={authUser.avatarUrl}
                  alt={authUser.displayName}
                  referrerPolicy="no-referrer"
                  className="h-5 w-5 rounded-full object-cover border border-sky-200/25"
                />
              ) : (
                <span className="text-xs leading-none">{authUser.emoji || '🎮'}</span>
              )}
              <span className="truncate max-w-[120px]">{authUser.displayName}</span>
              <span className="font-mono text-[10px] uppercase text-[#34D399]">
                {effectivePlan?.name || authUser.role}
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                setUpdateModalTab('overview');
                setUpdateModalOpen(true);
              }}
              title="Check for Updates"
              className="hidden sm:inline-flex items-center gap-1.5 rounded-xl bg-[#0A182B]/90 px-3 py-1.5 text-xs font-medium text-[#CBE4FA] panel-border hover:bg-[#112642] hover:text-white cursor-pointer relative whitespace-nowrap transition-colors"
            >
              <RefreshCw className="h-3.5 w-3.5 text-[#38BDF8]" />
              {availableUpdateVersion ? `Update v${availableUpdateVersion}` : 'Check Updates'}
              {availableUpdateVersion && (
                <span className="h-1.5 w-1.5 rounded-full bg-[#34D399]" />
              )}
            </button>
            {!getDesktopBridge()?.isDesktop && (
              <button
                type="button"
                onClick={handleInstallApp}
                title="Install Desktop App"
                className="hidden md:inline-flex items-center gap-1.5 rounded-xl bg-[#0C2542] px-3 py-1.5 text-xs font-medium text-[#7DD3FC] panel-border hover:bg-[#133459] cursor-pointer transition-colors"
              >
                <Download className="h-3.5 w-3.5" />
                Install App
              </button>
            )}
            <button
              type="button"
              onClick={handleLogout}
              title="Sign Out"
              aria-label="Sign Out"
              className="inline-flex items-center justify-center rounded-xl bg-[#0A182B]/90 p-2 text-[#93B4D3] panel-border hover:text-white hover:bg-[#112642] cursor-pointer transition-colors"
            >
              <LogOut className="h-3.5 w-3.5" />
            </button>
            {stream ? (
              <button
                type="button"
                onClick={stopMirror}
                className="rounded-xl bg-[#2B121B] px-4 py-2 text-xs font-semibold text-[#FDA4AF] border border-rose-400/30 hover:bg-[#3A1724] whitespace-nowrap shrink-0 transition-colors"
              >
                Stop Mirror
              </button>
            ) : (
              <button
                type="button"
                onClick={startMirror}
                className="rounded-xl bg-gradient-to-r from-[#0284C7] via-[#0EA5E9] to-[#10B981] px-4 py-2 text-xs font-semibold text-white shadow-[0_6px_20px_rgba(14,165,233,0.30)] transition-all hover:brightness-110 active:scale-[0.98] whitespace-nowrap shrink-0"
              >
                Start Mirror
              </button>
            )}
          </div>
        </header>

        <main className="flex-1 px-4 py-6 sm:px-6 lg:px-8 max-w-[1920px] w-full mx-auto">
          <div key={section} className="page-transition">
            {renderView()}
          </div>
        </main>
      </div>

      {/* First-Launch Setup Guide Modal (triggered explicitly from Settings) */}
      {wizardOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#02060F]/80 backdrop-blur-sm p-4">
          <div className="w-full max-w-lg rounded-2xl bg-[#081322] p-6 panel-border space-y-5 shadow-2xl">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="text-lg font-semibold text-white">Windows First-Launch Setup Guide</h2>
                <p className="mt-1 text-xs text-[#94A3B8]">
                  Prepare your Android device and Windows 10/11 PC for 4K / 120 FPS mirroring.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setWizardOpen(false)}
                className="rounded-lg p-1.5 text-[#94A3B8] hover:text-white"
                aria-label="Close setup guide"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <ol className="space-y-3 text-xs text-[#CBD5E1] leading-relaxed">
              <li>
                <span className="font-semibold text-white">1. Enable Android Developer Options:</span>{' '}
                Settings → About phone → tap Build number 7 times.
              </li>
              <li>
                <span className="font-semibold text-white">2. Enable USB or Wireless Debugging:</span>{' '}
                Developer options → turn on USB debugging (or Wireless debugging on Android 11+).
              </li>
              <li>
                <span className="font-semibold text-white">3. Automatic Driver &amp; ADB Verification:</span>{' '}
                Exclusive Mirror connects directly using the built-in ADB transport and internal capture engine.
              </li>
              <li>
                <span className="font-semibold text-white">4. Start Mirroring:</span>{' '}
                Authorize your PC on the phone screen and begin capturing at your target resolution.
              </li>
            </ol>
            <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2 border-t border-white/8">
              <button
                type="button"
                onClick={() => setWizardOpen(false)}
                className="rounded-lg bg-[#112540] px-4 py-2 text-xs font-medium text-[#E2E8F0] panel-border hover:bg-[#1E2940]"
              >
                Close
              </button>
              <a
                href={`/api/export/windows-setup?resolution=${encodeURIComponent(
                  quality.resolution
                )}&fps=${quality.fps}&bitrate=${quality.bitrateMbps}&codec=${quality.codec}`}
                download="Setup-ExclusiveMirror.ps1"
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0EA5E9] px-4 py-2 text-xs font-medium text-white hover:bg-[#0284C7]"
              >
                <Download className="h-3.5 w-3.5" />
                Download Setup Script
              </a>
            </div>
          </div>
        </div>
      )}

      <UpgradeDialog
        prompt={upgradePrompt}
        onClose={() => setUpgradePrompt(null)}
        onGoToPlans={(targetPlan) => {
          setPreselectedPlan(targetPlan);
          setSection('subscription');
        }}
      />

      <UpdateModal
        open={updateModalOpen}
        initialTab={updateModalTab}
        startupSnapshot={startupSnapshot}
        telemetry={telemetry}
        onClose={() => setUpdateModalOpen(false)}
        onUpdateAvailableChange={setAvailableUpdateVersion}
        onOpenWhatsNew={() => {
          setWhatsNewMode('manual');
          setWhatsNewPrevVersion(null);
          setWhatsNewOpen(true);
        }}
        onNotify={notify}
      />

      <WhatsNewModal
        open={whatsNewOpen}
        currentVersion={installedVersion}
        previousVersion={whatsNewPrevVersion}
        startupSnapshot={startupSnapshot}
        telemetry={telemetry}
        mode={whatsNewMode}
        onDismiss={() => {
          setWhatsNewOpen(false);
          markVersionSeen(installedVersion);
        }}
        onOpenHistory={() => {
          setUpdateModalTab('history');
          setUpdateModalOpen(true);
        }}
      />

      {/* Unified Notification Toast */}
      {toast && (
        <div
          key={toast.id}
          role="status"
          className={`fixed bottom-5 right-5 z-50 flex items-center gap-3 rounded-xl bg-[#0F141F]/95 pl-3.5 pr-3 py-3 text-xs text-[#F1F5F9] border shadow-2xl backdrop-blur-md max-w-sm ${
            toast.tone === 'success'
              ? 'border-[#4ADE80]/30'
              : toast.tone === 'error'
                ? 'border-[#FBBF24]/30'
                : 'border-[#0EA5E9]/30'
          }`}
        >
          <span
            className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${
              toast.tone === 'success'
                ? 'bg-[#4ADE80]/15 text-[#4ADE80]'
                : toast.tone === 'error'
                  ? 'bg-[#FBBF24]/15 text-[#FBBF24]'
                  : 'bg-[#0EA5E9]/15 text-[#38BDF8]'
            }`}
          >
            {toast.tone === 'success' ? (
              <CheckCircle2 className="h-4 w-4" />
            ) : toast.tone === 'error' ? (
              <AlertCircle className="h-4 w-4" />
            ) : (
              <Info className="h-4 w-4" />
            )}
          </span>
          <span className="flex-1 leading-snug">{toast.msg}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label="Dismiss notification"
            className="rounded-md p-1 text-[#64748B] hover:bg-white/5 hover:text-white cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}
