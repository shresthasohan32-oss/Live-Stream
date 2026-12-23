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
  onResetDefaults,
  onNotify,
}) => {
  const desktopBridge = getDesktopBridge();
  const [settingsTab, setSettingsTab] = useState<'preferences' | 'account'>('preferences');
  const [updateStatus, setUpdateStatus] = useState<string>('Up to date (v2.0.0)');
  const [updateProgress, setUpdateProgress] = useState<number | null>(null);
  const [updateDownloaded, setUpdateDownloaded] = useState(false);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateChannel, setUpdateChannel] = useState<'stable' | 'beta'>('stable');
  const [autoUpdatesEnabled, setAutoUpdatesEnabled] = useState(true);

  useEffect(() => {
    if (!desktopBridge?.onUpdateStatus) return;
    return desktopBridge.onUpdateStatus((payload) => {
      if (payload.status === 'checking') {
        setUpdateStatus('Checking for updates...');
        setCheckingUpdate(true);
      } else if (payload.status === 'available') {
        setUpdateStatus(`Update v${payload.info?.version || ''} available! Downloading...`);
        setCheckingUpdate(false);
      } else if (payload.status === 'not-available') {
        setUpdateStatus('You are running the latest version (v2.0.0).');
        setCheckingUpdate(false);
      } else if (payload.status === 'progress') {
        setUpdateProgress(Math.round(payload.progress.percent));
        setUpdateStatus(`Downloading update (${Math.round(payload.progress.percent)}%)...`);
      } else if (payload.status === 'downloaded') {
        setUpdateStatus('Update downloaded! Ready to install & restart.');
        setUpdateProgress(100);
        setUpdateDownloaded(true);
        setCheckingUpdate(false);
      } else if (payload.status === 'error') {
        setUpdateStatus(`Update error: ${payload.error}`);
        setCheckingUpdate(false);
      }
    });
  }, [desktopBridge]);

  const handleCheckForUpdates = async () => {
    if (!desktopBridge) {
      onNotify('Auto-update runs inside the installed Windows, macOS, and Linux desktop app.', 'info');
      return;
    }
    setCheckingUpdate(true);
    setUpdateStatus('Checking for updates...');
    try {
      const res = await desktopBridge.checkForUpdates();
      if (!res.ok) {
        setUpdateStatus(res.error || 'Check for updates failed');
      }
    } catch (err) {
      setUpdateStatus(err instanceof Error ? err.message : 'Check failed');
    } finally {
      setCheckingUpdate(false);
    }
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
    await desktopBridge.installUpdate();
  };

  const maxSizeMap: Record<ResolutionPreset, number> = {
    auto: 0,
    '720p': 1280,
    '1080p': 1920,
    '1440p': 2560,
    '2160p': 3840,
  };
  const maxSize = maxSizeMap[quality.resolution];
  const scrcpyCommand = [
    'scrcpy',
    `--video-codec=${quality.codec}`,
    `--video-bit-rate=${quality.bitrateMbps}M`,
    `--max-fps=${quality.fps}`,
    maxSize > 0 ? `--max-size=${maxSize}` : '',
    '--audio-codec=opus',
    '--window-title="Exclusive Mirror"',
  ]
    .filter(Boolean)
    .join(' ');

  const exportUrl = `/api/export/windows-setup?resolution=${encodeURIComponent(
    quality.resolution
  )}&fps=${quality.fps}&bitrate=${quality.bitrateMbps}&codec=${quality.codec}`;

  const copyCommand = () => {
    navigator.clipboard
      ?.writeText(scrcpyCommand)
      .then(() => onNotify('Copied scrcpy launch profile.', 'success'));
  };

  return (
    <div className="space-y-6">
      {/* Sub-navigation tabs */}
      <div className="inline-flex items-center gap-1 rounded-xl bg-[#0D1017] p-1 panel-border">
        <button
          type="button"
          onClick={() => setSettingsTab('preferences')}
          className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
            settingsTab === 'preferences'
              ? 'bg-[#3B82F6] text-white'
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
              ? 'bg-[#3B82F6] text-white'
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
        <div className="xl:col-span-7 rounded-xl bg-[#0D1017] p-6 panel-border space-y-5">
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
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#161E2E] px-3 py-1.5 text-xs font-medium text-[#E2E8F0] panel-border hover:bg-[#1E2940]"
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
                className="mt-1.5 w-full rounded-lg bg-[#090C12] px-3 py-2 text-xs text-white panel-border"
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
                className="mt-1.5 w-full rounded-lg bg-[#090C12] px-3 py-2 text-xs text-white panel-border"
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
                className="mt-1.5 w-full rounded-lg bg-[#090C12] px-3 py-2 text-xs text-white panel-border"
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
                className="mt-1.5 w-full rounded-lg bg-[#090C12] px-3 py-2 text-xs text-white panel-border"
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
                className="mt-1.5 w-full rounded-lg bg-[#090C12] px-3 py-2 text-xs text-white panel-border"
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
                className="mt-1.5 w-full rounded-lg bg-[#090C12] px-3 py-2 text-xs text-white panel-border"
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
                className="mt-1.5 w-full rounded-lg bg-[#090C12] px-3 py-2 text-xs text-white panel-border"
              />
            </label>

            <label className="block text-[#94A3B8]">
              Language
              <select
                value={preferences.language}
                onChange={(e) => onChangePreferences({ language: e.target.value })}
                className="mt-1.5 w-full rounded-lg bg-[#090C12] px-3 py-2 text-xs text-white panel-border"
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
                className="h-4 w-4 rounded accent-[#3B82F6]"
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
                className="h-4 w-4 rounded accent-[#3B82F6]"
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
                className="h-4 w-4 rounded accent-[#7C3AED]"
              />
            </label>
          </div>
        </div>

        {/* Windows / macOS / Linux Desktop App & Auto-Update */}
        <div className="xl:col-span-5 space-y-6">
          {/* Built-in Auto-Update System Card */}
          <div className="rounded-xl bg-[#0D1017] p-6 panel-border space-y-4">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#4ADE80]/15 text-[#4ADE80]">
                <Sparkles className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-base font-semibold text-white">Desktop App &amp; Auto-Updates</h2>
                <p className="text-xs text-[#94A3B8]">
                  Exclusive Mirror Pro v2.0.0 (Windows, macOS, Linux)
                </p>
              </div>
            </div>

            <div className="rounded-lg bg-[#090C12] p-4 panel-border space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-[#94A3B8]">Update Status</span>
                <span className="text-[#4ADE80] font-mono">{updateStatus}</span>
              </div>
              <div className="grid grid-cols-2 gap-3 pt-2 border-t border-white/8">
                <label className="block text-[#94A3B8]">
                  Release Channel
                  <select
                    value={updateChannel}
                    onChange={(e) => handleChannelChange(e.target.value as 'stable' | 'beta')}
                    className="mt-1 w-full rounded-lg bg-[#161E2E] px-2.5 py-1.5 text-xs text-white panel-border"
                  >
                    <option value="stable">Stable</option>
                    <option value="beta">Beta (Preview)</option>
                  </select>
                </label>
                <div className="flex flex-col justify-end">
                  <label className="flex items-center justify-between text-[#CBD5E1] cursor-pointer py-1.5">
                    <span className="text-[11px]">Auto Updates</span>
                    <input
                      type="checkbox"
                      checked={autoUpdatesEnabled}
                      onChange={(e) => setAutoUpdatesEnabled(e.target.checked)}
                      className="h-3.5 w-3.5 rounded accent-[#4ADE80]"
                    />
                  </label>
                </div>
              </div>
              {updateProgress !== null && (
                <div className="space-y-1 pt-1">
                  <div className="flex justify-between text-[11px] text-[#64748B]">
                    <span>Downloading…</span>
                    <span>{updateProgress}%</span>
                  </div>
                  <div className="h-1.5 w-full bg-[#161E2E] rounded-full overflow-hidden">
                    <div
                      className="h-full bg-[#4ADE80] transition-all duration-150"
                      style={{ width: `${updateProgress}%` }}
                    />
                  </div>
                </div>
              )}
            </div>

            <div className="flex flex-col gap-2.5">
              <button
                type="button"
                disabled={checkingUpdate}
                onClick={handleCheckForUpdates}
                className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#161E2E] px-4 py-2.5 text-xs font-medium text-white panel-border hover:bg-[#1E2940] disabled:opacity-60 cursor-pointer"
              >
                <RefreshCw className={`h-4 w-4 text-[#60A5FA] ${checkingUpdate ? 'animate-spin' : ''}`} />
                {checkingUpdate ? 'Checking...' : 'Check for Updates'}
              </button>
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
            </div>
            {!desktopBridge && (
              <p className="text-[11px] text-[#64748B] leading-relaxed">
                Auto-updater is active when running inside the installed Windows, macOS, or Linux desktop app wrapper.
              </p>
            )}
          </div>

          {/* Windows Companion Script & Desktop Source */}
          <div className="rounded-xl bg-[#0D1017] p-6 panel-border space-y-4">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#3B82F6]/15 text-[#60A5FA]">
                <Terminal className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-base font-semibold text-white">Desktop Companion &amp; Exports</h2>
                <p className="text-xs text-[#94A3B8]">
                  Export setup scripts or build native installers.
                </p>
              </div>
            </div>

            <div className="rounded-lg bg-[#090C12] p-3.5 panel-border">
              <div className="flex items-center justify-between gap-2 mb-2">
                <span className="text-[11px] font-medium text-[#64748B]">Generated Launch Command</span>
                <button
                  type="button"
                  onClick={copyCommand}
                  className="inline-flex items-center gap-1 text-[11px] text-[#60A5FA] hover:text-[#93C5FD]"
                >
                  <Copy className="h-3 w-3" />
                  Copy
                </button>
              </div>
              <p className="font-mono text-xs text-[#E2E8F0] break-all">{scrcpyCommand}</p>
            </div>

            <div className="flex flex-col gap-2.5">
              <a
                href={exportUrl}
                download="Setup-ExclusiveMirror.ps1"
                className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#3B82F6] px-4 py-2.5 text-xs font-medium text-white hover:bg-[#2563EB]"
              >
                <Download className="h-4 w-4" />
                Download Setup-ExclusiveMirror.ps1
              </a>
              <button
                type="button"
                onClick={onOpenWizard}
                className="rounded-lg bg-[#161E2E] px-4 py-2.5 text-xs font-medium text-[#E2E8F0] panel-border hover:bg-[#1E2940]"
              >
                Open First-Launch Setup Guide
              </button>
            </div>

            <div className="rounded-lg bg-[#090C12] p-4 panel-border space-y-2 text-xs">
              <div className="flex items-center gap-2 text-white font-medium">
                <Laptop className="h-4 w-4 text-[#A78BFA]" />
                Cross-Platform Desktop Source (/desktop)
              </div>
              <p className="text-[#94A3B8] leading-relaxed">
                App packages for Windows (<span className="font-mono text-[#E2E8F0]">dist:win</span>), macOS (<span className="font-mono text-[#E2E8F0]">dist:mac</span>), and Linux (<span className="font-mono text-[#E2E8F0]">dist:linux</span>) bundle automated ADB, scrcpy, and the updater system.
              </p>
            </div>
          </div>
        </div>
      </div>
      )}
    </div>
  );
};
