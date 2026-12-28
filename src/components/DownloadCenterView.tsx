import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Apple,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  FileCode,
  History,
  Info,
  Laptop,
  Monitor,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Terminal,
} from 'lucide-react';
import { getDesktopBridge } from '../services/desktopBridge';
import { toFriendlyMessage } from '../lib/friendlyMessage';
import {
  ALL_RELEASE_CATEGORY_KEYS,
  formatBytes,
  formatReleaseDate,
  parseReleaseNotesWithCatalog,
  type ReleaseCategoryKey,
} from '../lib/releaseNotesParser';
import {
  CategorizedNotesAccordion,
  PerformanceHighlights,
  safeGitHubHref,
  VersionHistoryList,
  type HistoryApiPayload,
  type ReleaseHistoryEntry,
} from './ReleaseNotesDisplay';

interface DownloadCenterViewProps {
  installedVersion?: string;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
  onInstallPwa?: () => void;
}

type PlatformTab = 'windows' | 'macos' | 'linux';
type ReleaseChannel = 'stable' | 'beta';
type ViewTab = 'latest' | 'history';

interface LiveAsset {
  name: string;
  platform: PlatformTab;
  arch: string;
  format: string;
  sizeBytes: number;
  downloadUrl: string;
  downloadCount: number;
  sha256: string | null;
}

interface LiveReleaseResponse {
  configured: boolean;
  repo: string | null;
  channel: ReleaseChannel;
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
  assets: LiveAsset[];
}

function describeFormat(format: string, platform: PlatformTab): string {
  const upper = format.toUpperCase();
  if (platform === 'windows') {
    if (upper === 'EXE') return 'Standard NSIS Installer';
    if (upper === 'MSI') return 'Windows Installer Package (MSI)';
    if (upper === 'ZIP') return 'Portable Archive';
  } else if (platform === 'macos') {
    if (upper === 'DMG') return 'macOS Disk Image Installer';
    if (upper === 'ZIP') return 'macOS Application Archive';
  } else if (platform === 'linux') {
    if (upper === 'APPIMAGE') return 'Portable Executable (AppImage)';
    if (upper === 'DEB') return 'Debian / Ubuntu Package';
    if (upper === 'RPM') return 'Fedora / RHEL Package';
  }
  return `${upper} Installer`;
}

