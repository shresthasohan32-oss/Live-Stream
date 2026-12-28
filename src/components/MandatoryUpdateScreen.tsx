import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  Lock,
  MonitorPlay,
  RefreshCw,
  RotateCcw,
  Shield,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import type { UpdateCheckResponse } from '../types';
import {
  ALL_RELEASE_CATEGORY_KEYS,
  formatBytes,
  formatEta,
  formatSpeed,
  parseReleaseNotesWithCatalog,
  type ReleaseCategoryKey,
} from '../lib/releaseNotesParser';
import { getDesktopBridge, type UpdateStatusPayload } from '../services/desktopBridge';
import { downloadAndVerifyBrowserPackage } from '../services/updateClient';
import { CategorizedNotesAccordion } from './ReleaseNotesDisplay';
import emblemImg from '../assets/images/exclusive_mirror_emblem_1797998586654.jpg';

export type UpdateGateStatus =
  | 'checking_initial'
  | 'connection_error'
  | 'mandatory_locked'
  | 'downloading'
  | 'verifying'
  | 'downloaded'
  | 'installing'
  | 'restarting'
  | 'failed';

interface MandatoryUpdateScreenProps {
  gateStatus: UpdateGateStatus;
  installedVersion: string;
  checkResult: UpdateCheckResponse | null;
  errorMessage: string | null;
  isDesktop: boolean;
  canOpenAdminRecovery: boolean;
  onRetryCheck: () => void;
  onSetGateStatus: (next: UpdateGateStatus) => void;
  onSetError: (msg: string | null) => void;
  onOpenAdminRecovery?: () => void;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

interface TransferProgress {
  percent: number;
  transferred: number;
  total: number;
  bytesPerSecond: number;
}

export const MandatoryUpdateScreen: React.FC<MandatoryUpdateScreenProps> = ({
  gateStatus,
  installedVersion,
  checkResult,
  errorMessage,
  isDesktop,
  canOpenAdminRecovery,
  onRetryCheck,
  onSetGateStatus,
  onSetError,
  onOpenAdminRecovery,
  onNotify,
}) => {
  const desktopBridge = getDesktopBridge();
  const [emblemError, setEmblemError] = useState(false);
  const [progress, setProgress] = useState<TransferProgress>({
    percent: 0,
    transferred: 0,
    total: checkResult?.matchedArtifact?.sizeBytes || 0,
    bytesPerSecond: 0,
  });
  const [expandedCats, setExpandedCats] = useState<Set<ReleaseCategoryKey>>(
    () => new Set<ReleaseCategoryKey>(ALL_RELEASE_CATEGORY_KEYS)
  );

  // Sync native Electron download & verification progress
  useEffect(() => {
    if (!desktopBridge?.onUpdateStatus) return;
    return desktopBridge.onUpdateStatus((payload: UpdateStatusPayload) => {
      if (payload.status === 'progress') {
        onSetGateStatus('downloading');
        setProgress({
          percent: Math.min(100, Math.max(0, Math.round(payload.progress.percent))),
          transferred: Number(payload.progress.transferred) || 0,
          total: Number(payload.progress.total) || 0,
          bytesPerSecond: Number(payload.progress.bytesPerSecond) || 0,
        });
      } else if (payload.status === 'verifying') {
        onSetGateStatus('verifying');
        setProgress((prev) => ({ ...prev, percent: 100 }));
      } else if (payload.status === 'downloaded') {
        onSetGateStatus('downloaded');
        setProgress((prev) => ({ ...prev, percent: 100 }));
      } else if (payload.status === 'error') {
        onSetError(payload.error || 'Update verification failed. Rolled back safely.');
        onSetGateStatus('failed');
      }
    });
  }, [desktopBridge, onSetGateStatus, onSetError]);

  const latestVersion = checkResult?.latestVersion || null;
  const minSupported = checkResult?.minSupportedVersion || null;
  const matchedArtifact = checkResult?.matchedArtifact || null;
  const rawNotes = checkResult?.release?.releaseNotes || '';

  const parsedNotes = useMemo(() => parseReleaseNotesWithCatalog(rawNotes), [rawNotes]);

  const triggerWebReload = () => {
    onSetGateStatus('restarting');
    try {
      const nextUrl = new URL(window.location.href);
      nextUrl.searchParams.set('em_refresh', String(Date.now()));
      window.location.replace(nextUrl.toString());
    } catch {
      window.location.reload();
    }
  };

  const handleStartUpdate = async () => {
    if (
      gateStatus === 'checking_initial' ||
      gateStatus === 'downloading' ||
      gateStatus === 'verifying' ||
      gateStatus === 'installing' ||
      gateStatus === 'restarting'
    ) {
      return;
    }

    onSetError(null);

    // Desktop native signed download -> SHA-256 + Ed25519 verify -> silent install -> auto-relaunch
    if (
      isDesktop &&
      desktopBridge?.downloadOfficialUpdate &&
      matchedArtifact?.sha256 &&
      matchedArtifact.ed25519Signature &&
      checkResult?.publicKeyPem
    ) {
      onSetGateStatus('downloading');
      setProgress({
        percent: 0,
        transferred: 0,
        total: matchedArtifact.sizeBytes || 0,
        bytesPerSecond: 0,
      });

      const dlRes = await desktopBridge.downloadOfficialUpdate({
        version: latestVersion || '',
        downloadUrl: matchedArtifact.downloadUrl,
        fileName: matchedArtifact.fileName,
        expectedSha256: matchedArtifact.sha256,
        ed25519Signature: matchedArtifact.ed25519Signature,
        publicKeyPem: checkResult.publicKeyPem,
      });

      if (!dlRes.ok) {
        onSetError(dlRes.error || 'Verified download failed.');
        onSetGateStatus('failed');
        return;
      }

      onSetGateStatus('installing');
      if (desktopBridge.installOfficialUpdate) {
        const instRes = await desktopBridge.installOfficialUpdate({
          targetVersion: latestVersion || undefined,
        });
        if (!instRes.ok) {
          onSetError(instRes.error || 'Installer could not be launched. Rolled back safely.');
          onSetGateStatus('failed');
          return;
        }
        onSetGateStatus('restarting');
      }
      return;
    }

    // Web client with signed desktop artifact available: download + SHA-256 verify + save package + reload
    if (matchedArtifact?.downloadUrl) {
      try {
        onSetGateStatus('downloading');
        setProgress({
          percent: 0,
          transferred: 0,
          total: matchedArtifact.sizeBytes || 0,
          bytesPerSecond: 0,
        });

        const result = await downloadAndVerifyBrowserPackage({
          downloadUrl: matchedArtifact.downloadUrl,
          fileName: matchedArtifact.fileName,
          expectedSha256: matchedArtifact.sha256,
          onProgress: setProgress,
        });

        onSetGateStatus('verifying');
        await new Promise((r) => window.setTimeout(r, 250));

        // Save verified package for desktop upgrade while preserving user data
        const blobUrl = URL.createObjectURL(result.blob);
        const link = document.createElement('a');
        link.href = blobUrl;
        link.download = matchedArtifact.fileName;
        document.body.appendChild(link);
        link.click();
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(blobUrl), 10_000);

        onSetGateStatus('downloaded');
        onNotify(
          `Verified installer ${matchedArtifact.fileName} (SHA-256 ${result.sha256.slice(0, 12)}…) downloaded.`,
          'success'
        );
      } catch (err) {
        onSetError(
          err instanceof Error
            ? err.message
            : 'Update download or integrity check failed.'
        );
        onSetGateStatus('failed');
      }
      return;
    }

    // Web-only bundle update: cache-busted reload to fetch newest build
    triggerWebReload();
  };

