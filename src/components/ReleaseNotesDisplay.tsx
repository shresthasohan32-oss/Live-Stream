import React, { useState } from 'react';
import {
  Activity,
  AlertCircle,
  Bug,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Gauge,
  Layers,
  Palette,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import {
  formatBytes,
  formatReleaseDate,
  type ReleaseCategoryKey,
  type ReleaseNoteCategory,
} from '../lib/releaseNotesParser';
import { formatDurationMs, type StartupSnapshot } from '../lib/appDiagnostics';
import type { StreamTelemetry } from '../types';

export interface ReleaseAsset {
  name: string;
  platform: 'windows' | 'macos' | 'linux';
  arch: string;
  format: string;
  sizeBytes: number;
  downloadUrl: string;
  sha256: string | null;
}

export interface ReleaseHistoryEntry {
  tagName: string;
  version: string;
  name: string;
  publishedAt: string;
  prerelease: boolean;
  htmlUrl: string;
  body: string;
  categories: ReleaseNoteCategory[];
  changelogUrl: string | null;
  assets: ReleaseAsset[];
}

export interface HistoryApiPayload {
  configured: boolean;
  repo: string | null;
  releasesUrl?: string;
  reason?: string | null;
  releases: ReleaseHistoryEntry[];
  compare: {
    fromTag: string;
    toTag: string;
    totalCommits: number;
    compareUrl: string;
    commits: Array<{ sha: string; message: string; author: string; date: string; url: string }>;
    categories: ReleaseNoteCategory[];
  } | null;
}

export function detectClientPlatform(): 'windows' | 'macos' | 'linux' {
  const ua = navigator.userAgent.toLowerCase();
  if (ua.includes('win')) return 'windows';
  if (ua.includes('mac')) return 'macos';
  return 'linux';
}

export function safeGitHubHref(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && parsed.hostname === 'github.com'
      ? parsed.toString()
      : null;
  } catch {
    return null;
  }
}

export function pickPlatformAsset(
  assets: ReleaseAsset[],
  preferredPlatform?: 'windows' | 'macos' | 'linux'
): ReleaseAsset | null {
  const platform = preferredPlatform || detectClientPlatform();
  return (
    assets.find((a) => a.platform === platform && a.format === 'EXE') ||
    assets.find((a) => a.platform === platform && a.format === 'DMG') ||
    assets.find((a) => a.platform === platform && a.format === 'AppImage') ||
    assets.find((a) => a.platform === platform) ||
    assets[0] ||
    null
  );
}

export const CATEGORY_STYLE: Record<
  ReleaseCategoryKey,
  { icon: React.ReactNode; accent: string; border: string }
> = {
  features: {
    icon: <Sparkles className="h-3.5 w-3.5" />,
    accent: 'text-[#38BDF8]',
    border: 'border-sky-400/20',
  },
  performance: {
    icon: <Gauge className="h-3.5 w-3.5" />,
    accent: 'text-[#34D399]',
    border: 'border-emerald-400/25',
  },
  improvements: {
    icon: <TrendingUp className="h-3.5 w-3.5" />,
    accent: 'text-[#22D3EE]',
    border: 'border-cyan-400/20',
  },
  fixes: {
    icon: <Bug className="h-3.5 w-3.5" />,
    accent: 'text-[#FBBF24]',
    border: 'border-amber-400/20',
  },
  ui: {
    icon: <Palette className="h-3.5 w-3.5" />,
    accent: 'text-[#60A5FA]',
    border: 'border-blue-400/20',
  },
  security: {
    icon: <ShieldCheck className="h-3.5 w-3.5" />,
    accent: 'text-[#2DD4BF]',
    border: 'border-teal-400/20',
  },
  compatibility: {
    icon: <Layers className="h-3.5 w-3.5" />,
    accent: 'text-slate-300',
    border: 'border-slate-400/20',
  },
  other: {
    icon: <Clock className="h-3.5 w-3.5" />,
    accent: 'text-slate-300',
    border: 'border-white/10',
  },
};

interface PerformanceHighlightsProps {
  category: ReleaseNoteCategory;
}

