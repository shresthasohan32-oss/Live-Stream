import { execFile, spawn, type ChildProcess } from 'node:child_process';
import type http from 'node:http';
import { promisify } from 'node:util';
import { WebSocket, WebSocketServer } from 'ws';
import { REMEMBER_COOKIE_NAME, getSessionUser } from './authStore.ts';
import { isAllowedRequestOrigin } from './oauthHelpers.ts';
import { getEffectiveEntitlements } from './platformStore.ts';
import { validateClientRequestCompliance } from './updateStore.ts';

const execFileAsync = promisify(execFile);
const SERIAL_REGEX = /^[A-Za-z0-9.:_\-]{3,128}$/;

const ALLOWED_KEYEVENTS = new Map<string, string>([
  ['BACK', 'KEYCODE_BACK'],
  ['HOME', 'KEYCODE_HOME'],
  ['RECENTS', 'KEYCODE_APP_SWITCH'],
  ['VOLUME_UP', 'KEYCODE_VOLUME_UP'],
  ['VOLUME_DOWN', 'KEYCODE_VOLUME_DOWN'],
  ['MUTE', 'KEYCODE_VOLUME_MUTE'],
  ['POWER', 'KEYCODE_POWER'],
  ['WAKE', 'KEYCODE_WAKEUP'],
  ['ENTER', 'KEYCODE_ENTER'],
  ['DEL', 'KEYCODE_DEL'],
  ['TAB', 'KEYCODE_TAB'],
  ['ESCAPE', 'KEYCODE_ESCAPE'],
]);

export interface AdbStreamWsDeps {
  resolveAdbBinary: () => string;
  checkAdb: () => Promise<{ available: boolean }>;
}

function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

/**
 * 16px macroblock alignment prevents encoder crashes / silent software fallbacks
 * on Qualcomm, Exynos, and older MediaTek H.264 hardware encoders.
 */
function align16(n: number): number {
  return Math.max(240, Math.round(n / 16) * 16);
}

function computeTargetSize(
  maxSize: number,
  aspectW: number,
  aspectH: number,
  nativeLongSide: number
): string | null {
  if (!Number.isFinite(maxSize) || maxSize <= 0) return null;
  // Never upscale past the phone's genuine native panel resolution
  const cappedLong = Math.min(nativeLongSide || 1920, Math.max(368, Math.min(3840, Math.round(maxSize))));
  const isPortrait = aspectH >= aspectW;
  if (isPortrait) {
    const h = align16(cappedLong);
    const w = align16((h * aspectW) / Math.max(1, aspectH));
    return `${w}x${h}`;
  }
  const w = align16(cappedLong);
  const h = align16((w * aspectH) / Math.max(1, aspectW));
  return `${w}x${h}`;
}

interface DisplayGeometry {
  panelShort: number;
  panelLong: number;
  landscape: boolean;
  deviceWidth: number;
  deviceHeight: number;
  maxRefreshRate: number;
}

interface DeviceProfilePayload {
  manufacturer: string;
  model: string;
  androidVersion: string;
  sdkInt: number | null;
  nativeWidth: number;
  nativeHeight: number;
  maxRefreshRate: number;
  memoryMb: number | null;
  supportedCodecs: string[];
}

async function safeShellProp(adbBin: string, serial: string, cmd: string[], timeout = 1200): Promise<string> {
  try {
    const { stdout } = await execFileAsync(adbBin, ['-s', serial, 'shell', ...cmd], {
      timeout,
      windowsHide: true,
      maxBuffer: 1024 * 1024,
    });
    return stdout.trim();
  } catch {
    return '';
  }
}