  const handleInstallVerified = async () => {
    if (isDesktop && desktopBridge?.installOfficialUpdate) {
      onSetGateStatus('installing');
      const res = await desktopBridge.installOfficialUpdate({
        targetVersion: latestVersion || undefined,
      });
      if (!res.ok) {
        onSetError(res.error || 'Installation failed and rolled back cleanly.');
        onSetGateStatus('failed');
      } else {
        onSetGateStatus('restarting');
      }
      return;
    }
    triggerWebReload();
  };

  const installStageIndex =
    gateStatus === 'restarting' || gateStatus === 'downloaded'
      ? 3
      : gateStatus === 'installing'
        ? 3
        : gateStatus === 'verifying'
          ? 2
          : gateStatus === 'downloading'
            ? 1
            : 0;

  const installPercent =
    gateStatus === 'restarting'
      ? 100
      : gateStatus === 'installing'
        ? 85
        : gateStatus === 'downloaded'
          ? 70
          : gateStatus === 'verifying'
            ? 45
            : gateStatus === 'downloading'
              ? 20
              : 0;

  const speedText = formatSpeed(progress.bytesPerSecond);
  const etaText =
    progress.total > progress.transferred
      ? formatEta(progress.total - progress.transferred, progress.bytesPerSecond)
      : null;

