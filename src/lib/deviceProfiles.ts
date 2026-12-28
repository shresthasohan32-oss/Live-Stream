import type {
  ConnectionMethod,
  DeviceHardwareProfile,
  FpsPreset,
  HardwareCapabilities,
  PerformanceProfile,
  QualityPresetId,
  ResolutionPreset,
  VideoQualitySettings,
} from '../types';

export interface QualityPresetDefinition {
  id: QualityPresetId;
  label: string;
  shortDesc: string;
  resolution: ResolutionPreset;
  fps: FpsPreset;
  bitrateMbps: number;
}

export const QUALITY_PRESETS: QualityPresetDefinition[] = [
  {
    id: 'ultra-low',
    label: 'Ultra Low',
    shortDesc: 'Weak Wi-Fi / older phone',
    resolution: '360p',
    fps: 24,
    bitrateMbps: 2,
  },
  {
    id: 'low',
    label: 'Low',
    shortDesc: 'Low bandwidth, stable',
    resolution: '480p',
    fps: 30,
    bitrateMbps: 4,
  },
  {
    id: 'medium',
    label: 'Medium',
    shortDesc: 'Everyday crisp balance',
    resolution: '720p',
    fps: 60,
    bitrateMbps: 8,
  },
  {
    id: 'high',
    label: 'High',
    shortDesc: 'Full HD sharp detail',
    resolution: '1080p',
    fps: 60,
    bitrateMbps: 14,
  },
  {
    id: 'very-high',
    label: 'Very High',
    shortDesc: 'High-FPS USB gaming',
    resolution: '1080p',
    fps: 90,
    bitrateMbps: 22,
  },
  {
    id: 'ultra',
    label: 'Ultra',
    shortDesc: 'Peak QHD/4K (supported)',
    resolution: '1440p',
    fps: 60,
    bitrateMbps: 32,
  },
  {
    id: 'custom',
    label: 'Custom',
    shortDesc: 'Manual settings',
    resolution: '1080p',
    fps: 60,
    bitrateMbps: 14,
  },
];

export const PERFORMANCE_PROFILES: Array<{
  id: PerformanceProfile;
  label: string;
  description: string;
}> = [
  {
    id: 'auto',
    label: 'Auto',
    description: 'Detects phone, PC decoder, and link quality automatically',
  },
  {
    id: 'quality',
    label: 'Quality',
    description: 'Sharpest practical resolution and higher bitrate',
  },
  {
    id: 'balanced',
    label: 'Balanced',
    description: 'Smooth FPS with efficient CPU/GPU usage and adaptive bitrate',
  },
  {
    id: 'low-latency',
    label: 'Low Latency',
    description: 'Minimum buffering and fastest frame pacing for gaming',
  },
];

interface BrandCompatibilityRule {
  brandKey: string;
  match: RegExp;
  safeMaxSize: number;
  safeMaxBitrateMbps: number;
  preferredFps: FpsPreset;
  note: string;
}

const BRAND_RULES: BrandCompatibilityRule[] = [
  {
    brandKey: 'infinix',
    match: /infinix|itel/i,
    safeMaxSize: 1920,
    safeMaxBitrateMbps: 22,
    preferredFps: 60,
    note: 'Infinix/MediaTek hardware AVC handles 1080p 60–120 FPS smoothly with 16px alignment.',
  },
  {
    brandKey: 'tecno',
    match: /tecno/i,
    safeMaxSize: 1920,
    safeMaxBitrateMbps: 18,
    preferredFps: 60,
    note: 'TECNO HiOS encoders prefer 16px-aligned 1080p with native scrcpy for steady 60 FPS.',
  },
  {
    brandKey: 'samsung',
    match: /samsung|sm-[a-z]\d/i,
    safeMaxSize: 1600,
    safeMaxBitrateMbps: 16,
    preferredFps: 60,
    note: 'Samsung Exynos/Snapdragon encoders prefer 16px-aligned dimensions and moderate bitrate caps.',
  },
  {
    brandKey: 'xiaomi',
    match: /xiaomi|redmi|poco|mi\s/i,
    safeMaxSize: 1600,
    safeMaxBitrateMbps: 16,
    preferredFps: 60,
    note: 'Xiaomi/Redmi/POCO HyperOS/MIUI requires 16px alignment and "USB debugging (Security settings)" enabled for touch input.',
  },
  {
    brandKey: 'realme',
    match: /realme|rmx\d/i,
    safeMaxSize: 1600,
    safeMaxBitrateMbps: 14,
    preferredFps: 60,
    note: 'Realme ColorOS encoders are most stable at 720p–1080p with adaptive bitrate.',
  },
  {
    brandKey: 'oppo',
    match: /oppo|cph\d/i,
    safeMaxSize: 1600,
    safeMaxBitrateMbps: 16,
    preferredFps: 60,
    note: 'OPPO ColorOS encoders work best with 16px alignment and staged fallback if high bitrate stalls.',
  },
  {
    brandKey: 'oneplus',
    match: /oneplus|le\d{4}|pj[a-z]\d{3}/i,
    safeMaxSize: 1920,
    safeMaxBitrateMbps: 22,
    preferredFps: 60,
    note: 'OnePlus Snapdragon encoders support crisp 1080p 60–90 FPS over USB with hardware H.264/HEVC.',
  },
  {
    brandKey: 'vivo',
    match: /vivo|iqoo|v2\d{3}/i,
    safeMaxSize: 1600,
    safeMaxBitrateMbps: 14,
    preferredFps: 60,
    note: 'vivo/iQOO FuntouchOS/OriginOS benefits from conservative bitrate bursts and extended encoder startup timeout.',
  },
  {
    brandKey: 'pixel',
    match: /google|pixel/i,
    safeMaxSize: 1920,
    safeMaxBitrateMbps: 24,
    preferredFps: 60,
    note: 'Google Pixel Tensor/Snapdragon encoders handle low-latency H.264 and HEVC cleanly at 1080p 60 FPS.',
  },
  {
    brandKey: 'motorola',
    match: /motorola|moto\s/i,
    safeMaxSize: 1600,
    safeMaxBitrateMbps: 16,
    preferredFps: 60,
    note: 'Motorola MyUX encoders run best at 16px-aligned 720p–1080p with adaptive bitrate over USB/5 GHz Wi-Fi.',
  },
];

