import crypto from 'node:crypto';
import type http from 'node:http';
import type express from 'express';
import QRCode from 'qrcode';
import { WebSocket, WebSocketServer } from 'ws';
import { getRedirectUri } from './oauthHelpers.ts';
import {
  discoverNetworkInterfaces,
  getPreferredLanIpv4,
  verifyLanReachability,
} from './networkDiscovery.ts';
import { validateClientRequestCompliance } from './updateStore.ts';

export type MirrorDirection = 'android_to_pc' | 'pc_to_android' | 'bidirectional';

interface CompanionRoom {
  code: string;
  userId: string;
  createdAt: number;
  expiresAt: number;
  lastActivityAt: number;
  direction: MirrorDirection;
  hostSocket: WebSocket | null;
  phoneSocket: WebSocket | null;
  phoneInfo: {
    id?: string;
    name?: string;
    platform?: string;
    resolution?: string;
    batteryLevel?: number | null;
    localIp?: string | null;
  } | null;
}

const ROOM_TTL_MS = 30 * 60 * 1000;
const rooms = new Map<string, CompanionRoom>();
let pruneTimerStarted = false;

function isLoopbackHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return lower === 'localhost' || lower === '127.0.0.1' || lower === '::1' || lower === '[::1]';
}

function rewriteLoopbackUrlToLan(rawUrl: string): {
  url: string;
  lanIp: string | null;
  isLoopbackOnly: boolean;
} {
  try {
    const parsed = new URL(rawUrl);
    if (!isLoopbackHost(parsed.hostname)) {
      return { url: parsed.toString().replace(/\/+$/, ''), lanIp: getPreferredLanIpv4(), isLoopbackOnly: false };
    }
    const lanIp = getPreferredLanIpv4();
    if (!lanIp) {
      return { url: parsed.toString().replace(/\/+$/, ''), lanIp: null, isLoopbackOnly: true };
    }
    parsed.hostname = lanIp;
    return { url: parsed.toString().replace(/\/+$/, ''), lanIp, isLoopbackOnly: false };
  } catch {
    return { url: rawUrl, lanIp: null, isLoopbackOnly: false };
  }
}

function getIceConfigFromEnv(): {
  iceServers: Array<{ urls: string | string[]; username?: string; credential?: string }>;
  hasTurn: boolean;
  stunConfigured: boolean;
  note: string;
} {
  const rawStun = (process.env.WEBRTC_STUN_URLS || '').trim();
  const stunUrls = rawStun
    ? rawStun
        .split(',')
        .map((s) => s.trim())
        .filter((s) => /^stuns?:/i.test(s))
    : ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'];

  const iceServers: Array<{ urls: string | string[]; username?: string; credential?: string }> = [];
  if (stunUrls.length > 0) {
    iceServers.push({ urls: stunUrls });
  }

  const turnUrl = (process.env.WEBRTC_TURN_URL || '').trim();
  const turnUsername = (process.env.WEBRTC_TURN_USERNAME || '').trim();
  const turnCredential = (process.env.WEBRTC_TURN_CREDENTIAL || '').trim();
  const hasTurn = Boolean(turnUrl && /^turns?:/i.test(turnUrl) && turnUsername && turnCredential);

  if (hasTurn) {
    iceServers.push({
      urls: turnUrl.split(',').map((s) => s.trim()).filter(Boolean),
      username: turnUsername,
      credential: turnCredential,
    });
  }

  return {
    iceServers,
    hasTurn,
    stunConfigured: stunUrls.length > 0,
    note: hasTurn
      ? 'Direct LAN host candidates are prioritized first; configured TURN relay is available as fallback.'
      : 'Direct LAN host candidates and STUN are active. Set WEBRTC_TURN_URL, WEBRTC_TURN_USERNAME, and WEBRTC_TURN_CREDENTIAL to enable cross-NAT TURN fallback.',
  };
}

function pruneExpiredRooms() {
  const now = Date.now();
  for (const [code, room] of rooms.entries()) {
    if (room.expiresAt <= now) {
      try {
        room.hostSocket?.close(1000, 'Room expired');
        room.phoneSocket?.close(1000, 'Room expired');
      } catch {
        // ignore
      }
      rooms.delete(code);
    }
  }
}

function ensurePruneTimer() {
  if (pruneTimerStarted) return;
  pruneTimerStarted = true;
  const timer = setInterval(pruneExpiredRooms, 60_000);
  if (typeof timer.unref === 'function') timer.unref();
}

function sendJson(ws: WebSocket | null | undefined, payload: Record<string, unknown>) {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  try {
    ws.send(JSON.stringify(payload));
  } catch {
    // ignore closed write
  }
}

const FORWARDED_SIGNAL_TYPES = new Set([
  'offer',
  'answer',
  'ice-candidate',
  'stream-started',
  'stream-stopped',
  'capture-error',
  'direction-change',
  'pc-stream-offer',
  'pc-stream-answer',
  'pc-stream-stop',
  'voice-offer',
  'voice-answer',
  'voice-ice',
  'voice-state',
  'companion-ping',
  'companion-pong',
  'stats-report',
  'control-hint',
  'reconnect-request',
]);

