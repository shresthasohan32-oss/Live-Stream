import React from 'react';
import { VERIFIED_FEATURE_MANIFEST, CATEGORY_META } from '../lib/releaseNotesParser';
import { Lock, Monitor, RefreshCw, ShieldCheck, Smartphone, Cpu } from 'lucide-react';
import type { HardwareCapabilities, SystemStatus } from '../types';

import emblemImg from '../assets/images/exclusive_mirror_emblem_1797998586654.jpg';

interface AboutViewProps {
  systemStatus: SystemStatus | null;
  capabilities: HardwareCapabilities | null;
  onCheckUpdates?: () => void;
}

export const AboutView: React.FC<AboutViewProps> = ({
  systemStatus,
  capabilities,
  onCheckUpdates,
}) => {
  return (
    <div className="space-y-6">
      <div className="rounded-2xl bg-[#081322]/90 p-6 panel-border flex flex-col sm:flex-row items-start sm:items-center justify-between gap-5">
        <div className="flex flex-col sm:flex-row items-start sm:items-center gap-5">
          <div className="h-16 w-16 rounded-2xl overflow-hidden bg-[#040914] border border-sky-300/30 shadow-[0_10px_28px_rgba(2,132,199,0.28)] shrink-0">
            <img
              src={emblemImg}
              alt="Exclusive Mirror emblem"
              referrerPolicy="no-referrer"
              className="h-full w-full object-cover"
            />
          </div>
          <div>
            <h2 className="text-xl font-semibold text-white">Exclusive Mirror Pro</h2>
            <p className="mt-1 max-w-2xl text-sm text-[#93B4D3]">
              Precision Android-to-PC screen mirroring control studio built for crisp video
              output, low-latency interaction, audio monitoring, recording, and verified file
              transfers.
            </p>
          </div>
        </div>
        {onCheckUpdates && (
          <button
            type="button"
            onClick={onCheckUpdates}
            className="inline-flex items-center gap-2 rounded-xl bg-[#0C2542] px-4 py-2.5 text-xs font-medium text-[#7DD3FC] panel-border hover:bg-[#133459] whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Check for Updates
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="rounded-xl bg-[#081322] p-6 panel-border space-y-4">
          <div className="flex items-center gap-2.5 text-white">
            <Monitor className="h-4 w-4 text-[#38BDF8]" />
            <h3 className="text-sm font-semibold">Live Runtime Capabilities</h3>
          </div>
          <div className="space-y-2.5 text-xs text-[#CBD5E1]">
            <p className="leading-relaxed">
              This studio executes real display capture (`getDisplayMedia`) and USB/Wi-Fi H.264
              streaming, real frame-rate &amp; drop measurement, Web Audio peak metering,
              recording, PNG screenshots, WebUSB/Web Bluetooth discovery pickers, and
              SHA-256-verified file transfer staging backed by the local Express server.
            </p>
            <div className="pt-3 border-t border-white/8 grid grid-cols-2 gap-y-2">
              <span className="text-[#64748B]">Host Platform</span>
              <span className="font-mono text-right text-[#E2E8F0]">
                {systemStatus ? `${systemStatus.platform} (${systemStatus.arch})` : '—'}
              </span>
              <span className="text-[#64748B]">Host ADB Binary</span>
              <span className="text-right text-[#E2E8F0]">
                {systemStatus?.adb.available ? 'Available' : 'Not installed'}
              </span>
              <span className="text-[#64748B]">Display Capture</span>
              <span className="text-right text-[#E2E8F0]">
                {capabilities?.displayMediaSupported ? 'Supported' : 'Unavailable'}
              </span>
              <span className="text-[#64748B]">WebUSB / Bluetooth</span>
              <span className="text-right text-[#E2E8F0]">
                {capabilities?.webUsbSupported ? 'USB Ready' : 'No USB'} ·{' '}
                {capabilities?.webBluetoothSupported ? 'BT Ready' : 'No BT'}
              </span>
            </div>
          </div>
        </div>

        <div className="rounded-xl bg-[#081322] p-6 panel-border space-y-4">
          <div className="flex items-center gap-2.5 text-white">
            <ShieldCheck className="h-4 w-4 text-[#4ADE80]" />
            <h3 className="text-sm font-semibold">Security & Trust Architecture</h3>
          </div>
          <ul className="space-y-2.5 text-xs text-[#CBD5E1] leading-relaxed">
            <li className="flex items-start gap-2.5">
              <Lock className="h-3.5 w-3.5 mt-0.5 text-[#38BDF8] shrink-0" />
              <span>
                All ADB commands run via strict parameterized process arguments (`execFile`),
                blocking shell injection and validating IP addresses, ports, serial IDs, and
                key events.
              </span>
            </li>
            <li className="flex items-start gap-2.5">
              <Smartphone className="h-3.5 w-3.5 mt-0.5 text-[#5EEAD4] shrink-0" />
              <span>
                No hidden background capture. Screen capture, USB access, and Bluetooth scans
                always require explicit user consent through standard system prompts.
              </span>
            </li>
            <li className="flex items-start gap-2.5">
              <Cpu className="h-3.5 w-3.5 mt-0.5 text-[#4ADE80] shrink-0" />
              <span>
                Update packages are signed with Ed25519 keys and verified via SHA-256 digests
                before installation while preserving all saved settings and accounts.
              </span>
            </li>
          </ul>
        </div>
      </div>

      <div className="rounded-xl bg-[#081322] p-6 panel-border space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-white">All Included Features</h3>
          <span className="text-xs text-[#94A3B8]">Complete studio capability inventory</span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {VERIFIED_FEATURE_MANIFEST.map((group) => {
            const meta = CATEGORY_META.find((m) => m.key === group.key);
            return (
              <div
                key={group.key}
                className="rounded-xl bg-[#050D1A] border border-sky-200/10 p-4 space-y-2"
              >
                <p className="text-xs font-semibold text-[#38BDF8]">
                  {meta?.label || group.key}
                </p>
                <ul className="space-y-1.5 text-xs text-[#CBD5E1]">
                  {group.items.map((item, idx) => (
                    <li
                      key={idx}
                      className="leading-relaxed pl-3 relative before:content-['·'] before:absolute before:left-0 before:text-sky-400/80 before:font-bold"
                    >
                      {item}
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </div>
      </div>

      <div className="rounded-xl bg-[#081322] p-6 panel-border space-y-3">
        <h3 className="text-sm font-semibold text-white">Cross-Platform Desktop Architecture</h3>
        <p className="text-xs leading-relaxed text-[#94A3B8]">
          Built with an independent native in-app mirroring engine, Direct3D 11 / Metal / VA-API hardware
          acceleration, bundled ADB transport, internal Android capture agent (MediaProjection &amp; MediaCodec),
          and real-time GPU telemetry. No third-party player windows or terminal commands required.
        </p>
      </div>
    </div>
  );
};
