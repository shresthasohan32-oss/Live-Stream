import { buildDeviceProfileFromMetadata } from '../lib/deviceProfiles';
import type { DeviceHardwareProfile, PipelineLogEntry } from '../types';
import { appendVersionQueryToWsUrl } from './updateClient';

export interface HostAdbMirrorMeta {
  deviceWidth: number;
  deviceHeight: number;
  videoWidth: number;
  videoHeight: number;
  landscape: boolean;
  appliedSize?: string;
  appliedBitrateMbps?: number;
  appliedFps?: number;
  maxFps?: number;
}

export interface HostAdbLiveStats {
  measuredBitrateMbps: number;
  decodeQueueSize: number;
  decodeTimeMs?: number | null;
  captureFps: number;
  receivedFps: number;
  displayedFps: number;
  droppedFrames: number;
  pipelineDelayMs: number | null;
  pipelineLogs: PipelineLogEntry[];
  codec: string;
  decoderMode: 'hardware' | 'software' | 'unknown';
  transportMode: 'h264-ws' | 'frame-fallback';
}

export interface HostAdbMirrorHandle {
  stream: MediaStream;
  width: number;
  height: number;
  deviceWidth: number;
  deviceHeight: number;
  mode: 'h264-ws' | 'frame-fallback';
  sendInput: (payload: Record<string, unknown>) => boolean;
  reconfigure: (patch: { maxSize?: number; bitrateMbps?: number; targetFps?: number }) => boolean;
  stop: () => void;
}

export interface HostAdbMirrorOptions {
  serial: string;
  authFetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  targetFps?: number;
  maxSize?: number;
  bitrateMbps?: number;
  lowLatencyMode?: boolean;
  hardwareAcceleration?: boolean;
  onMetaChange?: (meta: HostAdbMirrorMeta) => void;
  onProfile?: (profile: DeviceHardwareProfile) => void;
  onStats?: (stats: HostAdbLiveStats) => void;
  onWarning?: (message: string) => void;
  onError?: (message: string) => void;
}

interface NalUnit {
  type: number;
  startCodeOffset: number;
  data: Uint8Array;
}

declare class MediaStreamTrackGenerator extends MediaStreamTrack {
  constructor(init: { kind: 'video' | 'audio' });
  readonly writable: WritableStream<VideoFrame>;
}

function findStartCode(buf: Uint8Array, from: number): { index: number; length: number } | null {
  const len = buf.length;
  for (let i = from; i < len - 3; i++) {
    if (buf[i] === 0 && buf[i + 1] === 0) {
      if (buf[i + 2] === 1) return { index: i, length: 3 };
      if (i + 3 < len && buf[i + 2] === 0 && buf[i + 3] === 1) return { index: i, length: 4 };
    }
  }
  return null;
}

function concatBytes(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(new ArrayBuffer(total));
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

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

function buildWsUrl(pathWithQuery: string): string {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return appendVersionQueryToWsUrl(`${proto}//${window.location.host}${pathWithQuery}`);
}

async function selectBestDecoderConfig(
  codec: string,
  preferHardware: boolean
): Promise<{ config: VideoDecoderConfig; mode: 'hardware' | 'software' | 'unknown' }> {
  const attempts: Array<{ accel: HardwareAcceleration; mode: 'hardware' | 'software' | 'unknown' }> =
    preferHardware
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
    for (const candidate of attempts) {
      const cfg: VideoDecoderConfig = {
        codec,
        optimizeForLatency: true,
        hardwareAcceleration: candidate.accel,
      };
      try {
        const res = await VideoDecoder.isConfigSupported(cfg);
        if (res?.supported) {
          return { config: cfg, mode: candidate.mode };
        }
      } catch {
        // continue to next safer decoder mode
      }
    }
  }

  return {
    config: {
      codec: 'avc1.42E01F',
      optimizeForLatency: true,
      hardwareAcceleration: preferHardware ? 'prefer-hardware' : 'prefer-software',
    },
    mode: preferHardware ? 'hardware' : 'software',
  };
}