export function registerCompanionRoutesAndWs(
  app: express.Application,
  server: http.Server,
  requireAuth: express.RequestHandler
) {
  ensurePruneTimer();

  // Real active LAN interface discovery & diagnostics
  app.get('/api/network/interfaces', requireAuth, (_req, res) => {
    res.json(discoverNetworkInterfaces());
  });

  // Verify subnet alignment & optional TCP port reachability to a real Android IP
  app.post('/api/network/verify-reachability', requireAuth, async (req, res) => {
    const rawIp =
      typeof req.body?.targetIp === 'string'
        ? req.body.targetIp
        : typeof req.body?.ip === 'string'
          ? req.body.ip
          : '';
    const targetIp = rawIp.trim();
    const port =
      req.body?.port !== undefined && req.body?.port !== '' && req.body?.port !== null
        ? Number(req.body.port)
        : null;
    try {
      const result = await verifyLanReachability(targetIp, Number.isFinite(port) ? port : null);
      res.json(result);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Reachability check failed.',
      });
    }
  });

  // WebRTC ICE server configuration (direct LAN first, env-driven STUN/TURN — no hardcoded secrets)
  app.get('/api/webrtc/ice-config', (_req, res) => {
    res.json(getIceConfigFromEnv());
  });

  // Generate 6-digit QR & bidirectional WebRTC Wireless Mirror pairing room
  app.post('/api/companion/session', requireAuth, async (req, res) => {
    pruneExpiredRooms();
    const authUser = (req as express.Request & { authUser?: { id: string } }).authUser;
    if (!authUser) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }

    const rawDirection = typeof req.body?.direction === 'string' ? req.body.direction : 'android_to_pc';
    const direction: MirrorDirection =
      rawDirection === 'pc_to_android' || rawDirection === 'bidirectional'
        ? rawDirection
        : 'android_to_pc';

    let code = '';
    for (let i = 0; i < 8; i++) {
      const candidate = String(crypto.randomInt(100000, 999999));
      if (!rooms.has(candidate)) {
        code = candidate;
        break;
      }
    }
    if (!code) code = String(crypto.randomInt(100000, 999999));

    const now = Date.now();
    const room: CompanionRoom = {
      code,
      userId: authUser.id,
      createdAt: now,
      expiresAt: now + ROOM_TTL_MS,
      lastActivityAt: now,
      direction,
      hostSocket: null,
      phoneSocket: null,
      phoneInfo: null,
    };
    rooms.set(code, room);

    const netSnapshot = discoverNetworkInterfaces();
    const publicOverride = (process.env.SIGNALING_PUBLIC_URL || '').trim().replace(/\/+$/, '');
    const originHeader =
      typeof req.headers.origin === 'string' && req.headers.origin.startsWith('http')
        ? req.headers.origin
        : '';
    const hostHeader = typeof req.headers.host === 'string' ? req.headers.host : '';
    const fallbackBase = getRedirectUri('/').replace(/\/+$/, '');
    const rawBaseUrl =
      publicOverride ||
      originHeader ||
      (hostHeader ? `${req.protocol || 'https'}://${hostHeader}` : fallbackBase);
    const resolved = rewriteLoopbackUrlToLan(rawBaseUrl);
    const joinUrl = `${resolved.url}/?companion=${encodeURIComponent(code)}`;

    try {
      const qrDataUrl = await QRCode.toDataURL(joinUrl, {
        width: 240,
        margin: 2,
        color: {
          dark: '#FFFFFF',
          light: '#090C12',
        },
      });
      res.json({
        code,
        direction,
        joinUrl,
        lanIp: resolved.lanIp || netSnapshot.primaryLan?.address || null,
        isLoopbackOnly: resolved.isLoopbackOnly,
        networkDiagnostic: netSnapshot.diagnostic,
        remediationSteps: netSnapshot.remediationSteps,
        qrDataUrl,
        expiresAt: new Date(room.expiresAt).toISOString(),
      });
    } catch {
      res.json({
        code,
        direction,
        joinUrl,
        lanIp: resolved.lanIp || netSnapshot.primaryLan?.address || null,
        isLoopbackOnly: resolved.isLoopbackOnly,
        networkDiagnostic: netSnapshot.diagnostic,
        remediationSteps: netSnapshot.remediationSteps,
        qrDataUrl: null,
        expiresAt: new Date(room.expiresAt).toISOString(),
      });
    }
  });

  // Lightweight room validation for Android mobile companion or native app
  app.get('/api/companion/session/:code', (req, res) => {
    pruneExpiredRooms();
    const code = String(req.params.code || '').replace(/\D/g, '').slice(0, 6);
    const room = rooms.get(code);
    if (!room) {
      res.status(404).json({ valid: false, error: 'Pairing code expired or not found.' });
      return;
    }
    res.json({
      valid: true,
      code: room.code,
      direction: room.direction,
      hostConnected: Boolean(room.hostSocket && room.hostSocket.readyState === WebSocket.OPEN),
      phoneConnected: Boolean(room.phoneSocket && room.phoneSocket.readyState === WebSocket.OPEN),
      expiresAt: new Date(room.expiresAt).toISOString(),
    });
  });

  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request, socket, head) => {
    const rawUrl = request.url || '';
    if (!rawUrl.startsWith('/ws/companion')) return;
    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit('connection', ws, request);
    });
  });

  wss.on('connection', (ws, request) => {
    pruneExpiredRooms();
    let urlObj: URL;
    try {
      urlObj = new URL(request.url || '/ws/companion', 'http://localhost');
    } catch {
      ws.close(1008, 'Invalid URL');
      return;
    }

    const clientVersion =
      urlObj.searchParams.get('v') ||
      (typeof request.headers['x-client-version'] === 'string'
        ? request.headers['x-client-version']
        : null);
    const versionCompliance = validateClientRequestCompliance(clientVersion);
    if (!versionCompliance.allowed) {
      sendJson(ws, {
        type: 'error',
        code: versionCompliance.code || 'UPDATE_REQUIRED',
        updateRequired: true,
        requiredVersion: versionCompliance.latestVersion,
        message: versionCompliance.message,
      });
      ws.close(4426, 'Update required');
      return;
    }

    const code = (urlObj.searchParams.get('code') || '').replace(/\D/g, '').slice(0, 6);
    const role = urlObj.searchParams.get('role') === 'phone' ? 'phone' : 'host';
    const room = rooms.get(code);

    if (!room) {
      sendJson(ws, { type: 'error', message: 'Invalid or expired pairing code.' });
      ws.close(1008, 'Invalid pairing code');
      return;
    }

    room.lastActivityAt = Date.now();

    if (role === 'host') {
      if (room.hostSocket && room.hostSocket !== ws) {
        try {
          room.hostSocket.close(1000, 'Replaced by newer host connection');
        } catch {
          // ignore
        }
      }
      room.hostSocket = ws;
      sendJson(ws, {
        type: 'room-ready',
        role: 'host',
        code: room.code,
        direction: room.direction,
        phoneConnected: Boolean(room.phoneSocket && room.phoneSocket.readyState === WebSocket.OPEN),
        phoneInfo: room.phoneInfo,
      });
      if (room.phoneSocket && room.phoneSocket.readyState === WebSocket.OPEN) {
        sendJson(room.phoneSocket, { type: 'host-joined', direction: room.direction });
      }
    } else {
      if (room.phoneSocket && room.phoneSocket !== ws) {
        try {
          room.phoneSocket.close(1000, 'Replaced by newer device connection');
        } catch {
          // ignore
        }
      }
      room.phoneSocket = ws;
      sendJson(ws, {
        type: 'room-ready',
        role: 'phone',
        code: room.code,
        direction: room.direction,
        hostConnected: Boolean(room.hostSocket && room.hostSocket.readyState === WebSocket.OPEN),
      });
      sendJson(room.hostSocket, {
        type: 'phone-joined',
        code: room.code,
        direction: room.direction,
      });
    }

    ws.on('message', (raw) => {
      let msg: Record<string, unknown>;
      try {
        const text = typeof raw === 'string' ? raw : raw.toString('utf8');
        if (text.length > 131072) return;
        msg = JSON.parse(text) as Record<string, unknown>;
      } catch {
        return;
      }

      const type = typeof msg.type === 'string' ? msg.type : '';
      if (!type) return;
      room.lastActivityAt = Date.now();

      if (type === 'companion-ping') {
        sendJson(ws, { type: 'companion-pong', ts: Date.now() });
        return;
      }

      if (role === 'phone' && type === 'device-info') {
        room.phoneInfo = {
          id: typeof msg.id === 'string' ? msg.id.slice(0, 96) : undefined,
          name: typeof msg.name === 'string' ? msg.name.slice(0, 80) : 'Android Phone',
          platform: typeof msg.platform === 'string' ? msg.platform.slice(0, 60) : 'Android',
          resolution: typeof msg.resolution === 'string' ? msg.resolution.slice(0, 40) : undefined,
          batteryLevel: typeof msg.batteryLevel === 'number' ? msg.batteryLevel : null,
          localIp: typeof msg.localIp === 'string' ? msg.localIp.slice(0, 45) : null,
        };
        sendJson(room.hostSocket, { type: 'device-info', ...room.phoneInfo });
        return;
      }

      if (type === 'direction-change') {
        const nextDir = msg.direction;
        if (nextDir === 'android_to_pc' || nextDir === 'pc_to_android' || nextDir === 'bidirectional') {
          room.direction = nextDir;
        }
      }

      const peer = role === 'host' ? room.phoneSocket : room.hostSocket;
      if (FORWARDED_SIGNAL_TYPES.has(type)) {
        sendJson(peer, msg);
      }
    });

    ws.on('close', () => {
      if (role === 'host' && room.hostSocket === ws) {
        room.hostSocket = null;
        sendJson(room.phoneSocket, { type: 'host-left' });
      } else if (role === 'phone' && room.phoneSocket === ws) {
        room.phoneSocket = null;
        sendJson(room.hostSocket, { type: 'phone-left' });
      }
    });
  });
}
