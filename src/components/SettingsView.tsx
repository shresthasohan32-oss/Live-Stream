import React, { useEffect, useState } from 'react';
import { Copy, Download, Laptop, RefreshCw, RotateCcw, Shield, Sliders, Terminal, Sparkles } from 'lucide-react';
import type {
  AppPreferences,
  AuthMeta,
  AuthUser,
  ConnectionMethod,
  FpsPreset,
  NavSection,
  ResolutionPreset,
  VideoCodec,
  VideoQualitySettings,
} from '../types';
import { AccountAccessPanel } from './AccountAccessPanel';
import { getDesktopBridge } from '../services/desktopBridge';
import { isNoUpdateMessage, toFriendlyMessage } from '../lib/friendlyMessage';
import { parseReleaseNotes } from '../lib/releaseNotesParser';

interface SettingsViewProps {
  preferences: AppPreferences;
  quality: VideoQualitySettings;
  authUser: AuthUser;
  authFetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  onLogout: () => Promise<void>;
  onMetaUpdated: (meta: AuthMeta) => void;
  onChangePreferences: (patch: Partial<AppPreferences>) => void;
  onChangeQuality: (patch: Partial<VideoQualitySettings>) => void;
  onOpenWizard: () => void;
  onOpenUpdatesModal?: (tab?: 'overview' | 'history') => void;
  onOpenWhatsNew?: () => void;
  onResetDefaults: () => void;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  preferences,
  quality,
  authUser,
  authFetch,
  onLogout,
  onMetaUpdated,
  onChangePreferences,
  onChangeQuality,
  onOpenWizard,
  onOpenUpdatesModal,
  onOpenWhatsNew,
  onResetDefaults,
  onNotify,
}) => {
  const desktopBridge = getDesktopBridge();
  const [settingsTab, setSettingsTab] = useState<'preferences' | 'account'>('preferences');
  const [appVersion, setAppVersion] = useState<string | null>(null);
  const [updaterConfigured, setUpdaterConfigured] = useState<boolean>(false);
  const [updaterSupportNote, setUpdaterSupportNote] = useState<string | null>(null);
  const [updateRepo, setUpdateRepo] = useState<string | null>(null);
  const [updateState, setUpdateState] = useState<
    'idle' | 'checking' | 'available' | 'downloading' | 'downloaded' | 'up-to-date' | 'unconfigured' | 'error'
  >(desktopBridge ? 'idle' : 'unconfigured');
  const [updateStatus, setUpdateStatus] = useState<string>(
    desktopBridge ? 'Ready to check for updates' : 'Web mode — updates run in the desktop app'
  );
  const [availableVersion, setAvailableVersion] = useState<string | null>(null);
  const [releaseNotes, setReleaseNotes] = useState<string>('');
  const [updateProgress, setUpdateProgress] = useState<number | null>(null);
  const [downloadSpeed, setDownloadSpeed] = useState<string | null>(null);
  const [updateDownloaded, setUpdateDownloaded] = useState(false);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [downloadingUpdate, setDownloadingUpdate] = useState(false);
  const [updateChannel, setUpdateChannel] = useState<'stable' | 'beta'>('stable');
  const [autoUpdatesEnabled, setAutoUpdatesEnabled] = useState(true);

  useEffect(() => {
    let active = true;
    if (!desktopBridge) return () => {};

    if (desktopBridge.getDesktopSettings) {
      desktopBridge
        .getDesktopSettings()
        .then((res) => {
          if (!active || !res?.ok) return;
          setAppVersion(res.version || null);
          setAutoUpdatesEnabled(Boolean(res.autoUpdates));
          setUpdateChannel(res.updateChannel === 'beta' ? 'beta' : 'stable');
          setUpdaterConfigured(Boolean(res.updaterConfigured));
          setUpdaterSupportNote(res.updaterSupport?.reason || null);
          setUpdateRepo(res.repository || null);
          if (res.updaterSupport && !res.updaterSupport.supported) {
            setUpdateState('unconfigured');
            setUpdateStatus(res.updaterSupport.reason);
          } else if (!res.updaterConfigured) {
            setUpdateState('unconfigured');
            setUpdateStatus('Updater inactive until built from your GitHub repository.');
          }
        })
        .catch(() => {});
    } else if (desktopBridge.getAppVersion) {
      desktopBridge
        .getAppVersion()
        .then((res) => {
          if (!active || !res?.ok) return;
          setAppVersion(res.version || null);
          setUpdaterConfigured(Boolean(res.updaterConfigured));
          setUpdateRepo(res.repository || null);
        })
        .catch(() => {});
    }

    return () => {
      active = false;
    };
  }, [desktopBridge]);

  useEffect(() => {
    if (!desktopBridge?.onUpdateStatus) return;
    return desktopBridge.onUpdateStatus((payload) => {
      if (payload.status === 'checking') {
        setUpdateState('checking');
        setUpdateStatus('Checking for updates...');
        setCheckingUpdate(true);
      } else if (payload.status === 'available') {
        const nextVer = payload.info?.version ? `v${payload.info.version}` : 'new version';
        setAvailableVersion(payload.info?.version || null);
        setReleaseNotes(payload.info?.releaseNotes || '');
        setUpdateDownloaded(false);
        setUpdateProgress(null);
        setDownloadSpeed(null);
        setUpdateState(payload.autoDownload ? 'downloading' : 'available');
        setUpdateStatus(
          payload.autoDownload
            ? `Update ${nextVer} available. Downloading...`
            : `Update ${nextVer} available. Click Download Update to fetch it.`
        );
        setCheckingUpdate(false);
        if (payload.autoDownload) {
          setDownloadingUpdate(true);
        }
      } else if (payload.status === 'not-available') {
        const ver = payload.info?.version || appVersion;
        setUpdateState('up-to-date');
        setUpdateStatus(ver ? `Up to date (v${ver}).` : 'You are running the latest version.');
        setAvailableVersion(null);
        setReleaseNotes('');
        setCheckingUpdate(false);
        setDownloadingUpdate(false);
      } else if (payload.status === 'unconfigured') {
        setUpdateState('unconfigured');
        setUpdateStatus(
          isNoUpdateMessage(payload.error)
            ? 'Exclusive Mirror Pro is up to date.'
            : toFriendlyMessage(payload.error, 'Updates are unavailable right now.')
        );
        setCheckingUpdate(false);
        setDownloadingUpdate(false);
      } else if (payload.status === 'progress') {
        const pct = Math.max(0, Math.min(100, Math.round(payload.progress.percent)));
        setUpdateState('downloading');
        setUpdateProgress(pct);
        setDownloadingUpdate(true);
        if (payload.progress.bytesPerSecond && payload.progress.bytesPerSecond > 0) {
          const mbps = payload.progress.bytesPerSecond / (1024 * 1024);
          setDownloadSpeed(mbps >= 1 ? `${mbps.toFixed(1)} MB/s` : `${Math.round(payload.progress.bytesPerSecond / 1024)} KB/s`);
        }
        setUpdateStatus(`Downloading update (${pct}%)...`);
      } else if (payload.status === 'downloaded') {
        const ver = payload.info?.version ? `v${payload.info.version} ` : '';
        if (payload.info?.releaseNotes) {
          setReleaseNotes(payload.info.releaseNotes);
        }
        setUpdateState('downloaded');
        setUpdateStatus(`Update ${ver}ready to install & restart.`);
        setUpdateProgress(100);
        setDownloadSpeed(null);
        setUpdateDownloaded(true);
        setDownloadingUpdate(false);
        setCheckingUpdate(false);
      } else if (payload.status === 'error') {
        if (isNoUpdateMessage(payload.error)) {
          setUpdateState('up-to-date');
          setUpdateStatus(
            appVersion ? `Exclusive Mirror Pro is up to date (v${appVersion}).` : 'Exclusive Mirror Pro is up to date.'
          );
        } else {
          setUpdateState('error');
          setUpdateStatus(toFriendlyMessage(payload.error, 'Unable to check for updates right now.'));
        }
        setCheckingUpdate(false);
        setDownloadingUpdate(false);
        setDownloadSpeed(null);
      }
    });
  }, [desktopBridge, appVersion]);

  const handleCheckForUpdates = async () => {
    if (!desktopBridge) {
      onNotify('Auto-update runs inside the installed Windows, macOS, and Linux desktop app.', 'info');
      return;
    }
    setCheckingUpdate(true);
    setUpdateState('checking');
    setUpdateStatus('Checking for updates...');
    try {
      const res = await desktopBridge.checkForUpdates();
      if (!res.ok) {
        if (isNoUpdateMessage(res.error)) {
          setUpdateState('up-to-date');
          setUpdateStatus(
            appVersion ? `Exclusive Mirror Pro is up to date (v${appVersion}).` : 'Exclusive Mirror Pro is up to date.'
          );
        } else {
          setUpdateState(res.unconfigured ? 'unconfigured' : 'error');
          setUpdateStatus(toFriendlyMessage(res.error, 'Unable to check for updates right now.'));
        }
      }
    } catch (err) {
      if (isNoUpdateMessage(err)) {
        setUpdateState('up-to-date');
        setUpdateStatus(
          appVersion ? `Exclusive Mirror Pro is up to date (v${appVersion}).` : 'Exclusive Mirror Pro is up to date.'
        );
      } else {
        setUpdateState('error');
        setUpdateStatus(toFriendlyMessage(err, 'Unable to check for updates right now.'));
      }
    } finally {
      setCheckingUpdate(false);
    }
  };

  const handleDownloadUpdate = async () => {
    if (!desktopBridge?.downloadUpdate) return;
    setDownloadingUpdate(true);
    setUpdateState('downloading');
    setUpdateStatus('Starting update download...');
    try {
      const res = await desktopBridge.downloadUpdate();
      if (!res.ok) {
        const msg = toFriendlyMessage(res.error, 'Unable to download the update right now.');
        setUpdateState(res.unconfigured ? 'unconfigured' : 'error');
        setUpdateStatus(msg);
        setDownloadingUpdate(false);
        onNotify(msg, 'error');
      }
    } catch (err) {
      const msg = toFriendlyMessage(err, 'Unable to download the update right now.');
      setUpdateState('error');
      setUpdateStatus(msg);
      setDownloadingUpdate(false);
      onNotify(msg, 'error');
    }
  };

  const handleAutoUpdatesToggle = async (enabled: boolean) => {
    setAutoUpdatesEnabled(enabled);
    if (desktopBridge?.setAutoUpdates) {
      const res = await desktopBridge.setAutoUpdates(enabled);
      if (!res.ok) {
        setAutoUpdatesEnabled(!enabled);
        onNotify(res.error || 'Could not save auto-update preference.', 'error');
        return;
      }
    }
    onNotify(
      `Notify-first auto-checks ${enabled ? 'enabled' : 'disabled'}.`,
      'success'
    );
  };

  const handleChannelChange = async (ch: 'stable' | 'beta') => {
    setUpdateChannel(ch);
    if (desktopBridge?.setUpdateChannel) {
      await desktopBridge.setUpdateChannel(ch);
    }
    onNotify(`Switched update channel to ${ch.toUpperCase()}`, 'success');
  };

  const handleInstallUpdate = async () => {
    if (!desktopBridge) return;
    const res = await desktopBridge.installUpdate();
    if (!res.ok) {
      onNotify(res.error || 'Unable to install update right now.', 'error');
    }
  };

  const maxSizeMap: Record<ResolutionPreset, number> = {
    auto: 0,
    '720p': 1280,
    '1080p': 1920,
    '1440p': 2560,
    '2160p': 3840,
  };
  const maxSize = maxSizeMap[quality.resolution];
  const nativeMirrorProfile = [
    'exclusive-mirror-core',
    `--codec=${quality.codec}`,
    `--bitrate=${quality.bitrateMbps}M`,
    `--fps=${quality.fps}`,
    maxSize > 0 ? `--max-size=${maxSize}` : '',
    '--audio=opus',
    '--render=direct3d11',
  ]
    .filter(Boolean)
    .join(' ');

  const exportUrl = `/api/export/windows-setup?resolution=${encodeURIComponent(
    quality.resolution
  )}&fps=${quality.fps}&bitrate=${quality.bitrateMbps}&codec=${quality.codec}`;

  const copyCommand = () => {
    navigator.clipboard
      ?.writeText(nativeMirrorProfile)
      .then(() => onNotify('Copied native mirror profile.', 'success'));
  };

  return (
    <div className="space-y-6">
      {/* Sub-navigation tabs */}
      <div className="inline-flex items-center gap-1 rounded-xl bg-[#081322] p-1 panel-border">
        <button
          type="button"
          onClick={() => setSettingsTab('preferences')}
          className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
            settingsTab === 'preferences'
              ? 'bg-[#0EA5E9] text-white'
              : 'text-[#94A3B8] hover:text-white hover:bg-white/5'
          }`}
        >
          <Sliders className="h-3.5 w-3.5" />
          Preferences &amp; Desktop App
        </button>
        <button
          type="button"
          onClick={() => setSettingsTab('account')}
          className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
            settingsTab === 'account'
              ? 'bg-[#0EA5E9] text-white'
              : 'text-[#94A3B8] hover:text-white hover:bg-white/5'
          }`}
        >
          <Shield className="h-3.5 w-3.5" />
          Account &amp; Access
        </button>
      </div>

      {settingsTab === 'account' ? (
        <AccountAccessPanel
          user={authUser}
          authFetch={authFetch}
          onLogout={onLogout}
          onMetaUpdated={onMetaUpdated}
        />
      ) : (
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        {/* Core Preferences */}
        <div className="xl:col-span-7 rounded-xl bg-[#081322] p-6 panel-border space-y-5">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-white">Application Preferences</h2>
              <p className="mt-0.5 text-xs text-[#94A3B8]">
                Saved automatically to your local browser profile.
              </p>
            </div>
            <button
              type="button"
              onClick={onResetDefaults}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#112540] px-3 py-1.5 text-xs font-medium text-[#E2E8F0] panel-border hover:bg-[#1E2940]"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset Defaults
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
            <label className="block text-[#94A3B8]">
              Startup View
              <select
                value={preferences.startupSection}
                onChange={(e) =>
                  onChangePreferences({ startupSection: e.target.value as NavSection })
                }
                className="mt-1.5 w-full rounded-lg bg-[#060F1E] px-3 py-2 text-xs text-white panel-border"
              >
                <option value="dashboard">Dashboard</option>
                <option value="connect">Connect Device</option>
                <option value="mirror">Screen Mirroring</option>
                <option value="gaming">Gaming Mode</option>
                <option value="recording">Screen Recording</option>
                <option value="transfer">File Transfer</option>
              </select>
            </label>

            <label className="block text-[#94A3B8]">
              Default Connection Method
              <select
                value={preferences.defaultConnection}
                onChange={(e) =>
                  onChangePreferences({
                    defaultConnection: e.target.value as ConnectionMethod,
                  })
                }
                className="mt-1.5 w-full rounded-lg bg-[#060F1E] px-3 py-2 text-xs text-white panel-border"
              >
                <option value="usb">USB Debugging (ADB)</option>
                <option value="wireless-adb">Wireless ADB</option>
                <option value="wifi">Wi-Fi LAN</option>
                <option value="bluetooth">Bluetooth Discovery</option>
              </select>
            </label>

            <label className="block text-[#94A3B8]">
              Default Resolution
              <select
                value={quality.resolution}
                onChange={(e) =>
                  onChangeQuality({ resolution: e.target.value as ResolutionPreset })
                }
                className="mt-1.5 w-full rounded-lg bg-[#060F1E] px-3 py-2 text-xs text-white panel-border"
              >
                <option value="auto">Automatic</option>
                <option value="720p">720p</option>
                <option value="1080p">1080p</option>
                <option value="1440p">1440p</option>
                <option value="2160p">2160p (4K)</option>
              </select>
            </label>

            <label className="block text-[#94A3B8]">
              Default Frame Rate
              <select
                value={quality.fps}
                onChange={(e) =>
                  onChangeQuality({ fps: Number(e.target.value) as FpsPreset })
                }
                className="mt-1.5 w-full rounded-lg bg-[#060F1E] px-3 py-2 text-xs text-white panel-border"
              >
                <option value={30}>30 FPS</option>
                <option value={60}>60 FPS</option>
                <option value={90}>90 FPS</option>
                <option value={120}>120 FPS</option>
              </select>
            </label>

            <label className="block text-[#94A3B8]">
              Default Codec
              <select
                value={quality.codec}
                onChange={(e) =>
                  onChangeQuality({ codec: e.target.value as VideoCodec })
                }
                className="mt-1.5 w-full rounded-lg bg-[#060F1E] px-3 py-2 text-xs text-white panel-border"
              >
                <option value="h264">H.264 (AVC)</option>
                <option value="h265">H.265 (HEVC)</option>
                <option value="av1">AV1</option>
              </select>
            </label>

            <label className="block text-[#94A3B8]">
              Recording Container
              <select
                value={preferences.recordingFormat}
                onChange={(e) =>
                  onChangePreferences({
                    recordingFormat: e.target.value as AppPreferences['recordingFormat'],
                  })
                }
                className="mt-1.5 w-full rounded-lg bg-[#060F1E] px-3 py-2 text-xs text-white panel-border"
              >
                <option value="auto">Automatic (best supported)</option>
                <option value="mp4">MP4</option>
                <option value="webm">WebM</option>
              </select>
            </label>

            <label className="block text-[#94A3B8]">
              Recording Folder Label
              <input
                type="text"
                value={preferences.recordingSaveLabel}
                onChange={(e) =>
                  onChangePreferences({ recordingSaveLabel: e.target.value })
                }
                className="mt-1.5 w-full rounded-lg bg-[#060F1E] px-3 py-2 text-xs text-white panel-border"
              />
            </label>

            <label className="block text-[#94A3B8]">
              Language
              <select
                value={preferences.language}
                onChange={(e) => onChangePreferences({ language: e.target.value })}
                className="mt-1.5 w-full rounded-lg bg-[#060F1E] px-3 py-2 text-xs text-white panel-border"
              >
                <option value="en-US">English (US)</option>
                <option value="en-GB">English (UK)</option>
                <option value="de-DE">Deutsch</option>
                <option value="ja-JP">日本語</option>
              </select>
            </label>
          </div>

          <div className="space-y-3 pt-4 border-t border-white/8 text-xs">
            <label className="flex items-center justify-between gap-3 text-[#CBD5E1] cursor-pointer">
              <span>Automatic reconnection when device returns</span>
              <input
                type="checkbox"
                checked={preferences.autoReconnect}
                onChange={(e) => onChangePreferences({ autoReconnect: e.target.checked })}
                className="h-4 w-4 rounded accent-[#0EA5E9]"
              />
            </label>
            <label className="flex items-center justify-between gap-3 text-[#CBD5E1] cursor-pointer">
              <span>Hardware-accelerated video decoding</span>
              <input
                type="checkbox"
                checked={quality.hardwareAcceleration}
                onChange={(e) =>
                  onChangeQuality({ hardwareAcceleration: e.target.checked })
                }
                className="h-4 w-4 rounded accent-[#0EA5E9]"
              />
            </label>
            <label className="flex items-center justify-between gap-3 text-[#CBD5E1] cursor-pointer">
              <span>Reduce animations during Gaming Mode</span>
              <input
                type="checkbox"
                checked={preferences.reduceAnimationsInGaming}
                onChange={(e) =>
                  onChangePreferences({ reduceAnimationsInGaming: e.target.checked })
                }
                className="h-4 w-4 rounded accent-[#0D9488]"
              />
            </label>
          </div>
        </div>

        {/* Windows / macOS / Linux Desktop App & Auto-Update */}
        <div className="xl:col-span-5 space-y-6">
          {/* Built-in Auto-Update System Card */}
          <div className="rounded-xl bg-[#081322] p-6 panel-border space-y-4">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#4ADE80]/15 text-[#4ADE80]">
                <Sparkles className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-base font-semibold text-white">Desktop App &amp; Auto-Updates</h2>
                <p className="text-xs text-[#94A3B8]">
                  {appVersion
                    ? `Exclusive Mirror Pro v${appVersion} (Desktop)`
                    : 'Exclusive Mirror Pro (Windows, macOS, Linux)'}
                </p>
              </div>
            </div>

            <div className="rounded-lg bg-[#060F1E] p-4 panel-border space-y-3 text-xs">
              <div className="flex items-start justify-between gap-3">
                <span className="text-[#94A3B8] shrink-0">Update Status</span>
                <span
                  className={`font-mono text-right break-words ${
                    updateState === 'error'
                      ? 'text-[#FBBF24]'
                      : updateState === 'unconfigured'
                        ? 'text-[#94A3B8]'
                        : updateState === 'available' || updateState === 'downloading'
                          ? 'text-[#38BDF8]'
                          : 'text-[#4ADE80]'
                  }`}
                >
                  {updateStatus}
                </span>
              </div>
              {updateRepo && (
                <div className="flex items-center justify-between gap-3 text-[11px]">
                  <span className="text-[#64748B]">Release Source</span>
                  <span className="font-mono text-[#CBD5E1] truncate">{updateRepo}</span>
                </div>
              )}
              <div className="grid grid-cols-2 gap-3 pt-2 border-t border-white/8">
                <label className="block text-[#94A3B8]">
                  Release Channel
                  <select
                    value={updateChannel}
                    onChange={(e) => handleChannelChange(e.target.value as 'stable' | 'beta')}
                    className="mt-1 w-full rounded-lg bg-[#112540] px-2.5 py-1.5 text-xs text-white panel-border"
                  >
                    <option value="stable">Stable</option>
                    <option value="beta">Beta (Preview)</option>
                  </select>
                </label>
                <div className="flex flex-col justify-end">
                  <label className="flex items-center justify-between text-[#CBD5E1] cursor-pointer py-1.5">
                    <span className="text-[11px]">Auto-check (notify first)</span>
                    <input
                      type="checkbox"
                      checked={autoUpdatesEnabled}
                      onChange={(e) => void handleAutoUpdatesToggle(e.target.checked)}
                      className="h-3.5 w-3.5 rounded accent-[#4ADE80]"
                    />
                  </label>
                </div>
              </div>
              {updateProgress !== null && (
                <div className="space-y-1 pt-1">
                  <div className="flex justify-between text-[11px] text-[#64748B]">
                    <span>{downloadingUpdate ? 'Downloading…' : 'Download complete'}</span>
                    <span>
                      {updateProgress}%{downloadSpeed ? ` · ${downloadSpeed}` : ''}
                    </span>
                  </div>
                  <div className="h-1.5 w-full bg-[#112540] rounded-full overflow-hidden">
                    <div
                      className="h-full bg-[#4ADE80] transition-all duration-150"
                      style={{ width: `${updateProgress}%` }}
                    />
                  </div>
                </div>
              )}
              {releaseNotes && (() => {
                const parsed = parseReleaseNotes(releaseNotes);
                if (!parsed.categories.length) return null;
                return (
                  <div className="pt-2 border-t border-white/8 space-y-1.5">
                    <p className="text-[11px] font-medium text-[#CBD5E1]">
                      Release Highlights{availableVersion ? ` · v${availableVersion}` : ''}
                    </p>
                    <ul className="space-y-1 text-[11px] text-[#93B4D3]">
                      {parsed.categories.slice(0, 3).map((cat) => (
                        <li key={cat.key} className="truncate">
                          <span className="text-[#E2EEF9] font-medium">{cat.label}:</span>{' '}
                          {cat.items[0]}
                          {cat.items.length > 1 ? ` (+${cat.items.length - 1} more)` : ''}
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              })()}
            </div>

            <div className="flex flex-col gap-2.5">
              <button
                type="button"
                disabled={checkingUpdate || downloadingUpdate}
                onClick={handleCheckForUpdates}
                className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#112540] px-4 py-2.5 text-xs font-medium text-white panel-border hover:bg-[#1E2940] disabled:opacity-60 cursor-pointer"
              >
                <RefreshCw className={`h-4 w-4 text-[#38BDF8] ${checkingUpdate ? 'animate-spin' : ''}`} />
                {checkingUpdate
                  ? 'Checking...'
                  : updateState === 'error'
                    ? 'Retry Update Check'
                    : 'Check for Updates'}
              </button>
              {availableVersion && !updateDownloaded && !downloadingUpdate && (
                <button
                  type="button"
                  onClick={handleDownloadUpdate}
                  className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#0EA5E9] px-4 py-2.5 text-xs font-medium text-white hover:bg-[#0284C7] cursor-pointer"
                >
                  <Download className="h-4 w-4" />
                  Download Update v{availableVersion}
                </button>
              )}
              {updateDownloaded && (
                <button
                  type="button"
                  onClick={handleInstallUpdate}
                  className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#4ADE80] px-4 py-2.5 text-xs font-medium text-slate-950 hover:bg-[#22c55e] cursor-pointer"
                >
                  <Download className="h-4 w-4" />
                  Install Update &amp; Restart Now
                </button>
              )}
              {(onOpenUpdatesModal || onOpenWhatsNew) && (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {onOpenUpdatesModal && (
                    <>
                      <button
                        type="button"
                        onClick={() => onOpenUpdatesModal('overview')}
                        className="flex-1 rounded-lg bg-[#0B1C33] px-3 py-2 text-[11px] font-medium text-[#CBE4FA] panel-border hover:bg-[#132B4B] whitespace-nowrap cursor-pointer"
                      >
                        Release Details
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenUpdatesModal('history')}
                        className="flex-1 rounded-lg bg-[#0B1C33] px-3 py-2 text-[11px] font-medium text-[#CBE4FA] panel-border hover:bg-[#132B4B] whitespace-nowrap cursor-pointer"
                      >
                        Version History
                      </button>
                    </>
                  )}
                  {onOpenWhatsNew && (
                    <button
                      type="button"
                      onClick={onOpenWhatsNew}
                      className="flex-1 rounded-lg bg-[#0B1C33] px-3 py-2 text-[11px] font-medium text-[#6EE7B7] panel-border hover:bg-[#132B4B] whitespace-nowrap cursor-pointer"
                    >
                      What&apos;s New
                    </button>
                  )}
                </div>
              )}
            </div>
            {!desktopBridge ? (
              <p className="text-[11px] text-[#64748B] leading-relaxed">
                Auto-checks notify you before downloading. In-app updates run on Windows NSIS (.exe), Linux AppImage, and code-signed macOS builds; .msi and .deb packages update via GitHub Releases.
              </p>
            ) : !updaterConfigured ? (
              <p className="text-[11px] text-[#64748B] leading-relaxed">
                {updaterSupportNote ||
                  'Automatic updates require a packaged release built from your GitHub repository. User data is never deleted during updates.'}
              </p>
            ) : (
              <p className="text-[11px] text-[#64748B] leading-relaxed">
                {updaterSupportNote
                  ? `${updaterSupportNote} Your settings, devices, and account data are preserved in your OS profile directory.`
                  : 'Your settings, devices, and account data are stored in your OS profile directory and preserved across updates.'}
              </p>
            )}
          </div>

          {/* Windows Companion Script & Desktop Source */}
          <div className="rounded-xl bg-[#081322] p-6 panel-border space-y-4">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#0EA5E9]/15 text-[#38BDF8]">
                <Terminal className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-base font-semibold text-white">Desktop Companion &amp; Exports</h2>
                <p className="text-xs text-[#94A3B8]">
                  Export setup scripts or build native installers.
                </p>
              </div>
            </div>

            <div className="rounded-lg bg-[#060F1E] p-3.5 panel-border">
              <div className="flex items-center justify-between gap-2 mb-2">
                <span className="text-[11px] font-medium text-[#64748B]">Active Mirror Engine Pipeline</span>
                <button
                  type="button"
                  onClick={copyCommand}
                  className="inline-flex items-center gap-1 text-[11px] text-[#38BDF8] hover:text-[#93C5FD]"
                >
                  <Copy className="h-3 w-3" />
                  Copy
                </button>
              </div>
              <p className="font-mono text-xs text-[#E2E8F0] break-all">{nativeMirrorProfile}</p>
            </div>

            <div className="flex flex-col gap-2.5">
              <a
                href={exportUrl}
                download="Setup-ExclusiveMirror.ps1"
                className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#0EA5E9] px-4 py-2.5 text-xs font-medium text-white hover:bg-[#0284C7]"
              >
                <Download className="h-4 w-4" />
                Download Setup-ExclusiveMirror.ps1
              </a>
              <button
                type="button"
                onClick={onOpenWizard}
                className="rounded-lg bg-[#112540] px-4 py-2.5 text-xs font-medium text-[#E2E8F0] panel-border hover:bg-[#1E2940]"
              >
                Open First-Launch Setup Guide
              </button>
            </div>

            <div className="rounded-lg bg-[#060F1E] p-4 panel-border space-y-2 text-xs">
              <div className="flex items-center gap-2 text-white font-medium">
                <Laptop className="h-4 w-4 text-[#5EEAD4]" />
                Cross-Platform Desktop Source
              </div>
              <p className="text-[#94A3B8] leading-relaxed">
                App packages for Windows (MSI / EXE), macOS (DMG), and Linux (AppImage / DEB) bundle automated ADB and the native in-app mirror engine with auto-updates.
              </p>
            </div>
          </div>
        </div>
      </div>
      )}
    </div>
  );
};
