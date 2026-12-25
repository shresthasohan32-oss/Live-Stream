import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  BatteryCharging,
  Gamepad2,
  Plus,
  RefreshCw,
  RotateCcw,
  Thermometer,
  Trash2,
  Zap,
} from 'lucide-react';
import type {
  AudioSettings,
  BypassChargingStatus,
  KeyMapBinding,
  StreamTelemetry,
  TrustedDevice,
  VideoQualitySettings,
} from '../types';
import { MirrorStage } from './MirrorStage';

interface GamingViewProps {
  stream: MediaStream | null;
  videoRef: React.RefObject<HTMLVideoElement | null>;
  telemetry: StreamTelemetry;
  quality: VideoQualitySettings;
  audio: AudioSettings;
  activeDevice: TrustedDevice | null;
  keyMappings: KeyMapBinding[];
  isRecording: boolean;
  isPaused: boolean;
  recordingDuration: number;
  reduceAnimations: boolean;
  onChangeQuality: (patch: Partial<VideoQualitySettings>) => void;
  onToggleReduceAnimations: (next: boolean) => void;
  onUpdateKeyMappings: (next: KeyMapBinding[]) => void;
  onResetKeyMappings: () => void;
  onStartMirror: () => void;
  onStopMirror: () => void;
  onScreenshot: () => void;
  onToggleRecord: () => void;
  onTogglePauseRecord: () => void;
  onStageTap: (nx: number, ny: number) => void;
  onStageSwipe: (x1: number, y1: number, x2: number, y2: number) => void;
  desktopTouchEnabled?: boolean;
  onToggleDesktopTouch?: () => void;
  phoneAudioActive?: boolean;
  onTogglePhoneAudio?: () => void;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
  activeAdbSerial?: string | null;
  authFetch?: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
}

