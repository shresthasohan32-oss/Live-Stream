import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from './dataPaths.ts';

export type UserRole = 'admin' | 'user';

export type ProfileThemeAccent = 'blue' | 'violet' | 'emerald' | 'amber' | 'rose';

export interface StoredUser {
  id: string;
  username: string;
  email: string;
  displayName?: string;
  bio?: string;
  emoji?: string;
  themeAccent?: ProfileThemeAccent;
  avatarFileName?: string | null;
  externalAvatarUrl?: string | null;
  emailVerified?: boolean;
  loginOtpEnabled?: boolean;
  trustedDeviceHashes?: string[];
  suspended?: boolean;
  suspendedReason?: string | null;
  role: UserRole;
  passwordSalt: string;
  passwordHash: string;
  createdAt: string;
  lastLoginAt: string | null;
}

export interface PublicUser {
  id: string;
  username: string;
  email: string;
  displayName: string;
  bio: string;
  emoji: string;
  themeAccent: ProfileThemeAccent;
  avatarUrl: string | null;
  emailVerified: boolean;
  loginOtpEnabled: boolean;
  suspended: boolean;
  suspendedReason: string | null;
  role: UserRole;
  createdAt: string;
  lastLoginAt: string | null;
}

interface AuthSession {
  tokenHash: string;
  userId: string;
  rememberMe: boolean;
  createdAt: number;
  expiresAt: number;
  userAgent: string;
}

interface ResetTokenEntry {
  tokenHash: string;
  userId: string;
  expiresAt: number;
}

interface AuthSettings {
  allowPublicRegistration: boolean;
  requireLoginOtpGlobal: boolean;
}

interface PersistedAuthDb {
  users: StoredUser[];
  settings: AuthSettings;
}

const AUTH_DB_PATH = path.resolve(DATA_DIR, 'auth-store.json');

const SHORT_SESSION_MS = 12 * 60 * 60 * 1000; // 12 hours
const REMEMBER_SESSION_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const RESET_TOKEN_MS = 30 * 60 * 1000; // 30 minutes
const MAX_SESSIONS = 2000;

export const REMEMBER_COOKIE_NAME = 'em_auth_remember';
export const TRUSTED_DEVICE_COOKIE_NAME = 'em_trusted_device';

const globalAuth = globalThis as typeof globalThis & {
  __emAuthSessions?: Map<string, AuthSession>;
  __emResetTokens?: Map<string, ResetTokenEntry>;
};

const activeSessions: Map<string, AuthSession> =
  (globalAuth.__emAuthSessions ??= new Map<string, AuthSession>());
