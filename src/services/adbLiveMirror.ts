export interface HostAdbMirrorHandle {
  stream: MediaStream;
  width: number;
  height: number;
  stop: () => void;
}

export interface HostAdbMirrorOptions {
  serial: string;
  authFetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  targetFps?: number;
  onError?: (message: string) => void;
}

/**
 * Streams a connected Android device's screen into a standard MediaStream
 * via the local backend's authenticated `/api/adb/live-frame` endpoint.
 * Works over both USB ADB and Wireless ADB with zero third-party mirroring apps.
 */
export async function startHostAdbLiveStream({
  serial,
  authFetch,
  targetFps = 30,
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

  // Capture the first frame before exposing the stream so dimensions are exact
  // and connection failures surface immediately.
  await fetchAndDrawFrame();

  const stream = canvas.captureStream(Math.max(10, Math.min(60, targetFps)));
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
    const delay = Math.max(8, minIntervalMs - elapsed);
    timerId = window.setTimeout(() => {
      void loop();
    }, delay);
  };

  timerId = window.setTimeout(() => {
    void loop();
  }, 16);

  return {
    stream,
    width: canvas.width,
    height: canvas.height,
    stop,
  };
}
