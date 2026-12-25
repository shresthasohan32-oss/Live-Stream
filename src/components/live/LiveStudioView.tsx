import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertCircle,
  Download,
  Film,
  Layers,
  Link2,
  MessageSquare,
  MonitorPlay,
  Pause,
  Play,
  Radio,
  RefreshCw,
  Save,
  Settings,
  Share2,
  Sliders,
  Square,
  Trash2,
  Upload,
  Copy,
  Lock,
  X,
} from 'lucide-react';
import { toFriendlyMessage } from '../../lib/friendlyMessage';
import type {
  AuthUser,
  CapturedRecording,
  ConnectedSocialAccount,
  HardwareCapabilities,
  LiveCodecId,
  LiveEncoderId,
  LivePlatformId,
  LiveProviderInfo,
  LiveSessionStatus,
  LiveStreamConfig,
  LiveStreamMetadata,
  LiveStreamProfile,
  LiveStudioTab,
  MixerChannelState,
  OverlayElement,
  PlanDefinition,
  RtmpDestinationSummary,
  StreamTelemetry,
  SystemStatus,
  UnifiedChatMessage,
  UpgradePromptPayload,
  ViewerLinkRecord,
} from '../../types';
import { formatBytes, formatDuration } from '../../lib/capabilities';
import { LiveAccountsTab } from './LiveAccountsTab';
import { DEFAULT_OVERLAY_ELEMENTS, LiveOverlayEditor } from './LiveOverlayEditor';
import { DEFAULT_MIXER_CHANNELS, LiveAudioMixer } from './LiveAudioMixer';
import {
  DestinationHealthTag,
  EligibilityStatusTag,
  PlatformLogo,
} from './PlatformBrandKit';

const DEFAULT_CONFIG: LiveStreamConfig = {
  resolution: '1080p',
  fps: 60,
  bitrateMbps: 8,
  customBitrate: false,
  encoder: 'nvenc',
  codec: 'h264',
  autoEncoder: true,
  autoReconnect: true,
  recordSimultaneously: true,
  recordingContainer: 'mp4',
  separateAudioTracks: true,
  recordingDirectoryLabel: 'Videos/ExclusiveLive',
  saveRecoveryLog: true,
};

const DEFAULT_METADATA: LiveStreamMetadata = {
  title: 'Android Mobile Session — Live with Exclusive Mirror',
  description: 'Mirrored live from Android with low-latency capture.',
  category: 'Gaming',
  gameName: '',
  privacy: 'public',
  audience: 'not-made-for-kids',
  tags: 'android, mobile gaming, live',
  scheduledAt: '',
  thumbnailDataUrl: null,
};

interface LiveStudioViewProps {
  stream: MediaStream | null;
  telemetry: StreamTelemetry;
  systemStatus: SystemStatus | null;
  capabilities: HardwareCapabilities | null;
  isRecording: boolean;
  recordingDuration: number;
  recordingBytes: number;
  recordings: CapturedRecording[];
  onStartMirror: () => void;
  onToggleRecord: () => void;
  onDeleteRecording: (id: string) => void;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
  authFetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  authUser?: AuthUser | null;
  onUserUpdated?: (user: AuthUser) => void;
  onRefreshUser?: () => Promise<void> | void;
  effectivePlan?: PlanDefinition | null;
  onUpgradeRequired?: (prompt: UpgradePromptPayload) => void;
}

const STUDIO_TABS: Array<{ id: LiveStudioTab; label: string; icon: React.ReactNode }> = [
  { id: 'accounts', label: 'Social Accounts', icon: <Link2 className="h-3.5 w-3.5" /> },
  { id: 'setup', label: 'Stream Setup', icon: <Settings className="h-3.5 w-3.5" /> },
  { id: 'multistream', label: 'Multi-Platform', icon: <Radio className="h-3.5 w-3.5" /> },
  { id: 'preview', label: 'Live Preview', icon: <MonitorPlay className="h-3.5 w-3.5" /> },
  { id: 'chat', label: 'Chat Manager', icon: <MessageSquare className="h-3.5 w-3.5" /> },
  { id: 'overlays', label: 'Overlay Editor', icon: <Layers className="h-3.5 w-3.5" /> },
  { id: 'audio', label: 'Audio Mixer', icon: <Sliders className="h-3.5 w-3.5" /> },
  { id: 'recordings', label: 'Recordings', icon: <Film className="h-3.5 w-3.5" /> },
  { id: 'analytics', label: 'Analytics', icon: <Activity className="h-3.5 w-3.5" /> },
  { id: 'settings', label: 'Stream Settings', icon: <Settings className="h-3.5 w-3.5" /> },
];

