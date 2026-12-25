import React, { memo, useEffect, useRef, useState } from 'react';
import {
  Maximize2,
  Minimize2,
  MonitorPlay,
  Square,
  Upload,
  Camera,
  Circle,
  Pause,
  Play,
  Info,
  Smartphone,
  MousePointerClick,
  Lock,
  Volume2,
  VolumeX,
  Expand,
  Shrink,
} from 'lucide-react';
import mirrorStageBackdrop from '../assets/images/mirror_stage_backdrop_1797998585298.jpg';
import { toFriendlyMessage } from '../lib/friendlyMessage';
import type {
  KeyMapBinding,
  MirrorWindowDimensions,
  StreamTelemetry,
  TrustedDevice,
  VideoQualitySettings,
} from '../types';

const BACKDROP_URL = mirrorStageBackdrop;

interface MirrorStageProps {
  stream: MediaStream | null;
  videoRef: React.RefObject<HTMLVideoElement | null>;
  telemetry: StreamTelemetry;
  quality: VideoQualitySettings;
  activeDevice: TrustedDevice | null;
  audioMuted: boolean;
  audioVolume: number;
  audioOutputDeviceId: string;
  isRecording: boolean;
  isPaused: boolean;
  recordingDuration: number;
  onStartMirror: () => void;
  onStartScreenCapture?: () => void;
  onOpenConnect?: () => void;
  hasConnectedPhone?: boolean;
  onStopMirror: () => void;
  onScreenshot: () => void;
  onToggleRecord: () => void;
  onTogglePauseRecord?: () => void;
  onFileDrop?: (files: FileList) => void;
  onStageTap?: (normX: number, normY: number) => void;
  onStageSwipe?: (x1: number, y1: number, x2: number, y2: number) => void;
  showHud?: boolean;
  gamingMode?: boolean;
  keyMappings?: KeyMapBinding[];
  activeKeys?: Set<string>;
  editingKeyMap?: boolean;
  onMoveKeyMap?: (id: string, xPercent: number, yPercent: number) => void;
  onSelectKeyMap?: (id: string) => void;
  selectedKeyId?: string | null;
  compact?: boolean;
  windowSize?: MirrorWindowDimensions;
  desktopTouchEnabled?: boolean;
  onToggleDesktopTouch?: () => void;
  phoneAudioActive?: boolean;
  onTogglePhoneAudio?: () => void;
  expanded?: boolean;
  onToggleExpanded?: () => void;
  onToggleFillScreen?: () => void;
}

