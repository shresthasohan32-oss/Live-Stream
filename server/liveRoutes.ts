import fs from 'node:fs';
import path from 'node:path';
import type express from 'express';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  STATE_COOKIE_NAME,
  consumeOAuthState,
  createOAuthState,
  createPkcePair,
  getRedirectUri,
  isAllowedRequestOrigin,
  renderOAuthCallbackHtml,
} from './oauthHelpers.ts';
import {
  PLATFORM_CATALOG,
  probePlatformEligibility,
  refreshOAuthTokenIfNeeded,
} from './liveProbe.ts';
import {
  addUserDestination,
  decryptValueForUser,
  deleteUserDestination,
  getUserDestinations,
  getUserSocialAccounts,
  removeUserSocialAccount,
  sanitizeDestination,
  sanitizeSocialAccount,
  updateUserDestination,
  upsertUserSocialAccount,
  validateIngestDestination,
  type LivePlatformId,
  type OAuthPlatformId,
} from './socialVault.ts';
import { checkResolutionEntitlement, createEntitlementMiddleware } from './advancedRoutes.ts';
import {
  findUserById,
  setUserExternalAvatar,
  toPublicUser,
  type PublicUser,
} from './authStore.ts';
import { appendAuditLog } from './platformStore.ts';

const execFileAsync = promisify(execFile);
const RTMP_URL_REGEX = /^rtmps?:\/\/[a-zA-Z0-9.\-:]+(\/[a-zA-Z0-9._\-\/]*)?$/;
const OAUTH_PLATFORMS: OAuthPlatformId[] = ['google', 'youtube', 'twitch', 'facebook', 'tiktok'];
const ALL_PLATFORMS: LivePlatformId[] = [
  'youtube',
  'twitch',
  'facebook',
  'tiktok',
  'kick',
  'instagram',
  'custom',
];

function getFirebaseOAuthClientId(): string {
  try {
    const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (!fs.existsSync(cfgPath)) return '';
    const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf-8')) as { oAuthClientId?: string };
    return typeof parsed.oAuthClientId === 'string' ? parsed.oAuthClientId.trim() : '';
  } catch {
    return '';
  }
}

const STATE_COOKIE_BASE = {
  httpOnly: true,
  secure: true,
  sameSite: 'none' as const,
  path: '/auth/callback',
};

interface AuthedRequest extends express.Request {
  authUser?: PublicUser;
}

interface LiveSessionState {
  active: boolean;
  paused: boolean;
  userId: string | null;
  startedAt: number | null;
  activeDestinationIds: string[];
  errors: Record<string, string>;
  healthSummary: Record<string, { status: string; message: string }>;
  reconnectCount: number;
  mode: 'idle' | 'local-preview' | 'script-ready' | 'ffmpeg-relay';
  note: string;
}

const liveSession: LiveSessionState = {
  active: false,
  paused: false,
  userId: null,
  startedAt: null,
  activeDestinationIds: [],
  errors: {},
  healthSummary: {},
  reconnectCount: 0,
  mode: 'idle',
  note: '',
};

async function checkFfmpeg(): Promise<boolean> {
  try {
    await execFileAsync('ffmpeg', ['-version'], { timeout: 2500 });
    return true;
  } catch {
    return false;
  }
}