async function probeDisplayGeometry(adbBin: string, serial: string): Promise<DisplayGeometry> {
  let panelShort = 1080;
  let panelLong = 2400;
  let landscape = false;
  let maxRefreshRate = 60;

  const stdout = await safeShellProp(adbBin, serial, ['dumpsys', 'window', 'displays'], 1400);
  if (stdout) {
    const initMatch = stdout.match(/\binit=(\d{3,5})x(\d{3,5})\b/);
    const curMatch = stdout.match(/\bcur=(\d{3,5})x(\d{3,5})\b/);
    const rotMatch =
      stdout.match(/mCurrentRotation=ROTATION_(\d+)/) ||
      stdout.match(/SurfaceOrientation:\s*(\d+)/);

    if (initMatch) {
      const iw = Number(initMatch[1]);
      const ih = Number(initMatch[2]);
      if (iw > 0 && ih > 0) {
        panelShort = Math.min(iw, ih);
        panelLong = Math.max(iw, ih);
      }
    }
    if (curMatch) {
      const cw = Number(curMatch[1]);
      const ch = Number(curMatch[2]);
      if (cw > 0 && ch > 0) {
        if (!initMatch) {
          panelShort = Math.min(cw, ch);
          panelLong = Math.max(cw, ch);
        }
        landscape = cw > ch;
      }
    } else if (rotMatch) {
      const val = Number(rotMatch[1]);
      landscape = val === 90 || val === 270 || val === 1 || val === 3;
    }

    const fpsMatches = [...stdout.matchAll(/(?:refreshRate|fps)=([\d.]+)/gi)];
    for (const m of fpsMatches) {
      const val = Number(m[1]);
      if (Number.isFinite(val) && val > maxRefreshRate && val <= 240) {
        maxRefreshRate = Math.round(val);
      }
    }
  } else {
    const wmOut = await safeShellProp(adbBin, serial, ['wm', 'size'], 900);
    const matches = [...wmOut.matchAll(/(\d{3,5})x(\d{3,5})/g)];
    const last = matches[matches.length - 1];
    if (last) {
      const w = Number(last[1]);
      const h = Number(last[2]);
      if (w > 0 && h > 0) {
        panelShort = Math.min(w, h);
        panelLong = Math.max(w, h);
        landscape = w > h;
      }
    }
  }

  return {
    panelShort,
    panelLong,
    landscape,
    deviceWidth: landscape ? panelLong : panelShort,
    deviceHeight: landscape ? panelShort : panelLong,
    maxRefreshRate,
  };
}

async function probeDeviceProfile(
  adbBin: string,
  serial: string,
  geom: DisplayGeometry
): Promise<DeviceProfilePayload> {
  const [manufacturer, model, androidVersion, sdkRaw, memRaw, codecRaw] = await Promise.all([
    safeShellProp(adbBin, serial, ['getprop', 'ro.product.manufacturer'], 900),
    safeShellProp(adbBin, serial, ['getprop', 'ro.product.model'], 900),
    safeShellProp(adbBin, serial, ['getprop', 'ro.build.version.release'], 900),
    safeShellProp(adbBin, serial, ['getprop', 'ro.build.version.sdk'], 900),
    safeShellProp(adbBin, serial, ['cat', '/proc/meminfo'], 900),
    safeShellProp(adbBin, serial, ['dumpsys', 'media.player'], 1100),
  ]);

  let memoryMb: number | null = null;
  const memMatch = memRaw.match(/MemTotal:\s*(\d+)\s*kB/i);
  if (memMatch) {
    memoryMb = Math.round(Number(memMatch[1]) / 1024);
  }

  const supportedCodecs: string[] = ['h264'];
  const lowerCodecs = codecRaw.toLowerCase();
  if (/video\/hevc/.test(lowerCodecs)) supportedCodecs.push('h265');
  if (/video\/av01/.test(lowerCodecs)) supportedCodecs.push('av1');

  const sdkInt = /^\d+$/.test(sdkRaw) ? Number(sdkRaw) : null;
  return {
    manufacturer: manufacturer || 'Android',
    model: model || 'Android Device',
    androidVersion: androidVersion || 'Unknown',
    sdkInt,
    nativeWidth: geom.panelShort,
    nativeHeight: geom.panelLong,
    maxRefreshRate: geom.maxRefreshRate,
    memoryMb,
    supportedCodecs,
  };
}

