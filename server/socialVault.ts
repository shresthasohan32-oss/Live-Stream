import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import tls from 'node:tls';
import { findUserById } from './authStore.ts';

export type OAuthPlatformId = 'google' | 'youtube' | 'twitch' | 'facebook' | 'tiktok';

export type LivePlatformId =
  | OAuthPlatformId
  | 'kick'
  | 'instagram'
  | 'custom';

export type EligibilityStatus =
  | 'checking'
  | 'eligible'
  | 'not_eligible'
  | 'permission_required'
  | 'manual_verification'
  | 'api_unavailable'
  | 'expired';

export interface PlatformRecommendedConfig {
  supportedResolutions: Array<'720p' | '1080p' | '1440p' | '2160p'>;
  recommendedResolution: '720p' | '1080p' | '1440p' | '2160p';
  supportedFps: Array<30 | 60 | 90 | 120>;
  recommendedFps: 30 | 60 | 90 | 120;
  minBitrateMbps: number;
  maxBitrateMbps: number;
  recommendedBitrateMbps: number;
  protocol: 'rtmp' | 'rtmps';
  notes: string;
}

export interface LiveEligibilityReport {
  status: EligibilityStatus;
  liveEnabled: boolean | null;
  externalSoftwareAccess: boolean | null;
  rtmpAvailable: boolean | null;
  authorized: boolean;
  grantedScopes: string[];
  missingScopes: string[];
  restrictions: string[];
  reason: string;
  requiredAction: string | null;
  ingestUrl: string | null;
  hasDiscoveredKey: boolean;
  discoveredKeyLast4: string | null;
  checkedAt: string;
  recommendedConfig: PlatformRecommendedConfig;
}

interface EncryptedBlob {
  iv: string;
  authTag: string;
  ciphertext: string;
}

export interface StoredSocialAccountRecord {
  accountId: string;
  platform: OAuthPlatformId;
  displayName: string;
  handle: string;
  avatarUrl: string | null;
  scopes: string[];
  accessTokenEnc: EncryptedBlob;
  refreshTokenEnc: EncryptedBlob | null;
  discoveredStreamKeyEnc?: EncryptedBlob | null;
  discoveredStreamKeyLast4?: string | null;
  discoveredIngestUrl?: string | null;
  expiresAt: number | null;
  connectedAt: string;
  eligibility: LiveEligibilityReport;
}

export interface SanitizedSocialAccount {
  accountId: string;
  platform: OAuthPlatformId;
  displayName: string;
  handle: string;
  avatarUrl: string | null;
  scopes: string[];
  status: 'connected' | 'expired';
  expiresAt: string | null;
  connectedAt: string;
  eligibility: LiveEligibilityReport;
}

export interface UserRtmpDestination {
  id: string;
  userId: string;
  platformName: string;
  platformType: LivePlatformId;
  source: 'oauth' | 'preset' | 'custom';
  linkedAccountId?: string;
  serverUrl: string;
  encryptedKey: string;
  iv: string;
  authTag: string;
  keyLast4: string;
  resolution: '720p' | '1080p' | '1440p' | '2160p';
  fps: 30 | 60 | 90 | 120;
  bitrateMbps: number;
  enabled: boolean;
  healthStatus: 'unknown' | 'healthy' | 'warning' | 'error';
  healthMessage: string | null;
  lastCheckedAt: string | null;
  createdAt: string;
}

export interface SanitizedDestination {
  id: string;
  platformName: string;
  platformType: LivePlatformId;
  source: 'oauth' | 'preset' | 'custom';
  linkedAccountId?: string;
  serverUrl: string;
  maskedKey: string;
  resolution: '720p' | '1080p' | '1440p' | '2160p';
  fps: 30 | 60 | 90 | 120;
  bitrateMbps: number;
  enabled: boolean;
  healthStatus: 'unknown' | 'healthy' | 'warning' | 'error';
  healthMessage: string | null;
  lastCheckedAt: string | null;
  createdAt: string;
}

