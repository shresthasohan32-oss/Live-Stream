import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  KeyRound,
  Link2,
  MonitorPlay,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sliders,
  Sparkles,
  Trash2,
  Unlink,
} from 'lucide-react';
import type {
  AuthUser,
  ConnectedSocialAccount,
  EligibilityStatus,
  LivePlatformId,
  LiveProviderInfo,
  LiveStreamConfig,
  OAuthPlatformId,
  PlanDefinition,
  RtmpDestinationSummary,
} from '../../types';
import {
  DestinationHealthTag,
  EligibilityStatusTag,
  PlatformLogo,
} from './PlatformBrandKit';
import { youtubeGoogleSignIn } from '../../services/googleAuth';

interface LiveAccountsTabProps {
  providers: LiveProviderInfo[];
  callbackUrl: string;
  accounts: ConnectedSocialAccount[];
  destinations: RtmpDestinationSummary[];
  authUser?: AuthUser | null;
  studioLinkedPlatforms: LivePlatformId[];
  effectivePlan?: PlanDefinition | null;
  onAccountsChanged: () => Promise<void> | void;
  onDestinationsChanged: () => Promise<void> | void;
  onApplyPlatformConfig: (platformId: LivePlatformId) => void;
  onOpenStudioStage: (platformId: LivePlatformId, aspect: '16:9' | '9:16') => void;
  onToggleStudioCompanion: (platformId: LivePlatformId, linked: boolean) => void;
  onUserSynced?: (user: AuthUser) => void;
  onRefreshUser?: () => Promise<void> | void;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
  authFetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
}

const CAP_RESOLUTION_ORDER: Record<LiveStreamConfig['resolution'], number> = {
  '720p': 1,
  '1080p': 2,
  '1440p': 3,
  '2160p': 4,
};

function clampResolutionToPlan(
  target: LiveStreamConfig['resolution'],
  plan?: PlanDefinition | null
): LiveStreamConfig['resolution'] {
  if (!plan) return target;
  const maxRes = plan.entitlements.maxResolution;
  return CAP_RESOLUTION_ORDER[target] > CAP_RESOLUTION_ORDER[maxRes] ? maxRes : target;
}

const CONNECT_LABEL_BY_PLATFORM: Record<OAuthPlatformId, string> = {
  google: 'Google',
  youtube: 'YouTube',
  tiktok: 'TikTok',
  twitch: 'Twitch',
  facebook: 'Facebook',
};

