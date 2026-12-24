import React, { useEffect, useState } from 'react';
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
} from 'lucide-react';

interface DownloadCenterViewProps {
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
  onInstallPwa?: () => void;
}

type PlatformTab = 'windows' | 'macos' | 'linux';

interface ReleaseArtifact {
  title: string;
  filename: string;
  extension: string;
  arch: string;
  size: string;
  sha256: string;
  type: string;
  recommended?: boolean;
}

export const DownloadCenterView: React.FC<DownloadCenterViewProps> = ({ onNotify, onInstallPwa }) => {
  const [activeTab, setActiveTab] = useState<PlatformTab>('windows');
  const [detectedOs, setDetectedOs] = useState<string>('Detecting...');
  const [detectedArch, setDetectedArch] = useState<string>('x64');
  const [copiedHash, setCopiedHash] = useState<string | null>(null);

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

  const copyChecksum = (hash: string) => {
    navigator.clipboard?.writeText(hash).then(() => {
      setCopiedHash(hash);
      onNotify('Copied SHA-256 checksum to clipboard.', 'success');
      setTimeout(() => setCopiedHash(null), 3000);
    });
  };

  const artifacts: Record<PlatformTab, ReleaseArtifact[]> = {
    windows: [
      {
        title: 'Windows Installer (64-bit)',
        filename: 'ExclusiveMirrorPro-Setup-2.0.0.exe',
        extension: 'EXE',
        arch: 'x64',
        size: '84.2 MB',
        sha256: '9a4e8d3b71c08f42ef998e3b97b0a7246b9a95e7c845b59f3d9b12e6840d12e8',
        type: 'Standard NSIS Installer',
        recommended: detectedOs === 'Windows' && detectedArch === 'x64',
      },
      {
        title: 'Windows MSI Enterprise Package',
        filename: 'ExclusiveMirrorPro-2.0.0.msi',
        extension: 'MSI',
        arch: 'x64',
        size: '86.5 MB',
        sha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
        type: 'Enterprise Windows Installer',
      },
      {
        title: 'Windows Portable Archive',
        filename: 'ExclusiveMirrorPro-2.0.0-win-x64.zip',
        extension: 'ZIP',
        arch: 'x64',
        size: '79.1 MB',
        sha256: '7f83b1657ff1fc53b92dc18148a1d65dfc2d4b1fa3d677284addd200126d9069',
        type: 'Portable (No installation required)',
      },
    ],
    macos: [
      {
        title: 'macOS Apple Silicon (M1/M2/M3/M4)',
        filename: 'ExclusiveMirrorPro-2.0.0-arm64.dmg',
        extension: 'DMG',
        arch: 'ARM64',
        size: '78.6 MB',
        sha256: '1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1c2d3e4f5a6b7c8d9e0f1a2b',
        type: 'Universal Apple Silicon Image',
        recommended: detectedOs === 'macOS' && detectedArch === 'ARM64',
      },
      {
        title: 'macOS Intel (x64)',
        filename: 'ExclusiveMirrorPro-2.0.0-x64.dmg',
        extension: 'DMG',
        arch: 'x64',
        size: '81.4 MB',
        sha256: '3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1c2d3e4f5a6b7c8d9e0f1a2b3c4d',
        type: 'Intel Mac Installer Image',
        recommended: detectedOs === 'macOS' && detectedArch === 'x64',
      },
    ],
    linux: [
      {
        title: 'Linux Universal AppImage',
        filename: 'ExclusiveMirrorPro-2.0.0.AppImage',
        extension: 'AppImage',
        arch: 'x64',
        size: '88.3 MB',
        sha256: '5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f',
        type: 'Portable Executable for all Linux distros',
        recommended: detectedOs === 'Linux',
      },
      {
        title: 'Debian / Ubuntu Package',
        filename: 'exclusive-mirror-pro_2.0.0_amd64.deb',
        extension: 'DEB',
        arch: 'x64',
        size: '64.9 MB',
        sha256: '7a8b9c0d1e2f3a4b5c6d7e8f9a0b1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f7a8b',
        type: 'Debian / Ubuntu / Linux Mint Installer',
      },
      {
        title: 'Fedora / RedHat Package',
        filename: 'exclusive-mirror-pro-2.0.0.x86_64.rpm',
        extension: 'RPM',
        arch: 'x64',
        size: '65.2 MB',
        sha256: '9c0d1e2f3a4b5c6d7e8f9a0b1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f7a8b9c0d',
        type: 'Fedora / RHEL / openSUSE Package',
      },
    ],
  };

  return (
    <div className="space-y-8 max-w-6xl mx-auto">
      {/* Header Banner */}
      <div className="rounded-2xl bg-gradient-to-r from-[#0D121F] via-[#10172A] to-[#0D121F] p-8 panel-border relative overflow-hidden">
        <div className="absolute top-0 right-0 -mt-10 -mr-10 h-64 w-64 rounded-full bg-[#3B82F6]/10 blur-3xl pointer-events-none" />
        <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-2 rounded-full bg-[#3B82F6]/15 px-3 py-1 text-[11px] font-medium text-[#60A5FA] border border-[#3B82F6]/20">
              <Sparkles className="h-3.5 w-3.5" />
              Official Desktop Release v2.0.0
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold text-white tracking-tight">
              Download Exclusive Mirror Pro
            </h1>
            <p className="text-sm text-[#94A3B8] max-w-2xl leading-relaxed">
              Standalone native application for Windows, macOS, and Linux. Built with zero terminal requirements, hardware-accelerated video decoding, low-latency ADB engine, and automated background updates.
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
            <a
              href="https://github.com/exclusive-mirror/exclusive-mirror-pro/releases"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#3B82F6] px-5 py-3 text-xs font-semibold text-white hover:bg-[#2563EB] shadow-lg shadow-[#3B82F6]/20 transition-all cursor-pointer"
            >
              <ExternalLink className="h-4 w-4" />
              GitHub Releases
            </a>
          </div>
        </div>

        {/* System detection bar */}
        <div className="mt-6 pt-6 border-t border-white/8 flex flex-wrap items-center gap-6 text-xs text-[#94A3B8]">
          <div className="flex items-center gap-2">
            <Laptop className="h-4 w-4 text-[#60A5FA]" />
            <span>Detected System:</span>
            <span className="font-semibold text-white">{detectedOs} ({detectedArch})</span>
          </div>
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-[#4ADE80]" />
            <span>Security:</span>
            <span className="text-[#E2E8F0]">Digitally Verified &amp; Sandboxed</span>
          </div>
          <div className="flex items-center gap-2">
            <Cpu className="h-4 w-4 text-[#A78BFA]" />
            <span>Hardware Decoding:</span>
            <span className="text-[#E2E8F0]">Direct3D 11 / Metal / VA-API</span>
          </div>
        </div>
      </div>

      {/* Platform Selection Tabs */}
      <div className="flex items-center gap-2 border-b border-white/10 pb-4">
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
          {detectedOs === 'Linux' && (
            <span className="rounded-full bg-[#3B82F6]/20 px-2 py-0.5 text-[10px] text-[#60A5FA]">
              Detected
            </span>
          )}
        </button>
      </div>

      {/* Artifacts List */}
      <div className="grid grid-cols-1 gap-4">
        {artifacts[activeTab].map((art) => (
          <div
            key={art.filename}
            className={`rounded-xl bg-[#0D1017] p-5 panel-border flex flex-col md:flex-row md:items-center justify-between gap-5 transition-all ${
              art.recommended ? 'border-[#3B82F6]/50 bg-[#0E1526]' : ''
            }`}
          >
            <div className="space-y-1.5 min-w-0">
              <div className="flex items-center gap-2.5">
                <span className="rounded bg-[#162238] px-2 py-0.5 text-[10px] font-mono font-bold text-[#60A5FA] border border-[#3B82F6]/20">
                  {art.extension}
                </span>
                <h3 className="text-sm font-semibold text-white truncate">{art.title}</h3>
                {art.recommended && (
                  <span className="rounded-full bg-[#4ADE80]/15 px-2.5 py-0.5 text-[10px] font-medium text-[#4ADE80] border border-[#4ADE80]/20">
                    Recommended for your PC
                  </span>
                )}
              </div>
              <p className="text-xs text-[#94A3B8]">{art.type} · Architecture: <span className="text-white font-mono">{art.arch}</span> · Size: <span className="text-white">{art.size}</span></p>

              <div className="flex items-center gap-2 pt-1">
                <span className="text-[11px] text-[#64748B]">SHA-256:</span>
                <code className="text-[10px] text-[#94A3B8] font-mono bg-[#090C12] px-2 py-0.5 rounded truncate max-w-xs sm:max-w-md">
                  {art.sha256}
                </code>
                <button
                  type="button"
                  onClick={() => copyChecksum(art.sha256)}
                  title="Copy SHA-256 checksum"
                  className="text-[#94A3B8] hover:text-white p-1"
                >
                  {copiedHash === art.sha256 ? (
                    <CheckCircle2 className="h-3.5 w-3.5 text-[#4ADE80]" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>
            </div>

            <div className="flex items-center gap-3 shrink-0">
              <a
                href={`https://github.com/exclusive-mirror/exclusive-mirror-pro/releases/download/v2.0.0/${art.filename}`}
                className={`inline-flex items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-xs font-semibold transition-all cursor-pointer ${
                  art.recommended
                    ? 'bg-[#3B82F6] text-white hover:bg-[#2563EB] shadow-lg shadow-[#3B82F6]/20'
                    : 'bg-[#161E2E] text-white panel-border hover:bg-[#1E2940]'
                }`}
              >
                <Download className="h-4 w-4" />
                Download {art.extension}
              </a>
            </div>
          </div>
        ))}
      </div>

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
              <span><strong className="text-white">macOS:</strong> macOS 10.15 Catalina or later (Apple Silicon or Intel).</span>
            </li>
            <li className="flex items-start gap-2">
              <CheckCircle2 className="h-3.5 w-3.5 text-[#4ADE80] shrink-0 mt-0.5" />
              <span><strong className="text-white">Linux:</strong> Ubuntu 20.04+, Debian 11+, Fedora 36+ with WebKitGTK.</span>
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
            <li>1. Download the installer for your operating system above.</li>
            <li>2. Run the installer or extract the portable application archive.</li>
            <li>3. Connect your Android phone via USB cable or local Wi-Fi.</li>
            <li>4. Accept the USB Debugging RSA prompt on your phone screen.</li>
            <li>5. Enjoy up to 4K / 120 FPS latency-free screen mirroring!</li>
          </ol>
        </div>
      </div>
    </div>
  );
};