  const statusHeadline =
    gateStatus === 'checking_initial'
      ? 'Connecting to official update server…'
      : gateStatus === 'connection_error'
        ? 'Official update server unreachable'
        : gateStatus === 'downloading'
          ? `Downloading verified update v${latestVersion || ''}…`
          : gateStatus === 'verifying'
            ? 'Verifying Ed25519 signature & SHA-256 checksum…'
            : gateStatus === 'downloaded'
              ? `Update v${latestVersion || ''} verified & ready`
              : gateStatus === 'installing'
                ? 'Installing update safely (preserving settings)…'
                : gateStatus === 'restarting'
                  ? 'Restarting Exclusive Mirror to verify new version…'
                  : gateStatus === 'failed'
                    ? 'Update failed — rolled back safely'
                    : checkResult?.mandatoryReason === 'below_min_supported'
                      ? `Minimum supported v${minSupported} required`
                      : 'Mandatory update required to continue';

  return (
    <div
      className="min-h-screen w-full flex items-center justify-center p-4 sm:p-6 bg-[#050B16] text-[#EAF2FB]"
      role="dialog"
      aria-modal="true"
      aria-label="Exclusive Mirror Mandatory Update"
    >
      <div className="w-full max-w-2xl glass-panel overflow-hidden shadow-[0_28px_80px_rgba(2,6,23,0.75)]">
        {/* Top Header */}
        <div className="flex flex-wrap items-center justify-between gap-4 px-6 py-5 border-b border-white/10">
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="h-12 w-12 rounded-2xl overflow-hidden border border-sky-300/25 bg-[#081322] shrink-0 flex items-center justify-center">
              {!emblemError ? (
                <img
                  src={emblemImg}
                  alt="Exclusive Mirror"
                  onError={() => setEmblemError(true)}
                  className="h-full w-full object-cover"
                />
              ) : (
                <MonitorPlay className="h-6 w-6 text-[#38BDF8]" />
              )}
            </div>
            <div className="min-w-0">
              <h1 className="font-display text-xl font-semibold tracking-tight text-white">
                Exclusive Mirror Pro
              </h1>
              <p className="text-xs text-[#94A3B8]">
                Mandatory Version Integrity &amp; Official Update Gate
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 text-xs font-medium text-[#CBD5E1]">
            <Lock className="h-4 w-4 text-[#38BDF8]" />
            <span>Features Locked Until Updated</span>
          </div>
        </div>

        {/* Version Comparison Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-white/10 border-b border-white/10 bg-[#060F1E]/85">
          <div className="px-6 py-3.5">
            <p className="text-[11px] uppercase tracking-wider text-[#94A3B8]">Installed Version</p>
            <p className="mt-1 font-mono tabular-nums text-base font-semibold text-white">
              v{installedVersion}
            </p>
          </div>
          <div className="px-6 py-3.5">
            <p className="text-[11px] uppercase tracking-wider text-[#94A3B8]">Latest Approved</p>
            <p className="mt-1 font-mono tabular-nums text-base font-semibold text-[#5EEAD4]">
              {latestVersion ? `v${latestVersion}` : gateStatus === 'connection_error' ? 'Unavailable' : 'Checking…'}
            </p>
          </div>
          <div className="px-6 py-3.5">
            <p className="text-[11px] uppercase tracking-wider text-[#94A3B8]">Security Authority</p>
            <p className="mt-1 inline-flex items-center gap-1.5 text-xs font-medium text-[#CBD5E1]">
              <ShieldCheck className="h-3.5 w-3.5 text-[#5EEAD4]" />
              {checkResult?.keyId ? `Ed25519 · ${checkResult.keyId.slice(0, 8)}` : 'Official HTTPS + Ed25519'}
            </p>
          </div>
        </div>

        {/* Main Body */}
        <div className="p-6 space-y-5">
          {/* Status Summary */}
          <div className="rounded-xl bg-[#081322] border border-white/10 p-4 space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3 min-w-0">
                {gateStatus === 'checking_initial' ||
                gateStatus === 'verifying' ||
                gateStatus === 'installing' ||
                gateStatus === 'restarting' ? (
                  <RefreshCw className="h-5 w-5 animate-spin text-[#38BDF8] shrink-0 mt-0.5" />
                ) : gateStatus === 'downloading' ? (
                  <Download className="h-5 w-5 text-[#5EEAD4] shrink-0 mt-0.5" />
                ) : gateStatus === 'downloaded' ? (
                  <CheckCircle2 className="h-5 w-5 text-[#5EEAD4] shrink-0 mt-0.5" />
                ) : gateStatus === 'connection_error' || gateStatus === 'failed' ? (
                  <AlertCircle className="h-5 w-5 text-[#FBBF24] shrink-0 mt-0.5" />
                ) : (
                  <ShieldAlert className="h-5 w-5 text-[#FBBF24] shrink-0 mt-0.5" />
                )}
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-white">{statusHeadline}</p>
                  <p className="mt-1 text-xs text-[#94A3B8] leading-relaxed">
                    {errorMessage ||
                      (gateStatus === 'checking_initial'
                        ? 'Verifying installed client signature against the official update server before enabling mirroring and device connections.'
                        : gateStatus === 'mandatory_locked'
                          ? 'All mirroring, USB, Wi-Fi, Bluetooth, live streaming, and settings remain locked until you install this approved stable release. Your account and preferences remain preserved.'
                          : gateStatus === 'downloaded'
                            ? 'Cryptographic SHA-256 and Ed25519 checks succeeded. Complete installation and relaunch to unlock all features.'
                            : 'Transferring signed package directly from the official update server.')}
                  </p>
                </div>
              </div>

              {(gateStatus === 'downloading' || gateStatus === 'verifying') && (
                <span className="font-mono tabular-nums text-sm font-semibold text-[#5EEAD4] shrink-0">
                  {progress.percent}%
                </span>
              )}
            </div>

            {/* Download + Installation Progress Bars */}
            {(gateStatus === 'downloading' ||
              gateStatus === 'verifying' ||
              gateStatus === 'downloaded' ||
              gateStatus === 'installing' ||
              gateStatus === 'restarting') && (
              <div className="space-y-3 pt-1">
                <div>
                  <div className="flex items-center justify-between text-[11px] text-[#94A3B8] mb-1 tabular-nums">
                    <span>
                      Download:{' '}
                      {progress.total > 0
                        ? `${formatBytes(progress.transferred)} / ${formatBytes(progress.total)}`
                        : `${progress.percent}%`}
                    </span>
                    <span className="font-mono text-[#5EEAD4]">
                      {[speedText, etaText].filter(Boolean).join(' · ') || 'Complete'}
                    </span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-white/10 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-[#0284C7] to-[#2DD4BF] transition-all duration-150"
                      style={{ width: `${progress.percent}%` }}
                    />
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between text-[11px] text-[#94A3B8] mb-1 tabular-nums">
                    <span>Installation Progress</span>
                    <span className="font-mono text-[#CBD5E1]">{installPercent}%</span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-[#0EA5E9] to-[#34D399] transition-all duration-200"
                      style={{ width: `${installPercent}%` }}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-4 gap-1.5 text-[11px] font-medium">
                  {['Checked', 'Download', 'Verify Sig', 'Install'].map((label, idx) => (
                    <div
                      key={label}
                      className={`rounded-lg px-2 py-1.5 text-center border ${
                        idx < installStageIndex
                          ? 'bg-emerald-500/15 border-emerald-400/35 text-[#5EEAD4]'
                          : idx === installStageIndex
                            ? 'bg-sky-500/15 border-sky-400/40 text-white'
                            : 'bg-white/[0.03] border-white/10 text-[#94A3B8]'
                      }`}
                    >
                      {label}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Changelog / What's New */}
          {rawNotes.trim() && (
            parsedNotes.categories.length > 0 ? (
              <CategorizedNotesAccordion
                categories={parsedNotes.categories}
                heading={`What's New in v${latestVersion || ''}`}
                expandedKeys={expandedCats}
                onToggleKey={(key) => {
                  setExpandedCats((prev) => {
                    const next = new Set(prev);
                    if (next.has(key)) next.delete(key);
                    else next.add(key);
                    return next;
                  });
                }}
                onToggleAll={() => {
                  if (expandedCats.size >= parsedNotes.categories.length) {
                    setExpandedCats(new Set());
                  } else {
                    setExpandedCats(new Set(parsedNotes.categories.map((c) => c.key)));
                  }
                }}
              />
            ) : (
              <div className="rounded-xl bg-[#081322] border border-white/10 p-4 space-y-1.5">
                <p className="text-xs font-semibold text-white">
                  What&apos;s New in v{latestVersion}
                </p>
                <p className="text-xs text-[#CBD5E1] whitespace-pre-wrap leading-relaxed">
                  {rawNotes}
                </p>
              </div>
            )
          )}

          {/* Action Row */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="text-[11px] text-[#94A3B8] space-y-0.5">
              {matchedArtifact ? (
                <p className="font-mono tabular-nums">
                  {matchedArtifact.fileName} · {formatBytes(matchedArtifact.sizeBytes)}
                  {matchedArtifact.sha256 ? ` · SHA-256 ${matchedArtifact.sha256.slice(0, 12)}…` : ''}
                </p>
              ) : (
                <p>Settings, devices, and account records stay preserved during update.</p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              {canOpenAdminRecovery && onOpenAdminRecovery && (
                <button
                  type="button"
                  onClick={onOpenAdminRecovery}
                  className="btn-glass-secondary inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2.5 text-xs font-medium cursor-pointer"
                >
                  <Shield className="h-3.5 w-3.5 text-[#38BDF8]" />
                  Owner Release Recovery
                </button>
              )}

              {(gateStatus === 'connection_error' || gateStatus === 'failed') && (
                <button
                  type="button"
                  onClick={onRetryCheck}
                  className="btn-primary-gradient inline-flex items-center gap-2 rounded-xl px-5 py-2.5 text-xs font-semibold cursor-pointer"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Retry
                </button>
              )}

              {gateStatus === 'mandatory_locked' && (
                <button
                  type="button"
                  onClick={() => void handleStartUpdate()}
                  className="btn-primary-gradient inline-flex items-center gap-2 rounded-xl px-5 py-2.5 text-xs font-semibold cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" />
                  {matchedArtifact
                    ? `Download & Install v${latestVersion || ''}`
                    : `Update & Reload v${latestVersion || ''}`}
                </button>
              )}

              {gateStatus === 'downloaded' && (
                <button
                  type="button"
                  onClick={() => void handleInstallVerified()}
                  className="btn-primary-gradient inline-flex items-center gap-2 rounded-xl px-5 py-2.5 text-xs font-semibold cursor-pointer"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  {isDesktop ? 'Install & Restart Now' : 'Verify & Reload App'}
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
