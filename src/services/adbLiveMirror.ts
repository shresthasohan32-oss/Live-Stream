export interface HostAdbMirrorMeta {
  deviceWidth: number;
  deviceHeight: number;
  videoWidth: number;
  videoHeight: number;
  landscape: boolean;
}

export interface HostAdbMirrorHandle {
  stream: MediaStream;
  width: number;
  height: number;
  deviceWidth: number;
  deviceHeight: number;
  mode: 'h264-ws' | 'frame-fallback';
  sendInput: (payload: Record<string, unknown>) => boolean;
  stop: () => void;
}

export interface HostAdbMirrorOptions {
  serial: string;
  authFetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  targetFps?: number;
  maxSize?: number;
  bitrateMbps?: number;
  lowLatencyMode?: boolean;
  onMetaChange?: (meta: HostAdbMirrorMeta) => void;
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

function buildWsUrl(pathWithQuery: string): string {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}${pathWithQuery}`;
}

/**
 * Hardware-accelerated H.264 WebSocket streaming via `/ws/adb-mirror`.
 * Uses zero-copy `MediaStreamTrackGenerator` when supported (Electron 35 / Chromium)
 * so VideoDecoder GPU frames bypass canvas drawImage readback for smooth 60–120 FPS.
 */
async function startH264WebSocketStream(
  options: HostAdbMirrorOptions
): Promise<HostAdbMirrorHandle> {
  if (typeof VideoDecoder === 'undefined' || typeof EncodedVideoChunk === 'undefined') {
    throw new Error('H264_UNAVAILABLE');
  }

  const maxSize = Math.max(480, Math.min(1920, Math.round(options.maxSize || 1920)));
  const bitrateMbps = Math.max(4, Math.min(30, Math.round(options.bitrateMbps || 20)));
  const targetFps = Math.max(30, Math.min(120, Math.round(options.targetFps || 60)));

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
    `/ws/adb-mirror?serial=${encodeURIComponent(options.serial)}&maxSize=${maxSize}&bitrate=${bitrateMbps}`
  );
  const ws = new WebSocket(wsUrl);
  ws.binaryType = 'arraybuffer';

  let stopped = false;
  let firstFrameResolved = false;
  let pendingBytes = new Uint8Array(0);
  let spsNal: Uint8Array | null = null;
  let ppsNal: Uint8Array | null = null;
  let configuredCodec: string | null = null;
  let awaitingKeyframe = true;
  let lastTimestampUs = 0;
  let videoWidth = 0;
  let videoHeight = 0;
  let deviceWidth = 0;
  let deviceHeight = 0;
  let landscape = false;

  const emitMeta = () => {
    options.onMetaChange?.({
      deviceWidth: deviceWidth || videoWidth || 1080,
      deviceHeight: deviceHeight || videoHeight || 1920,
      videoWidth,
      videoHeight,
      landscape: videoWidth > 0 && videoHeight > 0 ? videoWidth > videoHeight : landscape,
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
      const w = frame.displayWidth || frame.codedWidth;
      const h = frame.displayHeight || frame.codedHeight;
      const dimsChanged = w > 0 && h > 0 && (w !== videoWidth || h !== videoHeight);
      if (w > 0 && h > 0) {
        videoWidth = w;
        videoHeight = h;
      }

      if (trackWriter) {
        // Zero-copy GPU path: trackWriter takes ownership and closes frame internally
        trackWriter.write(frame).catch(() => {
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
      if (!firstFrameResolved) {
        rejectReady?.(new Error('H264_UNAVAILABLE'));
      } else if (!stopped) {
        stop();
        options.onError?.('Lost connection to Android video stream.');
      }
    },
  });

  const configureFromSps = (sps: Uint8Array, startCodeLen: number) => {
    let codec = 'avc1.42001f';
    if (sps.length >= startCodeLen + 4) {
      const p = sps[startCodeLen + 1].toString(16).padStart(2, '0');
      const c = sps[startCodeLen + 2].toString(16).padStart(2, '0');
      const l = sps[startCodeLen + 3].toString(16).padStart(2, '0');
      codec = `avc1.${p}${c}${l}`;
    }
    if (configuredCodec === codec) return;
    try {
      decoder.configure({
        codec,
        optimizeForLatency: true,
        hardwareAcceleration: 'prefer-hardware',
      });
      configuredCodec = codec;
    } catch {
      decoder.configure({
        codec: 'avc1.42E01F',
        optimizeForLatency: true,
      });
      configuredCodec = 'avc1.42E01F';
    }
    awaitingKeyframe = true;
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
    if (!configuredCodec) return;
    if (nal.type === 9 || nal.type === 6) return;

    const isKey = nal.type === 5;
    if (isKey) {
      awaitingKeyframe = false;
      const parts: Uint8Array[] = [];
      if (spsNal) parts.push(spsNal);
      if (ppsNal) parts.push(ppsNal);
      parts.push(nal.data);
      const data = concatBytes(parts);
      try {
        decoder.decode(
          new EncodedVideoChunk({
            type: 'key',
            timestamp: nextTimestampUs(),
            data,
          })
        );
      } catch {
        awaitingKeyframe = true;
      }
    } else if (nal.type === 1) {
      if (awaitingKeyframe) return;
      // Only break out if decoder hardware stalls hard (> 14 queued frames);
      // never drop individual P-frames mid-chain since that smears video until next keyframe.
      if (decoder.decodeQueueSize > 14) {
        awaitingKeyframe = true;
        return;
      }
      try {
        decoder.decode(
          new EncodedVideoChunk({
            type: 'delta',
            timestamp: nextTimestampUs(),
            data: nal.data,
          })
        );
      } catch {
        awaitingKeyframe = true;
      }
    }
  };

  const ingestBytes = (incoming: Uint8Array<ArrayBuffer>) => {
    pendingBytes = pendingBytes.length > 0 ? concatBytes([pendingBytes, incoming]) : incoming;
    let first = findStartCode(pendingBytes, 0);
    if (!first) {
      if (pendingBytes.length > 4) {
        pendingBytes = pendingBytes.slice(pendingBytes.length - 4);
      }
      return;
    }

    while (first) {
      const next = findStartCode(pendingBytes, first.index + first.length);
      if (!next) {
        const rem = pendingBytes.length - first.index;
        pendingBytes =
          rem > 4 * 1024 * 1024
            ? pendingBytes.slice(pendingBytes.length - 4)
            : pendingBytes.slice(first.index);
        return;
      }
      const nalSlice = pendingBytes.subarray(first.index, next.index);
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
      if (!firstFrameResolved) {
        rejectReady?.(new Error('H264_UNAVAILABLE'));
      }
    }, 3500);
  });

  ws.onmessage = (event) => {
    if (stopped) return;
    if (typeof event.data === 'string') {
      try {
        const msg = JSON.parse(event.data) as {
          type?: string;
          code?: string;
          message?: string;
          deviceWidth?: number;
          deviceHeight?: number;
          landscape?: boolean;
        };
        if (msg.type === 'ready' || msg.type === 'rotation') {
          if (typeof msg.deviceWidth === 'number' && msg.deviceWidth > 0) {
            deviceWidth = msg.deviceWidth;
          }
          if (typeof msg.deviceHeight === 'number' && msg.deviceHeight > 0) {
            deviceHeight = msg.deviceHeight;
          }
          if (typeof msg.landscape === 'boolean') {
            landscape = msg.landscape;
          }
          if (msg.type === 'rotation') {
            // Prepare decoder cleanly for flipped SPS dimensions from restarted stream
            awaitingKeyframe = true;
            pendingBytes = new Uint8Array(0);
          }
          emitMeta();
        } else if (msg.type === 'error') {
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
        // ignore malformed control JSON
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

  ws.onclose = () => {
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
    stop: fullStop,
  };
}

/**
 * Fallback frame-polling mirror via `/api/adb/live-frame` for older devices
 * or environments without WebCodecs H.264 decoding.
 */
async function startFrameFallbackStream({
  serial,
  authFetch,
  targetFps = 15,
  onMetaChange,
  onError,
}: HostAdbMirrorOptions): Promise<HostAdbMirrorHandle> {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) {
    throw new Error('2D canvas context is unavailable for ADB mirroring.');
  }

  let stopped = false;
  let activeController: AbortController | null = null;
  let timerId: number | null = null;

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
      if (stopped) return;
      const bitmap = await createImageBitmap(blob);
      try {
        const changed = canvas.width !== bitmap.width || canvas.height !== bitmap.height;
        if (changed) {
          canvas.width = bitmap.width;
          canvas.height = bitmap.height;
        }
        ctx.drawImage(bitmap, 0, 0);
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
    stop,
  };
}

/**
 * Streams a connected Android device's screen into a standard MediaStream.
 * Uses WebCodecs hardware decoding + zero-copy MediaStreamTrackGenerator over `/ws/adb-mirror`,
 * with automatic portrait/landscape rotation tracking and `/api/adb/live-frame` fallback.
 */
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
