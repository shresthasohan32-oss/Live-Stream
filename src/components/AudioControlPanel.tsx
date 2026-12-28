import React, { useEffect, useState } from 'react';
import {
  Headphones,
  Mic,
  MicOff,
  RefreshCw,
  ShieldAlert,
  Radio,
  Volume2,
  CheckCircle2,
  AlertTriangle,
} from 'lucide-react';
import {
  AUDIO_BRIDGE_MODES,
  DEFAULT_AUDIO_BRIDGE_CONFIG,
  sharedAudioBridge,
  type AudioBridgeConfig,
  type AudioBridgeMode,
  type AudioBridgeSnapshot,
} from '../services/audioBridge';

interface AudioControlPanelProps {
  gameAudioVolume: number;
  onChangeGameAudioVolume: (vol: number) => void;
  phoneAudioActive: boolean;
  onTogglePhoneAudio: () => void;
  onOutputDeviceChange?: (deviceId: string) => void;
  onBridgeStats?: (stats: { latencyMs: number | null; status: string }) => void;
}

const BITRATE_OPTIONS = [32, 64, 96, 128];

export const AudioControlPanel: React.FC<AudioControlPanelProps> = ({
  gameAudioVolume,
  onChangeGameAudioVolume,
  phoneAudioActive,
  onTogglePhoneAudio,
  onOutputDeviceChange,
  onBridgeStats,
}) => {
  const [config, setConfig] = useState<AudioBridgeConfig>(() => {
    try {
      const raw = localStorage.getItem('em_audio_bridge_cfg');
      if (raw) {
        return {
          ...DEFAULT_AUDIO_BRIDGE_CONFIG,
          ...JSON.parse(raw),
          // Always keep local mic monitoring OFF on fresh load to prevent feedback howl
          monitoringEnabled: false,
        };
      }
    } catch {
      // ignore
    }
    return DEFAULT_AUDIO_BRIDGE_CONFIG;
  });

  const [snap, setSnap] = useState<AudioBridgeSnapshot>(() => sharedAudioBridge.getSnapshot());

  useEffect(() => {
    const unsub = sharedAudioBridge.subscribe((next) => {
      setSnap(next);
      onBridgeStats?.({ latencyMs: next.latencyMs, status: next.status });
    });
    void sharedAudioBridge.refreshDevices();
    return unsub;
  }, [onBridgeStats]);

  useEffect(() => {
    try {
      localStorage.setItem('em_audio_bridge_cfg', JSON.stringify(config));
    } catch {
      // ignore
    }
    sharedAudioBridge.updateConfig(config);
  }, [config]);

  const activeModeInfo =
    AUDIO_BRIDGE_MODES.find((m) => m.id === config.mode) || AUDIO_BRIDGE_MODES[0];

  const isRunning = snap.status === 'active' || snap.status === 'muted';

  const handleToggleBridge = async () => {
    if (isRunning) {
      sharedAudioBridge.stop();
    } else {
      await sharedAudioBridge.start(config);
    }
  };

  const handleSelectMode = (mode: AudioBridgeMode) => {
    setConfig((prev) => ({ ...prev, mode }));
  };

  return (
    <div className="rounded-xl bg-[#081322] p-5 panel-border space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-white flex items-center gap-2">
            <Mic className="h-4 w-4 text-[#38BDF8]" />
            PC Microphone &amp; Audio Bridge
          </h2>
          <p className="mt-0.5 text-[11px] text-[#64748B]">
            Use your PC mic and headphones with Android gaming — honest routing modes.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void handleToggleBridge()}
          className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium cursor-pointer whitespace-nowrap ${
            isRunning
              ? 'bg-emerald-600 text-white hover:bg-emerald-500'
              : 'bg-[#0EA5E9] text-white hover:bg-[#0284C7]'
          }`}
        >
          <Radio className="h-3.5 w-3.5" />
          {isRunning ? 'Stop Mic Bridge' : 'Start Mic Bridge'}
        </button>
      </div>

      {/* Live Status & Latency Strip */}
      <div className="grid grid-cols-3 gap-2 rounded-lg bg-[#060F1E] px-3 py-2 panel-border text-[11px]">
        <div>
          <span className="text-[#64748B]">Status</span>
          <p
            className={`font-medium capitalize ${
              snap.status === 'active'
                ? 'text-emerald-400'
                : snap.status === 'error'
                  ? 'text-rose-400'
                  : snap.status === 'muted'
                    ? 'text-amber-400'
                    : 'text-[#CBD5E1]'
            }`}
          >
            {snap.status}
          </p>
        </div>
        <div>
          <span className="text-[#64748B]">Audio Latency</span>
          <p className="font-mono tabular-nums text-white">
            {snap.latencyMs !== null ? `${snap.latencyMs.toFixed(1)} ms` : '—'}
          </p>
        </div>
        <div>
          <span className="text-[#64748B]">Opus Target</span>
          <p className="font-mono tabular-nums text-[#38BDF8]">{config.audioBitrateKbps} kbps</p>
        </div>
      </div>

      {snap.error && (
        <div className="flex items-start gap-2 rounded-lg bg-[#2A141A] px-3 py-2 text-[11px] text-[#FCA5A5] border border-rose-500/30">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
          <span>{snap.error}</span>
        </div>
      )}

      {/* Operating Modes A / B / C / D */}
      <div className="space-y-2">
        <span className="block text-[11px] font-medium text-[#94A3B8]">
          Operating Mode (Android Audio Isolation)
        </span>
        <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
          {AUDIO_BRIDGE_MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => handleSelectMode(m.id)}
              className={`rounded-lg px-2.5 py-2 text-left transition-colors cursor-pointer ${
                config.mode === m.id
                  ? 'bg-[#0D1D34] border border-[#0EA5E9]/70 text-white'
                  : 'bg-[#060F1E] panel-border text-[#94A3B8] hover:text-white'
              }`}
            >
              <div className="flex items-center justify-between gap-1">
                <span className="text-[11px] font-semibold truncate">{m.label.split('—')[0].trim()}</span>
                <span className="text-[9px] font-medium text-[#38BDF8] shrink-0">{m.badge}</span>
              </div>
              <p className="mt-0.5 text-[10px] text-[#CBD5E1] truncate">
                {m.label.split('—')[1]?.trim()}
              </p>
            </button>
          ))}
        </div>

        <div className="rounded-lg bg-[#060F1E] p-2.5 panel-border text-[11px] space-y-1">
          <div className="flex items-center gap-1.5 text-[#CBD5E1] font-medium">
            {activeModeInfo.requiresSpecialHardware ? (
              <ShieldAlert className="h-3.5 w-3.5 text-amber-400 shrink-0" />
            ) : (
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
            )}
            <span>{activeModeInfo.label}</span>
          </div>
          <p className="text-[#94A3B8] leading-snug">{activeModeInfo.summary}</p>
          <p className="text-amber-300/90 leading-snug">{activeModeInfo.limitation}</p>
        </div>
      </div>

      {/* Device Selectors + Reconnect */}
      <div className="space-y-2.5">
        <div>
          <div className="flex items-center justify-between mb-1">
            <label className="text-[11px] font-medium text-[#94A3B8]">PC Microphone Input</label>
            <button
              type="button"
              onClick={() => void sharedAudioBridge.refreshDevices()}
              className="inline-flex items-center gap-1 text-[10px] text-[#38BDF8] hover:underline cursor-pointer"
            >
              <RefreshCw className="h-2.5 w-2.5" />
              Refresh
            </button>
          </div>
          <div className="flex items-center gap-1.5">
            <select
              value={config.micDeviceId}
              onChange={(e) => setConfig((prev) => ({ ...prev, micDeviceId: e.target.value }))}
              className="flex-1 rounded-lg bg-[#060F1E] px-2.5 py-1.5 text-xs text-white panel-border focus:border-[#0EA5E9] focus:outline-none min-w-0"
            >
              <option value="">System Default Microphone</option>
              {snap.inputDevices.map((d) => (
                <option key={d.deviceId} value={d.deviceId}>
                  {d.label || `Microphone (${d.deviceId.slice(0, 6)})`}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => setConfig((prev) => ({ ...prev, muted: !prev.muted }))}
              title={config.muted ? 'Unmute microphone' : 'Mute microphone'}
              className={`rounded-lg p-1.5 cursor-pointer shrink-0 ${
                config.muted
                  ? 'bg-[#2A141A] text-[#FCA5A5] panel-border'
                  : 'bg-[#0D1D34] text-emerald-300 panel-border'
              }`}
            >
              {config.muted ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
            </button>
          </div>
          {/* Live Input Level Meter */}
          <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[#151B28]">
            <div
              style={{ width: `${Math.min(100, Math.round(snap.micLevel * 100))}%` }}
              className={`h-full transition-all duration-75 ${
                snap.micLevel > 0.85 ? 'bg-rose-500' : snap.micLevel > 0.5 ? 'bg-amber-400' : 'bg-emerald-400'
              }`}
            />
          </div>
        </div>

        <div>
          <label className="text-[11px] font-medium text-[#94A3B8] mb-1 flex items-center gap-1">
            <Headphones className="h-3 w-3 text-[#38BDF8]" />
            PC Headphone / Speaker Output
          </label>
          <select
            value={config.outputDeviceId}
            onChange={(e) => {
              const id = e.target.value;
              setConfig((prev) => ({ ...prev, outputDeviceId: id }));
              onOutputDeviceChange?.(id);
            }}
            className="w-full rounded-lg bg-[#060F1E] px-2.5 py-1.5 text-xs text-white panel-border focus:border-[#0EA5E9] focus:outline-none"
          >
            <option value="">System Default Headphones / Output</option>
            {snap.outputDevices.map((d) => (
              <option key={d.deviceId} value={d.deviceId}>
                {d.label || `Audio Output (${d.deviceId.slice(0, 6)})`}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Separate Volume Controls */}
      <div className="space-y-2.5 pt-2 border-t border-white/8 text-xs">
        <div>
          <div className="flex items-center justify-between mb-1">
            <button
              type="button"
              onClick={onTogglePhoneAudio}
              className="inline-flex items-center gap-1 text-[#CBD5E1] hover:text-white cursor-pointer"
            >
              <Volume2 className={`h-3.5 w-3.5 ${phoneAudioActive ? 'text-emerald-400' : 'text-[#64748B]'}`} />
              Android Game Audio
            </button>
            <span className="font-mono tabular-nums text-white">{Math.round(gameAudioVolume * 100)}%</span>
          </div>
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={gameAudioVolume}
            onChange={(e) => onChangeGameAudioVolume(Number(e.target.value))}
            className="w-full accent-[#0EA5E9]"
          />
        </div>

        <div>
          <div className="flex items-center justify-between mb-1">
            <span className="text-[#CBD5E1]">Voice Communication (Mic Gain)</span>
            <span className="font-mono tabular-nums text-white">{Math.round(config.voiceChatVolume * 100)}%</span>
          </div>
          <input
            type="range"
            min={0}
            max={1.5}
            step={0.01}
            value={config.voiceChatVolume}
            onChange={(e) => setConfig((prev) => ({ ...prev, voiceChatVolume: Number(e.target.value) }))}
            className="w-full accent-[#0D9488]"
          />
        </div>

        <div>
          <div className="flex items-center justify-between mb-1">
            <label className="flex items-center gap-2 cursor-pointer text-[#CBD5E1]">
              <input
                type="checkbox"
                checked={config.monitoringEnabled}
                onChange={(e) =>
                  setConfig((prev) => ({ ...prev, monitoringEnabled: e.target.checked }))
                }
                className="h-3.5 w-3.5 rounded accent-amber-400"
              />
              <span>Mic Monitoring (use headphones)</span>
            </label>
            <span className="font-mono tabular-nums text-[#94A3B8]">
              {config.monitoringEnabled ? `${Math.round(config.monitoringVolume * 100)}%` : 'OFF'}
            </span>
          </div>
          {config.monitoringEnabled && (
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={config.monitoringVolume}
              onChange={(e) => setConfig((prev) => ({ ...prev, monitoringVolume: Number(e.target.value) }))}
              className="w-full accent-amber-400"
            />
          )}
        </div>
      </div>

      {/* DSP Processing & Opus Bitrate */}
      <div className="space-y-2 pt-2 border-t border-white/8 text-[11px]">
        <div className="grid grid-cols-1 gap-1.5 text-[#CBD5E1]">
          {[
            { key: 'noiseSuppression', label: 'Noise suppression' },
            { key: 'echoCancellation', label: 'Echo cancellation' },
            { key: 'autoGainControl', label: 'Automatic gain control (AGC)' },
          ].map((opt) => (
            <label key={opt.key} className="flex items-center justify-between cursor-pointer">
              <span>{opt.label}</span>
              <input
                type="checkbox"
                checked={Boolean(config[opt.key as keyof AudioBridgeConfig])}
                onChange={(e) =>
                  setConfig((prev) => ({ ...prev, [opt.key]: e.target.checked }))
                }
                className="h-3.5 w-3.5 rounded accent-[#0EA5E9]"
              />
            </label>
          ))}
        </div>

        <div className="flex items-center justify-between pt-1">
          <span className="text-[#94A3B8]">Opus Audio Bitrate</span>
          <div className="flex gap-1">
            {BITRATE_OPTIONS.map((kbps) => (
              <button
                key={kbps}
                type="button"
                onClick={() => setConfig((prev) => ({ ...prev, audioBitrateKbps: kbps }))}
                className={`rounded px-1.5 py-0.5 font-mono text-[10px] cursor-pointer ${
                  config.audioBitrateKbps === kbps
                    ? 'bg-[#0EA5E9] text-white'
                    : 'bg-[#0D1D34] text-[#94A3B8] panel-border'
                }`}
              >
                {kbps}k
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
