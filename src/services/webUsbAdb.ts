import { Adb, AdbDaemonTransport } from '@yume-chan/adb';
import AdbWebCredentialStore from '@yume-chan/adb-credential-web';
import { AdbDaemonWebUsbDeviceManager } from '@yume-chan/adb-daemon-webusb';

import type { PipelineLogEntry } from '../types';

export interface WebUsbDeviceDetails {
  adb: Adb;
  serial: string;
  name: string;
  model: string;
  manufacturer: string;
  androidVersion: string;
  resolution: string;
  batteryLevel: number | null;
  wifiIp: string | null;
  connectedAt: string;
}

export interface WebUsbLiveStats {
  measuredBitrateMbps: number;
  decodeQueueSize: number;
  decodeTimeMs: number | null;
  captureFps: number;
  receivedFps: number;
  displayedFps: number;
  droppedFrames: number;
  pipelineDelayMs: number | null;
  pipelineLogs: PipelineLogEntry[];
  codec: string;
  decoderMode: 'hardware' | 'software' | 'unknown';
  transportMode: 'webusb' | 'frame-fallback';
}

export interface WebUsbMirrorHandle {
  stream: MediaStream;
  width: number;
  height: number;
  mode: 'h264-webusb' | 'frame-fallback';
  reconfigure: (patch: { maxSize?: number; bitrateMbps?: number; targetFps?: number }) => boolean;
  stop: () => void;
}

export interface WebUsbMirrorOptions {
  targetFps?: number;
  maxSize?: number;
  bitrateMbps?: number;
  hardwareAcceleration?: boolean;
  onMetaChange?: (meta: { videoWidth: number; videoHeight: number }) => void;
  onStats?: (stats: WebUsbLiveStats) => void;
  onWarning?: (message: string) => void;
  onError?: (message: string) => void;
}

export class WebUsbPolicyError extends Error {
  readonly blockedByPolicy = true;
  constructor(message: string) {
    super(message);
    this.name = 'WebUsbPolicyError';
  }
}

export interface WebUsbAvailability {
  supported: boolean;
  policyBlocked: boolean;
  inIframe: boolean;
}

export async function probeWebUsbAvailability(): Promise<WebUsbAvailability> {
  const inIframe = (() => {
    try {
      return window.self !== window.top;
    } catch {
      return true;
    }
  })();

  const manager = AdbDaemonWebUsbDeviceManager.BROWSER;
  const nav = navigator as Navigator & {
    usb?: { getDevices?: () => Promise<unknown[]> };
  };
  if (!manager || !nav.usb) {
    return { supported: false, policyBlocked: false, inIframe };
  }

  try {
    const doc = document as Document & {
      permissionsPolicy?: { allowsFeature?: (feature: string) => boolean };
      featurePolicy?: { allowsFeature?: (feature: string) => boolean };
    };
    const policy = doc.permissionsPolicy || doc.featurePolicy;
    if (policy?.allowsFeature && !policy.allowsFeature('usb')) {
      return { supported: true, policyBlocked: true, inIframe };
    }
  } catch {
    // ignore
  }

  if (typeof nav.usb.getDevices === 'function') {
    try {
      await nav.usb.getDevices();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (
        (err instanceof DOMException && err.name === 'SecurityError') ||
        /permissions policy|disallowed/i.test(msg)
      ) {
        return { supported: true, policyBlocked: true, inIframe };
      }
    }
  }

  return { supported: true, policyBlocked: false, inIframe };
}

const credentialStore = new AdbWebCredentialStore('Exclusive Mirror Pro');

const KEY_CODE_MAP: Record<string, number> = {
  HOME: 3,
  BACK: 4,
  CALL: 5,
  ENDCALL: 6,
  DPAD_UP: 19,
  DPAD_DOWN: 20,
  DPAD_LEFT: 21,
  DPAD_RIGHT: 22,
  DPAD_CENTER: 23,
  VOLUME_UP: 24,
  VOLUME_DOWN: 25,
  POWER: 26,
  CAMERA: 27,
  CLEAR: 28,
  ENTER: 66,
  DEL: 67,
  MENU: 82,
  SEARCH: 84,
  MEDIA_PLAY_PAUSE: 85,
  MUTE: 91,
  RECENTS: 187,
  APP_SWITCH: 187,
  WAKE: 224,
  SLEEP: 223,
};

declare class MediaStreamTrackGenerator extends MediaStreamTrack {
  constructor(init: { kind: 'video' | 'audio' });
  readonly writable: WritableStream<VideoFrame>;
}

function align16(n: number): number {
  return Math.max(240, Math.round(n / 16) * 16);
}

