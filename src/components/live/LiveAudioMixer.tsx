import React, { useEffect, useRef, useState } from 'react';
import { Headphones, Mic, MicOff, Volume2, VolumeX } from 'lucide-react';
import type { AudioSourceKind, MixerChannelState } from '../../types';

export const DEFAULT_MIXER_CHANNELS: MixerChannelState[] = [
  {
    id: 'android',
    label: 'Android Phone Audio',
    volume: 0.9,
    muted: false,
    monitoring: true,
    noiseSuppression: false,
    noiseGate: false,
    echoCancellation: false,
    delayMs: 0,
    deviceId: '',
  },
  {
    id: 'pc-mic',
    label: 'PC Microphone',
    volume: 0.85,
    muted: false,
    monitoring: false,
    noiseSuppression: true,
    noiseGate: true,
    echoCancellation: true,
    delayMs: 0,
    deviceId: '',
  },
  {
    id: 'usb-mic',
    label: 'USB Microphone',
    volume: 0.8,
    muted: true,
    monitoring: false,
    noiseSuppression: true,
    noiseGate: true,
    echoCancellation: false,
    delayMs: 0,
    deviceId: '',
  },
  {
    id: 'webcam-mic',
    label: 'Webcam Microphone',
    volume: 0.6,
    muted: true,
    monitoring: false,
    noiseSuppression: true,
    noiseGate: false,
    echoCancellation: true,
    delayMs: 0,
    deviceId: '',
  },
  {
    id: 'desktop',
    label: 'Desktop Audio',
    volume: 0.75,
    muted: false,
    monitoring: false,
    noiseSuppression: false,
    noiseGate: false,
    echoCancellation: false,
    delayMs: 0,
    deviceId: '',
  },
];

