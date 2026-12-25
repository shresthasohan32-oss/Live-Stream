import React, { useCallback, useEffect, useState } from 'react';
import {
  Download,
  Laptop,
  Monitor,
  Apple,
  Cpu,
  ShieldCheck,
  CheckCircle2,
  Copy,
  Terminal,
  FileCode,
  Sparkles,
  ExternalLink,
  Info,
  RefreshCw,
  AlertCircle,
} from 'lucide-react';
import { getDesktopBridge } from '../services/desktopBridge';
import { toFriendlyMessage } from '../lib/friendlyMessage';

interface DownloadCenterViewProps {
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
  onInstallPwa?: () => void;
}

type PlatformTab = 'windows' | 'macos' | 'linux';
type ReleaseChannel = 'stable' | 'beta';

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

function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return 'Unknown size';
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) return `${mb.toFixed(1)} MB`;
  const kb = bytes / 1024;
  return `${Math.round(kb)} KB`;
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

export const DownloadCenterView: React.FC<DownloadCenterViewProps> = ({ onNotify, onInstallPwa }) => {
  const desktopBridge = getDesktopBridge();
  const [activeTab, setActiveTab] = useState<PlatformTab>('windows');
  const [channel, setChannel] = useState<ReleaseChannel>('stable');
  const [detectedOs, setDetectedOs] = useState<string>('Detecting...');
  const [detectedArch, setDetectedArch] = useState<string>('x64');
  const [copiedHash, setCopiedHash] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [releaseData, setReleaseData] = useState<LiveReleaseResponse | null>(null);

  useEffect(() => {
    const userAgent = navigator.userAgent.toLowerCase();
    const platform = (navigator as any).userAgentData?.platform?.toLowerCase() || navigator.platform.toLowerCase();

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

  const loadReleases = useCallback(async (targetChannel: ReleaseChannel) => {
    setLoading(true);
    setFetchError(null);
    try {
      const res = await fetch(`/api/releases/latest?channel=${encodeURIComponent(targetChannel)}`);
      const data = (await res.json()) as LiveReleaseResponse;
      if (!res.ok) {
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
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadReleases(channel);
  }, [channel, loadReleases]);

  const copyChecksum = (hash: string) => {
    navigator.clipboard?.writeText(hash).then(() => {
      setCopiedHash(hash);
      onNotify('Copied SHA-256 checksum to clipboard.', 'success');
      setTimeout(() => setCopiedHash(null), 3000);
    });
  };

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

  const activeAssets = (releaseData?.assets || []).filter((a) => a.platform === activeTab);
  const countByPlatform = (plat: PlatformTab) =>
    (releaseData?.assets || []).filter((a) => a.platform === plat).length;

  const publishedDateLabel = releaseData?.release?.publishedAt
    ? new Date(releaseData.release.publishedAt).toLocaleDateString(undefined, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      })
    : null;

  const releasesPageUrl = releaseData?.release?.htmlUrl || releaseData?.releasesUrl || null;

  return (
    <div className="space-y-8 max-w-6xl mx-auto">
      {/* Header Banner */}
      <div className="rounded-2xl bg-gradient-to-r from-[#0D121F] via-[#10172A] to-[#0D121F] p-8 panel-border relative overflow-hidden">
        <div className="absolute top-0 right-0 -mt-10 -mr-10 h-64 w-64 rounded-full bg-[#3B82F6]/10 blur-3xl pointer-events-none" />
        <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-2 rounded-full bg-[#3B82F6]/15 px-3 py-1 text-[11px] font-medium text-[#60A5FA] border border-[#3B82F6]/20">
              <Sparkles className="h-3.5 w-3.5" />
              {releaseData?.release
                ? `Published Release ${releaseData.release.tagName}${releaseData.release.prerelease ? ' (Pre-release)' : ''}`
                : 'Live GitHub Releases Feed'}
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold text-white tracking-tight">
              Download Exclusive Mirror Pro
            </h1>
            <p className="text-sm text-[#94A3B8] max-w-2xl leading-relaxed">
              Installers are loaded live from your configured GitHub Releases repository with verified file sizes, release notes, and SHA-256 checksums whenever published.
            </p>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 shrink-0">
            {onInstallPwa && (
              <button
                type="button"
                onClick={onInstallPwa}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#162238] px-5 py-3 text-xs font-semibold text-[#60A5FA] panel-border hover:bg-[#1E2E4A] transition-colors cursor-pointer"
              >
                <Download className="h-4 w-4" />
                Install Web App (PWA)
              </button>
            )}
            {releasesPageUrl && (
              <button
                type="button"
                onClick={() => openExternal(releasesPageUrl)}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#3B82F6] px-5 py-3 text-xs font-semibold text-white hover:bg-[#2563EB] shadow-lg shadow-[#3B82F6]/20 transition-all cursor-pointer"
              >
                <ExternalLink className="h-4 w-4" />
                GitHub Releases
              </button>
            )}
          </div>
        </div>

        {/* System detection bar */}
        <div className="mt-6 pt-6 border-t border-white/8 flex flex-wrap items-center justify-between gap-4 text-xs text-[#94A3B8]">
          <div className="flex flex-wrap items-center gap-6">
            <div className="flex items-center gap-2">
              <Laptop className="h-4 w-4 text-[#60A5FA]" />
              <span>Detected System:</span>
              <span className="font-semibold text-white">{detectedOs} ({detectedArch})</span>
            </div>
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-[#4ADE80]" />
              <span>Integrity:</span>
              <span className="text-[#E2E8F0]">Live SHA256SUMS.txt Verification</span>
            </div>
            <div className="flex items-center gap-2">
              <Cpu className="h-4 w-4 text-[#A78BFA]" />
              <span>Repository:</span>
              <span className="text-[#E2E8F0] font-mono">
                {releaseData?.repo || 'Not configured'}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <select
              value={channel}
              onChange={(e) => setChannel(e.target.value as ReleaseChannel)}
              className="rounded-lg bg-[#090C12] px-3 py-1.5 text-xs text-white panel-border"
              aria-label="Release channel"
            >
              <option value="stable">Stable Channel</option>
              <option value="beta">Beta / Pre-release</option>
            </select>
            <button
              type="button"
              onClick={() => void loadReleases(channel)}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#161E2E] px-3 py-1.5 text-xs font-medium text-[#E2E8F0] panel-border hover:bg-[#1E2940] disabled:opacity-60 cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        </div>
      </div>

      {/* Platform Selection Tabs */}
      <div className="flex items-center gap-2 border-b border-white/10 pb-4 flex-wrap">
        <button
          type="button"
          onClick={() => setActiveTab('windows')}
          className={`inline-flex items-center gap-2.5 rounded-xl px-5 py-2.5 text-xs font-medium transition-all cursor-pointer ${
            activeTab === 'windows'
              ? 'bg-[#1E293B] text-white panel-border shadow-md'
              : 'text-[#94A3B8] hover:text-white hover:bg-white/5'
          }`}
        >
          <Monitor className="h-4 w-4 text-[#60A5FA]" />
          Windows
          {releaseData?.release && (
            <span className="text-[10px] font-mono text-[#94A3B8]">({countByPlatform('windows')})</span>
          )}
          {detectedOs === 'Windows' && (
            <span className="rounded-full bg-[#3B82F6]/20 px-2 py-0.5 text-[10px] text-[#60A5FA]">
              Detected
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('macos')}
          className={`inline-flex items-center gap-2.5 rounded-xl px-5 py-2.5 text-xs font-medium transition-all cursor-pointer ${
            activeTab === 'macos'
              ? 'bg-[#1E293B] text-white panel-border shadow-md'
              : 'text-[#94A3B8] hover:text-white hover:bg-white/5'
          }`}
        >
          <Apple className="h-4 w-4 text-[#E2E8F0]" />
          macOS
          {releaseData?.release && (
            <span className="text-[10px] font-mono text-[#94A3B8]">({countByPlatform('macos')})</span>
          )}
          {detectedOs === 'macOS' && (
            <span className="rounded-full bg-[#3B82F6]/20 px-2 py-0.5 text-[10px] text-[#60A5FA]">
              Detected
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('linux')}
          className={`inline-flex items-center gap-2.5 rounded-xl px-5 py-2.5 text-xs font-medium transition-all cursor-pointer ${
            activeTab === 'linux'
              ? 'bg-[#1E293B] text-white panel-border shadow-md'
              : 'text-[#94A3B8] hover:text-white hover:bg-white/5'
          }`}
        >
          <Terminal className="h-4 w-4 text-[#4ADE80]" />
          Linux
          {releaseData?.release && (
            <span className="text-[10px] font-mono text-[#94A3B8]">({countByPlatform('linux')})</span>
          )}
          {detectedOs === 'Linux' && (
            <span className="rounded-full bg-[#3B82F6]/20 px-2 py-0.5 text-[10px] text-[#60A5FA]">
              Detected
            </span>
          )}
        </button>
      </div>

      {/* Live Release Status & Artifacts */}
      {loading ? (
        <div className="rounded-xl bg-[#0D1017] p-8 panel-border flex items-center justify-center gap-3 text-xs text-[#94A3B8]">
          <RefreshCw className="h-4 w-4 animate-spin text-[#60A5FA]" />
          Checking published releases...
        </div>
      ) : fetchError ? (
        <div className="rounded-xl bg-[#0D1017] p-5 panel-border flex items-start gap-3 text-xs">
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-[#FBBF24]" />
          <div className="space-y-1">
            <p className="font-semibold text-white">Downloads unavailable right now</p>
            <p className="text-[#94A3B8] leading-relaxed">{fetchError}</p>
          </div>
        </div>
      ) : !releaseData?.configured ? (
        <div className="rounded-xl bg-[#0D1017] p-6 panel-border space-y-3">
          <div className="flex items-start gap-3">
            <Info className="h-5 w-5 text-[#60A5FA] shrink-0 mt-0.5" />
            <div className="space-y-1.5 text-xs">
              <h3 className="text-sm font-semibold text-white">No GitHub Releases repository connected yet</h3>
              <p className="text-[#94A3B8] leading-relaxed">
                {releaseData?.reason ||
                  'Set GITHUB_REPOSITORY (owner/repo) or GH_OWNER and GH_REPO in your server environment to display real published installers and checksums.'}
              </p>
              <p className="text-[#64748B] leading-relaxed">
                No placeholder links or synthetic checksums are shown here. Once you push a version tag (for example <code className="text-[#E2E8F0] font-mono bg-[#090C12] px-1.5 py-0.5 rounded">v2.0.0</code>) to your GitHub repository, the Release workflow will build Windows (<code className="font-mono text-[#CBD5E1]">.exe</code> / <code className="font-mono text-[#CBD5E1]">.msi</code>), macOS (<code className="font-mono text-[#CBD5E1]">.dmg</code>), and Linux (<code className="font-mono text-[#CBD5E1]">.AppImage</code> / <code className="font-mono text-[#CBD5E1]">.deb</code>) installers and publish them automatically.
              </p>
            </div>
          </div>
        </div>
      ) : !releaseData.release ? (
        <div className="rounded-xl bg-[#0D1017] p-6 panel-border space-y-3">
          <div className="flex items-start gap-3">
            <Info className="h-5 w-5 text-[#60A5FA] shrink-0 mt-0.5" />
            <div className="space-y-1.5 text-xs">
              <h3 className="text-sm font-semibold text-white">No published release available yet</h3>
              <p className="text-[#94A3B8] leading-relaxed">
                {releaseData.reason || `No published ${channel} release found on ${releaseData.repo}.`}
              </p>
              {releaseData.releasesUrl && (
                <button
                  type="button"
                  onClick={() => openExternal(releaseData.releasesUrl!)}
                  className="inline-flex items-center gap-1.5 text-[#60A5FA] hover:text-[#93C5FD] font-medium pt-1 cursor-pointer"
                >
                  Open {releaseData.repo} Releases
                  <ExternalLink className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-5">
          {/* Artifact rows for selected OS */}
          {activeAssets.length === 0 ? (
            <div className="rounded-xl bg-[#0D1017] p-6 panel-border text-xs text-[#94A3B8]">
              Release <span className="text-white font-mono">{releaseData.release.tagName}</span> does not include any published installers for <span className="text-white capitalize">{activeTab}</span> yet.
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4">
              {activeAssets.map((art) => {
                const isRecommended =
                  detectedOs.toLowerCase() === art.platform &&
                  (art.arch.toLowerCase() === detectedArch.toLowerCase() || art.arch === 'Universal');

                return (
                  <div
                    key={art.name}
                    className={`rounded-xl bg-[#0D1017] p-5 panel-border flex flex-col md:flex-row md:items-center justify-between gap-5 transition-all ${
                      isRecommended ? 'border-[#3B82F6]/50 bg-[#0E1526]' : ''
                    }`}
                  >
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex items-center gap-2.5 flex-wrap">
                        <span className="rounded bg-[#162238] px-2 py-0.5 text-[10px] font-mono font-bold text-[#60A5FA] border border-[#3B82F6]/20">
                          {art.format}
                        </span>
                        <h3 className="text-sm font-semibold text-white truncate">{art.name}</h3>
                        {isRecommended && (
                          <span className="rounded-full bg-[#4ADE80]/15 px-2.5 py-0.5 text-[10px] font-medium text-[#4ADE80] border border-[#4ADE80]/20">
                            Recommended for your PC
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-[#94A3B8]">
                        {describeFormat(art.format, art.platform)} · Architecture:{' '}
                        <span className="text-white font-mono">{art.arch}</span> · Size:{' '}
                        <span className="text-white">{formatFileSize(art.sizeBytes)}</span>
                        {publishedDateLabel ? ` · Published ${publishedDateLabel}` : ''}
                      </p>

                      <div className="flex items-center gap-2 pt-1 flex-wrap">
                        <span className="text-[11px] text-[#64748B]">SHA-256:</span>
                        {art.sha256 ? (
                          <>
                            <code className="text-[10px] text-[#94A3B8] font-mono bg-[#090C12] px-2 py-0.5 rounded truncate max-w-xs sm:max-w-md">
                              {art.sha256}
                            </code>
                            <button
                              type="button"
                              onClick={() => copyChecksum(art.sha256!)}
                              title="Copy SHA-256 checksum"
                              className="text-[#94A3B8] hover:text-white p-1 cursor-pointer"
                            >
                              {copiedHash === art.sha256 ? (
                                <CheckCircle2 className="h-3.5 w-3.5 text-[#4ADE80]" />
                              ) : (
                                <Copy className="h-3.5 w-3.5" />
                              )}
                            </button>
                          </>
                        ) : (
                          <span className="text-[11px] text-[#64748B] italic">
                            Checksum not published for this asset
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-3 shrink-0">
                      <button
                        type="button"
                        onClick={() => openExternal(art.downloadUrl)}
                        className={`inline-flex items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-xs font-semibold transition-all cursor-pointer ${
                          isRecommended
                            ? 'bg-[#3B82F6] text-white hover:bg-[#2563EB] shadow-lg shadow-[#3B82F6]/20'
                            : 'bg-[#161E2E] text-white panel-border hover:bg-[#1E2940]'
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

          {/* Published Release Notes */}
          {releaseData.release.body.trim() && (
            <div className="rounded-xl bg-[#0D1017] p-5 panel-border space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold text-white">
                  Release Notes — {releaseData.release.name || releaseData.release.tagName}
                </h3>
                {publishedDateLabel && (
                  <span className="text-[11px] text-[#64748B]">{publishedDateLabel}</span>
                )}
              </div>
              <pre className="text-xs text-[#94A3B8] whitespace-pre-wrap font-sans leading-relaxed max-h-48 overflow-y-auto">
                {releaseData.release.body}
              </pre>
            </div>
          )}
        </div>
      )}

      {/* Requirements & Installation Instructions */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-4">
        {/* System Requirements */}
        <div className="rounded-xl bg-[#0D1017] p-6 panel-border space-y-4">
          <div className="flex items-center gap-2.5 text-white font-semibold text-sm">
            <Info className="h-4 w-4 text-[#60A5FA]" />
            Minimum System Requirements
          </div>
          <ul className="space-y-2.5 text-xs text-[#94A3B8]">
            <li className="flex items-start gap-2">
              <CheckCircle2 className="h-3.5 w-3.5 text-[#4ADE80] shrink-0 mt-0.5" />
              <span><strong className="text-white">Windows:</strong> Windows 10/11 (64-bit), Direct3D 11 capable graphics.</span>
            </li>
            <li className="flex items-start gap-2">
              <CheckCircle2 className="h-3.5 w-3.5 text-[#4ADE80] shrink-0 mt-0.5" />
              <span><strong className="text-white">macOS:</strong> macOS 12 Monterey or later (Apple Silicon or Intel).</span>
            </li>
            <li className="flex items-start gap-2">
              <CheckCircle2 className="h-3.5 w-3.5 text-[#4ADE80] shrink-0 mt-0.5" />
              <span><strong className="text-white">Linux:</strong> Ubuntu 20.04+, Debian 11+, or compatible x64 distro.</span>
            </li>
            <li className="flex items-start gap-2">
              <CheckCircle2 className="h-3.5 w-3.5 text-[#4ADE80] shrink-0 mt-0.5" />
              <span><strong className="text-white">Android:</strong> Android 5.0+ (USB Debugging enabled). Android 11+ for Wireless ADB.</span>
            </li>
          </ul>
        </div>

        {/* Installation Instructions */}
        <div className="rounded-xl bg-[#0D1017] p-6 panel-border space-y-4">
          <div className="flex items-center gap-2.5 text-white font-semibold text-sm">
            <FileCode className="h-4 w-4 text-[#A78BFA]" />
            Installation &amp; Setup Guide
          </div>
          <ol className="space-y-2.5 text-xs text-[#94A3B8]">
            <li>1. Download the installer for your operating system once published above.</li>
            <li>2. Verify the SHA-256 checksum if provided for that release asset.</li>
            <li>3. Run the installer (.exe, .msi, .dmg, .AppImage, or .deb).</li>
            <li>4. Connect your Android phone via USB cable or Wireless ADB and approve RSA debugging.</li>
            <li>5. Windows NSIS (.exe), Linux AppImage, and signed macOS builds support in-app auto-updates; .msi and .deb packages upgrade manually. Your data is preserved in both cases.</li>
          </ol>
        </div>
      </div>
    </div>
  );
};