function computeAlignedSize(maxSize: number, w: number, h: number): string {
  const aspectW = Math.max(1, w || 1080);
  const aspectH = Math.max(1, h || 2400);
  const nativeLong = Math.max(aspectW, aspectH);
  const cappedLong = Math.min(nativeLong, Math.max(368, Math.min(3840, Math.round(maxSize))));
  if (aspectH >= aspectW) {
    const outH = align16(cappedLong);
    const outW = align16((outH * aspectW) / aspectH);
    return `${outW}x${outH}`;
  }
  const outW = align16(cappedLong);
  const outH = align16((outW * aspectH) / aspectW);
  return `${outW}x${outH}`;
}

function findStartCode(buf: Uint8Array, from: number, end: number): { index: number; length: number } | null {
  const limit = end - 3;
  for (let i = from; i < limit; i++) {
    if (buf[i] === 0 && buf[i + 1] === 0) {
      if (buf[i + 2] === 1) return { index: i, length: 3 };
      if (i + 3 < end && buf[i + 2] === 0 && buf[i + 3] === 1) return { index: i, length: 4 };
    }
  }
  return null;
}

/**
 * Reusable growing byte buffer eliminating O(n^2) reallocations during live H.264 streaming.
 */
class StreamByteBuffer {
  private buf: Uint8Array<ArrayBuffer>;
  private writeOffset = 0;

  constructor(initialSize = 512 * 1024) {
    this.buf = new Uint8Array(new ArrayBuffer(initialSize));
  }

  get length(): number {
    return this.writeOffset;
  }

  get data(): Uint8Array<ArrayBuffer> {
    return this.buf;
  }

  append(chunk: Uint8Array): void {
    const needed = this.writeOffset + chunk.byteLength;
    if (needed > this.buf.byteLength) {
      let nextCap = this.buf.byteLength * 2;
      while (nextCap < needed) nextCap *= 2;
      if (nextCap > 12 * 1024 * 1024) {
        // Guard against runaway memory if stream lacks start codes
        this.writeOffset = 0;
        nextCap = Math.max(512 * 1024, chunk.byteLength * 2);
      }
      const next = new Uint8Array(new ArrayBuffer(nextCap));
      next.set(this.buf.subarray(0, this.writeOffset), 0);
      this.buf = next;
    }
    this.buf.set(chunk, this.writeOffset);
    this.writeOffset += chunk.byteLength;
  }

  consume(count: number): void {
    if (count <= 0) return;
    if (count >= this.writeOffset) {
      this.writeOffset = 0;
      return;
    }
    this.buf.copyWithin(0, count, this.writeOffset);
    this.writeOffset -= count;
  }

  clear(): void {
    this.writeOffset = 0;
  }
}