export const PerformanceHighlights: React.FC<PerformanceHighlightsProps> = ({ category }) => {
  if (!category.items.length) return null;
  return (
    <div className="rounded-xl border border-emerald-400/25 bg-[linear-gradient(135deg,rgba(16,185,129,0.09)_0%,rgba(6,20,34,0.9)_100%)] p-4 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Gauge className="h-4 w-4 text-[#34D399]" />
          <h3 className="text-xs font-semibold text-[#6EE7B7]">
            Performance Improvements
          </h3>
        </div>
        <span className="font-mono tabular-nums text-[11px] text-[#6EE7B7]/85">
          {category.items.length} verified change{category.items.length === 1 ? '' : 's'}
        </span>
      </div>
      <ul className="space-y-1.5 text-xs text-[#E2F5EE]">
        {category.items.map((item, idx) => (
          <li key={idx} className="leading-relaxed pl-3 relative before:content-['·'] before:absolute before:left-0 before:text-[#34D399] before:font-bold">
            {item}
          </li>
        ))}
      </ul>
    </div>
  );
};

interface LiveDiagnosticsStripProps {
  startup: StartupSnapshot;
  telemetry?: StreamTelemetry | null;
  compact?: boolean;
}

export const LiveDiagnosticsStrip: React.FC<LiveDiagnosticsStripProps> = ({
  startup,
  telemetry,
  compact = false,
}) => {
  const deltaLabel =
    startup.deltaMs !== null && Math.abs(startup.deltaMs) >= 15
      ? startup.deltaMs < 0
        ? `${formatDurationMs(Math.abs(startup.deltaMs))} faster vs last launch`
        : `${formatDurationMs(startup.deltaMs)} slower vs last launch`
      : startup.previousMs !== null
        ? `Previous launch ${formatDurationMs(startup.previousMs)}`
        : 'Baseline recorded';

  const hasLiveStream = Boolean(telemetry?.active && telemetry.currentFps > 0);
  const colsClass = startup.heapMb !== null ? 'grid-cols-1 sm:grid-cols-3' : 'grid-cols-1 sm:grid-cols-2';

  return (
    <div className={`rounded-xl bg-[#050D1A] border border-sky-200/12 ${compact ? 'p-3' : 'p-4'} space-y-2.5`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Activity className="h-3.5 w-3.5 text-[#38BDF8]" />
          <h3 className="text-xs font-semibold text-white">Live Runtime Diagnostics</h3>
        </div>
        <span className="text-[11px] text-[#7DA0C2]">Measured locally on this device</span>
      </div>

      <div className={`grid ${colsClass} gap-3 divide-y sm:divide-y-0 sm:divide-x divide-white/8`}>
        <div className="pt-2 first:pt-0 sm:pt-0 sm:pr-3">
          <p className="text-[11px] text-[#7DA0C2]">Startup Time</p>
          <p className="mt-0.5 font-mono tabular-nums text-sm font-semibold text-white">
            {formatDurationMs(startup.currentMs)}
          </p>
          <p className={`mt-0.5 text-[11px] tabular-nums ${startup.deltaMs !== null && startup.deltaMs < -15 ? 'text-[#34D399]' : 'text-[#6E90B2]'}`}>
            {deltaLabel}
          </p>
        </div>

        <div className="pt-2 sm:pt-0 sm:px-3">
          <p className="text-[11px] text-[#7DA0C2]">Live Mirror FPS</p>
          <p className="mt-0.5 font-mono tabular-nums text-sm font-semibold text-white">
            {hasLiveStream ? `${telemetry!.currentFps} FPS` : 'Idle'}
          </p>
          <p className="mt-0.5 text-[11px] tabular-nums text-[#6E90B2]">
            {hasLiveStream
              ? `${telemetry!.frameTimeMs.toFixed(1)} ms frame time · avg ${telemetry!.averageFps} FPS`
              : 'Start mirroring to measure live FPS'}
          </p>
        </div>

        {startup.heapMb !== null && (
          <div className="pt-2 sm:pt-0 sm:pl-3">
            <p className="text-[11px] text-[#7DA0C2]">Active Memory</p>
            <p className="mt-0.5 font-mono tabular-nums text-sm font-semibold text-white">
              {startup.heapMb} MB
            </p>
            <p className="mt-0.5 text-[11px] text-[#6E90B2]">JavaScript heap in use</p>
          </div>
        )}
      </div>
    </div>
  );
};

interface CategorizedNotesAccordionProps {
  categories: ReleaseNoteCategory[];
  heading?: string;
  expandedKeys: Set<ReleaseCategoryKey>;
  onToggleKey: (key: ReleaseCategoryKey) => void;
  onToggleAll: () => void;
}

export const CategorizedNotesAccordion: React.FC<CategorizedNotesAccordionProps> = ({
  categories,
  heading = 'Release Notes',
  expandedKeys,
  onToggleKey,
  onToggleAll,
}) => {
  if (!categories.length) return null;
  const allOpen = expandedKeys.size >= categories.length;

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-semibold text-[#CBD5E1]">{heading}</p>
        <button
          type="button"
          onClick={onToggleAll}
          className="text-[11px] font-medium text-[#38BDF8] hover:text-[#7DD3FC] whitespace-nowrap shrink-0 cursor-pointer"
        >
          {allOpen ? 'Collapse all' : 'Expand all'}
        </button>
      </div>

      <div className="divide-y divide-white/8 rounded-xl bg-[#050D1A] border border-sky-200/12 overflow-hidden">
        {categories.map((cat) => {
          const style = CATEGORY_STYLE[cat.key];
          const isOpen = expandedKeys.has(cat.key);
          return (
            <div key={cat.key}>
              <button
                type="button"
                onClick={() => onToggleKey(cat.key)}
                className="w-full flex items-center justify-between gap-3 px-4 py-2.5 text-left hover:bg-sky-400/[0.04] transition-colors duration-150 cursor-pointer"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className={style.accent}>{style.icon}</span>
                  <span className="text-xs font-semibold text-white truncate">{cat.label}</span>
                  <span className="text-[11px] font-mono tabular-nums text-[#7DA0C2]">
                    · {cat.items.length}
                  </span>
                </div>
                {isOpen ? (
                  <ChevronDown className="h-3.5 w-3.5 text-[#6E90B2] shrink-0" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5 text-[#6E90B2] shrink-0" />
                )}
              </button>
              {isOpen && (
                <ul className="px-4 pb-3 pt-0.5 space-y-1.5 text-xs text-[#C8DAEC]">
                  {cat.items.map((item, idx) => (
                    <li
                      key={idx}
                      className="leading-relaxed pl-3 relative before:content-['·'] before:absolute before:left-0 before:text-sky-400/80 before:font-bold"
                    >
                      {item}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};

interface VersionHistoryListProps {
  entries: ReleaseHistoryEntry[];
  loading: boolean;
  error: string | null;
  repo: string;
  installedVersion?: string | null;
  expandedTag: string | null;
  onToggleTag: (tag: string) => void;
  onOpenExternal: (url: string) => void;
  onRetry?: () => void;
  onCopyChecksum?: (hash: string) => void;
  copiedHash?: string | null;
  preferredPlatform?: 'windows' | 'macos' | 'linux';
}

export const VersionHistoryList: React.FC<VersionHistoryListProps> = ({
  entries,
  loading,
  error,
  repo,
  installedVersion,
  expandedTag,
  onToggleTag,
  onOpenExternal,
  onRetry,
  onCopyChecksum,
  copiedHash,
  preferredPlatform,
}) => {
  const [localCopied, setLocalCopied] = useState<string | null>(null);
  const activeCopied = copiedHash !== undefined ? copiedHash : localCopied;

  const handleCopy = (hash: string) => {
    if (onCopyChecksum) {
      onCopyChecksum(hash);
      return;
    }
    navigator.clipboard?.writeText(hash).then(() => {
      setLocalCopied(hash);
      window.setTimeout(() => setLocalCopied(null), 2500);
    });
  };

  if (loading) {
    return (
      <div className="space-y-2.5 py-2">
        {[0, 1, 2].map((idx) => (
          <div
            key={idx}
            className="h-16 rounded-xl bg-[#050D1A] border border-sky-200/10 animate-pulse"
          />
        ))}
        <div className="flex items-center justify-center gap-2 pt-2 text-xs text-[#93B4D3]">
          <RefreshCw className="h-3.5 w-3.5 animate-spin text-[#38BDF8]" />
          <span>Loading release history from GitHub…</span>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-xl bg-[#050D1A] border border-amber-400/25 p-4 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-100">
        <div className="flex items-center gap-2.5 min-w-0">
          <AlertCircle className="h-4 w-4 text-[#FBBF24] shrink-0" />
          <span>{error}</span>
        </div>
        {onRetry && (
          <button
            type="button"
            onClick={onRetry}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#0D213B] px-3 py-1.5 text-xs font-medium text-white border border-sky-200/15 hover:bg-[#133054] whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className="h-3 w-3" />
            Retry
          </button>
        )}
      </div>
    );
  }

  if (entries.length === 0) {
    return (
      <div className="rounded-xl bg-[#050D1A] border border-sky-200/10 p-6 text-center space-y-1.5 text-xs text-[#93B4D3]">
        <p className="font-semibold text-white">No published releases yet</p>
        <p>Releases published on {repo} for this channel will appear here automatically.</p>
      </div>
    );
  }

  const cleanInstalled = (installedVersion || '').replace(/^v/i, '');

  return (
    <div className="divide-y divide-white/8 rounded-xl bg-[#050D1A] border border-sky-200/12 overflow-hidden">
      {entries.map((entry, idx) => {
        const isLatest = idx === 0;
        const isInstalled =
          Boolean(cleanInstalled) &&
          entry.version.replace(/^v/i, '') === cleanInstalled;
        const isExpanded = expandedTag === entry.tagName;
        const matched = pickPlatformAsset(entry.assets, preferredPlatform);
        const totalChanges = entry.categories.reduce((acc, c) => acc + c.items.length, 0);

        const statusTokens = [
          isLatest ? 'Latest' : null,
          isInstalled ? 'Installed' : null,
          entry.prerelease ? 'Beta' : null,
        ].filter(Boolean);

        return (
          <div key={entry.tagName} className={isLatest ? 'bg-[#071629]/60' : ''}>
            <button
              type="button"
              onClick={() => onToggleTag(entry.tagName)}
              className="w-full flex items-center justify-between gap-3 px-4 py-3 text-left hover:bg-sky-400/[0.04] transition-colors duration-150 cursor-pointer"
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <span className="font-mono tabular-nums text-sm font-semibold text-white">
                    v{entry.version}
                  </span>
                  {statusTokens.map((tok) => (
                    <span
                      key={tok}
                      className={`text-[11px] font-medium ${
                        tok === 'Installed'
                          ? 'text-[#34D399]'
                          : tok === 'Beta'
                            ? 'text-[#FCD34D]'
                            : 'text-[#38BDF8]'
                      }`}
                    >
                      · {tok}
                    </span>
                  ))}
                </div>
                <p className="mt-0.5 text-[11px] tabular-nums text-[#7DA0C2]">
                  {formatReleaseDate(entry.publishedAt)}
                  {matched?.sizeBytes ? ` · ${formatBytes(matched.sizeBytes)}` : ''}
                  {totalChanges > 0 ? ` · ${totalChanges} change${totalChanges === 1 ? '' : 's'}` : ''}
                </p>
              </div>
              {isExpanded ? (
                <ChevronDown className="h-4 w-4 text-[#6E90B2] shrink-0" />
              ) : (
                <ChevronRight className="h-4 w-4 text-[#6E90B2] shrink-0" />
              )}
            </button>

            {isExpanded && (
              <div className="px-4 pb-4 pt-2 border-t border-white/6 space-y-3">
                {entry.categories.length > 0 ? (
                  entry.categories.map((cat) => {
                    const style = CATEGORY_STYLE[cat.key];
                    return (
                      <div key={cat.key} className="space-y-1">
                        <p className={`text-[11px] font-semibold flex items-center gap-1.5 ${style.accent}`}>
                          {style.icon}
                          {cat.label}
                        </p>
                        <ul className="space-y-1 text-xs text-[#C8DAEC]">
                          {cat.items.map((item, i) => (
                            <li
                              key={i}
                              className="leading-relaxed pl-3 relative before:content-['·'] before:absolute before:left-0 before:text-sky-400/75 before:font-bold"
                            >
                              {item}
                            </li>
                          ))}
                        </ul>
                      </div>
                    );
                  })
                ) : (
                  <p className="text-xs text-[#93B4D3]">
                    No release notes were attached to this version on GitHub.
                  </p>
                )}

                {matched?.sha256 && (
                  <div className="flex flex-wrap items-center gap-2 pt-1 text-[11px] text-[#7DA0C2]">
                    <span>SHA-256:</span>
                    <code className="font-mono tabular-nums text-[10px] text-[#CBD5E1] bg-[#0A182B] px-2 py-0.5 rounded truncate max-w-[260px]">
                      {matched.sha256}
                    </code>
                    <button
                      type="button"
                      onClick={() => handleCopy(matched.sha256!)}
                      className="inline-flex items-center gap-1 text-[#38BDF8] hover:text-[#7DD3FC] cursor-pointer"
                      title="Copy SHA-256 checksum"
                    >
                      {activeCopied === matched.sha256 ? (
                        <CheckCircle2 className="h-3.5 w-3.5 text-[#34D399]" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      {activeCopied === matched.sha256 ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => onOpenExternal(entry.htmlUrl)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#0D213B] px-3 py-1.5 text-[11px] font-medium text-[#7DD3FC] border border-sky-200/15 hover:bg-[#133054] whitespace-nowrap cursor-pointer"
                  >
                    <ExternalLink className="h-3 w-3" />
                    Open on GitHub
                  </button>
                  {matched?.downloadUrl && (
                    <button
                      type="button"
                      onClick={() => onOpenExternal(matched.downloadUrl)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#0D213B] px-3 py-1.5 text-[11px] font-medium text-[#CBD5E1] border border-sky-200/15 hover:text-white whitespace-nowrap cursor-pointer"
                    >
                      <Download className="h-3 w-3" />
                      Download {matched.format} ({matched.arch})
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
};
