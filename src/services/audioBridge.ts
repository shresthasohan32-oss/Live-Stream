/**
 * Dedicated Low-Latency PC Microphone -> Android Audio Bridge engine.
 *
 * Uses native browser/Electron Web Audio + MediaDevices APIs backed by WASAPI on Windows.
 * Explicitly honest about Android's audio isolation rules: third-party Android games
 * cannot have microphone audio forcibly injected by an ordinary unrooted app.
 */

export type AudioBridgeMode =
  | 'native-bridge'
  | 'bluetooth-hfp'
  | 'usb-audio'
  | 'companion-voice';

export interface AudioBridgeModeInfo {
  id: AudioBridgeMode;
  label: string;
  badge: string;
  worksOnStandardGames: boolean;
  requiresRoot: boolean;
  requiresSpecialHardware: boolean;
  summary: string;
  limitation: string;
}

export const AUDIO_BRIDGE_MODES: AudioBridgeModeInfo[] = [
  {
    id: 'companion-voice',
    label: 'Mode D — Companion Voice Chat',
    badge: 'Works Now · No Root',
    worksOnStandardGames: false,
    requiresRoot: false,
    requiresSpecialHardware: false,
    summary:
      'Full-duplex Opus voice communication between your PC microphone/headphones and the Android companion app while playing.',
    limitation:
      'Runs alongside your game as an independent voice channel; does not replace the in-game microphone inside third-party apps like PUBG/MLBB.',
  },
  {
    id: 'native-bridge',
    label: 'Mode A — Native Audio Bridge',
    badge: 'Compatible Apps Only',
    worksOnStandardGames: false,
    requiresRoot: false,
    requiresSpecialHardware: false,
    summary:
      'Streams Opus/PCM PC microphone audio to companion-compatible Android apps or custom AudioRecord receivers over USB/LAN.',
    limitation:
      'Android isolates microphone input per app; unrooted devices block injecting this bridge directly into closed third-party games.',
  },
  {
    id: 'bluetooth-hfp',
    label: 'Mode B — Bluetooth Headset (HFP)',
    badge: 'Requires BT Audio Stack',
    worksOnStandardGames: true,
    requiresRoot: false,
    requiresSpecialHardware: true,
    summary:
      'Routes your PC microphone and headphones to Android as a Bluetooth Hands-Free Profile (HFP) headset where supported by Windows BT drivers.',
    limitation:
      'Ordinary BLE/RFCOMM discovery is insufficient. Requires compatible Windows Bluetooth HFP Audio Gateway / A2DP sink support on your adapter.',
  },
  {
    id: 'usb-audio',
    label: 'Mode C — USB Audio Device',
    badge: 'Requires USB Audio HW',
    worksOnStandardGames: true,
    requiresRoot: false,
    requiresSpecialHardware: true,
    summary:
      'Uses an external USB Audio Class (UAC) microphone/headset interface or loopback USB sound card plugged into the phone via OTG.',
    limitation:
      'Requires physical USB audio hardware (PC line-out -> USB capture/TRRS adapter on phone) because standard Android phones do not expose a virtual USB mic from Windows alone.',
  },
];

export interface AudioBridgeConfig {
  mode: AudioBridgeMode;
  micDeviceId: string;
  outputDeviceId: string;
  muted: boolean;
  noiseSuppression: boolean;
  echoCancellation: boolean;
  autoGainControl: boolean;
  audioBitrateKbps: number;
  gameAudioVolume: number;
  voiceChatVolume: number;
  monitoringEnabled: boolean; // MUST default to false to prevent feedback loops
  monitoringVolume: number;
}

export const DEFAULT_AUDIO_BRIDGE_CONFIG: AudioBridgeConfig = {
  mode: 'companion-voice',
  micDeviceId: '',
  outputDeviceId: '',
  muted: false,
  noiseSuppression: true,
  echoCancellation: true,
  autoGainControl: true,
  audioBitrateKbps: 64,
  gameAudioVolume: 0.85,
  voiceChatVolume: 0.9,
  monitoringEnabled: false,
  monitoringVolume: 0.25,
};

export interface AudioBridgeSnapshot {
  status: 'idle' | 'starting' | 'active' | 'muted' | 'error';
  activeMode: AudioBridgeMode;
  micLevel: number;
  latencyMs: number | null;
  sampleRateHz: number | null;
  activeMicLabel: string | null;
  activeOutputLabel: string | null;
  error: string | null;
  inputDevices: MediaDeviceInfo[];
  outputDevices: MediaDeviceInfo[];
}

type SnapshotListener = (snap: AudioBridgeSnapshot) => void;