export const LiveStudioView: React.FC<LiveStudioViewProps> = ({
  stream,
  telemetry,
  systemStatus,
  capabilities,
  isRecording,
  recordingDuration,
  recordingBytes,
  recordings,
  onStartMirror,
  onToggleRecord,
  onDeleteRecording,
  onNotify,
  authFetch,
  authUser,
  onUserUpdated,
  onRefreshUser,
  effectivePlan,
  onUpgradeRequired,
}) => {
  const [tab, setTab] = useState<LiveStudioTab>('multistream');
  const [providers, setProviders] = useState<LiveProviderInfo[]>([]);
  const [callbackUrl, setCallbackUrl] = useState('');
  const [accounts, setAccounts] = useState<ConnectedSocialAccount[]>([]);
  const [destinations, setDestinations] = useState<RtmpDestinationSummary[]>([]);
  const [session, setSession] = useState<LiveSessionStatus | null>(null);
  const [startingBroadcast, setStartingBroadcast] = useState(false);
  const [validatingDests, setValidatingDests] = useState(false);
  const [broadcastError, setBroadcastError] = useState<string | null>(null);
  const [autoConfigPlatform, setAutoConfigPlatform] = useState<LivePlatformId>('youtube');
  const [stageAspectMode, setStageAspectMode] = useState<'16:9' | '9:16'>(() => {
    try {
      return localStorage.getItem('em_studio_aspect_mode') === '9:16' ? '9:16' : '16:9';
    } catch {
      return '16:9';
    }
  });
  const [studioLinkedPlatforms, setStudioLinkedPlatforms] = useState<LivePlatformId[]>(() => {
    try {
      const raw = localStorage.getItem('em_studio_linked_platforms');
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? (parsed as LivePlatformId[]) : [];
    } catch {
      return [];
    }
  });
  const miniPreviewRef = useRef<HTMLVideoElement | null>(null);

  const [config, setConfig] = useState<LiveStreamConfig>(() => {
    try {
      const raw = localStorage.getItem('em_live_config');
      return raw ? { ...DEFAULT_CONFIG, ...JSON.parse(raw) } : DEFAULT_CONFIG;
    } catch {
      return DEFAULT_CONFIG;
    }
  });
  const [metadata, setMetadata] = useState<LiveStreamMetadata>(() => {
    try {
      const raw = localStorage.getItem('em_live_metadata');
      return raw ? { ...DEFAULT_METADATA, ...JSON.parse(raw) } : DEFAULT_METADATA;
    } catch {
      return DEFAULT_METADATA;
    }
  });
  const [overlays, setOverlays] = useState<OverlayElement[]>(() => {
    try {
      const raw = localStorage.getItem('em_live_overlays');
      const parsed = raw ? JSON.parse(raw) : null;
      return Array.isArray(parsed) ? parsed : DEFAULT_OVERLAY_ELEMENTS;
    } catch {
      return DEFAULT_OVERLAY_ELEMENTS;
    }
  });
  const [mixerChannels, setMixerChannels] = useState<MixerChannelState[]>(() => {
    try {
      const raw = localStorage.getItem('em_live_mixer');
      const parsed = raw ? JSON.parse(raw) : null;
      return Array.isArray(parsed) ? parsed : DEFAULT_MIXER_CHANNELS;
    } catch {
      return DEFAULT_MIXER_CHANNELS;
    }
  });

  // Live Chat state (official API only — zero fake messages)
  const [chatFilter, setChatFilter] = useState<'all' | LivePlatformId>('all');
  const [chatSearch, setChatSearch] = useState('');
  const [youtubeBroadcasts, setYoutubeBroadcasts] = useState<Array<{ id: string; snippet?: { title?: string; liveChatId?: string } }>>([]);
  const [selectedLiveChatId, setSelectedLiveChatId] = useState('');
  const [chatMessages, setChatMessages] = useState<UnifiedChatMessage[]>([]);
  const [chatBusy, setChatBusy] = useState(false);

  // Analytics rolling history (sampled from real telemetry)
  const [fpsHistory, setFpsHistory] = useState<number[]>([]);

  // Saved Streaming Profiles (localStorage presets)
  const [profiles, setProfiles] = useState<LiveStreamProfile[]>(() => {
    try {
      const raw = localStorage.getItem('em_live_profiles');
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? (parsed as LiveStreamProfile[]) : [];
    } catch {
      return [];
    }
  });
  const [profileName, setProfileName] = useState('');

  // Public Viewer Links
  const [viewerLinks, setViewerLinks] = useState<ViewerLinkRecord[]>([]);
  const [newLinkTitle, setNewLinkTitle] = useState('');
  const [newLinkDesc, setNewLinkDesc] = useState('');
  const [creatingLink, setCreatingLink] = useState(false);

  const refreshViewerLinks = useCallback(async () => {
    try {
      const res = await authFetch('/api/viewer-links/me');
      if (res.ok) {
        const data = await res.json();
        setViewerLinks(Array.isArray(data.links) ? data.links : []);
      }
    } catch {
      // ignore
    }
  }, [authFetch]);

  useEffect(() => {
    refreshViewerLinks();
  }, [refreshViewerLinks]);

  const handleCreateViewerLink = async (e: React.FormEvent) => {
    e.preventDefault();
    if (effectivePlan && !effectivePlan.entitlements.publicViewerLinks && onUpgradeRequired) {
      onUpgradeRequired({
        feature: 'Public Viewer Links',
        requiredPlan: 'STANDARD',
        requiredPlanName: 'STANDARD',
        requiredPriceNpr: 500,
        message: 'Public shareable viewer links require the STANDARD plan (NPR 500/mo) or higher.',
      });
      return;
    }
    setCreatingLink(true);
    try {
      const res = await authFetch('/api/viewer-links', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: newLinkTitle.trim() || metadata.title || 'Live Session',
          description: newLinkDesc.trim() || metadata.description || '',
          resolution: config.resolution,
          fps: config.fps,
        }),
      });
      const data = await res.json();
      if (res.status === 403 && data.code === 'UPGRADE_REQUIRED' && onUpgradeRequired) {
        onUpgradeRequired({
          feature: data.feature,
          requiredPlan: data.requiredPlan,
          requiredPlanName: data.requiredPlanName,
          requiredPriceNpr: data.requiredPriceNpr,
          message: data.error,
        });
        return;
      }
      if (!res.ok) {
        onNotify(data.error || 'Could not create viewer link.', 'error');
        return;
      }
      setNewLinkTitle('');
      setNewLinkDesc('');
      setViewerLinks((prev) => [data.link as ViewerLinkRecord, ...prev]);
      if (data.url) {
        navigator.clipboard?.writeText(data.url).catch(() => {});
      }
      onNotify('Public viewer link created and copied to clipboard.', 'success');
    } finally {
      setCreatingLink(false);
    }
  };

  const handleRevokeViewerLink = async (token: string) => {
    const res = await authFetch(`/api/viewer-links/${encodeURIComponent(token)}`, { method: 'DELETE' });
    if (res.ok) {
      setViewerLinks((prev) => prev.map((l) => (l.token === token ? { ...l, active: false } : l)));
      onNotify('Revoked public viewer link.', 'info');
    }
  };

  useEffect(() => {
    try {
      localStorage.setItem('em_live_profiles', JSON.stringify(profiles));
    } catch {
      // ignore
    }
  }, [profiles]);

  const handleSaveProfile = () => {
    const trimmed = profileName.trim();
    if (!trimmed) {
      onNotify('Enter a name for the streaming profile.', 'error');
      return;
    }
    const { thumbnailDataUrl: _thumb, ...metadataWithoutThumb } = metadata;
    const entry: LiveStreamProfile = {
      id: `prof-${Date.now()}`,
      name: trimmed,
      updatedAt: new Date().toISOString(),
      config: { ...config },
      metadata: metadataWithoutThumb,
    };
    setProfiles((prev) => [entry, ...prev.filter((p) => p.name.toLowerCase() !== trimmed.toLowerCase())]);
    setProfileName('');
    onNotify(`Saved streaming profile "${trimmed}".`, 'success');
  };

  const handleLoadProfile = (profile: LiveStreamProfile) => {
    setConfig({ ...profile.config });
    setMetadata((prev) => ({ ...prev, ...profile.metadata }));
    onNotify(`Loaded profile "${profile.name}".`, 'success');
  };

  const handleDeleteProfile = (id: string) => {
    setProfiles((prev) => prev.filter((p) => p.id !== id));
    onNotify('Removed streaming profile.', 'info');
  };

  useEffect(() => {
    localStorage.setItem('em_live_config', JSON.stringify(config));
  }, [config]);
  useEffect(() => {
    localStorage.setItem('em_live_metadata', JSON.stringify(metadata));
  }, [metadata]);
  useEffect(() => {
    localStorage.setItem('em_live_overlays', JSON.stringify(overlays));
  }, [overlays]);
  useEffect(() => {
    localStorage.setItem('em_live_mixer', JSON.stringify(mixerChannels));
  }, [mixerChannels]);
  useEffect(() => {
    localStorage.setItem('em_studio_aspect_mode', stageAspectMode);
  }, [stageAspectMode]);
  useEffect(() => {
    localStorage.setItem('em_studio_linked_platforms', JSON.stringify(studioLinkedPlatforms));
  }, [studioLinkedPlatforms]);

  // Auto-detect recommended encoder from GPU renderer string
  const recommendedEncoder = useMemo<LiveEncoderId>(() => {
    const r = (capabilities?.gpuRenderer || '').toLowerCase();
    if (r.includes('nvidia') || r.includes('rtx') || r.includes('gtx')) return 'nvenc';
    if (r.includes('intel') || r.includes('arc') || r.includes('iris')) return 'qsv';
    if (r.includes('amd') || r.includes('radeon')) return 'amf';
    return 'software';
  }, [capabilities?.gpuRenderer]);

  const effectiveEncoder = config.autoEncoder ? recommendedEncoder : config.encoder;

  const refreshProviders = useCallback(async () => {
    try {
      const res = await authFetch('/api/live/oauth/providers');
      if (res.ok) {
        const data = await res.json();
        setProviders(data.providers || []);
        setCallbackUrl(data.callbackUrl || '');
      }
    } catch {
      // ignore
    }
  }, [authFetch]);

  const refreshAccounts = useCallback(async () => {
    try {
      const res = await authFetch('/api/live/accounts');
      if (res.ok) {
        const data = await res.json();
        setAccounts(data.accounts || []);
      }
    } catch {
      // ignore
    }
  }, [authFetch]);

  const refreshDestinations = useCallback(async () => {
    try {
      const res = await authFetch('/api/live/destinations');
      if (res.ok) {
        const data = await res.json();
        setDestinations(data.destinations || []);
      }
    } catch {
      // ignore
    }
  }, [authFetch]);

  const refreshSession = useCallback(async () => {
    try {
      const res = await authFetch('/api/live/stream/status');
      if (res.ok) {
        setSession(await res.json());
      }
    } catch {
      // ignore
    }
  }, [authFetch]);

  useEffect(() => {
    refreshProviders();
    refreshAccounts();
    refreshDestinations();
    refreshSession();
  }, [refreshProviders, refreshAccounts, refreshDestinations, refreshSession]);

  useEffect(() => {
    if (!session?.active) return;
    const t = window.setInterval(refreshSession, 1000);
    return () => window.clearInterval(t);
  }, [session?.active, refreshSession]);

  useEffect(() => {
    if (!stream) return;
    const t = window.setInterval(() => {
      setFpsHistory((prev) => [...prev.slice(-29), telemetry.currentFps]);
    }, 1000);
    return () => window.clearInterval(t);
  }, [stream, telemetry.currentFps]);

  const loadYoutubeBroadcasts = async () => {
    try {
      const res = await authFetch('/api/live/youtube/broadcasts');
      const data = await res.json();
      if (!data.connected) {
        onNotify('Connect a YouTube account via OAuth in Social Accounts first.', 'info');
        return;
      }
      setYoutubeBroadcasts(data.broadcasts || []);
      const firstChatId = data.broadcasts?.[0]?.snippet?.liveChatId || '';
      if (firstChatId) setSelectedLiveChatId(firstChatId);
      onNotify(`Loaded ${(data.broadcasts || []).length} YouTube broadcasts.`, 'success');
    } catch {
      onNotify('Failed to load YouTube broadcasts.', 'error');
    }
  };

  const fetchYoutubeChat = async () => {
    if (!selectedLiveChatId) {
      onNotify('Select an active YouTube broadcast first.', 'info');
      return;
    }
    setChatBusy(true);
    try {
      const res = await authFetch(
        `/api/live/youtube/chat?liveChatId=${encodeURIComponent(selectedLiveChatId)}`
      );
      const data = await res.json();
      if (Array.isArray(data.messages)) setChatMessages(data.messages);
    } finally {
      setChatBusy(false);
    }
  };

  useEffect(() => {
    if (miniPreviewRef.current) {
      miniPreviewRef.current.srcObject = stream || null;
    }
  }, [stream, tab]);

  const enabledDestIds = destinations.filter((d) => d.enabled).map((d) => d.id);
  const enabledDestinations = destinations.filter((d) => d.enabled);

  const handleApplyPlatformConfig = useCallback(
    (platformId: LivePlatformId) => {
      const provider = providers.find((p) => p.id === platformId);
      if (!provider) return;
      setAutoConfigPlatform(platformId);
      const rec = provider.recommendedConfig;
      const resRank: Record<LiveStreamConfig['resolution'], number> = {
        '720p': 1,
        '1080p': 2,
        '1440p': 3,
        '2160p': 4,
      };
      const maxAllowed = effectivePlan?.entitlements.maxResolution || '2160p';
      const targetRes =
        resRank[rec.recommendedResolution] > resRank[maxAllowed]
          ? maxAllowed
          : rec.recommendedResolution;

      setConfig((prev) => ({
        ...prev,
        resolution: targetRes,
        fps: rec.recommendedFps,
        bitrateMbps: rec.recommendedBitrateMbps,
        customBitrate: false,
      }));
      onNotify(
        `Configured ${provider.name} profile: ${targetRes} · ${rec.recommendedFps} FPS · ${rec.recommendedBitrateMbps} Mbps (${rec.protocol.toUpperCase()}).`,
        'success'
      );
    },
    [providers, effectivePlan, onNotify]
  );

  const handleToggleStudioCompanion = useCallback(
    (platformId: LivePlatformId, linked: boolean) => {
      setStudioLinkedPlatforms((prev) => {
        if (linked) return prev.includes(platformId) ? prev : [...prev, platformId];
        return prev.filter((id) => id !== platformId);
      });
      onNotify(
        linked
          ? `Linked ${platformId} to Zero-Key Studio Capture.`
          : `Unlinked ${platformId} Studio Capture.`,
        linked ? 'success' : 'info'
      );
    },
    [onNotify]
  );

  const handleOpenStudioStage = useCallback(
    (platformId: LivePlatformId, aspect: '16:9' | '9:16') => {
      setStageAspectMode(aspect);
      handleApplyPlatformConfig(platformId);
      setTab('preview');
    },
    [handleApplyPlatformConfig]
  );

  const handleToggleDestination = async (id: string, enabled: boolean) => {
    try {
      const res = await authFetch(`/api/live/destinations/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled }),
      });
      if (res.ok) refreshDestinations();
    } catch {
      // ignore
    }
  };

  const handleValidateDestinations = async () => {
    if (destinations.length === 0) {
      onNotify('Add at least one destination in Social Accounts first.', 'info');
      return;
    }
    setValidatingDests(true);
    setBroadcastError(null);
    try {
      const res = await authFetch('/api/live/destinations/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ destinationIds: enabledDestIds }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Destination validation failed.');
      await refreshDestinations();
      const warnings = (data.results || []).filter((r: { healthStatus: string }) => r.healthStatus !== 'healthy');
      onNotify(
        warnings.length > 0
          ? `Checked ${data.results.length} destination(s): ${warnings.length} need attention.`
          : `All ${data.results.length} selected destinations passed ingest health checks.`,
        warnings.length > 0 ? 'info' : 'success'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Validation failed.';
      setBroadcastError(msg);
      onNotify(msg, 'error');
    } finally {
      setValidatingDests(false);
    }
  };

  const handleStartBroadcast = async () => {
    setStartingBroadcast(true);
    setBroadcastError(null);
    if (config.recordSimultaneously && stream && !isRecording) {
      onToggleRecord();
    }
    try {
      const res = await authFetch('/api/live/stream/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ destinationIds: enabledDestIds, resolution: config.resolution }),
      });
      const data = await res.json();
      if (res.status === 403 && data.code === 'UPGRADE_REQUIRED' && onUpgradeRequired) {
        onUpgradeRequired({
          feature: data.feature,
          requiredPlan: data.requiredPlan,
          requiredPlanName: data.requiredPlanName,
          requiredPriceNpr: data.requiredPriceNpr,
          message: data.error,
        });
        return;
      }
      if (!res.ok) {
        const msg = data.error || 'Could not start broadcast session.';
        setBroadcastError(msg);
        onNotify(msg, 'error');
        return;
      }
      await Promise.all([refreshSession(), refreshDestinations()]);
      onNotify(data.note || 'Broadcast session started.', 'success');
    } catch {
      const msg = 'Could not start live broadcast session.';
      setBroadcastError(msg);
      onNotify(msg, 'error');
    } finally {
      setStartingBroadcast(false);
    }
  };

  const handlePauseBroadcast = async () => {
    const res = await authFetch('/api/live/stream/pause', { method: 'POST' });
    if (res.ok) refreshSession();
  };

  const handleStopBroadcast = async () => {
    await authFetch('/api/live/stream/stop', { method: 'POST' });
    if (isRecording) onToggleRecord();
    setBroadcastError(null);
    await refreshSession();
    onNotify('Live broadcast stopped.', 'info');
  };

  const handleExportScript = async () => {
    try {
      const url = `/api/live/export-profile?encoder=${effectiveEncoder}&codec=${config.codec}&resolution=${config.resolution}&fps=${config.fps}&bitrate=${config.bitrateMbps}&record=${config.recordSimultaneously ? '1' : '0'}&container=${config.recordingContainer}`;
      const res = await authFetch(url);
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        onNotify(data.error || 'Could not export FFmpeg broadcast script.', 'error');
        return;
      }
      const text = await res.text();
      const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = 'Start-ExclusiveLive.ps1';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(blobUrl);
      onNotify('Downloaded Start-ExclusiveLive.ps1 broadcast pipeline.', 'success');
    } catch {
      onNotify('Failed to download FFmpeg script.', 'error');
    }
  };

  const handleThumbnailUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 3 * 1024 * 1024) {
      onNotify('Thumbnail must be under 3 MB.', 'error');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setMetadata((m) => ({ ...m, thumbnailDataUrl: String(reader.result) }));
    };
    reader.readAsDataURL(file);
  };

  const filteredChat = useMemo(() => {
    const q = chatSearch.trim().toLowerCase();
    return chatMessages.filter((m) => {
      if (chatFilter !== 'all' && m.platform !== chatFilter) return false;
      if (q && !m.text.toLowerCase().includes(q) && !m.author.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [chatMessages, chatFilter, chatSearch]);

  return (
    <div className="space-y-6">
      {/* Universal Live Control & Telemetry Bar */}
      <div className="rounded-xl bg-[#081322] p-4 panel-border space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className={`h-2.5 w-2.5 rounded-full shrink-0 ${
                session?.active
                  ? session.paused
                    ? 'bg-[#D97706]'
                    : 'bg-[#DC2626]'
                  : 'bg-[#475569]'
              }`}
            />
            <div className="min-w-0">
              <p className="text-sm font-semibold text-white truncate">
                {session?.active
                  ? session.paused
                    ? 'Broadcast Paused'
                    : 'LIVE Broadcast Active'
                  : 'Universal LIVE Control'}
              </p>
              <p className="text-xs text-[#94A3B8] truncate">
                {enabledDestinations.length > 0
                  ? `${enabledDestinations.length} selected: ${enabledDestinations.map((d) => d.platformName).join(', ')}`
                  : `${accounts.length} OAuth connected · Select or add destinations below`}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {!session?.active ? (
              <button
                type="button"
                disabled={startingBroadcast}
                onClick={handleStartBroadcast}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#DC2626] px-4 py-2 text-xs font-medium text-white hover:bg-[#B91C1C] disabled:opacity-60 whitespace-nowrap"
              >
                <Radio className="h-3.5 w-3.5" />
                {startingBroadcast ? 'Starting LIVE...' : 'Go LIVE'}
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={handlePauseBroadcast}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#112540] px-3.5 py-2 text-xs font-medium text-white panel-border hover:bg-[#1E2940] whitespace-nowrap"
                >
                  {session.paused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
                  {session.paused ? 'Resume' : 'Pause'}
                </button>
                <button
                  type="button"
                  onClick={handleStopBroadcast}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#2A141A] px-3.5 py-2 text-xs font-medium text-[#FCA5A5] panel-border hover:bg-[#3A1B23] whitespace-nowrap"
                >
                  <Square className="h-3.5 w-3.5" />
                  Stop LIVE
                </button>
              </>
            )}
            <button
              type="button"
              onClick={handleExportScript}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#112540] px-3.5 py-2 text-xs font-medium text-[#E2E8F0] panel-border hover:bg-[#1E2940] whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5 text-[#38BDF8]" />
              FFmpeg Relay
            </button>
          </div>
        </div>

        {/* Live Telemetry Metrics Strip */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6 pt-3 border-t border-white/8 text-xs">
          <div>
            <p className="text-[#64748B]">Stream Duration</p>
            <p className="mt-0.5 font-mono tabular-nums text-white">
              {session?.active ? formatDuration(session.elapsedSec) : '00:00'}
            </p>
          </div>
          <div>
            <p className="text-[#64748B]">Current Bitrate</p>
            <p className="mt-0.5 font-mono tabular-nums text-white">
              {stream && telemetry.estimatedBitrateMbps > 0
                ? `${telemetry.estimatedBitrateMbps.toFixed(1)} Mbps`
                : `${config.bitrateMbps}.0 Mbps`}
            </p>
          </div>
          <div>
            <p className="text-[#64748B]">Current FPS</p>
            <p className="mt-0.5 font-mono tabular-nums text-white">
              {stream ? `${telemetry.currentFps} FPS` : `${config.fps} FPS`}
            </p>
          </div>
          <div>
            <p className="text-[#64748B]">Dropped Frames</p>
            <p className="mt-0.5 font-mono tabular-nums text-white">
              {stream ? telemetry.droppedFrames : 0}
            </p>
          </div>
          <div>
            <p className="text-[#64748B]">Profile &amp; Encoder</p>
            <p className="mt-0.5 font-mono tabular-nums text-white">
              {config.resolution} · {effectiveEncoder.toUpperCase()}
            </p>
          </div>
          <div>
            <p className="text-[#64748B]">Connected Outputs</p>
            <p className="mt-0.5 font-mono tabular-nums text-white">
              {session?.active ? session.activeDestinationIds.length : enabledDestIds.length} active
            </p>
          </div>
        </div>

        {broadcastError && (
          <div className="flex items-center justify-between gap-3 rounded-xl bg-[#111726]/95 panel-border border-[#F59E0B]/25 px-3.5 py-2.5 text-xs text-[#E2E8F0]">
            <div className="flex items-center gap-2.5 min-w-0">
              <AlertCircle className="h-4 w-4 shrink-0 text-[#FBBF24]" />
              <span className="truncate">{toFriendlyMessage(broadcastError, 'Unable to start broadcast right now.')}</span>
            </div>
            <button
              type="button"
              onClick={() => setBroadcastError(null)}
              className="text-[#94A3B8] hover:text-white shrink-0 cursor-pointer"
              aria-label="Dismiss notice"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Horizontal Scrollable Studio Tabs */}
      <div className="flex items-center gap-1 overflow-x-auto rounded-xl bg-[#081322] p-1.5 panel-border">
        {STUDIO_TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              tab === item.id
                ? 'bg-[#0EA5E9] text-white'
                : 'text-[#94A3B8] hover:text-white hover:bg-white/5'
            }`}
          >
            {item.icon}
            {item.label}
          </button>
        ))}
      </div>

      {/* Tab Content */}
      {tab === 'accounts' && (
        <LiveAccountsTab
          providers={providers}
          callbackUrl={callbackUrl}
          accounts={accounts}
          destinations={destinations}
          authUser={authUser}
          studioLinkedPlatforms={studioLinkedPlatforms}
          effectivePlan={effectivePlan}
          onAccountsChanged={refreshAccounts}
          onDestinationsChanged={refreshDestinations}
          onApplyPlatformConfig={handleApplyPlatformConfig}
          onOpenStudioStage={handleOpenStudioStage}
          onToggleStudioCompanion={handleToggleStudioCompanion}
          onUserSynced={onUserUpdated}
          onRefreshUser={onRefreshUser}
          onNotify={onNotify}
          authFetch={authFetch}
        />
      )}

      {tab === 'multistream' && (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
          <div className="xl:col-span-7 space-y-6">
            {/* Automatic Stream Configuration by Platform */}
            <div className="rounded-xl bg-[#081322] p-6 panel-border space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-semibold text-white">
                    Automatic Stream Configuration
                  </h2>
                  <p className="text-xs text-[#94A3B8]">
                    Pick a platform to load its supported resolutions, FPS caps, and recommended ingest bitrate.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setTab('accounts')}
                  className="text-xs font-medium text-[#38BDF8] hover:text-[#93C5FD] whitespace-nowrap"
                >
                  Manage Accounts
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
                <label className="block text-[#94A3B8]">
                  Target Platform
                  <select
                    value={autoConfigPlatform}
                    onChange={(e) => handleApplyPlatformConfig(e.target.value as LivePlatformId)}
                    className="mt-1 w-full rounded-lg bg-[#060F1E] px-3 py-2 text-xs text-white panel-border"
                  >
                    {providers
                      .filter((p) => p.id !== 'google')
                      .map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                  </select>
                </label>
                <label className="block text-[#94A3B8]">
                  Resolution
                  <select
                    value={config.resolution}
                    onChange={(e) =>
                      setConfig((c) => ({
                        ...c,
                        resolution: e.target.value as LiveStreamConfig['resolution'],
                      }))
                    }
                    className="mt-1 w-full rounded-lg bg-[#060F1E] px-3 py-2 text-xs text-white panel-border"
                  >
                    {(
                      providers.find((p) => p.id === autoConfigPlatform)?.recommendedConfig
                        .supportedResolutions || ['720p', '1080p', '1440p', '2160p']
                    ).map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block text-[#94A3B8]">
                  FPS
                  <select
                    value={config.fps}
                    onChange={(e) =>
                      setConfig((c) => ({
                        ...c,
                        fps: Number(e.target.value) as LiveStreamConfig['fps'],
                      }))
                    }
                    className="mt-1 w-full rounded-lg bg-[#060F1E] px-3 py-2 text-xs text-white panel-border"
                  >
                    {(
                      providers.find((p) => p.id === autoConfigPlatform)?.recommendedConfig
                        .supportedFps || [30, 60]
                    ).map((f) => (
                      <option key={f} value={f}>
                        {f} FPS
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block text-[#94A3B8]">
                  Bitrate (Mbps)
                  <input
                    type="number"
                    min={2}
                    max={80}
                    value={config.bitrateMbps}
                    onChange={(e) =>
                      setConfig((c) => ({
                        ...c,
                        bitrateMbps: Math.max(2, Math.min(80, Number(e.target.value) || 6)),
                        customBitrate: true,
                      }))
                    }
                    className="mt-1 w-full rounded-lg bg-[#060F1E] px-3 py-2 font-mono tabular-nums text-xs text-white panel-border"
                  />
                </label>
              </div>

              {providers.find((p) => p.id === autoConfigPlatform) && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[#060F1E] px-3.5 py-2.5 panel-border text-[11px] text-[#94A3B8]">
                  <span>
                    {providers.find((p) => p.id === autoConfigPlatform)?.recommendedConfig.notes}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleApplyPlatformConfig(autoConfigPlatform)}
                    className="inline-flex items-center gap-1 text-[#38BDF8] hover:text-white whitespace-nowrap"
                  >
                    <Sliders className="h-3 w-3" />
                    Re-apply Optimal
                  </button>
                </div>
              )}
            </div>

            {/* Multi-Destination Selection & Connected Accounts */}
            <div className="rounded-xl bg-[#081322] p-6 panel-border space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-semibold text-white">
                    Connected Platforms &amp; Multi-Destination Output
                  </h2>
                  <p className="text-xs text-[#94A3B8]">
                    Select verified destinations to stream simultaneously via single-encode FFmpeg output.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {destinations.length > 0 && (
                    <button
                      type="button"
                      disabled={validatingDests}
                      onClick={handleValidateDestinations}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#112540] px-3 py-1.5 text-xs font-medium text-white panel-border hover:bg-[#1E2940] disabled:opacity-60 whitespace-nowrap"
                    >
                      <Activity className="h-3.5 w-3.5 text-[#4ADE80]" />
                      {validatingDests ? 'Validating...' : 'Check Health'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setTab('accounts')}
                    className="rounded-lg bg-[#0EA5E9] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#0284C7] whitespace-nowrap"
                  >
                    Connect Platform
                  </button>
                </div>
              </div>

              {(accounts.length > 0 || studioLinkedPlatforms.length > 0) && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {accounts.map((acc) => {
                    const chipAvatar = acc.avatarUrl || authUser?.avatarUrl;
                    return (
                      <div
                        key={`${acc.platform}-${acc.accountId}`}
                        className="flex items-center justify-between gap-2.5 rounded-lg bg-[#060F1E] px-3 py-2.5 panel-border"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          {chipAvatar ? (
                            <div className="relative shrink-0">
                              <img
                                src={chipAvatar}
                                alt={acc.displayName}
                                referrerPolicy="no-referrer"
                                className="h-8 w-8 rounded-full object-cover border border-white/15"
                              />
                              <span className="absolute -bottom-1 -right-1">
                                <PlatformLogo platform={acc.platform} className="h-4 w-4 rounded" />
                              </span>
                            </div>
                          ) : (
                            <PlatformLogo platform={acc.platform} className="h-8 w-8" />
                          )}
                          <div className="min-w-0">
                            <p className="text-xs font-medium text-white truncate">{acc.displayName}</p>
                            <p className="text-[11px] text-[#64748B] truncate">{acc.handle}</p>
                          </div>
                        </div>
                        {acc.platform === 'google' ? (
                          <span
                            className={`inline-flex items-center rounded-md border px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                              acc.status === 'expired'
                                ? 'bg-[#DC2626]/12 border-[#DC2626]/30 text-[#FB7185]'
                                : 'bg-[#16A34A]/12 border-[#16A34A]/30 text-[#4ADE80]'
                            }`}
                          >
                            {acc.status === 'expired' ? 'Identity expired' : 'Identity verified'}
                          </span>
                        ) : (
                          <EligibilityStatusTag status={acc.eligibility?.status || 'manual_verification'} />
                        )}
                      </div>
                    );
                  })}
                  {studioLinkedPlatforms
                    .filter((pid) => !accounts.some((a) => a.platform === pid))
                    .map((pid) => {
                      const pInfo = providers.find((p) => p.id === pid);
                      const prefAspect: '16:9' | '9:16' =
                        pid === 'tiktok' || pid === 'instagram' ? '9:16' : '16:9';
                      return (
                        <div
                          key={`studio-${pid}`}
                          className="flex items-center justify-between gap-2.5 rounded-lg bg-[#060F1E] px-3 py-2.5 panel-border"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            {authUser?.avatarUrl ? (
                              <div className="relative shrink-0">
                                <img
                                  src={authUser.avatarUrl}
                                  alt={authUser.displayName}
                                  referrerPolicy="no-referrer"
                                  className="h-8 w-8 rounded-full object-cover border border-white/15"
                                />
                                <span className="absolute -bottom-1 -right-1">
                                  <PlatformLogo platform={pid} className="h-4 w-4 rounded" />
                                </span>
                              </div>
                            ) : (
                              <PlatformLogo platform={pid} className="h-8 w-8" />
                            )}
                            <div className="min-w-0">
                              <p className="text-xs font-medium text-white truncate">
                                {pInfo?.name || pid}
                              </p>
                              <p className="text-[11px] text-[#64748B] truncate">
                                {authUser?.displayName || 'Creator'} · {prefAspect} Studio Stage
                              </p>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleOpenStudioStage(pid, prefAspect)}
                            className="inline-flex items-center gap-1 rounded-md bg-[#112540] px-2.5 py-1 text-[11px] font-medium text-[#38BDF8] hover:text-white panel-border whitespace-nowrap"
                          >
                            Open Stage
                          </button>
                        </div>
                      );
                    })}
                </div>
              )}

              {destinations.length === 0 ? (
                <div className="rounded-lg bg-[#060F1E] p-8 text-center panel-border space-y-3">
                  <p className="text-sm font-medium text-[#E2E8F0]">No broadcast destinations ready</p>
                  <p className="text-xs text-[#64748B]">
                    Connect YouTube or Twitch via OAuth to auto-discover keys, or add Kick,
                    Instagram Live, or Custom RTMP/RTMPS endpoints in Social Accounts.
                  </p>
                  <button
                    type="button"
                    onClick={() => setTab('accounts')}
                    className="rounded-lg bg-[#0EA5E9] px-4 py-2 text-xs font-medium text-white hover:bg-[#0284C7]"
                  >
                    Open Social Accounts Hub
                  </button>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {destinations.map((dest) => {
                    const isLive = session?.active && session.activeDestinationIds.includes(dest.id);
                    const destErr = session?.errors?.[dest.id];
                    return (
                      <div
                        key={dest.id}
                        className={`flex flex-wrap items-center justify-between gap-3 rounded-lg p-4 ${
                          dest.enabled
                            ? 'bg-[#121D33] accent-focus-border'
                            : 'bg-[#0D1D34] panel-border'
                        }`}
                      >
                        <label className="flex items-center gap-3 cursor-pointer min-w-0">
                          <input
                            type="checkbox"
                            checked={dest.enabled}
                            onChange={(e) => handleToggleDestination(dest.id, e.target.checked)}
                            className="h-4 w-4 rounded accent-[#0EA5E9]"
                          />
                          <PlatformLogo platform={dest.platformType} className="h-8 w-8" />
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-white truncate">
                              {dest.platformName}
                            </p>
                            <p className="text-[11px] font-mono tabular-nums text-[#94A3B8]">
                              {dest.resolution} · {dest.fps} FPS · {dest.bitrateMbps} Mbps · Key{' '}
                              {dest.maskedKey}
                            </p>
                            {destErr ? (
                              <p className="mt-0.5 text-[11px] text-[#F87171]">{destErr}</p>
                            ) : dest.healthMessage ? (
                              <p className="mt-0.5 text-[11px] text-[#94A3B8]">
                                {dest.healthMessage}
                              </p>
                            ) : null}
                          </div>
                        </label>
                        <div className="flex items-center gap-3 shrink-0">
                          <DestinationHealthTag status={dest.healthStatus} />
                          <span
                            className={`text-xs font-medium ${
                              isLive
                                ? 'text-[#4ADE80]'
                                : dest.enabled
                                  ? 'text-[#38BDF8]'
                                  : 'text-[#64748B]'
                            }`}
                          >
                            {isLive ? 'LIVE' : dest.enabled ? 'Selected' : 'Standby'}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {session?.note && (
                <div className="rounded-lg bg-[#060F1E] p-3.5 panel-border text-xs text-[#CBD5E1]">
                  {session.note}
                </div>
              )}
            </div>
          </div>

          <div className="xl:col-span-5 rounded-xl bg-[#081322] p-6 panel-border space-y-4">
            {/* Compact Live Mirror Preview */}
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-white">Live Source Preview</h3>
              {!stream && (
                <button
                  type="button"
                  onClick={onStartMirror}
                  className="rounded-lg bg-[#0EA5E9] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#0284C7] whitespace-nowrap"
                >
                  Connect Mirror Feed
                </button>
              )}
            </div>
            <div className="aspect-video w-full overflow-hidden rounded-lg bg-[#050B16] panel-border flex items-center justify-center relative">
              {stream ? (
                <video
                  ref={miniPreviewRef}
                  autoPlay
                  playsInline
                  muted
                  className="h-full w-full object-contain"
                />
              ) : (
                <div className="text-center px-4">
                  <MonitorPlay className="h-6 w-6 text-[#475569] mx-auto mb-2" />
                  <p className="text-xs text-[#94A3B8]">
                    Mirror source idle · Start Screen/Device Mirror to preview live feed
                  </p>
                </div>
              )}
            </div>

            <h3 className="text-sm font-semibold text-white pt-2">Pipeline Architecture</h3>
            <div className="rounded-lg bg-[#060F1E] p-4 panel-border font-mono text-xs text-[#CBD5E1] space-y-1.5">
              <p>Android Screen (Exclusive Mirror)</p>
              <p className="text-[#64748B]">  ↓ Single-Pass Encoder ({effectiveEncoder.toUpperCase()} · {config.codec.toUpperCase()})</p>
              <p className="text-[#64748B]">  ↓ FFmpeg Tee Muxer ({config.bitrateMbps} Mbps · {config.fps} FPS)</p>
              <p className="text-[#38BDF8]">
                {'  '}→ {enabledDestIds.length > 0 ? `${enabledDestIds.length} RTMP/RTMPS endpoints` : 'Configure destinations'}
              </p>
              {config.recordSimultaneously && (
                <p className="text-[#5EEAD4]">  → Local Archive (.{config.recordingContainer.toUpperCase()})</p>
              )}
            </div>
            <div className="text-xs text-[#94A3B8] space-y-1.5">
              <p>Host FFmpeg status: {session?.ffmpegAvailable ? 'Available on host' : 'Export script for desktop FFmpeg'}</p>
              <p>Auto-reconnect: {config.autoReconnect ? 'Enabled' : 'Disabled'}</p>
              <p>Simultaneous recording: {config.recordSimultaneously ? `Enabled (${config.recordingContainer.toUpperCase()})` : 'Off'}</p>
            </div>

            {/* Public Shareable Viewer Links */}
            <div className="pt-4 border-t border-white/8 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Share2 className="h-3.5 w-3.5 text-[#38BDF8]" />
                  <h4 className="text-xs font-semibold text-white">Public Viewer Links</h4>
                </div>
                {effectivePlan && !effectivePlan.entitlements.publicViewerLinks && (
                  <span className="inline-flex items-center gap-1 text-[10px] text-amber-400">
                    <Lock className="h-3 w-3" />
                    Standard+
                  </span>
                )}
              </div>
              <p className="text-[11px] text-[#64748B]">
                Share a read-only broadcast status page with viewers without requiring login.
              </p>
              <form onSubmit={handleCreateViewerLink} className="space-y-2 text-xs">
                <input
                  type="text"
                  value={newLinkTitle}
                  onChange={(e) => setNewLinkTitle(e.target.value)}
                  placeholder="Session title (e.g. Evening Rank Push)"
                  className="w-full rounded-lg bg-[#060F1E] px-3 py-1.5 text-white placeholder-[#475569] panel-border"
                />
                <input
                  type="text"
                  value={newLinkDesc}
                  onChange={(e) => setNewLinkDesc(e.target.value)}
                  placeholder="Optional description for viewers"
                  className="w-full rounded-lg bg-[#060F1E] px-3 py-1.5 text-white placeholder-[#475569] panel-border"
                />
                <button
                  type="submit"
                  disabled={creatingLink}
                  className="w-full rounded-lg bg-[#112540] hover:bg-[#1E2940] px-3 py-1.5 text-xs font-medium text-white panel-border disabled:opacity-50 cursor-pointer"
                >
                  {creatingLink ? 'Creating…' : 'Generate Viewer Link'}
                </button>
              </form>
              {viewerLinks.filter((l) => l.active).length > 0 && (
                <div className="space-y-1.5 max-h-36 overflow-y-auto">
                  {viewerLinks
                    .filter((l) => l.active)
                    .map((link) => {
                      const shareUrl = `${window.location.origin}/?watch=${encodeURIComponent(link.token)}`;
                      return (
                        <div
                          key={link.token}
                          className="flex items-center justify-between gap-2 rounded-lg bg-[#060F1E] px-2.5 py-2 panel-border text-[11px]"
                        >
                          <div className="min-w-0">
                            <p className="font-medium text-white truncate">{link.title}</p>
                            <p className="font-mono text-[10px] text-[#64748B] tabular-nums">
                              {link.views} views · {link.resolution} · {link.fps} FPS
                            </p>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                navigator.clipboard?.writeText(shareUrl).then(() => {
                                  onNotify('Copied public viewer URL.', 'info');
                                });
                              }}
                              title="Copy link"
                              className="p-1 text-slate-300 hover:text-white cursor-pointer"
                            >
                              <Copy className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRevokeViewerLink(link.token)}
                              title="Revoke link"
                              className="p-1 text-slate-400 hover:text-rose-400 cursor-pointer"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {tab === 'setup' && (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
          <div className="xl:col-span-7 rounded-xl bg-[#081322] p-6 panel-border space-y-4 text-xs">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-white">Stream Metadata</h2>
              <button
                type="button"
                onClick={loadYoutubeBroadcasts}
                className="inline-flex items-center gap-1.5 text-xs text-[#38BDF8] hover:text-[#93C5FD]"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Sync YouTube Events
              </button>
            </div>
            <label className="block text-[#94A3B8]">
              Stream Title
              <input
                type="text"
                value={metadata.title}
                onChange={(e) => setMetadata((m) => ({ ...m, title: e.target.value }))}
                className="mt-1 w-full rounded-lg bg-[#060F1E] px-3 py-2 text-sm text-white panel-border"
              />
            </label>
            <label className="block text-[#94A3B8]">
              Description
              <textarea
                rows={3}
                value={metadata.description}
                onChange={(e) => setMetadata((m) => ({ ...m, description: e.target.value }))}
                className="mt-1 w-full rounded-lg bg-[#060F1E] px-3 py-2 text-xs text-white panel-border"
              />
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block text-[#94A3B8]">
                Category
                <select
                  value={metadata.category}
                  onChange={(e) => setMetadata((m) => ({ ...m, category: e.target.value }))}
                  className="mt-1 w-full rounded-lg bg-[#060F1E] px-3 py-2 text-xs text-white panel-border"
                >
                  <option>Gaming</option>
                  <option>Tech & Tutorials</option>
                  <option>Just Chatting</option>
                  <option>Music</option>
                  <option>Education</option>
                </select>
              </label>
              <label className="block text-[#94A3B8]">
                Game Name
                <input
                  type="text"
                  value={metadata.gameName}
                  onChange={(e) => setMetadata((m) => ({ ...m, gameName: e.target.value }))}
                  placeholder="Optional game title"
                  className="mt-1 w-full rounded-lg bg-[#060F1E] px-3 py-2 text-xs text-white panel-border"
                />
              </label>
              <label className="block text-[#94A3B8]">
                Privacy
                <select
                  value={metadata.privacy}
                  onChange={(e) =>
                    setMetadata((m) => ({ ...m, privacy: e.target.value as LiveStreamMetadata['privacy'] }))
                  }
                  className="mt-1 w-full rounded-lg bg-[#060F1E] px-3 py-2 text-xs text-white panel-border"
                >
                  <option value="public">Public</option>
                  <option value="unlisted">Unlisted</option>
                  <option value="private">Private</option>
                </select>
              </label>
              <label className="block text-[#94A3B8]">
                Audience
                <select
                  value={metadata.audience}
                  onChange={(e) =>
                    setMetadata((m) => ({ ...m, audience: e.target.value as LiveStreamMetadata['audience'] }))
                  }
                  className="mt-1 w-full rounded-lg bg-[#060F1E] px-3 py-2 text-xs text-white panel-border"
                >
                  <option value="not-made-for-kids">Not made for kids</option>
                  <option value="made-for-kids">Made for kids</option>
                </select>
              </label>
              <label className="block text-[#94A3B8]">
                Tags (comma-separated)
                <input
                  type="text"
                  value={metadata.tags}
                  onChange={(e) => setMetadata((m) => ({ ...m, tags: e.target.value }))}
                  className="mt-1 w-full rounded-lg bg-[#060F1E] px-3 py-2 text-xs text-white panel-border"
                />
              </label>
              <label className="block text-[#94A3B8]">
                Schedule Event
                <input
                  type="datetime-local"
                  value={metadata.scheduledAt}
                  onChange={(e) => setMetadata((m) => ({ ...m, scheduledAt: e.target.value }))}
                  className="mt-1 w-full rounded-lg bg-[#060F1E] px-3 py-2 text-xs text-white panel-border"
                />
              </label>
            </div>
          </div>

          <div className="xl:col-span-5 rounded-xl bg-[#081322] p-6 panel-border space-y-4">
            <h3 className="text-sm font-semibold text-white">Thumbnail</h3>
            <div className="aspect-video w-full overflow-hidden rounded-lg bg-[#060F1E] panel-border flex items-center justify-center">
              {metadata.thumbnailDataUrl ? (
                <img
                  src={metadata.thumbnailDataUrl}
                  alt="Stream thumbnail"
                  className="h-full w-full object-cover"
                />
              ) : (
                <p className="text-xs text-[#64748B]">1280×720 thumbnail preview</p>
              )}
            </div>
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg bg-[#112540] px-4 py-2 text-xs font-medium text-white panel-border hover:bg-[#1E2940]">
              <Upload className="h-3.5 w-3.5" />
              Upload Thumbnail
              <input type="file" accept="image/*" onChange={handleThumbnailUpload} className="hidden" />
            </label>

            <div className="pt-4 border-t border-white/8 space-y-3">
              <div>
                <h4 className="text-xs font-semibold text-white">Saved Streaming Profiles</h4>
                <p className="text-[11px] text-[#64748B]">
                  Store resolution, bitrate, encoder, and metadata presets locally.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={profileName}
                  onChange={(e) => setProfileName(e.target.value)}
                  placeholder="e.g. 1080p60 Gaming"
                  className="flex-1 min-w-0 rounded-lg bg-[#060F1E] px-3 py-1.5 text-xs text-white panel-border"
                />
                <button
                  type="button"
                  onClick={handleSaveProfile}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#0EA5E9] hover:bg-[#0284C7] px-3 py-1.5 text-xs font-medium text-white whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Save className="h-3.5 w-3.5" />
                  Save
                </button>
              </div>
              {profiles.length > 0 && (
                <div className="space-y-1.5 max-h-40 overflow-y-auto">
                  {profiles.map((p) => (
                    <div
                      key={p.id}
                      className="flex items-center justify-between gap-2 rounded-lg bg-[#060F1E] px-3 py-2 panel-border text-xs"
                    >
                      <div className="min-w-0">
                        <p className="font-medium text-slate-100 truncate">{p.name}</p>
                        <p className="font-mono text-[10px] text-[#64748B] tabular-nums">
                          {p.config.resolution} · {p.config.fps} FPS · {p.config.bitrateMbps} Mbps
                        </p>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleLoadProfile(p)}
                          className="rounded-md bg-[#112540] hover:bg-[#1E2940] px-2 py-1 text-[11px] text-slate-200 cursor-pointer"
                        >
                          Load
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteProfile(p.id)}
                          aria-label={`Delete ${p.name}`}
                          className="rounded-md p-1 text-slate-400 hover:text-rose-400 cursor-pointer"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {tab === 'preview' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-[#94A3B8]">Studio Stage Preset:</span>
              {(
                [
                  { id: 'tiktok', label: 'TikTok 9:16', aspect: '9:16' },
                  { id: 'instagram', label: 'Instagram 9:16', aspect: '9:16' },
                  { id: 'youtube', label: 'YouTube 16:9', aspect: '16:9' },
                  { id: 'twitch', label: 'Twitch 16:9', aspect: '16:9' },
                ] as Array<{ id: LivePlatformId; label: string; aspect: '16:9' | '9:16' }>
              ).map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => handleOpenStudioStage(preset.id, preset.aspect)}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-medium transition-colors panel-border ${
                    autoConfigPlatform === preset.id && stageAspectMode === preset.aspect
                      ? 'bg-[#112540] text-white accent-focus-border'
                      : 'bg-[#081322] text-[#94A3B8] hover:text-white'
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>
            {!stream && (
              <button
                type="button"
                onClick={onStartMirror}
                className="rounded-lg bg-[#0EA5E9] px-4 py-2 text-xs font-medium text-white hover:bg-[#0284C7]"
              >
                Start Live Mirror Source
              </button>
            )}
          </div>
          <LiveOverlayEditor
            stream={stream}
            telemetry={telemetry}
            metadata={metadata}
            overlays={overlays}
            chatMessages={chatMessages}
            onChangeOverlays={setOverlays}
            onResetOverlays={() => setOverlays(DEFAULT_OVERLAY_ELEMENTS)}
            editable={false}
            aspectMode={stageAspectMode}
            onChangeAspectMode={setStageAspectMode}
            creatorAvatarUrl={authUser?.avatarUrl || accounts[0]?.avatarUrl || null}
            creatorName={authUser?.displayName}
            onNotify={onNotify}
          />
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6 rounded-xl bg-[#081322] p-4 panel-border text-xs">
            <div>
              <p className="text-[#64748B]">Resolution</p>
              <p className="mt-1 font-mono tabular-nums text-white">
                {stream ? `${telemetry.width}×${telemetry.height}` : config.resolution}
              </p>
            </div>
            <div>
              <p className="text-[#64748B]">FPS</p>
              <p className="mt-1 font-mono tabular-nums text-white">
                {stream ? telemetry.currentFps : config.fps}
              </p>
            </div>
            <div>
              <p className="text-[#64748B]">Bitrate</p>
              <p className="mt-1 font-mono tabular-nums text-white">{config.bitrateMbps} Mbps</p>
            </div>
            <div>
              <p className="text-[#64748B]">Dropped Frames</p>
              <p className="mt-1 font-mono tabular-nums text-white">
                {stream ? telemetry.droppedFrames : '—'}
              </p>
            </div>
            <div>
              <p className="text-[#64748B]">Encoder</p>
              <p className="mt-1 font-mono text-white">{effectiveEncoder.toUpperCase()}</p>
            </div>
            <div>
              <p className="text-[#64748B]">Duration</p>
              <p className="mt-1 font-mono tabular-nums text-white">
                {session?.active ? formatDuration(session.elapsedSec) : '00:00'}
              </p>
            </div>
          </div>
        </div>
      )}

      {tab === 'chat' && (
        <div className="rounded-xl bg-[#081322] p-6 panel-border space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-white">Unified Live Chat Dashboard</h2>
              <p className="text-xs text-[#94A3B8]">
                Connect official platform OAuth accounts to read live chat messages. No simulated messages are shown.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={loadYoutubeBroadcasts}
                className="rounded-lg bg-[#112540] px-3 py-1.5 text-xs font-medium text-white panel-border hover:bg-[#1E2940]"
              >
                Load YouTube Events
              </button>
              <button
                type="button"
                disabled={chatBusy || !selectedLiveChatId}
                onClick={fetchYoutubeChat}
                className="rounded-lg bg-[#0EA5E9] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#0284C7] disabled:opacity-50"
              >
                {chatBusy ? 'Syncing...' : 'Refresh Chat'}
              </button>
            </div>
          </div>

          {youtubeBroadcasts.length > 0 && (
            <select
              value={selectedLiveChatId}
              onChange={(e) => setSelectedLiveChatId(e.target.value)}
              className="rounded-lg bg-[#060F1E] px-3 py-2 text-xs text-white panel-border"
            >
              {youtubeBroadcasts.map((b) => (
                <option key={b.id} value={b.snippet?.liveChatId || ''}>
                  {b.snippet?.title || b.id}
                </option>
              ))}
            </select>
          )}

          <div className="flex flex-wrap items-center gap-2">
            {(['all', 'youtube', 'twitch', 'facebook', 'tiktok', 'kick', 'instagram'] as const).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setChatFilter(p)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium capitalize ${
                  chatFilter === p
                    ? 'bg-[#1D273B] text-white'
                    : 'bg-[#060F1E] text-[#94A3B8] panel-border'
                }`}
              >
                {p}
              </button>
            ))}
            <input
              type="text"
              value={chatSearch}
              onChange={(e) => setChatSearch(e.target.value)}
              placeholder="Filter messages..."
              className="rounded-lg bg-[#060F1E] px-3 py-1.5 text-xs text-white placeholder-[#475569] panel-border"
            />
          </div>

          <div className="min-h-[260px] rounded-lg bg-[#060F1E] p-4 panel-border space-y-2.5">
            {filteredChat.length === 0 ? (
              <div className="flex h-[220px] flex-col items-center justify-center text-center">
                <MessageSquare className="h-6 w-6 text-[#475569] mb-2" />
                <p className="text-sm font-medium text-[#CBD5E1]">No live chat messages yet</p>
                <p className="mt-1 text-xs text-[#64748B] max-w-md">
                  Connect YouTube Live (or configure Twitch/Facebook/TikTok API access) to stream verified chat messages into this dashboard and the overlay chat widget.
                </p>
              </div>
            ) : (
              filteredChat.map((msg) => (
                <div key={msg.id} className="flex items-start justify-between gap-3 text-xs border-b border-white/6 pb-2">
                  <div>
                    <span className="font-semibold text-[#38BDF8] capitalize">{msg.platform}</span>
                    <span className="mx-1.5 text-[#475569]">·</span>
                    <span className="font-semibold text-white">{msg.author}</span>
                    <p className="mt-0.5 text-[#CBD5E1]">{msg.text}</p>
                  </div>
                  <span className="font-mono text-[11px] tabular-nums text-[#64748B] shrink-0">
                    {new Date(msg.timestamp).toLocaleTimeString()}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {tab === 'overlays' && (
        <LiveOverlayEditor
          stream={stream}
          telemetry={telemetry}
          metadata={metadata}
          overlays={overlays}
          chatMessages={chatMessages}
          onChangeOverlays={setOverlays}
          onResetOverlays={() => {
            setOverlays(DEFAULT_OVERLAY_ELEMENTS);
            onNotify('Overlays reset to defaults.', 'info');
          }}
          aspectMode={stageAspectMode}
          onChangeAspectMode={setStageAspectMode}
          creatorAvatarUrl={authUser?.avatarUrl || accounts[0]?.avatarUrl || null}
          creatorName={authUser?.displayName}
          onNotify={onNotify}
        />
      )}

      {tab === 'audio' && (
        <LiveAudioMixer
          channels={mixerChannels}
          streamAudioLevel={telemetry.audioLevel}
          onChangeChannels={setMixerChannels}
          onNotify={onNotify}
        />
      )}

      {tab === 'recordings' && (
        <div className="space-y-4">
          <div className="rounded-xl bg-[#081322] p-5 panel-border flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <h2 className="text-base font-semibold text-white">Simultaneous Recording Manager</h2>
              <p className="text-xs text-[#94A3B8]">
                Target: {config.recordingContainer.toUpperCase()} · {config.recordingDirectoryLabel} ·{' '}
                {config.separateAudioTracks ? 'Separate audio tracks enabled' : 'Mixed stereo track'}
              </p>
            </div>
            <div className="flex items-center gap-3">
              <span className="font-mono text-xs tabular-nums text-[#CBD5E1]">
                {isRecording ? `REC ${formatDuration(recordingDuration)} · ${formatBytes(recordingBytes)}` : 'Idle'}
              </span>
              <button
                type="button"
                onClick={onToggleRecord}
                className={`rounded-lg px-4 py-2 text-xs font-medium text-white ${
                  isRecording ? 'bg-[#DC2626]' : 'bg-[#0EA5E9] hover:bg-[#0284C7]'
                }`}
              >
                {isRecording ? 'Stop Recording' : 'Start Recording'}
              </button>
            </div>
          </div>

          {recordings.length === 0 ? (
            <div className="rounded-xl bg-[#081322] p-10 text-center panel-border text-xs text-[#64748B]">
              Captured live recordings and screenshots appear here for download and management.
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
              {recordings.map((rec) => (
                <div key={rec.id} className="rounded-xl bg-[#081322] p-4 panel-border space-y-2">
                  <p className="text-xs font-medium text-white truncate">{rec.name}</p>
                  <p className="text-[11px] font-mono tabular-nums text-[#64748B]">
                    {formatBytes(rec.sizeBytes)} · {rec.resolution} · {rec.codec}
                  </p>
                  <div className="flex items-center gap-2 pt-1">
                    <a
                      href={rec.url}
                      download={rec.name}
                      className="rounded-md bg-[#112540] px-2.5 py-1 text-[11px] text-white panel-border"
                    >
                      Download
                    </a>
                    <button
                      type="button"
                      onClick={() => onDeleteRecording(rec.id)}
                      className="rounded-md p-1 text-[#94A3B8] hover:text-[#F87171]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'analytics' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <div className="rounded-xl bg-[#081322] p-5 panel-border">
              <p className="text-xs text-[#94A3B8]">Live FPS</p>
              <p className="mt-2 font-mono text-2xl font-medium tabular-nums text-white">
                {stream ? telemetry.currentFps : '—'}
              </p>
              <p className="mt-1 text-xs font-mono tabular-nums text-[#64748B]">
                Avg {stream ? telemetry.averageFps : '—'} FPS
              </p>
            </div>
            <div className="rounded-xl bg-[#081322] p-5 panel-border">
              <p className="text-xs text-[#94A3B8]">Dropped Frames</p>
              <p className="mt-2 font-mono text-2xl font-medium tabular-nums text-white">
                {stream ? telemetry.droppedFrames : '—'}
              </p>
              <p className="mt-1 text-xs text-[#64748B]">
                Reconnect count: {session?.reconnectCount ?? 0}
              </p>
            </div>
            <div className="rounded-xl bg-[#081322] p-5 panel-border">
              <p className="text-xs text-[#94A3B8]">Host CPU</p>
              <p className="mt-2 font-mono text-2xl font-medium tabular-nums text-white">
                {systemStatus ? `${systemStatus.cpu.usagePercent.toFixed(1)}%` : '—'}
              </p>
              <p className="mt-1 text-xs text-[#64748B]">
                Encoder: {effectiveEncoder.toUpperCase()}
              </p>
            </div>
            <div className="rounded-xl bg-[#081322] p-5 panel-border">
              <p className="text-xs text-[#94A3B8]">Configured Output</p>
              <p className="mt-2 font-mono text-2xl font-medium tabular-nums text-white">
                {config.bitrateMbps} Mbps
              </p>
              <p className="mt-1 text-xs text-[#64748B]">
                {enabledDestIds.length} active destinations
              </p>
            </div>
          </div>

          <div className="rounded-xl bg-[#081322] p-6 panel-border">
            <h3 className="text-sm font-semibold text-white">Recent Frame Rate Samples (Live)</h3>
            {fpsHistory.length === 0 ? (
              <p className="mt-4 text-xs text-[#64748B]">
                Start live mirroring to record real second-by-second frame rate samples.
              </p>
            ) : (
              <div className="mt-5 flex h-32 items-end gap-1.5">
                {fpsHistory.map((val, idx) => {
                  const pct = Math.max(4, Math.min(100, (val / Math.max(60, config.fps)) * 100));
                  return (
                    <div
                      key={idx}
                      style={{ height: `${pct}%` }}
                      title={`${val} FPS`}
                      className="flex-1 rounded-t bg-[#0EA5E9]/80"
                    />
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'settings' && (
        <div className="rounded-xl bg-[#081322] p-6 panel-border space-y-5">
          <div>
            <h2 className="text-base font-semibold text-white">Encoding & Broadcast Settings</h2>
            <p className="text-xs text-[#94A3B8]">
              Recommended encoder from detected GPU: <span className="font-mono text-white">{recommendedEncoder.toUpperCase()}</span>
            </p>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 text-xs">
            <label className="block text-[#94A3B8]">
              Resolution
              <select
                value={config.resolution}
                onChange={(e) =>
                  setConfig((c) => ({ ...c, resolution: e.target.value as LiveStreamConfig['resolution'] }))
                }
                className="mt-1 w-full rounded-lg bg-[#060F1E] px-3 py-2 text-xs text-white panel-border"
              >
                <option value="720p">720p</option>
                <option value="1080p">1080p</option>
                <option value="1440p">1440p</option>
                <option value="2160p">2160p (4K)</option>
              </select>
            </label>
            <label className="block text-[#94A3B8]">
              FPS
              <select
                value={config.fps}
                onChange={(e) =>
                  setConfig((c) => ({ ...c, fps: Number(e.target.value) as LiveStreamConfig['fps'] }))
                }
                className="mt-1 w-full rounded-lg bg-[#060F1E] px-3 py-2 text-xs text-white panel-border"
              >
                <option value={30}>30 FPS</option>
                <option value={60}>60 FPS</option>
                <option value={90}>90 FPS</option>
                <option value={120}>120 FPS</option>
              </select>
            </label>
            <label className="block text-[#94A3B8]">
              Bitrate (Mbps)
              <div className="mt-1 flex gap-2">
                <select
                  value={config.customBitrate ? 'custom' : String(config.bitrateMbps)}
                  onChange={(e) => {
                    if (e.target.value === 'custom') setConfig((c) => ({ ...c, customBitrate: true }));
                    else setConfig((c) => ({ ...c, bitrateMbps: Number(e.target.value), customBitrate: false }));
                  }}
                  className="w-1/2 rounded-lg bg-[#060F1E] px-2 py-2 text-xs text-white panel-border"
                >
                  {[2, 4, 6, 8, 12, 20].map((v) => (
                    <option key={v} value={v}>
                      {v} Mbps
                    </option>
                  ))}
                  <option value="custom">Custom</option>
                </select>
                <input
                  type="number"
                  min={2}
                  max={80}
                  value={config.bitrateMbps}
                  onChange={(e) =>
                    setConfig((c) => ({
                      ...c,
                      bitrateMbps: Math.max(2, Math.min(80, Number(e.target.value) || 6)),
                      customBitrate: true,
                    }))
                  }
                  className="w-1/2 rounded-lg bg-[#060F1E] px-2 py-2 font-mono tabular-nums text-xs text-white panel-border"
                />
              </div>
            </label>
            <label className="block text-[#94A3B8]">
              Hardware Encoder
              <select
                value={config.encoder}
                disabled={config.autoEncoder}
                onChange={(e) =>
                  setConfig((c) => ({ ...c, encoder: e.target.value as LiveEncoderId }))
                }
                className="mt-1 w-full rounded-lg bg-[#060F1E] px-3 py-2 text-xs text-white panel-border disabled:opacity-50"
              >
                <option value="nvenc">NVIDIA NVENC</option>
                <option value="qsv">Intel Quick Sync</option>
                <option value="amf">AMD Hardware (AMF)</option>
                <option value="software">Software (x264/x265)</option>
              </select>
            </label>
            <label className="block text-[#94A3B8]">
              Codec
              <select
                value={config.codec}
                onChange={(e) =>
                  setConfig((c) => ({ ...c, codec: e.target.value as LiveCodecId }))
                }
                className="mt-1 w-full rounded-lg bg-[#060F1E] px-3 py-2 text-xs text-white panel-border"
              >
                <option value="h264">H.264 (Widest support)</option>
                <option value="hevc">HEVC / H.265</option>
                <option value="av1">AV1</option>
              </select>
            </label>
            <label className="block text-[#94A3B8]">
              Recording Container
              <select
                value={config.recordingContainer}
                onChange={(e) =>
                  setConfig((c) => ({
                    ...c,
                    recordingContainer: e.target.value as 'mp4' | 'mkv',
                  }))
                }
                className="mt-1 w-full rounded-lg bg-[#060F1E] px-3 py-2 text-xs text-white panel-border"
              >
                <option value="mp4">MP4</option>
                <option value="mkv">MKV (Crash-safe recovery)</option>
              </select>
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-4 border-t border-white/8 text-xs text-[#CBD5E1]">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={config.autoEncoder}
                onChange={(e) => setConfig((c) => ({ ...c, autoEncoder: e.target.checked }))}
                className="h-4 w-4 rounded accent-[#0EA5E9]"
              />
              Auto-select compatible hardware encoder
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={config.autoReconnect}
                onChange={(e) => setConfig((c) => ({ ...c, autoReconnect: e.target.checked }))}
                className="h-4 w-4 rounded accent-[#0EA5E9]"
              />
              Auto-reconnect on network interruption
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={config.recordSimultaneously}
                onChange={(e) =>
                  setConfig((c) => ({ ...c, recordSimultaneously: e.target.checked }))
                }
                className="h-4 w-4 rounded accent-[#0D9488]"
              />
              Record locally while streaming live
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={config.separateAudioTracks}
                onChange={(e) =>
                  setConfig((c) => ({ ...c, separateAudioTracks: e.target.checked }))
                }
                className="h-4 w-4 rounded accent-[#0D9488]"
              />
              Save separate audio tracks (FFmpeg profile)
            </label>
          </div>
        </div>
      )}
    </div>
  );
};