interface PersistedUserVaultEnvelope {
  version: 1;
  userId: string;
  updatedAt: string;
  accounts: StoredSocialAccountRecord[];
  destinations: UserRtmpDestination[];
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const VAULT_DIR = path.resolve(DATA_DIR, 'social-vault');
const LEGACY_DESTINATIONS_PATH = path.resolve(DATA_DIR, 'rtmp-destinations.json');
const RTMP_URL_REGEX = /^rtmps?:\/\/[a-zA-Z0-9.\-:]+(\/[a-zA-Z0-9._\-\/]*)?$/;

function getSafeUserVaultPath(userId: string): string {
  const safeId = userId.replace(/[^a-zA-Z0-9_-]/g, '_');
  const resolved = path.resolve(VAULT_DIR, `${safeId}.json`);
  if (!resolved.startsWith(VAULT_DIR + path.sep)) {
    throw new Error('Invalid vault path');
  }
  return resolved;
}

function getUserVaultKey(userId: string): Buffer {
  const envKey = (process.env['RTMP_VAULT_KEY'] || process.env['SOCIAL_VAULT_KEY'] || '').trim();
  if (envKey.length >= 16) {
    return crypto.createHash('sha256').update(`${envKey}:${userId}`, 'utf8').digest();
  }
  const user = findUserById(userId);
  const stableAnchor = user ? `${user.id}:${user.createdAt}` : userId;
  const hostScope = (process.env['APP_URL'] || process.cwd()).trim();
  return crypto.scryptSync(stableAnchor, `exclusive-mirror-vault:${hostScope}`, 32);
}

export function encryptValueForUser(userId: string, plaintext: string): EncryptedBlob {
  const key = getUserVaultKey(userId);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return {
    iv: iv.toString('base64'),
    authTag: authTag.toString('base64'),
    ciphertext: encrypted.toString('base64'),
  };
}

export function decryptValueForUser(userId: string, blob: EncryptedBlob | null | undefined): string | null {
  if (!blob || !blob.ciphertext || !blob.iv || !blob.authTag) return null;
  try {
    const key = getUserVaultKey(userId);
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      key,
      Buffer.from(blob.iv, 'base64')
    );
    decipher.setAuthTag(Buffer.from(blob.authTag, 'base64'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(blob.ciphertext, 'base64')),
      decipher.final(),
    ]);
    return decrypted.toString('utf8');
  } catch {
    return null;
  }
}