export class PcAudioBridgeController {
  private ctx: AudioContext | null = null;
  private micStream: MediaStream | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private gainNode: GainNode | null = null;
  private monitorGainNode: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private destNode: MediaStreamAudioDestinationNode | null = null;
  private meterTimer: number | null = null;
  private freqBuf: Uint8Array<ArrayBuffer> | null = null;
  private config: AudioBridgeConfig = { ...DEFAULT_AUDIO_BRIDGE_CONFIG };
  private listeners = new Set<SnapshotListener>();
  private deviceChangeBound: () => void;
  private snapshot: AudioBridgeSnapshot = {
    status: 'idle',
    activeMode: 'companion-voice',
    micLevel: 0,
    latencyMs: null,
    sampleRateHz: null,
    activeMicLabel: null,
    activeOutputLabel: null,
    error: null,
    inputDevices: [],
    outputDevices: [],
  };

  constructor() {
    this.deviceChangeBound = () => {
      void this.refreshDevices();
    };
    if (typeof navigator !== 'undefined' && navigator.mediaDevices?.addEventListener) {
      navigator.mediaDevices.addEventListener('devicechange', this.deviceChangeBound);
    }
  }

  subscribe(listener: SnapshotListener): () => void {
    this.listeners.add(listener);
    listener(this.snapshot);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getSnapshot(): AudioBridgeSnapshot {
    return this.snapshot;
  }

  getProcessedStream(): MediaStream | null {
    return this.destNode?.stream || null;
  }

  private emit(patch: Partial<AudioBridgeSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    for (const fn of this.listeners) {
      fn(this.snapshot);
    }
  }

  async refreshDevices(): Promise<void> {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) {
      this.emit({ inputDevices: [], outputDevices: [] });
      return;
    }
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const inputDevices = devices.filter((d) => d.kind === 'audioinput');
      const outputDevices = devices.filter((d) => d.kind === 'audiooutput');
      const micLabel = this.config.micDeviceId
        ? inputDevices.find((d) => d.deviceId === this.config.micDeviceId)?.label || null
        : inputDevices[0]?.label || null;
      const outLabel = this.config.outputDeviceId
        ? outputDevices.find((d) => d.deviceId === this.config.outputDeviceId)?.label || null
        : outputDevices[0]?.label || null;
      this.emit({
        inputDevices,
        outputDevices,
        activeMicLabel: micLabel || this.snapshot.activeMicLabel,
        activeOutputLabel: outLabel || this.snapshot.activeOutputLabel,
      });
    } catch {
      // ignore enumeration errors
    }
  }

  async start(nextConfig?: Partial<AudioBridgeConfig>): Promise<boolean> {
    if (nextConfig) {
      this.config = { ...this.config, ...nextConfig };
    }
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      this.emit({
        status: 'error',
        error: 'Microphone capture API is unavailable in this environment.',
      });
      return false;
    }

    this.stop();
    this.emit({ status: 'starting', activeMode: this.config.mode, error: null });

    try {
      const constraints: MediaStreamConstraints = {
        audio: {
          ...(this.config.micDeviceId ? { deviceId: { exact: this.config.micDeviceId } } : {}),
          noiseSuppression: this.config.noiseSuppression,
          echoCancellation: this.config.echoCancellation,
          autoGainControl: this.config.autoGainControl,
          channelCount: 1,
          sampleRate: 48000,
        },
        video: false,
      };
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      this.micStream = stream;

      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx({ latencyHint: 'interactive', sampleRate: 48000 });
      this.ctx = ctx;

      const source = ctx.createMediaStreamSource(stream);
      const gain = ctx.createGain();
      gain.gain.value = this.config.muted ? 0 : this.config.voiceChatVolume;

      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.55;

      const dest = ctx.createMediaStreamDestination();

      // Local monitoring stays OFF by default to eliminate speaker/headphone feedback loops
      const monitorGain = ctx.createGain();
      monitorGain.gain.value =
        this.config.monitoringEnabled && !this.config.muted ? this.config.monitoringVolume : 0;

      source.connect(gain);
      gain.connect(analyser);
      gain.connect(dest);
      gain.connect(monitorGain);
      monitorGain.connect(ctx.destination);

      this.sourceNode = source;
      this.gainNode = gain;
      this.analyser = analyser;
      this.destNode = dest;
      this.monitorGainNode = monitorGain;
      this.freqBuf = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));

      // Apply selected headphone sink if supported
      const sinkCtx = ctx as AudioContext & { setSinkId?: (id: string) => Promise<void> };
      if (this.config.outputDeviceId && typeof sinkCtx.setSinkId === 'function') {
        sinkCtx.setSinkId(this.config.outputDeviceId).catch(() => {});
      }

      const track = stream.getAudioTracks()[0];
      const baseMs = typeof ctx.baseLatency === 'number' ? ctx.baseLatency * 1000 : 0;
      const outMs =
        typeof (ctx as AudioContext & { outputLatency?: number }).outputLatency === 'number'
          ? ((ctx as AudioContext & { outputLatency?: number }).outputLatency || 0) * 1000
          : 0;
      const totalLatencyMs = baseMs + outMs > 0 ? Math.round((baseMs + outMs) * 10) / 10 : null;

      await this.refreshDevices();
      this.emit({
        status: this.config.muted ? 'muted' : 'active',
        activeMode: this.config.mode,
        activeMicLabel: track?.label || 'Default Microphone',
        latencyMs: totalLatencyMs,
        sampleRateHz: ctx.sampleRate,
        error: null,
      });

      this.meterTimer = window.setInterval(() => {
        if (!this.analyser || !this.freqBuf) return;
        this.analyser.getByteFrequencyData(this.freqBuf);
        let sum = 0;
        for (let i = 0; i < this.freqBuf.length; i++) sum += this.freqBuf[i];
        const level = this.config.muted ? 0 : Math.min(1, sum / (this.freqBuf.length * 115));
        if (Math.abs(level - this.snapshot.micLevel) >= 0.025 || (level === 0 && this.snapshot.micLevel !== 0)) {
          this.emit({ micLevel: level });
        }
      }, 100);

      return true;
    } catch (err) {
      const msg =
        err instanceof DOMException && err.name === 'NotAllowedError'
          ? 'Microphone permission was denied. Allow microphone access in your OS/browser settings.'
          : err instanceof Error
            ? err.message
            : 'Unable to start PC microphone capture.';
      this.stop();
      this.emit({ status: 'error', error: msg });
      return false;
    }
  }

  updateConfig(patch: Partial<AudioBridgeConfig>): void {
    const prev = this.config;
    this.config = { ...this.config, ...patch };
    if (this.gainNode) {
      this.gainNode.gain.value = this.config.muted ? 0 : this.config.voiceChatVolume;
    }
    if (this.monitorGainNode) {
      this.monitorGainNode.gain.value =
        this.config.monitoringEnabled && !this.config.muted ? this.config.monitoringVolume : 0;
    }
    if (this.micStream) {
      this.micStream.getAudioTracks().forEach((t) => {
        t.enabled = !this.config.muted;
      });
    }
    if (this.ctx && patch.outputDeviceId !== undefined) {
      const sinkCtx = this.ctx as AudioContext & { setSinkId?: (id: string) => Promise<void> };
      if (typeof sinkCtx.setSinkId === 'function') {
        sinkCtx.setSinkId(this.config.outputDeviceId || '').catch(() => {});
      }
    }
    const status =
      this.snapshot.status === 'active' || this.snapshot.status === 'muted'
        ? this.config.muted
          ? 'muted'
          : 'active'
        : this.snapshot.status;
    this.emit({ status, activeMode: this.config.mode });

    // Restart capture only when input device or DSP constraints actually change while active
    const needsRestart =
      (this.snapshot.status === 'active' || this.snapshot.status === 'muted') &&
      (prev.micDeviceId !== this.config.micDeviceId ||
        prev.noiseSuppression !== this.config.noiseSuppression ||
        prev.echoCancellation !== this.config.echoCancellation ||
        prev.autoGainControl !== this.config.autoGainControl);
    if (needsRestart) {
      void this.start();
    }
  }

  stop(): void {
    if (this.meterTimer !== null) {
      window.clearInterval(this.meterTimer);
      this.meterTimer = null;
    }
    if (this.micStream) {
      this.micStream.getTracks().forEach((t) => t.stop());
      this.micStream = null;
    }
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
    this.sourceNode = null;
    this.gainNode = null;
    this.monitorGainNode = null;
    this.analyser = null;
    this.destNode = null;
    this.freqBuf = null;
    this.emit({
      status: 'idle',
      micLevel: 0,
      latencyMs: null,
      sampleRateHz: null,
    });
  }

  dispose(): void {
    this.stop();
    if (typeof navigator !== 'undefined' && navigator.mediaDevices?.removeEventListener) {
      navigator.mediaDevices.removeEventListener('devicechange', this.deviceChangeBound);
    }
    this.listeners.clear();
  }
}

export const sharedAudioBridge = new PcAudioBridgeController();