export const LiveAccountsTab: React.FC<LiveAccountsTabProps> = ({
  providers,
  callbackUrl,
  accounts,
  destinations,
  authUser,
  studioLinkedPlatforms,
  effectivePlan,
  onAccountsChanged,
  onDestinationsChanged,
  onApplyPlatformConfig,
  onOpenStudioStage,
  onToggleStudioCompanion,
  onUserSynced,
  onRefreshUser,
  onNotify,
  authFetch,
}) => {
  const [connectingPlatform, setConnectingPlatform] = useState<OAuthPlatformId | null>(null);
  const [checkingMap, setCheckingMap] = useState<Record<string, boolean>>({});
  const [platformNotices, setPlatformNotices] = useState<
    Record<string, { tone: 'error' | 'info'; message: string }>
  >({});
  const [validatingVault, setValidatingVault] = useState(false);
  const [expandedGuide, setExpandedGuide] = useState<Record<string, boolean>>({});
  const [companionOpen, setCompanionOpen] = useState<Record<string, boolean>>({});
  const [quickKeyOpen, setQuickKeyOpen] = useState<Record<string, boolean>>({});
  const [quickKeyValues, setQuickKeyValues] = useState<Record<string, string>>({});
  const [quickKeySaving, setQuickKeySaving] = useState<Record<string, boolean>>({});
  const popupRef = useRef<Window | null>(null);
  const pollTimerRef = useRef<number | null>(null);
  const vaultFormRef = useRef<HTMLFormElement | null>(null);

  // Encrypted RTMP / RTMPS vault form state
  const [platformName, setPlatformName] = useState('');
  const [platformType, setPlatformType] = useState<LivePlatformId>('custom');
  const [serverUrl, setServerUrl] = useState('rtmps://');
  const [streamKey, setStreamKey] = useState('');
  const [rtmpRes, setRtmpRes] = useState<'720p' | '1080p' | '1440p' | '2160p'>('1080p');
  const [rtmpFps, setRtmpFps] = useState<30 | 60 | 90 | 120>(60);
  const [rtmpBitrate, setRtmpBitrate] = useState(6);
  const [savingRtmp, setSavingRtmp] = useState(false);

  const stopPolling = () => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  };

  useEffect(() => {
    const handleMessage = async (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (!popupRef.current || event.source !== popupRef.current) return;
      if (event.data?.type === 'OAUTH_AUTH_SUCCESS') {
        const connectedPlatform = event.data.platform as OAuthPlatformId | undefined;
        stopPolling();
        popupRef.current = null;
        setConnectingPlatform(null);
        if (connectedPlatform) {
          setPlatformNotices((prev) => {
            const next = { ...prev };
            delete next[connectedPlatform];
            return next;
          });
          setCheckingMap((prev) => ({ ...prev, [connectedPlatform]: true }));
        }
        await onAccountsChanged();
        await onDestinationsChanged();
        await onRefreshUser?.();
        if (connectedPlatform) {
          setCheckingMap((prev) => ({ ...prev, [connectedPlatform]: false }));
        }
        const label = connectedPlatform ? CONNECT_LABEL_BY_PLATFORM[connectedPlatform] || connectedPlatform : 'account';
        onNotify(
          connectedPlatform === 'google'
            ? 'Connected Google account and verified identity.'
            : `Connected ${label} account and checked live permissions.`,
          'success'
        );
      } else if (event.data?.type === 'OAUTH_AUTH_ERROR') {
        const failedPlatform = (event.data.platform as OAuthPlatformId | undefined) || connectingPlatform;
        stopPolling();
        popupRef.current = null;
        setConnectingPlatform(null);
        const msg = event.data.error || 'OAuth authentication failed.';
        if (failedPlatform) {
          setPlatformNotices((prev) => ({
            ...prev,
            [failedPlatform]: { tone: 'error', message: msg },
          }));
        } else {
          onNotify(msg, 'error');
        }
      }
    };
    window.addEventListener('message', handleMessage);
    return () => {
      window.removeEventListener('message', handleMessage);
      stopPolling();
    };
  }, [connectingPlatform, onAccountsChanged, onDestinationsChanged, onNotify]);

  const handleOAuthConnect = async (provider: LiveProviderInfo) => {
    const platform = provider.id as OAuthPlatformId;
    setPlatformNotices((prev) => {
      const next = { ...prev };
      delete next[platform];
      return next;
    });

    if (platform === 'youtube' && provider.authStrategy === 'firebase_google') {
      setConnectingPlatform(platform);
      try {
        const ytAuth = await youtubeGoogleSignIn();
        setCheckingMap((prev) => ({ ...prev, youtube: true }));
        const res = await authFetch('/api/live/youtube/firebase-connect', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ accessToken: ytAuth.accessToken }),
        });
        const data = (await res.json()) as {
          ok?: boolean;
          error?: string;
          user?: AuthUser;
          account?: ConnectedSocialAccount;
        };
        if (!res.ok || !data.ok) {
          setPlatformNotices((prev) => ({
            ...prev,
            youtube: {
              tone: 'error',
              message: data.error || 'Could not verify your YouTube channel via Google Sign-In.',
            },
          }));
          return;
        }
        if (data.user) {
          onUserSynced?.(data.user);
        } else {
          await onRefreshUser?.();
        }
        await onAccountsChanged();
        await onDestinationsChanged();
        const elig = data.account?.eligibility;
        if (elig?.status === 'eligible') {
          onNotify(
            `Signed in with Google and detected YouTube channel "${data.account?.displayName || 'YouTube'}". Profile picture synced.`,
            'success'
          );
        } else {
          onNotify(
            `Signed in with Google (${data.account?.displayName || 'YouTube'}). Profile picture synced across Exclusive Mirror.`,
            'info'
          );
        }
      } catch (err) {
        const message =
          err instanceof Error && err.message
            ? err.message
            : 'Google sign-in was cancelled or popups were blocked.';
        setPlatformNotices((prev) => ({
          ...prev,
          youtube: { tone: 'error', message },
        }));
      } finally {
        setConnectingPlatform(null);
        setCheckingMap((prev) => ({ ...prev, youtube: false }));
      }
      return;
    }

    if (!provider.configured) {
      setCompanionOpen((prev) => ({ ...prev, [platform]: true }));
      return;
    }

    setConnectingPlatform(platform);
    try {
      const res = await authFetch(`/api/live/oauth/url?platform=${encodeURIComponent(platform)}`);
      const data = (await res.json()) as { url?: string; error?: string; code?: string };
      if (!res.ok || !data.url) {
        setConnectingPlatform(null);
        if (data.code === 'PROVIDER_NOT_CONFIGURED') {
          setCompanionOpen((prev) => ({ ...prev, [platform]: true }));
          return;
        }
        setPlatformNotices((prev) => ({
          ...prev,
          [platform]: {
            tone: 'error',
            message:
              data.error ||
              `${CONNECT_LABEL_BY_PLATFORM[platform] || platform} OAuth is not configured on this server.`,
          },
        }));
        return;
      }

      const popup = window.open(data.url, 'oauth_popup', 'width=600,height=720');
      if (!popup) {
        setConnectingPlatform(null);
        setPlatformNotices((prev) => ({
          ...prev,
          [platform]: {
            tone: 'error',
            message: 'Please allow popups for this site to complete OAuth sign-in.',
          },
        }));
        return;
      }

      popupRef.current = popup;
      stopPolling();
      pollTimerRef.current = window.setInterval(async () => {
        if (!popup.closed) return;
        stopPolling();
        popupRef.current = null;
        setConnectingPlatform(null);
        await onAccountsChanged();
        await onDestinationsChanged();
      }, 500);
    } catch (err) {
      setConnectingPlatform(null);
      setPlatformNotices((prev) => ({
        ...prev,
        [platform]: {
          tone: 'error',
          message: err instanceof Error ? err.message : 'Unable to start OAuth flow.',
        },
      }));
    }
  };

  const handleCheckEligibility = async (platform?: OAuthPlatformId, accountId?: string) => {
    const key = platform || 'all';
    setCheckingMap((prev) => ({ ...prev, [key]: true }));
    try {
      const res = await authFetch('/api/live/accounts/check-eligibility', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ platform, accountId }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || 'Could not probe platform eligibility.');
      }
      await onAccountsChanged();
      await onDestinationsChanged();
      onNotify('Live streaming eligibility refreshed from platform APIs.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Eligibility check failed.', 'error');
    } finally {
      setCheckingMap((prev) => ({ ...prev, [key]: false }));
    }
  };

  const handleDisconnect = async (platform: OAuthPlatformId, accountId: string) => {
    try {
      const res = await authFetch('/api/live/accounts/disconnect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ platform, accountId }),
      });
      if (!res.ok) {
        const d = await res.json();
        throw new Error(d.error || 'Disconnect failed');
      }
      await onAccountsChanged();
      await onDestinationsChanged();
      onNotify(`Disconnected ${platform} account from your encrypted vault.`, 'info');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to disconnect account.', 'error');
    }
  };

  const handlePrefillPreset = (provider: LiveProviderInfo) => {
    setPlatformName(provider.id === 'custom' ? 'Custom Broadcast Relay' : provider.name);
    setPlatformType(provider.id);
    setServerUrl(provider.defaultRtmpUrl || 'rtmps://');
    setRtmpRes(clampResolutionToPlan(provider.recommendedConfig.recommendedResolution, effectivePlan));
    setRtmpFps(provider.recommendedConfig.recommendedFps);
    setRtmpBitrate(provider.recommendedConfig.recommendedBitrateMbps);
    vaultFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    onNotify(`Loaded ${provider.name} preset into Encrypted RTMP Vault.`, 'info');
  };

  const handleAddRtmp = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingRtmp(true);
    try {
      const res = await authFetch('/api/live/destinations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          platformName: platformName.trim(),
          platformType,
          serverUrl: serverUrl.trim(),
          streamKey: streamKey.trim(),
          resolution: clampResolutionToPlan(rtmpRes, effectivePlan),
          fps: rtmpFps,
          bitrateMbps: rtmpBitrate,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        onNotify(data.error || 'Could not save destination.', 'error');
        return;
      }
      setPlatformName('');
      setStreamKey('');
      await onDestinationsChanged();
      onNotify(`Saved ${data.destination.platformName} encrypted in your user vault.`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Network error.', 'error');
    } finally {
      setSavingRtmp(false);
    }
  };

  const handleValidateVaultHealth = async () => {
    if (destinations.length === 0) return;
    setValidatingVault(true);
    try {
      const res = await authFetch('/api/live/destinations/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      if (!res.ok) throw new Error('Health validation failed');
      await onDestinationsChanged();
      onNotify('Validated RTMP/RTMPS ingest connectivity across saved destinations.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not validate destinations.', 'error');
    } finally {
      setValidatingVault(false);
    }
  };

  const handleQuickSaveKey = async (provider: LiveProviderInfo) => {
    const keyVal = (quickKeyValues[provider.id] || '').trim();
    if (keyVal.length < 4) {
      setPlatformNotices((prev) => ({
        ...prev,
        [provider.id]: { tone: 'error', message: 'Paste a valid stream key (at least 4 characters).' },
      }));
      return;
    }
    setQuickKeySaving((prev) => ({ ...prev, [provider.id]: true }));
    try {
      const res = await authFetch('/api/live/destinations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          platformName: provider.name,
          platformType: provider.id,
          serverUrl: provider.defaultRtmpUrl || 'rtmps://',
          streamKey: keyVal,
          resolution: clampResolutionToPlan(provider.recommendedConfig.recommendedResolution, effectivePlan),
          fps: provider.recommendedConfig.recommendedFps,
          bitrateMbps: provider.recommendedConfig.recommendedBitrateMbps,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setPlatformNotices((prev) => ({
          ...prev,
          [provider.id]: { tone: 'error', message: data.error || 'Could not save stream key.' },
        }));
        return;
      }
      setQuickKeyValues((prev) => ({ ...prev, [provider.id]: '' }));
      setQuickKeyOpen((prev) => ({ ...prev, [provider.id]: false }));
      setPlatformNotices((prev) => {
        const next = { ...prev };
        delete next[provider.id];
        return next;
      });
      await onDestinationsChanged();
      onNotify(`${provider.name} stream key encrypted and saved — ready to Go LIVE.`, 'success');
    } catch (err) {
      setPlatformNotices((prev) => ({
        ...prev,
        [provider.id]: {
          tone: 'error',
          message: err instanceof Error ? err.message : 'Unable to save stream key.',
        },
      }));
    } finally {
      setQuickKeySaving((prev) => ({ ...prev, [provider.id]: false }));
    }
  };

  const handleDeleteDestination = async (id: string) => {
    try {
      const res = await authFetch(`/api/live/destinations/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      if (!res.ok) throw new Error('Delete failed');
      await onDestinationsChanged();
      onNotify('Removed destination from encrypted vault.', 'info');
    } catch {
      onNotify('Could not remove destination.', 'error');
    }
  };

  const effectiveCallback =
    typeof window !== 'undefined' ? `${window.location.origin}/auth/callback` : callbackUrl;

  const getNonOAuthEligibilityStatus = (
    provider: LiveProviderInfo,
    savedDests: RtmpDestinationSummary[]
  ): EligibilityStatus => {
    if (provider.id === 'kick' || provider.id === 'instagram') {
      return savedDests.length > 0 && savedDests.some((d) => d.healthStatus === 'healthy')
        ? 'manual_verification'
        : 'manual_verification';
    }
    return savedDests.some((d) => d.healthStatus === 'healthy')
      ? 'eligible'
      : 'manual_verification';
  };

  const defaultCreatorAvatar =
    authUser?.avatarUrl ||
    accounts.find((a) => Boolean(a.avatarUrl))?.avatarUrl ||
    null;

  return (
    <div className="space-y-6">
      {/* Synced Creator Identity & Studio Overview Banner */}
      <div className="rounded-xl bg-[#081322] p-5 panel-border flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3.5 min-w-0">
          {defaultCreatorAvatar ? (
            <img
              src={defaultCreatorAvatar}
              alt={authUser?.displayName || 'Creator'}
              referrerPolicy="no-referrer"
              className="h-11 w-11 rounded-full object-cover border border-white/15 shrink-0"
            />
          ) : (
            <div className="h-11 w-11 rounded-full bg-[#112540] border border-white/10 flex items-center justify-center shrink-0">
              <ShieldCheck className="h-5 w-5 text-[#4ADE80]" />
            </div>
          )}
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-white truncate">
              {authUser?.displayName
                ? `${authUser.displayName} · Social & Studio Hub`
                : 'Social Accounts & Studio Capture Hub'}
            </h2>
            <p className="mt-0.5 text-xs text-[#94A3B8] max-w-2xl">
              {defaultCreatorAvatar
                ? 'Your Google profile picture is synced as your default creator avatar across Exclusive Mirror, Public Watch, and Studio Overlays.'
                : 'Sign in with Google on YouTube Live to sync your creator avatar and auto-configure broadcasting, or link TikTok / Twitch / Instagram via Zero-Key Studio Stage.'}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {providers.find((p) => p.id === 'youtube' && p.authStrategy === 'firebase_google') &&
            !accounts.some((a) => a.platform === 'youtube') && (
              <button
                type="button"
                disabled={connectingPlatform === 'youtube'}
                onClick={() => {
                  const yt = providers.find((p) => p.id === 'youtube');
                  if (yt) handleOAuthConnect(yt);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0EA5E9] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#0284C7] disabled:opacity-60 whitespace-nowrap"
              >
                <Link2 className="h-3.5 w-3.5" />
                {connectingPlatform === 'youtube'
                  ? 'Signing in...'
                  : 'Sign in with Google (YouTube)'}
              </button>
            )}
          {accounts.length > 0 && (
            <button
              type="button"
              disabled={Boolean(checkingMap.all)}
              onClick={() => handleCheckEligibility()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#112540] px-3 py-2 text-xs font-medium text-white panel-border hover:bg-[#1E2940] disabled:opacity-60 whitespace-nowrap"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${checkingMap.all ? 'animate-spin' : ''}`} />
              {checkingMap.all ? 'Checking...' : 'Refresh Eligibility'}
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              navigator.clipboard
                ?.writeText(effectiveCallback)
                .then(() => onNotify('Copied OAuth callback URL for developer Secrets setup.', 'info'));
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#060F1E] px-3 py-2 text-xs text-[#94A3B8] hover:text-white panel-border whitespace-nowrap"
            title={`Copy OAuth Callback URL (${effectiveCallback})`}
          >
            <Copy className="h-3.5 w-3.5" />
            OAuth Callback
          </button>
        </div>
      </div>

      {/* Universal Platform Management Grid (Independent OAuth & Studio Companion) */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {providers.map((provider) => {
          const connectedList = accounts.filter((a) => a.platform === provider.id);
          const matchingDests = destinations.filter((d) => d.platformType === provider.id);
          const isOAuthBusy = connectingPlatform === provider.id;
          const isChecking = Boolean(checkingMap[provider.id] || checkingMap.all);
          const primaryAccount = connectedList[0];
          const isGoogleIdentity = provider.id === 'google';
          const isStudioLinked = studioLinkedPlatforms.includes(provider.id);
          const preferredAspect: '16:9' | '9:16' =
            provider.id === 'tiktok' || provider.id === 'instagram' ? '9:16' : '16:9';
          const shortLabel =
            provider.oauthSupported && provider.id in CONNECT_LABEL_BY_PLATFORM
              ? CONNECT_LABEL_BY_PLATFORM[provider.id as OAuthPlatformId]
              : provider.name;
          const scopedNotice = platformNotices[provider.id];

          const displayEligibilityStatus: EligibilityStatus = isChecking
            ? 'checking'
            : primaryAccount
              ? primaryAccount.status === 'expired'
                ? 'expired'
                : primaryAccount.eligibility?.status || 'manual_verification'
              : provider.oauthSupported
                ? provider.configured
                  ? 'permission_required'
                  : 'api_unavailable'
                : getNonOAuthEligibilityStatus(provider, matchingDests);

          const connectionStateLabel = primaryAccount
            ? primaryAccount.status === 'expired'
              ? 'Connection Expired'
              : 'Connected'
            : isStudioLinked
              ? 'Studio Linked'
              : matchingDests.length > 0
                ? 'Ingest Ready'
                : provider.oauthSupported && provider.configured
                  ? 'Ready'
                  : 'Studio Capture Ready';

          const connectionBadgeClass =
            primaryAccount?.status === 'connected' || isStudioLinked || matchingDests.length > 0
              ? 'bg-[#16A34A]/12 border-[#16A34A]/30 text-[#4ADE80]'
              : primaryAccount?.status === 'expired'
                ? 'bg-[#DC2626]/12 border-[#DC2626]/30 text-[#FB7185]'
                : 'bg-white/5 border-white/15 text-[#94A3B8]';

          const guideOpen = Boolean(expandedGuide[provider.id]);
          const isCompanionOpen = Boolean(companionOpen[provider.id]);
          const isQuickKeyOpen = Boolean(quickKeyOpen[provider.id]);

          return (
            <div
              key={provider.id}
              className="rounded-xl bg-[#081322] p-5 panel-border flex flex-col justify-between gap-4"
            >
              <div className="space-y-3.5">
                {/* Card Header: Logo + Title + Independent Connection Status */}
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <PlatformLogo platform={provider.id} />
                    <div className="min-w-0">
                      <h3 className="text-base font-semibold text-white truncate">
                        {provider.name}
                      </h3>
                      <p className="mt-0.5 text-xs text-[#94A3B8] truncate">
                        {isGoogleIdentity
                          ? connectedList.length > 0
                            ? `${connectedList.length} verified Google identity`
                            : provider.configured
                              ? 'Google OAuth ready · Account identity only'
                              : 'Google OAuth not configured'
                          : provider.oauthSupported
                            ? connectedList.length > 0
                              ? `${connectedList.length} connected · ${provider.recommendedConfig.recommendedResolution} ${provider.recommendedConfig.recommendedFps} FPS`
                              : provider.authStrategy === 'firebase_google'
                                ? '1-click Google Sign-In · Auto-detects channel & avatar'
                                : isStudioLinked
                                  ? `Linked via Studio Clean Stage (${preferredAspect})`
                                  : provider.configured
                                    ? 'Official OAuth ready · Not connected'
                                    : `Zero-Key Studio Capture (${preferredAspect}) or separate OAuth`
                            : isStudioLinked
                              ? `Linked via Studio Clean Stage (${preferredAspect})`
                              : `${matchingDests.length} saved endpoint${matchingDests.length === 1 ? '' : 's'} · ${preferredAspect} Studio Mode`}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span
                      className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-medium whitespace-nowrap ${connectionBadgeClass}`}
                    >
                      {connectionStateLabel}
                    </span>
                    {provider.docsUrl && (
                      <a
                        href={provider.creatorDashboardUrl || provider.docsUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-[11px] text-[#94A3B8] hover:text-white whitespace-nowrap shrink-0"
                      >
                        {provider.authMode === 'preset_guide' ? 'Dashboard' : 'Portal'}
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  </div>
                </div>

                {/* Card-Scoped Feedback Notice (only shown on active feedback or error) */}
                {scopedNotice && (
                  <div
                    className={`rounded-lg border px-3 py-2.5 text-xs ${
                      scopedNotice.tone === 'error'
                        ? 'bg-[#DC2626]/12 border-[#DC2626]/30 text-[#FCA5A5]'
                        : 'bg-[#0EA5E9]/10 border-[#0EA5E9]/30 text-[#93C5FD]'
                    }`}
                  >
                    {scopedNotice.message}
                  </div>
                )}

                {/* Separated Identity vs Streaming Permissions Row */}
                {isGoogleIdentity ? (
                  <div className="rounded-lg bg-[#060F1E] px-3 py-2.5 panel-border space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="text-[#94A3B8]">Identity Verification</span>
                      <span
                        className={`font-medium ${
                          primaryAccount?.status === 'connected'
                            ? 'text-[#4ADE80]'
                            : primaryAccount?.status === 'expired'
                              ? 'text-[#FB7185]'
                              : 'text-[#94A3B8]'
                        }`}
                      >
                        {primaryAccount?.status === 'connected'
                          ? 'Google Identity Verified'
                          : primaryAccount?.status === 'expired'
                            ? 'Identity Expired'
                            : provider.configured
                              ? 'Awaiting Sign-In'
                              : 'Not Configured'}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#64748B]">
                      <span>Streaming Permissions</span>
                      <span>Managed separately in YouTube Live</span>
                    </div>
                  </div>
                ) : (
                  (primaryAccount || !provider.oauthSupported || provider.configured) && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[#060F1E] px-3 py-2.5 panel-border">
                      <div className="text-xs text-[#94A3B8]">Streaming Permissions &amp; LIVE Status</div>
                      <EligibilityStatusTag status={displayEligibilityStatus} />
                    </div>
                  )
                )}

                <p className="text-xs leading-relaxed text-[#94A3B8]">{provider.restrictionNote}</p>

                {/* Connected Account Profiles + Identity vs Streaming Separation */}
                {connectedList.length > 0 && (
                  <div className="space-y-2.5 pt-2 border-t border-white/8">
                    {connectedList.map((acc) => {
                      const elig = acc.eligibility;
                      return (
                        <div
                          key={acc.accountId}
                          className="rounded-lg bg-[#0D1D34] p-3.5 panel-border space-y-2.5"
                        >
                          <div className="flex items-center justify-between gap-3">
                            <div className="flex items-center gap-2.5 min-w-0">
                              {acc.avatarUrl ? (
                                <img
                                  src={acc.avatarUrl}
                                  alt={acc.displayName}
                                  referrerPolicy="no-referrer"
                                  className="h-9 w-9 rounded-full object-cover shrink-0 border border-white/10"
                                />
                              ) : (
                                <div className="h-9 w-9 rounded-full bg-[#1C2538] flex items-center justify-center text-xs font-semibold text-white shrink-0">
                                  {acc.displayName.slice(0, 1).toUpperCase()}
                                </div>
                              )}
                              <div className="min-w-0">
                                <p className="text-xs font-semibold text-white truncate">
                                  {acc.displayName}
                                </p>
                                <p className="text-[11px] text-[#94A3B8] truncate">
                                  {acc.handle} ·{' '}
                                  {acc.status === 'expired' ? 'Identity expired' : 'Identity verified'}
                                </p>
                              </div>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                disabled={isChecking}
                                onClick={() =>
                                  handleCheckEligibility(
                                    provider.id as OAuthPlatformId,
                                    acc.accountId
                                  )
                                }
                                title="Refresh status"
                                className="rounded-md bg-[#112540] p-1.5 text-[#94A3B8] hover:text-white panel-border disabled:opacity-50"
                              >
                                <RefreshCw
                                  className={`h-3.5 w-3.5 ${isChecking ? 'animate-spin' : ''}`}
                                />
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  handleDisconnect(provider.id as OAuthPlatformId, acc.accountId)
                                }
                                className="inline-flex items-center gap-1 rounded-md bg-[#112540] px-2.5 py-1.5 text-[11px] font-medium text-[#CBD5E1] hover:text-[#F87171] panel-border"
                                title="Disconnect account"
                              >
                                <Unlink className="h-3 w-3" />
                                Disconnect
                              </button>
                            </div>
                          </div>

                          {/* Separated Permissions & Eligibility Probe */}
                          {elig && (
                            <div className="space-y-1.5 pt-2 border-t border-white/6 text-[11px]">
                              {!isGoogleIdentity && (
                                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[#CBD5E1]">
                                  <span>
                                    LIVE Eligible:{' '}
                                    <strong className="text-white">
                                      {elig.liveEnabled === true
                                        ? 'Yes'
                                        : elig.liveEnabled === false
                                          ? 'No'
                                          : 'Manual check'}
                                    </strong>
                                  </span>
                                  <span aria-hidden="true" className="text-[#475569]">
                                    ·
                                  </span>
                                  <span>
                                    External RTMP:{' '}
                                    <strong className="text-white">
                                      {elig.rtmpAvailable === true
                                        ? elig.hasDiscoveredKey
                                          ? `Synced (${elig.discoveredKeyLast4 || '••••'})`
                                          : 'Supported'
                                        : elig.rtmpAvailable === false
                                          ? 'Unavailable'
                                          : 'Verify'}
                                    </strong>
                                  </span>
                                  <span aria-hidden="true" className="text-[#475569]">
                                    ·
                                  </span>
                                  <span>
                                    Broadcast Auth:{' '}
                                    <strong className="text-white">
                                      {elig.authorized ? 'Authorized' : 'Expired'}
                                    </strong>
                                  </span>
                                </div>
                              )}
                              <p className="text-[#94A3B8] leading-relaxed">{elig.reason}</p>
                              {elig.requiredAction && (
                                <p className="text-[#FBBF24]">{elig.requiredAction}</p>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Studio Companion Profile Row (Zero Stream Key) */}
                {isStudioLinked && connectedList.length === 0 && (
                  <div className="rounded-lg bg-[#0D1D34] p-3.5 panel-border flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      {defaultCreatorAvatar ? (
                        <img
                          src={defaultCreatorAvatar}
                          alt={authUser?.displayName || provider.name}
                          referrerPolicy="no-referrer"
                          className="h-9 w-9 rounded-full object-cover shrink-0 border border-white/15"
                        />
                      ) : (
                        <PlatformLogo platform={provider.id} className="h-9 w-9" />
                      )}
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-white truncate">
                          {authUser?.displayName || `${provider.name} Creator`}
                        </p>
                        <p className="text-[11px] text-[#4ADE80] truncate">
                          Studio Stage Linked · {preferredAspect} Zero-Key Capture
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => onOpenStudioStage(provider.id, preferredAspect)}
                        className="inline-flex items-center gap-1 rounded-md bg-[#0EA5E9] px-2.5 py-1.5 text-[11px] font-medium text-white hover:bg-[#0284C7]"
                      >
                        <MonitorPlay className="h-3 w-3" />
                        Open Stage
                      </button>
                      <button
                        type="button"
                        onClick={() => onToggleStudioCompanion(provider.id, false)}
                        className="inline-flex items-center gap-1 rounded-md bg-[#112540] px-2 py-1.5 text-[11px] text-[#CBD5E1] hover:text-[#F87171] panel-border"
                        title="Unlink Studio Companion"
                      >
                        <Unlink className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                )}

                {/* Saved RTMPS endpoints summary for this platform */}
                {matchingDests.length > 0 && (
                  <div className="space-y-1.5 pt-2 border-t border-white/8">
                    {matchingDests.map((dest) => (
                      <div
                        key={dest.id}
                        className="flex items-center justify-between gap-2 rounded-lg bg-[#060F1E] px-3 py-2 panel-border text-[11px]"
                      >
                        <div className="min-w-0">
                          <p className="font-medium text-white truncate">{dest.platformName}</p>
                          <p className="font-mono text-[#64748B] tabular-nums truncate">
                            {dest.resolution} · {dest.fps} FPS · {dest.bitrateMbps} Mbps ·{' '}
                            {dest.maskedKey}
                          </p>
                        </div>
                        <DestinationHealthTag status={dest.healthStatus} />
                      </div>
                    ))}
                  </div>
                )}

                {/* Zero-Key Studio Companion Drawer (shown instead of forcing stream keys) */}
                {isCompanionOpen && (
                  <div className="rounded-lg bg-[#060F1E] p-4 panel-border space-y-3 text-xs">
                    <div className="flex items-start gap-2.5">
                      <Sparkles className="h-4 w-4 text-[#38BDF8] shrink-0 mt-0.5" />
                      <div className="space-y-1">
                        <p className="font-semibold text-white">
                          Stream to {provider.name} without a Stream Key
                        </p>
                        <p className="text-[11px] text-[#94A3B8] leading-relaxed">
                          {provider.name} uses a separate login from Google, so Google Sign-In only connects YouTube Live directly. Use{' '}
                          <strong className="text-white">Zero-Key Studio Capture ({preferredAspect})</strong>{' '}
                          to broadcast cleanly through {provider.id === 'tiktok' ? 'TikTok LIVE Studio' : `${provider.name} Studio / OBS`} with your synced profile picture and live overlays.
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          onToggleStudioCompanion(provider.id, true);
                          setCompanionOpen((prev) => ({ ...prev, [provider.id]: false }));
                          onOpenStudioStage(provider.id, preferredAspect);
                        }}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#0EA5E9] px-3 py-2 text-xs font-medium text-white hover:bg-[#0284C7]"
                      >
                        <MonitorPlay className="h-3.5 w-3.5" />
                        Link &amp; Open {preferredAspect} Studio Stage
                      </button>

                      {provider.manualRtmpSupported && provider.id !== 'custom' && (
                        <button
                          type="button"
                          onClick={() => {
                            setCompanionOpen((prev) => ({ ...prev, [provider.id]: false }));
                            setQuickKeyOpen((prev) => ({ ...prev, [provider.id]: true }));
                          }}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-[#112540] px-3 py-2 text-xs font-medium text-[#CBD5E1] panel-border hover:bg-[#1E2940]"
                        >
                          <KeyRound className="h-3.5 w-3.5 text-[#94A3B8]" />
                          Use Stream Key Instead
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {/* Optional Stream Key Drawer (only when explicitly requested) */}
                {isQuickKeyOpen && provider.manualRtmpSupported && provider.id !== 'custom' && (
                  <div className="rounded-lg bg-[#060F1E] p-3.5 panel-border space-y-2.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-medium text-white">
                        Optional Stream Key ({provider.name})
                      </span>
                      {provider.creatorDashboardUrl && (
                        <a
                          href={provider.creatorDashboardUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-[11px] text-[#38BDF8] hover:text-white"
                        >
                          Get Stream Key
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                    </div>
                    <p className="text-[11px] text-[#94A3B8]">
                      Server URL is auto-configured ({provider.recommendedConfig.protocol.toUpperCase()}). Paste your key only if using FFmpeg RTMP relay:
                    </p>
                    <div className="flex items-center gap-2">
                      <input
                        type="password"
                        autoComplete="off"
                        value={quickKeyValues[provider.id] || ''}
                        onChange={(e) =>
                          setQuickKeyValues((prev) => ({
                            ...prev,
                            [provider.id]: e.target.value,
                          }))
                        }
                        placeholder={`Paste ${provider.name} stream key`}
                        className="flex-1 min-w-0 rounded-lg bg-[#0D1D34] px-3 py-2 font-mono text-xs text-white panel-border"
                      />
                      <button
                        type="button"
                        disabled={Boolean(quickKeySaving[provider.id])}
                        onClick={() => handleQuickSaveKey(provider)}
                        className="rounded-lg bg-[#0EA5E9] px-3 py-2 text-xs font-medium text-white hover:bg-[#0284C7] disabled:opacity-60 whitespace-nowrap shrink-0"
                      >
                        {quickKeySaving[provider.id] ? 'Saving...' : 'Save Key'}
                      </button>
                    </div>
                  </div>
                )}

                {/* Expandable Setup Guide */}
                {guideOpen && (
                  <div className="rounded-lg bg-[#060F1E] p-3.5 panel-border space-y-2 text-xs">
                    <p className="font-medium text-white">{provider.name} Setup Guide</p>
                    <ol className="list-decimal list-inside space-y-1 text-[#94A3B8]">
                      {provider.setupSteps.map((step, i) => (
                        <li key={i}>{step}</li>
                      ))}
                    </ol>
                    {provider.oauthSupported && !provider.configured && provider.missingSecrets && provider.missingSecrets.length > 0 && (
                      <p className="text-[11px] text-[#94A3B8] pt-1 border-t border-white/8">
                        Developer OAuth Secrets: <span className="font-mono text-[#E2E8F0]">{provider.missingSecrets.join(' & ')}</span> · Callback{' '}
                        <span className="font-mono text-[#CBD5E1] break-all">{effectiveCallback}</span>
                      </p>
                    )}
                    {!isGoogleIdentity && (
                      <p className="font-mono text-[11px] text-[#64748B]">
                        Recommended: {provider.recommendedConfig.supportedResolutions.join('/')} ·{' '}
                        {provider.recommendedConfig.supportedFps.join('/')} FPS ·{' '}
                        {provider.recommendedConfig.minBitrateMbps}–
                        {provider.recommendedConfig.maxBitrateMbps} Mbps (
                        {provider.recommendedConfig.protocol.toUpperCase()})
                      </p>
                    )}
                  </div>
                )}
              </div>

              {/* Action Buttons */}
              <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-white/8">
                {provider.oauthSupported && (
                  <button
                    type="button"
                    disabled={isOAuthBusy}
                    onClick={() => handleOAuthConnect(provider)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#0EA5E9] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#0284C7] disabled:opacity-60 whitespace-nowrap"
                  >
                    {isOAuthBusy ? (
                      <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Link2 className="h-3.5 w-3.5" />
                    )}
                    {primaryAccount?.status === 'expired'
                      ? `Reconnect ${shortLabel}`
                      : connectedList.length > 0
                        ? `Add ${shortLabel}`
                        : provider.authStrategy === 'firebase_google'
                          ? 'Connect YouTube (Google)'
                          : `Connect ${shortLabel}`}
                  </button>
                )}

                {!provider.oauthSupported && provider.id !== 'custom' && (
                  <button
                    type="button"
                    onClick={() => {
                      onToggleStudioCompanion(provider.id, true);
                      onOpenStudioStage(provider.id, preferredAspect);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#0EA5E9] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#0284C7] whitespace-nowrap"
                  >
                    <MonitorPlay className="h-3.5 w-3.5" />
                    Link {preferredAspect} Studio
                  </button>
                )}

                {provider.id === 'custom' && (
                  <button
                    type="button"
                    onClick={() => handlePrefillPreset(provider)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#112540] px-3.5 py-2 text-xs font-medium text-[#E2E8F0] panel-border hover:bg-[#1E2940] whitespace-nowrap"
                  >
                    <Plus className="h-3.5 w-3.5 text-[#38BDF8]" />
                    Configure Custom RTMP
                  </button>
                )}

                {!isGoogleIdentity && (
                  <button
                    type="button"
                    onClick={() => onApplyPlatformConfig(provider.id)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#112540] px-3 py-2 text-xs font-medium text-[#CBD5E1] panel-border hover:bg-[#1E2940] whitespace-nowrap"
                    title="Load supported resolution, FPS, and bitrate settings for this platform"
                  >
                    <Sliders className="h-3.5 w-3.5 text-[#5EEAD4]" />
                    Auto-Config
                  </button>
                )}

                {provider.manualRtmpSupported && provider.id !== 'custom' && (
                  <button
                    type="button"
                    onClick={() =>
                      setQuickKeyOpen((prev) => ({
                        ...prev,
                        [provider.id]: !prev[provider.id],
                      }))
                    }
                    className="inline-flex items-center gap-1 rounded-lg px-2.5 py-2 text-xs text-[#94A3B8] hover:text-white whitespace-nowrap"
                    title="Optional RTMP Stream Key"
                  >
                    <KeyRound className="h-3 w-3" />
                    Key
                  </button>
                )}

                <button
                  type="button"
                  onClick={() =>
                    setExpandedGuide((prev) => ({
                      ...prev,
                      [provider.id]: !prev[provider.id],
                    }))
                  }
                  className="inline-flex items-center gap-1 rounded-lg px-2.5 py-2 text-xs text-[#94A3B8] hover:text-white whitespace-nowrap ml-auto"
                >
                  Guide
                  {guideOpen ? (
                    <ChevronUp className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* Encrypted RTMP / RTMPS Destination Vault */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        <form
          ref={vaultFormRef}
          onSubmit={handleAddRtmp}
          className="xl:col-span-5 rounded-xl bg-[#081322] p-6 panel-border space-y-4"
        >
          <div>
            <h3 className="text-base font-semibold text-white">
              Add Encrypted RTMP / RTMPS Destination
            </h3>
            <p className="mt-1 text-xs text-[#94A3B8]">
              Stream keys are AES-256-GCM encrypted in your private user vault and validated before broadcast.
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <label className="block text-[#94A3B8]">
              Destination Label
              <input
                type="text"
                required
                value={platformName}
                onChange={(e) => setPlatformName(e.target.value)}
                placeholder="Kick / Instagram / Custom"
                className="mt-1 w-full rounded-lg bg-[#060F1E] px-3 py-2 text-xs text-white panel-border"
              />
            </label>
            <label className="block text-[#94A3B8]">
              Platform
              <select
                value={platformType}
                onChange={(e) => {
                  const next = e.target.value as LivePlatformId;
                  setPlatformType(next);
                  const found = providers.find((p) => p.id === next);
                  if (found) {
                    setServerUrl(found.defaultRtmpUrl || 'rtmps://');
                    setRtmpRes(
                      clampResolutionToPlan(found.recommendedConfig.recommendedResolution, effectivePlan)
                    );
                    setRtmpFps(found.recommendedConfig.recommendedFps);
                    setRtmpBitrate(found.recommendedConfig.recommendedBitrateMbps);
                  }
                }}
                className="mt-1 w-full rounded-lg bg-[#060F1E] px-3 py-2 text-xs text-white panel-border"
              >
                <option value="custom">Custom RTMP/RTMPS</option>
                <option value="youtube">YouTube Live</option>
                <option value="twitch">Twitch</option>
                <option value="facebook">Facebook Live</option>
                <option value="tiktok">TikTok LIVE</option>
                <option value="kick">Kick</option>
                <option value="instagram">Instagram Live</option>
              </select>
            </label>
            <label className="sm:col-span-2 block text-[#94A3B8]">
              Server URL (rtmp:// or rtmps://)
              <input
                type="text"
                required
                value={serverUrl}
                onChange={(e) => setServerUrl(e.target.value)}
                placeholder="rtmps://live.example.com/app"
                className="mt-1 w-full rounded-lg bg-[#060F1E] px-3 py-2 font-mono text-xs text-white panel-border"
              />
            </label>
            <label className="sm:col-span-2 block text-[#94A3B8]">
              Stream Key (encrypted at rest)
              <input
                type="password"
                required
                autoComplete="off"
                value={streamKey}
                onChange={(e) => setStreamKey(e.target.value)}
                placeholder="Paste platform stream key"
                className="mt-1 w-full rounded-lg bg-[#060F1E] px-3 py-2 font-mono text-xs text-white panel-border"
              />
            </label>
            <label className="block text-[#94A3B8]">
              Resolution
              <select
                value={rtmpRes}
                onChange={(e) => setRtmpRes(e.target.value as typeof rtmpRes)}
                className="mt-1 w-full rounded-lg bg-[#060F1E] px-3 py-2 text-xs text-white panel-border"
              >
                <option value="720p">720p</option>
                <option value="1080p">1080p</option>
                <option value="1440p">1440p</option>
                <option value="2160p">2160p (4K)</option>
              </select>
            </label>
            <label className="block text-[#94A3B8]">
              FPS / Bitrate (Mbps)
              <div className="mt-1 flex gap-2">
                <select
                  value={rtmpFps}
                  onChange={(e) => setRtmpFps(Number(e.target.value) as typeof rtmpFps)}
                  className="w-1/2 rounded-lg bg-[#060F1E] px-2 py-2 font-mono text-xs text-white panel-border"
                >
                  <option value={30}>30</option>
                  <option value={60}>60</option>
                  <option value={90}>90</option>
                  <option value={120}>120</option>
                </select>
                <input
                  type="number"
                  min={2}
                  max={80}
                  value={rtmpBitrate}
                  onChange={(e) => setRtmpBitrate(Number(e.target.value) || 6)}
                  className="w-1/2 rounded-lg bg-[#060F1E] px-2 py-2 font-mono tabular-nums text-xs text-white panel-border"
                />
              </div>
            </label>
          </div>
          <button
            type="submit"
            disabled={savingRtmp}
            className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#0EA5E9] px-4 py-2.5 text-xs font-medium text-white hover:bg-[#0284C7] disabled:opacity-60"
          >
            <Plus className="h-3.5 w-3.5" />
            {savingRtmp ? 'Encrypting & Saving...' : 'Save Encrypted Destination'}
          </button>
        </form>

        <div className="xl:col-span-7 rounded-xl bg-[#081322] p-6 panel-border">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-semibold text-white">Saved Streaming Destinations</h3>
              <p className="text-xs text-[#64748B]">
                {destinations.length} encrypted destination{destinations.length === 1 ? '' : 's'}
              </p>
            </div>
            {destinations.length > 0 && (
              <button
                type="button"
                disabled={validatingVault}
                onClick={handleValidateVaultHealth}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#112540] px-3 py-1.5 text-xs font-medium text-white panel-border hover:bg-[#1E2940] disabled:opacity-60 whitespace-nowrap"
              >
                <Activity className={`h-3.5 w-3.5 text-[#4ADE80] ${validatingVault ? 'animate-pulse' : ''}`} />
                {validatingVault ? 'Validating...' : 'Validate All Health'}
              </button>
            )}
          </div>
          {destinations.length === 0 ? (
            <div className="mt-5 rounded-lg bg-[#060F1E] p-8 text-center panel-border">
              <p className="text-sm font-medium text-[#E2E8F0]">No streaming destinations saved yet</p>
              <p className="mt-1 text-xs text-[#64748B]">
                Connect YouTube or Twitch via OAuth to auto-sync ingest keys, or choose Kick,
                Instagram Live, or Custom RTMP/RTMPS on the left.
              </p>
            </div>
          ) : (
            <div className="mt-4 space-y-2.5">
              {destinations.map((dest) => (
                <div
                  key={dest.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-[#0D1D34] p-3.5 panel-border"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <PlatformLogo platform={dest.platformType} className="h-8 w-8" />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm font-medium text-white truncate">{dest.platformName}</p>
                        <DestinationHealthTag status={dest.healthStatus} />
                      </div>
                      <p className="text-[11px] font-mono text-[#64748B] truncate max-w-[380px]">
                        {dest.serverUrl} · Key {dest.maskedKey}
                      </p>
                      <p className="mt-0.5 text-[11px] font-mono tabular-nums text-[#94A3B8]">
                        {dest.resolution} · {dest.fps} FPS · {dest.bitrateMbps} Mbps
                        {dest.healthMessage ? ` · ${dest.healthMessage}` : ''}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleDeleteDestination(dest.id)}
                    className="rounded-md p-1.5 text-[#94A3B8] hover:text-[#F87171] shrink-0"
                    title="Delete destination"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
