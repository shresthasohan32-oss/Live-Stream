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
  SlidersHorizontal,
  ChevronDown,
  ChevronUp,
  RotateCcw,
  AlertTriangle,
} from 'lucide-react';
import type {
  AudioSettings,
  ConnectionMethod,
  DeviceHardwareProfile,
  DisplayScaleMode,
  FpsPreset,
  HardwareCapabilities,
  MirrorWindowDimensions,
  MirrorWindowSizePreset,
  PerformanceProfile,
  PlanDefinition,
  QualityPresetId,
  ResolutionPreset,
  StreamTelemetry,
  SystemStatus,
  TrustedDevice,
  UpgradePromptPayload,
  VideoCodec,
  VideoQualitySettings,
} from '../types';
import type { WebRtcLiveMetrics } from '../services/connectionManager';
import { formatBytes } from '../lib/capabilities';
import {
  computeRecommendedSettings,
  getAllowedResolutionFpsPairs,
  getRequiredPlanForQuality,
  isCombinationSupported,
  PERFORMANCE_PROFILES,
  QUALITY_PRESETS,
} from '../lib/deviceProfiles';
import { MirrorStage } from './MirrorStage';
import { AudioControlPanel } from './AudioControlPanel';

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
  deviceProfile?: DeviceHardwareProfile | null;
  webrtcMetrics?: WebRtcLiveMetrics | null;
  activeTransport?: ConnectionMethod;
  onResetQuality?: () => void;
}

const RESOLUTIONS: Array<{ id: ResolutionPreset; label: string }> = [
  { id: 'auto', label: 'Auto' },
  { id: 'original', label: 'Original' },
  { id: '360p', label: '360p' },
  { id: '480p', label: '480p' },
  { id: '720p', label: '720p' },
  { id: '1080p', label: '1080p' },
  { id: '1440p', label: '1440p' },
  { id: '2160p', label: '2160p (4K)' },
];