async function probeCurrentOrientation(adbBin: string, serial: string): Promise<boolean | null> {
  const stdout = await safeShellProp(adbBin, serial, ['dumpsys', 'input'], 750);
  const m = stdout.match(/SurfaceOrientation:\s*(\d+)/);
  if (m) {
    const v = Number(m[1]);
    return v === 1 || v === 3;
  }
  return null;
}

interface EncoderAttempt {
  maxSize: number;
  bitrateMbps: number;
  reason?: string;
}

function buildFallbackLadder(
  requestedMaxSize: number,
  requestedBitrateMbps: number,
  nativeLongSide: number
): EncoderAttempt[] {
  const safeNative = Math.max(480, Math.min(3840, nativeLongSide || 1920));
  const clampedSize = Math.min(safeNative, Math.max(368, requestedMaxSize));
  const clampedBr = Math.max(1, Math.min(80, requestedBitrateMbps));

  const candidates: EncoderAttempt[] = [
    { maxSize: clampedSize, bitrateMbps: clampedBr },
  ];

  const steps: EncoderAttempt[] = [
    { maxSize: Math.min(safeNative, 1600), bitrateMbps: Math.min(clampedBr, 14), reason: 'Adjusted to 1600p/14 Mbps for device encoder compatibility.' },
    { maxSize: Math.min(safeNative, 1280), bitrateMbps: Math.min(clampedBr, 10), reason: 'Adjusted to 720p/10 Mbps for smooth playback on this phone.' },
    { maxSize: Math.min(safeNative, 848), bitrateMbps: Math.min(clampedBr, 5), reason: 'Adjusted to 480p/5 Mbps safe baseline for this encoder.' },
  ];

  for (const step of steps) {
    const duplicate = candidates.some(
      (c) => Math.abs(c.maxSize - step.maxSize) < 64 && Math.abs(c.bitrateMbps - step.bitrateMbps) < 1
    );
    if (!duplicate) candidates.push(step);
  }
  return candidates;
}

/**
 * Authenticated binary WebSocket endpoint (`/ws/adb-mirror`) engineered for
 * universal Android OEM compatibility (Infinix, Xiaomi/Redmi/POCO, Samsung,
 * Realme, OPPO, Vivo, and generic devices):
 *  - 16px macroblock-aligned dimensions (no upscaling past native panel)
 *  - Parallel hardware/device profile probe returned on `ready`
 *  - Staged encoder fallback ladder before ever falling back to PNG polling
 *  - Dynamic live `{ type: 'reconfigure', maxSize, bitrateMbps }` mid-session
 *  - Backpressure guard that requests clean re-sync instead of smearing P-frames
 */
