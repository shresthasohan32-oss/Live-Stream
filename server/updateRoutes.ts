import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type express from 'express';
import multer from 'multer';
import { appendAuditLog } from './platformStore.ts';
import type { PublicUser } from './authStore.ts';
import {
  ALL_UPDATE_PLATFORMS,
  PLATFORM_LABELS,
  RELEASE_BIN_DIR,
  attachSignedArtifact,
  compareSemver,
  computeFileSha256,
  deleteRelease,
  disableAndRollbackRelease,
  evaluateUpdatePolicy,
  getReleaseByVersion,
  getSigningPublicKeyInfo,
  isValidSemver,
  listClientTelemetry,
  listReleases,
  listRollbackHistory,
  normalizeSemver,
  recordClientTelemetry,
  resolvePlatformKey,
  resolveReleaseBinaryPath,
  sanitizeArtifactFilename,
  updateReleasePolicy,
  upsertRelease,
  validateClientRequestCompliance,
  verifySha256Signature,
} from './updateStore.ts';
import { enrichReleaseNotesMarkdown } from '../src/lib/releaseNotesParser.ts';
import type { UpdateChannel, UpdateCheckResponse, UpdatePlatformKey } from '../src/types.ts';

export interface UpdateRoutesDeps {
  requireAdmin: express.RequestHandler;
  resolveAuthUserFromRequest: (req: express.Request) => PublicUser | null;
  getAppBaseUrl: (req: express.Request) => string;
  resolveGitHubRepo: () => string | null;
}

const STAGE_UPLOAD_DIR = path.resolve(RELEASE_BIN_DIR, '_staging');
fs.mkdirSync(STAGE_UPLOAD_DIR, { recursive: true });

const releaseUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => {
      fs.mkdirSync(STAGE_UPLOAD_DIR, { recursive: true });
      cb(null, STAGE_UPLOAD_DIR);
    },
    filename: (_req, file, cb) => {
      const safe = sanitizeArtifactFilename(file.originalname);
      cb(null, `${crypto.randomUUID()}-${safe}`);
    },
  }),
  limits: { fileSize: 512 * 1024 * 1024 },
});

function setNoStoreHeaders(res: express.Response): void {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  res.setHeader('Surrogate-Control', 'no-store');
}

function classifyGitHubAsset(
  raw: Record<string, unknown>,
  checksumMap: Map<string, string>
): {
  platformKey: UpdatePlatformKey;
  fileName: string;
  sizeBytes: number;
  sha256: string | null;
  ed25519Signature: string | null;
  downloadUrl: string;
} | null {
  const name = String(raw.name || '');
  const lower = name.toLowerCase();
  if (!/\.(exe|msi|dmg|zip|appimage|deb|rpm)$/i.test(lower)) return null;

  let platformKey: UpdatePlatformKey = 'win-x64';
  if (lower.endsWith('.exe') || lower.endsWith('.msi') || lower.includes('win')) {
    platformKey = lower.includes('ia32') || lower.includes('x86') || lower.includes('32bit') ? 'win-ia32' : 'win-x64';
  } else if (lower.endsWith('.dmg') || lower.includes('mac') || lower.includes('darwin')) {
    platformKey = lower.includes('arm64') || lower.includes('aarch64') ? 'darwin-arm64' : 'darwin-x64';
  } else {
    platformKey = lower.includes('arm64') || lower.includes('aarch64') ? 'linux-arm64' : 'linux-x64';
  }

  return {
    platformKey,
    fileName: name,
    sizeBytes: Number(raw.size) || 0,
    sha256: checksumMap.get(name) || null,
    ed25519Signature: null,
    downloadUrl: String(raw.browser_download_url || ''),
  };
}

