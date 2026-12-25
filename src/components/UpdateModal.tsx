import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  ExternalLink,
  RefreshCw,
  Sparkles,
  X,
} from 'lucide-react';
import { getDesktopBridge, type UpdateStatusPayload } from '../services/desktopBridge';
import { isNoUpdateMessage, toFriendlyMessage } from '../lib/friendlyMessage';

interface UpdateModalProps {
  open: boolean;
  onClose: () => void;
  onUpdateAvailableChange?: (version: string | null) => void;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

interface RemoteReleasePayload {
  configured: boolean;
  repo: string | null;
  releasesUrl?: string;
  reason: string | null;
  release: {
    tagName: string;
    name: string;
    body: string;
    publishedAt: string;
    prerelease: boolean;
    htmlUrl: string;
  } | null;
  assets: Array<{
    name: string;
    platform: 'windows' | 'macos' | 'linux';
    arch: string;
    format: string;
    sizeBytes: number;
    downloadUrl: string;
    sha256: string | null;
  }>;
}

function compareSemver(a: string, b: string): number {
  const cleanA = a.trim().replace(/^v/i, '').split('-')[0].split('.').map(Number);
  const cleanB = b.trim().replace(/^v/i, '').split('-')[0].split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    const na = Number.isFinite(cleanA[i]) ? cleanA[i] : 0;
    const nb = Number.isFinite(cleanB[i]) ? cleanB[i] : 0;
    if (na > nb) return 1;
    if (na < nb) return -1;
  }
  return 0;
}

function detectClientPlatform(): 'windows' | 'macos' | 'linux' {
  const ua = navigator.userAgent.toLowerCase();
  if (ua.includes('win')) return 'windows';
  if (ua.includes('mac')) return 'macos';
  return 'linux';
}

