import { execFile, spawn, type ChildProcess } from 'node:child_process';
import type http from 'node:http';
import { promisify } from 'node:util';
import { WebSocket, WebSocketServer } from 'ws';
import { REMEMBER_COOKIE_NAME, getSessionUser } from './authStore.ts';
import { isAllowedRequestOrigin } from './oauthHelpers.ts';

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

function align8(n: number): number {
  return Math.max(240, Math.round(n / 8) * 8);
}

function computeTargetSize(maxSize: number, aspectW = 9, aspectH = 20): string | null {
  if (!Number.isFinite(maxSize) || maxSize <= 0) return null;
  const clamped = Math.max(480, Math.min(1920, Math.round(maxSize)));
  const isPortrait = aspectH >= aspectW;
  if (isPortrait) {
    const h = align8(clamped);
    const w = align8((h * aspectW) / aspectH);
    return `${w}x${h}`;
  }
  const w = align8(clamped);
  const h = align8((w * aspectH) / aspectW);
  return `${w}x${h}`;
}

interface DisplayGeometry {
  panelShort: number;
  panelLong: number;
  landscape: boolean;
  deviceWidth: number;
  deviceHeight: number;
}

async function probeDisplayGeometry(adbBin: string, serial: string): Promise<DisplayGeometry> {
  let panelShort = 1080;
  let panelLong = 2400;
  let landscape = false;

  try {
    const { stdout } = await execFileAsync(adbBin, ['-s', serial, 'shell', 'dumpsys', 'window', 'displays'], {
      timeout: 1200,
      windowsHide: true,
      maxBuffer: 1024 * 1024,
    });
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
  } catch {
    // Fallback to quick wm size check
    try {
      const { stdout } = await execFileAsync(adbBin, ['-s', serial, 'shell', 'wm', 'size'], {
        timeout: 800,
        windowsHide: true,
      });
      const matches = [...stdout.matchAll(/(\d{3,5})x(\d{3,5})/g)];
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
    } catch {
      // keep safe 1080x2400 defaults
    }
  }

  return {
    panelShort,
    panelLong,
    landscape,
    deviceWidth: landscape ? panelLong : panelShort,
    deviceHeight: landscape ? panelShort : panelLong,
  };
}

async function probeCurrentOrientation(adbBin: string, serial: string): Promise<boolean | null> {
  try {
    const { stdout } = await execFileAsync(adbBin, ['-s', serial, 'shell', 'dumpsys', 'input'], {
      timeout: 700,
      windowsHide: true,
      maxBuffer: 512 * 1024,
    });
    const m = stdout.match(/SurfaceOrientation:\s*(\d+)/);
    if (m) {
      const v = Number(m[1]);
      return v === 1 || v === 3;
    }
  } catch {
    // ignore transient poll timeout
  }
  return null;
}

/**
 * Attaches an authenticated binary WebSocket endpoint (`/ws/adb-mirror`) that:
 * 1) Streams real hardware-encoded H.264 video from `adb exec-out screenrecord`.
 * 2) Auto-detects portrait <-> landscape orientation changes and re-frames Full HD cleanly with zero letterbox bars.
 * 3) Provides an interactive low-latency persistent `adb shell` input channel for instant tap/swipe/key dispatch.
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

    const serial = (urlObj.searchParams.get('serial') || '').trim();
    if (!serial || !SERIAL_REGEX.test(serial)) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'error', code: 'BAD_SERIAL', message: 'Select a valid Android device.' }));
      }
      ws.close(1008, 'Invalid serial');
      return;
    }

    const maxSizeParam = Math.max(480, Math.min(1920, Number(urlObj.searchParams.get('maxSize')) || 1920));
    const bitrateMbps = Math.max(4, Math.min(30, Number(urlObj.searchParams.get('bitrate')) || 20));
    const bitrateBps = Math.round(bitrateMbps * 1_000_000);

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

    const geom = await probeDisplayGeometry(adbBin, serial);
    if (closed || ws.readyState !== WebSocket.OPEN) return;

    let currentLandscape = geom.landscape;
    let deviceWidth = geom.deviceWidth;
    let deviceHeight = geom.deviceHeight;
    let sizeArg = computeTargetSize(maxSizeParam, deviceWidth, deviceHeight);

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

    // Handle low-latency touch / swipe / keyevent / text commands over WebSocket -> persistent adb shell
    ws.on('message', (raw, isBinary) => {
      if (closed || isBinary) return;
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(raw.toString()) as Record<string, unknown>;
      } catch {
        return;
      }
      const type = typeof msg.type === 'string' ? msg.type : '';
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

    const sendMeta = (eventType: 'ready' | 'rotation') => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(
          JSON.stringify({
            type: eventType,
            codec: 'h264',
            size: sizeArg || 'native',
            bitrateBps,
            landscape: currentLandscape,
            deviceWidth,
            deviceHeight,
          })
        );
      }
    };

    let consecutiveFastExits = 0;

    const startScreenrecord = () => {
      if (closed || ws.readyState !== WebSocket.OPEN) return;
      cleanupStreamProc();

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
          sendMeta('ready');
        }
        if (ws.bufferedAmount > 4_000_000) return;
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

        if (!sentAnyBytes || ranMs < 1500) {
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

    // Lightweight background orientation watcher: switches portrait <-> landscape Full HD automatically
    orientationTimer = setInterval(async () => {
      if (closed || orientationBusy || !sentAnyBytes) return;
      orientationBusy = true;
      try {
        const nextLandscape = await probeCurrentOrientation(adbBin, serial);
        if (!closed && nextLandscape !== null && nextLandscape !== currentLandscape) {
          currentLandscape = nextLandscape;
          deviceWidth = currentLandscape ? geom.panelLong : geom.panelShort;
          deviceHeight = currentLandscape ? geom.panelShort : geom.panelLong;
          sizeArg = computeTargetSize(maxSizeParam, deviceWidth, deviceHeight);
          sendMeta('rotation');
          startScreenrecord();
        }
      } finally {
        orientationBusy = false;
      }
    }, 950);

    ensureInputShell();
    startScreenrecord();
  });
}