export const GamingView: React.FC<GamingViewProps> = ({
  stream,
  videoRef,
  telemetry,
  quality,
  audio,
  activeDevice,
  keyMappings,
  isRecording,
  isPaused,
  recordingDuration,
  reduceAnimations,
  onChangeQuality,
  onToggleReduceAnimations,
  onUpdateKeyMappings,
  onResetKeyMappings,
  onStartMirror,
  onStopMirror,
  onScreenshot,
  onToggleRecord,
  onTogglePauseRecord,
  onStageTap,
  onStageSwipe,
  desktopTouchEnabled = true,
  onToggleDesktopTouch,
  phoneAudioActive = false,
  onTogglePhoneAudio,
  onNotify,
  activeAdbSerial,
  authFetch,
}) => {
  const [editing, setEditing] = useState(true);
  const [selectedKeyId, setSelectedKeyId] = useState<string | null>(keyMappings[0]?.id ?? null);
  const [activeKeys, setActiveKeys] = useState<Set<string>>(new Set());

  const [newKey, setNewKey] = useState('');
  const [newLabel, setNewLabel] = useState('');

  // Bypass Charging Mode state
  const [bypassStatus, setBypassStatus] = useState<BypassChargingStatus | null>(null);
  const [bypassBusy, setBypassBusy] = useState(false);
  const [bypassDesiredOn, setBypassDesiredOn] = useState(false);
  const [bypassWarning, setBypassWarning] = useState<string | null>(null);

  const probeBypassCharging = async () => {
    if (!authFetch) return;
    setBypassBusy(true);
    setBypassWarning(null);
    try {
      const q = activeAdbSerial ? `?serial=${encodeURIComponent(activeAdbSerial)}` : '';
      const res = await authFetch(`/api/adb/bypass-charging/status${q}`);
      if (res.ok) {
        setBypassStatus((await res.json()) as BypassChargingStatus);
      }
    } catch {
      onNotify('Could not check bypass charging status.', 'error');
    } finally {
      setBypassBusy(false);
    }
  };

  useEffect(() => {
    if (authFetch) probeBypassCharging();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeAdbSerial]);

  const handleToggleBypass = async () => {
    if (!authFetch) return;
    const nextState = !bypassDesiredOn;
    setBypassBusy(true);
    setBypassWarning(null);
    try {
      const res = await authFetch('/api/adb/bypass-charging/toggle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: nextState, serial: activeAdbSerial }),
      });
      const data = await res.json();
      if (!res.ok || data.directControlSupported === false) {
        setBypassDesiredOn(false);
        setBypassWarning(
          data.error ||
            'Direct hardware Bypass Charging control is not exposed via non-root ADB on this device.'
        );
        onNotify('Use your phone Game Assistant (XArena) sidebar for hardware bypass charging.', 'info');
        return;
      }
      setBypassDesiredOn(nextState);
    } catch {
      setBypassWarning('Could not reach device power controller.');
    } finally {
      setBypassBusy(false);
    }
  };

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      const key = e.key === ' ' ? 'SPACE' : e.key.toUpperCase();
      setActiveKeys((prev) => {
        const next = new Set(prev);
        next.add(key);
        return next;
      });
      const binding = keyMappings.find((b) => b.key.toUpperCase() === key);
      if (binding && stream) {
        onStageTap(binding.xPercent / 100, binding.yPercent / 100);
      }
    };
    const up = (e: KeyboardEvent) => {
      const key = e.key === ' ' ? 'SPACE' : e.key.toUpperCase();
      setActiveKeys((prev) => {
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, [keyMappings, stream, onStageTap]);

  const applyCompetitivePreset = () => {
    onChangeQuality({
      fps: 120,
      bitrateMbps: 30,
      lowLatencyMode: true,
      hardwareAcceleration: true,
      framePacing: true,
      adaptiveBitrate: true,
    });
    onToggleReduceAnimations(true);
    onNotify('Applied low-latency 120 FPS gaming profile.', 'success');
  };

  const handleAddKey = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedKey = newKey.trim().toUpperCase().slice(0, 6);
    if (!cleanedKey) return;
    const item: KeyMapBinding = {
      id: `k-${Date.now()}`,
      key: cleanedKey === ' ' ? 'Space' : cleanedKey,
      label: newLabel.trim() || `Action ${cleanedKey}`,
      xPercent: 50,
      yPercent: 50,
      actionType: 'tap',
    };
    onUpdateKeyMappings([...keyMappings, item]);
    setSelectedKeyId(item.id);
    setNewKey('');
    setNewLabel('');
  };

  const handleMoveKey = (id: string, xPercent: number, yPercent: number) => {
    onUpdateKeyMappings(
      keyMappings.map((k) => (k.id === id ? { ...k, xPercent: Math.round(xPercent), yPercent: Math.round(yPercent) } : k))
    );
  };

  const selected = keyMappings.find((k) => k.id === selectedKeyId) || null;

  return (
    <div className="space-y-6">
      {/* Gaming Profile Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl bg-[#081322] p-4 panel-border">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#0D9488]/15 text-[#5EEAD4]">
            <Gamepad2 className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-white">Low-Latency Gaming Mode</h2>
            <p className="text-xs text-[#94A3B8]">
              Drag key nodes directly on the viewport to align with in-game touch controls.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={applyCompetitivePreset}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#0D9488] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#0F766E] whitespace-nowrap"
          >
            <Zap className="h-3.5 w-3.5" />
            Apply 120 FPS Profile
          </button>
          <button
            type="button"
            onClick={() => setEditing((v) => !v)}
            className={`rounded-lg px-3.5 py-2 text-xs font-medium whitespace-nowrap ${
              editing
                ? 'bg-[#0EA5E9] text-white'
                : 'bg-[#0D1D34] text-[#E2E8F0] panel-border hover:bg-[#132A48]'
            }`}
          >
            {editing ? 'Editing Keymap' : 'Edit Keymap'}
          </button>
        </div>
      </div>

      {/* Bypass Charging Mode — Honest OEM Hardware Detection */}
      <div className="rounded-xl bg-[#081322] p-5 panel-border space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-400 shrink-0">
              <BatteryCharging className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-semibold text-white">Bypass Charging Mode</h3>
                <span
                  className={`font-mono text-[10px] uppercase rounded px-1.5 py-0.5 ${
                    bypassStatus?.compatibility === 'supported'
                      ? 'text-emerald-300 bg-emerald-500/10 border border-emerald-500/25'
                      : bypassStatus?.compatibility === 'native-manual'
                        ? 'text-amber-300 bg-amber-500/10 border border-amber-500/25'
                        : 'text-slate-300 bg-white/5 border border-white/10'
                  }`}
                >
                  {bypassStatus?.compatibility === 'native-manual'
                    ? 'Native OEM Control Required'
                    : bypassStatus?.compatibility === 'supported'
                      ? 'Root/Driver Detected'
                      : bypassStatus?.connected
                        ? 'Unsupported over ADB'
                        : 'Awaiting USB Device'}
                </span>
              </div>
              <p className="text-xs text-[#94A3B8] mt-0.5">
                {bypassStatus?.summary ||
                  'Check connected Android device compatibility while keeping USB debugging and mirroring active.'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={bypassBusy}
              onClick={probeBypassCharging}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0D1D34] px-3 py-2 text-xs font-medium text-[#E2E8F0] panel-border hover:bg-[#132A48] disabled:opacity-50 whitespace-nowrap cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${bypassBusy ? 'animate-spin' : ''}`} />
              Check Device
            </button>
            <button
              type="button"
              disabled={bypassBusy}
              onClick={handleToggleBypass}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-medium text-white disabled:opacity-50 whitespace-nowrap cursor-pointer ${
                bypassDesiredOn
                  ? 'bg-emerald-600 hover:bg-emerald-500'
                  : 'bg-[#1E2940] hover:bg-[#273654] panel-border'
              }`}
            >
              <BatteryCharging className="h-3.5 w-3.5" />
              {bypassDesiredOn ? 'Bypass: ON' : 'Bypass: OFF'}
            </button>
          </div>
        </div>

        {(bypassStatus?.connected || bypassWarning) && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs pt-2 border-t border-white/8">
            <div className="rounded-lg bg-[#050B16] p-3 panel-border">
              <p className="text-[#64748B]">Device</p>
              <p className="mt-0.5 font-medium text-white truncate">
                {bypassStatus?.manufacturer
                  ? `${bypassStatus.manufacturer} ${bypassStatus.model || ''}`
                  : '—'}
              </p>
            </div>
            <div className="rounded-lg bg-[#050B16] p-3 panel-border">
              <p className="text-[#64748B]">Battery Level</p>
              <p className="mt-0.5 font-mono tabular-nums text-white">
                {bypassStatus?.batteryLevel !== null && bypassStatus?.batteryLevel !== undefined
                  ? `${bypassStatus.batteryLevel}%`
                  : '—'}
              </p>
            </div>
            <div className="rounded-lg bg-[#050B16] p-3 panel-border">
              <p className="text-[#64748B] flex items-center gap-1">
                <Thermometer className="h-3 w-3" /> Temp
              </p>
              <p className="mt-0.5 font-mono tabular-nums text-white">
                {bypassStatus?.batteryTempC !== null && bypassStatus?.batteryTempC !== undefined
                  ? `${bypassStatus.batteryTempC} °C`
                  : '—'}
              </p>
            </div>
            <div className="rounded-lg bg-[#050B16] p-3 panel-border">
              <p className="text-[#64748B]">USB Power</p>
              <p className="mt-0.5 font-mono text-white">
                {bypassStatus?.usbPowered === true
                  ? 'Connected'
                  : bypassStatus?.usbPowered === false
                    ? 'Not Powered'
                    : '—'}
              </p>
            </div>
          </div>
        )}

        {bypassWarning && (
          <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200 flex items-start gap-2">
            <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0 mt-0.5" />
            <span>{bypassWarning}</span>
          </div>
        )}

        {bypassStatus && bypassStatus.manualInstructions.length > 0 && (
          <div className="rounded-lg bg-[#050B16] p-4 panel-border text-xs space-y-1.5 text-[#CBD5E1]">
            <p className="font-semibold text-white">
              Device Instructions (Infinix GT 20 Pro / OEM Game Assistant)
            </p>
            {bypassStatus.manualInstructions.map((step, i) => (
              <p key={i} className="text-[#94A3B8]">
                {step}
              </p>
            ))}
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12 items-start">
        <div className="xl:col-span-9">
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
            onStopMirror={onStopMirror}
            onScreenshot={onScreenshot}
            onToggleRecord={onToggleRecord}
            onTogglePauseRecord={onTogglePauseRecord}
            onStageTap={onStageTap}
            onStageSwipe={onStageSwipe}
            showHud={false}
            desktopTouchEnabled={desktopTouchEnabled}
            onToggleDesktopTouch={onToggleDesktopTouch}
            phoneAudioActive={phoneAudioActive}
            onTogglePhoneAudio={onTogglePhoneAudio}
            onToggleFillScreen={() => onChangeQuality({ preserveAspectRatio: !quality.preserveAspectRatio })}
            gamingMode
            keyMappings={keyMappings}
            activeKeys={activeKeys}
            editingKeyMap={editing}
            onMoveKeyMap={handleMoveKey}
            onSelectKeyMap={setSelectedKeyId}
            selectedKeyId={selectedKeyId}
          />
        </div>

        {/* Keymap Editor Column */}
        <div className="xl:col-span-3 rounded-xl bg-[#081322] p-5 panel-border space-y-5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-white">Keyboard Bindings</h3>
            <button
              type="button"
              onClick={onResetKeyMappings}
              className="inline-flex items-center gap-1 text-xs text-[#94A3B8] hover:text-white"
            >
              <RotateCcw className="h-3 w-3" />
              Reset
            </button>
          </div>

          <form onSubmit={handleAddKey} className="grid grid-cols-3 gap-2">
            <input
              type="text"
              value={newKey}
              onChange={(e) => setNewKey(e.target.value)}
              placeholder="Key (e.g. F)"
              className="rounded-lg bg-[#060F1E] px-2.5 py-2 font-mono text-xs text-white placeholder-[#475569] panel-border"
            />
            <input
              type="text"
              value={newLabel}
              onChange={(e) => setNewLabel(e.target.value)}
              placeholder="Action label"
              className="col-span-2 rounded-lg bg-[#060F1E] px-2.5 py-2 text-xs text-white placeholder-[#475569] panel-border"
            />
            <button
              type="submit"
              className="col-span-3 inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#112540] px-3 py-2 text-xs font-medium text-white panel-border hover:bg-[#1E2940]"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Key Binding
            </button>
          </form>

          <div className="space-y-2 max-h-[280px] overflow-y-auto pr-1">
            {keyMappings.map((item) => (
              <div
                key={item.id}
                onClick={() => setSelectedKeyId(item.id)}
                className={`flex items-center justify-between gap-2 rounded-lg px-3 py-2 cursor-pointer transition-colors ${
                  selectedKeyId === item.id
                    ? 'bg-[#121D33] accent-focus-border'
                    : 'bg-[#0D1D34] panel-border hover:bg-[#182032]'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="font-mono text-xs font-medium text-[#5EEAD4] min-w-[38px]">
                    {item.key}
                  </span>
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-white truncate">{item.label}</p>
                    <p className="text-[11px] font-mono tabular-nums text-[#64748B]">
                      {item.xPercent}%, {item.yPercent}%
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onUpdateKeyMappings(keyMappings.filter((k) => k.id !== item.id));
                  }}
                  className="text-[#64748B] hover:text-[#F87171] p-1"
                  title="Remove binding"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>

          {selected && (
            <div className="pt-3 border-t border-white/8 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-[#94A3B8]">Selected: {selected.label}</span>
                <span className="font-mono tabular-nums text-white">{selected.key}</span>
              </div>
              <label className="block text-[#64748B]">
                Action mode
                <select
                  value={selected.actionType}
                  onChange={(e) =>
                    onUpdateKeyMappings(
                      keyMappings.map((k) =>
                        k.id === selected.id
                          ? { ...k, actionType: e.target.value as KeyMapBinding['actionType'] }
                          : k
                      )
                    )
                  }
                  className="mt-1 w-full rounded-lg bg-[#060F1E] px-2.5 py-1.5 text-xs text-white panel-border"
                >
                  <option value="tap">Single Tap</option>
                  <option value="hold">Press & Hold</option>
                  <option value="dpad">Directional Move</option>
                </select>
              </label>
            </div>
          )}

          <div className="pt-3 border-t border-white/8 space-y-2.5 text-xs">
            <label className="flex items-center justify-between gap-2 text-[#CBD5E1] cursor-pointer">
              <span>Disable non-essential animations</span>
              <input
                type="checkbox"
                checked={reduceAnimations}
                onChange={(e) => onToggleReduceAnimations(e.target.checked)}
                className="h-4 w-4 rounded accent-[#0D9488]"
              />
            </label>
            <label className="flex items-center justify-between gap-2 text-[#CBD5E1] cursor-pointer">
              <span>Automatic performance adjustment</span>
              <input
                type="checkbox"
                checked={quality.adaptiveBitrate}
                onChange={(e) => onChangeQuality({ adaptiveBitrate: e.target.checked })}
                className="h-4 w-4 rounded accent-[#0D9488]"
              />
            </label>
          </div>
        </div>
      </div>
    </div>
  );
};
