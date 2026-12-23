import type {
  LiveEligibilityReport,
  LivePlatformId,
  OAuthPlatformId,
  PlatformRecommendedConfig,
  StoredSocialAccountRecord,
} from './socialVault.ts';
import { decryptValueForUser } from './socialVault.ts';

export interface PlatformCatalogEntry {
  id: LivePlatformId;
  name: string;
  authMode: 'oauth' | 'preset_guide' | 'custom_rtmp';
  envId?: string;
  envSecret?: string;
  authorizeUrl?: string;
  tokenUrl?: string;
  scopes: string[];
  docsUrl: string;
  creatorDashboardUrl: string;
  defaultRtmpUrl: string;
  restrictionNote: string;
  setupSteps: string[];
  recommendedConfig: PlatformRecommendedConfig;
}

export const PLATFORM_CATALOG: Record<LivePlatformId, PlatformCatalogEntry> = {
  google: {
    id: 'google',
    name: 'Google',
    authMode: 'oauth',
    envId: 'GOOGLE_CLIENT_ID',
    envSecret: 'GOOGLE_CLIENT_SECRET',
    authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: 'https://oauth2.googleapis.com/token',
    scopes: ['openid', 'profile', 'email'],
    docsUrl: 'https://console.cloud.google.com/apis/credentials',
    creatorDashboardUrl: 'https://myaccount.google.com/',
    defaultRtmpUrl: '',
    restrictionNote:
      'Verifies your Google Account identity (name, email, avatar) independently using Google OAuth credentials. YouTube Live streaming permissions are requested separately when you connect YouTube.',
    setupSteps: [
      'Click Connect Google to sign in securely with Google OAuth.',
      'Exclusive Mirror verifies your Google identity and stores access/refresh tokens encrypted on the server.',
      'To stream video via RTMP/RTMPS, also connect YouTube Live separately so broadcast scopes stay isolated.',
    ],
    recommendedConfig: {
      supportedResolutions: ['720p', '1080p', '1440p', '2160p'],
      recommendedResolution: '1080p',
      supportedFps: [30, 60],
      recommendedFps: 60,
      minBitrateMbps: 3,
      maxBitrateMbps: 51,
      recommendedBitrateMbps: 9,
      protocol: 'rtmps',
      notes: 'Google OAuth verifies account identity only. Connect YouTube Live for streaming configuration.',
    },
  },
  youtube: {
    id: 'youtube',
    name: 'YouTube Live',
    authMode: 'oauth',
    envId: 'YOUTUBE_CLIENT_ID',
    envSecret: 'YOUTUBE_CLIENT_SECRET',
    authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: 'https://oauth2.googleapis.com/token',
    scopes: [
      'https://www.googleapis.com/auth/youtube',
      'https://www.googleapis.com/auth/youtube.readonly',
    ],
    docsUrl: 'https://console.cloud.google.com/apis/credentials',
    creatorDashboardUrl: 'https://studio.youtube.com/',
    defaultRtmpUrl: 'rtmps://a.rtmps.youtube.com/live2',
    restrictionNote:
      'Uses official YouTube Data API v3. Channels must have live streaming enabled in YouTube Studio (new channels undergo a 24-hour Google activation check).',
    setupSteps: [
      'Click Connect YouTube to sign in directly with your Google account.',
      'Exclusive Mirror automatically detects your YouTube channel, LIVE status, and RTMPS ingest credentials.',
      'If live streaming is not yet enabled on a new channel, complete phone verification in YouTube Studio.',
    ],
    recommendedConfig: {
      supportedResolutions: ['720p', '1080p', '1440p', '2160p'],
      recommendedResolution: '1080p',
      supportedFps: [30, 60],
      recommendedFps: 60,
      minBitrateMbps: 3,
      maxBitrateMbps: 51,
      recommendedBitrateMbps: 9,
      protocol: 'rtmps',
      notes: 'YouTube supports up to 4K 60 FPS via RTMPS with H.264/HEVC.',
    },
  },
  twitch: {
    id: 'twitch',
    name: 'Twitch',
    authMode: 'oauth',
    envId: 'TWITCH_CLIENT_ID',
    envSecret: 'TWITCH_CLIENT_SECRET',
    authorizeUrl: 'https://id.twitch.tv/oauth2/authorize',
    tokenUrl: 'https://id.twitch.tv/oauth2/token',
    scopes: [
      'user:read:email',
      'channel:manage:broadcast',
      'channel:read:stream_key',
      'chat:read',
      'chat:edit',
    ],
    docsUrl: 'https://dev.twitch.tv/console/apps',
    creatorDashboardUrl: 'https://dashboard.twitch.tv/settings/stream',
    defaultRtmpUrl: 'rtmp://live.twitch.tv/app',
    restrictionNote:
      'Uses official Twitch OAuth 2.0 and Helix APIs. Automatically validates broadcast scopes and retrieves your authorized stream key when permitted.',
    setupSteps: [
      'Click Connect Account to authorize Exclusive Mirror with your Twitch channel.',
      'Ensure 2FA is enabled on your Twitch account (required by Twitch before issuing a stream key).',
      'Select Twitch in Universal Go LIVE once eligibility shows Eligible to stream.',
    ],
    recommendedConfig: {
      supportedResolutions: ['720p', '1080p'],
      recommendedResolution: '1080p',
      supportedFps: [30, 60],
      recommendedFps: 60,
      minBitrateMbps: 3,
      maxBitrateMbps: 8,
      recommendedBitrateMbps: 6,
      protocol: 'rtmp',
      notes: 'Twitch ingest targets CBR H.264 up to 1080p 60 FPS at 6 Mbps (8 Mbps ceiling).',
    },
  },
  facebook: {
    id: 'facebook',
    name: 'Facebook Live',
    authMode: 'oauth',
    envId: 'FACEBOOK_CLIENT_ID',
    envSecret: 'FACEBOOK_CLIENT_SECRET',
    authorizeUrl: 'https://www.facebook.com/v20.0/dialog/oauth',
    tokenUrl: 'https://graph.facebook.com/v20.0/oauth/access_token',
    scopes: ['public_profile', 'pages_show_list', 'publish_video'],
    docsUrl: 'https://developers.facebook.com/apps/',
    creatorDashboardUrl: 'https://www.facebook.com/live/producer/',
    defaultRtmpUrl: 'rtmps://live-api-s.facebook.com:443/rtmp/',
    restrictionNote:
      'Uses Meta Graph API v20.0. Direct live video creation requires Meta App Review approval for publish_video; RTMPS ingest is mandatory.',
    setupSteps: [
      'Connect your Facebook profile via official Meta OAuth.',
      'Exclusive Mirror checks granted Meta permissions (publish_video / pages_show_list).',
      'If App Review is pending for your app ID, paste your Facebook Live Producer RTMPS URL and key below.',
    ],
    recommendedConfig: {
      supportedResolutions: ['720p', '1080p'],
      recommendedResolution: '1080p',
      supportedFps: [30, 60],
      recommendedFps: 60,
      minBitrateMbps: 3,
      maxBitrateMbps: 9,
      recommendedBitrateMbps: 6,
      protocol: 'rtmps',
      notes: 'Meta requires RTMPS on port 443 with 2-second keyframe interval.',
    },
  },
  tiktok: {
    id: 'tiktok',
    name: 'TikTok LIVE',
    authMode: 'oauth',
    envId: 'TIKTOK_CLIENT_ID',
    envSecret: 'TIKTOK_CLIENT_SECRET',
    authorizeUrl: 'https://www.tiktok.com/v2/auth/authorize/',
    tokenUrl: 'https://open.tiktokapis.com/v2/oauth/token/',
    scopes: ['user.info.basic'],
    docsUrl: 'https://developers.tiktok.com/apps/',
    creatorDashboardUrl: 'https://www.tiktok.com/live/studio',
    defaultRtmpUrl: 'rtmps://push-rtmp-l11.tiktokcdn.com/game/',
    restrictionNote:
      'TikTok public Display API verifies identity only and does not expose LIVE eligibility or RTMP keys to external third-party apps without TikTok LIVE Partner approval.',
    setupSteps: [
      'Connect TikTok via official OAuth 2.0 (PKCE) to link your verified handle and avatar.',
      'Verify in the TikTok mobile app or LIVE Studio that your account meets TikTok LIVE requirements.',
      'If TikTok grants you an official RTMP/RTMPS Stream Key in LIVE Center, save it in the encrypted vault below.',
    ],
    recommendedConfig: {
      supportedResolutions: ['720p', '1080p'],
      recommendedResolution: '1080p',
      supportedFps: [30, 60],
      recommendedFps: 60,
      minBitrateMbps: 2,
      maxBitrateMbps: 8,
      recommendedBitrateMbps: 6,
      protocol: 'rtmps',
      notes: 'Vertical (9:16) or landscape 1080p 60 FPS with RTMPS stream key from TikTok LIVE.',
    },
  },
  kick: {
    id: 'kick',
    name: 'Kick',
    authMode: 'preset_guide',
    scopes: [],
    docsUrl: 'https://kick.com/creator-dashboard/settings/stream-key',
    creatorDashboardUrl: 'https://dashboard.kick.com/settings/stream-key',
    defaultRtmpUrl: 'rtmps://fa723fc1b171.global-contribute.live-video.net/app',
    restrictionNote:
      'Kick does not expose public third-party OAuth endpoints for automatic stream key extraction. Use Kick’s official Creator Dashboard RTMPS ingest credentials with AES-256-GCM vault storage.',
    setupSteps: [
      'Open Kick Creator Dashboard → Settings → Stream Key in your browser.',
      'Copy your Stream URL (RTMPS) and private Stream Key from Kick.',
      'Click Configure Kick Preset below to save both encrypted in your Exclusive Mirror vault.',
    ],
    recommendedConfig: {
      supportedResolutions: ['720p', '1080p'],
      recommendedResolution: '1080p',
      supportedFps: [30, 60],
      recommendedFps: 60,
      minBitrateMbps: 3,
      maxBitrateMbps: 8,
      recommendedBitrateMbps: 8,
      protocol: 'rtmps',
      notes: 'Kick IVS ingest recommends 1080p 60 FPS at 6–8 Mbps CBR H.264.',
    },
  },
  instagram: {
    id: 'instagram',
    name: 'Instagram Live',
    authMode: 'preset_guide',
    scopes: [],
    docsUrl: 'https://help.instagram.com/292478487812558',
    creatorDashboardUrl: 'https://www.instagram.com/',
    defaultRtmpUrl: 'rtmps://live-upload.instagram.com:443/rtmp/',
    restrictionNote:
      'Instagram Graph API does not issue Live Producer stream keys via OAuth. Generate your per-session Stream URL and Stream Key inside Instagram Live Producer on the web.',
    setupSteps: [
      'Sign in at instagram.com, click Create → Live video, and select your audience.',
      'Copy the single-session Stream URL and Stream Key shown by Instagram Live Producer.',
      'Save them with the Instagram Live Preset below, start Go LIVE in Exclusive Mirror, then click Go Live in Instagram.',
    ],
    recommendedConfig: {
      supportedResolutions: ['720p', '1080p'],
      recommendedResolution: '720p',
      supportedFps: [30, 60],
      recommendedFps: 30,
      minBitrateMbps: 2,
      maxBitrateMbps: 6,
      recommendedBitrateMbps: 4,
      protocol: 'rtmps',
      notes: 'Instagram Live Producer expects 720p/1080p RTMPS (9:16 portrait or 16:9).',
    },
  },
  custom: {
    id: 'custom',
    name: 'Custom RTMP / RTMPS',
    authMode: 'custom_rtmp',
    scopes: [],
    docsUrl: 'https://ffmpeg.org/ffmpeg-protocols.html#rtmp',
    creatorDashboardUrl: '',
    defaultRtmpUrl: 'rtmps://',
    restrictionNote:
      'Supports any compliant RTMP or RTMPS broadcast ingest endpoint, CDN relay, or self-hosted media server with AES-256-GCM encrypted key storage.',
    setupSteps: [
      'Enter your target server URL starting with rtmp:// or rtmps://.',
      'Paste your private stream key (stored encrypted on the server).',
      'Validate ingest health and click Go LIVE.',
    ],
    recommendedConfig: {
      supportedResolutions: ['720p', '1080p', '1440p', '2160p'],
      recommendedResolution: '1080p',
      supportedFps: [30, 60, 90, 120],
      recommendedFps: 60,
      minBitrateMbps: 2,
      maxBitrateMbps: 80,
      recommendedBitrateMbps: 8,
      protocol: 'rtmps',
      notes: 'Configurable up to 4K 120 FPS depending on destination capabilities.',
    },
  },
};