export function registerLiveStudioRoutes(
  app: express.Application,
  requireAuth: express.RequestHandler
) {
  // List all supported streaming platforms with OAuth capability, config, presets, and guides
  app.get('/api/live/oauth/providers', (_req, res) => {
    const callbackUrl = getRedirectUri('/auth/callback');
    const firebaseClientId = getFirebaseOAuthClientId();
    const providers = ALL_PLATFORMS.map((id) => {
      const cfg = PLATFORM_CATALOG[id];
      const missingSecrets: string[] = [];
      if (cfg.authMode === 'oauth') {
        if (cfg.envId && !process.env[cfg.envId]) missingSecrets.push(cfg.envId);
        if (cfg.envSecret && !process.env[cfg.envSecret]) missingSecrets.push(cfg.envSecret);
      }
      const serverOAuthConfigured = cfg.authMode === 'oauth' ? missingSecrets.length === 0 : true;
      const firebaseGoogleAvailable = id === 'youtube' && Boolean(firebaseClientId);
      const configured =
        cfg.authMode === 'oauth' ? serverOAuthConfigured || firebaseGoogleAvailable : true;

      const authStrategy =
        cfg.authMode === 'preset_guide'
          ? 'preset_guide'
          : cfg.authMode === 'custom_rtmp'
            ? 'custom_rtmp'
            : serverOAuthConfigured
              ? 'server_oauth'
              : firebaseGoogleAvailable
                ? 'firebase_google'
                : 'unconfigured_oauth';

      return {
        id: cfg.id,
        name: cfg.name,
        authMode: cfg.authMode,
        authStrategy,
        oauthSupported: cfg.authMode === 'oauth',
        configured,
        missingSecrets: configured ? [] : missingSecrets,
        callbackUrl,
        docsUrl: cfg.docsUrl,
        creatorDashboardUrl: cfg.creatorDashboardUrl,
        scopes: cfg.scopes,
        defaultRtmpUrl: cfg.defaultRtmpUrl,
        manualRtmpSupported: id !== 'google',
        restrictionNote: cfg.restrictionNote,
        setupSteps: cfg.setupSteps,
        recommendedConfig: cfg.recommendedConfig,
      };
    });
    res.json({ providers, callbackUrl });
  });

  // Start official OAuth popup bound to the authenticated user
  app.get('/api/live/oauth/url', requireAuth, (req: AuthedRequest, res) => {
    const rawPlatform = typeof req.query['platform'] === 'string' ? req.query['platform'] : '';
    if (!OAUTH_PLATFORMS.includes(rawPlatform as OAuthPlatformId)) {
      res.status(400).json({ error: 'Selected platform uses encrypted RTMPS credentials instead of OAuth.' });
      return;
    }
    if (!req.authUser) {
      res.status(401).json({ error: 'Sign in required.' });
      return;
    }

    const platform = rawPlatform as OAuthPlatformId;
    const cfg = PLATFORM_CATALOG[platform];
    const clientId = cfg.envId ? process.env[cfg.envId] : '';
    const clientSecret = cfg.envSecret ? process.env[cfg.envSecret] : '';
    const missingSecrets = [cfg.envId, cfg.envSecret].filter(
      (k): k is string => Boolean(k && !process.env[k])
    );
    if (!clientId || !clientSecret || !cfg.authorizeUrl) {
      res.status(400).json({
        code: 'PROVIDER_NOT_CONFIGURED',
        platform,
        missingSecrets,
        error: `${cfg.name} OAuth is not configured yet. Add ${missingSecrets.join(' and ')} in Settings > Secrets.`,
      });
      return;
    }

    const pkce = platform === 'tiktok' ? createPkcePair() : undefined;
    const { state, nonce } = createOAuthState(platform, req.authUser.id, pkce?.codeVerifier);
    res.cookie(STATE_COOKIE_NAME, nonce, {
      ...STATE_COOKIE_BASE,
      maxAge: 10 * 60 * 1000,
    });

    const redirectUri = getRedirectUri('/auth/callback');
    const params = new URLSearchParams();
    if (platform === 'tiktok') {
      params.set('client_key', clientId);
      params.set('scope', cfg.scopes.join(','));
      params.set('response_type', 'code');
      params.set('redirect_uri', redirectUri);
      params.set('state', state);
      if (pkce) {
        params.set('code_challenge', pkce.codeChallenge);
        params.set('code_challenge_method', 'S256');
      }
    } else {
      params.set('client_id', clientId);
      params.set('redirect_uri', redirectUri);
      params.set('response_type', 'code');
      params.set('scope', cfg.scopes.join(' '));
      params.set('state', state);
      if (platform === 'google' || platform === 'youtube') {
        params.set('access_type', 'offline');
        params.set('prompt', 'consent');
      } else if (platform === 'twitch') {
        params.set('force_verify', 'true');
      }
    }

    res.json({ url: `${cfg.authorizeUrl}?${params.toString()}`, platform });
  });

  // Official OAuth callback (both with and without trailing slash)
  app.get(['/auth/callback', '/auth/callback/'], async (req, res) => {
    const error = typeof req.query['error'] === 'string' ? req.query['error'] : undefined;
    const code = typeof req.query['code'] === 'string' ? req.query['code'] : undefined;
    const state = typeof req.query['state'] === 'string' ? req.query['state'] : undefined;
    const stateNonce = req.cookies?.[STATE_COOKIE_NAME] as string | undefined;

    res.clearCookie(STATE_COOKIE_NAME, STATE_COOKIE_BASE);

    const pending = consumeOAuthState(state, stateNonce);
    if (error || !code || !pending) {
      res
        .status(400)
        .type('html')
        .send(
          renderOAuthCallbackHtml(
            false,
            pending?.platform,
            error || 'Invalid or expired OAuth state.'
          )
        );
      return;
    }

    const platform = pending.platform;
    const cfg = PLATFORM_CATALOG[platform];
    const clientId = (cfg.envId ? process.env[cfg.envId] : '') || '';
    const clientSecret = (cfg.envSecret ? process.env[cfg.envSecret] : '') || '';
    const redirectUri = getRedirectUri('/auth/callback');

    try {
      if (!cfg.tokenUrl) throw new Error('Token endpoint unavailable.');
      const bodyParams = new URLSearchParams();
      bodyParams.set('grant_type', 'authorization_code');
      bodyParams.set('code', code);
      bodyParams.set('redirect_uri', redirectUri);
      if (platform === 'tiktok') {
        bodyParams.set('client_key', clientId);
        bodyParams.set('client_secret', clientSecret);
        if (pending.codeVerifier) bodyParams.set('code_verifier', pending.codeVerifier);
      } else {
        bodyParams.set('client_id', clientId);
        bodyParams.set('client_secret', clientSecret);
      }

      const tokenResp = await fetch(cfg.tokenUrl, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: bodyParams,
      });

      const tokenData = (await tokenResp.json()) as {
        access_token?: string;
        refresh_token?: string;
        expires_in?: number;
        scope?: string | string[];
        error?: string;
        error_description?: string;
      };
      if (!tokenResp.ok || !tokenData.access_token) {
        throw new Error(tokenData.error_description || tokenData.error || 'Token exchange failed');
      }

      const accessToken = tokenData.access_token;
      const grantedScopes = Array.isArray(tokenData.scope)
        ? tokenData.scope
        : typeof tokenData.scope === 'string'
          ? tokenData.scope.split(/[,\s]+/).filter(Boolean)
          : cfg.scopes;

      let accountId = `${platform}-${Date.now().toString(36)}`;
      let displayName = `${cfg.name} Creator`;
      let handle = `@${platform}`;
      let avatarUrl: string | null = null;

      try {
        if (platform === 'google') {
          const r = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
            headers: { Authorization: `Bearer ${accessToken}` },
          });
          if (r.ok) {
            const j = (await r.json()) as {
              sub?: string;
              name?: string;
              email?: string;
              picture?: string;
            };
            if (j.sub) accountId = j.sub;
            if (j.name) displayName = j.name;
            else if (j.email) displayName = j.email;
            if (j.email) handle = j.email;
            if (j.picture) avatarUrl = j.picture;
          }
        } else if (platform === 'youtube') {
          const r = await fetch(
            'https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true',
            { headers: { Authorization: `Bearer ${accessToken}` } }
          );
          if (r.ok) {
            const j = (await r.json()) as {
              items?: Array<{
                id?: string;
                snippet?: {
                  title?: string;
                  customUrl?: string;
                  thumbnails?: { default?: { url?: string } };
                };
              }>;
            };
            const ch = j.items?.[0];
            if (ch?.id) accountId = ch.id;
            if (ch?.snippet?.title) displayName = ch.snippet.title;
            if (ch?.snippet?.customUrl) handle = ch.snippet.customUrl;
            if (ch?.snippet?.thumbnails?.default?.url) avatarUrl = ch.snippet.thumbnails.default.url;
          }
        } else if (platform === 'twitch') {
          const r = await fetch('https://api.twitch.tv/helix/users', {
            headers: {
              Authorization: `Bearer ${accessToken}`,
              'Client-Id': clientId,
            },
          });
          if (r.ok) {
            const j = (await r.json()) as {
              data?: Array<{
                id?: string;
                display_name?: string;
                login?: string;
                profile_image_url?: string;
              }>;
            };
            const u = j.data?.[0];
            if (u?.id) accountId = u.id;
            if (u?.display_name) displayName = u.display_name;
            if (u?.login) handle = `@${u.login}`;
            if (u?.profile_image_url) avatarUrl = u.profile_image_url;
          }
        } else if (platform === 'facebook') {
          const r = await fetch(
            'https://graph.facebook.com/v20.0/me?fields=id,name,picture.type(square)',
            { headers: { Authorization: `Bearer ${accessToken}` } }
          );
          if (r.ok) {
            const j = (await r.json()) as {
              id?: string;
              name?: string;
              picture?: { data?: { url?: string } };
            };
            if (j.id) accountId = j.id;
            if (j.name) {
              displayName = j.name;
              handle = j.name;
            }
            if (j.picture?.data?.url) avatarUrl = j.picture.data.url;
          }
        } else if (platform === 'tiktok') {
          const r = await fetch(
            'https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name,avatar_url',
            { headers: { Authorization: `Bearer ${accessToken}` } }
          );
          if (r.ok) {
            const j = (await r.json()) as {
              data?: {
                user?: { open_id?: string; display_name?: string; avatar_url?: string };
              };
            };
            const u = j.data?.user;
            if (u?.open_id) accountId = u.open_id;
            if (u?.display_name) {
              displayName = u.display_name;
              handle = `@${u.display_name.toLowerCase().replace(/\s+/g, '')}`;
            }
            if (u?.avatar_url) avatarUrl = u.avatar_url;
          }
        }
      } catch {
        // Fallback profile preserved if optional profile enrichment fails
      }

      // Immediately probe real LIVE eligibility and RTMP availability
      const probeResult = await probePlatformEligibility({
        platform,
        accessToken,
        accountId,
        grantedScopes,
      });

      if (probeResult.updatedProfile?.displayName) {
        displayName = probeResult.updatedProfile.displayName;
      }
      if (probeResult.updatedProfile?.handle) {
        handle = probeResult.updatedProfile.handle;
      }
      if (probeResult.updatedProfile?.avatarUrl) {
        avatarUrl = probeResult.updatedProfile.avatarUrl;
      }

      upsertUserSocialAccount(pending.userId, {
        accountId,
        platform,
        displayName,
        handle,
        avatarUrl,
        scopes: probeResult.eligibility.grantedScopes.length
          ? probeResult.eligibility.grantedScopes
          : grantedScopes,
        accessToken,
        refreshToken: tokenData.refresh_token || null,
        discoveredStreamKey: probeResult.discoveredStreamKey || null,
        discoveredIngestUrl: probeResult.discoveredIngestUrl || null,
        expiresAt: tokenData.expires_in ? Date.now() + tokenData.expires_in * 1000 : null,
        eligibility: probeResult.eligibility,
      });

      if (avatarUrl && avatarUrl.startsWith('https://')) {
        setUserExternalAvatar(pending.userId, avatarUrl);
      }

      appendAuditLog(
        'system',
        'info',
        pending.userId,
        `Connected ${cfg.name} account (${handle}) with status: ${probeResult.eligibility.status}`
      );

      res.type('html').send(renderOAuthCallbackHtml(true, platform));
    } catch (err) {
      res
        .status(500)
        .type('html')
        .send(
          renderOAuthCallbackHtml(
            false,
            platform,
            err instanceof Error ? err.message : 'Token exchange failed'
          )
        );
    }
  });

  // Connect YouTube directly via Google Sign-In (Firebase GoogleAuthProvider OAuth access token)
  app.post('/api/live/youtube/firebase-connect', requireAuth, async (req: AuthedRequest, res) => {
    if (!req.authUser) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    if (req.headers.origin && !isAllowedRequestOrigin(req.headers.origin)) {
      res.status(403).json({ error: 'Forbidden origin' });
      return;
    }
    const accessToken =
      typeof req.body?.accessToken === 'string' ? req.body.accessToken.trim() : '';
    if (!accessToken || accessToken.length < 20) {
      res.status(400).json({ error: 'Missing Google Sign-In authorization token.' });
      return;
    }

    try {
      // Verify the Google OAuth access token genuinely came from Google & matches this app's Firebase OAuth client
      const tokenInfoRes = await fetch(
        `https://www.googleapis.com/oauth2/v3/tokeninfo?access_token=${encodeURIComponent(accessToken)}`
      );
      if (!tokenInfoRes.ok) {
        res.status(401).json({ error: 'Google authorization token could not be verified.' });
        return;
      }
      const tokenInfo = (await tokenInfoRes.json()) as {
        aud?: string;
        azp?: string;
        sub?: string;
        email?: string;
        scope?: string;
        expires_in?: string | number;
      };
      const expectedClientId = getFirebaseOAuthClientId();
      const projectPrefix = expectedClientId ? `${expectedClientId.split('-')[0]}-` : '';
      const tokenClientMatch =
        !expectedClientId ||
        tokenInfo.aud === expectedClientId ||
        tokenInfo.azp === expectedClientId ||
        (Boolean(projectPrefix) &&
          ((typeof tokenInfo.aud === 'string' && tokenInfo.aud.startsWith(projectPrefix)) ||
            (typeof tokenInfo.azp === 'string' && tokenInfo.azp.startsWith(projectPrefix))));
      if (!tokenClientMatch) {
        res.status(403).json({ error: 'Google token belongs to a different OAuth client.' });
        return;
      }

      const grantedScopes =
        typeof tokenInfo.scope === 'string'
          ? tokenInfo.scope.split(/\s+/).filter(Boolean)
          : PLATFORM_CATALOG.youtube.scopes;
      const expiresSec = Number(tokenInfo.expires_in) || 3500;

      // Fetch verified Google profile identity
      let accountId = tokenInfo.sub || `yt-${Date.now().toString(36)}`;
      let displayName = tokenInfo.email || 'Google Creator';
      let handle = tokenInfo.email || '@google';
      let avatarUrl: string | null = null;

      try {
        const uiRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
          headers: { Authorization: `Bearer ${accessToken}` },
        });
        if (uiRes.ok) {
          const ui = (await uiRes.json()) as {
            sub?: string;
            name?: string;
            email?: string;
            picture?: string;
          };
          if (ui.sub) accountId = ui.sub;
          if (ui.name) displayName = ui.name;
          else if (ui.email) displayName = ui.email;
          if (ui.email) handle = ui.email;
          if (ui.picture) avatarUrl = ui.picture;
        }
      } catch {
        // Fallback to tokenInfo identity if userinfo fetch fails
      }

      // Auto-detect YouTube channel, LIVE eligibility, and official RTMPS ingest credentials
      const probeResult = await probePlatformEligibility({
        platform: 'youtube',
        accessToken,
        accountId,
        grantedScopes,
      });

      const ytChannelTitle = probeResult.updatedProfile?.displayName;
      const ytHandle = probeResult.updatedProfile?.handle;
      const ytAvatar = probeResult.updatedProfile?.avatarUrl;

      const finalDisplayName = ytChannelTitle || displayName;
      const finalHandle = ytHandle ? `${ytHandle} (${handle})` : handle;
      const finalAvatar = ytAvatar || avatarUrl;

      const stored = upsertUserSocialAccount(req.authUser.id, {
        accountId,
        platform: 'youtube',
        displayName: finalDisplayName,
        handle: finalHandle,
        avatarUrl: finalAvatar,
        scopes: probeResult.eligibility.grantedScopes.length
          ? probeResult.eligibility.grantedScopes
          : grantedScopes,
        accessToken,
        refreshToken: null,
        discoveredStreamKey: probeResult.discoveredStreamKey || null,
        discoveredIngestUrl: probeResult.discoveredIngestUrl || null,
        expiresAt: Date.now() + expiresSec * 1000,
        eligibility: probeResult.eligibility,
      });

      // Sync verified Google/YouTube avatar as default profile picture across Exclusive Mirror
      const preferredDefaultAvatar =
        (avatarUrl && avatarUrl.startsWith('https://') ? avatarUrl : null) ||
        (finalAvatar && finalAvatar.startsWith('https://') ? finalAvatar : null);
      const syncedUser = preferredDefaultAvatar
        ? setUserExternalAvatar(req.authUser.id, preferredDefaultAvatar)
        : null;
      const latestUser =
        syncedUser || (() => {
          const fresh = findUserById(req.authUser!.id);
          return fresh ? toPublicUser(fresh) : req.authUser!;
        })();

      appendAuditLog(
        'system',
        'info',
        req.authUser.id,
        `Connected YouTube via Google Sign-In (${finalHandle}) — eligibility: ${probeResult.eligibility.status}`
      );

      res.json({
        ok: true,
        user: latestUser,
        account: sanitizeSocialAccount(stored),
        accounts: getUserSocialAccounts(req.authUser.id).map(sanitizeSocialAccount),
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to connect YouTube via Google Sign-In.',
      });
    }
  });

  // List authenticated user's connected social accounts (tokens never leave server)
  app.get('/api/live/accounts', requireAuth, (req: AuthedRequest, res) => {
    if (!req.authUser) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    const accounts = getUserSocialAccounts(req.authUser.id).map(sanitizeSocialAccount);
    res.json({ accounts });
  });

  // Live eligibility & token refresh probe for one or all connected accounts
  app.post('/api/live/accounts/check-eligibility', requireAuth, async (req: AuthedRequest, res) => {
    if (!req.authUser) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    const targetPlatform = typeof req.body?.platform === 'string' ? req.body.platform : undefined;
    const targetAccountId = typeof req.body?.accountId === 'string' ? req.body.accountId : undefined;
    const userId = req.authUser.id;
    const accounts = getUserSocialAccounts(userId);
    const matching = accounts.filter((acc) => {
      if (targetPlatform && acc.platform !== targetPlatform) return false;
      if (targetAccountId && acc.accountId !== targetAccountId) return false;
      return true;
    });

    for (const acc of matching) {
      const tokenStatus = await refreshOAuthTokenIfNeeded(userId, acc);
      if (!tokenStatus.accessToken) {
        const cfg = PLATFORM_CATALOG[acc.platform];
        upsertUserSocialAccount(userId, {
          accountId: acc.accountId,
          platform: acc.platform,
          displayName: acc.displayName,
          handle: acc.handle,
          avatarUrl: acc.avatarUrl,
          scopes: acc.scopes,
          accessToken: decryptValueForUser(userId, acc.accessTokenEnc) || 'expired',
          refreshToken: tokenStatus.refreshToken,
          expiresAt: acc.expiresAt,
          connectedAt: acc.connectedAt,
          eligibility: {
            ...acc.eligibility,
            status: 'expired',
            authorized: false,
            liveEnabled: null,
            rtmpAvailable: null,
            reason: tokenStatus.expiredReason || 'Authorization expired. Reconnect this account.',
            requiredAction: 'Click Reconnect to renew platform authorization.',
            checkedAt: new Date().toISOString(),
            recommendedConfig: cfg.recommendedConfig,
          },
        });
        continue;
      }

      const probe = await probePlatformEligibility({
        platform: acc.platform,
        accessToken: tokenStatus.accessToken,
        accountId: acc.accountId,
        grantedScopes: acc.scopes,
      });

      upsertUserSocialAccount(userId, {
        accountId: acc.accountId,
        platform: acc.platform,
        displayName: probe.updatedProfile?.displayName || acc.displayName,
        handle: probe.updatedProfile?.handle || acc.handle,
        avatarUrl: probe.updatedProfile?.avatarUrl ?? acc.avatarUrl,
        scopes: probe.eligibility.grantedScopes.length ? probe.eligibility.grantedScopes : acc.scopes,
        accessToken: tokenStatus.accessToken,
        refreshToken: tokenStatus.refreshToken,
        discoveredStreamKey: probe.discoveredStreamKey || null,
        discoveredIngestUrl: probe.discoveredIngestUrl || null,
        expiresAt: tokenStatus.expiresAt,
        connectedAt: acc.connectedAt,
        eligibility: probe.eligibility,
      });
    }

    const updated = getUserSocialAccounts(userId).map(sanitizeSocialAccount);
    res.json({ ok: true, accounts: updated });
  });

  app.post('/api/live/accounts/disconnect', requireAuth, (req: AuthedRequest, res) => {
    if (!req.authUser) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    if (req.headers.origin && !isAllowedRequestOrigin(req.headers.origin)) {
      res.status(403).json({ error: 'Forbidden origin' });
      return;
    }
    const platform =
      typeof req.body?.platform === 'string' ? (req.body.platform as OAuthPlatformId) : undefined;
    const accountId = typeof req.body?.accountId === 'string' ? req.body.accountId : undefined;
    const remaining = removeUserSocialAccount(req.authUser.id, platform, accountId).map(
      sanitizeSocialAccount
    );
    res.json({ ok: true, accounts: remaining });
  });

  // Official YouTube Broadcast & Live Chat APIs (using decrypted per-user vault token)
  app.get('/api/live/youtube/broadcasts', requireAuth, async (req: AuthedRequest, res) => {
    if (!req.authUser) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    const yt = getUserSocialAccounts(req.authUser.id).find((a) => a.platform === 'youtube');
    if (!yt) {
      res.json({ connected: false, broadcasts: [] });
      return;
    }
    const refreshed = await refreshOAuthTokenIfNeeded(req.authUser.id, yt);
    if (!refreshed.accessToken) {
      res.status(401).json({ connected: true, error: refreshed.expiredReason || 'YouTube token expired.' });
      return;
    }
    try {
      const r = await fetch(
        'https://www.googleapis.com/youtube/v3/liveBroadcasts?part=snippet,status&broadcastStatus=all&maxResults=10',
        { headers: { Authorization: `Bearer ${refreshed.accessToken}` } }
      );
      if (!r.ok) {
        const text = await r.text();
        res.status(r.status === 401 ? 401 : 400).json({ error: text.slice(0, 220) });
        return;
      }
      const data = await r.json();
      res.json({ connected: true, broadcasts: data.items || [] });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load YouTube broadcasts' });
    }
  });

  app.get('/api/live/youtube/chat', requireAuth, async (req: AuthedRequest, res) => {
    if (!req.authUser) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    const liveChatId = typeof req.query['liveChatId'] === 'string' ? req.query['liveChatId'].trim() : '';
    const yt = getUserSocialAccounts(req.authUser.id).find((a) => a.platform === 'youtube');
    if (!yt) {
      res.json({ connected: false, messages: [] });
      return;
    }
    if (!liveChatId) {
      res.json({ connected: true, messages: [], note: 'Select an active YouTube broadcast to read live chat.' });
      return;
    }
    const refreshed = await refreshOAuthTokenIfNeeded(req.authUser.id, yt);
    if (!refreshed.accessToken) {
      res.status(401).json({ connected: true, error: refreshed.expiredReason || 'YouTube token expired.' });
      return;
    }
    try {
      const r = await fetch(
        `https://www.googleapis.com/youtube/v3/liveChat/messages?liveChatId=${encodeURIComponent(liveChatId)}&part=snippet,authorDetails&maxResults=40`,
        { headers: { Authorization: `Bearer ${refreshed.accessToken}` } }
      );
      if (!r.ok) {
        res.status(400).json({ error: 'Unable to fetch YouTube live chat messages.' });
        return;
      }
      const data = (await r.json()) as {
        items?: Array<{
          id: string;
          snippet?: { displayMessage?: string; publishedAt?: string };
          authorDetails?: { displayName?: string; isChatOwner?: boolean; isChatModerator?: boolean };
        }>;
      };
      const messages = (data.items || []).map((m) => ({
        id: m.id,
        platform: 'youtube' as const,
        author: m.authorDetails?.displayName || 'YouTube Viewer',
        text: m.snippet?.displayMessage || '',
        timestamp: m.snippet?.publishedAt || new Date().toISOString(),
        role: m.authorDetails?.isChatOwner
          ? 'owner'
          : m.authorDetails?.isChatModerator
            ? 'moderator'
            : 'viewer',
      }));
      res.json({ connected: true, messages });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Chat fetch error' });
    }
  });

  // Encrypted Per-User RTMP / RTMPS Destination Vault
  app.get('/api/live/destinations', requireAuth, (req: AuthedRequest, res) => {
    if (!req.authUser) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    res.json({ destinations: getUserDestinations(req.authUser.id).map(sanitizeDestination) });
  });

  app.post(
    '/api/live/destinations',
    requireAuth,
    createEntitlementMiddleware('multistream', 'Multi-Platform RTMP Destinations'),
    (req: AuthedRequest, res) => {
      if (!req.authUser) {
        res.status(401).json({ error: 'Unauthorized' });
        return;
      }
      const platformName =
        typeof req.body?.platformName === 'string' ? req.body.platformName.trim().slice(0, 60) : '';
      const rawType = typeof req.body?.platformType === 'string' ? req.body.platformType : 'custom';
      const platformType: LivePlatformId =
        rawType !== 'google' && ALL_PLATFORMS.includes(rawType as LivePlatformId)
          ? (rawType as LivePlatformId)
          : 'custom';
      const serverUrl = typeof req.body?.serverUrl === 'string' ? req.body.serverUrl.trim() : '';
      const streamKey = typeof req.body?.streamKey === 'string' ? req.body.streamKey.trim() : '';
      const resolution = ['720p', '1080p', '1440p', '2160p'].includes(req.body?.resolution)
        ? req.body.resolution
        : '1080p';
      if (!checkResolutionEntitlement(req, res, resolution)) return;
      const fps = [30, 60, 90, 120].includes(Number(req.body?.fps)) ? Number(req.body.fps) : 60;
      const bitrateMbps = Math.max(2, Math.min(80, Number(req.body?.bitrateMbps) || 6));

      if (!platformName) {
        res.status(400).json({ error: 'Platform name is required.' });
        return;
      }
      if (!RTMP_URL_REGEX.test(serverUrl)) {
        res.status(400).json({ error: 'Enter a valid rtmp:// or rtmps:// ingest server URL.' });
        return;
      }
      if (streamKey.length < 4 || streamKey.length > 256) {
        res.status(400).json({ error: 'Enter a valid stream key (4-256 characters).' });
        return;
      }

      const entry = addUserDestination(req.authUser.id, {
        platformName,
        platformType,
        serverUrl,
        streamKey,
        resolution,
        fps: fps as 30 | 60 | 90 | 120,
        bitrateMbps,
      });

      res.status(201).json({ destination: sanitizeDestination(entry) });
    }
  );

  app.patch('/api/live/destinations/:id', requireAuth, (req: AuthedRequest, res) => {
    if (!req.authUser) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    const patch: Record<string, unknown> = {};
    if (typeof req.body?.enabled === 'boolean') patch.enabled = req.body.enabled;
    if (typeof req.body?.bitrateMbps === 'number') {
      patch.bitrateMbps = Math.max(2, Math.min(80, req.body.bitrateMbps));
    }
    if (['720p', '1080p', '1440p', '2160p'].includes(req.body?.resolution)) {
      if (!checkResolutionEntitlement(req, res, req.body.resolution)) return;
      patch.resolution = req.body.resolution;
    }
    if ([30, 60, 90, 120].includes(Number(req.body?.fps))) {
      patch.fps = Number(req.body.fps);
    }

    const updated = updateUserDestination(req.authUser.id, req.params.id, patch);
    if (!updated) {
      res.status(404).json({ error: 'Destination not found.' });
      return;
    }
    res.json({ destination: sanitizeDestination(updated) });
  });

  app.delete('/api/live/destinations/:id', requireAuth, (req: AuthedRequest, res) => {
    if (!req.authUser) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    const deleted = deleteUserDestination(req.authUser.id, req.params.id);
    if (!deleted) {
      res.status(404).json({ error: 'Destination not found.' });
      return;
    }
    res.json({ ok: true });
  });

  // Real Ingest & Destination Health Validation
  app.post('/api/live/destinations/validate', requireAuth, async (req: AuthedRequest, res) => {
    if (!req.authUser) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    const userId = req.authUser.id;
    const requestedIds: string[] = Array.isArray(req.body?.destinationIds)
      ? req.body.destinationIds.filter((id: unknown) => typeof id === 'string')
      : [];
    const all = getUserDestinations(userId);
    const targets = requestedIds.length > 0 ? all.filter((d) => requestedIds.includes(d.id)) : all;

    const results = await Promise.all(
      targets.map(async (dest) => {
        const check = await validateIngestDestination(userId, dest);
        updateUserDestination(userId, dest.id, {
          healthStatus: check.healthStatus,
          healthMessage: check.healthMessage,
          lastCheckedAt: check.checkedAt,
        });
        return check;
      })
    );

    res.json({
      ok: true,
      results,
      destinations: getUserDestinations(userId).map(sanitizeDestination),
    });
  });

  // Live Stream Status & Universal Go LIVE Control
  app.get('/api/live/stream/status', requireAuth, async (_req, res) => {
    const ffmpegAvailable = await checkFfmpeg();
    const elapsedSec =
      liveSession.active && liveSession.startedAt
        ? Math.floor((Date.now() - liveSession.startedAt) / 1000)
        : 0;
    res.json({
      ffmpegAvailable,
      active: liveSession.active,
      paused: liveSession.paused,
      startedAt: liveSession.startedAt ? new Date(liveSession.startedAt).toISOString() : null,
      elapsedSec,
      activeDestinationIds: liveSession.activeDestinationIds,
      errors: liveSession.errors,
      healthSummary: liveSession.healthSummary,
      reconnectCount: liveSession.reconnectCount,
      mode: liveSession.mode,
      note: liveSession.note,
    });
  });

  app.post('/api/live/stream/start', requireAuth, async (req: AuthedRequest, res) => {
    if (!req.authUser) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    const userId = req.authUser.id;
    const destinationIds: string[] = Array.isArray(req.body?.destinationIds)
      ? req.body.destinationIds.filter((id: unknown) => typeof id === 'string')
      : [];
    const requestedResolution = typeof req.body?.resolution === 'string' ? req.body.resolution : '720p';
    if (!checkResolutionEntitlement(req, res, requestedResolution)) return;

    if (destinationIds.length > 1) {
      createEntitlementMiddleware('multistream', 'Multi-Platform Live Streaming')(req, res, () => {});
      if (res.headersSent) return;
    }

    const userDests = getUserDestinations(userId).filter((d) => destinationIds.includes(d.id));
    if (destinationIds.length > 0 && userDests.length === 0) {
      res.status(400).json({ error: 'Selected streaming destinations could not be found in your vault.' });
      return;
    }

    const ffmpegAvailable = await checkFfmpeg();
    const healthResults = await Promise.all(
      userDests.map(async (dest) => {
        const check = await validateIngestDestination(userId, dest);
        updateUserDestination(userId, dest.id, {
          healthStatus: check.healthStatus,
          healthMessage: check.healthMessage,
          lastCheckedAt: check.checkedAt,
        });
        return { dest, check };
      })
    );

    const errors: Record<string, string> = {};
    const healthSummary: Record<string, { status: string; message: string }> = {};
    const healthyIds: string[] = [];

    for (const { dest, check } of healthResults) {
      healthSummary[dest.id] = { status: check.healthStatus, message: check.healthMessage };
      if (check.healthStatus === 'error') {
        errors[dest.id] = check.healthMessage;
      } else {
        healthyIds.push(dest.id);
      }
    }

    if (userDests.length > 0 && healthyIds.length === 0) {
      res.status(400).json({
        error: 'None of the selected destinations passed ingest validation. Check your stream keys and URLs.',
        errors,
        healthSummary,
      });
      return;
    }

    liveSession.active = true;
    liveSession.paused = false;
    liveSession.userId = userId;
    liveSession.startedAt = Date.now();
    liveSession.activeDestinationIds = healthyIds;
    liveSession.errors = errors;
    liveSession.healthSummary = healthSummary;
    liveSession.mode = ffmpegAvailable && healthyIds.length > 0 ? 'local-preview' : 'script-ready';
    liveSession.note =
      healthyIds.length === 0
        ? 'Live Preview is active. Connect a platform or add an encrypted RTMPS key in Social Accounts to broadcast externally.'
        : ffmpegAvailable
          ? `Live coordinator active across ${healthyIds.length} verified destination${healthyIds.length === 1 ? '' : 's'}. Export Start-ExclusiveLive.ps1 for single-encode hardware RTMP push on desktop.`
          : `Validated ${healthyIds.length} destination${healthyIds.length === 1 ? '' : 's'} via real pre-flight checks. Live preview is active—download Start-ExclusiveLive.ps1 for desktop FFmpeg RTMP relay.`;

    appendAuditLog(
      'system',
      'info',
      userId,
      `Started Live Studio session (${healthyIds.length} active destinations)`
    );

    res.json({
      ok: true,
      ffmpegAvailable,
      activeDestinationIds: liveSession.activeDestinationIds,
      errors,
      healthSummary,
      mode: liveSession.mode,
      note: liveSession.note,
    });
  });

  app.post('/api/live/stream/pause', requireAuth, (_req, res) => {
    if (!liveSession.active) {
      res.status(400).json({ error: 'No active live session.' });
      return;
    }
    liveSession.paused = !liveSession.paused;
    res.json({ ok: true, paused: liveSession.paused });
  });

  app.post('/api/live/stream/stop', requireAuth, (_req, res) => {
    liveSession.active = false;
    liveSession.paused = false;
    liveSession.userId = null;
    liveSession.startedAt = null;
    liveSession.activeDestinationIds = [];
    liveSession.errors = {};
    liveSession.healthSummary = {};
    liveSession.mode = 'idle';
    liveSession.note = '';
    res.json({ ok: true });
  });

  // Per-User Single-Encode Multi-Output FFmpeg Windows Script Exporter (never embeds raw stream keys!)
  app.get('/api/live/export-profile', requireAuth, (req: AuthedRequest, res) => {
    if (!req.authUser) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    const encoder = String(req.query['encoder'] || 'nvenc');
    const codec = String(req.query['codec'] || 'h264');
    const resPreset = String(req.query['resolution'] || '720p');
    if (!checkResolutionEntitlement(req, res, resPreset)) return;
    const fps = Math.max(30, Math.min(120, Number(req.query['fps']) || 60));
    const bitrate = Math.max(2, Math.min(80, Number(req.query['bitrate']) || 8));
    const record = req.query['record'] === '1';
    const container = req.query['container'] === 'mkv' ? 'mkv' : 'mp4';

    const dims: Record<string, string> = {
      '720p': '1280:720',
      '1080p': '1920:1080',
      '1440p': '2560:1440',
      '2160p': '3840:2160',
    };
    const scale = dims[resPreset] || '1920:1080';

    const vcodecMap: Record<string, Record<string, string>> = {
      nvenc: { h264: 'h264_nvenc', hevc: 'hevc_nvenc', av1: 'av1_nvenc' },
      qsv: { h264: 'h264_qsv', hevc: 'hevc_qsv', av1: 'av1_qsv' },
      amf: { h264: 'h264_amf', hevc: 'hevc_amf', av1: 'av1_amf' },
      software: { h264: 'libx264', hevc: 'libx265', av1: 'libaom-av1' },
    };
    const vcodec = vcodecMap[encoder]?.[codec] || 'libx264';

    const enabledDests = getUserDestinations(req.authUser.id).filter((d) => d.enabled);
    const teeLines = enabledDests.map((d, i) => {
      const envName = `EM_STREAM_KEY_${i + 1}`;
      const base = d.serverUrl.replace(/\/+$/, '');
      return `  "[f=flv:onfail=ignore]${base}/$($env:${envName})|"`;
    });

    const script = `# Exclusive Live Studio - Single-Encode Multi-Platform Broadcast Script
# Encodes the mirrored screen ONCE and fans out via FFmpeg tee muxer to your enabled destinations.
# Private stream keys are read from environment variables (never hardcoded into scripts).

$ErrorActionPreference = "Stop"
Write-Host "Exclusive Live Studio - Single-Encode Multi-Output Pipeline" -ForegroundColor Cyan

if (-not (Get-Command ffmpeg -ErrorAction SilentlyContinue)) {
  Write-Host "Installing FFmpeg via winget..."
  winget install --id Gyan.FFmpeg -e --accept-source-agreements --accept-package-agreements
}

# Set your stream keys in this session before launching:
${enabledDests
  .map((d, i) => `# $env:EM_STREAM_KEY_${i + 1} = "<${d.platformName} key ending in ${d.keyLast4}>"`)
  .join('\n') || '# $env:EM_STREAM_KEY_1 = "<your-rtmp-stream-key>"'}

$teeOutputs = @(
${teeLines.join('\n') || '  "[f=flv:onfail=ignore]rtmp://a.rtmp.youtube.com/live2/$($env:EM_STREAM_KEY_1)"'}
${record ? `  "[f=${container}]./ExclusiveLive_$(Get-Date -Format 'yyyyMMdd_HHmmss').${container}"` : ''}
) -join ""

ffmpeg -f gdigrab -framerate ${fps} -i title="Exclusive Mirror" \`
  -vf "scale=${scale}" -c:v ${vcodec} -b:v ${bitrate}M -maxrate ${bitrate}M -bufsize ${bitrate * 2}M \`
  -g ${fps * 2} -c:a aac -b:a 160k -ar 48000 \`
  -flags +global_header -f tee -map 0:v -map 0:a "$teeOutputs"
`;

    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="Start-ExclusiveLive.ps1"');
    res.send(script);
  });
}
