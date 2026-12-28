export type NavSection =
  | 'dashboard'
  | 'connect'
  | 'mirror'
  | 'live-studio'
  | 'recording'
  | 'transfer'
  | 'download'
  | 'profile'
  | 'subscription'
  | 'admin'
  | 'settings'
  | 'about';

export type ConnectionMethod = 'usb' | 'wifi' | 'wireless-adb' | 'bluetooth';

export type ResolutionPreset =
  | 'auto'
  | 'original'
  | '360p'
  | '480p'
  | '720p'
  | '1080p'
  | '1440p'
  | '2160p';
export type FpsPreset = 15 | 24 | 30 | 45 | 60 | 90 | 120;
export type VideoCodec = 'h264' | 'h265' | 'av1';
export type PerformanceProfile = 'auto' | 'quality' | 'balanced' | 'low-latency';
export type QualityPresetId =
  | 'ultra-low'
  | 'low'
  | 'medium'
  | 'high'
  | 'very-high'
  | 'ultra'
  | 'custom';
export type DisplayScaleMode = 'fit' | 'original' | 'stretch';

export interface VideoQualitySettings {
  resolution: ResolutionPreset;
  fps: FpsPreset;
  bitrateMbps: number;
  customBitrate: boolean;
  codec: VideoCodec;
  hardwareAcceleration: boolean;
  adaptiveBitrate: boolean;
  adaptiveResolution: boolean;
  lowLatencyMode: boolean;
  framePacing: boolean;
  colorAccuracy: boolean;
  preserveAspectRatio: boolean;
  performanceProfile?: PerformanceProfile;
  qualityPreset?: QualityPresetId;
  displayScaleMode?: DisplayScaleMode;
}

export interface DeviceHardwareProfile {
  manufacturer: string;
  model: string;
  brandKey: string;
  androidVersion: string;
  sdkInt: number | null;
  nativeWidth: number;
  nativeHeight: number;
  maxRefreshRate: number;
  memoryMb: number | null;
  supportedCodecs: string[];
  safeMaxSize: number;
  safeMaxBitrateMbps: number;
  align16Required: boolean;
  note: string;
}

export interface AudioSettings {
  muted: boolean;
  volume: number;
  outputDeviceId: string;
  source: 'stream' | 'microphone' | 'none';
  syncOffsetMs: number;
}

export interface AppPreferences {
  startupSection: NavSection;
  defaultConnection: ConnectionMethod;
  autoReconnect: boolean;
  accentColor: 'blue' | 'violet';
  language: string;
  recordingFormat: 'auto' | 'mp4' | 'webm';
  recordingSaveLabel: string;
  reduceAnimationsInGaming: boolean;
}

export interface TrustedDevice {
  id: string;
  name: string;
  model: string;
  manufacturer: string;
  androidVersion: string;
  resolution: string;
  batteryLevel: number | null;
  connectionType: ConnectionMethod;
  endpoint: string;
  lastConnectedAt: string;
  trusted: boolean;
}

export interface KeyMapBinding {
  id: string;
  key: string;
  label: string;
  xPercent: number;
  yPercent: number;
  actionType: 'tap' | 'hold' | 'dpad';
}

export interface CapturedRecording {
  id: string;
  name: string;
  url: string;
  sizeBytes: number;
  durationSec: number;
  codec: string;
  resolution: string;
  fps: number;
  createdAt: string;
  kind: 'video' | 'screenshot';
}

