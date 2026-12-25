import React, { useEffect, useRef, useState } from 'react';
import {
  Eye,
  EyeOff,
  Maximize2,
  Minimize2,
  PictureInPicture2,
  Plus,
  RotateCcw,
  Smartphone,
  Monitor,
  Trash2,
  Video,
  VideoOff,
} from 'lucide-react';
import type {
  LiveStreamMetadata,
  OverlayElement,
  OverlayElementKind,
  StreamTelemetry,
  UnifiedChatMessage,
} from '../../types';

import emblemImg from '../../assets/images/exclusive_mirror_emblem_1797998586654.jpg';

export const DEFAULT_OVERLAY_ELEMENTS: OverlayElement[] = [
  {
    id: 'ov-title',
    kind: 'title',
    label: 'Stream Title',
    content: 'Live Android Gameplay',
    xPercent: 4,
    yPercent: 5,
    widthPercent: 34,
    heightPercent: 8,
    opacity: 0.92,
    visible: true,
    accentColor: '#0EA5E9',
    animated: false,
  },
  {
    id: 'ov-fps',
    kind: 'fps',
    label: 'FPS Counter',
    content: 'FPS',
    xPercent: 82,
    yPercent: 5,
    widthPercent: 14,
    heightPercent: 7,
    opacity: 0.9,
    visible: true,
    accentColor: '#0D9488',
    animated: false,
  },
  {
    id: 'ov-webcam',
    kind: 'webcam',
    label: 'Webcam Overlay',
    content: 'Camera PiP',
    xPercent: 74,
    yPercent: 64,
    widthPercent: 22,
    heightPercent: 26,
    opacity: 1,
    visible: true,
    accentColor: '#0EA5E9',
    animated: false,
  },
  {
    id: 'ov-logo',
    kind: 'logo',
    label: 'Logo / Watermark',
    content: 'Exclusive Mirror',
    xPercent: 4,
    yPercent: 86,
    widthPercent: 18,
    heightPercent: 9,
    opacity: 0.85,
    visible: true,
    accentColor: '#0EA5E9',
    animated: false,
  },
  {
    id: 'ov-chat',
    kind: 'chat',
    label: 'Live Chat Box',
    content: 'Unified Chat',
    xPercent: 4,
    yPercent: 50,
    widthPercent: 26,
    heightPercent: 30,
    opacity: 0.86,
    visible: false,
    accentColor: '#0D9488',
    animated: false,
  },
];

interface LiveOverlayEditorProps {
  stream: MediaStream | null;
  telemetry: StreamTelemetry;
  metadata: LiveStreamMetadata;
  overlays: OverlayElement[];
  chatMessages: UnifiedChatMessage[];
  onChangeOverlays: (next: OverlayElement[]) => void;
  onResetOverlays: () => void;
  editable?: boolean;
  aspectMode?: '16:9' | '9:16';
  onChangeAspectMode?: (mode: '16:9' | '9:16') => void;
  creatorAvatarUrl?: string | null;
  creatorName?: string;
  onNotify?: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

const ADD_KIND_OPTIONS: Array<{ kind: OverlayElementKind; label: string; defaultText: string }> = [
  { kind: 'username', label: 'Username', defaultText: '@creator' },
  { kind: 'social', label: 'Social Handles', defaultText: 'YT · Twitch · TikTok' },
  { kind: 'followers', label: 'Follower Count', defaultText: 'Followers' },
  { kind: 'subscribers', label: 'Subscribers', defaultText: 'Subscribers' },
  { kind: 'time', label: 'Current Time', defaultText: 'Clock' },
  { kind: 'text', label: 'Custom Text', defaultText: 'Custom Banner' },
  { kind: 'frame', label: 'Animated Frame', defaultText: 'Border Frame' },
  { kind: 'alert', label: 'Donation Alert', defaultText: 'Alert Banner' },
];

export const LiveOverlayEditor: React.FC<LiveOverlayEditorProps> = ({
  stream,
  telemetry,
  metadata,
  overlays,
  chatMessages,
  onChangeOverlays,
  onResetOverlays,
  editable = true,
  aspectMode: controlledAspectMode,
  onChangeAspectMode,
  creatorAvatarUrl,
  creatorName,
  onNotify,
}) => {
  const stageRef = useRef<HTMLDivElement>(null);
  const bgVideoRef = useRef<HTMLVideoElement>(null);
  const webcamVideoRef = useRef<HTMLVideoElement>(null);
  const dragRef = useRef<{ id: string; dx: number; dy: number } | null>(null);

  const [internalAspectMode, setInternalAspectMode] = useState<'16:9' | '9:16'>('16:9');
  const aspectMode = controlledAspectMode || internalAspectMode;
  const setAspectMode = (next: '16:9' | '9:16') => {
    if (onChangeAspectMode) onChangeAspectMode(next);
    else setInternalAspectMode(next);
  };

  const [selectedId, setSelectedId] = useState<string | null>(overlays[0]?.id ?? null);
  const [nowClock, setNowClock] = useState(() => new Date().toLocaleTimeString());
  const [webcamStream, setWebcamStream] = useState<MediaStream | null>(null);
  const [webcamError, setWebcamError] = useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);

