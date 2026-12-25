export interface HostAdbMirrorHandle {
  stream: MediaStream;
  width: number;
  height: number;
  mode: 'h264-ws' | 'frame-fallback';
  stop: () => void;
}

export interface HostAdbMirrorOptions {
  serial: string;
  authFetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  targetFps?: number;
  maxSize?: number;
  bitrateMbps?: number;
  lowLatencyMode?: boolean;
  onError?: (message: string) => void;
}

interface NalUnit {
  type: number;
  startCodeOffset: number;
  data: Uint8Array; // includes start code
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
 * Attempts real-time hardware-accelerated H.264 streaming via `/ws/adb-mirror`
 * using the browser/Electron native WebCodecs `VideoDecoder` (up to 120 FPS, low latency).
 */
async function startH264WebSocketStream(
  options: HostAdbMirrorOptions
): Promise<HostAdbMirrorHandle> {
  if (typeof VideoDecoder === 'undefined' || typeof EncodedVideoChunk === 'undefined') {
    throw new Error('H264_UNAVAILABLE');
  }

  const maxSize = Math.max(480, Math.min(1920, Math.round(options.maxSize || 1280)));
  const bitrateMbps = Math.max(2, Math.min(30, Math.round(options.bitrateMbps || 8)));
  const targetFps = Math.max(30, Math.min(120, Math.round(options.targetFps || 60)));
  const maxQueueDepth = options.lowLatencyMode !== false ? 2 : 4;

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { alpha: false, desynchronized: true });
  if (!ctx) {
    throw new Error('H264_UNAVAILABLE');
  }

  const manualStream = canvas.captureStream(0);
  const manualTrack = manualStream.getVideoTracks()[0] as
    | (MediaStreamTrack & { requestFrame?: () => void })
    | undefined;
  const canRequestFrame = Boolean(manualTrack && typeof manualTrack.requestFrame === 'function');
  let stream: MediaStream;
  if (canRequestFrame) {
    stream = manualStream;
  } else {
    manualStream.getTracks().forEach((t) => t.stop());
    stream = canvas.captureStream(targetFps);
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
  let lastTimestampUs = 0;

  const nextTimestampUs = () => {
    const nowUs = Math.round(performance.now() * 1000);
    lastTimestampUs = nowUs > lastTimestampUs ? nowUs : lastTimestampUs + 1;
    return lastTimestampUs;
  };

  const decoder = new VideoDecoder({
    output: (frame: VideoFrame) => {
      if (stopped) {
        frame.close();
        return;
      }
      try {
        const w = frame.displayWidth || frame.codedWidth;
        const h = frame.displayHeight || frame.codedHeight;
        if (w > 0 && h > 0 && (canvas.width !== w || canvas.height !== h)) {
          canvas.width = w;
          canvas.height = h;
        }
        ctx.drawImage(frame, 0, 0);
        if (canRequestFrame) {
          manualTrack?.requestFrame?.();
        }
        if (!firstFrameResolved) {
          firstFrameResolved = true;
          resolveReady?.();
        }
      } finally {
        frame.close();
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

    // Access Unit Delimiter (9) / SEI (6) can be skipped safely
    if (nal.type === 9 || nal.type === 6) return;

    const isKey = nal.type === 5;
    if (isKey) {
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
        // wait for next keyframe
      }
    } else if (nal.type === 1) {
      if (decoder.decodeQueueSize > maxQueueDepth) return; // drop stale delta frames for low latency
      try {
        decoder.decode(
          new EncodedVideoChunk({
            type: 'delta',
            timestamp: nextTimestampUs(),
            data: nal.data,
          })
        );
      } catch {
        // wait for next keyframe
      }
    }
  };

  const ingestBytes = (incoming: Uint8Array<ArrayBuffer>) => {
    pendingBytes = pendingBytes.length > 0 ? concatBytes([pendingBytes, incoming]) : incoming;
    let first = findStartCode(pendingBytes, 0);
    if (!first) {
      // Keep tail in case start code splits across chunks
      if (pendingBytes.length > 4) {
        pendingBytes = pendingBytes.slice(pendingBytes.length - 4);
      }
      return;
    }

    while (first) {
      const next = findStartCode(pendingBytes, first.index + first.length);
      if (!next) {
        // Single tail copy per chunk, capped to avoid unbounded RAM growth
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

  let resolveReady: (() => void) | null = null;
  let rejectReady: ((err: Error) => void) | null = null;
  let readyTimer: number | null = null;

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
    }, 3200);
  });

  ws.onmessage = (event) => {
    if (stopped) return;
    if (typeof event.data === 'string') {
      try {
        const msg = JSON.parse(event.data) as { type?: string; code?: string; message?: string };
        if (msg.type === 'error') {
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

  const fullStop = () => {
    stop();
    stream.getTracks().forEach((track) => track.stop());
  };

  return {
    stream,
    width: canvas.width,
    height: canvas.height,
    mode: 'h264-ws',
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
        if (canvas.width !== bitmap.width || canvas.height !== bitmap.height) {
          canvas.width = bitmap.width;
          canvas.height = bitmap.height;
        }
        ctx.drawImage(bitmap, 0, 0);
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
    mode: 'frame-fallback',
    stop,
  };
}

/**
 * Streams a connected Android device's screen into a standard MediaStream.
 * Prefers hardware-accelerated H.264 video streaming over `/ws/adb-mirror` (30-60 FPS)
 * and automatically falls back to `/api/adb/live-frame` if unavailable.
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