function sanitizeTextForAdb(raw: string): string {
  return raw
    .replace(/\\/g, '\\\\')
    .replace(/(["'$`!&|;<>()~*?[\]{}])/g, '\\$1')
    .replace(/\s+/g, '%s');
}

async function safeGetProp(adb: Adb, key: string): Promise<string> {
  try {
    const val = await adb.getProp(key);
    return val.trim();
  } catch {
    return '';
  }
}

async function readWifiIp(adb: Adb): Promise<string | null> {
  try {
    const route = await adb.subprocess.noneProtocol.spawnWaitText('ip route');
    const srcMatch = route.match(/\bsrc\s+(\d{1,3}(?:\.\d{1,3}){3})\b/);
    if (srcMatch?.[1]) return srcMatch[1];
  } catch {
    // ignore
  }
  try {
    const wlan = await adb.subprocess.noneProtocol.spawnWaitText('ip -f inet addr show wlan0');
    const inetMatch = wlan.match(/\binet\s+(\d{1,3}(?:\.\d{1,3}){3})/);
    if (inetMatch?.[1]) return inetMatch[1];
  } catch {
    // ignore
  }
  return null;
}

export async function connectWebUsbAdb(): Promise<WebUsbDeviceDetails | null> {
  const manager = AdbDaemonWebUsbDeviceManager.BROWSER;
  if (!manager) {
    throw new Error(
      'WebUSB requires Chrome, Edge, Opera, or Brave (or the Standalone Desktop App).'
    );
  }

  let selected;
  try {
    selected = await manager.requestDevice();
  } catch (err) {
    if (err instanceof DOMException && err.name === 'NotFoundError') {
      return null;
    }
    const msg = err instanceof Error ? err.message : String(err);
    if (
      (err instanceof DOMException && err.name === 'SecurityError') ||
      /permissions policy|disallowed/i.test(msg)
    ) {
      throw new WebUsbPolicyError(
        'USB access is blocked inside this embedded preview iframe by Permissions-Policy. Open the Standalone Window or launch the Desktop App to use direct USB Debugging.'
      );
    }
    throw err;
  }
  if (!selected) return null;

  let connection;
  try {
    connection = await selected.connect();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/claim|busy|in use|access|interface/i.test(msg)) {
      throw new Error(
        'Your phone USB debugging interface is currently busy in another app. Unplug & replug the USB cable or close other ADB apps, then retry.'
      );
    }
    throw new Error(`USB connection failed: ${msg}`);
  }

  let transport: AdbDaemonTransport;
  try {
    transport = await AdbDaemonTransport.authenticate({
      serial: selected.serial,
      connection,
      credentialStore,
    });
  } catch (err) {
    try {
      await connection.writable.close();
    } catch {
      // ignore
    }
    const msg = err instanceof Error ? err.message : String(err);
    if (/timeout|unauthorized|denied|reject/i.test(msg)) {
      throw new Error(
        'Tap "Allow USB debugging" on your phone screen (check "Always allow"), then click Connect again.'
      );
    }
    throw new Error(`USB ADB handshake failed: ${msg}`);
  }

  const adb = new Adb(transport);

  const [modelRaw, mfgRaw, androidVerRaw, wmSizeOut, batteryOut, wifiIp] =
    await Promise.all([
      safeGetProp(adb, 'ro.product.model'),
      safeGetProp(adb, 'ro.product.manufacturer'),
      safeGetProp(adb, 'ro.build.version.release'),
      adb.subprocess.noneProtocol.spawnWaitText('wm size').catch(() => ''),
      adb.subprocess.noneProtocol.spawnWaitText('dumpsys battery').catch(() => ''),
      readWifiIp(adb),
    ]);

  const manufacturer = mfgRaw || selected.raw.manufacturerName || 'Android';
  const model = modelRaw || selected.raw.productName || selected.name || 'Android Phone';
  const name =
    manufacturer && !model.toLowerCase().includes(manufacturer.toLowerCase())
      ? `${manufacturer} ${model}`
      : model;
  const androidVersion = androidVerRaw ? `Android ${androidVerRaw}` : 'Android';
  const sizeMatch = wmSizeOut.match(/(\d+x\d+)/);
  const resolution = sizeMatch?.[1] || 'Auto';
  const levelMatch = batteryOut.match(/level:\s*(\d+)/i);
  const batteryLevel = levelMatch ? Number(levelMatch[1]) : null;

  return {
    adb,
    serial: selected.serial || adb.serial,
    name,
    model,
    manufacturer,
    androidVersion,
    resolution,
    batteryLevel,
    wifiIp,
    connectedAt: new Date().toISOString(),
  };
}

export async function sendWebUsbInput(
  adb: Adb,
  payload: Record<string, unknown>
): Promise<void> {
  const type = String(payload.type || '');
  if (type === 'keyevent') {
    const rawKey = String(payload.key || '').trim().toUpperCase();
    const numeric = /^\d+$/.test(rawKey) ? Number(rawKey) : KEY_CODE_MAP[rawKey];
    if (!numeric) {
      throw new Error(`Unsupported key event: ${rawKey}`);
    }
    await adb.subprocess.noneProtocol.spawnWaitText(`input keyevent ${numeric}`);
    return;
  }

  if (type === 'tap') {
    const x = Math.max(0, Math.round(Number(payload.x) || 0));
    const y = Math.max(0, Math.round(Number(payload.y) || 0));
    await adb.subprocess.noneProtocol.spawnWaitText(`input tap ${x} ${y}`);
    return;
  }

  if (type === 'swipe') {
    const x1 = Math.max(0, Math.round(Number(payload.x1) || 0));
    const y1 = Math.max(0, Math.round(Number(payload.y1) || 0));
    const x2 = Math.max(0, Math.round(Number(payload.x2) || 0));
    const y2 = Math.max(0, Math.round(Number(payload.y2) || 0));
    const duration = Math.max(50, Math.min(2000, Math.round(Number(payload.duration) || 240)));
    await adb.subprocess.noneProtocol.spawnWaitText(
      `input swipe ${x1} ${y1} ${x2} ${y2} ${duration}`
    );
    return;
  }

  if (type === 'text') {
    const text = String(payload.text || '').slice(0, 180);
    if (!text) return;
    const escaped = sanitizeTextForAdb(text);
    await adb.subprocess.noneProtocol.spawnWaitText(`input text ${escaped}`);
    return;
  }

  throw new Error('Unsupported ADB input command');
}

export async function captureWebUsbScreenshot(adb: Adb): Promise<Blob> {
  const bytes = await adb.subprocess.noneProtocol.spawnWait(['screencap', '-p']);
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new Blob([copy], { type: 'image/png' });
}

export async function enableWebUsbWirelessAdb(
  adb: Adb,
  port = 5555
): Promise<{ message: string; endpoint: string | null }> {
  const message = await adb.tcpip.setPort(port);
  const wifiIp = await readWifiIp(adb);
  return {
    message: message.trim() || `Wireless ADB enabled on port ${port}`,
    endpoint: wifiIp ? `${wifiIp}:${port}` : null,
  };
}

/**
 * Primary high-speed WebUSB H.264 stream using Android's hardware MediaCodec
 * (`screenrecord --output-format=h264`) decoded via WebCodecs (`VideoDecoder`)
 * with zero-copy MediaStreamTrackGenerator rendering and live byte-rate metering.
 * Eliminates the legacy 2 FPS `adb.framebuffer()` 10 MB/frame raw RGBA bottleneck.
 */
async function startWebUsbH264Stream(
  adb: Adb,
  options: WebUsbMirrorOptions
): Promise<WebUsbMirrorHandle> {
  if (typeof VideoDecoder === 'undefined' || typeof EncodedVideoChunk === 'undefined') {
    throw new Error('H264_UNAVAILABLE');
  }

  // Probe actual panel resolution quickly so we align to 16px and never upscale
  let nativeW = 1080;
  let nativeH = 2400;
  try {
    const wm = await adb.subprocess.noneProtocol.spawnWaitText('wm size');
    const matches = [...wm.matchAll(/(\d{3,5})x(\d{3,5})/g)];
    const last = matches[matches.length - 1];
    if (last) {
      nativeW = Number(last[1]) || nativeW;
      nativeH = Number(last[2]) || nativeH;
    }
  } catch {
    // keep safe defaults
  }

  let currentMaxSize = Math.max(368, Math.min(3840, Math.round(options.maxSize || 1600)));
  let currentBitrateMbps = Math.max(1, Math.min(80, Math.round(options.bitrateMbps || 12)));
  const preferHw = options.hardwareAcceleration !== false;

  let stream: MediaStream;
  let trackWriter: WritableStreamDefaultWriter<VideoFrame> | null = null;
  let canvas: HTMLCanvasElement | null = null;
  let ctx: CanvasRenderingContext2D | null = null;
  let manualTrack: (MediaStreamTrack & { requestFrame?: () => void }) | undefined;
  let canRequestFrame = false;

  if (typeof MediaStreamTrackGenerator === 'function') {
    const genTrack = new MediaStreamTrackGenerator({ kind: 'video' });
    trackWriter = genTrack.writable.getWriter();
    stream = new MediaStream([genTrack]);
  } else {
    canvas = document.createElement('canvas');
    ctx = canvas.getContext('2d', { alpha: false, desynchronized: true });
    if (!ctx) throw new Error('H264_UNAVAILABLE');
    const manualStream = canvas.captureStream(0);
    manualTrack = manualStream.getVideoTracks()[0] as
      | (MediaStreamTrack & { requestFrame?: () => void })
      | undefined;
    canRequestFrame = Boolean(manualTrack && typeof manualTrack.requestFrame === 'function');
    if (canRequestFrame) {
      stream = manualStream;
    } else {
      manualStream.getTracks().forEach((t) => t.stop());
      stream = canvas.captureStream(Math.max(30, Math.min(120, options.targetFps || 60)));
    }
  }

  let stopped = false;
  let activeProc: { kill: () => unknown } | null = null;
  let readerRef: { read: () => Promise<{ done: boolean; value?: Uint8Array }>; cancel: () => Promise<unknown> } | null = null;
  let spsNal: Uint8Array | null = null;
  let ppsNal: Uint8Array | null = null;
  let configuredCodec: string | null = null;
  let decoderMode: 'hardware' | 'software' | 'unknown' = 'unknown';
  let configuring = false;
  let awaitingKeyframe = true;
  let videoWidth = 0;
  let videoHeight = 0;
  let firstFrameResolved = false;
  let bytesWindow = 0;
  let captureCountWindow = 0;
  let receivedCountWindow = 0;
  let displayedCountWindow = 0;
  let droppedTotal = 0;
  let lastStatsTickAt = performance.now();
  let lastDecodedOutputAt = 0;
  let lastPacketArrivalAt = 0;
  let lastResyncAt = 0;
  let lastEventNote: string | undefined;
  const pipelineLogs: PipelineLogEntry[] = [];
  let lastTimestampUs = 0;
  let decodeTimes: number[] = [];
  let pipelineDelaySamples: number[] = [];
  const decodeSubmittedAt = new Map<number, { submittedAt: number; arrivedAt: number }>();
  const ring = new StreamByteBuffer();

  const nextTimestampUs = () => {
    const nowUs = Math.round(performance.now() * 1000);
    lastTimestampUs = nowUs > lastTimestampUs ? nowUs : lastTimestampUs + 1;
    return lastTimestampUs;
  };

  let resolveReady: (() => void) | null = null;
  let rejectReady: ((err: Error) => void) | null = null;
  let readyTimer: number | null = null;

  const decoder = new VideoDecoder({
    output: (frame: VideoFrame) => {
      if (stopped) {
        frame.close();
        return;
      }
      if (trackWriter && trackWriter.desiredSize !== null && trackWriter.desiredSize <= 0) {
        decodeSubmittedAt.delete(frame.timestamp);
        droppedTotal += 1;
        lastEventNote = 'Dropped WebUSB output frame (downstream writer busy)';
        frame.close();
        return;
      }
      displayedCountWindow += 1;
      lastDecodedOutputAt = performance.now();
      const timing = decodeSubmittedAt.get(frame.timestamp);
      if (timing !== undefined) {
        decodeSubmittedAt.delete(frame.timestamp);
        decodeTimes.push(Math.max(0, lastDecodedOutputAt - timing.submittedAt));
        if (decodeTimes.length > 30) decodeTimes.shift();
        pipelineDelaySamples.push(Math.max(0, lastDecodedOutputAt - timing.arrivedAt));
        if (pipelineDelaySamples.length > 30) pipelineDelaySamples.shift();
      }
      const w = frame.displayWidth || frame.codedWidth;
      const h = frame.displayHeight || frame.codedHeight;
      const changed = w > 0 && h > 0 && (w !== videoWidth || h !== videoHeight);
      if (w > 0 && h > 0) {
        videoWidth = w;
        videoHeight = h;
      }
      if (trackWriter) {
        trackWriter.write(frame).catch(() => {
          droppedTotal += 1;
          frame.close();
        });
      } else if (canvas && ctx) {
        try {
          if (w > 0 && h > 0 && (canvas.width !== w || canvas.height !== h)) {
            canvas.width = w;
            canvas.height = h;
          }
          ctx.drawImage(frame, 0, 0);
          if (canRequestFrame) manualTrack?.requestFrame?.();
        } finally {
          frame.close();
        }
      } else {
        frame.close();
      }
      if (changed) {
        options.onMetaChange?.({ videoWidth: w, videoHeight: h });
      }
      if (!firstFrameResolved) {
        firstFrameResolved = true;
        resolveReady?.();
      }
    },
    error: () => {
      droppedTotal += 1;
      lastEventNote = 'WebUSB decoder reset';
      if (!firstFrameResolved) {
        rejectReady?.(new Error('H264_UNAVAILABLE'));
      } else if (!stopped) {
        configuredCodec = null;
        awaitingKeyframe = true;
        options.onWarning?.('WebUSB decoder reset — waiting for next keyframe.');
      }
    },
  });

  const statsTimer = window.setInterval(() => {
    if (stopped) return;
    const nowPerf = performance.now();
    const dtSec = Math.max(0.2, (nowPerf - lastStatsTickAt) / 1000);
    lastStatsTickAt = nowPerf;
    const measuredBitrateMbps = Math.round((((bytesWindow * 8) / dtSec) / 1_000_000) * 100) / 100;
    const captureFps = Math.round(captureCountWindow / dtSec);
    const receivedFps = Math.round(receivedCountWindow / dtSec);
    const displayedFps = Math.round(displayedCountWindow / dtSec);
    bytesWindow = 0;
    captureCountWindow = 0;
    receivedCountWindow = 0;
    displayedCountWindow = 0;
    const avgDecode =
      decodeTimes.length > 0
        ? Math.round((decodeTimes.reduce((a, b) => a + b, 0) / decodeTimes.length) * 10) / 10
        : null;
    const avgPipelineDelay =
      pipelineDelaySamples.length > 0
        ? Math.round(
            (pipelineDelaySamples.reduce((a, b) => a + b, 0) / pipelineDelaySamples.length) * 10
          ) / 10
        : avgDecode;
    if (decodeSubmittedAt.size > 60) {
      decodeSubmittedAt.clear();
    }
    const queueDepth = decoder.state === 'configured' ? decoder.decodeQueueSize : 0;

    if (
      firstFrameResolved &&
      lastDecodedOutputAt > 0 &&
      nowPerf - lastDecodedOutputAt > 1500 &&
      lastPacketArrivalAt > lastDecodedOutputAt - 500 &&
      Date.now() - lastResyncAt > 2500
    ) {
      lastResyncAt = Date.now();
      awaitingKeyframe = true;
      lastEventNote = 'Stall watchdog restarted encoder';
      options.onWarning?.('USB stream stalled — automatically refreshing stream sync.');
      void killCurrentProc();
    }

    const logEntry: PipelineLogEntry = {
      at: new Date().toISOString(),
      captureFps,
      receivedFps,
      displayedFps,
      pipelineDelayMs: avgPipelineDelay ?? 0,
      droppedFrames: droppedTotal,
      queueSize: queueDepth,
      bitrateMbps: measuredBitrateMbps,
      ...(lastEventNote ? { event: lastEventNote } : {}),
    };
    if (lastEventNote || droppedTotal > 0 || (firstFrameResolved && displayedFps < 10)) {
      console.debug('[MirrorPipeline:WebUSB]', logEntry);
    }
    lastEventNote = undefined;
    pipelineLogs.push(logEntry);
    if (pipelineLogs.length > 25) pipelineLogs.shift();

    options.onStats?.({
      measuredBitrateMbps,
      decodeQueueSize: queueDepth,
      decodeTimeMs: avgDecode,
      captureFps,
      receivedFps,
      displayedFps,
      droppedFrames: droppedTotal,
      pipelineDelayMs: avgPipelineDelay,
      pipelineLogs: [...pipelineLogs],
      codec: configuredCodec ? `H.264 (${configuredCodec})` : 'H.264',
      decoderMode,
      transportMode: 'webusb',
    });
  }, 500);

  const selectConfig = async (codec: string) => {
    const attempts: Array<{ accel: HardwareAcceleration; mode: 'hardware' | 'software' | 'unknown' }> =
      preferHw
        ? [
            { accel: 'prefer-hardware', mode: 'hardware' },
            { accel: 'no-preference', mode: 'unknown' },
            { accel: 'prefer-software', mode: 'software' },
          ]
        : [
            { accel: 'prefer-software', mode: 'software' },
            { accel: 'no-preference', mode: 'unknown' },
          ];
    if (typeof VideoDecoder.isConfigSupported === 'function') {
      for (const c of attempts) {
        try {
          const cfg: VideoDecoderConfig = { codec, optimizeForLatency: true, hardwareAcceleration: c.accel };
          const res = await VideoDecoder.isConfigSupported(cfg);
          if (res?.supported) return { cfg, mode: c.mode };
        } catch {
          // continue
        }
      }
    }
    return {
      cfg: { codec, optimizeForLatency: true, hardwareAcceleration: preferHw ? 'prefer-hardware' : 'prefer-software' } as VideoDecoderConfig,
      mode: preferHw ? 'hardware' as const : 'software' as const,
    };
  };

  const configureFromSps = (sps: Uint8Array, startCodeOffset: number) => {
    let codec = 'avc1.42001f';
    if (sps.length >= startCodeOffset + 4) {
      const p = sps[startCodeOffset + 1].toString(16).padStart(2, '0');
      const c = sps[startCodeOffset + 2].toString(16).padStart(2, '0');
      const l = sps[startCodeOffset + 3].toString(16).padStart(2, '0');
      codec = `avc1.${p}${c}${l}`;
    }
    if (configuredCodec === codec || configuring) return;
    configuring = true;
    void selectConfig(codec)
      .then(({ cfg, mode }) => {
        if (stopped || decoder.state === 'closed') return;
        decoder.configure(cfg);
        configuredCodec = codec;
        decoderMode = mode;
        awaitingKeyframe = true;
      })
      .catch(() => {
        if (stopped || decoder.state === 'closed') return;
        try {
          decoder.configure({ codec: 'avc1.42E01F', optimizeForLatency: true });
          configuredCodec = 'avc1.42E01F';
          decoderMode = 'software';
          awaitingKeyframe = true;
        } catch {
          if (!firstFrameResolved) rejectReady?.(new Error('H264_UNAVAILABLE'));
        }
      })
      .finally(() => {
        configuring = false;
      });
  };

  const handleNal = (startCodeOffset: number, nalView: Uint8Array) => {
    if (stopped || nalView.length <= startCodeOffset) return;
    const nalType = nalView[startCodeOffset] & 0x1f;
    if (nalType === 7) {
      spsNal = nalView.slice();
      configureFromSps(spsNal, startCodeOffset);
      return;
    }
    if (nalType === 8) {
      ppsNal = nalView.slice();
      return;
    }
    if (nalType === 5 || nalType === 1) {
      captureCountWindow += 1;
    }
    if (!configuredCodec || decoder.state !== 'configured') return;
    if (nalType === 6 || nalType === 9) return;

    if (nalType === 5) {
      awaitingKeyframe = false;
      receivedCountWindow += 1;
      const total = (spsNal?.length || 0) + (ppsNal?.length || 0) + nalView.length;
      const packet = new Uint8Array(new ArrayBuffer(total));
      let offset = 0;
      if (spsNal) {
        packet.set(spsNal, offset);
        offset += spsNal.length;
      }
      if (ppsNal) {
        packet.set(ppsNal, offset);
        offset += ppsNal.length;
      }
      packet.set(nalView, offset);
      const ts = nextTimestampUs();
      const nowPerf = performance.now();
      decodeSubmittedAt.set(ts, {
        submittedAt: nowPerf,
        arrivedAt: lastPacketArrivalAt || nowPerf,
      });
      try {
        decoder.decode(new EncodedVideoChunk({ type: 'key', timestamp: ts, data: packet }));
      } catch {
        decodeSubmittedAt.delete(ts);
        droppedTotal += 1;
        awaitingKeyframe = true;
      }
    } else if (nalType === 1) {
      if (awaitingKeyframe) {
        droppedTotal += 1;
        return;
      }
      if (decoder.decodeQueueSize > 2) {
        droppedTotal += 1;
        awaitingKeyframe = true;
        lastEventNote = 'Dropped queued WebUSB frames (>2 backlog)';
        options.onWarning?.('WebUSB decoder dropped stale frames to prevent lag.');
        return;
      }
      receivedCountWindow += 1;
      const ts = nextTimestampUs();
      const nowPerf = performance.now();
      decodeSubmittedAt.set(ts, {
        submittedAt: nowPerf,
        arrivedAt: lastPacketArrivalAt || nowPerf,
      });
      try {
        decoder.decode(new EncodedVideoChunk({ type: 'delta', timestamp: ts, data: nalView.slice() }));
      } catch {
        decodeSubmittedAt.delete(ts);
        droppedTotal += 1;
        awaitingKeyframe = true;
      }
    }
  };

  const drainBuffer = () => {
    const view = ring.data;
    const len = ring.length;
    let first = findStartCode(view, 0, len);
    if (!first) {
      if (len > 4) ring.consume(len - 4);
      return;
    }
    while (first) {
      const next = findStartCode(view, first.index + first.length, len);
      if (!next) {
        ring.consume(first.index);
        return;
      }
      handleNal(first.length, view.subarray(first.index, next.index));
      first = next;
    }
  };

  const killCurrentProc = async () => {
    if (readerRef) {
      const r = readerRef;
      readerRef = null;
      await r.cancel().catch(() => {});
    }
    if (activeProc) {
      const p = activeProc;
      activeProc = null;
      await Promise.resolve(p.kill()).catch(() => {});
    }
  };

  const ladder = [
    { maxSize: currentMaxSize, bitrateMbps: currentBitrateMbps },
    { maxSize: Math.min(currentMaxSize, 1600), bitrateMbps: Math.min(currentBitrateMbps, 12) },
    { maxSize: Math.min(currentMaxSize, 1280), bitrateMbps: Math.min(currentBitrateMbps, 8) },
    { maxSize: Math.min(currentMaxSize, 848), bitrateMbps: Math.min(currentBitrateMbps, 4) },
  ];
  let ladderIdx = 0;

  const pumpLoop = async () => {
    while (!stopped) {
      const attempt = ladder[Math.min(ladderIdx, ladder.length - 1)];
      const sizeArg = computeAlignedSize(attempt.maxSize, nativeW, nativeH);
      const bitrateBps = Math.round(attempt.bitrateMbps * 1_000_000);
      const startedAt = Date.now();
      let gotBytes = false;

      try {
        const cmd = `screenrecord --output-format=h264 --bit-rate=${bitrateBps} --size=${sizeArg} --time-limit=180 -`;
        const proc = await adb.subprocess.noneProtocol.spawn(cmd);
        activeProc = proc;
        const reader = proc.output.getReader();
        readerRef = reader;

        while (!stopped) {
          const { value, done } = await reader.read();
          if (done) break;
          if (value && value.byteLength > 0) {
            gotBytes = true;
            lastPacketArrivalAt = performance.now();
            bytesWindow += value.byteLength;
            ring.append(value);
            drainBuffer();
          }
        }
      } catch {
        // handled below
      } finally {
        await killCurrentProc();
      }

      if (stopped) break;
      const elapsed = Date.now() - startedAt;
      if (!gotBytes && ladderIdx + 1 < ladder.length) {
        ladderIdx += 1;
        options.onWarning?.(`Stepped down WebUSB encoder to ${ladder[ladderIdx].maxSize}p for compatibility.`);
        continue;
      }
      if (!gotBytes || (!firstFrameResolved && elapsed < 1200)) {
        if (!firstFrameResolved) {
          rejectReady?.(new Error('H264_UNAVAILABLE'));
        } else {
          stop();
          options.onError?.('USB phone disconnected or ADB stream stopped.');
        }
        break;
      }
      ring.clear();
      awaitingKeyframe = true;
    }
  };

  const readyPromise = new Promise<void>((resolve, reject) => {
    resolveReady = () => {
      if (readyTimer !== null) {
        window.clearTimeout(readyTimer);
        readyTimer = null;
      }
      resolve();
    };
    rejectReady = (err: Error) => {
      if (readyTimer !== null) {
        window.clearTimeout(readyTimer);
        readyTimer = null;
      }
      reject(err);
    };
    readyTimer = window.setTimeout(() => {
      if (!firstFrameResolved) rejectReady?.(new Error('H264_UNAVAILABLE'));
    }, 6500);
  });

  void pumpLoop();

  const stop = () => {
    if (stopped) return;
    stopped = true;
    window.clearInterval(statsTimer);
    if (readyTimer !== null) window.clearTimeout(readyTimer);
    void killCurrentProc();
    try {
      if (decoder.state !== 'closed') decoder.close();
    } catch {
      // ignore
    }
    if (trackWriter) {
      trackWriter.close().catch(() => {});
      trackWriter = null;
    }
    decodeSubmittedAt.clear();
    stream.getTracks().forEach((t) => t.stop());
  };

  try {
    await readyPromise;
  } catch (err) {
    stop();
    throw err;
  }

  return {
    stream,
    width: videoWidth || nativeW,
    height: videoHeight || nativeH,
    mode: 'h264-webusb',
    reconfigure: (patch) => {
      if (stopped) return false;
      if (patch.maxSize) currentMaxSize = Math.max(368, Math.min(3840, Math.round(patch.maxSize)));
      if (patch.bitrateMbps) currentBitrateMbps = Math.max(1, Math.min(80, Math.round(patch.bitrateMbps)));
      ladder[0] = { maxSize: currentMaxSize, bitrateMbps: currentBitrateMbps };
      ladderIdx = 0;
      void killCurrentProc(); // pumpLoop restarts cleanly with new size/bitrate
      return true;
    },
    stop,
  };
}

/**
 * Legacy compatibility fallback ONLY if hardware H.264 `screenrecord` is unsupported.
 * Always reports an explicit warning and real measured bitrate (never hides 2 FPS).
 */
async function startWebUsbFallbackStream(
  adb: Adb,
  options: WebUsbMirrorOptions
): Promise<WebUsbMirrorHandle> {
  options.onWarning?.(
    'Hardware H.264 over WebUSB was unavailable on this phone — running slower screenshot fallback. For true 60 FPS, install the native Windows app with scrcpy.'
  );
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) {
    throw new Error('2D canvas context is unavailable in this browser.');
  }

  let stopped = false;
  let bytesWindow = 0;
  let frameWindow = 0;
  const statsTimer = window.setInterval(() => {
    if (stopped) return;
    const measuredBitrateMbps = Math.round(((bytesWindow * 8) / 1_000_000) * 100) / 100;
    const fps = frameWindow;
    bytesWindow = 0;
    frameWindow = 0;
    options.onStats?.({
      measuredBitrateMbps,
      decodeQueueSize: 0,
      decodeTimeMs: null,
      captureFps: fps,
      receivedFps: fps,
      displayedFps: fps,
      droppedFrames: 0,
      pipelineDelayMs: null,
      pipelineLogs: [],
      codec: 'PNG Fallback',
      decoderMode: 'software',
      transportMode: 'frame-fallback',
    });
  }, 1000);

  const captureOneFrame = async () => {
    const blob = await captureWebUsbScreenshot(adb);
    bytesWindow += blob.size;
    const bitmap = await createImageBitmap(blob);
    try {
      if (canvas.width !== bitmap.width || canvas.height !== bitmap.height) {
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
      }
      ctx.drawImage(bitmap, 0, 0);
      frameWindow += 1;
      options.onMetaChange?.({ videoWidth: bitmap.width, videoHeight: bitmap.height });
    } finally {
      bitmap.close();
    }
  };

  await captureOneFrame();

  const manualStream = canvas.captureStream(0);
  const manualTrack = manualStream.getVideoTracks()[0] as
    | (MediaStreamTrack & { requestFrame?: () => void })
    | undefined;
  const canRequestFrame = Boolean(manualTrack && typeof manualTrack.requestFrame === 'function');
  const stream = canRequestFrame
    ? manualStream
    : (() => {
        manualStream.getTracks().forEach((t) => t.stop());
        return canvas.captureStream(Math.max(10, Math.min(30, options.targetFps || 15)));
      })();
  if (canRequestFrame) manualTrack?.requestFrame?.();

  const loop = async () => {
    while (!stopped) {
      const started = performance.now();
      try {
        await captureOneFrame();
        if (canRequestFrame) manualTrack?.requestFrame?.();
      } catch {
        stopped = true;
        break;
      }
      const elapsed = performance.now() - started;
      const waitMs = Math.max(0, 66 - elapsed);
      if (waitMs > 1) {
        await new Promise((resolve) => window.setTimeout(resolve, waitMs));
      } else {
        await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
      }
    }
  };
  void loop();

  return {
    stream,
    width: canvas.width || 1080,
    height: canvas.height || 1920,
    mode: 'frame-fallback',
    reconfigure: () => false,
    stop: () => {
      stopped = true;
      window.clearInterval(statsTimer);
      stream.getTracks().forEach((t) => t.stop());
    },
  };
}

export async function startWebUsbLiveStream(
  adb: Adb,
  targetFpsOrOptions: number | WebUsbMirrorOptions = 60
): Promise<WebUsbMirrorHandle> {
  const options: WebUsbMirrorOptions =
    typeof targetFpsOrOptions === 'number'
      ? { targetFps: targetFpsOrOptions }
      : targetFpsOrOptions;
  try {
    return await startWebUsbH264Stream(adb, options);
  } catch (err) {
    if (err instanceof Error && err.message !== 'H264_UNAVAILABLE') {
      throw err;
    }
    return startWebUsbFallbackStream(adb, options);
  }
}