interface LiveAudioMixerProps {
  channels: MixerChannelState[];
  streamAudioLevel: number;
  onChangeChannels: (next: MixerChannelState[]) => void;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

export const LiveAudioMixer: React.FC<LiveAudioMixerProps> = ({
  channels,
  streamAudioLevel,
  onChangeChannels,
  onNotify,
}) => {
  const [inputDevices, setInputDevices] = useState<MediaDeviceInfo[]>([]);
  const [activeMicId, setActiveMicId] = useState<AudioSourceKind | null>(null);
  const [micLevel, setMicLevel] = useState(0);
  const micStreamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number>(0);

  useEffect(() => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    navigator.mediaDevices
      .enumerateDevices()
      .then((list) => setInputDevices(list.filter((d) => d.kind === 'audioinput')))
      .catch(() => {});
    return () => {
      cancelAnimationFrame(rafRef.current);
      micStreamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  const updateChannel = (id: AudioSourceKind, patch: Partial<MixerChannelState>) => {
    onChangeChannels(channels.map((ch) => (ch.id === id ? { ...ch, ...patch } : ch)));
  };

  const toggleMicPreview = async (ch: MixerChannelState) => {
    if (activeMicId === ch.id) {
      cancelAnimationFrame(rafRef.current);
      micStreamRef.current?.getTracks().forEach((t) => t.stop());
      micStreamRef.current = null;
      setActiveMicId(null);
      setMicLevel(0);
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      onNotify('Microphone API unavailable in this browser.', 'error');
      return;
    }
    try {
      micStreamRef.current?.getTracks().forEach((t) => t.stop());
      const s = await navigator.mediaDevices.getUserMedia({
        audio: {
          deviceId: ch.deviceId ? { exact: ch.deviceId } : undefined,
          noiseSuppression: ch.noiseSuppression,
          echoCancellation: ch.echoCancellation,
        },
      });
      micStreamRef.current = s;
      setActiveMicId(ch.id);

      const ctx = new AudioContext();
      const src = ctx.createMediaStreamSource(s);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      src.connect(analyser);
      const data = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));

      const loop = () => {
        analyser.getByteFrequencyData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i++) sum += data[i];
        setMicLevel(Math.min(1, sum / (data.length * 130)));
        rafRef.current = requestAnimationFrame(loop);
      };
      rafRef.current = requestAnimationFrame(loop);
      onNotify(`Testing live signal for ${ch.label}.`, 'success');
    } catch {
      onNotify('Microphone permission denied.', 'error');
    }
  };

  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
      {channels.map((ch) => {
        const isMic = ch.id === 'pc-mic' || ch.id === 'usb-mic' || ch.id === 'webcam-mic';
        const level =
          ch.muted
            ? 0
            : ch.id === 'android' || ch.id === 'desktop'
              ? streamAudioLevel * ch.volume
              : activeMicId === ch.id
                ? micLevel * ch.volume
                : 0;

        return (
          <div key={ch.id} className="rounded-xl bg-[#081322] p-5 panel-border space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-white">{ch.label}</h3>
                <p className="text-[11px] font-mono tabular-nums text-[#64748B]">
                  {ch.muted ? 'Muted' : `${Math.round(ch.volume * 100)}% gain`} · {ch.delayMs} ms delay
                </p>
              </div>
              <button
                type="button"
                onClick={() => updateChannel(ch.id, { muted: !ch.muted })}
                className={`rounded-lg p-2 ${
                  ch.muted
                    ? 'bg-[#2A141A] text-[#FCA5A5]'
                    : 'bg-[#0D1D34] text-[#E2E8F0] panel-border'
                }`}
                title={ch.muted ? 'Unmute' : 'Mute'}
              >
                {ch.muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
              </button>
            </div>

            {/* Live level meter */}
            <div className="h-2 w-full overflow-hidden rounded-full bg-[#060F1E] panel-border">
              <div
                style={{ width: `${Math.min(100, Math.round(level * 100))}%` }}
                className={`h-full transition-transform duration-75 ${
                  level > 0.85 ? 'bg-[#DC2626]' : level > 0.65 ? 'bg-[#D97706]' : 'bg-[#0EA5E9]'
                }`}
              />
            </div>

            <div>
              <label className="flex items-center justify-between text-xs text-[#94A3B8] mb-1">
                <span>Volume</span>
                <span className="font-mono tabular-nums text-white">{Math.round(ch.volume * 100)}%</span>
              </label>
              <input
                type="range"
                min={0}
                max={1.25}
                step={0.01}
                value={ch.volume}
                onChange={(e) => updateChannel(ch.id, { volume: Number(e.target.value), muted: false })}
                className="w-full accent-[#0EA5E9]"
              />
            </div>

            <div>
              <label className="flex items-center justify-between text-xs text-[#94A3B8] mb-1">
                <span>Sync Delay</span>
                <span className="font-mono tabular-nums text-white">{ch.delayMs} ms</span>
              </label>
              <input
                type="range"
                min={-300}
                max={300}
                step={10}
                value={ch.delayMs}
                onChange={(e) => updateChannel(ch.id, { delayMs: Number(e.target.value) })}
                className="w-full accent-[#0D9488]"
              />
            </div>

            {isMic && (
              <div className="space-y-2">
                <select
                  value={ch.deviceId}
                  onChange={(e) => updateChannel(ch.id, { deviceId: e.target.value })}
                  className="w-full rounded-lg bg-[#060F1E] px-2.5 py-1.5 text-xs text-white panel-border"
                >
                  <option value="">Default Input Device</option>
                  {inputDevices.map((d) => (
                    <option key={d.deviceId} value={d.deviceId}>
                      {d.label || `Mic ${d.deviceId.slice(0, 6)}`}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => toggleMicPreview(ch)}
                  className={`w-full inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium ${
                    activeMicId === ch.id
                      ? 'bg-[#0D9488] text-white'
                      : 'bg-[#112540] text-[#E2E8F0] panel-border hover:bg-[#1E2940]'
                  }`}
                >
                  {activeMicId === ch.id ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
                  {activeMicId === ch.id ? 'Stop Mic Meter' : 'Test Mic Input'}
                </button>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2 pt-2 border-t border-white/8 text-[11px] text-[#CBD5E1]">
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={ch.monitoring}
                  onChange={(e) => updateChannel(ch.id, { monitoring: e.target.checked })}
                  className="h-3.5 w-3.5 rounded accent-[#0EA5E9]"
                />
                <Headphones className="h-3 w-3 text-[#64748B]" />
                Monitor
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={ch.noiseSuppression}
                  onChange={(e) => updateChannel(ch.id, { noiseSuppression: e.target.checked })}
                  className="h-3.5 w-3.5 rounded accent-[#0EA5E9]"
                />
                Noise supp.
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={ch.noiseGate}
                  onChange={(e) => updateChannel(ch.id, { noiseGate: e.target.checked })}
                  className="h-3.5 w-3.5 rounded accent-[#0EA5E9]"
                />
                Noise gate
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={ch.echoCancellation}
                  onChange={(e) => updateChannel(ch.id, { echoCancellation: e.target.checked })}
                  className="h-3.5 w-3.5 rounded accent-[#0EA5E9]"
                />
                Echo cancel
              </label>
            </div>
          </div>
        );
      })}
    </div>
  );
};
