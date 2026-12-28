import express from 'express';
import http from 'node:http';
import cookieParser from 'cookie-parser';
import path from 'path';
import fs from 'fs';
import os from 'os';
import crypto from 'crypto';
import { execFile, spawn, type ChildProcess } from 'child_process';
import { promisify } from 'util';
import multer from 'multer';
import { fileURLToPath } from 'url';
import { isAllowedRequestOrigin } from './server/oauthHelpers.ts';
import { registerLiveStudioRoutes } from './server/liveRoutes.ts';
import { registerCompanionRoutesAndWs } from './server/companionSignaling.ts';
import { attachAdbMirrorWebSocket } from './server/adbStreamWs.ts';
import { registerReleaseHistoryRoutes } from './server/releaseRoutes.ts';
import {
  createVersionEnforcementMiddleware,
  registerUpdateRoutes,
} from './server/updateRoutes.ts';
import { discoverNetworkInterfaces } from './server/networkDiscovery.ts';
import { DATA_DIR } from './server/dataPaths.ts';
import {
  REMEMBER_COOKIE_NAME,
  TRUSTED_DEVICE_COOKIE_NAME,
  changeUserPassword,
  createSession,
  createUser,
  deleteUserAccount,
  findUserById,
  findUserByIdentifier,
  getAuthMeta,
  getAuthSettings,
  getSessionUser,
  isTrustedDeviceTokenValid,
  issueTrustedDeviceToken,
  listPublicUsers,
  listUserSessions,
  revokeSessionToken,
  revokeUserSessions,
  touchLastLogin,
  toPublicUser,
  updateAuthSettings,
  updateUserRole,
  verifyPassword,
  type PublicUser,
  type UserRole,
} from './server/authStore.ts';
import {
  checkResolutionEntitlement,
  createEntitlementMiddleware,
  registerAdvancedRoutes,
} from './server/advancedRoutes.ts';
import { getSmtpConfigStatus, issueAndSendOtp } from './server/otpService.ts';
import { appendAuditLog, getUserSubscription } from './server/platformStore.ts';

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Math.max(1, Math.min(65535, Number(process.env.PORT) || 3000));
const HOST = (process.env.HOST || '0.0.0.0').trim();
const TRANSFER_DIR = path.resolve(DATA_DIR, 'transfers');
const MANIFEST_PATH = path.resolve(DATA_DIR, 'transfers-manifest.json');

fs.mkdirSync(TRANSFER_DIR, { recursive: true });

interface TransferRecord {
  id: string;
  originalName: string;
  storedName: string;
  size: number;
  mimeType: string;
  category: 'image' | 'video' | 'document' | 'apk' | 'other';
  direction: 'pc-to-android' | 'android-to-pc';
  sha256: string;
  uploadedAt: string;
  adbPushed: boolean;
  adbPath?: string;
}

