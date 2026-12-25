import { spawn, type ChildProcess } from 'node:child_process';
import type http from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { REMEMBER_COOKIE_NAME, getSessionUser } from './authStore.ts';
import { isAllowedRequestOrigin } from './oauthHelpers.ts';

const SERIAL_REGEX = /^[A-Za-z0-9.:_\-]{3,128}$/;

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
  const v = Math.max(240, Math.round(n / 8) * 8);
  return v;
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

/**
 * Attaches an authenticated binary WebSocket endpoint (`/ws/adb-mirror`) that
 * streams real hardware-encoded H.264 video directly from `adb exec-out screenrecord`.
 * Automatically restarts before Android's 180s screenrecord limit for continuous mirroring.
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

    // Authenticate using Authorization header or HttpOnly session cookie (same origin)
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

    const maxSizeParam = Number(urlObj.searchParams.get('maxSize')) || 1280;
    const bitrateMbps = Math.max(2, Math.min(30, Number(urlObj.searchParams.get('bitrate')) || 8));
    const bitrateBps = Math.round(bitrateMbps * 1_000_000);
    const widthHint = Number(urlObj.searchParams.get('w')) || 0;
    const heightHint = Number(urlObj.searchParams.get('h')) || 0;

    const adb = await deps.checkAdb();
    if (!adb.available) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'error', code: 'NO_ADB', message: 'ADB is not available on this host.' }));
      }
      ws.close(1011, 'ADB unavailable');
      return;
    }

    let closed = false;
    let currentProc: ChildProcess | null = null;
    let restartTimer: NodeJS.Timeout | null = null;
    let sentAnyBytes = false;
    let sizeArg: string | null =
      widthHint > 0 && heightHint > 0
        ? computeTargetSize(maxSizeParam, widthHint, heightHint)
        : null;

    const cleanupProc = () => {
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
            }, 400);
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
      cleanupProc();
    };

    ws.on('close', closeAll);
    ws.on('error', closeAll);

    // Best-effort quick resolution check so we encode at the phone's real aspect ratio
    const adbBin = deps.resolveAdbBinary();
    const resolveSizeIfNeeded = (): Promise<void> => {
      if (sizeArg) return Promise.resolve();
      return new Promise((resolve) => {
        const proc = spawn(adbBin, ['-s', serial, 'shell', 'wm', 'size'], {
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'ignore'],
        });
        let out = '';
        const timer = setTimeout(() => {
          try { proc.kill('SIGTERM'); } catch { /* ignore */ }
          resolve();
        }, 800);
        proc.stdout?.on('data', (chunk: Buffer) => {
          out += chunk.toString('utf8');
        });
        proc.on('close', () => {
          clearTimeout(timer);
          // Prefer Override size if present, else Physical size
          const matches = [...out.matchAll(/(\d{3,5})x(\d{3,5})/g)];
          const last = matches[matches.length - 1];
          if (last) {
            const w = Number(last[1]);
            const h = Number(last[2]);
            if (w > 0 && h > 0) {
              sizeArg = computeTargetSize(maxSizeParam, w, h);
            }
          }
          resolve();
        });
        proc.on('error', () => {
          clearTimeout(timer);
          resolve();
        });
      });
    };

    await resolveSizeIfNeeded();
    if (closed || ws.readyState !== WebSocket.OPEN) return;

    const sendReadyMeta = () => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(
          JSON.stringify({
            type: 'ready',
            codec: 'h264',
            size: sizeArg || 'native',
            bitrateBps,
          })
        );
      }
    };

    let consecutiveFastExits = 0;

    const startScreenrecord = () => {
      if (closed || ws.readyState !== WebSocket.OPEN) return;
      cleanupProc();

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
          sendReadyMeta();
        }
        // Guard only against multi-megabyte socket stalls so Full HD keyframes stay intact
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

        // If screenrecord exited right away without sending bytes, tell client to fallback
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

        // Seamless restart after Android's 180s screenrecord limit or rotation
        restartTimer = setTimeout(() => {
          startScreenrecord();
        }, 60);
      });
    };

    startScreenrecord();
  });
}
