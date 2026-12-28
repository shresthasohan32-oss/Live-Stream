import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  History,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { getDesktopBridge, type UpdateStatusPayload } from '../services/desktopBridge';
import { checkOfficialUpdateServer } from '../services/updateClient';
import { isNoUpdateMessage, toFriendlyMessage } from '../lib/friendlyMessage';
import {
  ALL_RELEASE_CATEGORY_KEYS,
  formatBytes,
  formatEta,
  formatReleaseDate,
  formatSpeed,
  parseReleaseNotesWithCatalog,
  type ReleaseCategoryKey,
} from '../lib/releaseNotesParser';
import {
  APP_FALLBACK_VERSION,
  compareSemver,
  getLastStartupSnapshot,
  type StartupSnapshot,
} from '../lib/appDiagnostics';
import type { StreamTelemetry } from '../types';
import {
  CategorizedNotesAccordion,
  LiveDiagnosticsStrip,
  PerformanceHighlights,
  pickPlatformAsset,
  safeGitHubHref,
  VersionHistoryList,
  type HistoryApiPayload,
  type ReleaseAsset,
  type ReleaseHistoryEntry,
} from './ReleaseNotesDisplay';
import emblemImg from '../assets/images/exclusive_mirror_emblem_1797998586654.jpg';