export interface TransferFileRecord {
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

export interface ActiveUploadItem {
  id: string;
  name: string;
  size: number;
  progress: number;
  speedMbps: number;
  status: 'uploading' | 'error' | 'cancelled';
  error?: string;
  direction: 'pc-to-android' | 'android-to-pc';
  file: File;
}

export interface SystemStatus {
  timestamp: string;
  platform: string;
  arch: string;
  hostname: string;
  uptimeSeconds: number;
  cpu: {
    model: string;
    cores: number;
    usagePercent: number;
  };
  memory: {
    totalBytes: number;
    usedBytes: number;
    freeBytes: number;
    usagePercent: number;
  };
  networks: Array<{
    name: string;
    address: string;
    cidr: string | null;
    internal: boolean;
    kind?: 'wifi' | 'ethernet' | 'tether' | 'vpn' | 'virtual' | 'loopback' | 'unknown';
    isPrivateLan?: boolean;
    isRoutableLan?: boolean;
    subnetPrefix?: string | null;
  }>;
  hasActiveLan?: boolean;
  networkDiagnostic?: string;
  networkRemediation?: string[];
  adb: {
    available: boolean;
    version: string | null;
    pathHint: string;
  };
  gpuNote: string;
}

export interface AdbDeviceSummary {
  serial: string;
  state: string;
  model: string;
  device: string;
  product: string;
  transport: 'usb' | 'wireless';
}

export interface PipelineLogEntry {
  at: string;
  captureFps: number;
  receivedFps: number;
  displayedFps: number;
  pipelineDelayMs: number;
  droppedFrames: number;
  queueSize: number;
  bitrateMbps: number;
  event?: string;
}

export interface StreamTelemetry {
  active: boolean;
  sourceLabel: string;
  width: number;
  height: number;
  currentFps: number;
  averageFps: number;
  captureFps?: number;
  receivedFps?: number;
  displayedFps?: number;
  pipelineDelayMs?: number | null;
  pipelineLogs?: PipelineLogEntry[];
  droppedFrames: number;
  totalFrames: number;
  frameTimeMs: number;
  estimatedBitrateMbps: number;
  measuredBitrateMbps?: number | null;
  decodeQueueSize?: number | null;
  decodeTimeMs?: number | null;
  codec?: string | null;
  decoderMode?: 'hardware' | 'software' | 'unknown';
  transportMode?: 'h264-ws' | 'webrtc' | 'frame-fallback' | 'webusb' | 'screen-capture' | null;
  warnings?: string[];
  audioActive: boolean;
  audioLevel: number;
  audioLatencyMs?: number | null;
  audioStatus?: string;
  captureStartedAt: number | null;
  lastError: string | null;
}

export interface CodecCapability {
  codec: VideoCodec;
  label: string;
  decodeSupported: boolean;
  hardwareSmooth: boolean;
  recordSupported: boolean;
  maxDetectedResolution: ResolutionPreset;
  detail: string;
}

export interface HardwareCapabilities {
  webUsbSupported: boolean;
  webBluetoothSupported: boolean;
  displayMediaSupported: boolean;
  audioOutputSelectionSupported: boolean;
  clipboardApiSupported: boolean;
  cpuLogicalCores: number;
  deviceMemoryGb: number | null;
  gpuRenderer: string | null;
  networkDownlinkMbps: number | null;
  networkRttMs: number | null;
  networkEffectiveType: string | null;
  codecs: CodecCapability[];
}

export type OAuthPlatformId = 'google' | 'youtube' | 'facebook' | 'tiktok' | 'twitch';

export type LivePlatformId = OAuthPlatformId | 'kick' | 'instagram' | 'custom';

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

export type LiveStudioTab =
  | 'accounts'
  | 'setup'
  | 'multistream'
  | 'preview'
  | 'chat'
  | 'overlays'
  | 'audio'
  | 'recordings'
  | 'analytics'
  | 'settings';

export type LiveEncoderId = 'nvenc' | 'qsv' | 'amf' | 'software';
export type LiveCodecId = 'h264' | 'hevc' | 'av1';

export interface LiveProviderInfo {
  id: LivePlatformId;
  name: string;
  authMode: 'oauth' | 'preset_guide' | 'custom_rtmp';
  authStrategy?:
    | 'server_oauth'
    | 'firebase_google'
    | 'unconfigured_oauth'
    | 'preset_guide'
    | 'custom_rtmp';
  oauthSupported: boolean;
  configured: boolean;
  missingSecrets?: string[];
  callbackUrl: string;
  docsUrl: string;
  creatorDashboardUrl: string;
  scopes: string[];
  defaultRtmpUrl: string;
  manualRtmpSupported: boolean;
  restrictionNote: string;
  setupSteps: string[];
  recommendedConfig: PlatformRecommendedConfig;
}

export interface ConnectedSocialAccount {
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

export interface RtmpDestinationSummary {
  id: string;
  platformName: string;
  platformType: LivePlatformId;
  source?: 'oauth' | 'preset' | 'custom';
  linkedAccountId?: string;
  serverUrl: string;
  maskedKey: string;
  resolution: '720p' | '1080p' | '1440p' | '2160p';
  fps: 30 | 60 | 90 | 120;
  bitrateMbps: number;
  enabled: boolean;
  healthStatus?: 'unknown' | 'healthy' | 'warning' | 'error';
  healthMessage?: string | null;
  lastCheckedAt?: string | null;
  createdAt: string;
}

export interface LiveStreamConfig {
  resolution: '720p' | '1080p' | '1440p' | '2160p';
  fps: 30 | 60 | 90 | 120;
  bitrateMbps: number;
  customBitrate: boolean;
  encoder: LiveEncoderId;
  codec: LiveCodecId;
  autoEncoder: boolean;
  autoReconnect: boolean;
  recordSimultaneously: boolean;
  recordingContainer: 'mp4' | 'mkv';
  separateAudioTracks: boolean;
  recordingDirectoryLabel: string;
  saveRecoveryLog: boolean;
}

export interface LiveStreamMetadata {
  title: string;
  description: string;
  category: string;
  gameName: string;
  privacy: 'public' | 'unlisted' | 'private';
  audience: 'not-made-for-kids' | 'made-for-kids';
  tags: string;
  scheduledAt: string;
  thumbnailDataUrl: string | null;
}

export type OverlayElementKind =
  | 'title'
  | 'username'
  | 'social'
  | 'followers'
  | 'subscribers'
  | 'chat'
  | 'fps'
  | 'time'
  | 'text'
  | 'frame'
  | 'webcam'
  | 'logo'
  | 'alert';

export interface OverlayElement {
  id: string;
  kind: OverlayElementKind;
  label: string;
  content: string;
  xPercent: number;
  yPercent: number;
  widthPercent: number;
  heightPercent: number;
  opacity: number;
  visible: boolean;
  accentColor: string;
  animated: boolean;
}

export type AudioSourceKind =
  | 'android'
  | 'pc-mic'
  | 'usb-mic'
  | 'webcam-mic'
  | 'desktop';

export interface MixerChannelState {
  id: AudioSourceKind;
  label: string;
  volume: number;
  muted: boolean;
  monitoring: boolean;
  noiseSuppression: boolean;
  noiseGate: boolean;
  echoCancellation: boolean;
  delayMs: number;
  deviceId: string;
}

export interface UnifiedChatMessage {
  id: string;
  platform: LivePlatformId;
  author: string;
  text: string;
  timestamp: string;
  role?: 'owner' | 'moderator' | 'viewer';
}

export interface LiveSessionStatus {
  ffmpegAvailable: boolean;
  active: boolean;
  paused: boolean;
  startedAt: string | null;
  elapsedSec: number;
  activeDestinationIds: string[];
  errors: Record<string, string>;
  healthSummary?: Record<string, { status: string; message: string }>;
  reconnectCount: number;
  mode: 'idle' | 'local-preview' | 'script-ready' | 'ffmpeg-relay';
  note: string;
}

export type UserRole = 'admin' | 'user';

export type ProfileThemeAccent = 'blue' | 'violet' | 'emerald' | 'amber' | 'rose';

export interface AuthUser {
  id: string;
  username: string;
  email: string;
  displayName: string;
  role: UserRole;
  createdAt: string;
  lastLoginAt: string | null;
  bio?: string;
  emoji?: string;
  themeAccent?: ProfileThemeAccent;
  avatarUrl?: string | null;
  emailVerified?: boolean;
  loginOtpEnabled?: boolean;
  suspended?: boolean;
  suspendedReason?: string | null;
}

export interface AuthMeta {
  bootstrapRequired: boolean;
  allowPublicRegistration: boolean;
  requireLoginOtpGlobal?: boolean;
  userCount: number;
}

export interface UserSessionSummary {
  id: string;
  createdAt: string;
  expiresAt: string;
  rememberMe: boolean;
  userAgent: string;
  current: boolean;
}

export interface DesktopEngineStatus {
  platform: string;
  arch: string;
  adbAvailable: boolean;
  adbVersion: string | null;
  adbPath: string | null;
  scrcpyAvailable: boolean;
  scrcpyVersion: string | null;
  scrcpyPath: string | null;
  ffmpegAvailable: boolean;
  connectedDevicesCount: number;
  authorizedDevicesCount: number;
  unauthorizedDevicesCount: number;
  desktopPackageAvailable: boolean;
  runtimeMode: 'web-browser' | 'electron-desktop';
  installerNote: string;
}

export type MirrorWindowSizePreset =
  | 'fit'
  | '720x1280'
  | '1080x1920'
  | '1280x720'
  | '1920x1080'
  | 'custom';

export interface MirrorWindowDimensions {
  preset: MirrorWindowSizePreset;
  customWidth: number;
  customHeight: number;
}

export interface LiveStreamProfile {
  id: string;
  name: string;
  updatedAt: string;
  config: LiveStreamConfig;
  metadata: Omit<LiveStreamMetadata, 'thumbnailDataUrl'>;
}

export type PlanId = 'BASIC' | 'STANDARD' | 'PRO' | 'PRO_MAX';
export type SubscriptionStatus = 'active' | 'expired' | 'cancelled';
export type SubscriptionRenewalStatus = 'active' | 'cancelled' | 'expired' | 'none';
export type PaymentProvider = 'esewa' | 'khalti' | 'bank';
export type PaymentStatus =
  | 'pending'
  | 'processing'
  | 'successful'
  | 'failed'
  | 'expired'
  | 'refunded';
export type VerificationStatus =
  | 'awaiting_payment'
  | 'awaiting_merchant_api'
  | 'verifying'
  | 'verified'
  | 'rejected'
  | 'expired'
  | 'refunded';

export interface PlanEntitlements {
  maxResolution: '720p' | '1080p' | '1440p' | '2160p';
  maxFps: 30 | 60 | 90 | 120;
  wirelessMirroring: boolean;
  customBitrate: boolean;
  advancedAudio: boolean;
  advancedEncoding: boolean;
  multistream: boolean;
  customProfiles: boolean;
  publicViewerLinks: boolean;
  profileThemes: boolean;
  advancedAnalytics: boolean;
  prioritySupport: boolean;
}

export interface PlanDefinition {
  id: PlanId;
  name: string;
  tagline: string;
  priceNpr: number;
  billingDays: number;
  active: boolean;
  features: string[];
  entitlements: PlanEntitlements;
}

export interface SubscriptionHistoryEntry {
  at: string;
  event: string;
  fromPlan?: PlanId;
  toPlan: PlanId;
  note: string;
}

export interface UserSubscription {
  userId: string;
  planId: PlanId;
  role: PlanId;
  status: SubscriptionStatus;
  renewalStatus: SubscriptionRenewalStatus;
  startedAt: string;
  renewsAt: string | null;
  expiresAt: string | null;
  paymentReference: string | null;
  paymentStatus: PaymentStatus | 'none';
  cancelAtPeriodEnd: boolean;
  history: SubscriptionHistoryEntry[];
}

export interface PaymentRecord {
  id: string;
  invoiceNumber: string;
  userId: string;
  customerAccountId: string;
  planId: PlanId;
  provider: PaymentProvider;
  subtotalNpr: number;
  discountNpr: number;
  totalNpr: number;
  promoCode: string | null;
  status: PaymentStatus;
  verificationStatus: VerificationStatus;
  externalRef: string;
  providerTxnId: string | null;
  expiresAt: string;
  note: string | null;
  verificationSnapshot: Record<string, unknown> | null;
  createdAt: string;
  verifiedAt: string | null;
  refundedAt: string | null;
  userSummary?: { username: string; email: string } | null;
}

export interface EsewaGatewayStatus {
  provider: 'esewa';
  configured: boolean;
  apiConfigured: boolean;
  mode: 'dynamic_api' | 'static_qr';
  env: 'sandbox' | 'production';
  qrImageUrl: string;
  merchantName: string;
  merchantId: string;
  formUrl: string;
  statusUrl: string;
  notice: string;
}

export interface PaymentMethodOption {
  id: PaymentProvider;
  label: string;
  subtitle: string;
  merchantName: string;
  accountId: string;
  qrImageUrl: string;
  apiConfigured: boolean;
  mode: 'dynamic_api' | 'static_qr';
  instructions: string;
}

export interface PaymentVerificationLog {
  id: string;
  at: string;
  paymentId: string | null;
  orderRef: string | null;
  userId: string | null;
  event: string;
  status: 'info' | 'success' | 'warning' | 'error';
  message: string;
  details: Record<string, unknown> | null;
}

export interface PromoCodeRecord {
  code: string;
  type: 'percent' | 'flat_npr';
  value: number;
  maxUses: number;
  usedCount: number;
  expiresAt: string | null;
  active: boolean;
  createdAt: string;
}

export interface SupportTicket {
  id: string;
  userId: string;
  username: string;
  email: string;
  subject: string;
  category: 'billing' | 'technical' | 'device' | 'account' | 'other';
  message: string;
  priority: 'standard' | 'priority';
  status: 'open' | 'in_progress' | 'resolved';
  adminNote: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ViewerLinkRecord {
  token: string;
  ownerUserId: string;
  title: string;
  description: string;
  resolution: string;
  fps: number;
  active: boolean;
  views: number;
  createdAt: string;
}

export interface SystemAuditLog {
  id: string;
  at: string;
  category: 'auth' | 'otp' | 'payment' | 'subscription' | 'admin' | 'device' | 'system';
  severity: 'info' | 'warning' | 'error';
  actorId: string | null;
  message: string;
}

export interface BypassChargingStatus {
  adbAvailable: boolean;
  connected: boolean;
  serial?: string;
  compatibility: 'no-device' | 'supported' | 'native-manual' | 'unsupported';
  directControlSupported: boolean;
  bypassActive: boolean | null;
  manufacturer: string | null;
  model: string | null;
  batteryLevel: number | null;
  batteryTempC: number | null;
  usbPowered: boolean | null;
  chargingStatus: number | null;
  summary: string;
  manualInstructions: string[];
}

export interface UpgradePromptPayload {
  feature: string;
  requiredPlan: PlanId;
  requiredPlanName: string;
  requiredPriceNpr: number;
  message: string;
}

export type UpdatePlatformKey =
  | 'win-x64'
  | 'win-ia32'
  | 'linux-x64'
  | 'linux-arm64'
  | 'darwin-x64'
  | 'darwin-arm64';

export type UpdateChannel = 'stable' | 'beta';
export type UpdateReleaseStatus = 'active' | 'disabled' | 'rolled_back';

export interface UpdatePlatformArtifact {
  platformKey: UpdatePlatformKey;
  fileName: string;
  storedName: string;
  sizeBytes: number;
  sha256: string;
  ed25519Signature: string;
  keyId: string;
  uploadedAt: string;
  uploadedBy: string;
  downloadUrl: string;
}

export interface UpdateReleaseRecord {
  version: string;
  channel: UpdateChannel;
  releaseNotes: string;
  mandatoryRequested: boolean;
  mandatoryEffective: boolean;
  minSupportedVersion: string;
  status: UpdateReleaseStatus;
  createdAt: string;
  updatedAt: string;
  createdBy: string;
  disabledReason?: string | null;
  rollbackTargetVersion?: string | null;
  artifacts: Partial<Record<UpdatePlatformKey, UpdatePlatformArtifact>>;
}

export interface UpdateClientTelemetry {
  clientId: string;
  userId?: string | null;
  username?: string | null;
  installedVersion: string;
  platform: string;
  arch: string;
  platformKey: UpdatePlatformKey | string;
  transportMode: 'desktop' | 'web';
  complianceState: 'up_to_date' | 'optional_update' | 'mandatory_locked' | 'unverified';
  lastSeenAt: string;
}

export interface UpdateRollbackEvent {
  id: string;
  at: string;
  actor: string;
  disabledVersion: string;
  restoredVersion: string | null;
  reason: string;
}

export interface UpdateCheckResponse {
  ok: boolean;
  checkedAt: string;
  source: 'official-server' | 'github-fallback' | 'none';
  serverTime: string;
  installedVersion: string;
  latestVersion: string | null;
  minSupportedVersion: string | null;
  channel: UpdateChannel;
  updateAvailable: boolean;
  mandatoryRequired: boolean;
  mandatoryReason: 'mandatory_release' | 'below_min_supported' | null;
  status: 'up_to_date' | 'optional_available' | 'mandatory_required';
  release: {
    version: string;
    channel: UpdateChannel;
    releaseNotes: string;
    mandatoryEffective: boolean;
    minSupportedVersion: string;
    publishedAt: string;
    htmlUrl?: string | null;
  } | null;
  matchedArtifact: {
    platformKey: UpdatePlatformKey;
    fileName: string;
    sizeBytes: number;
    sha256: string | null;
    ed25519Signature: string | null;
    keyId: string | null;
    downloadUrl: string;
  } | null;
  allArtifacts: Array<{
    platformKey: UpdatePlatformKey;
    fileName: string;
    sizeBytes: number;
    sha256: string | null;
    ed25519Signature: string | null;
    downloadUrl: string;
  }>;
  publicKeyPem: string;
  keyId: string;
}


