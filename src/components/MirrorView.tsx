import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Camera,
  Circle,
  Clipboard,
  Expand,
  Home,
  Lock,
  MousePointerClick,
  Power,
  Send,
  Shrink,
  Square,
  Volume2,
  VolumeX,
  Volume1,
} from 'lucide-react';
import type {
  AudioSettings,
  FpsPreset,
  HardwareCapabilities,
  MirrorWindowDimensions,
  MirrorWindowSizePreset,
  PlanDefinition,
  ResolutionPreset,
  StreamTelemetry,
  SystemStatus,
  TrustedDevice,
  UpgradePromptPayload,
  VideoCodec,
  VideoQualitySettings,
} from '../types';
import { formatBytes } from '../lib/capabilities';
import { MirrorStage } from './MirrorStage';

interface MirrorViewProps {
  stream: MediaStream | null;
  videoRef: React.RefObject<HTMLVideoElement | null>;
  telemetry: StreamTelemetry;
  systemStatus: SystemStatus | null;
  capabilities: HardwareCapabilities | null;
  activeDevice: TrustedDevice | null;
  quality: VideoQualitySettings;
  audio: AudioSettings;
  isRecording: boolean;
  isPaused: boolean;
  recordingDuration: number;
  onChangeQuality: (patch: Partial<VideoQualitySettings>) => void;
  onChangeAudio: (patch: Partial<AudioSettings>) => void;
  onStartMirror: () => void;
  onStartScreenCapture?: () => void;
  onOpenConnect?: () => void;
  hasConnectedPhone?: boolean;
  onStopMirror: () => void;
  onScreenshot: () => void;
  onToggleRecord: () => void;
  onTogglePauseRecord: () => void;
  onHardwareKey: (key: string) => void;
  onSendText: (text: string) => void;
  onClipboardSync: () => void;
  onFileDrop: (files: FileList) => void;
  onStageTap: (nx: number, ny: number) => void;
  onStageSwipe: (x1: number, y1: number, x2: number, y2: number) => void;
  desktopTouchEnabled?: boolean;
  onToggleDesktopTouch?: () => void;
  phoneAudioActive?: boolean;
  onTogglePhoneAudio?: () => void;
  effectivePlan?: PlanDefinition | null;
  onUpgradeRequired?: (prompt: UpgradePromptPayload) => void;
}

const RESOLUTIONS: Array<{ id: ResolutionPreset; label: string }> = [
  { id: 'auto', label: 'Automatic' },
  { id: '720p', label: '720p' },
  { id: '1080p', label: '1080p' },
  { id: '1440p', label: '1440p' },
  { id: '2160p', label: '2160p (4K)' },
];

const FPS_OPTIONS: FpsPreset[] = [30, 60, 90, 120];
const BITRATE_PRESETS = [4, 8, 12, 20, 30, 50];

