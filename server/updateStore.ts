import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from './dataPaths.ts';
import type {
  UpdateChannel,
  UpdateClientTelemetry,
  UpdatePlatformArtifact,
  UpdatePlatformKey,
  UpdateReleaseRecord,
  UpdateRollbackEvent,
} from '../src/types.ts';

export const ALL_UPDATE_PLATFORMS: UpdatePlatformKey[] = [
  'win-x64',
  'win-ia32',
  'linux-x64',
  'linux-arm64',
  'darwin-x64',
  'darwin-arm64',
];

export const PLATFORM_LABELS: Record<UpdatePlatformKey, string> = {
  'win-x64': 'Windows 64-bit (x64)',
  'win-ia32': 'Windows 32-bit (x86 / ia32)',
  'linux-x64': 'Linux 64-bit (x64)',
  'linux-arm64': 'Linux ARM64',
  'darwin-x64': 'macOS Intel (x64)',
  'darwin-arm64': 'macOS Apple Silicon (ARM64)',
};

const UPDATES_STORE_PATH = path.resolve(DATA_DIR, 'updates-store.json');
const UPDATE_KEYS_PATH = path.resolve(DATA_DIR, 'update-keys.json');
export const RELEASE_BIN_DIR = path.resolve(DATA_DIR, 'release-binaries');

const SEMVER_REGEX = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/;
const MAX_TRACKED_CLIENTS = 500;
const MAX_ROLLBACK_HISTORY = 100;

interface UpdateKeysFile {
  keyId: string;
  algorithm: 'Ed25519';
  publicKeyPem: string;
  privateKeyPem: string;
  createdAt: string;
}

interface UpdatesStoreState {
  releases: UpdateReleaseRecord[];
  clients: UpdateClientTelemetry[];
  rollbacks: UpdateRollbackEvent[];
}

function ensureDirs(): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(RELEASE_BIN_DIR, { recursive: true });
}