export const UpdateModal: React.FC<UpdateModalProps> = ({
  open,
  onClose,
  onUpdateAvailableChange,
  onNotify,
}) => {
  const desktopBridge = getDesktopBridge();
  const [channel, setChannel] = useState<'stable' | 'beta'>('stable');
  const [installedVersion, setInstalledVersion] = useState<string>('2.0.0');
  const [repo, setRepo] = useState<string>('shresthasohan32-oss/Live-Stream');
  const [updaterSupported, setUpdaterSupported] = useState<boolean>(false);
  const [supportReason, setSupportReason] = useState<string | null>(null);
  const [checking, setChecking] = useState<boolean>(false);
  const [statusTone, setStatusTone] = useState<'idle' | 'ok' | 'update' | 'error'>('idle');
  const [statusMessage, setStatusMessage] = useState<string>('Ready to check for updates.');
  const [latestVersion, setLatestVersion] = useState<string | null>(null);
  const [releaseNotes, setReleaseNotes] = useState<string>('');
  const [releaseUrl, setReleaseUrl] = useState<string | null>(null);
  const [downloadUrl, setDownloadUrl] = useState<string | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [downloaded, setDownloaded] = useState<boolean>(false);

  useEffect(() => {
    if (!desktopBridge?.getDesktopSettings) return;
    let active = true;
    desktopBridge
      .getDesktopSettings()
      .then((res) => {
        if (!active || !res?.ok) return;
        if (res.version) setInstalledVersion(res.version);
        if (res.repository) setRepo(res.repository);
        setChannel(res.updateChannel === 'beta' ? 'beta' : 'stable');
        setUpdaterSupported(Boolean(res.updaterSupport?.supported));
        setSupportReason(res.updaterSupport?.reason || null);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [desktopBridge]);

  useEffect(() => {
    if (!desktopBridge?.onUpdateStatus) return;
    return desktopBridge.onUpdateStatus((payload: UpdateStatusPayload) => {
      if (payload.status === 'checking') {
        setChecking(true);
        setStatusTone('idle');
        setStatusMessage('Checking for updates...');
      } else if (payload.status === 'available') {
        const ver = payload.info?.version || null;
        setLatestVersion(ver);
        setReleaseNotes(payload.info?.releaseNotes || '');
        setStatusTone('update');
        setStatusMessage(
          ver ? `Update v${ver} is available!` : 'A new update is available.'
        );
        setChecking(false);
        onUpdateAvailableChange?.(ver);
      } else if (payload.status === 'not-available') {
        setStatusTone('ok');
        setStatusMessage(`Exclusive Mirror Pro is up to date (v${installedVersion}).`);
        setLatestVersion(null);
        setChecking(false);
        onUpdateAvailableChange?.(null);
      } else if (payload.status === 'progress') {
        setProgress(Math.round(payload.progress.percent));
        setStatusTone('update');
        setStatusMessage(`Downloading update (${Math.round(payload.progress.percent)}%)...`);
      } else if (payload.status === 'downloaded') {
        setProgress(100);
        setDownloaded(true);
        setChecking(false);
        setStatusTone('ok');
        setStatusMessage('Update downloaded and ready to install & restart.');
      } else if (payload.status === 'error') {
        setChecking(false);
        if (isNoUpdateMessage(payload.error)) {
          setStatusTone('ok');
          setStatusMessage(`Exclusive Mirror Pro is up to date (v${installedVersion}).`);
          setLatestVersion(null);
          onUpdateAvailableChange?.(null);
        } else {
          setStatusTone('error');
          setStatusMessage(toFriendlyMessage(payload.error, 'Unable to check for updates right now.'));
        }
      }
    });
  }, [desktopBridge, installedVersion, onUpdateAvailableChange]);

  const checkViaReleasesApi = useCallback(async () => {
    const res = await fetch(`/api/releases/latest?channel=${encodeURIComponent(channel)}`);
    const data = (await res.json()) as RemoteReleasePayload;
    if (data.repo) setRepo(data.repo);
    setReleaseUrl(data.release?.htmlUrl || data.releasesUrl || null);

    if (!data.configured) {
      setStatusTone('ok');
      setStatusMessage(`Exclusive Mirror Pro is up to date (v${installedVersion}).`);
      setLatestVersion(null);
      onUpdateAvailableChange?.(null);
      return;
    }

    if (!data.release) {
      setStatusTone('ok');
      setStatusMessage(`Exclusive Mirror Pro is up to date (v${installedVersion}).`);
      setLatestVersion(null);
      setReleaseNotes('');
      setDownloadUrl(null);
      onUpdateAvailableChange?.(null);
      return;
    }

    const remoteTag = data.release.tagName;
    const platform = detectClientPlatform();
    const matched =
      data.assets.find((a) => a.platform === platform && a.format === 'EXE') ||
      data.assets.find((a) => a.platform === platform) ||
      data.assets[0] ||
      null;

    setDownloadUrl(matched?.downloadUrl || data.release.htmlUrl);
    setReleaseNotes(data.release.body || '');

    if (compareSemver(remoteTag, installedVersion) > 0) {
      const clean = remoteTag.replace(/^v/i, '');
      setLatestVersion(clean);
      setStatusTone('update');
      setStatusMessage(`Version ${remoteTag} is available (installed: v${installedVersion}).`);
      onUpdateAvailableChange?.(clean);
    } else {
      setLatestVersion(null);
      setStatusTone('ok');
      setStatusMessage(`Exclusive Mirror Pro is up to date (v${installedVersion}).`);
      onUpdateAvailableChange?.(null);
    }
  }, [channel, installedVersion, onUpdateAvailableChange]);

  const handleCheck = useCallback(async () => {
    setChecking(true);
    setProgress(null);
    setDownloaded(false);
    setStatusTone('idle');
    setStatusMessage('Checking for updates...');
    try {
      if (desktopBridge && updaterSupported) {
        const res = await desktopBridge.checkForUpdates();
        if (res.ok) return;
        if (!res.unconfigured) {
          if (isNoUpdateMessage(res.error)) {
            setStatusTone('ok');
            setStatusMessage(`Exclusive Mirror Pro is up to date (v${installedVersion}).`);
            setLatestVersion(null);
            onUpdateAvailableChange?.(null);
          } else {
            setStatusTone('error');
            setStatusMessage(toFriendlyMessage(res.error, 'Unable to check for updates right now.'));
          }
          return;
        }
      }
      await checkViaReleasesApi();
    } catch (err) {
      if (isNoUpdateMessage(err)) {
        setStatusTone('ok');
        setStatusMessage(`Exclusive Mirror Pro is up to date (v${installedVersion}).`);
        setLatestVersion(null);
        onUpdateAvailableChange?.(null);
      } else {
        setStatusTone('error');
        setStatusMessage(toFriendlyMessage(err, 'Unable to check for updates right now.'));
      }
    } finally {
      setChecking(false);
    }
  }, [desktopBridge, updaterSupported, checkViaReleasesApi, installedVersion, onUpdateAvailableChange]);

  useEffect(() => {
    if (open) {
      void handleCheck();
    }
  }, [open, channel]);

  const openExternal = (url: string) => {
    if (desktopBridge?.openExternal) {
      void desktopBridge.openExternal(url);
      return;
    }
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.target = '_blank';
    anchor.rel = 'noopener noreferrer';
    anchor.click();
  };

  const handleDownload = async () => {
    if (desktopBridge && updaterSupported && desktopBridge.downloadUpdate) {
      const res = await desktopBridge.downloadUpdate();
      if (!res.ok) {
        onNotify(res.error || 'Download failed.', 'error');
        setStatusTone('error');
        setStatusMessage(res.error || 'Download failed.');
      }
      return;
    }
    if (downloadUrl) {
      openExternal(downloadUrl);
    } else if (releaseUrl) {
      openExternal(releaseUrl);
    }
  };

  const handleInstall = async () => {
    if (!desktopBridge?.installUpdate) return;
    const res = await desktopBridge.installUpdate();
    if (!res.ok) {
      onNotify(res.error || 'Install failed.', 'error');
    }
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <div className="w-full max-w-lg rounded-2xl bg-[#0D1017] p-6 panel-border space-y-5 shadow-2xl">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#3B82F6]/15 text-[#60A5FA]">
              <Sparkles className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-white">Software Updates</h2>
              <p className="text-xs text-[#94A3B8]">
                Installed: <span className="font-mono text-white">v{installedVersion}</span> · Repo:{' '}
                <span className="font-mono text-[#CBD5E1]">{repo}</span>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close update dialog"
            className="rounded-lg p-1.5 text-[#94A3B8] hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="rounded-xl bg-[#090C12] p-4 panel-border space-y-3 text-xs">
          <div className="flex items-start gap-2.5">
            {checking ? (
              <RefreshCw className="h-4 w-4 animate-spin text-[#60A5FA] shrink-0 mt-0.5" />
            ) : statusTone === 'update' ? (
              <Download className="h-4 w-4 text-[#60A5FA] shrink-0 mt-0.5" />
            ) : statusTone === 'ok' ? (
              <CheckCircle2 className="h-4 w-4 text-[#4ADE80] shrink-0 mt-0.5" />
            ) : statusTone === 'error' ? (
              <AlertCircle className="h-4 w-4 text-[#FBBF24] shrink-0 mt-0.5" />
            ) : (
              <Sparkles className="h-4 w-4 text-[#94A3B8] shrink-0 mt-0.5" />
            )}
            <p className="text-[#E2E8F0] leading-relaxed">{statusMessage}</p>
          </div>

          <div className="flex items-center justify-between pt-2 border-t border-white/8">
            <span className="text-[#94A3B8]">Release Channel</span>
            <select
              value={channel}
              onChange={(e) => {
                const next = e.target.value as 'stable' | 'beta';
                setChannel(next);
                if (desktopBridge?.setUpdateChannel) {
                  void desktopBridge.setUpdateChannel(next);
                }
              }}
              className="rounded-lg bg-[#161E2E] px-2.5 py-1 text-xs text-white panel-border"
            >
              <option value="stable">Stable</option>
              <option value="beta">Beta / Pre-release</option>
            </select>
          </div>

          {progress !== null && (
            <div className="space-y-1 pt-1">
              <div className="flex justify-between text-[11px] text-[#94A3B8]">
                <span>Downloading installer...</span>
                <span>{progress}%</span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-[#161E2E] overflow-hidden">
                <div
                  className="h-full bg-[#4ADE80] transition-all duration-150"
                  style={{ width: `${progress}%` }}
                />
              </div>
            </div>
          )}

          {releaseNotes.trim() && (
            <div className="pt-2 border-t border-white/8 space-y-1">
              <p className="text-[11px] font-medium text-[#CBD5E1]">Release Notes</p>
              <pre className="text-[11px] text-[#94A3B8] whitespace-pre-wrap font-sans max-h-32 overflow-y-auto leading-relaxed">
                {releaseNotes}
              </pre>
            </div>
          )}

          {supportReason && !updaterSupported && (
            <p className="text-[11px] text-[#64748B] leading-relaxed pt-1 border-t border-white/8">
              {supportReason}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2.5">
          {releaseUrl && (
            <button
              type="button"
              onClick={() => openExternal(releaseUrl)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#161E2E] px-3.5 py-2 text-xs font-medium text-[#CBD5E1] panel-border hover:bg-[#1E2940] cursor-pointer"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              GitHub Releases
            </button>
          )}
          <button
            type="button"
            onClick={() => void handleCheck()}
            disabled={checking}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#161E2E] px-3.5 py-2 text-xs font-medium text-white panel-border hover:bg-[#1E2940] disabled:opacity-60 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${checking ? 'animate-spin' : ''}`} />
            Check Again
          </button>
          {latestVersion && !downloaded && (
            <button
              type="button"
              onClick={() => void handleDownload()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#3B82F6] px-4 py-2 text-xs font-medium text-white hover:bg-[#2563EB] cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              {updaterSupported ? `Download v${latestVersion}` : `Download v${latestVersion} Installer`}
            </button>
          )}
          {downloaded && (
            <button
              type="button"
              onClick={() => void handleInstall()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#4ADE80] px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-[#22C55E] cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              Install &amp; Restart
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