function loadManifest(): TransferRecord[] {
  try {
    if (!fs.existsSync(MANIFEST_PATH)) return [];
    const raw = fs.readFileSync(MANIFEST_PATH, 'utf-8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveManifest(records: TransferRecord[]): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(MANIFEST_PATH, JSON.stringify(records, null, 2), 'utf-8');
}

function categorizeFile(name: string, mime: string): TransferRecord['category'] {
  const ext = path.extname(name).toLowerCase();
  if (ext === '.apk' || ext === '.aab' || ext === '.xapk') return 'apk';
  if (mime.startsWith('image/') || ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg', '.heic'].includes(ext)) {
    return 'image';
  }
  if (mime.startsWith('video/') || ['.mp4', '.mkv', '.webm', '.mov', '.avi'].includes(ext)) {
    return 'video';
  }
  if (
    mime.startsWith('text/') ||
    mime === 'application/pdf' ||
    ['.pdf', '.doc', '.docx', '.xls', '.xlsx', '.txt', '.md', '.csv', '.json', '.zip'].includes(ext)
  ) {
    return 'document';
  }
  return 'other';
}

function sanitizeFilename(input: string): string {
  const base = path.basename(input || 'file.bin');
  const cleaned = base.replace(/[^a-zA-Z0-9._\- ()]/g, '_').trim();
  return cleaned.length > 0 ? cleaned.slice(0, 120) : 'file.bin';
}

function resolveTransferPath(storedName: string): string | null {
  const safeBase = path.basename(storedName);
  const full = path.resolve(TRANSFER_DIR, safeBase);
  if (!full.startsWith(TRANSFER_DIR + path.sep)) return null;
  return full;
}

const HOST_REGEX = /^[a-zA-Z0-9][a-zA-Z0-9.\-:]{0,252}$/;
const SERIAL_REGEX = /^[a-zA-Z0-9._:\-]{1,128}$/;
const PAIRING_CODE_REGEX = /^\d{6}$/;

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

function resolveToolBinary(name: 'adb' | 'ffmpeg' | 'scrcpy'): string {
  const envKey =
    name === 'adb'
      ? process.env.EM_ADB_BIN
      : name === 'ffmpeg'
        ? process.env.EM_FFMPEG_BIN
        : process.env.EM_SCRCPY_BIN;
  if (envKey && fs.existsSync(envKey)) return envKey;

  const exe = process.platform === 'win32' ? `${name}.exe` : name;
  const platArch = `${process.platform}-${process.arch}`;
  const bundleRoots = [
    process.env.EM_BUNDLED_BIN_DIR || '',
    path.resolve(process.cwd(), 'desktop', 'resources', 'bin'),
    path.resolve(__dirname, 'desktop', 'resources', 'bin'),
  ].filter(Boolean);

  for (const root of bundleRoots) {
    for (const sub of [platArch, process.platform, '']) {
      const candidate = sub ? path.join(root, sub, exe) : path.join(root, exe);
      if (fs.existsSync(candidate)) return candidate;
    }
  }

  const systemCandidates =
    process.platform === 'darwin'
      ? [`/opt/homebrew/bin/${exe}`, `/usr/local/bin/${exe}`]
      : process.platform === 'linux'
        ? [`/usr/bin/${exe}`, `/usr/local/bin/${exe}`]
        : [];
  for (const candidate of systemCandidates) {
    if (fs.existsSync(candidate)) return candidate;
  }

  return name;
}

let cachedAdbCheck: {
  at: number;
  value: { available: boolean; version: string | null; path: string | null; pathHint: string };
} | null = null;

function invalidateAdbCache() {
  cachedAdbCheck = null;
}

async function checkAdb(force = false): Promise<{ available: boolean; version: string | null; path: string | null; pathHint: string }> {
  if (!force && cachedAdbCheck && Date.now() - cachedAdbCheck.at < 30_000) {
    return cachedAdbCheck.value;
  }
  const bin = resolveToolBinary('adb');
  try {
    const { stdout } = await execFileAsync(bin, ['version'], { timeout: 3000, windowsHide: true });
    const firstLine = stdout.split('\n')[0]?.trim() || 'adb detected';
    const value = { available: true, version: firstLine, path: bin, pathHint: bin === 'adb' ? 'System PATH' : 'App Bundle' };
    cachedAdbCheck = { at: Date.now(), value };
    return value;
  } catch {
    const value = {
      available: false,
      version: null,
      path: null,
      pathHint: 'Bundled inside Windows / macOS / Linux desktop packages, or via browser WebUSB.',
    };
    cachedAdbCheck = { at: Date.now(), value };
    return value;
  }
}

let cachedScrcpyCheck: {
  at: number;
  value: { available: boolean; version: string | null; path: string | null };
} | null = null;

async function checkScrcpy(force = false): Promise<{ available: boolean; version: string | null; path: string | null }> {
  if (!force && cachedScrcpyCheck && Date.now() - cachedScrcpyCheck.at < 30_000) {
    return cachedScrcpyCheck.value;
  }
  const bin = resolveToolBinary('scrcpy');
  try {
    const { stdout, stderr } = await execFileAsync(bin, ['--version'], { timeout: 2500, windowsHide: true });
    const firstLine = (stdout || stderr || '').split(/\r?\n/)[0]?.trim() || 'scrcpy detected';
    const value = { available: true, version: firstLine, path: bin };
    cachedScrcpyCheck = { at: Date.now(), value };
    return value;
  } catch {
    const value = { available: false, version: null, path: null };
    cachedScrcpyCheck = { at: Date.now(), value };
    return value;
  }
}

let adbAudioProc: ChildProcess | null = null;
let adbAudioSerial: string | null = null;

function stopAdbAudioProcess(): boolean {
  const proc = adbAudioProc;
  adbAudioProc = null;
  adbAudioSerial = null;
  if (!proc) return false;
  try {
    proc.stderr?.removeAllListeners();
    proc.removeAllListeners();
    if (!proc.killed) {
      proc.kill('SIGTERM');
      const timer = setTimeout(() => {
        try {
          if (proc.exitCode === null) proc.kill('SIGKILL');
        } catch {
          // ignore
        }
      }, 400);
      if (typeof timer.unref === 'function') timer.unref();
    }
  } catch {
    // ignore
  }
  return true;
}

process.once('exit', () => {
  stopAdbAudioProcess();
});

function cpuSnapshot() {
  const cpus = os.cpus();
  let idle = 0;
  let total = 0;
  for (const cpu of cpus) {
    idle += cpu.times.idle;
    total +=
      cpu.times.user + cpu.times.nice + cpu.times.sys + cpu.times.idle + cpu.times.irq;
  }
  return { idle, total };
}

async function sampleCpuPercent(): Promise<number> {
  const start = cpuSnapshot();
  await new Promise((r) => setTimeout(r, 120));
  const end = cpuSnapshot();
  const idleDiff = end.idle - start.idle;
  const totalDiff = end.total - start.total;
  if (totalDiff <= 0) return 0;
  const usage = ((totalDiff - idleDiff) / totalDiff) * 100;
  return Math.max(0, Math.min(100, Math.round(usage * 10) / 10));
}

function parseAdbDevices(stdout: string) {
  const lines = stdout.split(/\r?\n/).slice(1);
  const devices: Array<{
    serial: string;
    state: string;
    model: string;
    device: string;
    product: string;
    transport: 'usb' | 'wireless';
  }> = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    const parts = line.split(/\s+/);
    const serial = parts[0];
    const state = parts[1] || 'unknown';
    const meta: Record<string, string> = {};
    for (let i = 2; i < parts.length; i++) {
      const idx = parts[i].indexOf(':');
      if (idx > 0) {
        meta[parts[i].slice(0, idx)] = parts[i].slice(idx + 1);
      }
    }
    const transport: 'usb' | 'wireless' =
      serial.includes(':') || serial.includes('_adb-tls-connect') ? 'wireless' : 'usb';
    devices.push({
      serial,
      state,
      model: (meta.model || meta.device || 'Android Device').replace(/_/g, ' '),
      device: meta.device || 'unknown',
      product: meta.product || 'unknown',
      transport,
    });
  }
  return devices;
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, TRANSFER_DIR),
  filename: (_req, file, cb) => {
    const safe = sanitizeFilename(file.originalname);
    const id = crypto.randomUUID();
    cb(null, `${id}-${safe}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 100 * 1024 * 1024 },
});

async function computeSha256(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

async function startServer() {
  const app = express();
  const httpServer = http.createServer(app);
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '6mb' }));
  app.use(cookieParser());

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader(
      'Permissions-Policy',
      'usb=(self), bluetooth=(self), display-capture=(self), camera=(self), microphone=(self)'
    );
    next();
  });

  // ------------------------------------------------------------------
  // Authentication & Role-Based Access Control (/api/auth/*)
  // ------------------------------------------------------------------
  const AUTH_COOKIE_BASE = {
    httpOnly: true,
    secure: true,
    sameSite: 'none' as const,
    path: '/',
  };

  function extractAuthToken(req: express.Request): { token: string | undefined; viaCookie: boolean } {
    const authHeader = req.headers.authorization;
    if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
      const bearer = authHeader.slice(7).trim();
      if (bearer) return { token: bearer, viaCookie: false };
    }
    const cookieToken = req.cookies?.[REMEMBER_COOKIE_NAME] as string | undefined;
    if (cookieToken) return { token: cookieToken, viaCookie: true };
    return { token: undefined, viaCookie: false };
  }

  function requireAuth(
    req: express.Request & { authUser?: PublicUser; authSessionHash?: string },
    res: express.Response,
    next: express.NextFunction
  ) {
    const { token, viaCookie } = extractAuthToken(req);
    const resolved = getSessionUser(token);
    if (!resolved) {
      res.status(401).json({ error: 'Authentication required. Please sign in.' });
      return;
    }
    if (
      viaCookie &&
      ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) &&
      !isAllowedRequestOrigin(req.headers.origin)
    ) {
      res.status(403).json({ error: 'Forbidden origin for cookie-authenticated mutation.' });
      return;
    }
    req.authUser = resolved.user;
    req.authSessionHash = resolved.sessionHash;
    next();
  }

  function requireAdmin(
    req: express.Request & { authUser?: PublicUser; authSessionHash?: string },
    res: express.Response,
    next: express.NextFunction
  ) {
    requireAuth(req, res, () => {
      if (req.authUser?.role !== 'admin') {
        res.status(403).json({ error: 'Administrator privileges required.' });
        return;
      }
      next();
    });
  }

  function setRememberCookie(res: express.Response, rawToken: string, maxAgeMs: number, rememberMe: boolean) {
    res.cookie(REMEMBER_COOKIE_NAME, rawToken, {
      ...AUTH_COOKIE_BASE,
      maxAge: rememberMe ? maxAgeMs : maxAgeMs,
    });
  }

  function getAppBaseUrl(req: express.Request): string {
    const envUrl = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
    if (envUrl && /^https?:\/\//i.test(envUrl)) return envUrl;
    const proto = req.headers['x-forwarded-proto'] || req.protocol || 'http';
    const host = req.headers['x-forwarded-host'] || req.headers.host || `127.0.0.1:${PORT}`;
    return `${String(proto).split(',')[0].trim()}://${String(host).split(',')[0].trim()}`;
  }

  function resolveGitHubRepo(): string | null {
    const direct = (process.env.GITHUB_REPOSITORY || '').trim();
    const owner = (process.env.GH_OWNER || '').trim();
    const repo = (process.env.GH_REPO || '').trim();
    const candidate = direct || (owner && repo ? `${owner}/${repo}` : 'shresthasohan32-oss/Live-Stream');
    if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(candidate)) {
      return null;
    }
    return candidate;
  }

  function resolveAuthUserFromRequest(req: express.Request): PublicUser | null {
    const { token } = extractAuthToken(req);
    return getSessionUser(token)?.user || null;
  }

  // Enforce mandatory Stable version compliance across protected feature API routes
  app.use(createVersionEnforcementMiddleware());

  registerUpdateRoutes(app, {
    requireAdmin,
    resolveAuthUserFromRequest,
    getAppBaseUrl,
    resolveGitHubRepo,
  });

  registerAdvancedRoutes(app, {
    requireAuth,
    requireAdmin,
    setRememberCookie,
    getAppBaseUrl,
  });

  app.get('/api/auth/meta', (_req, res) => {
    res.json(getAuthMeta());
  });

  app.post('/api/auth/bootstrap', async (req, res) => {
    const username = typeof req.body?.username === 'string' ? req.body.username : '';
    const displayName = typeof req.body?.displayName === 'string' ? req.body.displayName : '';
    const email = typeof req.body?.email === 'string' ? req.body.email : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const result = await createUser({
      username,
      displayName: displayName || undefined,
      email,
      password,
      role: 'admin',
      onlyIfBootstrap: true,
    });
    if (result.error || !result.user) {
      res.status(result.status || 400).json({ error: result.error || 'Could not create admin account.' });
      return;
    }
    getUserSubscription(result.user.id);
    touchLastLogin(result.user.id);
    const session = createSession(result.user.id, true, req.headers['user-agent'] || '');
    res.cookie(REMEMBER_COOKIE_NAME, session.rawToken, {
      ...AUTH_COOKIE_BASE,
      maxAge: session.maxAgeMs,
    });
    res.status(201).json({
      user: result.user,
      token: session.rawToken,
      rememberMe: true,
    });
  });

  app.post('/api/auth/register', async (req, res) => {
    const settings = getAuthSettings();
    if (!settings.allowPublicRegistration) {
      res.status(403).json({ error: 'Public registration is disabled by the administrator.' });
      return;
    }
    const username = typeof req.body?.username === 'string' ? req.body.username : '';
    const displayName = typeof req.body?.displayName === 'string' ? req.body.displayName : '';
    const email = typeof req.body?.email === 'string' ? req.body.email : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const result = await createUser({
      username,
      displayName: displayName || undefined,
      email,
      password,
      role: 'user',
    });
    if (result.error || !result.user) {
      res.status(result.status || 400).json({ error: result.error || 'Registration failed.' });
      return;
    }
    getUserSubscription(result.user.id);
    touchLastLogin(result.user.id);
    const rememberMe = Boolean(req.body?.rememberMe);
    const session = createSession(result.user.id, rememberMe, req.headers['user-agent'] || '');
    res.cookie(REMEMBER_COOKIE_NAME, session.rawToken, {
      ...AUTH_COOKIE_BASE,
      maxAge: session.maxAgeMs,
    });
    res.status(201).json({
      user: result.user,
      token: session.rawToken,
      rememberMe,
    });
  });

  app.post('/api/auth/login', async (req, res) => {
    const identifier = typeof req.body?.identifier === 'string' ? req.body.identifier : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const rememberMe = Boolean(req.body?.rememberMe);

    if (!identifier.trim() || !password) {
      res.status(400).json({ error: 'Enter your username or email and password.' });
      return;
    }
    const user = findUserByIdentifier(identifier);
    if (!user || !(await verifyPassword(password, user.passwordSalt, user.passwordHash))) {
      res.status(401).json({ error: 'Incorrect username/email or password. Please try again.' });
      return;
    }
    if (user.suspended) {
      res.status(403).json({
        error: user.suspendedReason
          ? `Account suspended: ${user.suspendedReason}`
          : 'This account has been suspended by an administrator.',
      });
      return;
    }

    const settings = getAuthSettings();
    const trustedCookie = req.cookies?.[TRUSTED_DEVICE_COOKIE_NAME] as string | undefined;
    const isTrustedDevice = isTrustedDeviceTokenValid(user.id, trustedCookie);
    const smtpConfigured = getSmtpConfigStatus().configured;
    const explicitlyRequired = Boolean(user.loginOtpEnabled || settings.requireLoginOtpGlobal);

    // Only prompt for a 6-digit login code when email delivery is configured and explicitly enabled.
    // This keeps normal sign-in working smoothly without blocking users when SMTP is unconfigured.
    if (smtpConfigured && explicitlyRequired) {
      const otpRes = await issueAndSendOtp({
        email: user.email,
        purpose: 'login',
        payload: { userId: user.id, rememberMe },
      });
      if (!otpRes.ok) {
        res.status(otpRes.status || 503).json({
          code: otpRes.code || 'OTP_REQUIRED_SEND_FAILED',
          error:
            otpRes.error ||
            "We couldn't send the verification code right now. Please try again shortly.",
        });
        return;
      }
      appendAuditLog(
        'otp',
        'info',
        user.id,
        `Issued login 6-digit verification code to ${user.email} (2FA)`
      );
      res.json({
        otpRequired: true,
        reason: '2fa',
        challengeId: otpRes.challengeId,
        emailHint: user.email.replace(/(.{2}).*(@.*)/, '$1***$2'),
        expiresAt: otpRes.expiresAt,
        cooldownSec: otpRes.cooldownSec,
      });
      return;
    }

    getUserSubscription(user.id);
    touchLastLogin(user.id);
    const session = createSession(user.id, rememberMe, req.headers['user-agent'] || '');
    res.cookie(REMEMBER_COOKIE_NAME, session.rawToken, {
      ...AUTH_COOKIE_BASE,
      maxAge: session.maxAgeMs,
    });
    if (rememberMe && !isTrustedDevice) {
      const trusted = issueTrustedDeviceToken(user.id);
      res.cookie(TRUSTED_DEVICE_COOKIE_NAME, trusted.rawToken, {
        ...AUTH_COOKIE_BASE,
        maxAge: trusted.maxAgeMs,
      });
    }
    appendAuditLog('auth', 'info', user.id, `Signed in @${user.username}`);
    res.json({
      user: toPublicUser({ ...user, lastLoginAt: new Date().toISOString() }),
      token: session.rawToken,
      rememberMe,
    });
  });

  app.get('/api/auth/me', (req: express.Request & { authUser?: PublicUser; authSessionHash?: string }, res) => {
    const { token } = extractAuthToken(req);
    const resolved = getSessionUser(token);
    if (!resolved) {
      res.json({ authenticated: false, user: null, sessions: [], meta: getAuthMeta() });
      return;
    }
    res.json({
      authenticated: true,
      user: resolved.user,
      sessions: listUserSessions(resolved.user.id, resolved.sessionHash),
      meta: getAuthMeta(),
    });
  });

  app.post('/api/auth/logout', (req, res) => {
    const { token, viaCookie } = extractAuthToken(req);
    if (viaCookie && req.headers.origin && !isAllowedRequestOrigin(req.headers.origin)) {
      res.status(403).json({ error: 'Forbidden origin' });
      return;
    }
    revokeSessionToken(token);
    res.clearCookie(REMEMBER_COOKIE_NAME, AUTH_COOKIE_BASE);
    res.json({ ok: true });
  });

  app.post('/api/auth/change-password', requireAuth, async (req: express.Request & { authUser?: PublicUser; authSessionHash?: string }, res) => {
    const currentPassword = typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
    const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';
    const user = req.authUser ? findUserById(req.authUser.id) : null;
    if (!user || !(await verifyPassword(currentPassword, user.passwordSalt, user.passwordHash))) {
      res.status(400).json({ error: 'Current password is incorrect.' });
      return;
    }
    const result = await changeUserPassword(user.id, newPassword);
    if (result.error) {
      res.status(400).json({ error: result.error });
      return;
    }
    revokeUserSessions(user.id, req.authSessionHash);
    res.json({ ok: true, message: 'Password updated and other sessions revoked.' });
  });

  app.post('/api/auth/sessions/revoke-others', requireAuth, (req: express.Request & { authUser?: PublicUser; authSessionHash?: string }, res) => {
    if (!req.authUser) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    const count = revokeUserSessions(req.authUser.id, req.authSessionHash);
    res.json({ ok: true, revoked: count });
  });

  app.post('/api/auth/forgot-password', (_req, res) => {
    res.status(410).json({
      error: 'Password reset tokens are retired. Use the 6-digit email verification code flow instead.',
    });
  });

  app.post('/api/auth/reset-password', (_req, res) => {
    res.status(410).json({
      error: 'Password reset tokens are retired. Use the 6-digit email verification code flow instead.',
    });
  });

  // Admin User & Access Management Routes
  app.get('/api/auth/admin/users', requireAdmin, (_req, res) => {
    res.json({ users: listPublicUsers(), settings: getAuthSettings() });
  });

  app.patch('/api/auth/admin/settings', requireAdmin, (req, res) => {
    const patch: { allowPublicRegistration?: boolean } = {};
    if (typeof req.body?.allowPublicRegistration === 'boolean') {
      patch.allowPublicRegistration = req.body.allowPublicRegistration;
    }
    res.json({ settings: updateAuthSettings(patch) });
  });

  app.patch('/api/auth/admin/users/:id/role', requireAdmin, (req, res) => {
    const role = req.body?.role === 'admin' ? 'admin' : req.body?.role === 'user' ? 'user' : null;
    if (!role) {
      res.status(400).json({ error: 'Role must be admin or user.' });
      return;
    }
    const result = updateUserRole(req.params.id, role as UserRole);
    if (result.error) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ user: result.user });
  });

  app.delete('/api/auth/admin/users/:id', requireAdmin, (req: express.Request & { authUser?: PublicUser }, res) => {
    const result = deleteUserAccount(req.params.id, req.authUser?.id || '');
    if (result.error) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ ok: true });
  });

  app.post('/api/auth/admin/users/:id/reset-token', requireAdmin, (_req, res) => {
    res.status(410).json({
      error: 'Reset tokens are retired. Users verify password resets with a 6-digit email code.',
    });
  });

  // ------------------------------------------------------------------
  // Desktop Engine Diagnostics & Automated ADB / Mirror Engine Management
  // ------------------------------------------------------------------
  app.get('/api/desktop/status', requireAuth, async (_req, res) => {
    const [adb, ffmpegAvailable, scrcpy] = await Promise.all([
      checkAdb(),
      checkFfmpeg(),
      checkScrcpy(),
    ]);
    let connectedDevicesCount = 0;
    let authorizedDevicesCount = 0;
    let unauthorizedDevicesCount = 0;
    if (adb.available) {
      try {
        const { stdout } = await execFileAsync(resolveToolBinary('adb'), ['devices', '-l'], {
          timeout: 4000,
          windowsHide: true,
        });
        const list = parseAdbDevices(stdout);
        connectedDevicesCount = list.length;
        authorizedDevicesCount = list.filter((d) => d.state === 'device').length;
        unauthorizedDevicesCount = list.filter((d) => d.state === 'unauthorized').length;
      } catch {
        // ignore transient poll failure
      }
    }
    const runtimeMode =
      process.env.EM_RUNTIME_MODE === 'electron-desktop' ? 'electron-desktop' : 'web-browser';
    res.json({
      platform: os.platform(),
      arch: os.arch(),
      adbAvailable: adb.available,
      adbVersion: adb.version,
      adbPath: adb.path,
      scrcpyAvailable: scrcpy.available,
      scrcpyVersion: scrcpy.version,
      scrcpyPath: scrcpy.path,
      mirrorEngineAvailable: true,
      mirrorEngineVersion: 'Exclusive Mirror In-App Engine v2.0 (Direct3D 11 / WebGL)',
      ffmpegAvailable,
      connectedDevicesCount,
      authorizedDevicesCount,
      unauthorizedDevicesCount,
      desktopPackageAvailable: fs.existsSync(path.resolve(process.cwd(), 'desktop', 'main.cjs')),
      runtimeMode,
      installerNote: adb.available
        ? 'Built-in ADB transport and native in-app mirror engine are ready.'
        : 'Host runtime has no local ADB; use WebUSB standalone mode or install desktop package.',
    });
  });

  app.post('/api/adb/start-server', requireAuth, async (_req, res) => {
    invalidateAdbCache();
    const adb = await checkAdb(true);
    if (!adb.available) {
      res.status(400).json({
        error: 'Host ADB is not present in this cloud/browser sandbox. Use Connect USB Phone (WebUSB) in a standalone window, or open the Desktop app.',
      });
      return;
    }
    try {
      const { stdout, stderr } = await execFileAsync(resolveToolBinary('adb'), ['start-server'], {
        timeout: 8000,
        windowsHide: true,
      });
      res.json({ ok: true, message: (stdout || stderr || 'ADB server started.').trim() });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Could not start ADB server.' });
    }
  });

  app.post('/api/adb/restart-server', requireAuth, async (_req, res) => {
    invalidateAdbCache();
    const adb = await checkAdb(true);
    if (!adb.available) {
      res.status(400).json({
        error: 'Host ADB is not present in this cloud/browser sandbox. Use Connect USB Phone (WebUSB) in a standalone window, or open the Desktop app.',
      });
      return;
    }
    try {
      const adbBin = resolveToolBinary('adb');
      await execFileAsync(adbBin, ['kill-server'], { timeout: 5000, windowsHide: true }).catch(() => {});
      const { stdout, stderr } = await execFileAsync(adbBin, ['start-server'], {
        timeout: 8000,
        windowsHide: true,
      });
      res.json({ ok: true, message: (stdout || stderr || 'ADB server restarted.').trim() });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Could not restart ADB server.' });
    }
  });

  app.post('/api/adb/launch-mirror', requireAuth, async (_req, res) => {
    res.json({
      ok: true,
      inApp: true,
      message: 'Native in-app mirror session initialized inside Exclusive Mirror.',
    });
  });

  // Phone system audio forwarding over ADB (Android 11+ via scrcpy audio pipeline -> desktop speakers)
  app.get('/api/adb/audio/status', requireAuth, async (_req, res) => {
    const scrcpy = await checkScrcpy();
    res.json({
      active: Boolean(adbAudioProc && adbAudioProc.exitCode === null),
      serial: adbAudioSerial,
      scrcpyAvailable: scrcpy.available,
    });
  });

  app.post('/api/adb/audio/start', requireAuth, async (req, res) => {
    const serial = typeof req.body?.serial === 'string' ? req.body.serial.trim() : '';
    if (!serial || !SERIAL_REGEX.test(serial)) {
      res.status(400).json({ ok: false, error: 'Select a valid Android device.' });
      return;
    }

    const scrcpy = await checkScrcpy(true);
    if (!scrcpy.available) {
      res.status(409).json({
        ok: false,
        code: 'SCRCPY_MISSING',
        error: 'Phone audio forwarding requires scrcpy on your PC. Click "Install Missing Tools" in Settings or use Wireless QR audio.',
      });
      return;
    }

    if (adbAudioProc && adbAudioProc.exitCode === null && adbAudioSerial === serial) {
      res.json({ ok: true, active: true, serial });
      return;
    }

    stopAdbAudioProcess();

    const scrcpyBin = resolveToolBinary('scrcpy');
    const adbBin = resolveToolBinary('adb');
    const env = { ...process.env };
    if (adbBin && adbBin !== 'adb' && fs.existsSync(adbBin)) {
      env.ADB = adbBin;
    }

    let stderrBuf = '';
    const proc = spawn(
      scrcpyBin,
      ['-s', serial, '--no-video', '--no-window', '--no-control', '--audio-buffer=30'],
      {
        windowsHide: true,
        stdio: ['ignore', 'ignore', 'pipe'],
        env,
      }
    );
    adbAudioProc = proc;
    adbAudioSerial = serial;

    proc.stderr?.on('data', (chunk: Buffer) => {
      if (stderrBuf.length < 1024) {
        stderrBuf += chunk.toString('utf8');
      }
    });

    await new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (!settled) {
          settled = true;
          resolve();
        }
      };
      const timer = setTimeout(done, 700);
      proc.once('exit', () => {
        clearTimeout(timer);
        done();
      });
      proc.once('error', () => {
        clearTimeout(timer);
        done();
      });
    });

    if (proc.exitCode !== null || adbAudioProc !== proc) {
      if (adbAudioProc === proc) {
        adbAudioProc = null;
        adbAudioSerial = null;
      }
      const lower = stderrBuf.toLowerCase();
      const friendly = lower.includes('android 11') || lower.includes('audio')
        ? 'Phone audio forwarding requires Android 11+ or an unlocked screen with audio capture allowed.'
        : stderrBuf.trim().split(/\r?\n/).slice(-1)[0] || 'Could not start phone audio forwarding on this device.';
      res.status(422).json({ ok: false, active: false, error: friendly });
      return;
    }

    proc.on('exit', () => {
      if (adbAudioProc === proc) {
        adbAudioProc = null;
        adbAudioSerial = null;
      }
    });

    res.json({ ok: true, active: true, serial });
  });

  app.post('/api/adb/audio/stop', requireAuth, (_req, res) => {
    stopAdbAudioProcess();
    res.json({ ok: true, active: false });
  });

  async function checkFfmpeg(): Promise<boolean> {
    try {
      await execFileAsync(resolveToolBinary('ffmpeg'), ['-version'], { timeout: 2500, windowsHide: true });
      return true;
    } catch {
      return false;
    }
  }

  // ------------------------------------------------------------------
  // Universal Social Accounts, Eligibility Probe, RTMP Vault & Go LIVE
  // ------------------------------------------------------------------
  registerLiveStudioRoutes(app, requireAuth);
  registerCompanionRoutesAndWs(app, httpServer, requireAuth);

  // Real system & ADB diagnostics
  app.get('/api/system/status', requireAuth, async (_req, res) => {
    try {
      const [cpuPercent, adb] = await Promise.all([sampleCpuPercent(), checkAdb()]);
      const totalMem = os.totalmem();
      const freeMem = os.freemem();
      const usedMem = totalMem - freeMem;
      const cpus = os.cpus();

      const netSnapshot = discoverNetworkInterfaces();
      const networks = netSnapshot.interfaces.map((iface) => ({
        name: iface.name,
        address: iface.address,
        cidr: iface.cidr,
        internal: false,
        kind: iface.kind,
        isPrivateLan: iface.isPrivateLan,
        isRoutableLan: iface.isRoutableLan,
        subnetPrefix: iface.subnetPrefix,
      }));

      res.json({
        timestamp: new Date().toISOString(),
        platform: os.platform(),
        arch: os.arch(),
        hostname: os.hostname(),
        uptimeSeconds: Math.round(os.uptime()),
        cpu: {
          model: cpus[0]?.model || 'Host CPU',
          cores: cpus.length,
          usagePercent: cpuPercent,
        },
        memory: {
          totalBytes: totalMem,
          usedBytes: usedMem,
          freeBytes: freeMem,
          usagePercent: Math.round((usedMem / totalMem) * 1000) / 10,
        },
        networks,
        networkDiagnostic: netSnapshot.diagnostic,
        networkRemediation: netSnapshot.remediationSteps,
        hasActiveLan: netSnapshot.hasActiveLan,
        adb,
        gpuNote: 'Discrete GPU utilization is exposed only by native Windows DXGI/NVML counters.',
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to read system status' });
    }
  });

  // Real ADB device discovery
  app.get('/api/adb/devices', requireAuth, async (_req, res) => {
    const adb = await checkAdb();
    if (!adb.available) {
      res.json({
        adbAvailable: false,
        adbVersion: null,
        devices: [],
        message: 'Host ADB is unavailable in this cloud browser sandbox. Use Connect USB Phone (WebUSB) in a standalone tab, QR Wireless Mirror, or the Desktop app.',
      });
      return;
    }
    try {
      const { stdout } = await execFileAsync(resolveToolBinary('adb'), ['devices', '-l'], {
        timeout: 5000,
        windowsHide: true,
      });
      const devices = parseAdbDevices(stdout);
      res.json({
        adbAvailable: true,
        adbVersion: adb.version,
        devices,
      });
    } catch (err) {
      res.status(500).json({
        adbAvailable: true,
        error: err instanceof Error ? err.message : 'Failed to query ADB devices',
      });
    }
  });

  // Query detailed device info via ADB
  app.get('/api/adb/device-info', requireAuth, async (req, res) => {
    const serial = typeof req.query.serial === 'string' ? req.query.serial.trim() : '';
    if (!serial || !SERIAL_REGEX.test(serial)) {
      res.status(400).json({ error: 'Valid device serial is required.' });
      return;
    }
    const adb = await checkAdb();
    if (!adb.available) {
      res.status(503).json({ error: 'ADB is not available on this host.' });
      return;
    }
    try {
      const adbBin = resolveToolBinary('adb');
      const props = await Promise.all([
        execFileAsync(adbBin, ['-s', serial, 'shell', 'getprop', 'ro.product.manufacturer'], { timeout: 4000, windowsHide: true }),
        execFileAsync(adbBin, ['-s', serial, 'shell', 'getprop', 'ro.product.model'], { timeout: 4000, windowsHide: true }),
        execFileAsync(adbBin, ['-s', serial, 'shell', 'getprop', 'ro.build.version.release'], { timeout: 4000, windowsHide: true }),
        execFileAsync(adbBin, ['-s', serial, 'shell', 'wm', 'size'], { timeout: 4000, windowsHide: true }),
        execFileAsync(adbBin, ['-s', serial, 'shell', 'dumpsys', 'battery'], { timeout: 4000, windowsHide: true }),
      ]);
      const wmLine = props[3].stdout.trim();
      const resMatch = wmLine.match(/(\d+x\d+)/);
      const batMatch = props[4].stdout.match(/level:\s*(\d+)/i);
      res.json({
        serial,
        manufacturer: props[0].stdout.trim() || 'Unknown',
        model: props[1].stdout.trim() || 'Android Device',
        androidVersion: props[2].stdout.trim() || 'Unknown',
        resolution: resMatch ? resMatch[1] : wmLine || 'Unknown',
        batteryLevel: batMatch ? Number(batMatch[1]) : null,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to read device info' });
    }
  });

  // Real Wireless ADB Pairing (supports optional immediate Connect Port step)
  app.post('/api/adb/pair', requireAuth, createEntitlementMiddleware('wirelessMirroring', 'Wireless ADB Mirroring'), async (req, res) => {
    const host = typeof req.body?.host === 'string' ? req.body.host.trim() : '';
    const port = Number(req.body?.port);
    const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
    const connectPortRaw = req.body?.connectPort;
    const connectPort = connectPortRaw !== undefined && connectPortRaw !== '' ? Number(connectPortRaw) : null;

    if (!HOST_REGEX.test(host)) {
      res.status(400).json({ error: 'Enter a valid IPv4 address or hostname.' });
      return;
    }
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      res.status(400).json({ error: 'Pairing port must be between 1 and 65535.' });
      return;
    }
    if (!PAIRING_CODE_REGEX.test(code)) {
      res.status(400).json({ error: 'Pairing code must be a 6-digit number.' });
      return;
    }
    if (connectPort !== null && (!Number.isInteger(connectPort) || connectPort < 1 || connectPort > 65535)) {
      res.status(400).json({ error: 'Connect port must be between 1 and 65535.' });
      return;
    }

    const adb = await checkAdb();
    if (!adb.available) {
      res.status(503).json({
        error: 'Host ADB is unavailable in this web sandbox. Use Cable-Free QR Mirror or run the Exclusive Mirror Desktop app (Windows / macOS / Linux).',
        adbAvailable: false,
      });
      return;
    }
    try {
      const adbBin = resolveToolBinary('adb');
      const { stdout, stderr } = await execFileAsync(adbBin, ['pair', `${host}:${port}`, code], {
        timeout: 12000,
        windowsHide: true,
      });
      const output = (stdout || stderr || '').trim();
      const ok = /successfully paired/i.test(output);
      if (!ok) {
        res.status(400).json({ ok: false, output });
        return;
      }

      if (connectPort !== null) {
        const connRes = await execFileAsync(adbBin, ['connect', `${host}:${connectPort}`], {
          timeout: 10000,
          windowsHide: true,
        });
        const connOutput = (connRes.stdout || connRes.stderr || '').trim();
        const connected = /connected to/i.test(connOutput) && !/cannot connect|failed/i.test(connOutput);
        res.status(connected ? 200 : 400).json({
          ok: connected,
          paired: true,
          connected,
          endpoint: `${host}:${connectPort}`,
          output: `${output} · ${connOutput}`,
        });
        return;
      }

      res.json({ ok: true, paired: true, connected: false, output });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'ADB pair failed' });
    }
  });

  // Real ADB Wireless / TCP Connect
  app.post('/api/adb/connect', requireAuth, createEntitlementMiddleware('wirelessMirroring', 'Wireless Mirroring'), async (req, res) => {
    const host = typeof req.body?.host === 'string' ? req.body.host.trim() : '';
    const port = Number(req.body?.port ?? 5555);

    if (!HOST_REGEX.test(host)) {
      res.status(400).json({ error: 'Enter a valid IPv4 address or hostname.' });
      return;
    }
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      res.status(400).json({ error: 'Port must be between 1 and 65535.' });
      return;
    }
    const adb = await checkAdb();
    if (!adb.available) {
      res.status(503).json({
        error: 'Host ADB is unavailable in this web sandbox. Use Wi-Fi QR Mirror or run the Exclusive Mirror Desktop app (Windows / macOS / Linux).',
        adbAvailable: false,
      });
      return;
    }
    try {
      const { stdout, stderr } = await execFileAsync(resolveToolBinary('adb'), ['connect', `${host}:${port}`], {
        timeout: 10000,
        windowsHide: true,
      });
      const output = (stdout || stderr || '').trim();
      const ok = /connected to/i.test(output) && !/cannot connect|failed/i.test(output);
      res.status(ok ? 200 : 400).json({ ok, output, endpoint: `${host}:${port}` });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'ADB connect failed' });
    }
  });

  app.post('/api/adb/disconnect', requireAuth, async (req, res) => {
    const endpoint = typeof req.body?.endpoint === 'string' ? req.body.endpoint.trim() : '';
    const adb = await checkAdb();
    if (!adb.available) {
      res.status(503).json({ error: 'ADB is not available on this host.' });
      return;
    }
    try {
      const args = endpoint && SERIAL_REGEX.test(endpoint) ? ['disconnect', endpoint] : ['disconnect'];
      const { stdout } = await execFileAsync(resolveToolBinary('adb'), args, {
        timeout: 5000,
        windowsHide: true,
      });
      res.json({ ok: true, output: stdout.trim() });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'ADB disconnect failed' });
    }
  });

  // Real ADB input injection (strictly validated)
  app.post('/api/adb/input', requireAuth, async (req, res) => {
    const serial = typeof req.body?.serial === 'string' ? req.body.serial.trim() : '';
    const type = typeof req.body?.type === 'string' ? req.body.type : '';

    if (!SERIAL_REGEX.test(serial)) {
      res.status(400).json({ error: 'Valid device serial required.' });
      return;
    }
    const adb = await checkAdb();
    if (!adb.available) {
      res.status(503).json({ error: 'ADB is not available on this host.' });
      return;
    }

    try {
      const adbBin = resolveToolBinary('adb');
      if (type === 'keyevent') {
        const key = typeof req.body?.key === 'string' ? req.body.key.toUpperCase() : '';
        const mapped = ALLOWED_KEYEVENTS.get(key);
        if (!mapped) {
          res.status(400).json({ error: 'Unsupported key event.' });
          return;
        }
        await execFileAsync(adbBin, ['-s', serial, 'shell', 'input', 'keyevent', mapped], {
          timeout: 3000,
          windowsHide: true,
        });
        res.json({ ok: true, dispatched: mapped });
        return;
      }

      if (type === 'tap') {
        const x = Math.round(Number(req.body?.x));
        const y = Math.round(Number(req.body?.y));
        if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x > 8192 || y > 8192) {
          res.status(400).json({ error: 'Invalid tap coordinates.' });
          return;
        }
        await execFileAsync(adbBin, ['-s', serial, 'shell', 'input', 'tap', String(x), String(y)], {
          timeout: 3000,
          windowsHide: true,
        });
        res.json({ ok: true, x, y });
        return;
      }

      if (type === 'swipe') {
        const x1 = Math.round(Number(req.body?.x1));
        const y1 = Math.round(Number(req.body?.y1));
        const x2 = Math.round(Number(req.body?.x2));
        const y2 = Math.round(Number(req.body?.y2));
        const duration = Math.max(50, Math.min(2000, Math.round(Number(req.body?.duration ?? 240))));
        if ([x1, y1, x2, y2].some((v) => !Number.isFinite(v) || v < 0 || v > 8192)) {
          res.status(400).json({ error: 'Invalid swipe coordinates.' });
          return;
        }
        await execFileAsync(
          adbBin,
          ['-s', serial, 'shell', 'input', 'swipe', String(x1), String(y1), String(x2), String(y2), String(duration)],
          { timeout: 5000, windowsHide: true }
        );
        res.json({ ok: true });
        return;
      }

      if (type === 'text') {
        const rawText = typeof req.body?.text === 'string' ? req.body.text : '';
        const safeText = rawText.replace(/[^a-zA-Z0-9 .,!?@_\-:/+=]/g, '').slice(0, 120).replace(/ /g, '%s');
        if (!safeText) {
          res.status(400).json({ error: 'Provide printable ASCII text to send.' });
          return;
        }
        await execFileAsync(adbBin, ['-s', serial, 'shell', 'input', 'text', safeText], {
          timeout: 4000,
          windowsHide: true,
        });
        res.json({ ok: true });
        return;
      }

      res.status(400).json({ error: 'Unsupported input type.' });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'ADB input dispatch failed' });
    }
  });

  // Real ADB screenshot capture
  app.get('/api/adb/screenshot', requireAuth, async (req, res) => {
    const serial = typeof req.query.serial === 'string' ? req.query.serial.trim() : '';
    if (!serial || !SERIAL_REGEX.test(serial)) {
      res.status(400).json({ error: 'Valid serial required.' });
      return;
    }
    const adb = await checkAdb();
    if (!adb.available) {
      res.status(503).json({ error: 'ADB is not available on this host.' });
      return;
    }
    try {
      const { stdout } = await execFileAsync(resolveToolBinary('adb'), ['-s', serial, 'exec-out', 'screencap', '-p'], {
        encoding: 'buffer',
        maxBuffer: 25 * 1024 * 1024,
        timeout: 8000,
        windowsHide: true,
      });
      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Content-Disposition', `attachment; filename="exclusive-mirror-${Date.now()}.png"`);
      res.send(stdout);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Screenshot failed' });
    }
  });

  // Live Android frame endpoint for in-app Host ADB mirroring (USB & Wireless ADB)
  app.get('/api/adb/live-frame', requireAuth, async (req, res) => {
    const serial = typeof req.query.serial === 'string' ? req.query.serial.trim() : '';
    if (!serial || !SERIAL_REGEX.test(serial)) {
      res.status(400).json({ error: 'Valid device serial required.' });
      return;
    }
    const adb = await checkAdb();
    if (!adb.available) {
      res.status(503).json({ error: 'ADB is not available on this host.' });
      return;
    }
    try {
      const { stdout } = await execFileAsync(
        resolveToolBinary('adb'),
        ['-s', serial, 'exec-out', 'screencap', '-p'],
        {
          encoding: 'buffer',
          maxBuffer: 25 * 1024 * 1024,
          timeout: 6000,
          windowsHide: true,
        }
      );
      if (!stdout || stdout.length < 16) {
        res.status(502).json({ error: 'Empty frame received from Android device.' });
        return;
      }
      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.send(stdout);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to read frame from Android device.',
      });
    }
  });

  // Generate secure 6-digit pairing token for local Wi-Fi handoff
  app.post('/api/pairing/generate', requireAuth, (_req, res) => {
    const num = crypto.randomInt(100000, 999999);
    const expiresAt = new Date(Date.now() + 5 * 60 * 1000).toISOString();
    res.json({
      code: String(num),
      fingerprint: crypto.randomBytes(4).toString('hex').toUpperCase(),
      expiresAt,
    });
  });

  // Real File Transfer Center (disk-backed with SHA-256)
  app.get('/api/transfers', requireAuth, (_req, res) => {
    const records = loadManifest().filter((rec) => {
      const resolved = resolveTransferPath(rec.storedName);
      return resolved !== null && fs.existsSync(resolved);
    });
    res.json({ files: records });
  });

  app.post('/api/transfers/upload', requireAuth, upload.single('file'), async (req, res) => {
    if (!req.file) {
      res.status(400).json({ error: 'No file uploaded.' });
      return;
    }
    const direction =
      req.body?.direction === 'android-to-pc' ? 'android-to-pc' : 'pc-to-android';
    const serial = typeof req.body?.serial === 'string' ? req.body.serial.trim() : '';

    try {
      const filePath = resolveTransferPath(req.file.filename);
      if (!filePath) {
        res.status(400).json({ error: 'Invalid upload destination.' });
        return;
      }
      const sha256 = await computeSha256(filePath);
      const originalName = sanitizeFilename(req.file.originalname);

      let adbPushed = false;
      let adbPath: string | undefined;
      if (direction === 'pc-to-android' && serial && SERIAL_REGEX.test(serial)) {
        const adb = await checkAdb();
        if (adb.available) {
          const remoteTarget = `/sdcard/Download/${originalName}`;
          try {
            await execFileAsync(resolveToolBinary('adb'), ['-s', serial, 'push', filePath, remoteTarget], {
              timeout: 25000,
              windowsHide: true,
            });
            adbPushed = true;
            adbPath = remoteTarget;
          } catch {
            adbPushed = false;
          }
        }
      }

      const record: TransferRecord = {
        id: crypto.randomUUID(),
        originalName,
        storedName: path.basename(filePath),
        size: req.file.size,
        mimeType: req.file.mimetype || 'application/octet-stream',
        category: categorizeFile(originalName, req.file.mimetype || ''),
        direction,
        sha256,
        uploadedAt: new Date().toISOString(),
        adbPushed,
        adbPath,
      };

      const manifest = loadManifest();
      manifest.unshift(record);
      saveManifest(manifest);
      res.status(201).json({ file: record });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to store uploaded file' });
    }
  });

  app.get('/api/transfers/:id/download', requireAuth, (req, res) => {
    const manifest = loadManifest();
    const record = manifest.find((r) => r.id === req.params.id);
    if (!record) {
      res.status(404).json({ error: 'File not found.' });
      return;
    }
    const filePath = resolveTransferPath(record.storedName);
    if (!filePath || !fs.existsSync(filePath)) {
      res.status(404).json({ error: 'File no longer exists on disk.' });
      return;
    }
    res.setHeader('Content-Type', record.mimeType || 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${sanitizeFilename(record.originalName)}"`);
    fs.createReadStream(filePath).pipe(res);
  });

  app.delete('/api/transfers/:id', requireAuth, (req, res) => {
    const manifest = loadManifest();
    const idx = manifest.findIndex((r) => r.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'File not found.' });
      return;
    }
    const [removed] = manifest.splice(idx, 1);
    saveManifest(manifest);
    const filePath = resolveTransferPath(removed.storedName);
    if (filePath && fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
    res.json({ ok: true, id: removed.id });
  });

  // Real downloadable Windows PowerShell ADB setup script tailored to settings
  app.get('/api/export/windows-setup', requireAuth, (req, res) => {
    const resolution = String(req.query.resolution || '1440p').replace(/[^a-zA-Z0-9]/g, '');
    const fps = Math.max(30, Math.min(120, Number(req.query.fps) || 60));
    const bitrate = Math.max(4, Math.min(100, Number(req.query.bitrate) || 20));
    const codec = ['h264', 'h265', 'av1'].includes(String(req.query.codec)) ? String(req.query.codec) : 'h265';

    const script = `# Exclusive Mirror Pro - Windows 10/11 ADB Setup Script
# Installs/verifies Android Platform Tools (ADB) via winget for USB and Wireless ADB debugging.
# Mirroring runs directly inside the Exclusive Mirror Pro desktop application.

$ErrorActionPreference = "Stop"
Write-Host "Exclusive Mirror Pro - ADB Environment Setup" -ForegroundColor Cyan

if (-not (Get-Command winget -ErrorAction SilentlyContinue)) {
  Write-Host "Windows Package Manager (winget) not found. Install App Installer from Microsoft Store." -ForegroundColor Yellow
  exit 1
}

if (-not (Get-Command adb -ErrorAction SilentlyContinue)) {
  Write-Host "Installing Google Android Platform Tools (ADB)..."
  winget install --id Google.PlatformTools -e --accept-source-agreements --accept-package-agreements
} else {
  Write-Host "ADB detected: $((adb version | Select-Object -First 1))" -ForegroundColor Green
}

Write-Host ""
Write-Host "Checking connected Android devices..."
adb devices -l

Write-Host ""
Write-Host "Configured profile: ${resolution} @ ${fps} FPS, ${bitrate} Mbps, ${codec}"
Write-Host "Open the Exclusive Mirror Pro desktop app and click Start In-App Mirror."
`;

    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="Setup-ExclusiveMirror.ps1"');
    res.send(script);
  });

  // Public desktop release metadata backed directly by GitHub Releases API
  const releaseCache: { key: string; fetchedAt: number; payload: Record<string, unknown> } = {
    key: '',
    fetchedAt: 0,
    payload: {},
  };

  registerReleaseHistoryRoutes(app, resolveGitHubRepo);

  app.get('/api/releases/latest', async (req, res) => {
    const includeBeta = req.query.channel === 'beta';
    const repo = resolveGitHubRepo();
    if (!repo) {
      res.json({
        configured: false,
        repo: null,
        channel: includeBeta ? 'beta' : 'stable',
        reason:
          'No GitHub repository is configured yet. Set GITHUB_REPOSITORY (owner/repo) or GH_OWNER and GH_REPO in environment variables to display live published installers.',
        release: null,
        assets: [],
      });
      return;
    }

    const forceRefresh = req.query.refresh === '1';
    const cacheKey = `${repo}:${includeBeta ? 'beta' : 'stable'}`;
    if (!forceRefresh && releaseCache.key === cacheKey && Date.now() - releaseCache.fetchedAt < 15 * 1000) {
      res.json(releaseCache.payload);
      return;
    }

    try {
      const headers: Record<string, string> = {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'Exclusive-Mirror-Pro-Server',
        ...(forceRefresh ? { 'Cache-Control': 'no-cache', Pragma: 'no-cache' } : {}),
      };
      const apiUrl = includeBeta
        ? `https://api.github.com/repos/${repo}/releases?per_page=10`
        : `https://api.github.com/repos/${repo}/releases/latest`;
      const ghRes = await fetch(apiUrl, { headers });
      if (ghRes.status === 404) {
        const emptyPayload = {
          configured: true,
          repo,
          channel: includeBeta ? 'beta' : 'stable',
          releasesUrl: `https://github.com/${repo}/releases`,
          reason: `No published ${includeBeta ? 'beta or stable' : 'stable'} release found yet on ${repo}. Push a version tag (e.g. v2.0.0) to trigger GitHub Actions.`,
          release: null,
          assets: [],
        };
        releaseCache.key = cacheKey;
        releaseCache.fetchedAt = Date.now();
        releaseCache.payload = emptyPayload;
        res.json(emptyPayload);
        return;
      }
      if (!ghRes.ok) {
        res.status(502).json({
          configured: true,
          repo,
          releasesUrl: `https://github.com/${repo}/releases`,
          reason: `GitHub API returned HTTP ${ghRes.status}.`,
          release: null,
          assets: [],
        });
        return;
      }

      const raw = await ghRes.json();
      const target = includeBeta
        ? (Array.isArray(raw) ? raw.find((r: any) => !r.draft) : null)
        : raw;

      if (!target || target.draft) {
        const emptyPayload = {
          configured: true,
          repo,
          channel: includeBeta ? 'beta' : 'stable',
          releasesUrl: `https://github.com/${repo}/releases`,
          reason: `No published release is available yet on ${repo}.`,
          release: null,
          assets: [],
        };
        releaseCache.key = cacheKey;
        releaseCache.fetchedAt = Date.now();
        releaseCache.payload = emptyPayload;
        res.json(emptyPayload);
        return;
      }

      const rawAssets: Array<Record<string, any>> = Array.isArray(target.assets) ? target.assets : [];
      const checksumAsset = rawAssets.find((a) => /^sha256sums(\.txt)?$/i.test(String(a.name || '')));
      const checksumMap = new Map<string, string>();
      if (checksumAsset?.browser_download_url) {
        try {
          const sumRes = await fetch(String(checksumAsset.browser_download_url), {
            headers: { 'User-Agent': 'Exclusive-Mirror-Pro-Server' },
          });
          if (sumRes.ok) {
            const text = await sumRes.text();
            for (const line of text.split(/\r?\n/)) {
              const match = line.trim().match(/^([a-fA-F0-9]{64})\s+\*?(.+)$/);
              if (match) {
                checksumMap.set(path.basename(match[2].trim()), match[1].toLowerCase());
              }
            }
          }
        } catch {
          // Checksums remain null if file cannot be read
        }
      }

      const installerAssets = rawAssets
        .filter((a) => /\.(exe|msi|dmg|zip|AppImage|deb|rpm)$/i.test(String(a.name || '')))
        .map((a) => {
          const name = String(a.name || '');
          const lower = name.toLowerCase();
          const platform = lower.endsWith('.exe') || lower.endsWith('.msi') || lower.includes('win')
            ? 'windows'
            : lower.endsWith('.dmg') || lower.includes('mac') || lower.includes('darwin')
              ? 'macos'
              : 'linux';
          const arch = lower.includes('arm64') || lower.includes('aarch64')
            ? 'ARM64'
            : lower.includes('universal')
              ? 'Universal'
              : 'x64';
          const format = name.split('.').pop()?.toUpperCase() || 'FILE';
          return {
            name,
            platform,
            arch,
            format,
            sizeBytes: Number(a.size) || 0,
            downloadUrl: String(a.browser_download_url || ''),
            downloadCount: Number(a.download_count) || 0,
            sha256: checksumMap.get(name) || null,
          };
        });

      const payload = {
        configured: true,
        repo,
        channel: includeBeta ? 'beta' : 'stable',
        releasesUrl: `https://github.com/${repo}/releases`,
        reason: null,
        release: {
          tagName: String(target.tag_name || ''),
          name: String(target.name || target.tag_name || ''),
          body: String(target.body || ''),
          publishedAt: String(target.published_at || ''),
          prerelease: Boolean(target.prerelease),
          htmlUrl: String(target.html_url || `https://github.com/${repo}/releases`),
        },
        assets: installerAssets,
      };
      releaseCache.key = cacheKey;
      releaseCache.fetchedAt = Date.now();
      releaseCache.payload = payload;
      res.json(payload);
    } catch (err) {
      res.status(502).json({
        configured: true,
        repo,
        releasesUrl: `https://github.com/${repo}/releases`,
        reason: err instanceof Error ? err.message : 'Unable to reach GitHub Releases API.',
        release: null,
        assets: [],
      });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, '.');
    const clientDist = fs.existsSync(path.resolve(process.cwd(), 'dist', 'index.html'))
      ? path.resolve(process.cwd(), 'dist')
      : distDir;
    app.use(express.static(clientDist));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(clientDist, 'index.html'));
    });
  }

  attachAdbMirrorWebSocket(httpServer, {
    resolveAdbBinary: () => resolveToolBinary('adb'),
    checkAdb: () => checkAdb(),
  });

  httpServer.listen(PORT, HOST, () => {
    console.log(`Exclusive Mirror server running on http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Exclusive Mirror server:', err);
  process.exit(1);
});