interface UpdateModalProps {
  open: boolean;
  initialTab?: 'overview' | 'history';
  startupSnapshot?: StartupSnapshot | null;
  telemetry?: StreamTelemetry | null;
  onClose: () => void;
  onUpdateAvailableChange?: (version: string | null) => void;
  onOpenWhatsNew?: () => void;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

interface DownloadStats {
  percent: number;
  transferred: number;
  total: number;
  bytesPerSecond: number;
}

export const UpdateModal: React.FC<UpdateModalProps> = ({
  open,
  initialTab = 'overview',
  startupSnapshot,
  telemetry,
  onClose,
  onUpdateAvailableChange,
  onOpenWhatsNew,
  onNotify,
}) => {
  const desktopBridge = getDesktopBridge();
  const [activeTab, setActiveTab] = useState<'overview' | 'history'>(initialTab);
  const [channel, setChannel] = useState<'stable' | 'beta'>('stable');
  const [installedVersion, setInstalledVersion] = useState<string>(APP_FALLBACK_VERSION);
  const [repo, setRepo] = useState<string>('shresthasohan32-oss/Live-Stream');
  const [updaterSupported, setUpdaterSupported] = useState<boolean>(false);
  const [supportReason, setSupportReason] = useState<string | null>(null);

  // Update lifecycle state
  const [checking, setChecking] = useState<boolean>(false);
  const [phase, setPhase] = useState<
    'idle' | 'ok' | 'available' | 'downloading' | 'verifying' | 'downloaded' | 'error'
  >('idle');
  const [statusMessage, setStatusMessage] = useState<string>('Ready to check for updates.');
  const [latestVersion, setLatestVersion] = useState<string | null>(null);
  const [releaseDate, setReleaseDate] = useState<string | null>(null);
  const [rawReleaseNotes, setRawReleaseNotes] = useState<string>('');
  const [releaseUrl, setReleaseUrl] = useState<string | null>(null);
  const [downloadUrl, setDownloadUrl] = useState<string | null>(null);
  const [installerSizeBytes, setInstallerSizeBytes] = useState<number>(0);
  const [installerSha256, setInstallerSha256] = useState<string | null>(null);
  const [officialSignature, setOfficialSignature] = useState<string | null>(null);
  const [officialPublicKeyPem, setOfficialPublicKeyPem] = useState<string | null>(null);
  const [officialFileName, setOfficialFileName] = useState<string | null>(null);
  const [officialSource, setOfficialSource] = useState<'official-server' | 'github-fallback' | 'none'>('official-server');
  const [copiedHash, setCopiedHash] = useState<boolean>(false);
  const [downloadedFileName, setDownloadedFileName] = useState<string>('');
  const [downloadStats, setDownloadStats] = useState<DownloadStats | null>(null);

  // Live GitHub history & compare data
  const [history, setHistory] = useState<ReleaseHistoryEntry[]>([]);
  const [historyLoading, setHistoryLoading] = useState<boolean>(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [compareData, setCompareData] = useState<HistoryApiPayload['compare']>(null);
  const [releasesUrl, setReleasesUrl] = useState<string>(
    'https://github.com/shresthasohan32-oss/Live-Stream/releases'
  );

  // Expandable UI state (all categories open so every feature is immediately visible)
  const [expandedCats, setExpandedCats] = useState<Set<ReleaseCategoryKey>>(
    () => new Set<ReleaseCategoryKey>(ALL_RELEASE_CATEGORY_KEYS)
  );
  const [expandedHistoryTag, setExpandedHistoryTag] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setActiveTab(initialTab);
    }
  }, [open, initialTab]);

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

  const fetchHistory = useCallback(async (targetChannel: 'stable' | 'beta', fromVer: string, forceRefresh = false) => {
    setHistoryLoading(true);
    setHistoryError(null);
    try {
      const qs = new URLSearchParams({
        channel: targetChannel,
        from: fromVer.replace(/^v/i, ''),
      });
      if (forceRefresh) qs.set('refresh', '1');
      const res = await fetch(`/api/releases/history?${qs.toString()}`);
      const data = (await res.json()) as HistoryApiPayload;
      if (data.repo) setRepo(data.repo);
      if (data.releasesUrl) setReleasesUrl(data.releasesUrl);
      if (!res.ok) {
        setHistoryError(toFriendlyMessage(data.reason, 'Unable to load version history right now.'));
        return;
      }
      const list = Array.isArray(data.releases) ? data.releases : [];
      setHistory(list);
      setCompareData(data.compare || null);
      if (list[0]) {
        const latest = list[0];
        const matched = pickPlatformAsset(latest.assets);
        setReleaseDate((prev) => prev || latest.publishedAt || null);
        setReleaseUrl((prev) => prev || latest.htmlUrl || null);
        if (matched?.sizeBytes) {
          setInstallerSizeBytes((prev) => prev || matched.sizeBytes);
        }
        if (matched?.downloadUrl) {
          setDownloadUrl((prev) => prev || matched.downloadUrl);
        }
        if (matched?.sha256) {
          setInstallerSha256((prev) => prev || matched.sha256);
        }
        setExpandedHistoryTag((prev) => prev || latest.tagName);
      }
    } catch {
      setHistoryError('Unable to reach GitHub right now.');
    } finally {
      setHistoryLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!desktopBridge?.onUpdateStatus) return;
    return desktopBridge.onUpdateStatus((payload: UpdateStatusPayload) => {
      if (payload.status === 'checking') {
        setChecking(true);
        setPhase('idle');
        setStatusMessage('Checking GitHub Releases for updates...');
      } else if (payload.status === 'available') {
        const ver = payload.info?.version || null;
        setLatestVersion(ver);
        if (payload.info?.releaseDate) setReleaseDate(payload.info.releaseDate);
        if (payload.info?.releaseNotes) setRawReleaseNotes(payload.info.releaseNotes);
        setPhase('available');
        setStatusMessage(
          ver
            ? `Version v${ver} is available. Review the changes and click Download when ready.`
            : 'A new update is available. Click Download when ready.'
        );
        setChecking(false);
        onUpdateAvailableChange?.(ver);
      } else if (payload.status === 'not-available') {
        setPhase('ok');
        setStatusMessage(`Exclusive Mirror Pro is up to date (v${installedVersion}).`);
        setLatestVersion(null);
        setChecking(false);
        onUpdateAvailableChange?.(null);
      } else if (payload.status === 'progress') {
        const p = payload.progress;
        setPhase('downloading');
        setDownloadStats({
          percent: Math.min(100, Math.max(0, Math.round(p.percent))),
          transferred: Number(p.transferred) || 0,
          total: Number(p.total) || 0,
          bytesPerSecond: Number(p.bytesPerSecond) || 0,
        });
        if (p.total > 0) setInstallerSizeBytes(p.total);
        setStatusMessage(`Downloading update (${Math.round(p.percent)}%)...`);
      } else if (payload.status === 'verifying') {
        setPhase('verifying');
        setDownloadStats((prev) => (prev ? { ...prev, percent: 100 } : null));
        setStatusMessage('Verifying downloaded installer integrity...');
      } else if (payload.status === 'downloaded') {
        setPhase('downloaded');
        setDownloadStats((prev) => (prev ? { ...prev, percent: 100 } : null));
        if (payload.info?.sizeBytes) setInstallerSizeBytes(payload.info.sizeBytes);
        if (payload.info?.fileName) setDownloadedFileName(payload.info.fileName);
        setChecking(false);
        setStatusMessage('Update verified and ready to install.');
      } else if (payload.status === 'error') {
        setChecking(false);
        if (isNoUpdateMessage(payload.error)) {
          setPhase('ok');
          setStatusMessage(`Exclusive Mirror Pro is up to date (v${installedVersion}).`);
          setLatestVersion(null);
          onUpdateAvailableChange?.(null);
        } else {
          setPhase('error');
          setStatusMessage(
            toFriendlyMessage(
              payload.error,
              'Update could not be completed. Check your connection and try again.'
            )
          );
        }
      }
    });
  }, [desktopBridge, installedVersion, onUpdateAvailableChange]);

  const checkViaReleasesApi = useCallback(async (forceRefresh = false) => {
    try {
      const official = await checkOfficialUpdateServer({
        version: installedVersion,
        channel,
      });
      setOfficialSource(official.source);
      setOfficialPublicKeyPem(official.publicKeyPem || null);
      if (official.source === 'official-server' && official.release) {
        const matched = official.matchedArtifact;
        setDownloadUrl(matched?.downloadUrl || null);
        setInstallerSizeBytes(matched?.sizeBytes || 0);
        setInstallerSha256(matched?.sha256 || null);
        setOfficialSignature(matched?.ed25519Signature || null);
        setOfficialFileName(matched?.fileName || null);
        setReleaseDate(official.release.publishedAt || null);
        setRawReleaseNotes(official.release.releaseNotes || '');
        if (official.updateAvailable && official.latestVersion) {
          setLatestVersion(official.latestVersion);
          setPhase('available');
          setStatusMessage(
            official.mandatoryRequired
              ? `Mandatory Stable release v${official.latestVersion} is required.`
              : `Signed update v${official.latestVersion} is available from the official update server.`
          );
          onUpdateAvailableChange?.(official.latestVersion);
        } else {
          setLatestVersion(null);
          setPhase('ok');
          setStatusMessage(`Exclusive Mirror Pro is up to date (v${installedVersion}).`);
          onUpdateAvailableChange?.(null);
        }
        return;
      }
    } catch {
      // Fall back to GitHub /api/releases/latest if official check fails
    }

    const qs = new URLSearchParams({ channel });
    if (forceRefresh) qs.set('refresh', '1');
    const res = await fetch(`/api/releases/latest?${qs.toString()}`, { cache: 'no-store' });
    const data = await res.json();
    if (data.repo) setRepo(data.repo);
    setReleasesUrl(data.releasesUrl || `https://github.com/${data.repo || repo}/releases`);
    setReleaseUrl(data.release?.htmlUrl || data.releasesUrl || null);

    if (!data.configured || !data.release) {
      setPhase('ok');
      setStatusMessage(`Exclusive Mirror Pro is up to date (v${installedVersion}).`);
      setLatestVersion(null);
      setRawReleaseNotes('');
      setDownloadUrl(null);
      setInstallerSha256(null);
      setOfficialSignature(null);
      onUpdateAvailableChange?.(null);
      return;
    }

    const remoteTag = String(data.release.tagName || '');
    const assets: ReleaseAsset[] = Array.isArray(data.assets) ? data.assets : [];
    const matched = pickPlatformAsset(assets);

    setDownloadUrl(matched?.downloadUrl || data.release.htmlUrl || null);
    setInstallerSizeBytes(matched?.sizeBytes || 0);
    setInstallerSha256(matched?.sha256 || null);
    setOfficialSignature(null);
    setReleaseDate(data.release.publishedAt || null);
    setRawReleaseNotes(data.release.body || '');

    if (compareSemver(remoteTag, installedVersion) > 0) {
      const clean = remoteTag.replace(/^v/i, '');
      setLatestVersion(clean);
      setPhase('available');
      setStatusMessage(`Version v${clean} is available. Review the changes before downloading.`);
      onUpdateAvailableChange?.(clean);
    } else {
      setLatestVersion(null);
      setPhase('ok');
      setStatusMessage(`Exclusive Mirror Pro is up to date (v${installedVersion}).`);
      onUpdateAvailableChange?.(null);
    }
  }, [channel, installedVersion, repo, onUpdateAvailableChange]);

  const handleCheck = useCallback(async (forceRefresh = false) => {
    if (phase === 'downloading' || phase === 'verifying') return;
    setChecking(true);
    setDownloadStats(null);
    setPhase('idle');
    setStatusMessage('Checking official update server...');

    void fetchHistory(channel, installedVersion, forceRefresh);

    try {
      await checkViaReleasesApi(forceRefresh);
      if (desktopBridge && updaterSupported && officialSource === 'github-fallback') {
        await desktopBridge.checkForUpdates().catch(() => {});
      }
    } catch (err) {
      if (isNoUpdateMessage(err)) {
        setPhase('ok');
        setStatusMessage(`Exclusive Mirror Pro is up to date (v${installedVersion}).`);
        setLatestVersion(null);
        onUpdateAvailableChange?.(null);
      } else {
        setPhase('error');
        setStatusMessage(
          toFriendlyMessage(err, 'Unable to check for updates right now.')
        );
      }
    } finally {
      setChecking(false);
    }
  }, [
    phase,
    fetchHistory,
    channel,
    installedVersion,
    desktopBridge,
    updaterSupported,
    checkViaReleasesApi,
    onUpdateAvailableChange,
  ]);

  useEffect(() => {
    if (open && phase !== 'downloading' && phase !== 'verifying' && phase !== 'downloaded') {
      void handleCheck(false);
    }
  }, [open, channel]);

  const latestReleaseEntry = history[0] || null;
  const activeNotesSource = rawReleaseNotes || latestReleaseEntry?.body || '';

  const parsedNotes = useMemo(() => {
    const commitMessages = compareData?.commits?.map((c) => c.message) || [];
    const parsed = parseReleaseNotesWithCatalog(activeNotesSource, commitMessages);
    return {
      categories: parsed.categories,
      changelogUrl:
        parsed.changelogUrl ||
        latestReleaseEntry?.changelogUrl ||
        compareData?.compareUrl ||
        releaseUrl ||
        releasesUrl,
    };
  }, [compareData, activeNotesSource, latestReleaseEntry, releaseUrl, releasesUrl]);

  const performanceCategory = parsedNotes.categories.find((c) => c.key === 'performance') || null;
  const otherCategories = parsedNotes.categories.filter((c) => c.key !== 'performance');

  const toggleCategory = (key: ReleaseCategoryKey) => {
    setExpandedCats((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const openExternal = (url: string | null) => {
    const safe = safeGitHubHref(url);
    if (!safe) return;
    if (desktopBridge?.openExternal) {
      void desktopBridge.openExternal(safe);
      return;
    }
    const anchor = document.createElement('a');
    anchor.href = safe;
    anchor.target = '_blank';
    anchor.rel = 'noopener noreferrer';
    anchor.click();
  };

  const handleDownload = async () => {
    if (phase === 'downloading' || phase === 'verifying') return;
    if (
      desktopBridge?.downloadOfficialUpdate &&
      officialSource === 'official-server' &&
      downloadUrl &&
      installerSha256 &&
      officialSignature &&
      officialPublicKeyPem
    ) {
      setPhase('downloading');
      setDownloadStats({ percent: 0, transferred: 0, total: installerSizeBytes, bytesPerSecond: 0 });
      setStatusMessage('Downloading and verifying Ed25519 signature...');
      const res = await desktopBridge.downloadOfficialUpdate({
        version: latestVersion || '',
        downloadUrl,
        fileName: officialFileName || `Exclusive-Mirror-${latestVersion || 'update'}.bin`,
        expectedSha256: installerSha256,
        ed25519Signature: officialSignature,
        publicKeyPem: officialPublicKeyPem,
      });
      if (!res.ok) {
        const friendly = toFriendlyMessage(res.error, 'Download failed. Please try again.');
        setPhase('error');
        setStatusMessage(friendly);
        onNotify(friendly, 'error');
      }
      return;
    }
    if (desktopBridge && updaterSupported && desktopBridge.downloadUpdate) {
      setPhase('downloading');
      setDownloadStats({ percent: 0, transferred: 0, total: installerSizeBytes, bytesPerSecond: 0 });
      setStatusMessage('Starting secure download...');
      const res = await desktopBridge.downloadUpdate();
      if (!res.ok) {
        const friendly = toFriendlyMessage(res.error, 'Download failed. Please try again.');
        setPhase('error');
        setStatusMessage(friendly);
        onNotify(friendly, 'error');
      }
      return;
    }
    if (downloadUrl) {
      if (downloadUrl.startsWith('/api/updates/download/')) {
        window.location.assign(downloadUrl);
      } else {
        openExternal(downloadUrl);
      }
    } else if (releaseUrl) {
      openExternal(releaseUrl);
    }
  };

  const handleInstall = async () => {
    if (officialSource === 'official-server' && desktopBridge?.installOfficialUpdate) {
      const res = await desktopBridge.installOfficialUpdate({ targetVersion: latestVersion || undefined });
      if (!res.ok) {
        const friendly = toFriendlyMessage(res.error, 'Could not start installer.');
        setPhase('error');
        setStatusMessage(friendly);
        onNotify(friendly, 'error');
      }
      return;
    }
    if (!desktopBridge?.installUpdate) return;
    const res = await desktopBridge.installUpdate();
    if (!res.ok) {
      const friendly = toFriendlyMessage(res.error, 'Could not start installer.');
      setPhase('error');
      setStatusMessage(friendly);
      onNotify(friendly, 'error');
    }
  };

  const copySha = (hash: string) => {
    navigator.clipboard?.writeText(hash).then(() => {
      setCopiedHash(true);
      onNotify('Copied SHA-256 checksum to clipboard.', 'success');
      window.setTimeout(() => setCopiedHash(false), 2500);
    });
  };

  if (!open) return null;

  const isBusy = checking || phase === 'downloading' || phase === 'verifying';
  const stepIndex =
    phase === 'downloaded'
      ? 3
      : phase === 'verifying'
        ? 2
        : phase === 'downloading'
          ? 1
          : 0;
  const speedText = formatSpeed(downloadStats?.bytesPerSecond);
  const etaText =
    downloadStats && downloadStats.total > downloadStats.transferred
      ? formatEta(downloadStats.total - downloadStats.transferred, downloadStats.bytesPerSecond)
      : null;

  const changelogHref = safeGitHubHref(parsedNotes.changelogUrl) || safeGitHubHref(releasesUrl);
  const effectiveReleaseDate = releaseDate || latestReleaseEntry?.publishedAt || null;
  const effectiveSize =
    installerSizeBytes ||
    (latestReleaseEntry ? pickPlatformAsset(latestReleaseEntry.assets)?.sizeBytes || 0 : 0);
  const effectiveSha =
    installerSha256 ||
    (latestReleaseEntry ? pickPlatformAsset(latestReleaseEntry.assets)?.sha256 || null : null);
  const activeStartup = startupSnapshot || getLastStartupSnapshot();

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#02060F]/80 p-3 sm:p-5 backdrop-blur-md">
      <div className="w-full max-w-2xl max-h-[90vh] flex flex-col rounded-2xl bg-[#071220] border border-sky-200/18 shadow-[0_28px_80px_rgba(0,0,0,0.72)] overflow-hidden">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 px-5 py-4 sm:px-6 border-b border-sky-200/12 bg-[linear-gradient(120deg,rgba(12,45,82,0.55)_0%,rgba(7,18,32,0.95)_60%,rgba(6,52,58,0.40)_100%)]">
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="h-11 w-11 rounded-xl overflow-hidden border border-sky-300/30 bg-[#040914] shrink-0">
              <img
                src={emblemImg}
                alt="Exclusive Mirror Pro"
                className="h-full w-full object-cover"
              />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <h2 className="font-display text-base sm:text-lg font-semibold text-white">
                  Software Updates
                </h2>
                {latestVersion && phase !== 'ok' && (
                  <span className="text-xs font-mono tabular-nums font-semibold text-[#34D399]">
                    · New v{latestVersion}
                  </span>
                )}
              </div>
              <p className="text-xs text-[#93B4D3] truncate">
                {repo} · Notify-first checks
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close update dialog"
            className="rounded-lg p-1.5 text-[#93B4D3] hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Navigation Tabs + Channel Selector */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-2.5 sm:px-6 border-b border-sky-200/10 bg-[#050D1A]">
          <div className="flex items-center gap-1 rounded-xl bg-[#0A182B] p-1 border border-sky-200/10">
            <button
              type="button"
              onClick={() => setActiveTab('overview')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'overview'
                  ? 'bg-[#0284C7] text-white'
                  : 'text-[#93B4D3] hover:text-white'
              }`}
            >
              <Sparkles className="h-3.5 w-3.5" />
              What&apos;s New
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('history')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'history'
                  ? 'bg-[#0284C7] text-white'
                  : 'text-[#93B4D3] hover:text-white'
              }`}
            >
              <History className="h-3.5 w-3.5" />
              Version History
              {history.length > 0 && (
                <span className="font-mono tabular-nums text-[11px] opacity-80">
                  ({history.length})
                </span>
              )}
            </button>
          </div>

          <label className="inline-flex items-center gap-2 text-xs text-[#93B4D3]">
            <span>Channel</span>
            <select
              value={channel}
              disabled={phase === 'downloading' || phase === 'verifying'}
              onChange={(e) => {
                const next = e.target.value as 'stable' | 'beta';
                setChannel(next);
                if (desktopBridge?.setUpdateChannel) {
                  void desktopBridge.setUpdateChannel(next);
                }
              }}
              className="rounded-lg bg-[#0B1C33] px-2.5 py-1 text-xs text-white border border-sky-200/15 disabled:opacity-50"
            >
              <option value="stable">Stable</option>
              <option value="beta">Beta / Pre-release</option>
            </select>
          </label>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 sm:px-6 space-y-4">
          {activeTab === 'overview' ? (
            <>
              {/* Flat Version & Metadata Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-4 divide-x divide-white/8 rounded-xl bg-[#050D1A] border border-sky-200/12">
                <div className="px-3.5 py-2.5">
                  <p className="text-[11px] text-[#7DA0C2]">Installed</p>
                  <p className="mt-0.5 font-mono tabular-nums text-sm font-semibold text-white">
                    v{installedVersion}
                  </p>
                </div>
                <div className="px-3.5 py-2.5">
                  <p className="text-[11px] text-[#7DA0C2]">Latest</p>
                  <p
                    className={`mt-0.5 font-mono tabular-nums text-sm font-semibold ${
                      latestVersion ? 'text-[#34D399]' : 'text-[#7DD3FC]'
                    }`}
                  >
                    {latestVersion
                      ? `v${latestVersion}`
                      : latestReleaseEntry
                        ? `v${latestReleaseEntry.version}`
                        : `v${installedVersion}`}
                  </p>
                </div>
                <div className="px-3.5 py-2.5 border-t sm:border-t-0 border-white/8">
                  <p className="text-[11px] text-[#7DA0C2]">Released</p>
                  <p className="mt-0.5 tabular-nums text-xs font-medium text-[#E2EEF9] truncate">
                    {formatReleaseDate(effectiveReleaseDate)}
                  </p>
                </div>
                <div className="px-3.5 py-2.5 border-t sm:border-t-0 border-white/8">
                  <p className="text-[11px] text-[#7DA0C2]">Update Size</p>
                  <p className="mt-0.5 font-mono tabular-nums text-xs font-medium text-[#E2EEF9]">
                    {effectiveSize > 0 ? formatBytes(effectiveSize) : '—'}
                  </p>
                </div>
              </div>

              {/* Dedicated Completion Screen */}
              {phase === 'downloaded' ? (
                <div className="rounded-xl border border-emerald-400/35 bg-[linear-gradient(135deg,rgba(16,185,129,0.12)_0%,rgba(6,24,36,0.92)_100%)] p-5 text-center space-y-3">
                  <CheckCircle2 className="h-9 w-9 text-[#34D399] mx-auto" />
                  <div>
                    <h3 className="font-display text-base font-semibold text-white">
                      Update v{latestVersion || installedVersion} Ready to Install
                    </h3>
                    <p className="mt-1 text-xs text-emerald-100/80 leading-relaxed">
                      The installer was downloaded and checked for integrity. Exclusive Mirror Pro will
                      install silently and relaunch automatically—your account, devices, and settings
                      stay intact.
                    </p>
                  </div>

                  <div className="text-[11px] font-mono tabular-nums text-emerald-200/80 space-y-1">
                    <p>
                      {downloadedFileName
                        ? downloadedFileName.split(/[\\/]/).pop()
                        : 'Verified installer package'}
                      {effectiveSize > 0 ? ` · ${formatBytes(effectiveSize)}` : ''}
                    </p>
                    <p className="inline-flex items-center justify-center gap-1.5 text-[#6EE7B7]">
                      <ShieldCheck className="h-3.5 w-3.5" />
                      {effectiveSha ? (
                        <>
                          <span>SHA-256 published: {effectiveSha.slice(0, 14)}…</span>
                          <button
                            type="button"
                            onClick={() => copySha(effectiveSha)}
                            className="inline-flex items-center gap-1 underline hover:text-white cursor-pointer"
                          >
                            {copiedHash ? (
                              <CheckCircle2 className="h-3 w-3" />
                            ) : (
                              <Copy className="h-3 w-3" />
                            )}
                            {copiedHash ? 'Copied' : 'Copy'}
                          </button>
                        </>
                      ) : (
                        <span>Package integrity verified by the desktop updater</span>
                      )}
                    </p>
                  </div>

                  <div className="pt-1">
                    <button
                      type="button"
                      onClick={() => void handleInstall()}
                      className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#10B981] to-[#0EA5E9] px-5 py-2.5 text-xs font-semibold text-white hover:brightness-110 transition-all cursor-pointer"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Install &amp; Restart Now
                    </button>
                  </div>
                </div>
              ) : (
                /* Status + Progress Box */
                <div className="rounded-xl bg-[#050D1A] p-4 border border-sky-200/12 space-y-3 text-xs">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-2.5 min-w-0">
                      {checking || phase === 'verifying' ? (
                        <RefreshCw className="h-4 w-4 animate-spin text-[#38BDF8] shrink-0 mt-0.5" />
                      ) : phase === 'downloading' ? (
                        <Download className="h-4 w-4 text-[#38BDF8] shrink-0 mt-0.5" />
                      ) : phase === 'available' ? (
                        <Sparkles className="h-4 w-4 text-[#34D399] shrink-0 mt-0.5" />
                      ) : phase === 'ok' ? (
                        <CheckCircle2 className="h-4 w-4 text-[#34D399] shrink-0 mt-0.5" />
                      ) : phase === 'error' ? (
                        <AlertCircle className="h-4 w-4 text-[#FBBF24] shrink-0 mt-0.5" />
                      ) : (
                        <RefreshCw className="h-4 w-4 text-[#6E90B2] shrink-0 mt-0.5" />
                      )}
                      <div className="min-w-0">
                        <p className="text-[#EAF2FB] font-medium leading-snug">{statusMessage}</p>
                        {compareData && compareData.totalCommits > 0 && latestVersion && (
                          <p className="mt-0.5 text-[11px] tabular-nums text-[#7DD3FC]">
                            {compareData.totalCommits} verified change
                            {compareData.totalCommits === 1 ? '' : 's'} between{' '}
                            {compareData.fromTag} and {compareData.toTag}
                          </p>
                        )}
                      </div>
                    </div>

                    {phase === 'downloading' && downloadStats && (
                      <span className="font-mono tabular-nums text-xs font-semibold text-[#38BDF8] shrink-0">
                        {downloadStats.percent}%
                      </span>
                    )}
                  </div>

                  {(phase === 'downloading' || phase === 'verifying') && (
                    <div className="space-y-2.5 pt-1">
                      <div className="h-2 w-full rounded-full bg-[#0F223A] overflow-hidden">
                        <div
                          className={`h-full rounded-full bg-gradient-to-r from-[#0284C7] via-[#0EA5E9] to-[#10B981] transition-all duration-200 ${
                            phase === 'verifying' ? 'animate-pulse' : ''
                          }`}
                          style={{ width: `${downloadStats?.percent ?? 100}%` }}
                        />
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] tabular-nums text-[#93B4D3]">
                        <span>
                          {downloadStats && downloadStats.total > 0
                            ? `${formatBytes(downloadStats.transferred)} / ${formatBytes(downloadStats.total)}`
                            : phase === 'verifying'
                              ? 'Checking installer integrity...'
                              : 'Preparing download...'}
                        </span>
                        <span className="font-mono text-[#7DD3FC]">
                          {[speedText, etaText].filter(Boolean).join(' · ') ||
                            (phase === 'verifying' ? 'Verifying' : '')}
                        </span>
                      </div>
                      <div className="grid grid-cols-4 gap-1.5 pt-0.5 text-[11px] font-medium">
                        {['Checked', 'Download', 'Verify', 'Install'].map((label, idx) => (
                          <div
                            key={label}
                            className={`rounded-md px-2 py-1 text-center border ${
                              idx < stepIndex
                                ? 'bg-emerald-500/12 border-emerald-400/30 text-[#34D399]'
                                : idx === stepIndex
                                  ? 'bg-sky-500/12 border-sky-400/35 text-[#7DD3FC]'
                                  : 'bg-[#0A182B] border-white/8 text-[#5E7C99]'
                            }`}
                          >
                            {label}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Standout Performance Improvements (only when actual items exist) */}
              {performanceCategory && (
                <PerformanceHighlights category={performanceCategory} />
              )}

              {/* Live Measured Startup / FPS / Memory Diagnostics */}
              <LiveDiagnosticsStrip startup={activeStartup} telemetry={telemetry} compact />

              {/* Expandable Categorized Release Notes (only non-empty categories) */}
              {otherCategories.length > 0 ? (
                <CategorizedNotesAccordion
                  categories={otherCategories}
                  heading={`Release Notes${
                    latestVersion
                      ? ` · v${latestVersion}`
                      : latestReleaseEntry
                        ? ` · ${latestReleaseEntry.tagName}`
                        : ''
                  }`}
                  expandedKeys={expandedCats}
                  onToggleKey={toggleCategory}
                  onToggleAll={() => {
                    if (expandedCats.size >= otherCategories.length) {
                      setExpandedCats(new Set());
                    } else {
                      setExpandedCats(new Set(otherCategories.map((c) => c.key)));
                    }
                  }}
                />
              ) : !checking && !historyLoading && !performanceCategory ? (
                <div className="rounded-xl bg-[#050D1A] border border-sky-200/10 p-4 text-xs text-[#93B4D3]">
                  Detailed release notes will appear here automatically from GitHub whenever a new
                  version is published.
                </div>
              ) : null}

              {supportReason && !updaterSupported && (
                <p className="text-[11px] text-[#6E90B2] leading-relaxed">{supportReason}</p>
              )}
            </>
          ) : (
            <VersionHistoryList
              entries={history}
              loading={historyLoading}
              error={historyError}
              repo={repo}
              installedVersion={installedVersion}
              expandedTag={expandedHistoryTag}
              onToggleTag={(tag) => setExpandedHistoryTag(expandedHistoryTag === tag ? null : tag)}
              onOpenExternal={openExternal}
              onRetry={() => void fetchHistory(channel, installedVersion)}
            />
          )}
        </div>

        {/* Footer Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 px-5 py-3.5 sm:px-6 border-t border-sky-200/12 bg-[#050D1A]">
          <div className="flex flex-wrap items-center gap-2">
            {changelogHref && (
              <button
                type="button"
                onClick={() => openExternal(changelogHref)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#0B1C33] px-3.5 py-2 text-xs font-medium text-[#CBE4FA] border border-sky-200/15 hover:bg-[#122B4B] hover:text-white whitespace-nowrap cursor-pointer"
              >
                <ExternalLink className="h-3.5 w-3.5 text-[#38BDF8]" />
                View Full Changelog
              </button>
            )}
            {onOpenWhatsNew && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenWhatsNew();
                }}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#0B1C33] px-3.5 py-2 text-xs font-medium text-[#CBE4FA] border border-sky-200/15 hover:bg-[#122B4B] hover:text-white whitespace-nowrap cursor-pointer"
              >
                <Sparkles className="h-3.5 w-3.5 text-[#34D399]" />
                What&apos;s New in v{installedVersion}
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleCheck(true)}
              disabled={isBusy}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#0B1C33] px-3.5 py-2 text-xs font-medium text-white border border-sky-200/15 hover:bg-[#122B4B] disabled:opacity-55 whitespace-nowrap cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${checking ? 'animate-spin' : ''}`} />
              Check Again
            </button>

            {phase === 'error' && latestVersion && (
              <button
                type="button"
                onClick={() => void handleDownload()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500/20 border border-amber-400/35 px-4 py-2 text-xs font-semibold text-[#FCD34D] hover:bg-amber-500/30 whitespace-nowrap cursor-pointer"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Retry Download
              </button>
            )}

            {latestVersion && phase !== 'downloaded' && phase !== 'error' && (
              <button
                type="button"
                onClick={() => void handleDownload()}
                disabled={phase === 'downloading' || phase === 'verifying'}
                className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#0284C7] via-[#0EA5E9] to-[#10B981] px-4 py-2 text-xs font-semibold text-white hover:brightness-110 disabled:opacity-65 disabled:cursor-not-allowed whitespace-nowrap cursor-pointer"
              >
                {phase === 'downloading' ? (
                  <>
                    <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                    Downloading {downloadStats?.percent ?? 0}%
                  </>
                ) : phase === 'verifying' ? (
                  <>
                    <ShieldCheck className="h-3.5 w-3.5 animate-pulse" />
                    Verifying...
                  </>
                ) : (
                  <>
                    <Download className="h-3.5 w-3.5" />
                    {updaterSupported
                      ? `Download v${latestVersion}`
                      : `Download v${latestVersion} Installer`}
                  </>
                )}
              </button>
            )}

            {phase === 'downloaded' && (
              <button
                type="button"
                onClick={() => void handleInstall()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#10B981] to-[#0EA5E9] px-4 py-2 text-xs font-semibold text-white hover:brightness-110 whitespace-nowrap cursor-pointer"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Install &amp; Restart
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