export function attachAdbMirrorWebSocket(server: http.Server, deps: AdbStreamWsDeps): void {
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request, socket, head) => {
    const rawUrl = request.url || '';
    const pathname = rawUrl.split('?')[0];
    if (pathname !== '/ws/adb-mirror') return;

    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit('connection', ws, request);
    });
  });

  wss.on('connection', async (ws, request) => {
    let urlObj: URL;
    try {
      urlObj = new URL(request.url || '/ws/adb-mirror', 'http://127.0.0.1');
    } catch {
      ws.close(1008, 'Invalid URL');
      return;
    }

    const authHeader = request.headers.authorization;
    let token: string | undefined;
    let viaCookie = false;
    if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
      token = authHeader.slice(7).trim() || undefined;
    }
    if (!token) {
      const cookies = parseCookies(request.headers.cookie);
      token = cookies[REMEMBER_COOKIE_NAME];
      if (token) viaCookie = true;
    }
    if (!token) {
      const qToken = urlObj.searchParams.get('token');
      if (qToken) token = qToken.trim();
    }

    if (viaCookie && request.headers.origin && !isAllowedRequestOrigin(request.headers.origin)) {
      ws.close(1008, 'Invalid origin');
      return;
    }

    const session = getSessionUser(token);
    if (!session) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'error', code: 'UNAUTHORIZED', message: 'Please sign in again.' }));
      }
      ws.close(1008, 'Authentication required');
      return;
    }

    const clientVersion =
      urlObj.searchParams.get('v') ||
      (typeof request.headers['x-client-version'] === 'string'
        ? request.headers['x-client-version']
        : null);
    const versionCompliance = validateClientRequestCompliance(clientVersion);
    if (!versionCompliance.allowed) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(
          JSON.stringify({
            type: 'error',
            code: versionCompliance.code || 'UPDATE_REQUIRED',
            updateRequired: true,
            requiredVersion: versionCompliance.latestVersion,
            message: versionCompliance.message,
          })
        );
      }
      ws.close(4426, 'Update required');
      return;
    }

    const serial = (urlObj.searchParams.get('serial') || '').trim();
    if (!serial || !SERIAL_REGEX.test(serial)) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'error', code: 'BAD_SERIAL', message: 'Select a valid Android device.' }));
      }
      ws.close(1008, 'Invalid serial');
      return;
    }

    const planCapMaxSizeMap: Record<'720p' | '1080p' | '1440p' | '2160p', number> = {
      '720p': 1280,
      '1080p': 1920,
      '1440p': 2560,
      '2160p': 3840,
    };
    const { plan: userPlan } = getEffectiveEntitlements(session.user.id, session.user.role);
    const planMaxSize = planCapMaxSizeMap[userPlan.entitlements.maxResolution] ?? 1280;
    const planMaxFps = userPlan.entitlements.maxFps ?? 30;
    const planMaxBitrate =
      userPlan.id === 'PRO_MAX' ? 80 : userPlan.id === 'PRO' ? 45 : userPlan.id === 'STANDARD' ? 24 : 10;

    let maxSizeParam = Math.max(
      368,
      Math.min(planMaxSize, Number(urlObj.searchParams.get('maxSize')) || Math.min(1280, planMaxSize))
    );
    let bitrateMbps = Math.max(
      1,
      Math.min(planMaxBitrate, Number(urlObj.searchParams.get('bitrate')) || Math.min(12, planMaxBitrate))
    );
    let requestedFps = Math.max(
      15,
      Math.min(planMaxFps, Number(urlObj.searchParams.get('fps')) || Math.min(60, planMaxFps))
    );

    const adb = await deps.checkAdb();
    if (!adb.available) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'error', code: 'NO_ADB', message: 'ADB is not available on this host.' }));
      }
      ws.close(1011, 'ADB unavailable');
      return;
    }

    const adbBin = deps.resolveAdbBinary();
    let closed = false;
    let currentProc: ChildProcess | null = null;
    let inputShellProc: ChildProcess | null = null;
    let restartTimer: NodeJS.Timeout | null = null;
    let orientationTimer: NodeJS.Timeout | null = null;
    let orientationBusy = false;
    let sentAnyBytes = false;
    let sentBytesThisProc = false;
    let backpressureActive = false;

    const geom = await probeDisplayGeometry(adbBin, serial);
    if (closed || ws.readyState !== WebSocket.OPEN) return;
    const deviceProfile = await probeDeviceProfile(adbBin, serial, geom);
    if (closed || ws.readyState !== WebSocket.OPEN) return;

    let currentPlanMaxFps = planMaxFps;
    let appliedFps = Math.max(15, Math.min(currentPlanMaxFps, geom.maxRefreshRate || 60, requestedFps));
    let currentLandscape = geom.landscape;
    let deviceWidth = geom.deviceWidth;
    let deviceHeight = geom.deviceHeight;
    let ladder = buildFallbackLadder(maxSizeParam, bitrateMbps, geom.panelLong);
    let ladderIndex = 0;
    let activeAttempt = ladder[0];
    let sizeArg = computeTargetSize(activeAttempt.maxSize, deviceWidth, deviceHeight, geom.panelLong);
    let bitrateBps = Math.round(activeAttempt.bitrateMbps * 1_000_000);
    let lastBackpressureRestartAt = 0;

    const ensureInputShell = () => {
      if (closed) return null;
      if (inputShellProc && inputShellProc.exitCode === null && inputShellProc.stdin?.writable) {
        return inputShellProc;
      }
      try {
        const proc = spawn(adbBin, ['-s', serial, 'shell'], {
          windowsHide: true,
          stdio: ['pipe', 'ignore', 'ignore'],
        });
        proc.on('exit', () => {
          if (inputShellProc === proc) inputShellProc = null;
        });
        proc.on('error', () => {
          if (inputShellProc === proc) inputShellProc = null;
        });
        inputShellProc = proc;
        return proc;
      } catch {
        return null;
      }
    };

    const writeShellCommand = (cmd: string) => {
      const sh = ensureInputShell();
      if (!sh || !sh.stdin?.writable) return;
      try {
        sh.stdin.write(`${cmd}\n`);
      } catch {
        // ignore transient write errors
      }
    };

    const cleanupStreamProc = () => {
      if (restartTimer) {
        clearTimeout(restartTimer);
        restartTimer = null;
      }
      if (currentProc) {
        const proc = currentProc;
        currentProc = null;
        try {
          proc.stdout?.removeAllListeners();
          proc.stderr?.removeAllListeners();
          proc.removeAllListeners();
          if (!proc.killed) {
            proc.kill('SIGTERM');
            const killTimer = setTimeout(() => {
              try {
                if (proc.exitCode === null) proc.kill('SIGKILL');
              } catch {
                // ignore
              }
            }, 350);
            if (typeof killTimer.unref === 'function') killTimer.unref();
          }
        } catch {
          // ignore
        }
      }
    };

    const closeAll = () => {
      if (closed) return;
      closed = true;
      if (orientationTimer) {
        clearInterval(orientationTimer);
        orientationTimer = null;
      }
      cleanupStreamProc();
      if (inputShellProc) {
        const sh = inputShellProc;
        inputShellProc = null;
        try {
          sh.stdin?.end('exit\n');
          if (!sh.killed) sh.kill('SIGTERM');
        } catch {
          // ignore
        }
      }
    };

    ws.on('close', closeAll);
    ws.on('error', closeAll);

    const sendMeta = (
      eventType: 'ready' | 'rotation' | 'reconfigured' | 'encoder-fallback',
      extra?: Record<string, unknown>
    ) => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(
          JSON.stringify({
            type: eventType,
            codec: 'h264',
            size: sizeArg || 'native',
            maxSize: activeAttempt.maxSize,
            bitrateMbps: activeAttempt.bitrateMbps,
            bitrateBps,
            appliedFps,
            maxFps: currentPlanMaxFps,
            landscape: currentLandscape,
            deviceWidth,
            deviceHeight,
            profile: deviceProfile,
            ...(extra || {}),
          })
        );
      }
    };

    let consecutiveFastExits = 0;

    const startScreenrecord = (metaEvent?: 'rotation' | 'reconfigured' | 'encoder-fallback', reason?: string) => {
      if (closed || ws.readyState !== WebSocket.OPEN) return;
      cleanupStreamProc();
      sentBytesThisProc = false;
      backpressureActive = false;
      sizeArg = computeTargetSize(activeAttempt.maxSize, deviceWidth, deviceHeight, geom.panelLong);
      bitrateBps = Math.round(activeAttempt.bitrateMbps * 1_000_000);

      if (metaEvent) {
        sendMeta(metaEvent, reason ? { reason } : undefined);
      }

      const args = [
        '-s',
        serial,
        'exec-out',
        'screenrecord',
        '--output-format=h264',
        `--bit-rate=${bitrateBps}`,
        '--time-limit=180',
      ];
      if (sizeArg) {
        args.push(`--size=${sizeArg}`);
      }
      args.push('-');

      const startedAt = Date.now();
      const proc = spawn(adbBin, args, {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      currentProc = proc;
      let stderrBuf = '';

      proc.stdout?.on('data', (chunk: Buffer) => {
        if (closed || ws.readyState !== WebSocket.OPEN) return;
        if (!sentAnyBytes && chunk.length > 0) {
          sentAnyBytes = true;
          sentBytesThisProc = true;
          sendMeta('ready');
        } else if (!sentBytesThisProc && chunk.length > 0) {
          sentBytesThisProc = true;
        }
        // Prevent bufferbloat (cap WebSocket buffer at 384 KB) and recover cleanly on keyframe sync
        if (ws.bufferedAmount > 384_000) {
          if (!backpressureActive && Date.now() - lastBackpressureRestartAt > 1600) {
            backpressureActive = true;
            lastBackpressureRestartAt = Date.now();
            restartTimer = setTimeout(() => {
              if (!closed && ws.readyState === WebSocket.OPEN) {
                startScreenrecord('reconfigured', 'Dropped stale buffered frames — refreshing keyframe sync.');
              }
            }, 90);
          }
          return;
        }
        backpressureActive = false;
        ws.send(chunk, { binary: true });
      });

      proc.stderr?.on('data', (chunk: Buffer) => {
        if (stderrBuf.length < 512) {
          stderrBuf += chunk.toString('utf8');
        }
      });

      proc.on('error', () => {
        if (closed) return;
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(
            JSON.stringify({
              type: 'error',
              code: 'H264_UNAVAILABLE',
              message: 'Fast video stream unavailable on this device.',
            })
          );
        }
        ws.close(1011, 'stream error');
      });

      proc.on('close', () => {
        if (closed || ws.readyState !== WebSocket.OPEN) return;
        const ranMs = Date.now() - startedAt;
        const lowerErr = stderrBuf.toLowerCase();
        if (/not found|offline|unauthorized|no devices|protocol fault/.test(lowerErr)) {
          ws.send(
            JSON.stringify({
              type: 'error',
              code: 'DEVICE_DISCONNECTED',
              message: 'Phone disconnected (USB cable unplugged or ADB went offline).',
            })
          );
          ws.close(1011, 'device disconnected');
          return;
        }

        if (!sentBytesThisProc || ranMs < 1500) {
          // Try next safer encoder tier before abandoning H.264 completely
          if (!sentBytesThisProc && ladderIndex + 1 < ladder.length) {
            ladderIndex += 1;
            activeAttempt = ladder[ladderIndex];
            restartTimer = setTimeout(() => {
              startScreenrecord(
                'encoder-fallback',
                activeAttempt.reason || 'Stepped down encoder settings for compatibility.'
              );
            }, 60);
            return;
          }

          consecutiveFastExits += 1;
          if (!sentAnyBytes || consecutiveFastExits >= 2) {
            ws.send(
              JSON.stringify({
                type: 'error',
                code: 'H264_UNAVAILABLE',
                message: stderrBuf.trim() || 'Fast video stream unavailable on this device.',
              })
            );
            ws.close(1011, 'screenrecord unsupported');
            return;
          }
        } else {
          consecutiveFastExits = 0;
        }

        restartTimer = setTimeout(() => {
          startScreenrecord();
        }, 40);
      });
    };

    // Handle low-latency touch/swipe/keyevent/text + LIVE reconfigure commands
    ws.on('message', (raw, isBinary) => {
      if (closed || isBinary) return;
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(raw.toString()) as Record<string, unknown>;
      } catch {
        return;
      }
      const type = typeof msg.type === 'string' ? msg.type : '';
      if (type === 'reconfigure') {
        const latestPlan = getEffectiveEntitlements(session.user.id, session.user.role).plan;
        const capSize = planCapMaxSizeMap[latestPlan.entitlements.maxResolution] ?? 1280;
        currentPlanMaxFps = latestPlan.entitlements.maxFps ?? 30;
        const capBitrate =
          latestPlan.id === 'PRO_MAX' ? 80 : latestPlan.id === 'PRO' ? 45 : latestPlan.id === 'STANDARD' ? 24 : 10;
        const nextSize = Number(msg.maxSize);
        const nextBr = Number(msg.bitrateMbps);
        const nextFps = Number(msg.fps);
        let changed = false;
        let clampedByPlan = false;
        if (Number.isFinite(nextSize) && nextSize >= 360 && nextSize <= 3840) {
          const requestedBounded = Math.min(geom.panelLong, Math.round(nextSize));
          if (requestedBounded > capSize) clampedByPlan = true;
          maxSizeParam = Math.min(capSize, requestedBounded);
          changed = true;
        }
        if (Number.isFinite(nextBr) && nextBr >= 1 && nextBr <= 80) {
          const brBounded = Math.round(nextBr);
          if (brBounded > capBitrate) clampedByPlan = true;
          bitrateMbps = Math.min(capBitrate, brBounded);
          changed = true;
        }
        if (Number.isFinite(nextFps) && nextFps >= 15 && nextFps <= 240) {
          const fpsBounded = Math.min(geom.maxRefreshRate || 120, Math.round(nextFps));
          if (fpsBounded > currentPlanMaxFps) clampedByPlan = true;
          requestedFps = Math.min(currentPlanMaxFps, fpsBounded);
          appliedFps = Math.max(15, requestedFps);
          changed = true;
        }
        if (changed) {
          ladder = buildFallbackLadder(maxSizeParam, bitrateMbps, geom.panelLong);
          ladderIndex = 0;
          activeAttempt = ladder[0];
          startScreenrecord(
            'reconfigured',
            clampedByPlan
              ? `Capped stream to ${latestPlan.name} plan limit (${latestPlan.entitlements.maxResolution}, ${currentPlanMaxFps} FPS).`
              : 'Live quality settings applied.'
          );
        }
        return;
      }
      if (type === 'request-sync') {
        startScreenrecord('reconfigured', 'Refreshing keyframe sync.');
        return;
      }
      if (type === 'tap') {
        const x = Math.round(Number(msg.x));
        const y = Math.round(Number(msg.y));
        if (Number.isFinite(x) && Number.isFinite(y) && x >= 0 && y >= 0 && x <= 8192 && y <= 8192) {
          writeShellCommand(`input tap ${x} ${y}`);
        }
      } else if (type === 'swipe') {
        const x1 = Math.round(Number(msg.x1));
        const y1 = Math.round(Number(msg.y1));
        const x2 = Math.round(Number(msg.x2));
        const y2 = Math.round(Number(msg.y2));
        const duration = Math.max(40, Math.min(2000, Math.round(Number(msg.duration ?? 200))));
        if ([x1, y1, x2, y2].every((v) => Number.isFinite(v) && v >= 0 && v <= 8192)) {
          writeShellCommand(`input swipe ${x1} ${y1} ${x2} ${y2} ${duration}`);
        }
      } else if (type === 'keyevent') {
        const key = typeof msg.key === 'string' ? msg.key.toUpperCase() : '';
        const mapped = ALLOWED_KEYEVENTS.get(key);
        if (mapped) {
          writeShellCommand(`input keyevent ${mapped}`);
        }
      } else if (type === 'text') {
        const rawText = typeof msg.text === 'string' ? msg.text : '';
        const safeText = rawText
          .replace(/[^a-zA-Z0-9 .,!?@_\-:/+=]/g, '')
          .slice(0, 120)
          .replace(/ /g, '%s');
        if (safeText) {
          writeShellCommand(`input text ${safeText}`);
        }
      }
    });

    orientationTimer = setInterval(async () => {
      if (closed || orientationBusy || !sentAnyBytes) return;
      orientationBusy = true;
      try {
        const nextLandscape = await probeCurrentOrientation(adbBin, serial);
        if (!closed && nextLandscape !== null && nextLandscape !== currentLandscape) {
          currentLandscape = nextLandscape;
          deviceWidth = currentLandscape ? geom.panelLong : geom.panelShort;
          deviceHeight = currentLandscape ? geom.panelShort : geom.panelLong;
          startScreenrecord('rotation');
        }
      } finally {
        orientationBusy = false;
      }
    }, 950);

    ensureInputShell();
    startScreenrecord();
  });
}