async function fetchGitHubFallbackLatest(
  repo: string,
  includeBeta: boolean
): Promise<{
  ok: boolean;
  empty?: boolean;
  error?: string;
  version?: string;
  releaseNotes?: string;
  publishedAt?: string;
  htmlUrl?: string;
  assets?: Array<{
    platformKey: UpdatePlatformKey;
    fileName: string;
    sizeBytes: number;
    sha256: string | null;
    ed25519Signature: string | null;
    downloadUrl: string;
  }>;
}> {
  try {
    const apiUrl = includeBeta
      ? `https://api.github.com/repos/${repo}/releases?per_page=8`
      : `https://api.github.com/repos/${repo}/releases/latest`;
    const ghRes = await fetch(apiUrl, {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'Exclusive-Mirror-Pro-Update-Fallback',
        'Cache-Control': 'no-cache',
      },
      signal: AbortSignal.timeout(7000),
    });

    if (ghRes.status === 404) {
      return { ok: true, empty: true };
    }
    if (!ghRes.ok) {
      return { ok: false, error: `Update fallback returned HTTP ${ghRes.status}.` };
    }
    const raw = await ghRes.json();
    const target = includeBeta
      ? (Array.isArray(raw) ? raw.find((r: Record<string, unknown>) => !r.draft) : null)
      : (raw as Record<string, unknown>);
    if (!target || target.draft) {
      return { ok: true, empty: true };
    }

    const rawAssets: Array<Record<string, unknown>> = Array.isArray(target.assets)
      ? (target.assets as Array<Record<string, unknown>>)
      : [];
    const checksumMap = new Map<string, string>();
    const sumAsset = rawAssets.find((a) => /^sha256sums(\.txt)?$/i.test(String(a.name || '')));
    if (sumAsset?.browser_download_url) {
      try {
        const sumRes = await fetch(String(sumAsset.browser_download_url), {
          headers: { 'User-Agent': 'Exclusive-Mirror-Pro-Update-Fallback' },
          signal: AbortSignal.timeout(5000),
        });
        if (sumRes.ok) {
          const text = await sumRes.text();
          for (const line of text.split(/\r?\n/)) {
            const m = line.trim().match(/^([a-fA-F0-9]{64})\s+\*?(.+)$/);
            if (m) checksumMap.set(path.basename(m[2].trim()), m[1].toLowerCase());
          }
        }
      } catch {
        // ignore checksum read errors
      }
    }

    const assets = rawAssets
      .map((a) => classifyGitHubAsset(a, checksumMap))
      .filter((a): a is NonNullable<typeof a> => Boolean(a && a.downloadUrl));

    return {
      ok: true,
      empty: false,
      version: normalizeSemver(String(target.tag_name || '')),
      releaseNotes: String(target.body || ''),
      publishedAt: String(target.published_at || target.created_at || ''),
      htmlUrl: String(target.html_url || ''),
      assets,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to reach GitHub update fallback.',
    };
  }
}

export function createVersionEnforcementMiddleware(): express.RequestHandler {
  const EXEMPT_PREFIXES = [
    '/api/updates/',
    '/api/updates',
    '/api/auth/',
    '/api/otp/',
    '/api/admin/',
    '/api/releases/',
    '/api/public/',
    '/api/profile/avatar/',
    '/api/health',
  ];

  return (req, res, next) => {
    const reqPath = req.path || '';
    if (!reqPath.startsWith('/api/')) {
      next();
      return;
    }
    if (EXEMPT_PREFIXES.some((prefix) => reqPath === prefix || reqPath.startsWith(prefix))) {
      next();
      return;
    }

    const headerVer = req.header('x-client-version');
    const queryVer =
      typeof req.query.v === 'string'
        ? req.query.v
        : typeof req.query.clientVersion === 'string'
          ? req.query.clientVersion
          : undefined;

    const compliance = validateClientRequestCompliance(headerVer || queryVer || null);
    if (!compliance.allowed) {
      setNoStoreHeaders(res);
      res.status(426).json({
        error: compliance.message || 'Mandatory application update required.',
        code: compliance.code || 'UPDATE_REQUIRED',
        updateRequired: true,
        mandatory: true,
        installedVersion: compliance.installedVersion,
        requiredVersion: compliance.latestVersion,
        minSupportedVersion: compliance.minSupportedVersion,
        mandatoryReason: compliance.mandatoryReason,
      });
      return;
    }

    next();
  };
}