/**
 * Universal WebCodecs H.264 stream client with:
 *  - Real incoming byte-rate measurement (Mbps)
 *  - Hardware -> Software `isConfigSupported` probing (safe on Acer Nitro V15 hybrid Intel UHD + RTX 4060)
 *  - Clean live `reconfigure` without disconnect
 *  - Stall recovery via backend keyframe re-sync (never freezes waiting forever for an IDR frame)
 */
async function startH264WebSocketStream(
  options: HostAdbMirrorOptions
): Promise<HostAdbMirrorHandle> {
  if (typeof VideoDecoder === 'undefined' || typeof EncodedVideoChunk === 'undefined') {
    throw new Error('H264_UNAVAILABLE');
  }

  const maxSize = Math.max(368, Math.min(3840, Math.round(options.maxSize || 1280)));
  const bitrateMbps = Math.max(1, Math.min(80, Math.round(options.bitrateMbps || 12)));
  const targetFps = Math.max(15, Math.min(120, Math.round(options.targetFps || 60)));
  const preferHw = options.hardwareAcceleration !== false;

  let stream: MediaStream;
  let trackWriter: WritableStreamDefaultWriter<VideoFrame> | null = null;
  let canvas: HTMLCanvasElement | null = null;
  let ctx: CanvasRenderingContext2D | null = null;
  let manualTrack: (MediaStreamTrack & { requestFrame?: () => void }) | undefined;
  let canRequestFrame = false;

  const hasTrackGenerator = typeof MediaStreamTrackGenerator === 'function';
  if (hasTrackGenerator) {
    const genTrack = new MediaStreamTrackGenerator({ kind: 'video' });
    trackWriter = genTrack.writable.getWriter();
    stream = new MediaStream([genTrack]);
  } else {
    canvas = document.createElement('canvas');
    ctx = canvas.getContext('2d', { alpha: false, desynchronized: true });
    if (!ctx) {
      throw new Error('H264_UNAVAILABLE');
    }
    const manualStream = canvas.captureStream(0);
    manualTrack = manualStream.getVideoTracks()[0] as
      | (MediaStreamTrack & { requestFrame?: () => void })
      | undefined;
    canRequestFrame = Boolean(manualTrack && typeof manualTrack.requestFrame === 'function');
    if (canRequestFrame) {
      stream = manualStream;
    } else {
      manualStream.getTracks().forEach((t) => t.stop());
      stream = canvas.captureStream(targetFps);
    }
  }

  const wsUrl = buildWsUrl(
    `/ws/adb-mirror?serial=${encodeURIComponent(options.serial)}&maxSize=${maxSize}&bitrate=${bitrateMbps}&fps=${targetFps}`
  );
  const ws = new WebSocket(wsUrl);
  ws.binaryType = 'arraybuffer';

  let stopped = false;
  let firstFrameResolved = false;
  const byteRing = new StreamByteBuffer();
  const decodeSubmittedAt = new Map<number, { submittedAt: number; arrivedAt: number }>();
  const decodeSamples: number[] = [];
  const pipelineDelaySamples: number[] = [];
  let spsNal: Uint8Array | null = null;
  let ppsNal: Uint8Array | null = null;
  let configuredCodec: string | null = null;
  let decoderMode: 'hardware' | 'software' | 'unknown' = 'unknown';
  let configuring = false;
  let awaitingKeyframe = true;
  let lastTimestampUs = 0;
  let lastResyncAt = 0;
  let videoWidth = 0;
  let videoHeight = 0;
  let deviceWidth = 0;
  let deviceHeight = 0;
  let landscape = false;
  let appliedSize: string | undefined;
  let appliedBitrateMbps: number | undefined;
  let appliedFps: number | undefined;
  let maxFps: number | undefined;

  // Genuine three-stage FPS, latency & drop counters kept outside React state
  let bytesWindow = 0;
  let captureCountWindow = 0;
  let receivedCountWindow = 0;
  let displayedCountWindow = 0;
  let droppedTotal = 0;
  let statsTimer: number | null = null;
  let lastStatsTickAt = performance.now();
  let lastDecodedOutputAt = 0;
  let lastPacketArrivalAt = 0;
  let lastEventNote: string | undefined;
  const pipelineLogs: PipelineLogEntry[] = [];

  const emitMeta = () => {
    options.onMetaChange?.({
      deviceWidth: deviceWidth || videoWidth || 1080,
      deviceHeight: deviceHeight || videoHeight || 1920,
      videoWidth,
      videoHeight,
      landscape: videoWidth > 0 && videoHeight > 0 ? videoWidth > videoHeight : landscape,
      appliedSize,
      appliedBitrateMbps,
      appliedFps,
      maxFps,
    });
  };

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
        lastEventNote = 'Dropped output frame (downstream writer saturated)';
        frame.close();
        return;
      }
      displayedCountWindow += 1;
      lastDecodedOutputAt = performance.now();
      const timing = decodeSubmittedAt.get(frame.timestamp);
      if (timing !== undefined) {
        decodeSubmittedAt.delete(frame.timestamp);
        decodeSamples.push(Math.max(0, lastDecodedOutputAt - timing.submittedAt));
        if (decodeSamples.length > 30) decodeSamples.shift();
        pipelineDelaySamples.push(Math.max(0, lastDecodedOutputAt - timing.arrivedAt));
        if (pipelineDelaySamples.length > 30) pipelineDelaySamples.shift();
      }
      const w = frame.displayWidth || frame.codedWidth;
      const h = frame.displayHeight || frame.codedHeight;
      const dimsChanged = w > 0 && h > 0 && (w !== videoWidth || h !== videoHeight);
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
          if (canRequestFrame) {
            manualTrack?.requestFrame?.();
          }
        } finally {
          frame.close();
        }
      } else {
        frame.close();
      }

      if (dimsChanged) {
        emitMeta();
      }
      if (!firstFrameResolved) {
        firstFrameResolved = true;
        resolveReady?.();
      }
    },
    error: () => {
      droppedTotal += 1;
      lastEventNote = 'Decoder error recovery';
      if (!firstFrameResolved) {
        rejectReady?.(new Error('H264_UNAVAILABLE'));
      } else if (!stopped) {
        options.onWarning?.('Video decoder encountered an error — requesting keyframe recovery.');
        configuredCodec = null;
        awaitingKeyframe = true;
        if (ws.readyState === WebSocket.OPEN && Date.now() - lastResyncAt > 1800) {
          lastResyncAt = Date.now();
          ws.send(JSON.stringify({ type: 'request-sync' }));
        }
      }
    },
  });

  statsTimer = window.setInterval(() => {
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

    const avgDecodeTimeMs =
      decodeSamples.length > 0
        ? Math.round((decodeSamples.reduce((a, b) => a + b, 0) / decodeSamples.length) * 10) / 10
        : null;
    const avgPipelineDelayMs =
      pipelineDelaySamples.length > 0
        ? Math.round(
            (pipelineDelaySamples.reduce((a, b) => a + b, 0) / pipelineDelaySamples.length) * 10
          ) / 10
        : avgDecodeTimeMs;
    if (decodeSubmittedAt.size > 60) {
      decodeSubmittedAt.clear();
    }

    const queueDepth = decoder.state === 'configured' ? decoder.decodeQueueSize : 0;

    // 1.5s stalled-output watchdog: recover automatically if decoder stops emitting frames
    if (
      firstFrameResolved &&
      lastDecodedOutputAt > 0 &&
      nowPerf - lastDecodedOutputAt > 1500 &&
      lastPacketArrivalAt > lastDecodedOutputAt - 500 &&
      ws.readyState === WebSocket.OPEN &&
      Date.now() - lastResyncAt > 2000
    ) {
      lastResyncAt = Date.now();
      awaitingKeyframe = true;
      lastEventNote = 'Stall watchdog triggered keyframe sync';
      options.onWarning?.('Stream stalled briefly — automatically resyncing keyframe.');
      ws.send(JSON.stringify({ type: 'request-sync' }));
    }

    const logEntry: PipelineLogEntry = {
      at: new Date().toISOString(),
      captureFps,
      receivedFps,
      displayedFps,
      pipelineDelayMs: avgPipelineDelayMs ?? 0,
      droppedFrames: droppedTotal,
      queueSize: queueDepth,
      bitrateMbps: measuredBitrateMbps,
      ...(lastEventNote ? { event: lastEventNote } : {}),
    };
    if (lastEventNote || droppedTotal > 0 || (firstFrameResolved && displayedFps < 10)) {
      console.debug('[MirrorPipeline:WS]', logEntry);
    }
    lastEventNote = undefined;
    pipelineLogs.push(logEntry);
    if (pipelineLogs.length > 25) pipelineLogs.shift();

    options.onStats?.({
      measuredBitrateMbps,
      decodeQueueSize: queueDepth,
      decodeTimeMs: avgDecodeTimeMs,
      captureFps,
      receivedFps,
      displayedFps,
      droppedFrames: droppedTotal,
      pipelineDelayMs: avgPipelineDelayMs,
      pipelineLogs: [...pipelineLogs],
      codec: configuredCodec ? `H.264 (${configuredCodec})` : 'H.264',
      decoderMode,
      transportMode: 'h264-ws',
    });
  }, 500);

  const configureFromSps = (sps: Uint8Array, startCodeLen: number) => {
    let codec = 'avc1.42001f';
    if (sps.length >= startCodeLen + 4) {
      const p = sps[startCodeLen + 1].toString(16).padStart(2, '0');
      const c = sps[startCodeLen + 2].toString(16).padStart(2, '0');
      const l = sps[startCodeLen + 3].toString(16).padStart(2, '0');
      codec = `avc1.${p}${c}${l}`;
    }
    if (configuredCodec === codec || configuring) return;
    configuring = true;
    void selectBestDecoderConfig(codec, preferHw)
      .then(({ config, mode }) => {
        if (stopped || decoder.state === 'closed') return;
        decoder.configure(config);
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

  const handleNal = (nal: NalUnit) => {
    if (stopped) return;
    if (nal.type === 7) {
      spsNal = nal.data.slice();
      configureFromSps(spsNal, nal.startCodeOffset);
      return;
    }
    if (nal.type === 8) {
      ppsNal = nal.data.slice();
      return;
    }
    if (nal.type === 5 || nal.type === 1) {
      captureCountWindow += 1;
    }
    if (!configuredCodec || decoder.state !== 'configured') return;
    if (nal.type === 9 || nal.type === 6) return;

    const isKey = nal.type === 5;
    if (isKey) {
      awaitingKeyframe = false;
      receivedCountWindow += 1;
      const parts: Uint8Array[] = [];
      if (spsNal) parts.push(spsNal);
      if (ppsNal) parts.push(ppsNal);
      parts.push(nal.data);
      const ts = nextTimestampUs();
      const nowPerf = performance.now();
      decodeSubmittedAt.set(ts, {
        submittedAt: nowPerf,
        arrivedAt: lastPacketArrivalAt || nowPerf,
      });
      try {
        decoder.decode(
          new EncodedVideoChunk({
            type: 'key',
            timestamp: ts,
            data: concatBytes(parts),
          })
        );
      } catch {
        decodeSubmittedAt.delete(ts);
        droppedTotal += 1;
        awaitingKeyframe = true;
      }
    } else if (nal.type === 1) {
      if (awaitingKeyframe) {
        droppedTotal += 1;
        return;
      }
      // Drop old delta frames immediately instead of queuing when decode backlog exceeds 2 frames
      if (decoder.decodeQueueSize > 2) {
        droppedTotal += 1;
        awaitingKeyframe = true;
        lastEventNote = 'Dropped queued frames (>2 backlog)';
        if (ws.readyState === WebSocket.OPEN && Date.now() - lastResyncAt > 1800) {
          lastResyncAt = Date.now();
          options.onWarning?.('Dropped stale queued frames to maintain low latency.');
          ws.send(JSON.stringify({ type: 'request-sync' }));
        }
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
        decoder.decode(
          new EncodedVideoChunk({
            type: 'delta',
            timestamp: ts,
            data: nal.data,
          })
        );
      } catch {
        decodeSubmittedAt.delete(ts);
        droppedTotal += 1;
        awaitingKeyframe = true;
      }
    }
  };

  const ingestBytes = (incoming: Uint8Array<ArrayBuffer>) => {
    bytesWindow += incoming.byteLength;
    lastPacketArrivalAt = performance.now();
    byteRing.append(incoming);
    const view = byteRing.data;
    const len = byteRing.length;
    let first = findStartCode(view.subarray(0, len), 0);
    if (!first) {
      if (len > 4) {
        byteRing.consume(len - 4);
      }
      return;
    }

    while (first) {
      const next = findStartCode(view.subarray(0, len), first.index + first.length);
      if (!next) {
        byteRing.consume(first.index);
        return;
      }
      const nalSlice = view.subarray(first.index, next.index);
      if (nalSlice.length > first.length) {
        const nalType = nalSlice[first.length] & 0x1f;
        handleNal({
          type: nalType,
          startCodeOffset: first.length,
          data: nalSlice,
        });
      }
      first = next;
    }
  };

  const stop = () => {
    if (stopped) return;
    stopped = true;
    if (statsTimer !== null) {
      window.clearInterval(statsTimer);
      statsTimer = null;
    }
    if (readyTimer !== null) {
      window.clearTimeout(readyTimer);
      readyTimer = null;
    }
    try {
      ws.onopen = null;
      ws.onmessage = null;
      ws.onerror = null;
      ws.onclose = null;
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        ws.close();
      }
    } catch {
      // ignore
    }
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
    byteRing.clear();
    stream.getTracks().forEach((track) => track.stop());
  };

  // Extended 7.5s startup timeout so mid-range MediaTek/Snapdragon/Exynos encoders initialize reliably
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
      if (!firstFrameResolved) {
        rejectReady?.(new Error('H264_UNAVAILABLE'));
      }
    }, 7500);
  });

  ws.onmessage = (event) => {
    if (stopped) return;
    if (typeof event.data === 'string') {
      try {
        const msg = JSON.parse(event.data) as {
          type?: string;
          code?: string;
          message?: string;
          reason?: string;
          size?: string;
          bitrateMbps?: number;
          appliedFps?: number;
          maxFps?: number;
          deviceWidth?: number;
          deviceHeight?: number;
          landscape?: boolean;
          profile?: {
            manufacturer?: string;
            model?: string;
            androidVersion?: string;
            nativeWidth?: number;
            nativeHeight?: number;
            maxRefreshRate?: number;
            memoryMb?: number | null;
            supportedCodecs?: string[];
          };
        };
        if (
          msg.type === 'ready' ||
          msg.type === 'rotation' ||
          msg.type === 'reconfigured' ||
          msg.type === 'encoder-fallback'
        ) {
          if (typeof msg.deviceWidth === 'number' && msg.deviceWidth > 0) deviceWidth = msg.deviceWidth;
          if (typeof msg.deviceHeight === 'number' && msg.deviceHeight > 0) deviceHeight = msg.deviceHeight;
          if (typeof msg.landscape === 'boolean') landscape = msg.landscape;
          if (typeof msg.size === 'string') appliedSize = msg.size;
          if (typeof msg.bitrateMbps === 'number') appliedBitrateMbps = msg.bitrateMbps;
          if (typeof msg.appliedFps === 'number') appliedFps = msg.appliedFps;
          if (typeof msg.maxFps === 'number') maxFps = msg.maxFps;
          if (msg.profile) {
            options.onProfile?.(buildDeviceProfileFromMetadata(msg.profile));
          }
          if (msg.type === 'rotation' || msg.type === 'reconfigured' || msg.type === 'encoder-fallback') {
            awaitingKeyframe = true;
            byteRing.clear();
          }
          if ((msg.type === 'encoder-fallback' || msg.type === 'reconfigured') && msg.reason) {
            options.onWarning?.(msg.reason);
          }
          emitMeta();
        } else if (msg.type === 'error') {
          if (msg.code === 'UPDATE_REQUIRED' || msg.code === 'CLIENT_VERSION_HEADER_REQUIRED') {
            window.dispatchEvent(new CustomEvent('em:update-required', { detail: msg }));
            stop();
            rejectReady?.(new Error(msg.message || 'Mandatory update required.'));
            return;
          }
          if (!firstFrameResolved) {
            rejectReady?.(
              msg.code === 'H264_UNAVAILABLE' || msg.code === 'NO_ADB'
                ? new Error('H264_UNAVAILABLE')
                : new Error(msg.message || 'Unable to connect to Android device.')
            );
          } else {
            stop();
            options.onError?.(msg.message || 'Lost connection to Android device.');
          }
        }
      } catch {
        // ignore malformed JSON
      }
      return;
    }
    if (event.data instanceof ArrayBuffer) {
      ingestBytes(new Uint8Array(event.data));
    }
  };

  ws.onerror = () => {
    if (!firstFrameResolved) {
      rejectReady?.(new Error('H264_UNAVAILABLE'));
    }
  };

  ws.onclose = (ev) => {
    if (ev.code === 4426) {
      window.dispatchEvent(new CustomEvent('em:update-required'));
      stop();
      rejectReady?.(new Error('Mandatory update required.'));
      return;
    }
    if (!firstFrameResolved) {
      rejectReady?.(new Error('H264_UNAVAILABLE'));
    } else if (!stopped) {
      stop();
      options.onError?.('Android video stream ended.');
    }
  };

  try {
    await readyPromise;
  } catch (err) {
    stop();
    stream.getTracks().forEach((track) => track.stop());
    throw err;
  }

  const sendInput = (payload: Record<string, unknown>): boolean => {
    if (stopped || ws.readyState !== WebSocket.OPEN) return false;
    try {
      ws.send(JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  };

  const reconfigure = (patch: { maxSize?: number; bitrateMbps?: number; targetFps?: number }): boolean => {
    if (stopped || ws.readyState !== WebSocket.OPEN) return false;
    try {
      ws.send(
        JSON.stringify({
          type: 'reconfigure',
          ...(patch.maxSize ? { maxSize: Math.round(patch.maxSize) } : {}),
          ...(patch.bitrateMbps ? { bitrateMbps: Math.round(patch.bitrateMbps) } : {}),
          ...(patch.targetFps ? { fps: Math.round(patch.targetFps) } : {}),
        })
      );
      return true;
    } catch {
      return false;
    }
  };

  const fullStop = () => {
    stop();
    stream.getTracks().forEach((track) => track.stop());
  };

  return {
    stream,
    width: videoWidth || deviceWidth || 1080,
    height: videoHeight || deviceHeight || 1920,
    deviceWidth: deviceWidth || videoWidth || 1080,
    deviceHeight: deviceHeight || videoHeight || 1920,
    mode: 'h264-ws',
    sendInput,
    reconfigure,
    stop: fullStop,
  };
}

/**
 * Fallback frame-polling mirror via `/api/adb/live-frame` when hardware H.264
 * streaming is rejected by a specific device ROM or browser environment.
 */
async function startFrameFallbackStream({
  serial,
  authFetch,
  targetFps = 15,
  onMetaChange,
  onStats,
  onWarning,
  onError,
}: HostAdbMirrorOptions): Promise<HostAdbMirrorHandle> {
  onWarning?.('Using compatibility screenshot fallback (~15 FPS) because H.264 streaming was unavailable on this phone.');
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) {
    throw new Error('2D canvas context is unavailable for ADB mirroring.');
  }

  let stopped = false;
  let activeController: AbortController | null = null;
  let timerId: number | null = null;
  let bytesWindow = 0;
  let frameWindow = 0;
  let statsTimer: number | null = window.setInterval(() => {
    if (stopped) return;
    const measuredBitrateMbps = Math.round(((bytesWindow * 8) / 1_000_000) * 100) / 100;
    const fps = frameWindow;
    bytesWindow = 0;
    frameWindow = 0;
    onStats?.({
      measuredBitrateMbps,
      decodeQueueSize: 0,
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

  const fetchAndDrawFrame = async (): Promise<void> => {
    const controller = new AbortController();
    activeController = controller;
    try {
      const res = await authFetch(
        `/api/adb/live-frame?serial=${encodeURIComponent(serial)}&_t=${Date.now()}`,
        {
          signal: controller.signal,
          cache: 'no-store',
        }
      );
      if (!res.ok) {
        let errMsg = 'Unable to read screen from your Android device.';
        try {
          const data = (await res.json()) as { error?: string };
          if (data?.error) errMsg = data.error;
        } catch {
          // keep fallback message
        }
        throw new Error(errMsg);
      }
      const blob = await res.blob();
      bytesWindow += blob.size;
      if (stopped) return;
      const bitmap = await createImageBitmap(blob);
      try {
        const changed = canvas.width !== bitmap.width || canvas.height !== bitmap.height;
        if (changed) {
          canvas.width = bitmap.width;
          canvas.height = bitmap.height;
        }
        ctx.drawImage(bitmap, 0, 0);
        frameWindow += 1;
        if (changed) {
          onMetaChange?.({
            deviceWidth: bitmap.width,
            deviceHeight: bitmap.height,
            videoWidth: bitmap.width,
            videoHeight: bitmap.height,
            landscape: bitmap.width > bitmap.height,
          });
        }
      } finally {
        bitmap.close();
      }
    } finally {
      if (activeController === controller) {
        activeController = null;
      }
    }
  };

  await fetchAndDrawFrame();

  const stream = canvas.captureStream(Math.max(10, Math.min(30, targetFps)));
  let consecutiveErrors = 0;

  const stop = () => {
    if (stopped) return;
    stopped = true;
    if (statsTimer !== null) {
      window.clearInterval(statsTimer);
      statsTimer = null;
    }
    if (timerId !== null) {
      window.clearTimeout(timerId);
      timerId = null;
    }
    if (activeController) {
      activeController.abort();
      activeController = null;
    }
    stream.getTracks().forEach((track) => track.stop());
  };

  const loop = async () => {
    if (stopped) return;
    const frameStart = performance.now();
    try {
      await fetchAndDrawFrame();
      consecutiveErrors = 0;
    } catch (err) {
      if (stopped) return;
      consecutiveErrors += 1;
      if (consecutiveErrors >= 5) {
        const msg = err instanceof Error ? err.message : 'Lost connection to Android device stream.';
        stop();
        onError?.(msg);
        return;
      }
    }
    if (stopped) return;
    const elapsed = performance.now() - frameStart;
    const minIntervalMs = Math.max(16, Math.round(1000 / Math.max(5, Math.min(30, targetFps))));
    const delay = Math.max(4, minIntervalMs - elapsed);
    timerId = window.setTimeout(() => {
      void loop();
    }, delay);
  };

  timerId = window.setTimeout(() => {
    void loop();
  }, 8);

  return {
    stream,
    width: canvas.width,
    height: canvas.height,
    deviceWidth: canvas.width,
    deviceHeight: canvas.height,
    mode: 'frame-fallback',
    sendInput: () => false,
    reconfigure: () => false,
    stop,
  };
}

export async function startHostAdbLiveStream(
  options: HostAdbMirrorOptions
): Promise<HostAdbMirrorHandle> {
  try {
    return await startH264WebSocketStream(options);
  } catch (err) {
    if (err instanceof Error && err.message !== 'H264_UNAVAILABLE') {
      throw err;
    }
    return startFrameFallbackStream(options);
  }
}