export function buildDeviceProfileFromMetadata(input: {
  manufacturer?: string | null;
  model?: string | null;
  androidVersion?: string | null;
  nativeWidth?: number;
  nativeHeight?: number;
  maxRefreshRate?: number;
  memoryMb?: number | null;
  supportedCodecs?: string[];
}): DeviceHardwareProfile {
  const manufacturer = (input.manufacturer || 'Android').trim();
  const model = (input.model || 'Android Device').trim();
  const combined = `${manufacturer} ${model}`;
  const rule = BRAND_RULES.find((r) => r.match.test(combined));
  const verMatch = String(input.androidVersion || '').match(/(\d+)/);
  const sdkApprox = verMatch ? Number(verMatch[1]) + 19 : null;
  const nativeWidth = input.nativeWidth && input.nativeWidth > 0 ? input.nativeWidth : 1080;
  const nativeHeight = input.nativeHeight && input.nativeHeight > 0 ? input.nativeHeight : 2400;
  const longSide = Math.max(nativeWidth, nativeHeight);

  // Older/low-RAM phones get a safer starting cap so MediaCodec never stalls
  const lowMemoryDevice = typeof input.memoryMb === 'number' && input.memoryMb > 0 && input.memoryMb <= 4200;
  const baseMaxSize = rule?.safeMaxSize ?? 1280;
  const safeMaxSize = lowMemoryDevice ? Math.min(1280, baseMaxSize) : Math.min(longSide, baseMaxSize);
  const safeMaxBitrateMbps = lowMemoryDevice
    ? Math.min(10, rule?.safeMaxBitrateMbps ?? 12)
    : rule?.safeMaxBitrateMbps ?? 12;

  return {
    manufacturer,
    model,
    brandKey: rule?.brandKey ?? 'generic',
    androidVersion: input.androidVersion || 'Unknown',
    sdkInt: sdkApprox,
    nativeWidth,
    nativeHeight,
    maxRefreshRate: input.maxRefreshRate && input.maxRefreshRate > 0 ? input.maxRefreshRate : 60,
    memoryMb: input.memoryMb ?? null,
    supportedCodecs: input.supportedCodecs?.length ? input.supportedCodecs : ['h264'],
    safeMaxSize,
    safeMaxBitrateMbps,
    align16Required: true,
    note:
      rule?.note ??
      'Using universal 16px-aligned H.264 baseline with automatic fallback ladder for smooth playback across Android OEMs.',
  };
}

export function resolutionToMaxSize(res: ResolutionPreset, nativeLongSide = 1920): number {
  switch (res) {
    case '360p':
      return 640;
    case '480p':
      return 848;
    case '720p':
      return 1280;
    case '1080p':
      return 1920;
    case '1440p':
      return 2560;
    case '2160p':
      return 3840;
    case 'original':
      return Math.max(640, Math.min(3840, nativeLongSide));
    case 'auto':
    default:
      return Math.min(1920, Math.max(960, nativeLongSide));
  }
}