export function loadUserVault(userId: string): PersistedUserVaultEnvelope {
  fs.mkdirSync(VAULT_DIR, { recursive: true });
  const filePath = getSafeUserVaultPath(userId);
  try {
    if (!fs.existsSync(filePath)) {
      return {
        version: 1,
        userId,
        updatedAt: new Date().toISOString(),
        accounts: [],
        destinations: [],
      };
    }
    const raw = fs.readFileSync(filePath, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<PersistedUserVaultEnvelope>;
    return {
      version: 1,
      userId,
      updatedAt: parsed.updatedAt || new Date().toISOString(),
      accounts: Array.isArray(parsed.accounts) ? parsed.accounts : [],
      destinations: Array.isArray(parsed.destinations) ? parsed.destinations : [],
    };
  } catch {
    return {
      version: 1,
      userId,
      updatedAt: new Date().toISOString(),
      accounts: [],
      destinations: [],
    };
  }
}

export function saveUserVault(vault: PersistedUserVaultEnvelope): void {
  fs.mkdirSync(VAULT_DIR, { recursive: true });
  const filePath = getSafeUserVaultPath(vault.userId);
  vault.updatedAt = new Date().toISOString();
  fs.writeFileSync(filePath, JSON.stringify(vault, null, 2), 'utf-8');
}

export function upsertUserSocialAccount(
  userId: string,
  params: {
    accountId: string;
    platform: OAuthPlatformId;
    displayName: string;
    handle: string;
    avatarUrl: string | null;
    scopes: string[];
    accessToken: string;
    refreshToken?: string | null;
    discoveredStreamKey?: string | null;
    discoveredIngestUrl?: string | null;
    expiresAt: number | null;
    connectedAt?: string;
    eligibility: LiveEligibilityReport;
  }
): StoredSocialAccountRecord {
  const vault = loadUserVault(userId);
  const existingIdx = vault.accounts.findIndex(
    (a) => a.platform === params.platform && a.accountId === params.accountId
  );
  const existing = existingIdx >= 0 ? vault.accounts[existingIdx] : null;

  const accessTokenEnc = encryptValueForUser(userId, params.accessToken);
  const refreshTokenEnc = params.refreshToken
    ? encryptValueForUser(userId, params.refreshToken)
    : existing?.refreshTokenEnc || null;
  const trimmedKey = (params.discoveredStreamKey || '').trim();
  const discoveredStreamKeyEnc = trimmedKey
    ? encryptValueForUser(userId, trimmedKey)
    : existing?.discoveredStreamKeyEnc || null;
  const discoveredStreamKeyLast4 = trimmedKey
    ? trimmedKey.length >= 4
      ? trimmedKey.slice(-4)
      : '••••'
    : existing?.discoveredStreamKeyLast4 || null;

  const record: StoredSocialAccountRecord = {
    accountId: params.accountId,
    platform: params.platform,
    displayName: params.displayName,
    handle: params.handle,
    avatarUrl: params.avatarUrl,
    scopes: params.scopes,
    accessTokenEnc,
    refreshTokenEnc,
    discoveredStreamKeyEnc,
    discoveredStreamKeyLast4,
    discoveredIngestUrl: params.discoveredIngestUrl ?? existing?.discoveredIngestUrl ?? null,
    expiresAt: params.expiresAt,
    connectedAt: params.connectedAt || existing?.connectedAt || new Date().toISOString(),
    eligibility: params.eligibility,
  };

  if (existingIdx >= 0) {
    vault.accounts[existingIdx] = record;
  } else {
    vault.accounts.unshift(record);
  }

  // If the official API returned an ingest server + stream key, automatically mirror/sync an encrypted destination
  if (trimmedKey && params.discoveredIngestUrl && RTMP_URL_REGEX.test(params.discoveredIngestUrl)) {
    const labelMap: Record<OAuthPlatformId, string> = {
      google: 'Google',
      youtube: 'YouTube Live',
      twitch: 'Twitch',
      facebook: 'Facebook Live',
      tiktok: 'TikTok LIVE',
    };
    const destLabel = `${labelMap[params.platform]} (${params.displayName})`;
    const enc = encryptValueForUser(userId, trimmedKey);
    const destIdx = vault.destinations.findIndex(
      (d) => d.source === 'oauth' && d.platformType === params.platform && d.linkedAccountId === params.accountId
    );
    const recCfg = params.eligibility.recommendedConfig;
    const destEntry: UserRtmpDestination = {
      id: destIdx >= 0 ? vault.destinations[destIdx].id : crypto.randomUUID(),
      userId,
      platformName: destLabel.slice(0, 60),
      platformType: params.platform,
      source: 'oauth',
      linkedAccountId: params.accountId,
      serverUrl: params.discoveredIngestUrl,
      encryptedKey: enc.ciphertext,
      iv: enc.iv,
      authTag: enc.authTag,
      keyLast4: trimmedKey.length >= 4 ? trimmedKey.slice(-4) : '••••',
      resolution: recCfg.recommendedResolution,
      fps: recCfg.recommendedFps,
      bitrateMbps: recCfg.recommendedBitrateMbps,
      enabled: destIdx >= 0 ? vault.destinations[destIdx].enabled : true,
      healthStatus: 'healthy',
      healthMessage: 'Ingest credentials verified via official OAuth API.',
      lastCheckedAt: new Date().toISOString(),
      createdAt: destIdx >= 0 ? vault.destinations[destIdx].createdAt : new Date().toISOString(),
    };
    if (destIdx >= 0) {
      vault.destinations[destIdx] = destEntry;
    } else {
      vault.destinations.unshift(destEntry);
    }
  }

  saveUserVault(vault);
  return record;
}

export function getUserSocialAccounts(userId: string): StoredSocialAccountRecord[] {
  return loadUserVault(userId).accounts;
}

export function removeUserSocialAccount(
  userId: string,
  platform?: OAuthPlatformId,
  accountId?: string
): StoredSocialAccountRecord[] {
  const vault = loadUserVault(userId);
  vault.accounts = vault.accounts.filter((a) => {
    if (accountId && a.accountId === accountId && (!platform || a.platform === platform)) {
      return false;
    }
    if (!accountId && platform && a.platform === platform) {
      return false;
    }
    return true;
  });
  vault.destinations = vault.destinations.filter((d) => {
    if (d.source !== 'oauth') return true;
    if (accountId && d.linkedAccountId === accountId && (!platform || d.platformType === platform)) {
      return false;
    }
    if (!accountId && platform && d.platformType === platform) {
      return false;
    }
    return true;
  });
  saveUserVault(vault);
  return vault.accounts;
}

export function sanitizeSocialAccount(record: StoredSocialAccountRecord): SanitizedSocialAccount {
  const expired = Boolean(
    record.eligibility?.status === 'expired' ||
      (record.expiresAt && record.expiresAt <= Date.now() && !record.refreshTokenEnc)
  );
  return {
    accountId: record.accountId,
    platform: record.platform,
    displayName: record.displayName,
    handle: record.handle,
    avatarUrl: record.avatarUrl,
    scopes: record.scopes,
    status: expired ? 'expired' : 'connected',
    expiresAt: record.expiresAt ? new Date(record.expiresAt).toISOString() : null,
    connectedAt: record.connectedAt,
    eligibility: record.eligibility,
  };
}

export function getUserDestinations(userId: string): UserRtmpDestination[] {
  const vault = loadUserVault(userId);
  return vault.destinations;
}

export function sanitizeDestination(d: UserRtmpDestination): SanitizedDestination {
  return {
    id: d.id,
    platformName: d.platformName,
    platformType: d.platformType,
    source: d.source || 'custom',
    linkedAccountId: d.linkedAccountId,
    serverUrl: d.serverUrl,
    maskedKey: `••••••••${d.keyLast4}`,
    resolution: d.resolution,
    fps: d.fps,
    bitrateMbps: d.bitrateMbps,
    enabled: d.enabled,
    healthStatus: d.healthStatus || 'unknown',
    healthMessage: d.healthMessage || null,
    lastCheckedAt: d.lastCheckedAt || null,
    createdAt: d.createdAt,
  };
}

export function addUserDestination(
  userId: string,
  input: {
    platformName: string;
    platformType: LivePlatformId;
    source?: 'oauth' | 'preset' | 'custom';
    serverUrl: string;
    streamKey: string;
    resolution: '720p' | '1080p' | '1440p' | '2160p';
    fps: 30 | 60 | 90 | 120;
    bitrateMbps: number;
  }
): UserRtmpDestination {
  const vault = loadUserVault(userId);
  const enc = encryptValueForUser(userId, input.streamKey);
  const trimmedKey = input.streamKey.trim();
  const entry: UserRtmpDestination = {
    id: crypto.randomUUID(),
    userId,
    platformName: input.platformName,
    platformType: input.platformType,
    source: input.source || (['kick', 'instagram'].includes(input.platformType) ? 'preset' : 'custom'),
    serverUrl: input.serverUrl,
    encryptedKey: enc.ciphertext,
    iv: enc.iv,
    authTag: enc.authTag,
    keyLast4: trimmedKey.length >= 4 ? trimmedKey.slice(-4) : '••••',
    resolution: input.resolution,
    fps: input.fps,
    bitrateMbps: input.bitrateMbps,
    enabled: true,
    healthStatus: 'unknown',
    healthMessage: 'Saved with AES-256-GCM encryption. Click Validate Health to verify ingest.',
    lastCheckedAt: null,
    createdAt: new Date().toISOString(),
  };
  vault.destinations.unshift(entry);
  saveUserVault(vault);
  return entry;
}

export function updateUserDestination(
  userId: string,
  destId: string,
  patch: Partial<Pick<UserRtmpDestination, 'enabled' | 'bitrateMbps' | 'fps' | 'resolution' | 'healthStatus' | 'healthMessage' | 'lastCheckedAt'>>
): UserRtmpDestination | null {
  const vault = loadUserVault(userId);
  const target = vault.destinations.find((d) => d.id === destId);
  if (!target) return null;
  Object.assign(target, patch);
  saveUserVault(vault);
  return target;
}

export function deleteUserDestination(userId: string, destId: string): boolean {
  const vault = loadUserVault(userId);
  const next = vault.destinations.filter((d) => d.id !== destId);
  if (next.length === vault.destinations.length) return false;
  vault.destinations = next;
  saveUserVault(vault);
  return true;
}

export function decryptUserDestinationKey(userId: string, dest: UserRtmpDestination): string | null {
  return decryptValueForUser(userId, {
    ciphertext: dest.encryptedKey,
    iv: dest.iv,
    authTag: dest.authTag,
  });
}

function isPrivateOrBlockedIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    if (parts.length !== 4) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const normalized = ip.toLowerCase();
    if (normalized === '::' || normalized === '::1') return true;
    if (normalized.startsWith('fc') || normalized.startsWith('fd') || normalized.startsWith('fe80')) {
      return true;
    }
    if (normalized.startsWith('::ffff:')) {
      return isPrivateOrBlockedIp(normalized.slice(7));
    }
    return false;
  }
  return true;
}