const FPS_OPTIONS: FpsPreset[] = [15, 24, 30, 45, 60, 90, 120];
const BITRATE_PRESETS = [2, 4, 8, 14, 22, 32];
const BITRATE_TIERS = [
  { label: 'Low', mbps: 4 },
  { label: 'Medium', mbps: 8 },
  { label: 'High', mbps: 14 },
  { label: 'Max', mbps: 28 },
];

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
  deviceProfile = null,
  webrtcMetrics = null,
  activeTransport = 'usb',
  onResetQuality,
}) => {
  const [textInput, setTextInput] = useState('');
  const [toolbarOpen, setToolbarOpen] = useState(false);
  const [pipelineLogOpen, setPipelineLogOpen] = useState(false);
  const [bridgeStats, setBridgeStats] = useState<{ latencyMs: number | null; status: string }>({
    latencyMs: null,
    status: 'idle',
  });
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

  const planMaxRes = effectivePlan?.entitlements.maxResolution ?? null;
  const planMaxFps = effectivePlan?.entitlements.maxFps ?? null;

  const checkResolutionSupport = (resId: ResolutionPreset, fps = quality.fps) =>
    isCombinationSupported(
      resId,
      fps,
      deviceProfile,
      activeTransport,
      capabilities,
      planMaxRes,
      planMaxFps
    );

  const isResLocked = (resId: ResolutionPreset) =>
    Boolean(checkResolutionSupport(resId, quality.fps).lockedByPlan);

  const triggerQualityUpgrade = (resId: ResolutionPreset, fps: FpsPreset, featureLabel: string) => {
    if (!onUpgradeRequired) return;
    const reqPlan = getRequiredPlanForQuality(resId, fps);
    onUpgradeRequired({
      feature: featureLabel,
      requiredPlan: reqPlan.id,
      requiredPlanName: reqPlan.name,
      requiredPriceNpr: reqPlan.price,
      message: `${featureLabel} requires the ${reqPlan.name} plan (NPR ${reqPlan.price}/mo) or higher.`,
    });
  };

  const handleSelectResolution = (resId: ResolutionPreset, label: string) => {
    const check = checkResolutionSupport(resId, quality.fps);
    if (check.lockedByPlan && onUpgradeRequired) {
      triggerQualityUpgrade(resId, quality.fps, `${label} Mirroring`);
      return;
    }
    if (!check.supported) {
      // Fall back cleanly to highest supported FPS for the chosen resolution if available
      const fallbackFps = ([60, 30] as FpsPreset[]).find(
        (candidate) =>
          isCombinationSupported(
            resId,
            candidate,
            deviceProfile,
            activeTransport,
            capabilities,
            planMaxRes,
            planMaxFps
          ).supported
      );
      if (fallbackFps) {
        onChangeQuality({ resolution: resId, fps: fallbackFps, qualityPreset: 'custom' });
      }
      return;
    }
    onChangeQuality({ resolution: resId, qualityPreset: 'custom' });
  };

  const handleSelectFps = (fps: FpsPreset) => {
    const check = isCombinationSupported(
      quality.resolution,
      fps,
      deviceProfile,
      activeTransport,
      capabilities,
      planMaxRes,
      planMaxFps
    );
    if (check.lockedByPlan && onUpgradeRequired) {
      triggerQualityUpgrade(quality.resolution, fps, `${fps} FPS Mirroring`);
      return;
    }
    if (!check.supported) return;
    onChangeQuality({ fps, qualityPreset: 'custom' });
  };

  const handleApplyProfile = (profile: PerformanceProfile) => {
    const rec = computeRecommendedSettings(profile, deviceProfile, capabilities, activeTransport);
    const desiredRes = rec.resolution || quality.resolution;
    const desiredFps = rec.fps || quality.fps;
    const check = isCombinationSupported(
      desiredRes,
      desiredFps,
      deviceProfile,
      activeTransport,
      capabilities,
      planMaxRes,
      planMaxFps
    );
    onChangeQuality({
      ...rec,
      resolution: check.supported ? desiredRes : quality.resolution,
      fps: check.supported ? desiredFps : quality.fps,
      performanceProfile: profile,
    });
  };

  const handleApplyPreset = (presetId: QualityPresetId) => {
    const preset = QUALITY_PRESETS.find((p) => p.id === presetId);
    if (!preset || presetId === 'custom') {
      onChangeQuality({ qualityPreset: 'custom' });
      return;
    }
    const check = isCombinationSupported(
      preset.resolution,
      preset.fps,
      deviceProfile,
      activeTransport,
      capabilities,
      planMaxRes,
      planMaxFps
    );
    if (check.lockedByPlan && onUpgradeRequired) {
      triggerQualityUpgrade(preset.resolution, preset.fps, `${preset.label} (${preset.resolution} ${preset.fps} FPS)`);
      return;
    }
    if (!check.supported) return;
    onChangeQuality({
      qualityPreset: presetId,
      resolution: preset.resolution,
      fps: preset.fps,
      bitrateMbps: preset.bitrateMbps,
      customBitrate: false,
      performanceProfile: 'balanced',
    });
  };

  const handleNudgeBitrate = (deltaMbps: number) => {
    const next = Math.max(1, Math.min(80, Math.round(quality.bitrateMbps + deltaMbps)));
    onChangeQuality({ bitrateMbps: next, customBitrate: true, qualityPreset: 'custom' });
  };

  const comboSupport = isCombinationSupported(
    quality.resolution,
    quality.fps,
    deviceProfile,
    activeTransport,
    capabilities,
    planMaxRes,
    planMaxFps
  );

  const allowedPairs = getAllowedResolutionFpsPairs(
    deviceProfile,
    capabilities,
    planMaxRes || '2160p',
    planMaxFps || 120,
    activeTransport
  );

  const activeScaleMode: DisplayScaleMode =
    quality.displayScaleMode || (quality.preserveAspectRatio ? 'fit' : 'stretch');

  const measuredMbps =
    telemetry.measuredBitrateMbps !== null && telemetry.measuredBitrateMbps !== undefined
      ? telemetry.measuredBitrateMbps
      : webrtcMetrics?.active
        ? webrtcMetrics.bitrateMbps
        : null;

  const actualResLabel =
    stream && telemetry.width > 0 && telemetry.height > 0
      ? `${telemetry.width}×${telemetry.height}`
      : '—';

  const realDisplayedFps = telemetry.displayedFps ?? telemetry.currentFps;
  const pipelineLogs = telemetry.pipelineLogs || [];

  const activeWarnings = telemetry.warnings || [];
  const activeProfileLabel =
    PERFORMANCE_PROFILES.find((p) => p.id === (quality.performanceProfile || 'auto'))?.label ||
    'Auto';

  return (
    <div className="grid grid-cols-1 gap-6 xl:grid-cols-12 items-start">
      {/* Main Mirror Stage & Interactive Control Bar */}
      <div className={`${expanded ? 'xl:col-span-12' : 'xl:col-span-9'} space-y-4`}>
        {/* Collapsible Live Quality Toolbar */}
        <div className="rounded-xl bg-[#081322] panel-border overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
            <button
              type="button"
              onClick={() => setToolbarOpen((prev) => !prev)}
              className="inline-flex items-center gap-2 text-xs font-semibold text-white hover:text-[#38BDF8] transition-colors cursor-pointer"
            >
              <SlidersHorizontal className="h-3.5 w-3.5 text-[#38BDF8]" />
              <span>Live Quality</span>
              <span className="font-mono text-[11px] font-normal text-[#94A3B8]">
                {activeProfileLabel} · {quality.resolution.toUpperCase()} · {quality.fps} FPS · {quality.bitrateMbps}M
              </span>
              {toolbarOpen ? (
                <ChevronUp className="h-3.5 w-3.5 text-[#64748B]" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5 text-[#64748B]" />
              )}
            </button>

            <div className="flex flex-wrap items-center gap-3 text-[11px] text-[#94A3B8]">
              {stream ? (
                <span className="font-mono tabular-nums text-[#CBD5E1]">
                  Actual: {actualResLabel} · {realDisplayedFps} FPS (Target {quality.fps}) ·{' '}
                  {measuredMbps !== null ? `${measuredMbps.toFixed(1)} Mbps` : '— Mbps'}
                </span>
              ) : (
                <span>Adjust live without disconnecting</span>
              )}
              {onResetQuality && (
                <button
                  type="button"
                  onClick={onResetQuality}
                  className="inline-flex items-center gap-1 rounded-md bg-[#0D1D34] px-2 py-1 text-[11px] text-[#CBD5E1] panel-border hover:bg-[#132A48] cursor-pointer"
                >
                  <RotateCcw className="h-3 w-3" />
                  Reset
                </button>
              )}
            </div>
          </div>

          {toolbarOpen && (
            <div className="border-t border-white/8 px-4 py-3.5 space-y-3.5 bg-[#060F1E]/70">
              {/* Row 1: Performance Profiles & Quality Presets */}
              <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                <div>
                  <span className="block text-[11px] font-medium text-[#64748B] mb-1.5">
                    Performance Profile
                  </span>
                  <div className="grid grid-cols-4 gap-1.5">
                    {PERFORMANCE_PROFILES.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        title={p.description}
                        onClick={() => handleApplyProfile(p.id)}
                        className={`rounded-lg px-2 py-1.5 text-[11px] font-medium transition-colors cursor-pointer ${
                          (quality.performanceProfile || 'auto') === p.id
                            ? 'bg-[#0EA5E9] text-white'
                            : 'bg-[#0D1D34] text-[#CBD5E1] panel-border hover:bg-[#132A48]'
                        }`}
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <span className="block text-[11px] font-medium text-[#64748B] mb-1.5">
                    Quality Preset
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {QUALITY_PRESETS.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        title={preset.shortDesc}
                        onClick={() => handleApplyPreset(preset.id)}
                        className={`rounded-lg px-2 py-1.5 text-[11px] font-medium transition-colors cursor-pointer ${
                          quality.qualityPreset === preset.id
                            ? 'bg-[#0D9488] text-white'
                            : 'bg-[#0D1D34] text-[#CBD5E1] panel-border hover:bg-[#132A48]'
                        }`}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Row 2: Resolution, FPS, Bitrate Live Controls */}
              <div className="grid grid-cols-1 gap-3 lg:grid-cols-12 items-start">
                <div className="lg:col-span-5">
                  <span className="block text-[11px] font-medium text-[#64748B] mb-1.5">
                    Resolution (Selected: {quality.resolution.toUpperCase()})
                  </span>
                  <div className="grid grid-cols-4 gap-1">
                    {RESOLUTIONS.map((opt) => {
                      const check = checkResolutionSupport(opt.id, quality.fps);
                      const locked = Boolean(check.lockedByPlan);
                      const hwBlocked = !check.supported && !locked;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          disabled={hwBlocked}
                          title={check.reason}
                          onClick={() => handleSelectResolution(opt.id, opt.label)}
                          className={`inline-flex items-center justify-center gap-0.5 rounded-md px-1.5 py-1.5 text-[11px] font-medium ${
                            quality.resolution === opt.id
                              ? 'bg-[#0EA5E9] text-white cursor-pointer'
                              : locked
                                ? 'bg-[#050B16] text-[#64748B] panel-border cursor-pointer'
                                : hwBlocked
                                  ? 'bg-[#050B16]/60 text-[#475569] panel-border opacity-50 cursor-not-allowed'
                                  : 'bg-[#0D1D34] text-[#CBD5E1] panel-border hover:bg-[#132A48] cursor-pointer'
                          }`}
                        >
                          {opt.id === '2160p' ? '4K' : opt.label}
                          {locked && <Lock className="h-2.5 w-2.5 text-amber-400" />}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="lg:col-span-4">
                  <span className="block text-[11px] font-medium text-[#64748B] mb-1.5">
                    Frame Rate (Target: {quality.fps} FPS)
                  </span>
                  <div className="grid grid-cols-7 gap-1">
                    {FPS_OPTIONS.map((fps) => {
                      const check = isCombinationSupported(
                        quality.resolution,
                        fps,
                        deviceProfile,
                        activeTransport,
                        capabilities,
                        planMaxRes,
                        planMaxFps
                      );
                      const locked = Boolean(check.lockedByPlan);
                      const hwBlocked = !check.supported && !locked;
                      return (
                        <button
                          key={fps}
                          type="button"
                          disabled={hwBlocked}
                          title={check.reason}
                          onClick={() => handleSelectFps(fps)}
                          className={`inline-flex items-center justify-center gap-0.5 rounded-md px-1 py-1.5 font-mono text-[11px] tabular-nums font-medium ${
                            quality.fps === fps
                              ? 'bg-[#0EA5E9] text-white cursor-pointer'
                              : locked
                                ? 'bg-[#050B16] text-[#64748B] panel-border cursor-pointer'
                                : hwBlocked
                                  ? 'bg-[#050B16]/60 text-[#475569] panel-border opacity-50 cursor-not-allowed'
                                  : 'bg-[#0D1D34] text-[#CBD5E1] panel-border hover:bg-[#132A48] cursor-pointer'
                          }`}
                        >
                          {fps}
                          {locked && <Lock className="h-2.5 w-2.5 text-amber-400" />}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="lg:col-span-3">
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-[11px] font-medium text-[#64748B]">Bitrate</span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => handleNudgeBitrate(-2)}
                        className="rounded bg-[#0D1D34] px-1.5 py-0.5 text-xs text-[#CBD5E1] panel-border hover:bg-[#132A48] cursor-pointer"
                      >
                        −
                      </button>
                      <input
                        type="number"
                        min={1}
                        max={80}
                        value={quality.bitrateMbps}
                        onChange={(e) =>
                          onChangeQuality({
                            bitrateMbps: Math.max(1, Math.min(80, Number(e.target.value) || 8)),
                            customBitrate: true,
                            qualityPreset: 'custom',
                          })
                        }
                        className="w-12 rounded bg-[#050B16] px-1 py-0.5 text-center font-mono text-[11px] text-white panel-border"
                      />
                      <button
                        type="button"
                        onClick={() => handleNudgeBitrate(2)}
                        className="rounded bg-[#0D1D34] px-1.5 py-0.5 text-xs text-[#CBD5E1] panel-border hover:bg-[#132A48] cursor-pointer"
                      >
                        +
                      </button>
                    </div>
                  </div>
                  <div className="grid grid-cols-4 gap-1 mb-1.5">
                    {BITRATE_TIERS.map((tier) => (
                      <button
                        key={tier.label}
                        type="button"
                        onClick={() =>
                          onChangeQuality({
                            bitrateMbps: tier.mbps,
                            customBitrate: false,
                            qualityPreset: 'custom',
                          })
                        }
                        className={`rounded-md py-1 text-[10px] font-medium cursor-pointer ${
                          quality.bitrateMbps === tier.mbps
                            ? 'bg-[#0EA5E9] text-white'
                            : 'bg-[#0D1D34] text-[#94A3B8] panel-border hover:text-white'
                        }`}
                      >
                        {tier.label}
                      </button>
                    ))}
                  </div>
                  <input
                    type="range"
                    min={1}
                    max={80}
                    step={1}
                    value={quality.bitrateMbps}
                    onChange={(e) =>
                      onChangeQuality({
                        bitrateMbps: Number(e.target.value),
                        customBitrate: true,
                        qualityPreset: 'custom',
                      })
                    }
                    className="w-full accent-[#0EA5E9]"
                  />
                </div>
              </div>

              {/* Honest Device & Combination Hints */}
              {(!comboSupport.supported || deviceProfile) && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/8 text-[11px]">
                  {deviceProfile ? (
                    <span className="text-[#94A3B8]">
                      <strong className="text-[#CBD5E1] font-medium">
                        {deviceProfile.manufacturer} {deviceProfile.model}
                      </strong>{' '}
                      · Android {deviceProfile.androidVersion} · {deviceProfile.nativeWidth}×{deviceProfile.nativeHeight} · {deviceProfile.note}
                    </span>
                  ) : (
                    <span className="text-[#64748B]">Connect a phone to detect hardware limits automatically.</span>
                  )}
                  {!comboSupport.supported && comboSupport.reason && (
                    <span className="inline-flex items-center gap-1 text-[#FBBF24]">
                      <AlertTriangle className="h-3 w-3 shrink-0" />
                      {comboSupport.reason}
                    </span>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Live Encoder / Decoder Fallback Warnings */}
        {activeWarnings.length > 0 && (
          <div className="flex items-start gap-2 rounded-xl bg-[#201A08] px-4 py-2.5 text-xs text-[#FDE68A] border border-amber-500/30">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-400" />
            <div className="space-y-0.5">
              {activeWarnings.map((w, i) => (
                <p key={i}>{w}</p>
              ))}
            </div>
          </div>
        )}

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
          displayScaleMode={activeScaleMode}
          onChangeDisplayScaleMode={(mode) =>
            onChangeQuality({
              displayScaleMode: mode,
              preserveAspectRatio: mode !== 'stretch',
            })
          }
          onNudgeBitrate={handleNudgeBitrate}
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
        <div className="rounded-xl bg-[#081322] p-5 panel-border space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-sm font-semibold text-white">Performance Monitoring</h2>
            <div className="flex items-center gap-3">
              <span className="text-xs text-[#64748B]">
                Real measured telemetry only · unavailable counters show —
              </span>
              <button
                type="button"
                onClick={() => setPipelineLogOpen((prev) => !prev)}
                className="inline-flex items-center gap-1 rounded-md bg-[#0D1D34] px-2.5 py-1 text-[11px] text-[#CBD5E1] panel-border hover:bg-[#132A48] cursor-pointer"
              >
                Pipeline Log ({pipelineLogs.length})
                {pipelineLogOpen ? (
                  <ChevronUp className="h-3 w-3" />
                ) : (
                  <ChevronDown className="h-3 w-3" />
                )}
              </button>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
            <div>
              <p className="text-[11px] text-[#64748B]">Displayed / Target FPS</p>
              <p className="mt-1 font-mono text-base font-medium tabular-nums text-white">
                {stream ? `${realDisplayedFps} / ${quality.fps}` : `— / ${quality.fps}`}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-[#64748B]">Capture FPS</p>
              <p className="mt-1 font-mono text-base font-medium tabular-nums text-white">
                {stream && telemetry.captureFps !== undefined ? telemetry.captureFps : '—'}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-[#64748B]">Received FPS</p>
              <p className="mt-1 font-mono text-base font-medium tabular-nums text-white">
                {stream && telemetry.receivedFps !== undefined ? telemetry.receivedFps : '—'}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-[#64748B]">Pipeline Delay</p>
              <p className="mt-1 font-mono text-base font-medium tabular-nums text-white">
                {stream && telemetry.pipelineDelayMs !== null && telemetry.pipelineDelayMs !== undefined
                  ? `${telemetry.pipelineDelayMs.toFixed(1)} ms`
                  : '—'}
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
              <p className="text-[11px] text-[#64748B]">Actual Resolution</p>
              <p className="mt-1 font-mono text-sm font-medium tabular-nums text-white">
                {actualResLabel}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-[#64748B]">Measured Bitrate</p>
              <p className="mt-1 font-mono text-base font-medium tabular-nums text-white">
                {stream && measuredMbps !== null ? `${measuredMbps.toFixed(1)} Mbps` : '—'}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-[#64748B]">Frame Delta</p>
              <p className="mt-1 font-mono text-base font-medium tabular-nums text-white">
                {stream ? `${telemetry.frameTimeMs.toFixed(1)} ms` : '—'}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-[#64748B]">Video Codec</p>
              <p className="mt-1 font-mono text-xs font-medium text-[#CBD5E1] uppercase truncate">
                {stream && telemetry.codec ? telemetry.codec : quality.codec.toUpperCase()}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-[#64748B]">Decoder Mode</p>
              <p className="mt-1 text-xs font-medium text-[#CBD5E1] capitalize">
                {stream && telemetry.decoderMode && telemetry.decoderMode !== 'unknown'
                  ? telemetry.decoderMode
                  : '—'}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-[#64748B]">Decode Queue</p>
              <p className="mt-1 font-mono text-sm font-medium tabular-nums text-white">
                {stream && telemetry.decodeQueueSize !== null && telemetry.decodeQueueSize !== undefined
                  ? telemetry.decodeQueueSize
                  : '—'}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-[#64748B]">Decode Time</p>
              <p className="mt-1 font-mono text-sm font-medium tabular-nums text-white">
                {stream && telemetry.decodeTimeMs !== null && telemetry.decodeTimeMs !== undefined
                  ? `${telemetry.decodeTimeMs.toFixed(1)} ms`
                  : '—'}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-[#64748B]">Audio Latency</p>
              <p className="mt-1 font-mono text-sm font-medium tabular-nums text-white">
                {bridgeStats.latencyMs !== null ? `${bridgeStats.latencyMs.toFixed(1)} ms` : '—'}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-[#64748B]">Audio Status</p>
              <p className="mt-1 text-xs font-medium capitalize text-[#CBD5E1]">
                {bridgeStats.status !== 'idle'
                  ? bridgeStats.status
                  : soundIsOn
                    ? 'Game audio ON'
                    : 'Idle'}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-[#64748B]">Network RTT</p>
              <p className="mt-1 font-mono text-sm font-medium tabular-nums text-white">
                {webrtcMetrics?.active && webrtcMetrics.latencyMs !== null
                  ? `${webrtcMetrics.latencyMs.toFixed(0)} ms`
                  : capabilities?.networkRttMs !== null && capabilities?.networkRttMs !== undefined
                    ? `${capabilities.networkRttMs} ms`
                    : '—'}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-[#64748B]">Packet Loss</p>
              <p className="mt-1 font-mono text-sm font-medium tabular-nums text-white">
                {webrtcMetrics?.active ? `${webrtcMetrics.packetLossPercent.toFixed(2)}%` : '—'}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-[#64748B]">Jitter</p>
              <p className="mt-1 font-mono text-sm font-medium tabular-nums text-white">
                {webrtcMetrics?.active ? `${webrtcMetrics.jitterMs.toFixed(1)} ms` : '—'}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-[#64748B]">Transport</p>
              <p className="mt-1 text-xs font-medium text-[#38BDF8] uppercase">
                {stream && telemetry.transportMode ? telemetry.transportMode : activeTransport}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-[#64748B]">Host CPU</p>
              <p className="mt-1 font-mono text-sm font-medium tabular-nums text-white">
                {systemStatus ? `${systemStatus.cpu.usagePercent.toFixed(1)}%` : '—'}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-[#64748B]">Host Memory</p>
              <p className="mt-1 font-mono text-sm font-medium tabular-nums text-white">
                {systemStatus ? formatBytes(systemStatus.memory.usedBytes) : '—'}
              </p>
            </div>
            <div className="col-span-2 lg:col-span-3">
              <p className="text-[11px] text-[#64748B]">GPU Renderer</p>
              <p className="mt-1 text-xs text-[#CBD5E1] truncate">
                {capabilities?.gpuRenderer || 'Not exposed by browser'}
              </p>
            </div>
          </div>

          {pipelineLogOpen && (
            <div className="pt-3 border-t border-white/8">
              <p className="text-[11px] font-medium text-[#94A3B8] mb-2">
                Pipeline Diagnostic Log (Capture · Received · Displayed · Delay · Drops)
              </p>
              {pipelineLogs.length === 0 ? (
                <p className="text-xs text-[#64748B]">Start mirroring to record real-time pipeline samples.</p>
              ) : (
                <div className="overflow-x-auto max-h-56 overflow-y-auto rounded-lg bg-[#050B16] panel-border">
                  <table className="w-full text-left font-mono text-[11px] tabular-nums">
                    <thead className="sticky top-0 bg-[#081322] text-[#64748B] border-b border-white/8">
                      <tr>
                        <th className="px-2.5 py-1.5 font-medium">Time</th>
                        <th className="px-2.5 py-1.5 font-medium">Capture</th>
                        <th className="px-2.5 py-1.5 font-medium">Recv</th>
                        <th className="px-2.5 py-1.5 font-medium">Display</th>
                        <th className="px-2.5 py-1.5 font-medium">Delay</th>
                        <th className="px-2.5 py-1.5 font-medium">Queue</th>
                        <th className="px-2.5 py-1.5 font-medium">Drops</th>
                        <th className="px-2.5 py-1.5 font-medium">Note</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.05] text-[#CBD5E1]">
                      {pipelineLogs.slice(0, 20).map((entry, idx) => (
                        <tr key={`${entry.at}-${idx}`}>
                          <td className="px-2.5 py-1 text-[#64748B]">
                            {new Date(entry.at).toLocaleTimeString()}
                          </td>
                          <td className="px-2.5 py-1">{entry.captureFps} fps</td>
                          <td className="px-2.5 py-1">{entry.receivedFps} fps</td>
                          <td className="px-2.5 py-1 text-white">{entry.displayedFps} fps</td>
                          <td className="px-2.5 py-1">{entry.pipelineDelayMs} ms</td>
                          <td className="px-2.5 py-1">{entry.queueSize}</td>
                          <td className="px-2.5 py-1 text-amber-300">{entry.droppedFrames}</td>
                          <td className="px-2.5 py-1 font-sans text-[#94A3B8] truncate max-w-[200px]">
                            {entry.event || 'ok'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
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
            <div className="grid grid-cols-2 gap-1.5">
              {RESOLUTIONS.map((opt) => {
                const check = checkResolutionSupport(opt.id, quality.fps);
                const locked = Boolean(check.lockedByPlan);
                const hwBlocked = !check.supported && !locked;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={hwBlocked}
                    title={check.reason}
                    onClick={() => handleSelectResolution(opt.id, opt.label)}
                    className={`inline-flex items-center justify-center gap-1 rounded-lg px-2.5 py-2 text-xs font-medium whitespace-nowrap ${
                      quality.resolution === opt.id
                        ? 'bg-[#0EA5E9] text-white cursor-pointer'
                        : locked
                          ? 'bg-[#060F1E] text-[#64748B] panel-border hover:text-amber-300 cursor-pointer'
                          : hwBlocked
                            ? 'bg-[#060F1E]/60 text-[#475569] panel-border opacity-50 cursor-not-allowed'
                            : 'bg-[#0D1D34] text-[#CBD5E1] panel-border hover:bg-[#132A48] cursor-pointer'
                    }`}
                  >
                    {opt.label}
                    {locked && <Lock className="h-3 w-3 text-amber-400" />}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Supported Resolution × FPS Pairs */}
          <div>
            <div className="flex items-center justify-between gap-2 mb-2">
              <label className="text-xs font-medium text-[#94A3B8]">Supported Quality Pairs</label>
              <span className="text-[10px] text-[#64748B]">Phone · PC · Plan</span>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {allowedPairs
                .filter((pair) => pair.supported)
                .map((pair) => {
                  const active = quality.resolution === pair.resolution && quality.fps === pair.fps;
                  return (
                    <button
                      key={`${pair.resolution}-${pair.fps}`}
                      type="button"
                      title={`${pair.label} @ ${pair.fps} FPS`}
                      onClick={() =>
                        onChangeQuality({
                          resolution: pair.resolution,
                          fps: pair.fps,
                          qualityPreset: 'custom',
                        })
                      }
                      className={`inline-flex items-center justify-between gap-1 rounded-lg px-2.5 py-1.5 font-mono text-[11px] tabular-nums cursor-pointer ${
                        active
                          ? 'bg-[#0EA5E9] text-white'
                          : 'bg-[#0D1D34] text-[#CBD5E1] panel-border hover:bg-[#132A48]'
                      }`}
                    >
                      <span>
                        {pair.resolution === '2160p'
                          ? '4K'
                          : pair.resolution === '1440p'
                            ? '2K'
                            : pair.resolution}{' '}
                        · {pair.fps} FPS
                      </span>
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
              {FPS_OPTIONS.map((fps) => {
                const check = isCombinationSupported(
                  quality.resolution,
                  fps,
                  deviceProfile,
                  activeTransport,
                  capabilities,
                  planMaxRes,
                  planMaxFps
                );
                const locked = Boolean(check.lockedByPlan);
                const hwBlocked = !check.supported && !locked;
                return (
                  <button
                    key={fps}
                    type="button"
                    disabled={hwBlocked}
                    title={check.reason}
                    onClick={() => handleSelectFps(fps)}
                    className={`inline-flex items-center justify-center gap-1 rounded-lg px-2 py-2 font-mono text-xs tabular-nums font-medium ${
                      quality.fps === fps
                        ? 'bg-[#0EA5E9] text-white cursor-pointer'
                        : locked
                          ? 'bg-[#060F1E] text-[#64748B] panel-border hover:text-amber-300 cursor-pointer'
                          : hwBlocked
                            ? 'bg-[#060F1E]/60 text-[#475569] panel-border opacity-50 cursor-not-allowed'
                            : 'bg-[#0D1D34] text-[#CBD5E1] panel-border hover:bg-[#132A48] cursor-pointer'
                    }`}
                  >
                    {fps}
                    {locked && <Lock className="h-2.5 w-2.5 text-amber-400" />}
                  </button>
                );
              })}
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
                  onClick={() =>
                    onChangeQuality({ bitrateMbps: br, customBitrate: false, qualityPreset: 'custom' })
                  }
                  className={`rounded-lg px-2 py-1.5 font-mono text-xs tabular-nums font-medium transition-colors cursor-pointer ${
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
              min={1}
              max={80}
              step={1}
              value={quality.bitrateMbps}
              onChange={(e) =>
                onChangeQuality({
                  bitrateMbps: Number(e.target.value),
                  customBitrate: true,
                  qualityPreset: 'custom',
                })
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

        {/* Dedicated PC Microphone & Headphone Audio Bridge (Modes A–D) */}
        <AudioControlPanel
          gameAudioVolume={audio.volume}
          onChangeGameAudioVolume={(vol) => onChangeAudio({ volume: vol, muted: false })}
          phoneAudioActive={soundIsOn}
          onTogglePhoneAudio={onTogglePhoneAudio || (() => onChangeAudio({ muted: !audio.muted }))}
          onOutputDeviceChange={(id) => onChangeAudio({ outputDeviceId: id })}
          onBridgeStats={setBridgeStats}
        />
      </div>
    </div>
  );
};
