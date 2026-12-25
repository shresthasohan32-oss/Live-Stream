import { Adb, AdbDaemonTransport } from '@yume-chan/adb';
import AdbWebCredentialStore from '@yume-chan/adb-credential-web';
import { AdbDaemonWebUsbDeviceManager } from '@yume-chan/adb-daemon-webusb';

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

export interface WebUsbMirrorHandle {
  stream: MediaStream;
  width: number;
  height: number;
  stop: () => void;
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

  // Check Permissions-Policy / Feature-Policy header safely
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

  // Calling getDevices() requires no user gesture and surfaces iframe permissions-policy blocks immediately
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

function drawFramebufferToCanvas(
  fb: Awaited<ReturnType<Adb['framebuffer']>>,
  canvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
  reusableImageData: { current: ImageData | null }
) {
  const { width, height, bpp, red_offset, green_offset, blue_offset, alpha_offset, data } = fb;
  if (width <= 0 || height <= 0) return;
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
    reusableImageData.current = ctx.createImageData(width, height);
  }
  const imgData =
    reusableImageData.current &&
    reusableImageData.current.width === width &&
    reusableImageData.current.height === height
      ? reusableImageData.current
      : ctx.createImageData(width, height);
  reusableImageData.current = imgData;

  const out = imgData.data;
  const bytesPerPixel = Math.max(3, Math.round(bpp / 8));
  const rByte = Math.floor(red_offset / 8);
  const gByte = Math.floor(green_offset / 8);
  const bByte = Math.floor(blue_offset / 8);
  const aByte = Math.floor(alpha_offset / 8);
  const pixelCount = width * height;

  if (bytesPerPixel === 4 && rByte === 0 && gByte === 1 && bByte === 2) {
    const len = Math.min(out.length, data.length);
    out.set(data.subarray(0, len));
  } else {
    for (let i = 0; i < pixelCount; i++) {
      const srcIdx = i * bytesPerPixel;
      const dstIdx = i * 4;
      if (srcIdx + bytesPerPixel > data.length) break;
      out[dstIdx] = data[srcIdx + rByte] ?? 0;
      out[dstIdx + 1] = data[srcIdx + gByte] ?? 0;
      out[dstIdx + 2] = data[srcIdx + bByte] ?? 0;
      out[dstIdx + 3] = bytesPerPixel === 4 ? data[srcIdx + aByte] ?? 255 : 255;
    }
  }

  ctx.putImageData(imgData, 0, 0);
}

export async function startWebUsbLiveStream(
  adb: Adb,
  targetFps = 30
): Promise<WebUsbMirrorHandle> {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) {
    throw new Error('2D canvas context is unavailable in this browser.');
  }

  let useScreencapFallback = false;
  const reusableImageData: { current: ImageData | null } = { current: null };

  const captureOneFrame = async () => {
    if (!useScreencapFallback) {
      try {
        const fb = await adb.framebuffer();
        drawFramebufferToCanvas(fb, canvas, ctx, reusableImageData);
        return;
      } catch {
        useScreencapFallback = true;
      }
    }
    const blob = await captureWebUsbScreenshot(adb);
    const bitmap = await createImageBitmap(blob);
    if (canvas.width !== bitmap.width || canvas.height !== bitmap.height) {
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
    }
    ctx.drawImage(bitmap, 0, 0);
    bitmap.close();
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
        return canvas.captureStream(Math.max(15, Math.min(120, targetFps)));
      })();

  if (canRequestFrame) {
    manualTrack?.requestFrame?.();
  }
  let stopped = false;

  const loop = async () => {
    while (!stopped) {
      const started = performance.now();
      try {
        await captureOneFrame();
        if (canRequestFrame) {
          manualTrack?.requestFrame?.();
        }
      } catch {
        stopped = true;
        break;
      }
      const elapsed = performance.now() - started;
      const minInterval = 1000 / Math.max(10, Math.min(120, targetFps));
      const waitMs = Math.max(0, minInterval - elapsed);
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
    stop: () => {
      stopped = true;
      stream.getTracks().forEach((t) => t.stop());
    },
  };
}