export const DownloadCenterView: React.FC<DownloadCenterViewProps> = ({
  installedVersion,
  onNotify,
  onInstallPwa,
}) => {
  const desktopBridge = getDesktopBridge();
  const [viewTab, setViewTab] = useState<ViewTab>('latest');
  const [activeTab, setActiveTab] = useState<PlatformTab>('windows');
  const [channel, setChannel] = useState<ReleaseChannel>('stable');
  const [detectedOs, setDetectedOs] = useState<string>('Detecting...');
  const [detectedArch, setDetectedArch] = useState<string>('x64');
  const [copiedHash, setCopiedHash] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [releaseData, setReleaseData] = useState<LiveReleaseResponse | null>(null);

  // Version history state
  const [history, setHistory] = useState<ReleaseHistoryEntry[]>([]);
  const [historyLoading, setHistoryLoading] = useState<boolean>(true);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [expandedHistoryTag, setExpandedHistoryTag] = useState<string | null>(null);
  const [expandedCats, setExpandedCats] = useState<Set<ReleaseCategoryKey>>(
    () => new Set<ReleaseCategoryKey>(ALL_RELEASE_CATEGORY_KEYS)
  );

  useEffect(() => {
    const userAgent = navigator.userAgent.toLowerCase();
    const platform =
      (navigator as unknown as { userAgentData?: { platform?: string } }).userAgentData?.platform?.toLowerCase() ||
      navigator.platform.toLowerCase();

    if (platform.includes('win') || userAgent.includes('windows')) {
      setActiveTab('windows');
      setDetectedOs('Windows');
    } else if (platform.includes('mac') || userAgent.includes('macintosh')) {
      setActiveTab('macos');
      setDetectedOs('macOS');
    } else if (platform.includes('linux') || userAgent.includes('linux')) {
      setActiveTab('linux');
      setDetectedOs('Linux');
    } else {
      setDetectedOs('Desktop Web');
    }

    if (userAgent.includes('arm') || userAgent.includes('aarch64')) {
      setDetectedArch('ARM64');
    } else {
      setDetectedArch('x64');
    }
  }, []);

  const loadReleases = useCallback(
    async (targetChannel: ReleaseChannel, forceRefresh = false) => {
      setLoading(true);
      setHistoryLoading(true);
      setFetchError(null);
      setHistoryError(null);

      const latestQs = new URLSearchParams({ channel: targetChannel });
      const historyQs = new URLSearchParams({ channel: targetChannel });
      if (installedVersion) historyQs.set('from', installedVersion.replace(/^v/i, ''));
      if (forceRefresh) {
        latestQs.set('refresh', '1');
        historyQs.set('refresh', '1');
      }

      const [latestResult, historyResult] = await Promise.allSettled([
        fetch(`/api/releases/latest?${latestQs.toString()}`),
        fetch(`/api/releases/history?${historyQs.toString()}`),
      ]);

      if (latestResult.status === 'fulfilled') {
        try {
          const data = (await latestResult.value.json()) as LiveReleaseResponse;
          if (!latestResult.value.ok) {
            setReleaseData(data);
            setFetchError(
              toFriendlyMessage(
                data.reason,
                'Releases are temporarily unavailable. Please try again shortly.'
              )
            );
          } else {
            setReleaseData(data);
          }
        } catch (err) {
          setFetchError(
            toFriendlyMessage(err, 'Unable to load available downloads right now.')
          );
          setReleaseData(null);
        }
      } else {
        setFetchError('Unable to load available downloads right now.');
        setReleaseData(null);
      }
      setLoading(false);

      if (historyResult.status === 'fulfilled') {
        try {
          const hData = (await historyResult.value.json()) as HistoryApiPayload;
          if (!historyResult.value.ok) {
            setHistoryError(
              toFriendlyMessage(hData.reason, 'Unable to load version history right now.')
            );
          } else {
            const list = Array.isArray(hData.releases) ? hData.releases : [];
            setHistory(list);
            if (list[0]) {
              setExpandedHistoryTag((prev) => prev || list[0].tagName);
            }
          }
        } catch {
          setHistoryError('Unable to load version history right now.');
        }
      } else {
        setHistoryError('Unable to reach GitHub right now.');
      }
      setHistoryLoading(false);
    },
    [installedVersion]
  );

  useEffect(() => {
    void loadReleases(channel);
  }, [channel, loadReleases]);

  const copyChecksum = (hash: string) => {
    navigator.clipboard?.writeText(hash).then(() => {
      setCopiedHash(hash);
      onNotify('Copied SHA-256 checksum to clipboard.', 'success');
      window.setTimeout(() => setCopiedHash(null), 3000);
    });
  };

  const openExternal = (url: string) => {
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

  const activeAssets = (releaseData?.assets || []).filter((a) => a.platform === activeTab);
  const countByPlatform = (plat: PlatformTab) =>
    (releaseData?.assets || []).filter((a) => a.platform === plat).length;

  const publishedDateLabel = releaseData?.release?.publishedAt
    ? formatReleaseDate(releaseData.release.publishedAt)
    : null;

  const releasesPageUrl = safeGitHubHref(
    releaseData?.release?.htmlUrl || releaseData?.releasesUrl
  );

  const parsedLatest = useMemo(() => {
    const body = releaseData?.release?.body || '';
    const parsed = parseReleaseNotesWithCatalog(body);
    return {
      categories: parsed.categories,
      changelogUrl: safeGitHubHref(parsed.changelogUrl) || releasesPageUrl,
    };
  }, [releaseData?.release?.body, releasesPageUrl]);

  const performanceCategory =
    parsedLatest.categories.find((c) => c.key === 'performance') || null;
  const otherCategories = parsedLatest.categories.filter((c) => c.key !== 'performance');

  const toggleCategory = (key: ReleaseCategoryKey) => {
    setExpandedCats((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const repoName = releaseData?.repo || 'shresthasohan32-oss/Live-Stream';

  return (
    <div className="space-y-6 max-w-6xl mx-auto">
      {/* Header Banner */}
      <div className="rounded-2xl bg-[linear-gradient(125deg,#07162A_0%,#0B1F38_55%,#071A26_100%)] p-6 sm:p-8 panel-border space-y-6">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div className="space-y-2 min-w-0">
            <p className="text-xs font-medium tabular-nums text-[#38BDF8]">
              {releaseData?.release
                ? `Published Release ${releaseData.release.tagName}${
                    releaseData.release.prerelease ? ' · Pre-release' : ''
                  }${publishedDateLabel ? ` · ${publishedDateLabel}` : ''}`
                : 'Live GitHub Releases Feed'}
            </p>
            <h1 className="font-display text-2xl sm:text-3xl font-bold text-white tracking-tight text-balance">
              Download Exclusive Mirror Pro
            </h1>
            <p className="text-sm text-[#93B4D3] max-w-2xl leading-relaxed">
              Installers, categorized release notes, and published SHA-256 checksums load live from
              GitHub Releases.
            </p>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 shrink-0">
            {onInstallPwa && (
              <button
                type="button"
                onClick={onInstallPwa}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#0C2542] px-4 py-2.5 text-xs font-semibold text-[#7DD3FC] panel-border hover:bg-[#133459] transition-colors whitespace-nowrap cursor-pointer"
              >
                <Download className="h-4 w-4" />
                Install Web App
              </button>
            )}
            {releasesPageUrl && (
              <button
                type="button"
                onClick={() => openExternal(releasesPageUrl)}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#0284C7] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#0369A1] transition-colors whitespace-nowrap cursor-pointer"
              >
                <ExternalLink className="h-4 w-4" />
                GitHub Releases
              </button>
            )}
          </div>
        </div>

        {/* System metadata row (zero-pill inline separators) */}
        <div className="pt-5 border-t border-white/10 flex flex-wrap items-center justify-between gap-4 text-xs text-[#93B4D3]">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <span className="inline-flex items-center gap-2">
              <Laptop className="h-3.5 w-3.5 text-[#38BDF8]" />
              System: <strong className="text-white font-semibold">{detectedOs} ({detectedArch})</strong>
            </span>
            <span className="inline-flex items-center gap-2">
              <ShieldCheck className="h-3.5 w-3.5 text-[#34D399]" />
              Integrity: <span className="text-[#E2EEF9]">Live SHA-256 checksums</span>
            </span>
            <span className="font-mono text-[#CBD5E1]">{repoName}</span>
          </div>

          <div className="flex items-center gap-2">
            <select
              value={channel}
              onChange={(e) => setChannel(e.target.value as ReleaseChannel)}
              className="rounded-lg bg-[#050D1A] px-3 py-1.5 text-xs text-white panel-border"
              aria-label="Release channel"
            >
              <option value="stable">Stable Channel</option>
              <option value="beta">Beta / Pre-release</option>
            </select>
            <button
              type="button"
              onClick={() => void loadReleases(channel, true)}
              disabled={loading || historyLoading}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0D213B] px-3 py-1.5 text-xs font-medium text-[#E2EEF9] panel-border hover:bg-[#143054] disabled:opacity-60 whitespace-nowrap cursor-pointer"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${loading || historyLoading ? 'animate-spin' : ''}`}
              />
              Refresh
            </button>
          </div>
        </div>
      </div>

      {/* Section Switcher: Latest Release vs Version History */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/10 pb-3">
        <div className="inline-flex items-center gap-1 rounded-xl bg-[#081322] p-1 panel-border">
          <button
            type="button"
            onClick={() => setViewTab('latest')}
            className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              viewTab === 'latest'
                ? 'bg-[#0284C7] text-white'
                : 'text-[#93B4D3] hover:text-white'
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" />
            Latest Release
          </button>
          <button
            type="button"
            onClick={() => setViewTab('history')}
            className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              viewTab === 'history'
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

        {parsedLatest.changelogUrl && (
          <button
            type="button"
            onClick={() => openExternal(parsedLatest.changelogUrl!)}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#38BDF8] hover:text-[#7DD3FC] whitespace-nowrap cursor-pointer"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            View Full Changelog
          </button>
        )}
      </div>

      {viewTab === 'history' ? (
        <VersionHistoryList
          entries={history}
          loading={historyLoading}
          error={historyError}
          repo={repoName}
          installedVersion={installedVersion}
          expandedTag={expandedHistoryTag}
          onToggleTag={(tag) => setExpandedHistoryTag(expandedHistoryTag === tag ? null : tag)}
          onOpenExternal={openExternal}
          onRetry={() => void loadReleases(channel)}
          onCopyChecksum={copyChecksum}
          copiedHash={copiedHash}
          preferredPlatform={activeTab}
        />
      ) : (
        <>
          {/* Platform Selection Tabs */}
          <div className="flex items-center gap-2 flex-wrap">
            {(
              [
                { id: 'windows', label: 'Windows', icon: <Monitor className="h-4 w-4 text-[#38BDF8]" /> },
                { id: 'macos', label: 'macOS', icon: <Apple className="h-4 w-4 text-[#E2EEF9]" /> },
                { id: 'linux', label: 'Linux', icon: <Terminal className="h-4 w-4 text-[#34D399]" /> },
              ] as const
            ).map((plat) => (
              <button
                key={plat.id}
                type="button"
                onClick={() => setActiveTab(plat.id)}
                className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  activeTab === plat.id
                    ? 'bg-[#0F2542] text-white panel-border'
                    : 'text-[#93B4D3] hover:text-white hover:bg-white/5'
                }`}
              >
                {plat.icon}
                <span>{plat.label}</span>
                {releaseData?.release && (
                  <span className="font-mono tabular-nums text-[11px] text-[#7DA0C2]">
                    ({countByPlatform(plat.id)})
                  </span>
                )}
                {detectedOs.toLowerCase() === plat.id && (
                  <span className="text-[11px] text-[#38BDF8]">· Detected</span>
                )}
              </button>
            ))}
          </div>

          {/* Live Release Status & Artifacts */}
          {loading ? (
            <div className="space-y-3">
              <div className="h-24 rounded-xl bg-[#081322] panel-border animate-pulse" />
              <div className="h-24 rounded-xl bg-[#081322] panel-border animate-pulse" />
              <p className="flex items-center justify-center gap-2 text-xs text-[#93B4D3] pt-1">
                <RefreshCw className="h-3.5 w-3.5 animate-spin text-[#38BDF8]" />
                Checking published releases...
              </p>
            </div>
          ) : fetchError ? (
            <div className="rounded-xl bg-[#081322] p-5 panel-border flex flex-wrap items-center justify-between gap-4 text-xs">
              <div className="flex items-start gap-3">
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-[#FBBF24]" />
                <div className="space-y-1">
                  <p className="font-semibold text-white">Downloads unavailable right now</p>
                  <p className="text-[#93B4D3] leading-relaxed">{fetchError}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void loadReleases(channel)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0D213B] px-3 py-1.5 text-xs font-medium text-white panel-border hover:bg-[#143054] cursor-pointer"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Retry
              </button>
            </div>
          ) : !releaseData?.configured ? (
            <div className="rounded-xl bg-[#081322] p-6 panel-border flex items-start gap-3 text-xs">
              <Info className="h-5 w-5 text-[#38BDF8] shrink-0 mt-0.5" />
              <div className="space-y-1.5">
                <h3 className="text-sm font-semibold text-white">
                  No GitHub Releases repository connected yet
                </h3>
                <p className="text-[#93B4D3] leading-relaxed">
                  {releaseData?.reason ||
                    'Set GITHUB_REPOSITORY (owner/repo) in your server environment to display published installers and checksums.'}
                </p>
              </div>
            </div>
          ) : !releaseData.release ? (
            <div className="rounded-xl bg-[#081322] p-6 panel-border flex items-start gap-3 text-xs">
              <Info className="h-5 w-5 text-[#38BDF8] shrink-0 mt-0.5" />
              <div className="space-y-1.5">
                <h3 className="text-sm font-semibold text-white">No published release available yet</h3>
                <p className="text-[#93B4D3] leading-relaxed">
                  {releaseData.reason ||
                    `No published ${channel} release found on ${releaseData.repo}.`}
                </p>
                {releaseData.releasesUrl && (
                  <button
                    type="button"
                    onClick={() => openExternal(releaseData.releasesUrl!)}
                    className="inline-flex items-center gap-1.5 text-[#38BDF8] hover:text-[#7DD3FC] font-medium pt-1 cursor-pointer"
                  >
                    Open {releaseData.repo} Releases
                    <ExternalLink className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="space-y-5">
              {activeAssets.length === 0 ? (
                <div className="rounded-xl bg-[#081322] p-6 panel-border text-xs text-[#93B4D3]">
                  Release{' '}
                  <span className="text-white font-mono">{releaseData.release.tagName}</span> does
                  not include published installers for{' '}
                  <span className="text-white capitalize">{activeTab}</span> yet.
                </div>
              ) : (
                <div className="divide-y divide-white/8 rounded-xl bg-[#081322] panel-border overflow-hidden">
                  {activeAssets.map((art) => {
                    const isRecommended =
                      detectedOs.toLowerCase() === art.platform &&
                      (art.arch.toLowerCase() === detectedArch.toLowerCase() ||
                        art.arch === 'Universal');

                    return (
                      <div
                        key={art.name}
                        className={`p-5 flex flex-col md:flex-row md:items-center justify-between gap-4 transition-colors ${
                          isRecommended ? 'bg-[#0A1C33]/75' : ''
                        }`}
                      >
                        <div className="space-y-1.5 min-w-0">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                            <span className="font-mono text-xs font-semibold text-[#38BDF8]">
                              {art.format}
                            </span>
                            <h3 className="text-sm font-semibold text-white truncate">
                              {art.name}
                            </h3>
                            {isRecommended && (
                              <span className="text-xs font-medium text-[#34D399]">
                                · Recommended
                              </span>
                            )}
                          </div>
                          <p className="text-xs tabular-nums text-[#93B4D3]">
                            {describeFormat(art.format, art.platform)} · {art.arch} ·{' '}
                            {formatBytes(art.sizeBytes)}
                            {publishedDateLabel ? ` · ${publishedDateLabel}` : ''}
                          </p>
                          <div className="flex flex-wrap items-center gap-2 pt-0.5 text-[11px] text-[#7DA0C2]">
                            <span>SHA-256:</span>
                            {art.sha256 ? (
                              <>
                                <code className="font-mono tabular-nums text-[10px] text-[#CBD5E1] bg-[#050D1A] px-2 py-0.5 rounded truncate max-w-xs sm:max-w-md">
                                  {art.sha256}
                                </code>
                                <button
                                  type="button"
                                  onClick={() => copyChecksum(art.sha256!)}
                                  title="Copy SHA-256 checksum"
                                  className="inline-flex items-center gap-1 text-[#38BDF8] hover:text-[#7DD3FC] cursor-pointer"
                                >
                                  {copiedHash === art.sha256 ? (
                                    <CheckCircle2 className="h-3.5 w-3.5 text-[#34D399]" />
                                  ) : (
                                    <Copy className="h-3.5 w-3.5" />
                                  )}
                                  {copiedHash === art.sha256 ? 'Copied' : 'Copy'}
                                </button>
                              </>
                            ) : (
                              <span className="italic">Not published for this asset</span>
                            )}
                          </div>
                        </div>

                        <div className="shrink-0">
                          <button
                            type="button"
                            onClick={() => openExternal(art.downloadUrl)}
                            className={`inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                              isRecommended
                                ? 'bg-[#0284C7] text-white hover:bg-[#0369A1]'
                                : 'bg-[#0F223B] text-white panel-border hover:bg-[#163152]'
                            }`}
                          >
                            <Download className="h-4 w-4" />
                            Download {art.format}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Categorized Release Notes (synced with UpdateModal) */}
              {performanceCategory && (
                <PerformanceHighlights category={performanceCategory} />
              )}

              {otherCategories.length > 0 && (
                <CategorizedNotesAccordion
                  categories={otherCategories}
                  heading={`Release Notes · ${releaseData.release.tagName}`}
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
              )}
            </div>
          )}
        </>
      )}

      {/* Requirements & Installation Instructions */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-2">
        <div className="rounded-xl bg-[#081322] p-6 panel-border space-y-4">
          <div className="flex items-center gap-2.5 text-white font-semibold text-sm">
            <Info className="h-4 w-4 text-[#38BDF8]" />
            Minimum System Requirements
          </div>
          <ul className="space-y-2.5 text-xs text-[#93B4D3]">
            <li>
              <strong className="text-white">Windows:</strong> Windows 10/11 (64-bit), Direct3D 11 capable graphics.
            </li>
            <li>
              <strong className="text-white">macOS:</strong> macOS 12 Monterey or later (Apple Silicon or Intel).
            </li>
            <li>
              <strong className="text-white">Linux:</strong> Ubuntu 20.04+, Debian 11+, or compatible x64 distro.
            </li>
            <li>
              <strong className="text-white">Android:</strong> Android 5.0+ (USB Debugging) or Android 11+ for Wireless ADB.
            </li>
          </ul>
        </div>

        <div className="rounded-xl bg-[#081322] p-6 panel-border space-y-4">
          <div className="flex items-center gap-2.5 text-white font-semibold text-sm">
            <FileCode className="h-4 w-4 text-[#5EEAD4]" />
            Installation &amp; Update Guide
          </div>
          <ol className="space-y-2.5 text-xs text-[#93B4D3] list-decimal list-inside">
            <li>Download the installer matching your operating system above.</li>
            <li>Verify the SHA-256 checksum when published for that release asset.</li>
            <li>Run the installer (.exe, .msi, .dmg, .AppImage, or .deb).</li>
            <li>Connect your Android phone via USB or Wireless ADB and approve RSA debugging.</li>
            <li>Auto-checks notify you first before downloading. Windows NSIS (.exe), Linux AppImage, and signed macOS builds update inside the app.</li>
          </ol>
        </div>
      </div>
    </div>
  );
};