export function registerUpdateRoutes(app: express.Express, deps: UpdateRoutesDeps): void {
  const { requireAdmin, resolveAuthUserFromRequest, resolveGitHubRepo } = deps;

  // ---------------------------------------------------------------------------
  // Public Signing Key & Uncached Fresh Update Check
  // ---------------------------------------------------------------------------
  app.get('/api/updates/public-key', (_req, res) => {
    setNoStoreHeaders(res);
    res.json({
      ok: true,
      ...getSigningPublicKeyInfo(),
    });
  });

  app.get('/api/updates/check', async (req, res) => {
    setNoStoreHeaders(res);

    const rawVersion =
      (typeof req.query.version === 'string' ? req.query.version : '') ||
      req.header('x-client-version') ||
      '2.0.4';
    const installedVersion = isValidSemver(rawVersion) ? normalizeSemver(rawVersion) : '0.0.0';
    const channel: UpdateChannel = req.query.channel === 'beta' ? 'beta' : 'stable';
    const platformParam =
      (typeof req.query.platform === 'string' ? req.query.platform : '') ||
      req.header('x-client-platform') ||
      'win32';
    const archParam =
      (typeof req.query.arch === 'string' ? req.query.arch : '') ||
      req.header('x-client-arch') ||
      'x64';
    const transportParam =
      (typeof req.query.transport === 'string' ? req.query.transport : '') ||
      req.header('x-client-transport') ||
      'web';
    const clientId =
      (typeof req.query.clientId === 'string' ? req.query.clientId : '') ||
      req.header('x-client-id') ||
      null;

    const platformKey = resolvePlatformKey(platformParam, archParam);
    const authedUser = resolveAuthUserFromRequest(req);
    const signingKey = getSigningPublicKeyInfo();

    // Record live telemetry heartbeat before evaluation
    recordClientTelemetry({
      clientId,
      userId: authedUser?.id || null,
      username: authedUser?.username || null,
      installedVersion,
      platform: platformParam,
      arch: archParam,
      transportMode: transportParam === 'desktop' ? 'desktop' : 'web',
    });

    const policy = evaluateUpdatePolicy(installedVersion, channel);

    // 1. Primary Authority: Self-hosted Official Update Server
    if (policy.targetRelease) {
      const target = policy.targetRelease;
      const allArtifacts = ALL_UPDATE_PLATFORMS.map((key) => target.artifacts[key])
        .filter((a): a is NonNullable<typeof a> => Boolean(a))
        .map((a) => ({
          platformKey: a.platformKey,
          fileName: a.fileName,
          sizeBytes: a.sizeBytes,
          sha256: a.sha256,
          ed25519Signature: a.ed25519Signature,
          downloadUrl: a.downloadUrl,
        }));

      const matched =
        target.artifacts[platformKey] ||
        (platformKey === 'win-ia32' ? target.artifacts['win-x64'] : undefined) ||
        null;

      const status: UpdateCheckResponse['status'] = policy.mandatoryRequired
        ? 'mandatory_required'
        : policy.updateAvailable
          ? 'optional_available'
          : 'up_to_date';

      const payload: UpdateCheckResponse = {
        ok: true,
        checkedAt: new Date().toISOString(),
        source: 'official-server',
        serverTime: new Date().toISOString(),
        installedVersion,
        latestVersion: target.version,
        minSupportedVersion: policy.minSupportedVersion,
        channel: target.channel,
        updateAvailable: policy.updateAvailable,
        mandatoryRequired: policy.mandatoryRequired,
        mandatoryReason: policy.mandatoryReason,
        status,
        release: {
          version: target.version,
          channel: target.channel,
          releaseNotes: enrichReleaseNotesMarkdown(target.releaseNotes),
          mandatoryEffective: target.mandatoryEffective,
          minSupportedVersion: target.minSupportedVersion,
          publishedAt: target.updatedAt,
          htmlUrl: null,
        },
        matchedArtifact: matched
          ? {
              platformKey: matched.platformKey,
              fileName: matched.fileName,
              sizeBytes: matched.sizeBytes,
              sha256: matched.sha256,
              ed25519Signature: matched.ed25519Signature,
              keyId: matched.keyId,
              downloadUrl: matched.downloadUrl,
            }
          : null,
        allArtifacts,
        publicKeyPem: signingKey.publicKeyPem,
        keyId: signingKey.keyId,
      };
      res.json(payload);
      return;
    }

    // 2. Fallback: GitHub Releases (when no self-hosted release has been published yet)
    const repo = resolveGitHubRepo();
    if (repo) {
      const gh = await fetchGitHubFallbackLatest(repo, channel === 'beta');
      if (!gh.ok) {
        res.status(503).json({
          ok: false,
          error: gh.error || 'Official update server fallback temporarily unavailable.',
        });
        return;
      }
      if (!gh.empty && gh.version && isValidSemver(gh.version)) {
        const updateAvailable = compareSemver(gh.version, installedVersion) > 0;
        const assets = gh.assets || [];
        const matched = assets.find((a) => a.platformKey === platformKey) || assets[0] || null;
        const payload: UpdateCheckResponse = {
          ok: true,
          checkedAt: new Date().toISOString(),
          source: 'github-fallback',
          serverTime: new Date().toISOString(),
          installedVersion,
          latestVersion: gh.version,
          minSupportedVersion: null,
          channel,
          updateAvailable,
          mandatoryRequired: false, // GitHub fallback has no admin mandatory override
          mandatoryReason: null,
          status: updateAvailable ? 'optional_available' : 'up_to_date',
          release: {
            version: gh.version,
            channel,
            releaseNotes: enrichReleaseNotesMarkdown(gh.releaseNotes || ''),
            mandatoryEffective: false,
            minSupportedVersion: '0.0.0',
            publishedAt: gh.publishedAt || new Date().toISOString(),
            htmlUrl: gh.htmlUrl || null,
          },
          matchedArtifact: matched
            ? {
                platformKey: matched.platformKey,
                fileName: matched.fileName,
                sizeBytes: matched.sizeBytes,
                sha256: matched.sha256,
                ed25519Signature: null,
                keyId: null,
                downloadUrl: matched.downloadUrl,
              }
            : null,
          allArtifacts: assets,
          publicKeyPem: signingKey.publicKeyPem,
          keyId: signingKey.keyId,
        };
        res.json(payload);
        return;
      }
    }

    // 3. No published releases exist anywhere yet
    const payload: UpdateCheckResponse = {
      ok: true,
      checkedAt: new Date().toISOString(),
      source: 'none',
      serverTime: new Date().toISOString(),
      installedVersion,
      latestVersion: installedVersion,
      minSupportedVersion: null,
      channel,
      updateAvailable: false,
      mandatoryRequired: false,
      mandatoryReason: null,
      status: 'up_to_date',
      release: null,
      matchedArtifact: null,
      allArtifacts: [],
      publicKeyPem: signingKey.publicKeyPem,
      keyId: signingKey.keyId,
    };
    res.json(payload);
  });

  // Verified binary download endpoint — refuses disabled/rolled-back or tampered binaries
  app.get('/api/updates/download/:version/:platformKey', async (req, res) => {
    setNoStoreHeaders(res);
    const version = normalizeSemver(String(req.params.version || ''));
    const platformKey = String(req.params.platformKey || '') as UpdatePlatformKey;

    if (!isValidSemver(version) || !ALL_UPDATE_PLATFORMS.includes(platformKey)) {
      res.status(400).json({ error: 'Invalid release version or platform key.' });
      return;
    }

    const release = getReleaseByVersion(version);
    if (!release) {
      res.status(404).json({ error: 'Release version not found.' });
      return;
    }
    if (release.status !== 'active') {
      res.status(410).json({
        error: `Release v${release.version} has been disabled or rolled back by the administrator.`,
      });
      return;
    }

    const artifact = release.artifacts[platformKey];
    if (!artifact) {
      res.status(404).json({ error: `No installer package uploaded for ${platformKey}.` });
      return;
    }

    const filePath = resolveReleaseBinaryPath(artifact.storedName);
    if (!filePath || !fs.existsSync(filePath)) {
      res.status(404).json({ error: 'Installer binary is missing on the update server.' });
      return;
    }

    // Re-verify SHA-256 and Ed25519 signature before serving every download
    try {
      const actualSha256 = await computeFileSha256(filePath);
      const hashMatches = actualSha256.toLowerCase() === artifact.sha256.toLowerCase();
      const sigValid = verifySha256Signature(actualSha256, artifact.ed25519Signature);
      if (!hashMatches || !sigValid) {
        res.status(409).json({
          error: 'Security check failed: installer integrity verification mismatch on server. Package refused.',
        });
        return;
      }

      const stat = fs.statSync(filePath);
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Content-Length', String(stat.size));
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${sanitizeArtifactFilename(artifact.fileName)}"`
      );
      res.setHeader('X-Content-Sha256', actualSha256);
      res.setHeader('X-Ed25519-Signature', artifact.ed25519Signature);
      res.setHeader('X-Signing-Key-Id', artifact.keyId);
      fs.createReadStream(filePath).pipe(res);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to verify and stream update package.',
      });
    }
  });

  // ---------------------------------------------------------------------------
  // Admin Update Management & Client Fleet Monitoring
  // ---------------------------------------------------------------------------
  app.get('/api/admin/updates/overview', requireAdmin, (_req, res) => {
    setNoStoreHeaders(res);
    res.json({
      releases: listReleases(),
      clients: listClientTelemetry(),
      rollbacks: listRollbackHistory(),
      signingKey: getSigningPublicKeyInfo(),
      platforms: ALL_UPDATE_PLATFORMS.map((key) => ({
        key,
        label: PLATFORM_LABELS[key],
      })),
    });
  });

  app.post('/api/admin/updates/releases', requireAdmin, (req, res) => {
    const authed = (req as express.Request & { authUser?: PublicUser }).authUser!;
    const version = typeof req.body?.version === 'string' ? req.body.version : '';
    const channel: UpdateChannel = req.body?.channel === 'beta' ? 'beta' : 'stable';
    const releaseNotes = typeof req.body?.releaseNotes === 'string' ? req.body.releaseNotes : '';
    const mandatoryRequested = Boolean(req.body?.mandatory);
    const minSupportedVersion =
      typeof req.body?.minSupportedVersion === 'string' ? req.body.minSupportedVersion : '2.0.0';
    const activate = req.body?.activate !== false;

    const out = upsertRelease({
      version,
      channel,
      releaseNotes,
      mandatoryRequested,
      minSupportedVersion,
      actorUsername: authed.username,
      activate,
    });

    if (out.error || !out.release) {
      res.status(400).json({ error: out.error || 'Could not save release.' });
      return;
    }

    appendAuditLog(
      'admin',
      'info',
      authed.id,
      `Published ${out.release.channel} release v${out.release.version} (mandatory=${out.release.mandatoryEffective}, min=v${out.release.minSupportedVersion})`
    );
    res.status(201).json({ release: out.release });
  });

  app.post(
    '/api/admin/updates/releases/:version/upload/:platformKey',
    requireAdmin,
    releaseUpload.single('file'),
    async (req, res) => {
      const authed = (req as express.Request & { authUser?: PublicUser }).authUser!;
      const version = String(req.params.version || '');
      const platformKey = String(req.params.platformKey || '') as UpdatePlatformKey;

      const cleanupTemp = () => {
        if (req.file?.path && fs.existsSync(req.file.path)) {
          try {
            fs.unlinkSync(req.file.path);
          } catch {
            // ignore
          }
        }
      };

      if (!req.file) {
        res.status(400).json({ error: 'Select a release installer file to upload.' });
        return;
      }

      try {
        const out = await attachSignedArtifact({
          version,
          platformKey,
          tempFilePath: req.file.path,
          originalFilename: req.file.originalname,
          sizeBytes: req.file.size,
          actorUsername: authed.username,
        });
        if (out.error || !out.artifact) {
          cleanupTemp();
          res.status(400).json({ error: out.error || 'Could not attach platform installer.' });
          return;
        }
        appendAuditLog(
          'admin',
          'info',
          authed.id,
          `Signed & attached ${platformKey} binary (${out.artifact.fileName}) to v${normalizeSemver(version)}`
        );
        res.status(201).json({
          artifact: out.artifact,
          release: getReleaseByVersion(version),
        });
      } catch (err) {
        cleanupTemp();
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Failed to store and sign release package.',
        });
      }
    }
  );

  app.patch('/api/admin/updates/releases/:version', requireAdmin, (req, res) => {
    const authed = (req as express.Request & { authUser?: PublicUser }).authUser!;
    const out = updateReleasePolicy(String(req.params.version || ''), {
      releaseNotes: typeof req.body?.releaseNotes === 'string' ? req.body.releaseNotes : undefined,
      mandatoryRequested:
        typeof req.body?.mandatory === 'boolean' ? req.body.mandatory : undefined,
      minSupportedVersion:
        typeof req.body?.minSupportedVersion === 'string'
          ? req.body.minSupportedVersion
          : undefined,
      status:
        req.body?.status === 'active' || req.body?.status === 'disabled'
          ? req.body.status
          : undefined,
      channel:
        req.body?.channel === 'stable' || req.body?.channel === 'beta'
          ? req.body.channel
          : undefined,
    });
    if (out.error || !out.release) {
      res.status(400).json({ error: out.error || 'Could not update release policy.' });
      return;
    }
    appendAuditLog(
      'admin',
      'info',
      authed.id,
      `Updated v${out.release.version} policy (status=${out.release.status}, mandatory=${out.release.mandatoryEffective})`
    );
    res.json({ release: out.release });
  });

  app.post('/api/admin/updates/releases/:version/rollback', requireAdmin, (req, res) => {
    const authed = (req as express.Request & { authUser?: PublicUser }).authUser!;
    const reason =
      typeof req.body?.reason === 'string' && req.body.reason.trim()
        ? req.body.reason.trim()
        : 'Faulty release disabled and rolled back to previous stable build';
    const targetStableVersion =
      typeof req.body?.targetStableVersion === 'string' && req.body.targetStableVersion.trim()
        ? req.body.targetStableVersion.trim()
        : null;

    const out = disableAndRollbackRelease({
      faultyVersion: String(req.params.version || ''),
      targetStableVersion,
      reason,
      actorUsername: authed.username,
    });
    if (out.error || !out.disabled) {
      res.status(400).json({ error: out.error || 'Rollback failed.' });
      return;
    }
    appendAuditLog(
      'admin',
      'warning',
      authed.id,
      `Rolled back v${out.disabled.version} -> ${out.restored ? `v${out.restored.version}` : 'no prior stable'} (${reason})`
    );
    res.json(out);
  });

  app.delete('/api/admin/updates/releases/:version', requireAdmin, (req, res) => {
    const authed = (req as express.Request & { authUser?: PublicUser }).authUser!;
    const ver = normalizeSemver(String(req.params.version || ''));
    const out = deleteRelease(ver);
    if (!out.ok) {
      res.status(400).json({ error: out.error || 'Could not delete release.' });
      return;
    }
    appendAuditLog('admin', 'warning', authed.id, `Deleted disabled release v${ver}`);
    res.json({ ok: true });
  });
}
