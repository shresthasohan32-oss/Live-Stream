import React from 'react';
import {
  Camera,
  Circle,
  Gamepad2,
  Link2,
  RefreshCw,
  Upload,
  Wifi,
  Usb,
  Bluetooth,
  Cpu,
} from 'lucide-react';
import type {
  AudioSettings,
  NavSection,
  StreamTelemetry,
  SystemStatus,
  TrustedDevice,
  VideoQualitySettings,
} from '../types';
import { formatBytes } from '../lib/capabilities';
import { MirrorStage } from './MirrorStage';

interface DashboardViewProps {
  stream: MediaStream | null;
  videoRef: React.RefObject<HTMLVideoElement | null>;
  telemetry: StreamTelemetry;
  systemStatus: SystemStatus | null;
  activeDevice: TrustedDevice | null;
  quality: VideoQualitySettings;
  audio: AudioSettings;
  isRecording: boolean;
  isPaused: boolean;
  recordingDuration: number;
  adbDevicesCount: number;
  transferCount: number;
  onStartMirror: () => void;
  onStopMirror: () => void;
  onScreenshot: () => void;
  onToggleRecord: () => void;
  onTogglePauseRecord: () => void;
  onNavigate: (section: NavSection) => void;
  onRefreshSystem: () => void;
  onFileDrop: (files: FileList) => void;
  onStageTap: (nx: number, ny: number) => void;
  onStageSwipe: (x1: number, y1: number, x2: number, y2: number) => void;
  desktopTouchEnabled?: boolean;
  onToggleDesktopTouch?: () => void;
  phoneAudioActive?: boolean;
  onTogglePhoneAudio?: () => void;
  onToggleFillScreen?: () => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  stream,
  videoRef,
  telemetry,
  systemStatus,
  activeDevice,
  quality,
  audio,
  isRecording,
  isPaused,
  recordingDuration,
  adbDevicesCount,
  transferCount,
  onStartMirror,
  onStopMirror,
  onScreenshot,
  onToggleRecord,
  onTogglePauseRecord,
  onNavigate,
  onRefreshSystem,
  onFileDrop,
  onStageTap,
  onStageSwipe,
  desktopTouchEnabled = true,
  onToggleDesktopTouch,
  phoneAudioActive = false,
  onTogglePhoneAudio,
  onToggleFillScreen,
}) => {
  const primaryNetwork = systemStatus?.networks[0];

  const connectionLabel =
    activeDevice?.connectionType === 'usb'
      ? 'USB Debugging (ADB)'
      : activeDevice?.connectionType === 'wireless-adb'
        ? 'Wireless ADB'
        : activeDevice?.connectionType === 'wifi'
          ? 'Wi-Fi Direct / LAN'
          : activeDevice?.connectionType === 'bluetooth'
            ? 'Bluetooth Assisted'
            : stream
              ? 'Live Display Capture'
              : 'No Device Linked';

  return (
    <div className="space-y-6">
      {/* Top 4-column summary strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-xl bg-[#081322] p-5 panel-border">
          <p className="text-xs font-medium text-[#94A3B8]">Connection</p>
          <p className="mt-2 font-display text-lg font-semibold text-white truncate">
            {stream ? 'Streaming Live' : adbDevicesCount > 0 ? 'ADB Ready' : 'Standby'}
          </p>
          <p className="mt-1 text-xs text-[#64748B] truncate">{connectionLabel}</p>
        </div>

        <div className="rounded-xl bg-[#081322] p-5 panel-border">
          <p className="text-xs font-medium text-[#94A3B8]">Output & Frame Rate</p>
          <p className="mt-2 font-mono text-lg font-medium tabular-nums text-white">
            {stream ? `${telemetry.width}×${telemetry.height}` : quality.resolution === 'auto' ? 'Auto' : quality.resolution}
          </p>
          <p className="mt-1 text-xs font-mono tabular-nums text-[#64748B]">
            {stream ? `${telemetry.currentFps} FPS · Drop ${telemetry.droppedFrames}` : `Target ${quality.fps} FPS · ${quality.codec.toUpperCase()}`}
          </p>
        </div>

        <div className="rounded-xl bg-[#081322] p-5 panel-border">
          <p className="text-xs font-medium text-[#94A3B8]">Bitrate & Frame Time</p>
          <p className="mt-2 font-mono text-lg font-medium tabular-nums text-white">
            {stream ? `${telemetry.estimatedBitrateMbps.toFixed(1)} Mbps` : `${quality.bitrateMbps} Mbps target`}
          </p>
          <p className="mt-1 text-xs font-mono tabular-nums text-[#64748B]">
            {stream ? `${telemetry.frameTimeMs.toFixed(1)} ms frame delta` : 'Awaiting live stream'}
          </p>
        </div>

        <div className="rounded-xl bg-[#081322] p-5 panel-border">
          <p className="text-xs font-medium text-[#94A3B8]">Host CPU & Memory</p>
          <p className="mt-2 font-mono text-lg font-medium tabular-nums text-white">
            {systemStatus ? `${systemStatus.cpu.usagePercent.toFixed(1)}% CPU` : 'Measuring...'}
          </p>
          <p className="mt-1 text-xs font-mono tabular-nums text-[#64748B]">
            {systemStatus
              ? `${formatBytes(systemStatus.memory.usedBytes)} / ${formatBytes(systemStatus.memory.totalBytes)}`
              : 'Reading host metrics'}
          </p>
        </div>
      </div>

      {/* Main Split: Live Screen Preview + Device & System Column */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12 items-stretch">
        <div className="xl:col-span-8 flex flex-col">
          <div className="mb-3 flex items-center justify-between gap-4">
            <h2 className="text-base font-semibold text-white">Live Preview</h2>
            <div className="flex items-center gap-2 text-xs text-[#64748B]">
              <span>{stream ? 'Drag files here to stage transfer' : 'Select a source or connect Android'}</span>
            </div>
          </div>
          <MirrorStage
            stream={stream}
            videoRef={videoRef}
            telemetry={telemetry}
            quality={quality}
            activeDevice={activeDevice}
            audioMuted={audio.muted}
            audioVolume={audio.volume}
            audioOutputDeviceId={audio.outputDeviceId}
            isRecording={isRecording}
            isPaused={isPaused}
            recordingDuration={recordingDuration}
            onStartMirror={onStartMirror}
            onOpenConnect={() => onNavigate('connect')}
            hasConnectedPhone={Boolean(adbDevicesCount > 0)}
            onStopMirror={onStopMirror}
            onScreenshot={onScreenshot}
            onToggleRecord={onToggleRecord}
            onTogglePauseRecord={onTogglePauseRecord}
            onFileDrop={onFileDrop}
            onStageTap={onStageTap}
            onStageSwipe={onStageSwipe}
            showHud={false}
            desktopTouchEnabled={desktopTouchEnabled}
            onToggleDesktopTouch={onToggleDesktopTouch}
            phoneAudioActive={phoneAudioActive}
            onTogglePhoneAudio={onTogglePhoneAudio}
            onToggleFillScreen={onToggleFillScreen}
            compact
          />
        </div>

        <div className="xl:col-span-4 flex flex-col gap-5">
          {/* Active Device Panel */}
          <div className="rounded-xl bg-[#081322] p-5 panel-border">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-sm font-semibold text-white">Connected Device</h2>
              <button
                type="button"
                onClick={() => onNavigate('connect')}
                className="text-xs font-medium text-[#38BDF8] hover:text-[#93C5FD] transition-colors whitespace-nowrap shrink-0"
              >
                Manage
              </button>
            </div>

            {activeDevice ? (
              <div className="mt-4 space-y-2.5 text-sm">
                <div>
                  <p className="font-medium text-white">{activeDevice.name}</p>
                  <p className="text-xs text-[#94A3B8]">
                    {activeDevice.manufacturer} · {activeDevice.model}
                  </p>
                </div>
                <div className="grid grid-cols-2 gap-y-2 pt-3 border-t border-white/8 text-xs">
                  <span className="text-[#64748B]">Android</span>
                  <span className="text-right font-mono tabular-nums text-[#E2E8F0]">
                    {activeDevice.androidVersion}
                  </span>
                  <span className="text-[#64748B]">Panel</span>
                  <span className="text-right font-mono tabular-nums text-[#E2E8F0]">
                    {activeDevice.resolution}
                  </span>
                  <span className="text-[#64748B]">Battery</span>
                  <span className="text-right font-mono tabular-nums text-[#E2E8F0]">
                    {activeDevice.batteryLevel !== null ? `${activeDevice.batteryLevel}%` : 'Unavailable'}
                  </span>
                  <span className="text-[#64748B]">Endpoint</span>
                  <span className="text-right font-mono text-[#E2E8F0] truncate">
                    {activeDevice.endpoint}
                  </span>
                </div>
              </div>
            ) : (
              <div className="mt-4">
                <p className="text-sm text-[#94A3B8]">
                  No Android device is currently linked via ADB. Connect via USB Debugging,
                  Wireless ADB, Wi-Fi, or Bluetooth pairing assistance.
                </p>
                <div className="mt-4 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => onNavigate('connect')}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#112540] px-3 py-2 text-xs font-medium text-white panel-border transition-colors hover:bg-[#1E2940] whitespace-nowrap shrink-0"
                  >
                    <Usb className="h-3.5 w-3.5 text-[#38BDF8]" />
                    USB ADB
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('connect')}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#112540] px-3 py-2 text-xs font-medium text-white panel-border transition-colors hover:bg-[#1E2940] whitespace-nowrap shrink-0"
                  >
                    <Wifi className="h-3.5 w-3.5 text-[#5EEAD4]" />
                    Wi-Fi / Wireless
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('connect')}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#112540] px-3 py-2 text-xs font-medium text-white panel-border transition-colors hover:bg-[#1E2940] whitespace-nowrap shrink-0"
                  >
                    <Bluetooth className="h-3.5 w-3.5 text-[#94A3B8]" />
                    Bluetooth
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Host Network & Runtime Diagnostics */}
          <div className="rounded-xl bg-[#081322] p-5 panel-border">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-sm font-semibold text-white">Host Diagnostics</h2>
              <button
                type="button"
                onClick={onRefreshSystem}
                className="inline-flex items-center gap-1 text-xs text-[#94A3B8] hover:text-white transition-colors whitespace-nowrap shrink-0"
              >
                <RefreshCw className="h-3 w-3" />
                Refresh
              </button>
            </div>
            <div className="mt-4 space-y-2.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#64748B] flex items-center gap-1.5">
                  <Cpu className="h-3.5 w-3.5" />
                  ADB Service
                </span>
                <span className={systemStatus?.adb.available ? 'text-[#4ADE80]' : 'text-[#FBBF24]'}>
                  {systemStatus?.adb.available ? 'Installed' : 'Not detected on host'}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#64748B]">LAN Interface</span>
                <span className="font-mono tabular-nums text-[#E2E8F0]">
                  {primaryNetwork ? primaryNetwork.address : 'Unavailable'}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#64748B]">CPU Cores</span>
                <span className="font-mono tabular-nums text-[#E2E8F0]">
                  {systemStatus ? `${systemStatus.cpu.cores} logical` : '—'}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#64748B]">Staged Transfers</span>
                <span className="font-mono tabular-nums text-[#E2E8F0]">
                  {transferCount} files
                </span>
              </div>
              <p className="pt-2 border-t border-white/8 text-[11px] leading-relaxed text-[#64748B]">
                Discrete GPU utilization is only exposed by native Windows DXGI counters. Host
                CPU and memory above are sampled live.
              </p>
            </div>
          </div>

          {/* Quick Actions */}
          <div className="rounded-xl bg-[#081322] p-5 panel-border">
            <h2 className="text-sm font-semibold text-white">Quick Actions</h2>
            <div className="mt-3.5 grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={onScreenshot}
                className="flex items-center gap-2 rounded-lg bg-[#0D1D34] px-3 py-2.5 text-xs font-medium text-[#E2E8F0] panel-border transition-colors hover:bg-[#192133] whitespace-nowrap"
              >
                <Camera className="h-3.5 w-3.5 text-[#38BDF8]" />
                Screenshot
              </button>
              <button
                type="button"
                onClick={onToggleRecord}
                className="flex items-center gap-2 rounded-lg bg-[#0D1D34] px-3 py-2.5 text-xs font-medium text-[#E2E8F0] panel-border transition-colors hover:bg-[#192133] whitespace-nowrap"
              >
                <Circle className={`h-3.5 w-3.5 ${isRecording ? 'fill-[#DC2626] text-[#DC2626]' : 'text-[#F87171]'}`} />
                {isRecording ? 'Stop Rec' : 'Record'}
              </button>
              <button
                type="button"
                onClick={() => onNavigate('gaming')}
                className="flex items-center gap-2 rounded-lg bg-[#0D1D34] px-3 py-2.5 text-xs font-medium text-[#E2E8F0] panel-border transition-colors hover:bg-[#192133] whitespace-nowrap"
              >
                <Gamepad2 className="h-3.5 w-3.5 text-[#5EEAD4]" />
                Gaming Mode
              </button>
              <button
                type="button"
                onClick={() => onNavigate('transfer')}
                className="flex items-center gap-2 rounded-lg bg-[#0D1D34] px-3 py-2.5 text-xs font-medium text-[#E2E8F0] panel-border transition-colors hover:bg-[#192133] whitespace-nowrap"
              >
                <Upload className="h-3.5 w-3.5 text-[#38BDF8]" />
                Transfer Files
              </button>
              <button
                type="button"
                onClick={() => onNavigate('connect')}
                className="col-span-2 flex items-center justify-center gap-2 rounded-lg bg-[#0EA5E9] px-3 py-2.5 text-xs font-medium text-white transition-colors hover:bg-[#0284C7] whitespace-nowrap"
              >
                <Link2 className="h-3.5 w-3.5" />
                Connect or Pair Android Device
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
