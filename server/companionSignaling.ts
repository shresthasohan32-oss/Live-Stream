import crypto from 'node:crypto';
import os from 'node:os';
import type http from 'node:http';
import type express from 'express';
import QRCode from 'qrcode';
import { WebSocket, WebSocketServer } from 'ws';
import { getRedirectUri } from './oauthHelpers.ts';

interface CompanionRoom {
  code: string;
  userId: string;
  createdAt: number;
  expiresAt: number;
  hostSocket: WebSocket | null;
  phoneSocket: WebSocket | null;
  phoneInfo: {
    name?: string;
    platform?: string;
    resolution?: string;
    batteryLevel?: number | null;
  } | null;
}

const ROOM_TTL_MS = 30 * 60 * 1000;
const rooms = new Map<string, CompanionRoom>();
let pruneTimerStarted = false;

function getPreferredLanIpv4(): string | null {
  try {
    const nets = os.networkInterfaces();
    const candidates: string[] = [];
    for (const entries of Object.values(nets)) {
      if (!entries) continue;
      for (const net of entries) {
        if (net.family !== 'IPv4' || net.internal) continue;
        if (!net.address || net.address.startsWith('127.') || net.address.startsWith('169.254.')) {
          continue;
        }
        candidates.push(net.address);
      }
    }
    if (candidates.length === 0) return null;
    const preferred = candidates.find(
      (ip) => ip.startsWith('192.168.') || ip.startsWith('10.') || /^172\.(1[6-9]|2\d|3[01])\./.test(ip)
    );
    return preferred || candidates[0];
  } catch {
    return null;
  }
}

function isLoopbackHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return lower === 'localhost' || lower === '127.0.0.1' || lower === '::1' || lower === '[::1]';
}

function rewriteLoopbackUrlToLan(rawUrl: string): { url: string; lanIp: string | null; isLoopbackOnly: boolean } {
  try {
    const parsed = new URL(rawUrl);
    if (!isLoopbackHost(parsed.hostname)) {
      return { url: parsed.toString().replace(/\/+$/, ''), lanIp: null, isLoopbackOnly: false };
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

export function registerCompanionRoutesAndWs(
  app: express.Application,
  server: http.Server,
  requireAuth: express.RequestHandler
) {
  ensurePruneTimer();

  // Generate 6-digit QR & WebRTC Wireless Mirror pairing room
  app.post('/api/companion/session', requireAuth, async (req, res) => {
    pruneExpiredRooms();
    const authUser = (req as express.Request & { authUser?: { id: string } }).authUser;
    if (!authUser) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }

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
      hostSocket: null,
      phoneSocket: null,
      phoneInfo: null,
    };
    rooms.set(code, room);

    const originHeader =
      typeof req.headers.origin === 'string' && req.headers.origin.startsWith('http')
        ? req.headers.origin
        : '';
    const hostHeader = typeof req.headers.host === 'string' ? req.headers.host : '';
    const fallbackBase = getRedirectUri('/').replace(/\/+$/, '');
    const rawBaseUrl =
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
        joinUrl,
        lanIp: resolved.lanIp,
        isLoopbackOnly: resolved.isLoopbackOnly,
        qrDataUrl,
        expiresAt: new Date(room.expiresAt).toISOString(),
      });
    } catch {
      res.json({
        code,
        joinUrl,
        lanIp: resolved.lanIp,
        isLoopbackOnly: resolved.isLoopbackOnly,
        qrDataUrl: null,
        expiresAt: new Date(room.expiresAt).toISOString(),
      });
    }
  });

  // Lightweight room validation for Android mobile companion page (no desktop credentials needed)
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

    const code = (urlObj.searchParams.get('code') || '').replace(/\D/g, '').slice(0, 6);
    const role = urlObj.searchParams.get('role') === 'phone' ? 'phone' : 'host';
    const room = rooms.get(code);

    if (!room) {
      sendJson(ws, { type: 'error', message: 'Invalid or expired pairing code.' });
      ws.close(1008, 'Invalid pairing code');
      return;
    }

    if (role === 'host') {
      if (room.hostSocket && room.hostSocket !== ws) {
        try {
          room.hostSocket.close(1000, 'Replaced');
        } catch {
          // ignore
        }
      }
      room.hostSocket = ws;
      sendJson(ws, {
        type: 'room-ready',
        role: 'host',
        code: room.code,
        phoneConnected: Boolean(room.phoneSocket && room.phoneSocket.readyState === WebSocket.OPEN),
        phoneInfo: room.phoneInfo,
      });
      if (room.phoneSocket && room.phoneSocket.readyState === WebSocket.OPEN) {
        sendJson(room.phoneSocket, { type: 'host-joined' });
      }
    } else {
      if (room.phoneSocket && room.phoneSocket !== ws) {
        try {
          room.phoneSocket.close(1000, 'Replaced');
        } catch {
          // ignore
        }
      }
      room.phoneSocket = ws;
      sendJson(ws, {
        type: 'room-ready',
        role: 'phone',
        code: room.code,
        hostConnected: Boolean(room.hostSocket && room.hostSocket.readyState === WebSocket.OPEN),
      });
      sendJson(room.hostSocket, {
        type: 'phone-joined',
        code: room.code,
      });
    }

    ws.on('message', (raw) => {
      let msg: Record<string, unknown>;
      try {
        const text = typeof raw === 'string' ? raw : raw.toString('utf8');
        if (text.length > 65536) return;
        msg = JSON.parse(text) as Record<string, unknown>;
      } catch {
        return;
      }

      const type = typeof msg.type === 'string' ? msg.type : '';
      if (!type) return;

      if (role === 'phone' && type === 'device-info') {
        room.phoneInfo = {
          name: typeof msg.name === 'string' ? msg.name.slice(0, 80) : 'Android Phone',
          platform: typeof msg.platform === 'string' ? msg.platform.slice(0, 60) : 'Android',
          resolution: typeof msg.resolution === 'string' ? msg.resolution.slice(0, 40) : undefined,
          batteryLevel: typeof msg.batteryLevel === 'number' ? msg.batteryLevel : null,
        };
        sendJson(room.hostSocket, { type: 'device-info', ...room.phoneInfo });
        return;
      }

      // Forward WebRTC SDP offer/answer/ICE & mirror control state between host and phone
      const peer = role === 'host' ? room.phoneSocket : room.hostSocket;
      if (
        ['offer', 'answer', 'ice-candidate', 'stream-stopped', 'companion-ping', 'control-hint'].includes(
          type
        )
      ) {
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