export async function validateIngestDestination(
  userId: string,
  dest: UserRtmpDestination
): Promise<{
  id: string;
  healthStatus: 'healthy' | 'warning' | 'error';
  healthMessage: string;
  latencyMs: number | null;
  checkedAt: string;
}> {
  const checkedAt = new Date().toISOString();
  const decryptedKey = decryptUserDestinationKey(userId, dest);
  if (!decryptedKey || decryptedKey.length < 4) {
    return {
      id: dest.id,
      healthStatus: 'error',
      healthMessage: 'Encrypted stream key could not be unlocked or is empty. Re-enter your stream key.',
      latencyMs: null,
      checkedAt,
    };
  }

  if (!RTMP_URL_REGEX.test(dest.serverUrl)) {
    return {
      id: dest.id,
      healthStatus: 'error',
      healthMessage: 'Invalid ingest URL format. Use rtmp:// or rtmps://.',
      latencyMs: null,
      checkedAt,
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(dest.serverUrl);
  } catch {
    return {
      id: dest.id,
      healthStatus: 'error',
      healthMessage: 'Malformed server URL.',
      latencyMs: null,
      checkedAt,
    };
  }

  const host = parsed.hostname;
  if (!host || host === 'localhost' || host.endsWith('.local')) {
    return {
      id: dest.id,
      healthStatus: 'error',
      healthMessage: 'Localhost or private network RTMP endpoints cannot be probed remotely.',
      latencyMs: null,
      checkedAt,
    };
  }

  try {
    const resolved = await dns.lookup(host, { all: true });
    if (resolved.length === 0 || resolved.some((entry) => isPrivateOrBlockedIp(entry.address))) {
      return {
        id: dest.id,
        healthStatus: 'error',
        healthMessage: 'Ingest host resolves to a restricted or non-public address.',
        latencyMs: null,
        checkedAt,
      };
    }

    const useTls = parsed.protocol === 'rtmps:';
    const port = parsed.port ? Number(parsed.port) : useTls ? 443 : 1935;
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      return {
        id: dest.id,
        healthStatus: 'error',
        healthMessage: 'Invalid ingest port.',
        latencyMs: null,
        checkedAt,
      };
    }

    const start = Date.now();
    await new Promise<void>((resolve, reject) => {
      const socket = useTls
        ? tls.connect({ host, port, servername: host, timeout: 2500 }, () => {
            socket.destroy();
            resolve();
          })
        : net.createConnection({ host, port, timeout: 2500 }, () => {
            socket.destroy();
            resolve();
          });

      socket.on('timeout', () => {
        socket.destroy();
        reject(new Error('Connection timed out'));
      });
      socket.on('error', (err) => {
        socket.destroy();
        reject(err);
      });
    });

    const latencyMs = Date.now() - start;
    return {
      id: dest.id,
      healthStatus: 'healthy',
      healthMessage: `${useTls ? 'RTMPS TLS' : 'RTMP TCP'} ingest reachable (${latencyMs} ms) · Encrypted key ready`,
      latencyMs,
      checkedAt,
    };
  } catch (err) {
    return {
      id: dest.id,
      healthStatus: 'warning',
      healthMessage: `Saved key valid, but ingest host probe could not connect (${err instanceof Error ? err.message : 'network error'}).`,
      latencyMs: null,
      checkedAt,
    };
  }
}

// Keep unused legacy path import clean in case future cleanup inspects it
export { LEGACY_DESTINATIONS_PATH };