  useEffect(() => {
    const t = window.setInterval(() => setNowClock(new Date().toLocaleTimeString()), 1000);
    return () => window.clearInterval(t);
  }, []);

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  useEffect(() => {
    if (bgVideoRef.current && bgVideoRef.current.srcObject !== stream) {
      bgVideoRef.current.srcObject = stream;
      if (stream) bgVideoRef.current.play().catch(() => {});
    }
  }, [stream]);

  useEffect(() => {
    if (webcamVideoRef.current && webcamVideoRef.current.srcObject !== webcamStream) {
      webcamVideoRef.current.srcObject = webcamStream;
      if (webcamStream) webcamVideoRef.current.play().catch(() => {});
    }
  }, [webcamStream]);

  useEffect(() => {
    return () => {
      webcamStream?.getTracks().forEach((t) => t.stop());
    };
  }, [webcamStream]);

  const toggleFullscreenStage = async () => {
    if (!stageRef.current) return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await stageRef.current.requestFullscreen();
      }
    } catch {
      onNotify?.('Clean Stage fullscreen was blocked by browser permissions.', 'error');
    }
  };

  const togglePictureInPicture = async () => {
    const vid = bgVideoRef.current;
    if (!vid || !stream) {
      onNotify?.('Start mirroring first to float a Picture-in-Picture feed.', 'info');
      return;
    }
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else if (typeof vid.requestPictureInPicture === 'function') {
        await vid.requestPictureInPicture();
      } else {
        onNotify?.('Picture-in-Picture is not supported in this browser.', 'info');
      }
    } catch {
      onNotify?.('Could not open Picture-in-Picture feed.', 'error');
    }
  };

  const toggleWebcam = async () => {
    if (webcamStream) {
      webcamStream.getTracks().forEach((t) => t.stop());
      setWebcamStream(null);
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setWebcamError('Webcam API unavailable in this browser.');
      return;
    }
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      setWebcamError(null);
      setWebcamStream(s);
    } catch {
      setWebcamError('Camera permission denied.');
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!editable || !dragRef.current || !stageRef.current) return;
    const rect = stageRef.current.getBoundingClientRect();
    const xPct = ((e.clientX - rect.left) / rect.width) * 100 - dragRef.current.dx;
    const yPct = ((e.clientY - rect.top) / rect.height) * 100 - dragRef.current.dy;
    const targetId = dragRef.current.id;
    onChangeOverlays(
      overlays.map((el) =>
        el.id === targetId
          ? {
              ...el,
              xPercent: Math.max(0, Math.min(100 - el.widthPercent, Math.round(xPct))),
              yPercent: Math.max(0, Math.min(100 - el.heightPercent, Math.round(yPct))),
            }
          : el
      )
    );
  };

  const handleAdd = (kind: OverlayElementKind, label: string, content: string) => {
    const item: OverlayElement = {
      id: `ov-${Date.now()}`,
      kind,
      label,
      content,
      xPercent: 10,
      yPercent: 15,
      widthPercent: kind === 'frame' ? 92 : 22,
      heightPercent: kind === 'frame' ? 88 : 9,
      opacity: 0.9,
      visible: true,
      accentColor: '#0EA5E9',
      animated: kind === 'frame' || kind === 'alert',
    };
    onChangeOverlays([...overlays, item]);
    setSelectedId(item.id);
  };

  const selected = overlays.find((o) => o.id === selectedId) || null;

  return (
    <div className="grid grid-cols-1 gap-6 xl:grid-cols-12 items-start">
      <div className={editable ? 'xl:col-span-8 space-y-3' : 'xl:col-span-12 space-y-3'}>
        {/* TikTok LIVE Studio Style Stage Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#081322] px-3.5 py-2.5 panel-border text-xs">
          <div className="flex items-center gap-1 rounded-lg bg-[#050B16] p-1 panel-border">
            <button
              type="button"
              onClick={() => setAspectMode('16:9')}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors ${
                aspectMode === '16:9'
                  ? 'bg-[#0EA5E9] text-white'
                  : 'text-[#94A3B8] hover:text-white'
              }`}
            >
              <Monitor className="h-3.5 w-3.5" />
              16:9 Landscape
            </button>
            <button
              type="button"
              onClick={() => setAspectMode('9:16')}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors ${
                aspectMode === '9:16'
                  ? 'bg-[#0EA5E9] text-white'
                  : 'text-[#94A3B8] hover:text-white'
              }`}
            >
              <Smartphone className="h-3.5 w-3.5" />
              9:16 Vertical (TikTok)
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={togglePictureInPicture}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0D1D34] px-3 py-1.5 text-[11px] font-medium text-[#E2E8F0] panel-border hover:bg-[#1A2233]"
              title="Float mirror video for capture inside TikTok LIVE Studio or OBS"
            >
              <PictureInPicture2 className="h-3.5 w-3.5 text-[#38BDF8]" />
              Pop-out PiP
            </button>
            <button
              type="button"
              onClick={toggleFullscreenStage}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#112540] px-3 py-1.5 text-[11px] font-medium text-white panel-border hover:bg-[#1E2940]"
              title="Open clean borderless broadcast stage for Window Capture (zero stream key)"
            >
              {isFullscreen ? (
                <Minimize2 className="h-3.5 w-3.5 text-[#38BDF8]" />
              ) : (
                <Maximize2 className="h-3.5 w-3.5 text-[#38BDF8]" />
              )}
              {isFullscreen ? 'Exit Clean Stage' : 'Clean Stage Capture'}
            </button>
          </div>
        </div>

        <div className="rounded-xl bg-[#040914] panel-border p-2 flex items-center justify-center">
          <div
            ref={stageRef}
            onPointerMove={handlePointerMove}
            onPointerUp={() => {
              dragRef.current = null;
            }}
            onPointerCancel={() => {
              dragRef.current = null;
            }}
            className={`relative overflow-hidden rounded-lg bg-[#040914] select-none transition-all ${
              aspectMode === '9:16'
                ? 'aspect-[9/16] w-full max-w-[340px] border border-white/10'
                : 'aspect-video w-full'
            }`}
          >
            {stream ? (
              <video
                ref={bgVideoRef}
                muted
                autoPlay
                playsInline
                className="h-full w-full object-contain"
              />
            ) : (
              <div className="absolute inset-0 mirror-grid-bg flex flex-col items-center justify-center px-4 text-center">
                {creatorAvatarUrl && (
                  <img
                    src={creatorAvatarUrl}
                    alt={creatorName || 'Creator'}
                    referrerPolicy="no-referrer"
                    className="h-12 w-12 rounded-full object-cover border border-white/15 mb-3 opacity-80"
                  />
                )}
                <p className="text-xs text-[#94A3B8]">
                  {aspectMode === '9:16'
                    ? '9:16 Vertical Studio Stage — start mirroring to capture cleanly in TikTok LIVE Studio'
                    : 'Live mirror feed will render behind these overlays when mirroring starts'}
                </p>
              </div>
            )}

          {overlays
            .filter((el) => el.visible)
            .map((el) => {
              const isSelected = editable && el.id === selectedId;
              return (
                <div
                  key={el.id}
                  onPointerDown={(e) => {
                    if (!editable || !stageRef.current) return;
                    e.stopPropagation();
                    setSelectedId(el.id);
                    const rect = stageRef.current.getBoundingClientRect();
                    dragRef.current = {
                      id: el.id,
                      dx: ((e.clientX - rect.left) / rect.width) * 100 - el.xPercent,
                      dy: ((e.clientY - rect.top) / rect.height) * 100 - el.yPercent,
                    };
                  }}
                  style={{
                    left: `${el.xPercent}%`,
                    top: `${el.yPercent}%`,
                    width: `${el.widthPercent}%`,
                    height: `${el.heightPercent}%`,
                    opacity: el.opacity,
                    borderColor: isSelected ? '#FFFFFF' : el.accentColor,
                  }}
                  className={`absolute overflow-hidden rounded-lg transition-shadow ${
                    editable ? 'cursor-move' : 'pointer-events-none'
                  } ${
                    el.kind === 'frame'
                      ? 'border-2 bg-transparent'
                      : 'border bg-[#050B16]/80 backdrop-blur-sm px-2.5 py-1.5'
                  } ${el.animated ? 'animate-pulse' : ''}`}
                >
                  {el.kind === 'title' && (
                    <div className="flex h-full items-center text-xs font-semibold text-white truncate">
                      {metadata.title || el.content}
                    </div>
                  )}
                  {el.kind === 'fps' && (
                    <div className="flex h-full items-center justify-center font-mono text-xs tabular-nums text-white">
                      {stream ? `${telemetry.currentFps} FPS` : '— FPS'}
                    </div>
                  )}
                  {el.kind === 'time' && (
                    <div className="flex h-full items-center justify-center font-mono text-xs tabular-nums text-white">
                      {nowClock}
                    </div>
                  )}
                  {el.kind === 'logo' && (
                    <div className="flex h-full items-center gap-2">
                      <img
                        src={creatorAvatarUrl || emblemImg}
                        alt={creatorName || 'Creator Logo'}
                        referrerPolicy="no-referrer"
                        className="h-5 w-5 rounded-full object-cover shrink-0 border border-white/15"
                      />
                      <span className="text-xs font-medium text-white truncate">
                        {el.content === 'Exclusive Mirror' && creatorName ? creatorName : el.content}
                      </span>
                    </div>
                  )}
                  {el.kind === 'webcam' && (
                    <div className="h-full w-full flex items-center justify-center bg-[#060F1E] rounded overflow-hidden">
                      {webcamStream ? (
                        <video
                          ref={webcamVideoRef}
                          autoPlay
                          muted
                          playsInline
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <span className="text-[11px] text-[#64748B]">Webcam Off</span>
                      )}
                    </div>
                  )}
                  {el.kind === 'chat' && (
                    <div className="h-full flex flex-col justify-end gap-1 overflow-hidden text-[10px]">
                      {chatMessages.length === 0 ? (
                        <span className="text-[#64748B]">Waiting for live chat...</span>
                      ) : (
                        chatMessages.slice(-4).map((m) => (
                          <p key={m.id} className="truncate text-[#E2E8F0]">
                            <span className="font-semibold text-[#38BDF8]">{m.author}:</span> {m.text}
                          </p>
                        ))
                      )}
                    </div>
                  )}
                  {['username', 'social', 'followers', 'subscribers', 'text', 'alert'].includes(
                    el.kind
                  ) && (
                    <div className="flex h-full items-center text-xs font-medium text-white truncate">
                      {el.content}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
        {editable && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <button
              type="button"
              onClick={toggleWebcam}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0D1D34] px-3 py-1.5 text-[#E2E8F0] panel-border hover:bg-[#1A2233]"
            >
              {webcamStream ? <VideoOff className="h-3.5 w-3.5" /> : <Video className="h-3.5 w-3.5 text-[#38BDF8]" />}
              {webcamStream ? 'Disable Webcam Overlay' : 'Enable Live Webcam'}
            </button>
            {webcamError && <span className="text-[#F87171]">{webcamError}</span>}
          </div>
        )}
      </div>

      {editable && (
        <div className="xl:col-span-4 rounded-xl bg-[#081322] p-5 panel-border space-y-5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-white">Overlay Layers</h3>
            <button
              type="button"
              onClick={onResetOverlays}
              className="inline-flex items-center gap-1 text-xs text-[#94A3B8] hover:text-white"
            >
              <RotateCcw className="h-3 w-3" />
              Reset
            </button>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {ADD_KIND_OPTIONS.map((opt) => (
              <button
                key={opt.kind}
                type="button"
                onClick={() => handleAdd(opt.kind, opt.label, opt.defaultText)}
                className="inline-flex items-center gap-1 rounded-md bg-[#0D1D34] px-2.5 py-1.5 text-[11px] text-[#CBD5E1] panel-border hover:bg-[#1A2233]"
              >
                <Plus className="h-3 w-3" />
                {opt.label}
              </button>
            ))}
          </div>

          <div className="space-y-1.5 max-h-[200px] overflow-y-auto pr-1">
            {overlays.map((el) => (
              <div
                key={el.id}
                onClick={() => setSelectedId(el.id)}
                className={`flex items-center justify-between gap-2 rounded-lg px-3 py-2 cursor-pointer text-xs ${
                  selectedId === el.id
                    ? 'bg-[#121D33] accent-focus-border text-white'
                    : 'bg-[#0D1D34] panel-border text-[#CBD5E1]'
                }`}
              >
                <span className="truncate">{el.label}</span>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onChangeOverlays(
                        overlays.map((item) =>
                          item.id === el.id ? { ...item, visible: !item.visible } : item
                        )
                      );
                    }}
                    className="p-1 text-[#94A3B8] hover:text-white"
                    title="Toggle visibility"
                  >
                    {el.visible ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onChangeOverlays(overlays.filter((item) => item.id !== el.id));
                    }}
                    className="p-1 text-[#94A3B8] hover:text-[#F87171]"
                    title="Remove layer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>

          {selected && (
            <div className="space-y-3 pt-3 border-t border-white/8 text-xs">
              <label className="block text-[#94A3B8]">
                Content Text
                <input
                  type="text"
                  value={selected.content}
                  onChange={(e) =>
                    onChangeOverlays(
                      overlays.map((item) =>
                        item.id === selected.id ? { ...item, content: e.target.value } : item
                      )
                    )
                  }
                  className="mt-1 w-full rounded-lg bg-[#060F1E] px-3 py-1.5 text-xs text-white panel-border"
                />
              </label>
              <div className="grid grid-cols-2 gap-3">
                <label className="block text-[#94A3B8]">
                  Width ({selected.widthPercent}%)
                  <input
                    type="range"
                    min={8}
                    max={98}
                    value={selected.widthPercent}
                    onChange={(e) =>
                      onChangeOverlays(
                        overlays.map((item) =>
                          item.id === selected.id
                            ? { ...item, widthPercent: Number(e.target.value) }
                            : item
                        )
                      )
                    }
                    className="mt-1 w-full accent-[#0EA5E9]"
                  />
                </label>
                <label className="block text-[#94A3B8]">
                  Height ({selected.heightPercent}%)
                  <input
                    type="range"
                    min={5}
                    max={96}
                    value={selected.heightPercent}
                    onChange={(e) =>
                      onChangeOverlays(
                        overlays.map((item) =>
                          item.id === selected.id
                            ? { ...item, heightPercent: Number(e.target.value) }
                            : item
                        )
                      )
                    }
                    className="mt-1 w-full accent-[#0EA5E9]"
                  />
                </label>
              </div>
              <div className="flex items-center justify-between gap-3">
                <label className="text-[#94A3B8] flex items-center gap-2">
                  Accent
                  <input
                    type="color"
                    value={selected.accentColor}
                    onChange={(e) =>
                      onChangeOverlays(
                        overlays.map((item) =>
                          item.id === selected.id
                            ? { ...item, accentColor: e.target.value }
                            : item
                        )
                      )
                    }
                    className="h-6 w-8 rounded bg-transparent border-0"
                  />
                </label>
                <label className="inline-flex items-center gap-1.5 text-[#CBD5E1] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={selected.animated}
                    onChange={(e) =>
                      onChangeOverlays(
                        overlays.map((item) =>
                          item.id === selected.id ? { ...item, animated: e.target.checked } : item
                        )
                      )
                    }
                    className="h-3.5 w-3.5 rounded accent-[#0D9488]"
                  />
                  Animate border
                </label>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