const resetTokens: Map<string, ResetTokenEntry> =
  (globalAuth.__emResetTokens ??= new Map<string, ResetTokenEntry>());

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function loadDb(): PersistedAuthDb {
  try {
    if (!fs.existsSync(AUTH_DB_PATH)) {
      return {
        users: [],
        settings: { allowPublicRegistration: true, requireLoginOtpGlobal: false },
      };
    }
    const raw = fs.readFileSync(AUTH_DB_PATH, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<PersistedAuthDb>;
    return {
      users: Array.isArray(parsed.users) ? parsed.users : [],
      settings: {
        allowPublicRegistration:
          typeof parsed.settings?.allowPublicRegistration === 'boolean'
            ? parsed.settings.allowPublicRegistration
            : true,
        requireLoginOtpGlobal: Boolean(parsed.settings?.requireLoginOtpGlobal),
      },
    };
  } catch {
    return {
      users: [],
      settings: { allowPublicRegistration: true, requireLoginOtpGlobal: false },
    };
  }
}

function saveDb(db: PersistedAuthDb): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmpPath = `${AUTH_DB_PATH}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(db, null, 2), 'utf-8');
  fs.renameSync(tmpPath, AUTH_DB_PATH);
}

export function toPublicUser(user: StoredUser): PublicUser {
  return {
    id: user.id,
    username: user.username,
    email: user.email,
    displayName: user.displayName || user.username,
    bio: user.bio || '',
    emoji: user.emoji || '🎮',
    themeAccent: user.themeAccent || 'blue',
    avatarUrl: user.avatarFileName
      ? `/api/profile/avatar/${encodeURIComponent(user.avatarFileName)}`
      : user.externalAvatarUrl || null,
    emailVerified: Boolean(user.emailVerified),
    loginOtpEnabled: Boolean(user.loginOtpEnabled),
    suspended: Boolean(user.suspended),
    suspendedReason: user.suspendedReason || null,
    role: user.role,
    createdAt: user.createdAt,
    lastLoginAt: user.lastLoginAt,
  };
}

export async function hashPassword(password: string, existingSalt?: string): Promise<{ salt: string; hash: string }> {
  const salt = existingSalt || crypto.randomBytes(16).toString('hex');
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, 64, { N: 16384, r: 8, p: 1 }, (err, derived) => {
      if (err) return reject(err);
      resolve({ salt, hash: derived.toString('hex') });
    });
  });
}

export async function verifyPassword(password: string, salt: string, expectedHashHex: string): Promise<boolean> {
  try {
    const { hash } = await hashPassword(password, salt);
    const actualBuf = Buffer.from(hash, 'hex');
    const expectedBuf = Buffer.from(expectedHashHex, 'hex');
    return actualBuf.length === expectedBuf.length && crypto.timingSafeEqual(actualBuf, expectedBuf);
  } catch {
    return false;
  }
}

export function getAuthMeta() {
  const db = loadDb();
  return {
    bootstrapRequired: db.users.length === 0,
    allowPublicRegistration: db.settings.allowPublicRegistration,
    requireLoginOtpGlobal: db.settings.requireLoginOtpGlobal,
    userCount: db.users.length,
  };
}

export function getAuthSettings(): AuthSettings {
  return loadDb().settings;
}

export function updateAuthSettings(patch: Partial<AuthSettings>): AuthSettings {
  const db = loadDb();
  if (typeof patch.allowPublicRegistration === 'boolean') {
    db.settings.allowPublicRegistration = patch.allowPublicRegistration;
  }
  if (typeof patch.requireLoginOtpGlobal === 'boolean') {
    db.settings.requireLoginOtpGlobal = patch.requireLoginOtpGlobal;
  }
  saveDb(db);
  return db.settings;
}

export function listPublicUsers(): PublicUser[] {
  return loadDb().users.map(toPublicUser);
}

export function findUserByIdentifier(identifier: string): StoredUser | null {
  const norm = identifier.trim().toLowerCase();
  if (!norm) return null;
  const db = loadDb();
  return (
    db.users.find(
      (u) => u.email.toLowerCase() === norm || u.username.toLowerCase() === norm
    ) || null
  );
}

export function findUserById(userId: string): StoredUser | null {
  return loadDb().users.find((u) => u.id === userId) || null;
}

export async function createUser(input: {
  username: string;
  email: string;
  displayName?: string;
  password: string;
  role: UserRole;
  emailVerified?: boolean;
  onlyIfBootstrap?: boolean;
}): Promise<{ user?: PublicUser; error?: string; status?: number }> {
  const username = input.username.trim();
  const email = input.email.trim().toLowerCase();
  const rawDisplayName = (input.displayName || '').trim().replace(/\s+/g, ' ').slice(0, 48);
  const displayName = rawDisplayName || username.replace(/[^A-Za-z]/g, '');
  const password = input.password;

  if (!/^[A-Za-z0-9]{3,32}$/.test(username)) {
    return { error: 'Username must be 3–32 characters using letters and numbers only.', status: 400 };
  }
  if (rawDisplayName && !/^[A-Za-z]+(?: [A-Za-z]+)*$/.test(rawDisplayName)) {
    return { error: 'Name must contain letters only (no numbers or symbols).', status: 400 };
  }
  if (rawDisplayName && rawDisplayName.length < 2) {
    return { error: 'Name must be at least 2 letters.', status: 400 };
  }
  if (!/^[a-z0-9._%+-]+@gmail\.com$/i.test(email)) {
    return { error: 'Please use a valid @gmail.com email address.', status: 400 };
  }
  if (password.length < 8 || password.length > 128) {
    return { error: 'Password must be between 8 and 128 characters.', status: 400 };
  }

  const db = loadDb();
  if (input.onlyIfBootstrap && db.users.length > 0) {
    return { error: 'Administrator account has already been claimed.', status: 409 };
  }
  if (db.users.some((u) => u.email.toLowerCase() === email)) {
    return { error: 'An account with this Gmail address already exists.', status: 409 };
  }
  if (db.users.some((u) => u.username.toLowerCase() === username.toLowerCase())) {
    return { error: 'This username is already taken. Please choose another.', status: 409 };
  }

  const { salt, hash } = await hashPassword(password);
  const user: StoredUser = {
    id: crypto.randomUUID(),
    username,
    email,
    displayName: displayName || username,
    bio: '',
    emoji: '🎮',
    themeAccent: 'blue',
    avatarFileName: null,
    emailVerified: Boolean(input.emailVerified),
    loginOtpEnabled: false,
    suspended: false,
    suspendedReason: null,
    role: input.role,
    passwordSalt: salt,
    passwordHash: hash,
    createdAt: new Date().toISOString(),
    lastLoginAt: null,
  };
  db.users.push(user);
  saveDb(db);
  return { user: toPublicUser(user) };
}

export function updateUserProfile(
  userId: string,
  patch: {
    displayName?: string;
    bio?: string;
    emoji?: string;
    themeAccent?: ProfileThemeAccent;
    loginOtpEnabled?: boolean;
  }
): { user?: PublicUser; error?: string } {
  const db = loadDb();
  const target = db.users.find((u) => u.id === userId);
  if (!target) return { error: 'User not found.' };
  if (typeof patch.displayName === 'string') {
    const clean = patch.displayName.trim().replace(/\s+/g, ' ').slice(0, 48);
    if (clean.length < 2) return { error: 'Name must be at least 2 letters.' };
    if (clean !== (target.displayName || '').trim() && !/^[A-Za-z]+(?: [A-Za-z]+)*$/.test(clean)) {
      return { error: 'Name must contain letters only (no numbers or symbols).' };
    }
    target.displayName = clean;
  }
  if (typeof patch.bio === 'string') {
    target.bio = patch.bio.trim().slice(0, 280);
  }
  if (typeof patch.emoji === 'string') {
    target.emoji = patch.emoji.trim().slice(0, 8) || '🎮';
  }
  if (patch.themeAccent && ['blue', 'violet', 'emerald', 'amber', 'rose'].includes(patch.themeAccent)) {
    target.themeAccent = patch.themeAccent;
  }
  if (typeof patch.loginOtpEnabled === 'boolean') {
    target.loginOtpEnabled = patch.loginOtpEnabled;
  }
  saveDb(db);
  return { user: toPublicUser(target) };
}

export function setUserAvatar(userId: string, avatarFileName: string | null): { user?: PublicUser; previousFile?: string | null; error?: string } {
  const db = loadDb();
  const target = db.users.find((u) => u.id === userId);
  if (!target) return { error: 'User not found.' };
  const previousFile = target.avatarFileName || null;
  target.avatarFileName = avatarFileName;
  if (avatarFileName === null) {
    target.externalAvatarUrl = null;
  }
  saveDb(db);
  return { user: toPublicUser(target), previousFile };
}

export function setUserExternalAvatar(userId: string, url: string | null): PublicUser | null {
  const db = loadDb();
  const target = db.users.find((u) => u.id === userId);
  if (!target) return null;
  const cleanUrl =
    typeof url === 'string' && url.startsWith('https://') && url.length <= 512
      ? url.trim()
      : null;
  target.externalAvatarUrl = cleanUrl;
  saveDb(db);
  return toPublicUser(target);
}

export function setUserEmailVerified(userId: string, verified: boolean): { user?: PublicUser; error?: string } {
  const db = loadDb();
  const target = db.users.find((u) => u.id === userId);
  if (!target) return { error: 'User not found.' };
  target.emailVerified = verified;
  saveDb(db);
  return { user: toPublicUser(target) };
}

export function setUserSuspended(
  userId: string,
  actingUserId: string,
  suspended: boolean,
  reason?: string
): { user?: PublicUser; error?: string } {
  if (userId === actingUserId && suspended) {
    return { error: 'You cannot suspend your own administrator account.' };
  }
  const db = loadDb();
  const target = db.users.find((u) => u.id === userId);
  if (!target) return { error: 'User not found.' };
  target.suspended = suspended;
  target.suspendedReason = suspended ? (reason?.trim().slice(0, 200) || 'Suspended by administrator') : null;
  saveDb(db);
  if (suspended) revokeUserSessions(userId);
  return { user: toPublicUser(target) };
}

export function touchLastLogin(userId: string): void {
  const db = loadDb();
  const target = db.users.find((u) => u.id === userId);
  if (target) {
    target.lastLoginAt = new Date().toISOString();
    saveDb(db);
  }
}

export function updateUserRole(userId: string, role: UserRole): { user?: PublicUser; error?: string } {
  const db = loadDb();
  const target = db.users.find((u) => u.id === userId);
  if (!target) return { error: 'User not found.' };
  const adminCount = db.users.filter((u) => u.role === 'admin').length;
  if (target.role === 'admin' && role !== 'admin' && adminCount <= 1) {
    return { error: 'At least one administrator account must remain.' };
  }
  target.role = role;
  saveDb(db);
  return { user: toPublicUser(target) };
}

export function deleteUserAccount(userId: string, actingUserId: string): { ok?: boolean; error?: string } {
  if (userId === actingUserId) {
    return { error: 'You cannot delete your own active account.' };
  }
  const db = loadDb();
  const target = db.users.find((u) => u.id === userId);
  if (!target) return { error: 'User not found.' };
  const adminCount = db.users.filter((u) => u.role === 'admin').length;
  if (target.role === 'admin' && adminCount <= 1) {
    return { error: 'Cannot delete the last administrator account.' };
  }
  db.users = db.users.filter((u) => u.id !== userId);
  saveDb(db);
  revokeUserSessions(userId);
  return { ok: true };
}

export async function changeUserPassword(userId: string, newPassword: string): Promise<{ ok?: boolean; error?: string }> {
  if (newPassword.length < 8 || newPassword.length > 128) {
    return { error: 'Password must be between 8 and 128 characters.' };
  }
  const db = loadDb();
  const target = db.users.find((u) => u.id === userId);
  if (!target) return { error: 'User not found.' };
  const { salt, hash } = await hashPassword(newPassword);
  target.passwordSalt = salt;
  target.passwordHash = hash;
  saveDb(db);
  return { ok: true };
}

function pruneExpiredSessions(): void {
  const now = Date.now();
  for (const [key, entry] of activeSessions.entries()) {
    if (entry.expiresAt <= now) activeSessions.delete(key);
  }
  while (activeSessions.size >= MAX_SESSIONS) {
    const oldest = activeSessions.keys().next().value;
    if (!oldest) break;
    activeSessions.delete(oldest);
  }
}

export function createSession(
  userId: string,
  rememberMe: boolean,
  userAgent: string
): { rawToken: string; maxAgeMs: number } {
  pruneExpiredSessions();
  const rawToken = crypto.randomBytes(32).toString('base64url');
  const tokenHash = sha256Hex(rawToken);
  const maxAgeMs = rememberMe ? REMEMBER_SESSION_MS : SHORT_SESSION_MS;
  activeSessions.set(tokenHash, {
    tokenHash,
    userId,
    rememberMe,
    createdAt: Date.now(),
    expiresAt: Date.now() + maxAgeMs,
    userAgent: (userAgent || 'Unknown browser').slice(0, 140),
  });
  return { rawToken, maxAgeMs };
}

export function getSessionUser(rawToken: string | undefined): { user: PublicUser; sessionHash: string } | null {
  if (!rawToken) return null;
  const tokenHash = sha256Hex(rawToken);
  const entry = activeSessions.get(tokenHash);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    activeSessions.delete(tokenHash);
    return null;
  }
  const user = findUserById(entry.userId);
  if (!user || user.suspended) {
    activeSessions.delete(tokenHash);
    return null;
  }
  return { user: toPublicUser(user), sessionHash: tokenHash };
}

export function revokeSessionToken(rawToken: string | undefined): void {
  if (!rawToken) return;
  activeSessions.delete(sha256Hex(rawToken));
}

export function revokeUserSessions(userId: string, keepSessionHash?: string): number {
  let removed = 0;
  for (const [hash, entry] of activeSessions.entries()) {
    if (entry.userId === userId && hash !== keepSessionHash) {
      activeSessions.delete(hash);
      removed += 1;
    }
  }
  return removed;
}

export function listUserSessions(userId: string, currentHash: string) {
  const now = Date.now();
  const list: Array<{
    id: string;
    rememberMe: boolean;
    createdAt: string;
    expiresAt: string;
    userAgent: string;
    current: boolean;
  }> = [];
  for (const [hash, entry] of activeSessions.entries()) {
    if (entry.expiresAt <= now) {
      activeSessions.delete(hash);
      continue;
    }
    if (entry.userId === userId) {
      list.push({
        id: hash.slice(0, 12),
        rememberMe: entry.rememberMe,
        createdAt: new Date(entry.createdAt).toISOString(),
        expiresAt: new Date(entry.expiresAt).toISOString(),
        userAgent: entry.userAgent,
        current: hash === currentHash,
      });
    }
  }
  return list;
}

export function issuePasswordResetToken(userId: string): { rawToken: string; expiresAt: string } {
  const now = Date.now();
  for (const [k, v] of resetTokens.entries()) {
    if (v.expiresAt <= now) resetTokens.delete(k);
  }
  const rawToken = crypto.randomBytes(24).toString('hex');
  const tokenHash = sha256Hex(rawToken);
  const expiresAt = now + RESET_TOKEN_MS;
  resetTokens.set(tokenHash, { tokenHash, userId, expiresAt });
  return { rawToken, expiresAt: new Date(expiresAt).toISOString() };
}

export async function consumePasswordResetToken(
  rawToken: string,
  newPassword: string
): Promise<{ ok?: boolean; error?: string }> {
  const tokenHash = sha256Hex(rawToken.trim());
  const entry = resetTokens.get(tokenHash);
  if (!entry) return { error: 'Invalid or expired reset token.' };
  if (entry.expiresAt <= Date.now()) {
    resetTokens.delete(tokenHash);
    return { error: 'Reset token has expired. Request a new one.' };
  }
  const changed = await changeUserPassword(entry.userId, newPassword);
  if (changed.error) return changed;
  resetTokens.delete(tokenHash);
  revokeUserSessions(entry.userId);
  return { ok: true };
}

export function issueTrustedDeviceToken(userId: string): { rawToken: string; maxAgeMs: number } {
  const db = loadDb();
  const user = db.users.find((u) => u.id === userId);
  const rawToken = crypto.randomBytes(32).toString('hex');
  const hash = sha256Hex(rawToken);
  if (user) {
    const prev = Array.isArray(user.trustedDeviceHashes) ? user.trustedDeviceHashes : [];
    user.trustedDeviceHashes = [hash, ...prev.filter((h) => h !== hash)].slice(0, 10);
    saveDb(db);
  }
  return { rawToken, maxAgeMs: 90 * 24 * 60 * 60 * 1000 };
}

export function isTrustedDeviceTokenValid(userId: string, rawToken: string | undefined): boolean {
  if (!rawToken || typeof rawToken !== 'string') return false;
  const db = loadDb();
  const user = db.users.find((u) => u.id === userId);
  if (!user || !Array.isArray(user.trustedDeviceHashes) || user.trustedDeviceHashes.length === 0) {
    return false;
  }
  const actualBuf = Buffer.from(sha256Hex(rawToken), 'hex');
  return user.trustedDeviceHashes.some((stored) => {
    try {
      const expectedBuf = Buffer.from(stored, 'hex');
      return actualBuf.length === expectedBuf.length && crypto.timingSafeEqual(actualBuf, expectedBuf);
    } catch {
      return false;
    }
  });
}