export const MirrorView: React.FC<MirrorViewProps> = ({
  stream,
  videoRef,
  telemetry,
  systemStatus,
  capabilities,
  activeDevice,
  quality,
  audio,
  isRecording,
  isPaused,
  recordingDuration,
  onChangeQuality,
  onChangeAudio,
  onStartMirror,
  onStartScreenCapture,
  onOpenConnect,
  hasConnectedPhone = false,
  onStopMirror,
  onScreenshot,
  onToggleRecord,
  onTogglePauseRecord,
  onHardwareKey,
  onSendText,
  onClipboardSync,
  onFileDrop,
  onStageTap,
  onStageSwipe,
  desktopTouchEnabled = true,
  onToggleDesktopTouch,
  phoneAudioActive = false,
  onTogglePhoneAudio,
  effectivePlan,
  onUpgradeRequired,
}) => {
  const [textInput, setTextInput] = useState('');
  const [audioOutputs, setAudioOutputs] = useState<MediaDeviceInfo[]>([]);
  const [expanded, setExpanded] = useState<boolean>(() => {
    try {
      return localStorage.getItem('em_mirror_expanded') === '1';
    } catch {
      return false;
    }
  });
  const [windowSize, setWindowSize] = useState<MirrorWindowDimensions>(() => {
    try {
      const raw = localStorage.getItem('em_mirror_window_size');
      if (raw) return JSON.parse(raw) as MirrorWindowDimensions;
    } catch {
      // ignore
    }
    return { preset: 'fit', customWidth: 1080, customHeight: 1920 };
  });

  useEffect(() => {
    try {
      localStorage.setItem('em_mirror_window_size', JSON.stringify(windowSize));
    } catch {
      // ignore
    }
  }, [windowSize]);

  useEffect(() => {
    try {
      localStorage.setItem('em_mirror_expanded', expanded ? '1' : '0');
    } catch {
      // ignore
    }
  }, [expanded]);

  useEffect(() => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    navigator.mediaDevices
      .enumerateDevices()
      .then((list) => setAudioOutputs(list.filter((d) => d.kind === 'audiooutput')))
      .catch(() => {});
  }, [stream]);

  const handleTextSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!textInput.trim()) return;
    onSendText(textInput.trim());
    setTextInput('');
  };

  const streamHasAudio = Boolean(stream && stream.getAudioTracks().length > 0);
  const soundIsOn = phoneAudioActive || (stream ? streamHasAudio && !audio.muted : !audio.muted);
  const isLandscape = Boolean(
    stream && telemetry.width > 0 && telemetry.height > 0 && telemetry.width > telemetry.height
  );

  useEffect(() => {
    if (isLandscape) {
      setExpanded(true);
    }
  }, [isLandscape]);

  return (
    <div className="grid grid-cols-1 gap-6 xl:grid-cols-12 items-start">
      {/* Main Mirror Stage & Interactive Control Bar */}
      <div className={`${expanded ? 'xl:col-span-12' : 'xl:col-span-9'} space-y-4`}>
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
          onStartScreenCapture={onStartScreenCapture}
          onOpenConnect={onOpenConnect}
          hasConnectedPhone={hasConnectedPhone}
          onStopMirror={onStopMirror}
          onScreenshot={onScreenshot}
          onToggleRecord={onToggleRecord}
          onTogglePauseRecord={onTogglePauseRecord}
          onFileDrop={onFileDrop}
          onStageTap={onStageTap}
          onStageSwipe={onStageSwipe}
          showHud={false}
          windowSize={windowSize}
          desktopTouchEnabled={desktopTouchEnabled}
          onToggleDesktopTouch={onToggleDesktopTouch}
          phoneAudioActive={phoneAudioActive}
          onTogglePhoneAudio={onTogglePhoneAudio || (() => onChangeAudio({ muted: !audio.muted }))}
          expanded={expanded}
          onToggleExpanded={() => setExpanded((prev) => !prev)}
          onToggleFillScreen={() => onChangeQuality({ preserveAspectRatio: !quality.preserveAspectRatio })}
        />

        {/* Android Navigation & Utility Strip */}
        <div className="rounded-xl bg-[#081322] p-4 panel-border space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-white/8">
            <div className="flex flex-wrap items-center gap-2">
              {onToggleDesktopTouch && (
                <button
                  type="button"
                  onClick={onToggleDesktopTouch}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    desktopTouchEnabled
                      ? 'bg-[#0EA5E9] text-white hover:bg-[#0284C7]'
                      : 'bg-[#0D1D34] text-[#94A3B8] panel-border hover:bg-[#1A2233]'
                  }`}
                >
                  {desktopTouchEnabled ? (
                    <MousePointerClick className="h-3.5 w-3.5" />
                  ) : (
                    <Lock className="h-3.5 w-3.5" />
                  )}
                  Desktop Touch Control: {desktopTouchEnabled ? 'ON' : 'OFF'}
                </button>
              )}

              <button
                type="button"
                onClick={onTogglePhoneAudio || (() => onChangeAudio({ muted: !audio.muted }))}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  soundIsOn
                    ? 'bg-emerald-600 text-white hover:bg-emerald-500'
                    : 'bg-[#0D1D34] text-[#94A3B8] panel-border hover:bg-[#1A2233]'
                }`}
              >
                {soundIsOn ? (
                  <Volume2 className="h-3.5 w-3.5" />
                ) : (
                  <VolumeX className="h-3.5 w-3.5" />
                )}
                Phone Sound on Desktop: {soundIsOn ? 'ON' : 'OFF'}
              </button>
            </div>

            <button
              type="button"
              onClick={() => setExpanded((prev) => !prev)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                expanded
                  ? 'bg-[#0D9488] text-white hover:bg-[#0F766E]'
                  : 'bg-[#0D1D34] text-[#E2E8F0] panel-border hover:bg-[#1A2233]'
              }`}
            >
              {expanded ? <Shrink className="h-3.5 w-3.5" /> : <Expand className="h-3.5 w-3.5" />}
              {expanded ? 'Show Side Controls' : 'Big Screen Mode'}
            </button>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {[
                { key: 'BACK', label: 'Back', icon: <ArrowLeft className="h-3.5 w-3.5" /> },
                { key: 'HOME', label: 'Home', icon: <Home className="h-3.5 w-3.5" /> },
                { key: 'RECENTS', label: 'Recents', icon: <Square className="h-3.5 w-3.5" /> },
                { key: 'VOLUME_DOWN', label: 'Vol -', icon: <Volume1 className="h-3.5 w-3.5" /> },
                { key: 'VOLUME_UP', label: 'Vol +', icon: <Volume2 className="h-3.5 w-3.5" /> },
                { key: 'POWER', label: 'Power', icon: <Power className="h-3.5 w-3.5" /> },
              ].map((btn) => (
                <button
                  key={btn.key}
                  type="button"
                  onClick={() => onHardwareKey(btn.key)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#0D1D34] px-3 py-2 text-xs font-medium text-[#E2E8F0] panel-border hover:bg-[#1A2233] whitespace-nowrap"
                >
                  {btn.icon}
                  {btn.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={onClipboardSync}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0D1D34] px-3 py-2 text-xs font-medium text-[#E2E8F0] panel-border hover:bg-[#1A2233] whitespace-nowrap"
              >
                <Clipboard className="h-3.5 w-3.5 text-[#38BDF8]" />
                Sync Clipboard
              </button>
              <button
                type="button"
                onClick={onScreenshot}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0D1D34] px-3 py-2 text-xs font-medium text-[#E2E8F0] panel-border hover:bg-[#1A2233] whitespace-nowrap"
              >
                <Camera className="h-3.5 w-3.5 text-[#38BDF8]" />
                Screenshot
              </button>
              <button
                type="button"
                onClick={onToggleRecord}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium whitespace-nowrap ${
                  isRecording
                    ? 'bg-[#DC2626] text-white hover:bg-[#B91C1C]'
                    : 'bg-[#0D1D34] text-[#E2E8F0] panel-border hover:bg-[#1A2233]'
                }`}
              >
                <Circle className={`h-3.5 w-3.5 ${isRecording ? 'fill-current' : 'text-[#F87171]'}`} />
                {isRecording ? 'Stop Recording' : 'Record'}
              </button>
            </div>
          </div>

          <form onSubmit={handleTextSubmit} className="flex items-center gap-2.5 pt-3 border-t border-white/8">
            <input
              type="text"
              value={textInput}
              onChange={(e) => setTextInput(e.target.value)}
              placeholder="Type text to send to connected Android device via ADB..."
              className="flex-1 rounded-lg bg-[#060F1E] px-3.5 py-2 text-xs text-white placeholder-[#475569] panel-border focus:border-[#0EA5E9] focus:outline-none"
            />
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0EA5E9] px-4 py-2 text-xs font-medium text-white hover:bg-[#0284C7] whitespace-nowrap"
            >
              <Send className="h-3.5 w-3.5" />
              Send Text
            </button>
          </form>
        </div>

        {/* Real-Time Performance Monitoring Strip */}
        <div className="rounded-xl bg-[#081322] p-5 panel-border">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-sm font-semibold text-white">Performance Monitoring</h2>
            <span className="text-xs text-[#64748B]">
              Live measurements · unavailable hardware counters omitted
            </span>
          </div>
          <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
            <div>
              <p className="text-[11px] text-[#64748B]">Current FPS</p>
              <p className="mt-1 font-mono text-base font-medium tabular-nums text-white">
                {stream ? telemetry.currentFps : '—'}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-[#64748B]">Average FPS</p>
              <p className="mt-1 font-mono text-base font-medium tabular-nums text-white">
                {stream ? telemetry.averageFps : '—'}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-[#64748B]">Frame Drops</p>
              <p className="mt-1 font-mono text-base font-medium tabular-nums text-white">
                {stream ? telemetry.droppedFrames : '—'}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-[#64748B]">Frame Delta</p>
              <p className="mt-1 font-mono text-base font-medium tabular-nums text-white">
                {stream ? `${telemetry.frameTimeMs.toFixed(1)} ms` : '—'}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-[#64748B]">Network RTT</p>
              <p className="mt-1 font-mono text-base font-medium tabular-nums text-white">
                {capabilities?.networkRttMs !== null && capabilities?.networkRttMs !== undefined
                  ? `${capabilities.networkRttMs} ms`
                  : '—'}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-[#64748B]">Bitrate</p>
              <p className="mt-1 font-mono text-base font-medium tabular-nums text-white">
                {stream ? `${telemetry.estimatedBitrateMbps.toFixed(1)} Mbps` : `${quality.bitrateMbps} Mbps`}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-[#64748B]">Host CPU</p>
              <p className="mt-1 font-mono text-base font-medium tabular-nums text-white">
                {systemStatus ? `${systemStatus.cpu.usagePercent.toFixed(1)}%` : '—'}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-[#64748B]">Host Memory</p>
              <p className="mt-1 font-mono text-base font-medium tabular-nums text-white">
                {systemStatus ? formatBytes(systemStatus.memory.usedBytes) : '—'}
              </p>
            </div>
            <div className="col-span-2">
              <p className="text-[11px] text-[#64748B]">GPU Renderer</p>
              <p className="mt-1 text-xs text-[#CBD5E1] truncate">
                {capabilities?.gpuRenderer || 'Not exposed by browser'}
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Right Column: Video Quality & Audio Mixer */}
      <div className={expanded ? 'xl:col-span-12 grid grid-cols-1 lg:grid-cols-2 gap-5 items-start' : 'xl:col-span-3 space-y-5'}>
        <div className="rounded-xl bg-[#081322] p-5 panel-border space-y-5">
          <div>
            <h2 className="text-sm font-semibold text-white">Video Quality Controls</h2>
            <p className="mt-0.5 text-xs text-[#64748B]">
              Hardware capability checks run directly against your browser decoder.
            </p>
          </div>

          {/* Resolution */}
          <div>
            <label className="block text-xs font-medium text-[#94A3B8] mb-2">Resolution</label>
            <div className="grid grid-cols-3 gap-1.5">
              {RESOLUTIONS.map((opt) => {
                const rank: Record<string, number> = { auto: 0, '720p': 1, '1080p': 2, '1440p': 3, '2160p': 4 };
                const maxRank = effectivePlan ? rank[effectivePlan.entitlements.maxResolution] ?? 1 : 4;
                const locked = opt.id !== 'auto' && rank[opt.id] > maxRank;
                const reqPlan = opt.id === '2160p' ? { id: 'PRO_MAX' as const, name: 'PRO MAX', price: 1500 } : opt.id === '1440p' ? { id: 'PRO' as const, name: 'PRO', price: 1000 } : { id: 'STANDARD' as const, name: 'STANDARD', price: 500 };
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      if (locked && onUpgradeRequired) {
                        onUpgradeRequired({
                          feature: `${opt.label} Mirroring`,
                          requiredPlan: reqPlan.id,
                          requiredPlanName: reqPlan.name,
                          requiredPriceNpr: reqPlan.price,
                          message: `${opt.label} requires the ${reqPlan.name} plan (NPR ${reqPlan.price}/mo) or higher.`,
                        });
                        return;
                      }
                      onChangeQuality({ resolution: opt.id });
                    }}
                    className={`inline-flex items-center justify-center gap-1 rounded-lg px-2.5 py-2 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                      quality.resolution === opt.id
                        ? 'bg-[#0EA5E9] text-white'
                        : locked
                          ? 'bg-[#060F1E] text-[#64748B] panel-border hover:text-amber-300'
                          : 'bg-[#0D1D34] text-[#CBD5E1] panel-border hover:bg-[#132A48]'
                    }`}
                  >
                    {opt.label}
                    {locked && <Lock className="h-3 w-3 text-amber-400" />}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Mirror Window Size */}
          <div>
            <label className="block text-xs font-medium text-[#94A3B8] mb-2">
              Mirror Window Size
            </label>
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  { id: 'fit', label: 'Fit' },
                  { id: '720x1280', label: '720×1280' },
                  { id: '1080x1920', label: '1080×1920' },
                  { id: '1280x720', label: '1280×720' },
                  { id: '1920x1080', label: '1920×1080' },
                  { id: 'custom', label: 'Custom' },
                ] as Array<{ id: MirrorWindowSizePreset; label: string }>
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setWindowSize((prev) => ({ ...prev, preset: opt.id }))}
                  className={`rounded-lg px-2 py-1.5 font-mono text-[11px] font-medium transition-colors whitespace-nowrap ${
                    windowSize.preset === opt.id
                      ? 'bg-[#0D9488] text-white'
                      : 'bg-[#0D1D34] text-[#CBD5E1] panel-border hover:bg-[#132A48]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            {windowSize.preset === 'custom' && (
              <div className="mt-2 grid grid-cols-2 gap-2">
                <label className="text-[11px] text-[#64748B]">
                  Width (px)
                  <input
                    type="number"
                    min={320}
                    max={3840}
                    value={windowSize.customWidth}
                    onChange={(e) =>
                      setWindowSize((prev) => ({
                        ...prev,
                        customWidth: Math.max(320, Math.min(3840, Number(e.target.value) || 1080)),
                      }))
                    }
                    className="mt-1 w-full rounded-lg bg-[#060F1E] px-2.5 py-1.5 font-mono text-xs text-white panel-border"
                  />
                </label>
                <label className="text-[11px] text-[#64748B]">
                  Height (px)
                  <input
                    type="number"
                    min={320}
                    max={3840}
                    value={windowSize.customHeight}
                    onChange={(e) =>
                      setWindowSize((prev) => ({
                        ...prev,
                        customHeight: Math.max(320, Math.min(3840, Number(e.target.value) || 1920)),
                      }))
                    }
                    className="mt-1 w-full rounded-lg bg-[#060F1E] px-2.5 py-1.5 font-mono text-xs text-white panel-border"
                  />
                </label>
              </div>
            )}
          </div>

          {/* Frame Rate */}
          <div>
            <label className="block text-xs font-medium text-[#94A3B8] mb-2">Frame Rate</label>
            <div className="grid grid-cols-4 gap-1.5">
              {FPS_OPTIONS.map((fps) => (
                <button
                  key={fps}
                  type="button"
                  onClick={() => onChangeQuality({ fps })}
                  className={`rounded-lg px-2 py-2 font-mono text-xs tabular-nums font-medium transition-colors ${
                    quality.fps === fps
                      ? 'bg-[#0EA5E9] text-white'
                      : 'bg-[#0D1D34] text-[#CBD5E1] panel-border hover:bg-[#132A48]'
                  }`}
                >
                  {fps}
                </button>
              ))}
            </div>
          </div>

          {/* Bitrate */}
          <div>
            <div className="flex items-center justify-between gap-2 mb-2">
              <label className="text-xs font-medium text-[#94A3B8]">Bitrate (Mbps)</label>
              <span className="font-mono text-xs tabular-nums text-white">{quality.bitrateMbps} Mbps</span>
            </div>
            <div className="grid grid-cols-3 gap-1.5 mb-2.5">
              {BITRATE_PRESETS.map((br) => (
                <button
                  key={br}
                  type="button"
                  onClick={() => onChangeQuality({ bitrateMbps: br, customBitrate: false })}
                  className={`rounded-lg px-2 py-1.5 font-mono text-xs tabular-nums font-medium transition-colors ${
                    quality.bitrateMbps === br && !quality.customBitrate
                      ? 'bg-[#0EA5E9] text-white'
                      : 'bg-[#0D1D34] text-[#CBD5E1] panel-border hover:bg-[#132A48]'
                  }`}
                >
                  {br}M
                </button>
              ))}
            </div>
            <input
              type="range"
              min={4}
              max={80}
              step={2}
              value={quality.bitrateMbps}
              onChange={(e) =>
                onChangeQuality({ bitrateMbps: Number(e.target.value), customBitrate: true })
              }
              className="w-full accent-[#0EA5E9]"
            />
          </div>

          {/* Codec Capability Matrix */}
          <div>
            <label className="block text-xs font-medium text-[#94A3B8] mb-2">Video Codec</label>
            <div className="space-y-1.5">
              {(['h264', 'h265', 'av1'] as VideoCodec[]).map((codecId) => {
                const cap = capabilities?.codecs.find((c) => c.codec === codecId);
                const selected = quality.codec === codecId;
                return (
                  <button
                    key={codecId}
                    type="button"
                    onClick={() => onChangeQuality({ codec: codecId })}
                    className={`w-full rounded-lg px-3 py-2.5 text-left transition-colors ${
                      selected
                        ? 'bg-[#121D33] accent-focus-border'
                        : 'bg-[#0D1D34] panel-border hover:bg-[#132A48]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-white">
                        {cap?.label || codecId.toUpperCase()}
                      </span>
                      <span
                        className={`text-[11px] ${
                          cap?.decodeSupported ? 'text-[#4ADE80]' : 'text-[#FBBF24]'
                        }`}
                      >
                        {cap ? (cap.decodeSupported ? cap.maxDetectedResolution : 'Limited') : 'Checking'}
                      </span>
                    </div>
                    <p className="mt-0.5 text-[11px] text-[#64748B]">
                      {cap?.detail || 'Probing local decoder capabilities...'}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Pipeline Toggles */}
          <div className="space-y-2.5 pt-3 border-t border-white/8 text-xs">
            {[
              { key: 'hardwareAcceleration', label: 'Hardware acceleration' },
              { key: 'adaptiveBitrate', label: 'Adaptive bitrate' },
              { key: 'adaptiveResolution', label: 'Adaptive resolution' },
              { key: 'lowLatencyMode', label: 'Low-latency pacing' },
              { key: 'framePacing', label: 'Frame pacing optimization' },
              { key: 'colorAccuracy', label: 'Color accuracy boost' },
              { key: 'preserveAspectRatio', label: 'Preserve aspect ratio' },
            ].map((item) => {
              const checked = Boolean(quality[item.key as keyof VideoQualitySettings]);
              return (
                <label
                  key={item.key}
                  className="flex items-center justify-between gap-3 cursor-pointer text-[#CBD5E1]"
                >
                  <span>{item.label}</span>
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(e) =>
                      onChangeQuality({ [item.key]: e.target.checked } as Partial<VideoQualitySettings>)
                    }
                    className="h-4 w-4 rounded accent-[#0EA5E9]"
                  />
                </label>
              );
            })}
          </div>
        </div>

        {/* Audio Transmission Panel */}
        <div className="rounded-xl bg-[#081322] p-5 panel-border space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-white">Phone Audio Output</h2>
              <p className="text-[11px] text-[#64748B]">
                {phoneAudioActive
                  ? 'Forwarding live phone audio to PC speakers'
                  : 'Play phone sound on your desktop speakers'}
              </p>
            </div>
            <button
              type="button"
              onClick={onTogglePhoneAudio || (() => onChangeAudio({ muted: !audio.muted }))}
              className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium cursor-pointer whitespace-nowrap ${
                soundIsOn
                  ? 'bg-emerald-600 text-white hover:bg-emerald-500'
                  : 'bg-[#2A141A] text-[#FCA5A5] hover:bg-[#3A1B22]'
              }`}
            >
              {soundIsOn ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
              {soundIsOn ? 'Sound ON' : 'Sound OFF'}
            </button>
          </div>

          <div>
            <div className="flex items-center justify-between text-xs mb-1.5">
              <span className="text-[#94A3B8]">Output Volume</span>
              <span className="font-mono tabular-nums text-white">{Math.round(audio.volume * 100)}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={audio.volume}
              onChange={(e) => onChangeAudio({ volume: Number(e.target.value), muted: false })}
              className="w-full accent-[#0EA5E9]"
            />
          </div>

          {/* Real Web Audio level meter */}
          <div>
            <div className="flex items-center justify-between text-[11px] mb-1">
              <span className="text-[#64748B]">Live Signal Level</span>
              <span className="font-mono tabular-nums text-[#94A3B8]">
                {telemetry.audioActive ? `${Math.round(telemetry.audioLevel * 100)}%` : 'No audio track'}
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#151B28]">
              <div
                style={{ width: `${Math.min(100, Math.round(telemetry.audioLevel * 100))}%` }}
                className="h-full bg-[#0EA5E9] transition-transform duration-75"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs text-[#94A3B8] mb-1.5">Output Device</label>
            <select
              value={audio.outputDeviceId}
              onChange={(e) => onChangeAudio({ outputDeviceId: e.target.value })}
              className="w-full rounded-lg bg-[#060F1E] px-3 py-2 text-xs text-white panel-border focus:border-[#0EA5E9] focus:outline-none"
            >
              <option value="">System Default Output</option>
              {audioOutputs.map((dev) => (
                <option key={dev.deviceId} value={dev.deviceId}>
                  {dev.label || `Audio Output (${dev.deviceId.slice(0, 6)})`}
                </option>
              ))}
            </select>
          </div>

          <div>
            <div className="flex items-center justify-between text-xs mb-1.5">
              <span className="text-[#94A3B8]">A/V Sync Offset</span>
              <span className="font-mono tabular-nums text-white">{audio.syncOffsetMs} ms</span>
            </div>
            <input
              type="range"
              min={-250}
              max={250}
              step={10}
              value={audio.syncOffsetMs}
              onChange={(e) => onChangeAudio({ syncOffsetMs: Number(e.target.value) })}
              className="w-full accent-[#0D9488]"
            />
          </div>
        </div>
      </div>
    </div>
  );
};