export function resolutionShortDimension(res: ResolutionPreset): number {
  switch (res) {
    case '360p':
      return 360;
    case '480p':
      return 480;
    case '720p':
      return 720;
    case '1080p':
      return 1080;
    case '1440p':
      return 1440;
    case '2160p':
      return 2160;
    default:
      return 1080;
  }
}

export function computeRecommendedSettings(
  profile: PerformanceProfile,
  device: DeviceHardwareProfile | null,
  hostCaps: HardwareCapabilities | null,
  transport: ConnectionMethod = 'usb'
): Partial<VideoQualitySettings> {
  const isWireless = transport === 'wifi' || transport === 'wireless-adb' || transport === 'bluetooth';
  const netRtt = hostCaps?.networkRttMs ?? null;
  const weakNetwork = isWireless && netRtt !== null && netRtt > 80;
  const phoneMaxSide = device ? Math.max(device.nativeWidth, device.nativeHeight) : 1920;
  const safeSide = device ? device.safeMaxSize : 1280;
  const safeBitrate = device ? device.safeMaxBitrateMbps : 12;
  const phoneMaxFps = device?.maxRefreshRate ?? 60;

  if (profile === 'low-latency') {
    const res: ResolutionPreset = weakNetwork ? '480p' : safeSide >= 1280 ? '720p' : '480p';
    const fps: FpsPreset = phoneMaxFps >= 90 && !isWireless ? 90 : 60;
    return {
      performanceProfile: 'low-latency',
      qualityPreset: 'custom',
      resolution: res,
      fps,
      bitrateMbps: weakNetwork ? 4 : Math.min(10, safeBitrate),
      lowLatencyMode: true,
      adaptiveBitrate: true,
      framePacing: true,
      hardwareAcceleration: true,
    };
  }

  if (profile === 'quality') {
    const res: ResolutionPreset =
      phoneMaxSide >= 2560 && !weakNetwork && !isWireless
        ? '1440p'
        : safeSide >= 1600 && !weakNetwork
          ? '1080p'
          : '720p';
    return {
      performanceProfile: 'quality',
      qualityPreset: 'custom',
      resolution: res,
      fps: weakNetwork ? 30 : 60,
      bitrateMbps: weakNetwork ? 8 : Math.min(24, Math.max(12, safeBitrate)),
      lowLatencyMode: false,
      adaptiveBitrate: false,
      framePacing: true,
      hardwareAcceleration: true,
    };
  }

  if (profile === 'balanced') {
    const res: ResolutionPreset = weakNetwork ? '480p' : safeSide >= 1600 ? '1080p' : '720p';
    return {
      performanceProfile: 'balanced',
      qualityPreset: 'custom',
      resolution: res,
      fps: weakNetwork ? 30 : 60,
      bitrateMbps: weakNetwork ? 5 : Math.min(14, safeBitrate),
      lowLatencyMode: true,
      adaptiveBitrate: true,
      framePacing: true,
      hardwareAcceleration: true,
    };
  }

  // AUTO MODE — genuinely adapts to detected brand/model/network/host decoder
  const h264Smooth =
    hostCaps?.codecs.find((c) => c.codec === 'h264')?.hardwareSmooth ?? true;
  const targetRes: ResolutionPreset = weakNetwork
    ? '480p'
    : !h264Smooth || safeSide < 1600
      ? '720p'
      : isWireless
        ? '720p'
        : '1080p';
  const targetFps: FpsPreset = weakNetwork ? 30 : 60;
  const targetBitrate = weakNetwork
    ? 4
    : isWireless
      ? Math.min(10, safeBitrate)
      : Math.min(16, safeBitrate);

  return {
    performanceProfile: 'auto',
    qualityPreset: 'custom',
    resolution: targetRes,
    fps: targetFps,
    bitrateMbps: targetBitrate,
    lowLatencyMode: true,
    adaptiveBitrate: true,
    adaptiveResolution: true,
    framePacing: true,
    hardwareAcceleration: true,
  };
}