function writeFileAtomic(filePath: string, content: string, mode?: number): void {
  ensureDirs();
  const tmpPath = `${filePath}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(tmpPath, content, { encoding: 'utf8', ...(mode ? { mode } : {}) });
  fs.renameSync(tmpPath, filePath);
}

export function isValidSemver(version: string): boolean {
  return SEMVER_REGEX.test(version.trim());
}

export function normalizeSemver(version: string): string {
  return version.trim().replace(/^v/i, '');
}

export function compareSemver(aRaw: string, bRaw: string): number {
  const ma = normalizeSemver(aRaw).match(SEMVER_REGEX);
  const mb = normalizeSemver(bRaw).match(SEMVER_REGEX);
  if (!ma && !mb) return 0;
  if (!ma) return -1;
  if (!mb) return 1;

  for (let i = 1; i <= 3; i++) {
    const na = Number(ma[i]);
    const nb = Number(mb[i]);
    if (na > nb) return 1;
    if (na < nb) return -1;
  }

  const preA = ma[4] || '';
  const preB = mb[4] || '';
  if (!preA && !preB) return 0;
  if (!preA && preB) return 1; // stable > prerelease
  if (preA && !preB) return -1;
  return preA.localeCompare(preB, undefined, { numeric: true });
}

export function resolvePlatformKey(platform?: string, arch?: string): UpdatePlatformKey {
  const p = String(platform || '').toLowerCase();
  const a = String(arch || '').toLowerCase();
  if (p.includes('win')) {
    return a === 'ia32' || a === 'x86' || a === '32' ? 'win-ia32' : 'win-x64';
  }
  if (p.includes('mac') || p.includes('darwin')) {
    return a === 'arm64' || a === 'aarch64' ? 'darwin-arm64' : 'darwin-x64';
  }
  return a === 'arm64' || a === 'aarch64' ? 'linux-arm64' : 'linux-x64';
}

export function sanitizeArtifactFilename(input: string): string {
  const base = path.basename(input || 'Exclusive-Mirror-Installer.bin');
  const cleaned = base.replace(/[^a-zA-Z0-9._\-]/g, '_').trim();
  return cleaned.length > 0 ? cleaned.slice(0, 120) : 'Exclusive-Mirror-Installer.bin';
}

export function resolveReleaseBinaryPath(storedName: string): string | null {
  const base = path.basename(storedName || '');
  if (!base || base === '.' || base === '..') return null;
  const full = path.resolve(RELEASE_BIN_DIR, base);
  if (!full.startsWith(RELEASE_BIN_DIR + path.sep)) return null;
  return full;
}

// ---------------------------------------------------------------------------
// Ed25519 Signing Key Pair (private key kept strictly on server)
// ---------------------------------------------------------------------------
let cachedKeys: {
  keyId: string;
  publicKeyPem: string;
  privateKeyObj: crypto.KeyObject;
  publicKeyObj: crypto.KeyObject;
} | null = null;

function computeKeyFingerprint(publicKeyPem: string): string {
  return crypto.createHash('sha256').update(publicKeyPem).digest('hex').slice(0, 16);
}

function loadOrCreateSigningKeys() {
  if (cachedKeys) return cachedKeys;

  const envPrivRaw = (process.env.UPDATE_SIGNING_PRIVATE_KEY || '').trim();
  if (envPrivRaw) {
    const privPem = envPrivRaw.replace(/\\n/g, '\n');
    const privateKeyObj = crypto.createPrivateKey(privPem);
    const publicKeyObj = crypto.createPublicKey(privateKeyObj);
    const publicKeyPem = publicKeyObj.export({ type: 'spki', format: 'pem' }).toString();
    cachedKeys = {
      keyId: computeKeyFingerprint(publicKeyPem),
      publicKeyPem,
      privateKeyObj,
      publicKeyObj,
    };
    return cachedKeys;
  }

  ensureDirs();
  if (fs.existsSync(UPDATE_KEYS_PATH)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(UPDATE_KEYS_PATH, 'utf8')) as Partial<UpdateKeysFile>;
      if (parsed.privateKeyPem && parsed.publicKeyPem) {
        const privateKeyObj = crypto.createPrivateKey(parsed.privateKeyPem);
        const publicKeyObj = crypto.createPublicKey(parsed.publicKeyPem);
        cachedKeys = {
          keyId: parsed.keyId || computeKeyFingerprint(parsed.publicKeyPem),
          publicKeyPem: parsed.publicKeyPem,
          privateKeyObj,
          publicKeyObj,
        };
        return cachedKeys;
      }
    } catch {
      // Regenerate below if unreadable
    }
  }

  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519', {
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  const keyId = computeKeyFingerprint(publicKey);
  const keysPayload: UpdateKeysFile = {
    keyId,
    algorithm: 'Ed25519',
    publicKeyPem: publicKey,
    privateKeyPem: privateKey,
    createdAt: new Date().toISOString(),
  };
  writeFileAtomic(UPDATE_KEYS_PATH, JSON.stringify(keysPayload, null, 2), 0o600);

  cachedKeys = {
    keyId,
    publicKeyPem: publicKey,
    privateKeyObj: crypto.createPrivateKey(privateKey),
    publicKeyObj: crypto.createPublicKey(publicKey),
  };
  return cachedKeys;
}

export function getSigningPublicKeyInfo(): {
  keyId: string;
  algorithm: 'Ed25519';
  publicKeyPem: string;
} {
  const keys = loadOrCreateSigningKeys();
  return {
    keyId: keys.keyId,
    algorithm: 'Ed25519',
    publicKeyPem: keys.publicKeyPem,
  };
}

export function signSha256Digest(sha256Hex: string): { signatureBase64: string; keyId: string } {
  const keys = loadOrCreateSigningKeys();
  const sig = crypto.sign(null, Buffer.from(sha256Hex.toLowerCase(), 'utf8'), keys.privateKeyObj);
  return {
    signatureBase64: sig.toString('base64'),
    keyId: keys.keyId,
  };
}

export function verifySha256Signature(
  sha256Hex: string,
  signatureBase64: string,
  publicKeyPem?: string
): boolean {
  try {
    const pubObj = publicKeyPem
      ? crypto.createPublicKey(publicKeyPem)
      : loadOrCreateSigningKeys().publicKeyObj;
    return crypto.verify(
      null,
      Buffer.from(sha256Hex.toLowerCase(), 'utf8'),
      pubObj,
      Buffer.from(signatureBase64, 'base64')
    );
  } catch {
    return false;
  }
}

export async function computeFileSha256(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

// ---------------------------------------------------------------------------
// Store Load / Save (atomic)
// ---------------------------------------------------------------------------
let storeCache: UpdatesStoreState | null = null;

function readStore(): UpdatesStoreState {
  if (storeCache) return storeCache;
  ensureDirs();
  if (!fs.existsSync(UPDATES_STORE_PATH)) {
    storeCache = { releases: [], clients: [], rollbacks: [] };
    return storeCache;
  }
  try {
    const raw = JSON.parse(fs.readFileSync(UPDATES_STORE_PATH, 'utf8')) as Partial<UpdatesStoreState>;
    storeCache = {
      releases: Array.isArray(raw.releases) ? raw.releases : [],
      clients: Array.isArray(raw.clients) ? raw.clients : [],
      rollbacks: Array.isArray(raw.rollbacks) ? raw.rollbacks : [],
    };
  } catch {
    storeCache = { releases: [], clients: [], rollbacks: [] };
  }
  return storeCache;
}

function saveStore(state: UpdatesStoreState): void {
  storeCache = state;
  writeFileAtomic(UPDATES_STORE_PATH, JSON.stringify(state, null, 2));
}

function sortReleasesDesc(list: UpdateReleaseRecord[]): UpdateReleaseRecord[] {
  return [...list].sort((a, b) => compareSemver(b.version, a.version));
}

// ---------------------------------------------------------------------------
// Policy Resolution & Version Compliance
// ---------------------------------------------------------------------------
export function getActiveStableRelease(): UpdateReleaseRecord | null {
  const store = readStore();
  const activeStable = sortReleasesDesc(
    store.releases.filter((r) => r.channel === 'stable' && r.status === 'active')
  );
  return activeStable[0] || null;
}

export function getActiveReleaseForChannel(channel: UpdateChannel): UpdateReleaseRecord | null {
  if (channel === 'stable') return getActiveStableRelease();
  const store = readStore();
  const activeAny = sortReleasesDesc(store.releases.filter((r) => r.status === 'active'));
  return activeAny[0] || null;
}

export interface PolicyEvaluation {
  activeStable: UpdateReleaseRecord | null;
  targetRelease: UpdateReleaseRecord | null;
  mandatoryRequired: boolean;
  mandatoryReason: 'mandatory_release' | 'below_min_supported' | null;
  updateAvailable: boolean;
  minSupportedVersion: string | null;
}

/**
 * Evaluates update policy for a client version.
 * Enforces mandatory updates & minimum supported versions strictly on APPROVED STABLE RELEASES ONLY.
 */
export function evaluateUpdatePolicy(
  clientVersionRaw: string,
  channel: UpdateChannel = 'stable'
): PolicyEvaluation {
  const activeStable = getActiveStableRelease();
  const targetRelease = getActiveReleaseForChannel(channel);
  const normClient = normalizeSemver(clientVersionRaw || '0.0.0');

  let mandatoryRequired = false;
  let mandatoryReason: 'mandatory_release' | 'below_min_supported' | null = null;
  let minSupportedVersion: string | null = null;

  if (activeStable) {
    // Never allow minSupportedVersion above activeStable.version to trap up-to-date clients
    const rawMin = normalizeSemver(activeStable.minSupportedVersion || '0.0.0');
    const effectiveMin =
      compareSemver(rawMin, activeStable.version) > 0 ? activeStable.version : rawMin;
    minSupportedVersion = effectiveMin;

    const belowMin =
      isValidSemver(effectiveMin) &&
      compareSemver(normClient, effectiveMin) < 0 &&
      compareSemver(normClient, activeStable.version) < 0;

    const newerStableMandatory =
      compareSemver(activeStable.version, normClient) > 0 && activeStable.mandatoryEffective;

    if (belowMin) {
      mandatoryRequired = true;
      mandatoryReason = 'below_min_supported';
    } else if (newerStableMandatory) {
      mandatoryRequired = true;
      mandatoryReason = 'mandatory_release';
    }
  }

  // If mandatory is enforced, the target MUST be the active Stable release (never a Beta release)
  const effectiveTarget = mandatoryRequired && activeStable ? activeStable : targetRelease;
  const updateAvailable = Boolean(
    effectiveTarget && compareSemver(effectiveTarget.version, normClient) > 0
  );

  return {
    activeStable,
    targetRelease: effectiveTarget,
    mandatoryRequired,
    mandatoryReason,
    updateAvailable,
    minSupportedVersion,
  };
}

export function hasActiveMandatoryPolicy(): boolean {
  const activeStable = getActiveStableRelease();
  if (!activeStable) return false;
  if (activeStable.mandatoryEffective) return true;
  const min = normalizeSemver(activeStable.minSupportedVersion || '0.0.0');
  return isValidSemver(min) && compareSemver(min, '0.0.0') > 0;
}

export function validateClientRequestCompliance(clientVersionRaw?: string | null): {
  allowed: boolean;
  code?: 'UPDATE_REQUIRED' | 'CLIENT_VERSION_HEADER_REQUIRED';
  installedVersion: string | null;
  latestVersion: string | null;
  minSupportedVersion: string | null;
  mandatoryReason: 'mandatory_release' | 'below_min_supported' | null;
  message?: string;
} {
  const activeStable = getActiveStableRelease();
  if (!activeStable) {
    return {
      allowed: true,
      installedVersion: clientVersionRaw ? normalizeSemver(clientVersionRaw) : null,
      latestVersion: null,
      minSupportedVersion: null,
      mandatoryReason: null,
    };
  }

  const trimmed = typeof clientVersionRaw === 'string' ? clientVersionRaw.trim() : '';
  const mandatoryActive = hasActiveMandatoryPolicy();

  if (!trimmed || !isValidSemver(trimmed)) {
    if (mandatoryActive || process.env.UPDATE_ENFORCE_STRICT_CLIENT_HEADER === 'true') {
      return {
        allowed: false,
        code: 'CLIENT_VERSION_HEADER_REQUIRED',
        installedVersion: null,
        latestVersion: activeStable.version,
        minSupportedVersion: activeStable.minSupportedVersion,
        mandatoryReason: activeStable.mandatoryEffective ? 'mandatory_release' : 'below_min_supported',
        message: `Exclusive Mirror v${activeStable.version} is required before accessing features.`,
      };
    }
    return {
      allowed: true,
      installedVersion: null,
      latestVersion: activeStable.version,
      minSupportedVersion: activeStable.minSupportedVersion,
      mandatoryReason: null,
    };
  }

  const policy = evaluateUpdatePolicy(trimmed, 'stable');
  if (policy.mandatoryRequired) {
    return {
      allowed: false,
      code: 'UPDATE_REQUIRED',
      installedVersion: normalizeSemver(trimmed),
      latestVersion: activeStable.version,
      minSupportedVersion: policy.minSupportedVersion,
      mandatoryReason: policy.mandatoryReason,
      message:
        policy.mandatoryReason === 'below_min_supported'
          ? `Your version v${normalizeSemver(trimmed)} is below the minimum supported v${policy.minSupportedVersion}. Update to v${activeStable.version} to continue.`
          : `Mandatory update to Exclusive Mirror v${activeStable.version} is required before continuing.`,
    };
  }

  return {
    allowed: true,
    installedVersion: normalizeSemver(trimmed),
    latestVersion: activeStable.version,
    minSupportedVersion: policy.minSupportedVersion,
    mandatoryReason: null,
  };
}

// ---------------------------------------------------------------------------
// Admin CRUD, Artifact Signing & Safe Rollback
// ---------------------------------------------------------------------------
export function listReleases(): UpdateReleaseRecord[] {
  return sortReleasesDesc(readStore().releases);
}

export function getReleaseByVersion(versionRaw: string): UpdateReleaseRecord | null {
  const clean = normalizeSemver(versionRaw);
  return readStore().releases.find((r) => normalizeSemver(r.version) === clean) || null;
}

export function upsertRelease(input: {
  version: string;
  channel: UpdateChannel;
  releaseNotes: string;
  mandatoryRequested: boolean;
  minSupportedVersion?: string;
  actorUsername: string;
  activate?: boolean;
}): { release?: UpdateReleaseRecord; error?: string } {
  const cleanVersion = normalizeSemver(input.version || '');
  if (!isValidSemver(cleanVersion)) {
    return { error: 'Enter a valid semantic version (e.g. 2.1.0).' };
  }

  const channel: UpdateChannel = input.channel === 'beta' ? 'beta' : 'stable';
  // Enforce: Mandatory updates apply strictly to Stable releases only.
  const mandatoryRequested = Boolean(input.mandatoryRequested);
  const mandatoryEffective = channel === 'stable' ? mandatoryRequested : false;

  const rawMin = input.minSupportedVersion ? normalizeSemver(input.minSupportedVersion) : '2.0.0';
  if (!isValidSemver(rawMin)) {
    return { error: 'Minimum supported version must be valid semantic version (e.g. 2.0.4).' };
  }
  const boundedMin = compareSemver(rawMin, cleanVersion) > 0 ? cleanVersion : rawMin;

  const store = readStore();
  const existing = store.releases.find((r) => r.version === cleanVersion);
  const now = new Date().toISOString();

  if (existing) {
    existing.channel = channel;
    existing.releaseNotes = String(input.releaseNotes || '').slice(0, 16000);
    existing.mandatoryRequested = mandatoryRequested;
    existing.mandatoryEffective = mandatoryEffective;
    existing.minSupportedVersion = boundedMin;
    if (input.activate) {
      existing.status = 'active';
      existing.disabledReason = null;
    }
    existing.updatedAt = now;
    saveStore(store);
    return { release: existing };
  }

  const record: UpdateReleaseRecord = {
    version: cleanVersion,
    channel,
    releaseNotes: String(input.releaseNotes || '').slice(0, 16000),
    mandatoryRequested,
    mandatoryEffective,
    minSupportedVersion: boundedMin,
    status: input.activate === false ? 'disabled' : 'active',
    createdAt: now,
    updatedAt: now,
    createdBy: input.actorUsername,
    disabledReason: null,
    rollbackTargetVersion: null,
    artifacts: {},
  };

  store.releases.push(record);
  saveStore(store);
  return { release: record };
}

export function updateReleasePolicy(
  versionRaw: string,
  patch: {
    releaseNotes?: string;
    mandatoryRequested?: boolean;
    minSupportedVersion?: string;
    status?: 'active' | 'disabled';
    channel?: UpdateChannel;
    disabledReason?: string | null;
  }
): { release?: UpdateReleaseRecord; error?: string } {
  const clean = normalizeSemver(versionRaw);
  const store = readStore();
  const target = store.releases.find((r) => r.version === clean);
  if (!target) return { error: 'Release version not found.' };

  if (patch.channel === 'stable' || patch.channel === 'beta') {
    target.channel = patch.channel;
  }
  if (typeof patch.releaseNotes === 'string') {
    target.releaseNotes = patch.releaseNotes.slice(0, 16000);
  }
  if (typeof patch.mandatoryRequested === 'boolean') {
    target.mandatoryRequested = patch.mandatoryRequested;
  }
  target.mandatoryEffective = target.channel === 'stable' ? target.mandatoryRequested : false;

  if (typeof patch.minSupportedVersion === 'string') {
    const cleanMin = normalizeSemver(patch.minSupportedVersion);
    if (!isValidSemver(cleanMin)) {
      return { error: 'Minimum supported version must be a valid semantic version.' };
    }
    target.minSupportedVersion =
      compareSemver(cleanMin, target.version) > 0 ? target.version : cleanMin;
  }
  if (patch.status === 'active' || patch.status === 'disabled') {
    target.status = patch.status;
    if (patch.status === 'active') target.disabledReason = null;
  }
  if (typeof patch.disabledReason === 'string' || patch.disabledReason === null) {
    target.disabledReason = patch.disabledReason;
  }
  target.updatedAt = new Date().toISOString();
  saveStore(store);
  return { release: target };
}

export async function attachSignedArtifact(input: {
  version: string;
  platformKey: UpdatePlatformKey;
  tempFilePath: string;
  originalFilename: string;
  sizeBytes: number;
  actorUsername: string;
}): Promise<{ artifact?: UpdatePlatformArtifact; error?: string }> {
  if (!ALL_UPDATE_PLATFORMS.includes(input.platformKey)) {
    return { error: 'Unsupported target platform/architecture.' };
  }
  const cleanVersion = normalizeSemver(input.version);
  const store = readStore();
  const release = store.releases.find((r) => r.version === cleanVersion);
  if (!release) {
    return { error: `Release v${cleanVersion} does not exist yet.` };
  }

  ensureDirs();
  const safeOriginal = sanitizeArtifactFilename(input.originalFilename);
  const storedName = `em-v${cleanVersion}-${input.platformKey}-${crypto.randomUUID().slice(0, 8)}-${safeOriginal}`;
  const finalPath = resolveReleaseBinaryPath(storedName);
  if (!finalPath) {
    return { error: 'Unsafe destination path rejected.' };
  }

  // Move staged upload cleanly inside RELEASE_BIN_DIR
  fs.renameSync(input.tempFilePath, finalPath);

  const sha256 = await computeFileSha256(finalPath);
  const { signatureBase64, keyId } = signSha256Digest(sha256);

  // Clean up previous artifact file for this platform slot if replaced
  const previous = release.artifacts[input.platformKey];
  if (previous?.storedName && previous.storedName !== storedName) {
    const prevPath = resolveReleaseBinaryPath(previous.storedName);
    if (prevPath && fs.existsSync(prevPath)) {
      try {
        fs.unlinkSync(prevPath);
      } catch {
        // ignore stale cleanup error
      }
    }
  }

  const artifact: UpdatePlatformArtifact = {
    platformKey: input.platformKey,
    fileName: safeOriginal,
    storedName,
    sizeBytes: input.sizeBytes,
    sha256,
    ed25519Signature: signatureBase64,
    keyId,
    uploadedAt: new Date().toISOString(),
    uploadedBy: input.actorUsername,
    downloadUrl: `/api/updates/download/${encodeURIComponent(cleanVersion)}/${encodeURIComponent(input.platformKey)}`,
  };

  release.artifacts[input.platformKey] = artifact;
  release.updatedAt = new Date().toISOString();
  saveStore(store);
  return { artifact };
}

export function disableAndRollbackRelease(input: {
  faultyVersion: string;
  targetStableVersion?: string | null;
  reason: string;
  actorUsername: string;
}): {
  disabled?: UpdateReleaseRecord;
  restored?: UpdateReleaseRecord | null;
  event?: UpdateRollbackEvent;
  error?: string;
} {
  const faultyClean = normalizeSemver(input.faultyVersion);
  const store = readStore();
  const faulty = store.releases.find((r) => r.version === faultyClean);
  if (!faulty) {
    return { error: `Release v${faultyClean} was not found.` };
  }

  const now = new Date().toISOString();
  const reason = (input.reason || 'Disabled faulty release and rolled back').trim().slice(0, 240);

  let restored: UpdateReleaseRecord | null = null;
  if (input.targetStableVersion) {
    const targetClean = normalizeSemver(input.targetStableVersion);
    restored =
      store.releases.find(
        (r) => r.version === targetClean && r.channel === 'stable' && r.version !== faultyClean
      ) || null;
    if (!restored) {
      return { error: `Rollback target Stable v${targetClean} was not found.` };
    }
  } else {
    const candidates = sortReleasesDesc(
      store.releases.filter(
        (r) =>
          r.version !== faultyClean &&
          r.channel === 'stable' &&
          r.status !== 'disabled' &&
          compareSemver(r.version, faultyClean) < 0
      )
    );
    restored =
      candidates[0] ||
      sortReleasesDesc(
        store.releases.filter(
          (r) => r.version !== faultyClean && r.channel === 'stable' && compareSemver(r.version, faultyClean) < 0
        )
      )[0] ||
      null;
  }

  faulty.status = 'rolled_back';
  faulty.mandatoryEffective = false;
  faulty.mandatoryRequested = false;
  faulty.disabledReason = reason;
  faulty.rollbackTargetVersion = restored?.version || null;
  faulty.updatedAt = now;

  if (restored) {
    restored.status = 'active';
    restored.disabledReason = null;
    restored.updatedAt = now;
  }

  const event: UpdateRollbackEvent = {
    id: crypto.randomUUID(),
    at: now,
    actor: input.actorUsername,
    disabledVersion: faulty.version,
    restoredVersion: restored?.version || null,
    reason,
  };
  store.rollbacks.unshift(event);
  if (store.rollbacks.length > MAX_ROLLBACK_HISTORY) {
    store.rollbacks.length = MAX_ROLLBACK_HISTORY;
  }

  saveStore(store);
  return { disabled: faulty, restored, event };
}

export function deleteRelease(versionRaw: string): { ok: boolean; error?: string } {
  const clean = normalizeSemver(versionRaw);
  const store = readStore();
  const idx = store.releases.findIndex((r) => r.version === clean);
  if (idx === -1) return { ok: false, error: 'Release not found.' };
  const release = store.releases[idx];
  if (release.status === 'active') {
    return { ok: false, error: 'Disable or roll back an active release before deleting it.' };
  }
  for (const artifact of Object.values(release.artifacts || {})) {
    if (artifact?.storedName) {
      const p = resolveReleaseBinaryPath(artifact.storedName);
      if (p && fs.existsSync(p)) {
        try {
          fs.unlinkSync(p);
        } catch {
          // ignore
        }
      }
    }
  }
  store.releases.splice(idx, 1);
  saveStore(store);
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Connected / Checking Client Telemetry Monitor
// ---------------------------------------------------------------------------
export function recordClientTelemetry(input: {
  clientId?: string | null;
  userId?: string | null;
  username?: string | null;
  installedVersion: string;
  platform: string;
  arch: string;
  transportMode: 'desktop' | 'web';
}): UpdateClientTelemetry {
  const store = readStore();
  const cleanId =
    (typeof input.clientId === 'string' && input.clientId.trim().slice(0, 96)) ||
    `${input.transportMode}-${input.platform}-${input.arch}-${input.userId || 'anon'}`;
  const cleanVer = isValidSemver(input.installedVersion || '')
    ? normalizeSemver(input.installedVersion)
    : '0.0.0';
  const policy = evaluateUpdatePolicy(cleanVer, 'stable');

  const complianceState: UpdateClientTelemetry['complianceState'] =
    cleanVer === '0.0.0'
      ? 'unverified'
      : policy.mandatoryRequired
        ? 'mandatory_locked'
        : policy.updateAvailable
          ? 'optional_update'
          : 'up_to_date';

  const row: UpdateClientTelemetry = {
    clientId: cleanId,
    userId: input.userId || null,
    username: input.username || null,
    installedVersion: cleanVer,
    platform: (input.platform || 'unknown').slice(0, 40),
    arch: (input.arch || 'unknown').slice(0, 24),
    platformKey: resolvePlatformKey(input.platform, input.arch),
    transportMode: input.transportMode === 'desktop' ? 'desktop' : 'web',
    complianceState,
    lastSeenAt: new Date().toISOString(),
  };

  const existingIdx = store.clients.findIndex((c) => c.clientId === cleanId);
  if (existingIdx >= 0) {
    store.clients[existingIdx] = row;
  } else {
    store.clients.unshift(row);
  }
  store.clients.sort((a, b) => new Date(b.lastSeenAt).getTime() - new Date(a.lastSeenAt).getTime());
  if (store.clients.length > MAX_TRACKED_CLIENTS) {
    store.clients.length = MAX_TRACKED_CLIENTS;
  }
  saveStore(store);
  return row;
}

export function listClientTelemetry(): UpdateClientTelemetry[] {
  const store = readStore();
  // Recompute compliance dynamically against the current active Stable release policy
  return store.clients.map((c) => {
    const policy = evaluateUpdatePolicy(c.installedVersion, 'stable');
    const complianceState: UpdateClientTelemetry['complianceState'] =
      !isValidSemver(c.installedVersion) || c.installedVersion === '0.0.0'
        ? 'unverified'
        : policy.mandatoryRequired
          ? 'mandatory_locked'
          : policy.updateAvailable
            ? 'optional_update'
            : 'up_to_date';
    return {
      ...c,
      complianceState,
    };
  });
}

export function listRollbackHistory(): UpdateRollbackEvent[] {
  return readStore().rollbacks;
}