export async function refreshOAuthTokenIfNeeded(
  userId: string,
  account: StoredSocialAccountRecord
): Promise<{
  accessToken: string | null;
  refreshToken: string | null;
  expiresAt: number | null;
  refreshed: boolean;
  expiredReason: string | null;
}> {
  const currentAccess = decryptValueForUser(userId, account.accessTokenEnc);
  const currentRefresh = decryptValueForUser(userId, account.refreshTokenEnc);

  const needsRefresh = Boolean(
    !currentAccess || (account.expiresAt && account.expiresAt <= Date.now() + 60_000)
  );

  if (!needsRefresh && currentAccess) {
    return {
      accessToken: currentAccess,
      refreshToken: currentRefresh,
      expiresAt: account.expiresAt,
      refreshed: false,
      expiredReason: null,
    };
  }

  if (!currentRefresh) {
    return {
      accessToken: null,
      refreshToken: null,
      expiresAt: account.expiresAt,
      refreshed: false,
      expiredReason: 'OAuth access token expired and no refresh token is available. Reconnect this account.',
    };
  }

  const cfg = PLATFORM_CATALOG[account.platform];
  const clientId = cfg.envId ? process.env[cfg.envId] || '' : '';
  const clientSecret = cfg.envSecret ? process.env[cfg.envSecret] || '' : '';
  if (!cfg.tokenUrl || !clientId || !clientSecret) {
    return {
      accessToken: null,
      refreshToken: currentRefresh,
      expiresAt: account.expiresAt,
      refreshed: false,
      expiredReason: 'Platform OAuth client credentials are not configured to refresh this token.',
    };
  }

  try {
    const body = new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: currentRefresh,
    });
    if (account.platform === 'tiktok') {
      body.set('client_key', clientId);
      body.set('client_secret', clientSecret);
    } else {
      body.set('client_id', clientId);
      body.set('client_secret', clientSecret);
    }

    const resp = await fetch(cfg.tokenUrl, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body,
    });
    const data = (await resp.json()) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      error?: string;
      error_description?: string;
    };
    if (!resp.ok || !data.access_token) {
      return {
        accessToken: null,
        refreshToken: currentRefresh,
        expiresAt: account.expiresAt,
        refreshed: false,
        expiredReason:
          data.error_description || data.error || 'Token refresh failed. Please reconnect your account.',
      };
    }

    return {
      accessToken: data.access_token,
      refreshToken: data.refresh_token || currentRefresh,
      expiresAt: data.expires_in ? Date.now() + data.expires_in * 1000 : null,
      refreshed: true,
      expiredReason: null,
    };
  } catch (err) {
    return {
      accessToken: null,
      refreshToken: currentRefresh,
      expiresAt: account.expiresAt,
      refreshed: false,
      expiredReason: err instanceof Error ? err.message : 'Unable to reach OAuth token refresh endpoint.',
    };
  }
}