export function isCombinationSupported(
  res: ResolutionPreset,
  fps: FpsPreset,
  device: DeviceHardwareProfile | null,
  transport: ConnectionMethod = 'usb',
  hostCaps?: HardwareCapabilities | null,
  planMaxRes?: '720p' | '1080p' | '1440p' | '2160p' | null,
  planMaxFps?: number | null
): { supported: boolean; lockedByPlan?: boolean; reason?: string } {
  const rankMap: Record<string, number> = {
    auto: 1,
    '360p': 1,
    '480p': 1,
    '720p': 1,
    '1080p': 2,
    original: 2,
    '1440p': 3,
    '2160p': 4,
  };
  if (planMaxRes && res !== 'auto' && res !== 'original') {
    if ((rankMap[res] ?? 1) > (rankMap[planMaxRes] ?? 1)) {
      return {
        supported: false,
        lockedByPlan: true,
        reason: `Requires a higher plan tier (current limit: ${planMaxRes}).`,
      };
    }
  }
  if (planMaxRes === '720p' && res === 'original') {
    return {
      supported: false,
      lockedByPlan: true,
      reason: 'Original native resolution requires Standard plan (NPR 200/mo) or higher.',
    };
  }
  if (planMaxFps && fps > planMaxFps) {
    return {
      supported: false,
      lockedByPlan: true,
      reason: `Your plan allows up to ${planMaxFps} FPS.`,
    };
  }
  const isWireless = transport === 'wifi' || transport === 'wireless-adb' || transport === 'bluetooth';
  if (device && res !== 'auto' && res !== 'original') {
    const reqShort = resolutionShortDimension(res);
    const nativeShort = Math.min(device.nativeWidth, device.nativeHeight);
    if (reqShort > nativeShort + 64) {
      return {
        supported: false,
        reason: `Phone panel is ${nativeShort}p native; higher resolutions are disabled.`,
      };
    }
  }
  if (hostCaps && res !== 'auto' && res !== 'original') {
    const h264Cap = hostCaps.codecs.find((c) => c.codec === 'h264');
    if (h264Cap) {
      if (!h264Cap.decodeSupported && (rankMap[res] ?? 1) > 1) {
        return {
          supported: false,
          reason: 'PC browser does not support hardware H.264 above 720p.',
        };
      }
      if (!h264Cap.hardwareSmooth && ((rankMap[res] ?? 1) >= 3 || fps >= 90)) {
        return {
          supported: false,
          reason: 'PC decoder lacks smooth hardware acceleration for 2K/4K or 90–120 FPS.',
        };
      }
      if (h264Cap.maxDetectedResolution) {
        const hostMaxRank = rankMap[h264Cap.maxDetectedResolution] ?? 4;
        if ((rankMap[res] ?? 1) > hostMaxRank) {
          return {
            supported: false,
            reason: `PC decoder supports up to ${h264Cap.maxDetectedResolution}.`,
          };
        }
      }
    }
  }
  if (fps >= 90 && isWireless) {
    return {
      supported: false,
      reason: '90–120 FPS requires a USB connection.',
    };
  }
  if (device && fps > device.maxRefreshRate) {
    return {
      supported: false,
      reason: `Phone display max refresh rate is ${device.maxRefreshRate} Hz.`,
    };
  }
  return { supported: true };
}

export interface ResolutionFpsOption {
  resolution: '720p' | '1080p' | '1440p' | '2160p';
  label: string;
  fps: 30 | 60 | 90 | 120;
  supported: boolean;
  lockedByPlan: boolean;
  reason?: string;
}

export function getAllowedResolutionFpsPairs(
  device: DeviceHardwareProfile | null,
  hostCaps: HardwareCapabilities | null,
  planMaxRes: '720p' | '1080p' | '1440p' | '2160p' = '2160p',
  planMaxFps: 30 | 60 | 90 | 120 = 120,
  transport: ConnectionMethod = 'usb'
): ResolutionFpsOption[] {
  const resolutions: Array<{ id: '720p' | '1080p' | '1440p' | '2160p'; label: string }> = [
    { id: '720p', label: '720p' },
    { id: '1080p', label: '1080p' },
    { id: '1440p', label: '2K (1440p)' },
    { id: '2160p', label: '4K (2160p)' },
  ];
  const fpsList: Array<30 | 60 | 90 | 120> = [30, 60, 90, 120];
  const out: ResolutionFpsOption[] = [];
  for (const r of resolutions) {
    for (const f of fpsList) {
      const check = isCombinationSupported(
        r.id,
        f,
        device,
        transport,
        hostCaps,
        planMaxRes,
        planMaxFps
      );
      out.push({
        resolution: r.id,
        label: r.label,
        fps: f,
        supported: check.supported,
        lockedByPlan: Boolean(check.lockedByPlan),
        reason: check.reason,
      });
    }
  }
  return out;
}

export function getRequiredPlanForQuality(
  res: ResolutionPreset,
  fps: FpsPreset
): { id: 'STANDARD' | 'PRO' | 'PRO_MAX'; name: string; price: number } {
  if (res === '2160p' || fps >= 120) {
    return { id: 'PRO_MAX', name: 'PRO MAX', price: 500 };
  }
  if (res === '1440p' || fps >= 90) {
    return { id: 'PRO', name: 'PRO', price: 300 };
  }
  return { id: 'STANDARD', name: 'STANDARD', price: 200 };
}