const MirrorStageComponent: React.FC<MirrorStageProps> = ({
  stream,
  videoRef,
  telemetry,
  quality,
  activeDevice,
  audioMuted,
  audioVolume,
  audioOutputDeviceId,
  isRecording,
  isPaused,
  recordingDuration,
  onStartMirror,
  onStartScreenCapture,
  onOpenConnect,
  hasConnectedPhone = false,
  onStopMirror,
  onScreenshot,
  onToggleRecord,
  onTogglePauseRecord,
  onFileDrop,
  onStageTap,
  onStageSwipe,
  gamingMode = false,
  keyMappings = [],
  activeKeys,
  editingKeyMap = false,
  onMoveKeyMap,
  onSelectKeyMap,
  selectedKeyId = null,
  compact = false,
  windowSize,
  desktopTouchEnabled = true,
  onToggleDesktopTouch,
  phoneAudioActive = false,
  onTogglePhoneAudio,
  expanded = false,
  onToggleExpanded,
  onToggleFillScreen,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const pointerDownRef = useRef<{
    x: number;
    y: number;
    time: number;
    pointerId: number;
  } | null>(null);
  const draggingKeyRef = useRef<string | null>(null);
  const rippleTimersRef = useRef<number[]>([]);
  const lastWheelAtRef = useRef<number>(0);

  const [isFullscreen, setIsFullscreen] = useState(false);
  const [dragFileOver, setDragFileOver] = useState(false);
  const [backdropFailed, setBackdropFailed] = useState(false);
  const [ripples, setRipples] = useState<Array<{ id: number; x: number; y: number }>>([]);

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    if (el.srcObject !== stream) {
      el.srcObject = stream;
    }
    el.muted = audioMuted;
    el.volume = Math.max(0, Math.min(1, audioVolume));
    if (stream) {
      el.play().catch(() => {
        // Autoplay policy handled silently
      });
    }
  }, [stream, videoRef, audioMuted, audioVolume]);

  useEffect(() => {
    const el = videoRef.current as (HTMLVideoElement & { setSinkId?: (id: string) => Promise<void> }) | null;
    if (!el || !audioOutputDeviceId || typeof el.setSinkId !== 'function') return;
    el.setSinkId(audioOutputDeviceId).catch(() => {
      // Output device switch rejected or unsupported
    });
  }, [audioOutputDeviceId, videoRef]);

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const toggleFullscreen = async () => {
    if (!containerRef.current) return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await containerRef.current.requestFullscreen();
      }
    } catch {
      // Fullscreen blocked
    }
  };

  useEffect(() => {
    const timers = rippleTimersRef.current;
    return () => {
      timers.forEach((id) => window.clearTimeout(id));
      timers.length = 0;
    };
  }, []);

  const spawnRipple = (xPct: number, yPct: number) => {
    const id = Date.now() + Math.random();
    setRipples((prev) => [...prev.slice(-4), { id, x: xPct, y: yPct }]);
    const timer = window.setTimeout(() => {
      rippleTimersRef.current = rippleTimersRef.current.filter((t) => t !== timer);
      setRipples((prev) => prev.filter((r) => r.id !== id));
    }, 320);
    rippleTimersRef.current.push(timer);
  };

  /**
   * Computes exact 0..1 coordinates inside the painted video frame itself
   * (accounting for object-contain letterboxing or object-cover cropping),
   * plus container-relative % coordinates for cursor ripple placement.
   */
  const getNormalizedCoords = (clientX: number, clientY: number) => {
    const containerRect = containerRef.current?.getBoundingClientRect();
    if (!containerRect || containerRect.width === 0 || containerRect.height === 0) return null;

    const cxPct = Math.max(0, Math.min(100, ((clientX - containerRect.left) / containerRect.width) * 100));
    const cyPct = Math.max(0, Math.min(100, ((clientY - containerRect.top) / containerRect.height) * 100));

    const videoEl = videoRef.current;
    const elemRect = videoEl?.getBoundingClientRect() || containerRect;
    const vidW = videoEl?.videoWidth || telemetry.width || 0;
    const vidH = videoEl?.videoHeight || telemetry.height || 0;

    let paintedLeft = elemRect.left;
    let paintedTop = elemRect.top;
    let paintedWidth = elemRect.width;
    let paintedHeight = elemRect.height;

    if (vidW > 0 && vidH > 0 && elemRect.width > 0 && elemRect.height > 0) {
      const elemRatio = elemRect.width / elemRect.height;
      const srcRatio = vidW / vidH;
      if (quality.preserveAspectRatio) {
        if (elemRatio > srcRatio) {
          paintedWidth = elemRect.height * srcRatio;
          paintedLeft = elemRect.left + (elemRect.width - paintedWidth) / 2;
        } else {
          paintedHeight = elemRect.width / srcRatio;
          paintedTop = elemRect.top + (elemRect.height - paintedHeight) / 2;
        }
      } else {
        if (elemRatio > srcRatio) {
          paintedHeight = elemRect.width / srcRatio;
          paintedTop = elemRect.top + (elemRect.height - paintedHeight) / 2;
        } else {
          paintedWidth = elemRect.height * srcRatio;
          paintedLeft = elemRect.left + (elemRect.width - paintedWidth) / 2;
        }
      }
    }

    if (paintedWidth <= 0 || paintedHeight <= 0) return null;
    const rawX = (clientX - paintedLeft) / paintedWidth;
    const rawY = (clientY - paintedTop) / paintedHeight;
    const insideVideo = rawX >= 0 && rawX <= 1 && rawY >= 0 && rawY <= 1;

    return {
      nx: Math.max(0, Math.min(1, rawX)),
      ny: Math.max(0, Math.min(1, rawY)),
      cxPct,
      cyPct,
      insideVideo,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!stream || !desktopTouchEnabled || editingKeyMap || !e.isPrimary || e.button !== 0) return;
    if ((e.target as HTMLElement).closest('button')) return;
    const coords = getNormalizedCoords(e.clientX, e.clientY);
    if (!coords || !coords.insideVideo) return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore if capture not supported
    }
    pointerDownRef.current = {
      x: coords.nx,
      y: coords.ny,
      time: Date.now(),
      pointerId: e.pointerId,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (draggingKeyRef.current && onMoveKeyMap) {
      const coords = getNormalizedCoords(e.clientX, e.clientY);
      if (coords) {
        onMoveKeyMap(
          draggingKeyRef.current,
          Math.max(4, Math.min(96, coords.nx * 100)),
          Math.max(6, Math.min(94, coords.ny * 100))
        );
      }
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (draggingKeyRef.current) {
      draggingKeyRef.current = null;
      return;
    }
    if (!stream || !desktopTouchEnabled || !pointerDownRef.current || editingKeyMap) return;
    if (e.pointerId !== pointerDownRef.current.pointerId) return;
    const start = pointerDownRef.current;
    pointerDownRef.current = null;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }

    const end = getNormalizedCoords(e.clientX, e.clientY);
    if (!end) return;

    const dx = end.nx - start.x;
    const dy = end.ny - start.y;
    const dist = Math.hypot(dx, dy);
    if (dist > 0.025) {
      onStageSwipe?.(start.x, start.y, end.nx, end.ny);
      spawnRipple(end.cxPct, end.cyPct);
    } else {
      onStageTap?.(end.nx, end.ny);
      spawnRipple(end.cxPct, end.cyPct);
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (!stream || !desktopTouchEnabled || !onStageSwipe) return;
    const coords = getNormalizedCoords(e.clientX, e.clientY);
    if (!coords || !coords.insideVideo) return;
    const now = performance.now();
    if (now - lastWheelAtRef.current < 110) return;
    lastWheelAtRef.current = now;
    const delta = e.deltaY > 0 ? -0.18 : 0.18;
    const targetY = Math.max(0.05, Math.min(0.95, coords.ny + delta));
    onStageSwipe(coords.nx, coords.ny, coords.nx, targetY);
  };

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    if (!onFileDrop) return;
    e.preventDefault();
    setDragFileOver(true);
  };

  const handleDragLeave = () => setDragFileOver(false);

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    if (!onFileDrop) return;
    e.preventDefault();
    setDragFileOver(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      onFileDrop(e.dataTransfer.files);
    }
  };

  const colorFilter = quality.colorAccuracy
    ? 'contrast(1.03) saturate(1.04)'
    : 'none';

  const presetSize = (() => {
    if (!windowSize || windowSize.preset === 'fit' || isFullscreen) return null;
    if (windowSize.preset === '720x1280') return { w: 720, h: 1280 };
    if (windowSize.preset === '1080x1920') return { w: 1080, h: 1920 };
    if (windowSize.preset === '1280x720') return { w: 1280, h: 720 };
    if (windowSize.preset === '1920x1080') return { w: 1920, h: 1080 };
    return {
      w: Math.max(320, Math.min(3840, windowSize.customWidth || 1080)),
      h: Math.max(320, Math.min(3840, windowSize.customHeight || 1920)),
    };
  })();

  const isLandscapeStream = Boolean(
    stream && telemetry.width > 0 && telemetry.height > 0 && telemetry.width > telemetry.height
  );

  const wrapperStyle: React.CSSProperties | undefined = presetSize
    ? {
        maxWidth: `min(100%, ${presetSize.w}px)`,
        aspectRatio: `${presetSize.w} / ${presetSize.h}`,
        marginInline: 'auto',
      }
    : undefined;

  const sizeClass = isFullscreen
    ? 'fixed inset-0 w-screen h-screen rounded-none border-0 bg-black max-w-none max-h-none'
    : presetSize
      ? 'h-[82vh] max-h-[85vh] w-auto max-w-full'
      : isLandscapeStream
        ? expanded
          ? 'aspect-video max-h-[86vh] min-h-[420px]'
          : compact
            ? 'aspect-video max-h-[68vh] min-h-[320px]'
            : 'aspect-video max-h-[80vh] min-h-[400px]'
        : compact
          ? 'min-h-[380px] lg:min-h-[460px]'
          : expanded
            ? 'h-[85vh] min-h-[640px]'
            : 'h-[76vh] min-h-[580px] lg:h-[82vh]';

  const streamHasAudio = Boolean(stream && stream.getAudioTracks().length > 0);
  const soundIsOn = phoneAudioActive || (stream ? streamHasAudio && !audioMuted : !audioMuted);

  return (
    <div className="w-full space-y-2.5">
      {/* Pure Unobstructed Mirror Screen Container (Zero Overlays / Zero Meters on Video) */}
      <div
        ref={containerRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={() => {
          draggingKeyRef.current = null;
          pointerDownRef.current = null;
        }}
        onWheel={handleWheel}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        style={wrapperStyle}
        className={`relative w-full overflow-hidden select-none touch-none ${
          isFullscreen ? 'bg-black' : 'rounded-xl bg-[#030711] panel-border'
        } ${sizeClass} ${
          stream ? (desktopTouchEnabled ? 'cursor-pointer' : 'cursor-default') : ''
        } ${dragFileOver ? 'ring-2 ring-[#0EA5E9]' : ''}`}
      >
        {/* Standby backdrop */}
        {!stream && (
          <div className="absolute inset-0">
            {!backdropFailed ? (
              <img
                src={BACKDROP_URL}
                alt="Exclusive Mirror dark studio stage"
                referrerPolicy="no-referrer"
                onError={() => setBackdropFailed(true)}
                className="h-full w-full object-cover opacity-70"
              />
            ) : (
              <div className="h-full w-full mirror-grid-bg bg-[#080B12]" />
            )}
            <div className="absolute inset-0 bg-gradient-to-t from-[#040914]/95 via-[#040914]/55 to-[#040914]/65" />
          </div>
        )}

        {/* Live Video Element */}
        <video
          ref={videoRef}
          autoPlay
          playsInline
          style={{ filter: colorFilter }}
          className={`absolute inset-0 h-full w-full transition-opacity duration-200 ${
            stream ? 'opacity-100' : 'opacity-0 pointer-events-none'
          } ${quality.preserveAspectRatio ? 'object-contain' : 'object-cover'}`}
        />

        {/* Standby Center CTA */}
        {!stream && (
          <div className="relative z-10 flex h-full min-h-[inherit] flex-col items-center justify-center px-6 py-12 text-center">
            <div className="mb-5 flex h-14 w-14 items-center justify-center rounded-xl bg-[#111726]/90 panel-border text-[#38BDF8]">
              <MonitorPlay className="h-7 w-7" strokeWidth={1.6} />
            </div>
            <h3 className="text-xl font-semibold tracking-tight text-white">
              {activeDevice ? `Ready to mirror ${activeDevice.name}` : 'Live Mirror Viewport'}
            </h3>
            <p className="mt-2 max-w-md text-sm leading-relaxed text-[#94A3B8]">
              Capture a phone window, emulator, or screen at up to 4K with real-time frame
              pacing, audio output control, PNG screenshots, and live recording.
            </p>
            <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={onStartMirror}
                className="inline-flex items-center gap-2 rounded-lg bg-[#0EA5E9] px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#0284C7] whitespace-nowrap shrink-0 cursor-pointer"
              >
                <MonitorPlay className="h-4 w-4" />
                {hasConnectedPhone && activeDevice
                  ? `Mirror ${activeDevice.name}`
                  : 'Start Live Mirror'}
              </button>
              {onOpenConnect && !hasConnectedPhone && (
                <button
                  type="button"
                  onClick={onOpenConnect}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#112540] px-4 py-2.5 text-sm font-medium text-[#E2E8F0] panel-border transition-colors hover:bg-[#1E2940] whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Smartphone className="h-4 w-4 text-[#38BDF8]" />
                  Connect Phone (USB / Wi-Fi QR)
                </button>
              )}
              {onStartScreenCapture && hasConnectedPhone && (
                <button
                  type="button"
                  onClick={onStartScreenCapture}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#112540] px-4 py-2.5 text-sm font-medium text-[#E2E8F0] panel-border transition-colors hover:bg-[#1E2940] whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Capture PC Screen
                </button>
              )}
            </div>
            {telemetry.lastError && (
              <div className="mt-4 inline-flex max-w-md items-center gap-2 rounded-lg bg-[#0D1D34]/90 px-3.5 py-2 text-xs text-[#CBD5E1] panel-border">
                <Info className="h-3.5 w-3.5 shrink-0 text-[#FBBF24]" />
                <span className="leading-snug text-left">
                  {toFriendlyMessage(
                    telemetry.lastError,
                    'Could not start mirroring. Check your device connection and try again.'
                  )}
                </span>
              </div>
            )}
            <div className="mt-6 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-xs text-[#64748B]">
              <span>Target {quality.resolution === 'auto' ? 'Auto' : quality.resolution}</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">{quality.fps} FPS</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">{quality.bitrateMbps} Mbps</span>
              <span aria-hidden="true">·</span>
              <span>{quality.codec.toUpperCase()}</span>
            </div>
          </div>
        )}

        {/* Touch / Click Ripples (only when Desktop Touch Control is active) */}
        {stream &&
          desktopTouchEnabled &&
          ripples.map((r) => (
            <div
              key={r.id}
              style={{ left: `${r.x}%`, top: `${r.y}%` }}
              className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 h-8 w-8 rounded-full border border-[#38BDF8]/80 bg-[#0EA5E9]/20"
            />
          ))}

        {/* Gaming Keyboard Map Overlay */}
        {(gamingMode || editingKeyMap) &&
          keyMappings.map((binding) => {
            const isActive = activeKeys?.has(binding.key.toUpperCase()) || false;
            const isSelected = selectedKeyId === binding.id;
            return (
              <button
                key={binding.id}
                type="button"
                onPointerDown={(e) => {
                  if (!editingKeyMap) return;
                  e.stopPropagation();
                  onSelectKeyMap?.(binding.id);
                  draggingKeyRef.current = binding.id;
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectKeyMap?.(binding.id);
                }}
                style={{ left: `${binding.xPercent}%`, top: `${binding.yPercent}%` }}
                className={`absolute z-20 -translate-x-1/2 -translate-y-1/2 flex flex-col items-center justify-center min-w-[42px] min-h-[42px] px-2 rounded-lg font-mono text-xs font-medium transition-transform ${
                  editingKeyMap ? 'cursor-grab active:cursor-grabbing' : 'pointer-events-none'
                } ${
                  isActive
                    ? 'bg-[#0D9488] text-white scale-95 border border-white/60'
                    : isSelected
                      ? 'bg-[#0EA5E9]/90 text-white border border-white/70'
                      : 'bg-[#090C14]/75 text-[#E2E8F0] border border-white/25 backdrop-blur-sm'
                }`}
                title={`${binding.label} (${binding.key})`}
              >
                <span>{binding.key}</span>
                {editingKeyMap && (
                  <span className="text-[9px] font-sans font-normal text-white/75 leading-none mt-0.5 truncate max-w-[60px]">
                    {binding.label}
                  </span>
                )}
              </button>
            );
          })}

        {/* Drag-and-drop file transfer overlay */}
        {dragFileOver && (
          <div className="pointer-events-none absolute inset-0 z-30 flex flex-col items-center justify-center bg-[#050B16]/85 backdrop-blur-sm">
            <Upload className="h-8 w-8 text-[#38BDF8]" />
            <p className="mt-3 text-sm font-medium text-white">Drop files to stage for Android transfer</p>
          </div>
        )}
      </div>

      {/* External Control & Toggle Dock Below Screen (0% Obstruction Over Phone Screen) */}
      {stream && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-[#081322] px-4 py-2.5 panel-border">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="h-2 w-2 rounded-full bg-emerald-400 shrink-0" aria-hidden="true" />
            <span className="text-xs font-medium text-white truncate">
              {telemetry.sourceLabel || activeDevice?.name || 'Live Capture'}
            </span>
            {isRecording && (
              <span className="inline-flex items-center gap-1.5 font-mono text-xs text-[#F87171] tabular-nums whitespace-nowrap shrink-0">
                <Circle className="h-2.5 w-2.5 fill-current" />
                {isPaused ? 'Paused' : 'Rec'} {Math.floor(recordingDuration / 60)}:
                {String(recordingDuration % 60).padStart(2, '0')}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            {onToggleDesktopTouch && (
              <button
                type="button"
                onClick={onToggleDesktopTouch}
                title={
                  desktopTouchEnabled
                    ? 'Desktop touch control is ON (click/drag controls phone). Click to lock view-only.'
                    : 'Desktop touch control is OFF (clicks will not touch phone).'
                }
                className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  desktopTouchEnabled
                    ? 'bg-[#0EA5E9]/20 text-[#38BDF8] border border-[#0EA5E9]/40 hover:bg-[#0EA5E9]/30'
                    : 'bg-[#111726] text-[#94A3B8] panel-border hover:bg-[#1B2438]'
                }`}
              >
                {desktopTouchEnabled ? (
                  <MousePointerClick className="h-3.5 w-3.5" />
                ) : (
                  <Lock className="h-3.5 w-3.5" />
                )}
                <span>Desktop Touch: {desktopTouchEnabled ? 'ON' : 'OFF'}</span>
              </button>
            )}

            {onTogglePhoneAudio && (
              <button
                type="button"
                onClick={onTogglePhoneAudio}
                title="Play or mute phone sound on your desktop speakers"
                className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  soundIsOn
                    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 hover:bg-emerald-500/30'
                    : 'bg-[#111726] text-[#94A3B8] panel-border hover:bg-[#1B2438]'
                }`}
              >
                {soundIsOn ? (
                  <Volume2 className="h-3.5 w-3.5" />
                ) : (
                  <VolumeX className="h-3.5 w-3.5" />
                )}
                <span>Phone Sound: {soundIsOn ? 'ON' : 'OFF'}</span>
              </button>
            )}

            {onToggleExpanded && (
              <button
                type="button"
                onClick={onToggleExpanded}
                title={expanded ? 'Exit big screen layout' : 'Expand big screen layout'}
                className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  expanded
                    ? 'bg-[#0D9488] text-white hover:bg-[#0F766E]'
                    : 'bg-[#111726] text-[#E2E8F0] panel-border hover:bg-[#1B2438]'
                }`}
              >
                {expanded ? (
                  <Shrink className="h-3.5 w-3.5" />
                ) : (
                  <Expand className="h-3.5 w-3.5" />
                )}
                <span>{expanded ? 'Standard View' : 'Big Screen'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={onScreenshot}
              title="Capture screenshot"
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#111726] px-2.5 py-1.5 text-xs font-medium text-[#E2E8F0] panel-border transition-colors hover:bg-[#1B2438] whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Camera className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Shot</span>
            </button>

            <button
              type="button"
              onClick={onToggleRecord}
              title={isRecording ? 'Stop recording' : 'Start recording'}
              className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                isRecording
                  ? 'bg-[#DC2626] text-white hover:bg-[#B91C1C]'
                  : 'bg-[#111726] text-[#E2E8F0] panel-border hover:bg-[#1B2438]'
              }`}
            >
              <Circle className={`h-3.5 w-3.5 ${isRecording ? 'fill-current' : ''}`} />
              <span className="hidden sm:inline">{isRecording ? 'Stop Rec' : 'Record'}</span>
            </button>

            {isRecording && onTogglePauseRecord && (
              <button
                type="button"
                onClick={onTogglePauseRecord}
                title={isPaused ? 'Resume recording' : 'Pause recording'}
                className="inline-flex items-center justify-center rounded-lg bg-[#111726] p-1.5 text-[#E2E8F0] panel-border transition-colors hover:bg-[#1B2438] cursor-pointer"
              >
                {isPaused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
              </button>
            )}

            {onToggleFillScreen && (
              <button
                type="button"
                onClick={onToggleFillScreen}
                title={
                  quality.preserveAspectRatio
                    ? 'Fill entire viewport (stretch to remove black bars)'
                    : 'Fit natural phone proportions'
                }
                className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  !quality.preserveAspectRatio
                    ? 'bg-[#0EA5E9] text-white hover:bg-[#0284C7]'
                    : 'bg-[#111726] text-[#E2E8F0] panel-border hover:bg-[#1B2438]'
                }`}
              >
                <Maximize2 className="h-3.5 w-3.5" />
                <span>{quality.preserveAspectRatio ? 'Fill Screen' : 'Fit Ratio'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={toggleFullscreen}
              title={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
              className="inline-flex items-center justify-center rounded-lg bg-[#111726] p-1.5 text-[#E2E8F0] panel-border transition-colors hover:bg-[#1B2438] cursor-pointer"
            >
              {isFullscreen ? (
                <Minimize2 className="h-3.5 w-3.5" />
              ) : (
                <Maximize2 className="h-3.5 w-3.5" />
              )}
            </button>

            <button
              type="button"
              onClick={onStopMirror}
              title="Stop mirroring"
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#111726] px-2.5 py-1.5 text-xs font-medium text-[#FCA5A5] panel-border transition-colors hover:bg-[#2A141A] whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Square className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Stop</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

export const MirrorStage = memo(MirrorStageComponent);