export async function probePlatformEligibility(params: {
  platform: OAuthPlatformId;
  accessToken: string;
  accountId: string;
  grantedScopes?: string[];
}): Promise<{
  eligibility: LiveEligibilityReport;
  discoveredIngestUrl?: string | null;
  discoveredStreamKey?: string | null;
  updatedProfile?: { displayName?: string; handle?: string; avatarUrl?: string | null };
}> {
  const checkedAt = new Date().toISOString();
  const cfg = PLATFORM_CATALOG[params.platform];
  const recommendedConfig = cfg.recommendedConfig;

  if (params.platform === 'google') {
    try {
      const uiRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
        headers: { Authorization: `Bearer ${params.accessToken}` },
      });
      if (uiRes.status === 401) {
        return {
          eligibility: {
            status: 'expired',
            liveEnabled: false,
            externalSoftwareAccess: false,
            rtmpAvailable: false,
            authorized: false,
            grantedScopes: [],
            missingScopes: cfg.scopes,
            restrictions: ['Google OAuth access token expired or revoked.'],
            reason: 'Google account authorization expired. Reconnect your Google account.',
            requiredAction: 'Click Reconnect Google to renew identity verification.',
            ingestUrl: null,
            hasDiscoveredKey: false,
            discoveredKeyLast4: null,
            checkedAt,
            recommendedConfig,
          },
        };
      }
      if (!uiRes.ok) {
        return {
          eligibility: {
            status: 'api_unavailable',
            liveEnabled: false,
            externalSoftwareAccess: false,
            rtmpAvailable: false,
            authorized: true,
            grantedScopes: params.grantedScopes || cfg.scopes,
            missingScopes: [],
            restrictions: [`Google UserInfo endpoint returned HTTP ${uiRes.status}.`],
            reason: 'Could not verify Google account profile right now.',
            requiredAction: 'Retry checking Google connection status shortly.',
            ingestUrl: null,
            hasDiscoveredKey: false,
            discoveredKeyLast4: null,
            checkedAt,
            recommendedConfig,
          },
        };
      }

      const info = (await uiRes.json()) as {
        sub?: string;
        name?: string;
        email?: string;
        picture?: string;
      };

      return {
        eligibility: {
          status: 'permission_required',
          liveEnabled: false,
          externalSoftwareAccess: false,
          rtmpAvailable: false,
          authorized: true,
          grantedScopes: params.grantedScopes || cfg.scopes,
          missingScopes: ['https://www.googleapis.com/auth/youtube'],
          restrictions: ['Google identity scopes (openid, profile, email) do not grant RTMP/YouTube LIVE broadcast access.'],
          reason:
            'Google account identity is verified independently. Streaming permissions and RTMP keys are managed separately via YouTube Live.',
          requiredAction: 'Use Connect YouTube to verify YouTube Live channel eligibility and RTMP streaming access.',
          ingestUrl: null,
          hasDiscoveredKey: false,
          discoveredKeyLast4: null,
          checkedAt,
          recommendedConfig,
        },
        updatedProfile: {
          displayName: info.name || info.email || 'Google Account',
          handle: info.email || undefined,
          avatarUrl: info.picture || null,
        },
      };
    } catch {
      return {
        eligibility: {
          status: 'api_unavailable',
          liveEnabled: false,
          externalSoftwareAccess: false,
          rtmpAvailable: false,
          authorized: true,
          grantedScopes: params.grantedScopes || cfg.scopes,
          missingScopes: [],
          restrictions: ['Network error contacting Google OAuth UserInfo API.'],
          reason: 'Could not reach Google UserInfo endpoint.',
          requiredAction: 'Check connectivity and retry.',
          ingestUrl: null,
          hasDiscoveredKey: false,
          discoveredKeyLast4: null,
          checkedAt,
          recommendedConfig,
        },
      };
    }
  }

  if (params.platform === 'youtube') {
    try {
      const chRes = await fetch(
        'https://www.googleapis.com/youtube/v3/channels?part=snippet,status&mine=true',
        { headers: { Authorization: `Bearer ${params.accessToken}` } }
      );
      if (chRes.status === 401) {
        return {
          eligibility: {
            status: 'expired',
            liveEnabled: null,
            externalSoftwareAccess: null,
            rtmpAvailable: null,
            authorized: false,
            grantedScopes: [],
            missingScopes: cfg.scopes,
            restrictions: ['Access token expired or revoked.'],
            reason: 'YouTube authorization expired. Reconnect your Google account.',
            requiredAction: 'Click Reconnect Account to renew YouTube permissions.',
            ingestUrl: cfg.defaultRtmpUrl,
            hasDiscoveredKey: false,
            discoveredKeyLast4: null,
            checkedAt,
            recommendedConfig,
          },
        };
      }
      if (!chRes.ok) {
        const errText = await chRes.text().catch(() => '');
        const apiDisabled = /accessNotConfigured|has not been used in project|is disabled/i.test(errText);
        return {
          eligibility: {
            status: chRes.status === 403 ? (apiDisabled ? 'api_unavailable' : 'permission_required') : 'api_unavailable',
            liveEnabled: null,
            externalSoftwareAccess: null,
            rtmpAvailable: null,
            authorized: chRes.status !== 401,
            grantedScopes: params.grantedScopes || cfg.scopes,
            missingScopes: chRes.status === 403 && !apiDisabled ? cfg.scopes : [],
            restrictions: [
              apiDisabled
                ? 'YouTube Data API v3 is not enabled yet on this Google Cloud project.'
                : `YouTube Channels API returned HTTP ${chRes.status}.`,
            ],
            reason: apiDisabled
              ? 'Google account signed in, but YouTube Data API v3 needs to be enabled in Google Cloud Console for this project.'
              : chRes.status === 403
                ? 'Required YouTube channel permissions were not granted during Google sign-in.'
                : 'YouTube API is temporarily unavailable.',
            requiredAction: apiDisabled
              ? 'Enable YouTube Data API v3 in Google Cloud Console, then click Refresh.'
              : chRes.status === 403
                ? 'Click Reconnect YouTube and grant YouTube channel permissions in Google Sign-In.'
                : 'Try checking eligibility again shortly.',
            ingestUrl: cfg.defaultRtmpUrl,
            hasDiscoveredKey: false,
            discoveredKeyLast4: null,
            checkedAt,
            recommendedConfig,
          },
        };
      }

      const chData = (await chRes.json()) as {
        items?: Array<{
          id?: string;
          snippet?: { title?: string; customUrl?: string; thumbnails?: { default?: { url?: string } } };
          status?: { longUploadsStatus?: string; isLinked?: boolean };
        }>;
      };
      const ch = chData.items?.[0];
      const updatedProfile = ch
        ? {
            displayName: ch.snippet?.title,
            handle: ch.snippet?.customUrl,
            avatarUrl: ch.snippet?.thumbnails?.default?.url || null,
          }
        : undefined;

      if (!ch) {
        return {
          eligibility: {
            status: 'not_eligible',
            liveEnabled: false,
            externalSoftwareAccess: false,
            rtmpAvailable: false,
            authorized: true,
            grantedScopes: params.grantedScopes || cfg.scopes,
            missingScopes: [],
            restrictions: ['No YouTube channel found for this Google account.'],
            reason: 'Create a YouTube channel in YouTube Studio before streaming live.',
            requiredAction: 'Open YouTube Studio to create and verify your channel.',
            ingestUrl: cfg.defaultRtmpUrl,
            hasDiscoveredKey: false,
            discoveredKeyLast4: null,
            checkedAt,
            recommendedConfig,
          },
          updatedProfile,
        };
      }

      const lsRes = await fetch(
        'https://www.googleapis.com/youtube/v3/liveStreams?part=cdn,status,snippet&mine=true&maxResults=5',
        { headers: { Authorization: `Bearer ${params.accessToken}` } }
      );
      if (lsRes.status === 403) {
        const errBody = await lsRes.text();
        const notEnabled = /liveStreamingNotEnabled|channelNotEnabled/i.test(errBody);
        return {
          eligibility: {
            status: notEnabled ? 'not_eligible' : 'permission_required',
            liveEnabled: notEnabled ? false : null,
            externalSoftwareAccess: notEnabled ? false : null,
            rtmpAvailable: notEnabled ? false : null,
            authorized: true,
            grantedScopes: params.grantedScopes || cfg.scopes,
            missingScopes: notEnabled ? [] : ['https://www.googleapis.com/auth/youtube'],
            restrictions: [
              notEnabled
                ? 'Live streaming is not enabled on this YouTube channel.'
                : 'YouTube liveStreams API denied access (missing scope or quota).',
            ],
            reason: notEnabled
              ? 'YouTube Studio reports live streaming is not enabled on this channel (24h phone verification required).'
              : 'Additional YouTube permission is required to read live stream ingest status.',
            requiredAction: notEnabled
              ? 'Visit YouTube Studio → Go Live to activate live streaming, then re-check.'
              : 'Reconnect YouTube and accept all live broadcast permissions.',
            ingestUrl: cfg.defaultRtmpUrl,
            hasDiscoveredKey: false,
            discoveredKeyLast4: null,
            checkedAt,
            recommendedConfig,
          },
          updatedProfile,
        };
      }

      if (!lsRes.ok) {
        return {
          eligibility: {
            status: 'api_unavailable',
            liveEnabled: null,
            externalSoftwareAccess: null,
            rtmpAvailable: null,
            authorized: true,
            grantedScopes: params.grantedScopes || cfg.scopes,
            missingScopes: [],
            restrictions: [`YouTube Live Streams API returned HTTP ${lsRes.status}.`],
            reason: 'Unable to verify YouTube Live stream ingest endpoints right now.',
            requiredAction: 'Click Check Eligibility again in a moment.',
            ingestUrl: cfg.defaultRtmpUrl,
            hasDiscoveredKey: false,
            discoveredKeyLast4: null,
            checkedAt,
            recommendedConfig,
          },
          updatedProfile,
        };
      }

      const lsData = (await lsRes.json()) as {
        items?: Array<{
          cdn?: {
            ingestionInfo?: {
              ingestionAddress?: string;
              streamName?: string;
            };
          };
        }>;
      };
      let firstIngest = lsData.items?.find((item) => item.cdn?.ingestionInfo?.streamName)
        ?.cdn?.ingestionInfo;

      // Auto-create a default RTMP ingest stream when the channel is eligible but has no saved stream key yet
      if (!firstIngest?.streamName) {
        try {
          const createRes = await fetch(
            'https://www.googleapis.com/youtube/v3/liveStreams?part=snippet,cdn,status',
            {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${params.accessToken}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                snippet: { title: 'Exclusive Mirror Live Stream' },
                cdn: {
                  frameRate: '60fps',
                  ingestionType: 'rtmp',
                  resolution: '1080p',
                },
              }),
            }
          );
          if (createRes.ok) {
            const created = (await createRes.json()) as {
              cdn?: { ingestionInfo?: { ingestionAddress?: string; streamName?: string } };
            };
            if (created.cdn?.ingestionInfo?.streamName) {
              firstIngest = created.cdn.ingestionInfo;
            }
          }
        } catch {
          // Optional auto-create best-effort only; falls back to studio note below
        }
      }

      const ingestUrl = firstIngest?.ingestionAddress || cfg.defaultRtmpUrl;
      const streamKey = firstIngest?.streamName || null;
      const keyLast4 = streamKey ? (streamKey.length >= 4 ? streamKey.slice(-4) : '••••') : null;

      return {
        eligibility: {
          status: 'eligible',
          liveEnabled: true,
          externalSoftwareAccess: true,
          rtmpAvailable: true,
          authorized: true,
          grantedScopes: params.grantedScopes || cfg.scopes,
          missingScopes: [],
          restrictions:
            ch.status?.longUploadsStatus && ch.status.longUploadsStatus !== 'allowed'
              ? [`Long uploads status: ${ch.status.longUploadsStatus}`]
              : [],
          reason: streamKey
            ? 'Channel is enabled for YouTube Live and official RTMPS ingest credentials were auto-synced without manual server URLs.'
            : 'Channel is authorized and enabled for YouTube Live external encoders.',
          requiredAction: streamKey
            ? null
            : 'Open YouTube Studio → Go Live once to finish initializing a stream key, then click Refresh.',
          ingestUrl,
          hasDiscoveredKey: Boolean(streamKey),
          discoveredKeyLast4: keyLast4,
          checkedAt,
          recommendedConfig,
        },
        discoveredIngestUrl: ingestUrl,
        discoveredStreamKey: streamKey,
        updatedProfile,
      };
    } catch {
      return {
        eligibility: {
          status: 'api_unavailable',
          liveEnabled: null,
          externalSoftwareAccess: null,
          rtmpAvailable: null,
          authorized: true,
          grantedScopes: params.grantedScopes || cfg.scopes,
          missingScopes: [],
          restrictions: ['Network error contacting YouTube Live API.'],
          reason: 'Could not reach YouTube Data API v3.',
          requiredAction: 'Check server connectivity and click Check Eligibility.',
          ingestUrl: cfg.defaultRtmpUrl,
          hasDiscoveredKey: false,
          discoveredKeyLast4: null,
          checkedAt,
          recommendedConfig,
        },
      };
    }
  }

  if (params.platform === 'twitch') {
    const clientId = process.env['TWITCH_CLIENT_ID'] || '';
    try {
      const valRes = await fetch('https://id.twitch.tv/oauth2/validate', {
        headers: { Authorization: `OAuth ${params.accessToken}` },
      });
      if (valRes.status === 401) {
        return {
          eligibility: {
            status: 'expired',
            liveEnabled: null,
            externalSoftwareAccess: null,
            rtmpAvailable: null,
            authorized: false,
            grantedScopes: [],
            missingScopes: cfg.scopes,
            restrictions: ['Twitch OAuth session expired.'],
            reason: 'Twitch token is no longer valid.',
            requiredAction: 'Click Reconnect to re-authorize Twitch.',
            ingestUrl: cfg.defaultRtmpUrl,
            hasDiscoveredKey: false,
            discoveredKeyLast4: null,
            checkedAt,
            recommendedConfig,
          },
        };
      }
      const valJson = valRes.ok
        ? ((await valRes.json()) as { scopes?: string[]; user_id?: string; login?: string })
        : {};
      const granted = Array.isArray(valJson.scopes) ? valJson.scopes : params.grantedScopes || [];
      const missing = ['channel:read:stream_key', 'channel:manage:broadcast'].filter(
        (s) => !granted.includes(s)
      );

      if (missing.length > 0) {
        return {
          eligibility: {
            status: 'permission_required',
            liveEnabled: null,
            externalSoftwareAccess: null,
            rtmpAvailable: false,
            authorized: true,
            grantedScopes: granted,
            missingScopes: missing,
            restrictions: [`Missing Twitch scopes: ${missing.join(', ')}`],
            reason: 'Twitch account is connected, but stream key and broadcast permissions were not granted.',
            requiredAction: 'Click Reconnect to grant channel:read:stream_key and broadcast permissions.',
            ingestUrl: cfg.defaultRtmpUrl,
            hasDiscoveredKey: false,
            discoveredKeyLast4: null,
            checkedAt,
            recommendedConfig,
          },
        };
      }

      const keyRes = await fetch(
        `https://api.twitch.tv/helix/streams/key?broadcaster_id=${encodeURIComponent(params.accountId)}`,
        {
          headers: {
            Authorization: `Bearer ${params.accessToken}`,
            'Client-Id': clientId,
          },
        }
      );

      if (keyRes.status === 401 || keyRes.status === 403) {
        return {
          eligibility: {
            status: 'not_eligible',
            liveEnabled: false,
            externalSoftwareAccess: false,
            rtmpAvailable: false,
            authorized: true,
            grantedScopes: granted,
            missingScopes: [],
            restrictions: ['Twitch denied stream key access (2FA may be required on your Twitch account).'],
            reason: 'Twitch requires Two-Factor Authentication before issuing an external RTMP stream key.',
            requiredAction: 'Enable 2FA in Twitch Security Settings, then click Check Eligibility.',
            ingestUrl: cfg.defaultRtmpUrl,
            hasDiscoveredKey: false,
            discoveredKeyLast4: null,
            checkedAt,
            recommendedConfig,
          },
        };
      }

      if (!keyRes.ok) {
        return {
          eligibility: {
            status: 'api_unavailable',
            liveEnabled: null,
            externalSoftwareAccess: null,
            rtmpAvailable: null,
            authorized: true,
            grantedScopes: granted,
            missingScopes: [],
            restrictions: [`Twitch Helix returned HTTP ${keyRes.status}.`],
            reason: 'Twitch Helix stream key endpoint is temporarily unavailable.',
            requiredAction: 'Retry Check Eligibility shortly.',
            ingestUrl: cfg.defaultRtmpUrl,
            hasDiscoveredKey: false,
            discoveredKeyLast4: null,
            checkedAt,
            recommendedConfig,
          },
        };
      }

      const keyData = (await keyRes.json()) as { data?: Array<{ stream_key?: string }> };
      const streamKey = keyData.data?.[0]?.stream_key || null;
      const keyLast4 = streamKey ? (streamKey.length >= 4 ? streamKey.slice(-4) : '••••') : null;

      return {
        eligibility: {
          status: streamKey ? 'eligible' : 'manual_verification',
          liveEnabled: Boolean(streamKey),
          externalSoftwareAccess: Boolean(streamKey),
          rtmpAvailable: Boolean(streamKey),
          authorized: true,
          grantedScopes: granted,
          missingScopes: [],
          restrictions: [],
          reason: streamKey
            ? 'Twitch broadcaster permissions verified and official RTMP stream key synced into your encrypted vault.'
            : 'Twitch channel authorized, but no stream key was returned by Helix.',
          requiredAction: streamKey ? null : 'Verify stream key inside Twitch Creator Dashboard.',
          ingestUrl: cfg.defaultRtmpUrl,
          hasDiscoveredKey: Boolean(streamKey),
          discoveredKeyLast4: keyLast4,
          checkedAt,
          recommendedConfig,
        },
        discoveredIngestUrl: cfg.defaultRtmpUrl,
        discoveredStreamKey: streamKey,
      };
    } catch {
      return {
        eligibility: {
          status: 'api_unavailable',
          liveEnabled: null,
          externalSoftwareAccess: null,
          rtmpAvailable: null,
          authorized: true,
          grantedScopes: params.grantedScopes || [],
          missingScopes: [],
          restrictions: ['Network error contacting Twitch Helix API.'],
          reason: 'Could not reach Twitch API endpoints.',
          requiredAction: 'Try Check Eligibility again.',
          ingestUrl: cfg.defaultRtmpUrl,
          hasDiscoveredKey: false,
          discoveredKeyLast4: null,
          checkedAt,
          recommendedConfig,
        },
      };
    }
  }

  if (params.platform === 'facebook') {
    try {
      const permRes = await fetch(
        'https://graph.facebook.com/v20.0/me/permissions',
        { headers: { Authorization: `Bearer ${params.accessToken}` } }
      );
      if (permRes.status === 401) {
        return {
          eligibility: {
            status: 'expired',
            liveEnabled: null,
            externalSoftwareAccess: null,
            rtmpAvailable: null,
            authorized: false,
            grantedScopes: [],
            missingScopes: cfg.scopes,
            restrictions: ['Meta access token expired.'],
            reason: 'Facebook session expired. Reconnect your Meta account.',
            requiredAction: 'Click Reconnect to authorize Facebook Live.',
            ingestUrl: cfg.defaultRtmpUrl,
            hasDiscoveredKey: false,
            discoveredKeyLast4: null,
            checkedAt,
            recommendedConfig,
          },
        };
      }
      if (!permRes.ok) {
        return {
          eligibility: {
            status: 'api_unavailable',
            liveEnabled: null,
            externalSoftwareAccess: null,
            rtmpAvailable: null,
            authorized: true,
            grantedScopes: [],
            missingScopes: [],
            restrictions: [`Meta Graph returned HTTP ${permRes.status}.`],
            reason: 'Facebook Graph API did not return permission metadata.',
            requiredAction: 'Verify Facebook App credentials and retry.',
            ingestUrl: cfg.defaultRtmpUrl,
            hasDiscoveredKey: false,
            discoveredKeyLast4: null,
            checkedAt,
            recommendedConfig,
          },
        };
      }

      const permJson = (await permRes.json()) as {
        data?: Array<{ permission: string; status: string }>;
      };
      const granted = (permJson.data || [])
        .filter((p) => p.status === 'granted')
        .map((p) => p.permission);
      const missing = ['publish_video', 'pages_show_list'].filter((s) => !granted.includes(s));

      if (missing.length > 0) {
        return {
          eligibility: {
            status: 'permission_required',
            liveEnabled: null,
            externalSoftwareAccess: null,
            rtmpAvailable: false,
            authorized: true,
            grantedScopes: granted,
            missingScopes: missing,
            restrictions: [`Missing Meta Graph permissions: ${missing.join(', ')}`],
            reason: 'Facebook Live requires publish_video and Page permissions approved via Meta App Review.',
            requiredAction: 'Grant permissions on reconnect or use Facebook Live Producer RTMPS credentials below.',
            ingestUrl: cfg.defaultRtmpUrl,
            hasDiscoveredKey: false,
            discoveredKeyLast4: null,
            checkedAt,
            recommendedConfig,
          },
        };
      }

      const liveRes = await fetch(
        'https://graph.facebook.com/v20.0/me/live_videos?fields=id,status,secure_stream_url&limit=1',
        { headers: { Authorization: `Bearer ${params.accessToken}` } }
      );
      if (liveRes.status === 403 || liveRes.status === 400) {
        return {
          eligibility: {
            status: 'manual_verification',
            liveEnabled: null,
            externalSoftwareAccess: true,
            rtmpAvailable: true,
            authorized: true,
            grantedScopes: granted,
            missingScopes: [],
            restrictions: ['Personal timeline or Page live_videos access could not be confirmed automatically.'],
            reason: 'Permissions granted, but Facebook requires Page selection or Live Producer confirmation.',
            requiredAction: 'Open Facebook Live Producer or select an eligible Facebook Page.',
            ingestUrl: cfg.defaultRtmpUrl,
            hasDiscoveredKey: false,
            discoveredKeyLast4: null,
            checkedAt,
            recommendedConfig,
          },
        };
      }

      return {
        eligibility: {
          status: liveRes.ok ? 'eligible' : 'manual_verification',
          liveEnabled: liveRes.ok ? true : null,
          externalSoftwareAccess: true,
          rtmpAvailable: true,
          authorized: true,
          grantedScopes: granted,
          missingScopes: [],
          restrictions: [],
          reason: liveRes.ok
            ? 'Facebook Live permissions and live_videos API access verified via Meta Graph API.'
            : 'Facebook Graph API did not return full live capabilities.',
          requiredAction: liveRes.ok ? null : 'Verify target Facebook Page in Live Producer.',
          ingestUrl: cfg.defaultRtmpUrl,
          hasDiscoveredKey: false,
          discoveredKeyLast4: null,
          checkedAt,
          recommendedConfig,
        },
      };
    } catch {
      return {
        eligibility: {
          status: 'api_unavailable',
          liveEnabled: null,
          externalSoftwareAccess: null,
          rtmpAvailable: null,
          authorized: true,
          grantedScopes: params.grantedScopes || [],
          missingScopes: [],
          restrictions: ['Network error contacting Meta Graph API.'],
          reason: 'Could not reach Meta Graph API.',
          requiredAction: 'Check connection and click Check Eligibility.',
          ingestUrl: cfg.defaultRtmpUrl,
          hasDiscoveredKey: false,
          discoveredKeyLast4: null,
          checkedAt,
          recommendedConfig,
        },
      };
    }
  }

  // TikTok LIVE: public Display API cannot determine LIVE eligibility or issue RTMP stream keys
  try {
    const ttRes = await fetch(
      'https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name,avatar_url',
      { headers: { Authorization: `Bearer ${params.accessToken}` } }
    );
    if (ttRes.status === 401) {
      return {
        eligibility: {
          status: 'expired',
          liveEnabled: null,
          externalSoftwareAccess: null,
          rtmpAvailable: null,
          authorized: false,
          grantedScopes: [],
          missingScopes: cfg.scopes,
          restrictions: ['TikTok OAuth session expired.'],
          reason: 'TikTok token expired or revoked.',
          requiredAction: 'Click Reconnect to authorize TikTok again.',
          ingestUrl: cfg.defaultRtmpUrl,
          hasDiscoveredKey: false,
          discoveredKeyLast4: null,
          checkedAt,
          recommendedConfig,
        },
      };
    }
    if (!ttRes.ok) {
      return {
        eligibility: {
          status: 'api_unavailable',
          liveEnabled: null,
          externalSoftwareAccess: null,
          rtmpAvailable: null,
          authorized: true,
          grantedScopes: params.grantedScopes || cfg.scopes,
          missingScopes: [],
          restrictions: [`TikTok Display API returned HTTP ${ttRes.status}.`],
          reason: 'TikTok Open API is temporarily unavailable.',
          requiredAction: 'Retry Check Eligibility later.',
          ingestUrl: cfg.defaultRtmpUrl,
          hasDiscoveredKey: false,
          discoveredKeyLast4: null,
          checkedAt,
          recommendedConfig,
        },
      };
    }

    const ttJson = (await ttRes.json()) as {
      data?: { user?: { display_name?: string; avatar_url?: string } };
    };
    const user = ttJson.data?.user;
    return {
      eligibility: {
        status: 'manual_verification',
        liveEnabled: null,
        externalSoftwareAccess: null,
        rtmpAvailable: null,
        authorized: true,
        grantedScopes: params.grantedScopes || cfg.scopes,
        missingScopes: [],
        restrictions: [
          'TikTok Display API (user.info.basic) does not expose LIVE eligibility or RTMP ingest keys publicly.',
        ],
        reason:
          'Account identity is verified via official TikTok OAuth, but TikTok restricts LIVE eligibility and RTMP keys to approved TikTok LIVE Studio partners.',
        requiredAction:
          'Confirm LIVE access in your TikTok app / LIVE Center. If you have an approved TikTok RTMPS Stream Key, add it below.',
        ingestUrl: cfg.defaultRtmpUrl,
        hasDiscoveredKey: false,
        discoveredKeyLast4: null,
        checkedAt,
        recommendedConfig,
      },
      updatedProfile: user
        ? {
            displayName: user.display_name,
            handle: user.display_name ? `@${user.display_name.toLowerCase().replace(/\s+/g, '')}` : undefined,
            avatarUrl: user.avatar_url || null,
          }
        : undefined,
    };
  } catch {
    return {
      eligibility: {
        status: 'api_unavailable',
        liveEnabled: null,
        externalSoftwareAccess: null,
        rtmpAvailable: null,
        authorized: true,
        grantedScopes: params.grantedScopes || cfg.scopes,
        missingScopes: [],
        restrictions: ['Network error reaching TikTok Open API.'],
        reason: 'Could not reach TikTok Open API.',
        requiredAction: 'Try Check Eligibility again.',
        ingestUrl: cfg.defaultRtmpUrl,
        hasDiscoveredKey: false,
        discoveredKeyLast4: null,
        checkedAt,
        recommendedConfig,
      },
    };
  }
}
