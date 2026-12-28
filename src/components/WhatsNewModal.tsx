import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  History,
  RefreshCw,
  X,
} from 'lucide-react';
import {
  ALL_RELEASE_CATEGORY_KEYS,
  formatReleaseDate,
  parseReleaseNotesWithCatalog,
  type ReleaseCategoryKey,
} from '../lib/releaseNotesParser';
import { getLastStartupSnapshot, type StartupSnapshot } from '../lib/appDiagnostics';
import { getDesktopBridge } from '../services/desktopBridge';
import type { StreamTelemetry } from '../types';
import {
  CategorizedNotesAccordion,
  LiveDiagnosticsStrip,
  PerformanceHighlights,
  safeGitHubHref,
  type HistoryApiPayload,
  type ReleaseHistoryEntry,
} from './ReleaseNotesDisplay';
import emblemImg from '../assets/images/exclusive_mirror_emblem_1797998586654.jpg';

interface WhatsNewModalProps {
  open: boolean;
  currentVersion: string;
  previousVersion: string | null;
  startupSnapshot: StartupSnapshot | null;
  telemetry?: StreamTelemetry | null;
  mode?: 'post-update' | 'manual';
  onDismiss: () => void;
  onOpenHistory: () => void;
}

export const WhatsNewModal: React.FC<WhatsNewModalProps> = ({
  open,
  currentVersion,
  previousVersion,
  startupSnapshot,
  telemetry,
  mode = 'post-update',
  onDismiss,
  onOpenHistory,
}) => {
  const desktopBridge = getDesktopBridge();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [entry, setEntry] = useState<ReleaseHistoryEntry | null>(null);
  const [changelogUrl, setChangelogUrl] = useState<string | null>(null);
  const [expandedCats, setExpandedCats] = useState<Set<ReleaseCategoryKey>>(
    () => new Set<ReleaseCategoryKey>(ALL_RELEASE_CATEGORY_KEYS)
  );

  const loadSummary = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({ channel: 'stable' });
      if (previousVersion) qs.set('from', previousVersion);
      const res = await fetch(`/api/releases/history?${qs.toString()}`);
      const data = (await res.json()) as HistoryApiPayload;
      if (!res.ok) {
        setError(data.reason || 'Unable to load release notes from GitHub right now.');
        return;
      }
      const cleanCurrent = currentVersion.replace(/^v/i, '');
      const matched =
        data.releases.find((r) => r.version.replace(/^v/i, '') === cleanCurrent) ||
        data.releases[0] ||
        null;
      setEntry(matched);
      setChangelogUrl(
        safeGitHubHref(
          data.compare?.compareUrl ||
            matched?.changelogUrl ||
            matched?.htmlUrl ||
            data.releasesUrl
        )
      );
    } catch {
      setError('Unable to reach GitHub right now. Your update is installed and ready.');
    } finally {
      setLoading(false);
    }
  }, [currentVersion, previousVersion]);

  useEffect(() => {
    if (open) {
      void loadSummary();
    }
  }, [open, loadSummary]);

  const parsedCategories = useMemo(() => {
    if (!entry) return [];
    const totalFromServer = entry.categories.reduce((sum, c) => sum + c.items.length, 0);
    if (entry.categories.length > 0 && totalFromServer >= 6) return entry.categories;
    return parseReleaseNotesWithCatalog(entry.body || '').categories;
  }, [entry]);

  const performanceCategory =
    parsedCategories.find((c) => c.key === 'performance') || null;
  const otherCategories = parsedCategories.filter((c) => c.key !== 'performance');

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

  if (!open) return null;

  const activeStartup = startupSnapshot || getLastStartupSnapshot();
  const cleanVer = currentVersion.replace(/^v/i, '');
  const metaParts = [
    previousVersion ? `Upgraded from v${previousVersion.replace(/^v/i, '')}` : null,
    entry?.publishedAt ? `Released ${formatReleaseDate(entry.publishedAt)}` : null,
  ].filter(Boolean);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#02060F]/82 p-3 sm:p-5 backdrop-blur-md">
      <div className="w-full max-w-2xl max-h-[90vh] flex flex-col rounded-2xl bg-[#071220] border border-emerald-400/25 shadow-[0_28px_80px_rgba(0,0,0,0.75)] overflow-hidden">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 px-5 py-4 sm:px-6 border-b border-sky-200/12 bg-[linear-gradient(120deg,rgba(16,185,129,0.16)_0%,rgba(7,18,32,0.96)_62%,rgba(2,132,199,0.14)_100%)]">
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="h-11 w-11 rounded-xl overflow-hidden border border-emerald-300/35 bg-[#040914] shrink-0">
              <img
                src={emblemImg}
                alt="Exclusive Mirror Pro"
                className="h-full w-full object-cover"
              />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 text-[#34D399] shrink-0" />
                <h2 className="font-display text-base sm:text-lg font-semibold text-white truncate">
                  {mode === 'post-update'
                    ? `Updated to v${cleanVer}`
                    : `What's New in v${cleanVer}`}
                </h2>
              </div>
              <p className="mt-0.5 text-xs tabular-nums text-[#93B4D3]">
                {metaParts.length > 0
                  ? metaParts.join(' · ')
                  : 'Verified release notes from GitHub'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Close What's New dialog"
            className="rounded-lg p-1.5 text-[#93B4D3] hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 sm:px-6 space-y-4">
          <LiveDiagnosticsStrip startup={activeStartup} telemetry={telemetry} compact />

          {loading ? (
            <div className="space-y-2.5">
              <div className="h-20 rounded-xl bg-[#050D1A] border border-sky-200/10 animate-pulse" />
              <div className="h-24 rounded-xl bg-[#050D1A] border border-sky-200/10 animate-pulse" />
              <p className="flex items-center justify-center gap-2 text-xs text-[#93B4D3] pt-1">
                <RefreshCw className="h-3.5 w-3.5 animate-spin text-[#38BDF8]" />
                Loading release highlights from GitHub…
              </p>
            </div>
          ) : error ? (
            <div className="rounded-xl bg-[#050D1A] border border-amber-400/25 p-4 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-100">
              <div className="flex items-center gap-2.5 min-w-0">
                <AlertCircle className="h-4 w-4 text-[#FBBF24] shrink-0" />
                <span>{error}</span>
              </div>
              <button
                type="button"
                onClick={() => void loadSummary()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0D213B] px-3 py-1.5 text-xs font-medium text-white border border-sky-200/15 hover:bg-[#133054] cursor-pointer"
              >
                <RefreshCw className="h-3 w-3" />
                Retry
              </button>
            </div>
          ) : (
            <>
              {performanceCategory && (
                <PerformanceHighlights category={performanceCategory} />
              )}

              {otherCategories.length > 0 ? (
                <CategorizedNotesAccordion
                  categories={otherCategories}
                  heading={`Changes in v${entry?.version || cleanVer}`}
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
              ) : !performanceCategory ? (
                <div className="rounded-xl bg-[#050D1A] border border-sky-200/12 p-4 text-xs text-[#93B4D3]">
                  Detailed release notes for v{cleanVer} were not attached on GitHub yet.
                  You can review full commit history anytime from Version History.
                </div>
              ) : null}
            </>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 px-5 py-3.5 sm:px-6 border-t border-sky-200/12 bg-[#050D1A]">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                onDismiss();
                onOpenHistory();
              }}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#0B1C33] px-3.5 py-2 text-xs font-medium text-[#CBE4FA] border border-sky-200/15 hover:bg-[#122B4B] hover:text-white whitespace-nowrap cursor-pointer"
            >
              <History className="h-3.5 w-3.5 text-[#38BDF8]" />
              Version History
            </button>
            {changelogUrl && (
              <button
                type="button"
                onClick={() => openExternal(changelogUrl)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#0B1C33] px-3.5 py-2 text-xs font-medium text-[#CBE4FA] border border-sky-200/15 hover:bg-[#122B4B] hover:text-white whitespace-nowrap cursor-pointer"
              >
                <ExternalLink className="h-3.5 w-3.5 text-[#38BDF8]" />
                Full Changelog
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={onDismiss}
            className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#0284C7] via-[#0EA5E9] to-[#10B981] px-5 py-2 text-xs font-semibold text-white hover:brightness-110 transition-all whitespace-nowrap cursor-pointer"
          >
            Got it
          </button>
        </div>
      </div>
    </div>
  );
};
