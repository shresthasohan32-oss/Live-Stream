import type {
  CodecCapability,
  HardwareCapabilities,
  ResolutionPreset,
  VideoCodec,
} from '../types';

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const exp = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const val = bytes / Math.pow(1024, exp);
  return `${val >= 100 || exp === 0 ? Math.round(val) : val.toFixed(1)} ${units[exp]}`;
}

export function formatDuration(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  if (h > 0) {
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function getGpuRenderer(): string | null {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl') || canvas.getContext('experimental-webgl');
    if (!gl || !(gl instanceof WebGLRenderingContext)) return null;
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    if (dbg) {
      return String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL));
    }
    return String(gl.getParameter(gl.RENDERER));
  } catch {
    return null;
  }
}

async function probeCodec(
  codec: VideoCodec,
  label: string,
  decodeMime: string,
  recordMimes: string[]
): Promise<CodecCapability> {
  let decodeSupported = false;
  let hardwareSmooth = false;
  let maxRes: ResolutionPreset = '720p';

  const recordSupported =
    typeof MediaRecorder !== 'undefined' &&
    recordMimes.some((m) => {
      try {
        return MediaRecorder.isTypeSupported(m);
      } catch {
        return false;
      }
    });

  if (navigator.mediaCapabilities && typeof navigator.mediaCapabilities.decodingInfo === 'function') {
    const tiers: Array<{ key: ResolutionPreset; w: number; h: number; fps: number; br: number }> = [
      { key: '720p', w: 1280, h: 720, fps: 30, br: 4_000_000 },
      { key: '1080p', w: 1920, h: 1080, fps: 60, br: 12_000_000 },
      { key: '1440p', w: 2560, h: 1440, fps: 60, br: 20_000_000 },
      { key: '2160p', w: 3840, h: 2160, fps: 60, br: 35_000_000 },
    ];
    for (const tier of tiers) {
      try {
        const info = await navigator.mediaCapabilities.decodingInfo({
          type: 'file',
          video: {
            contentType: decodeMime,
            width: tier.w,
            height: tier.h,
            bitrate: tier.br,
            framerate: tier.fps,
          },
        });
        if (info.supported) {
          decodeSupported = true;
          maxRes = tier.key;
          if (info.smooth && info.powerEfficient) hardwareSmooth = true;
        }
      } catch {
        // Browser may reject specific codec string
      }
    }
  } else {
    decodeSupported = recordSupported;
    maxRes = recordSupported ? '1080p' : '720p';
  }

  let detail = 'Unsupported by current browser decoder';
  if (decodeSupported && hardwareSmooth) {
    detail = `Hardware-friendly decode up to ${maxRes}`;
  } else if (decodeSupported) {
    detail = `Software/mixed decode up to ${maxRes}`;
  }

  return {
    codec,
    label,
    decodeSupported,
    hardwareSmooth,
    recordSupported,
    maxDetectedResolution: maxRes,
    detail,
  };
}

export async function detectHardwareCapabilities(): Promise<HardwareCapabilities> {
  const nav = navigator as Navigator & {
    usb?: unknown;
    bluetooth?: unknown;
    deviceMemory?: number;
    connection?: { downlink?: number; rtt?: number; effectiveType?: string };
  };

  const codecs = await Promise.all([
    probeCodec('h264', 'H.264 (AVC)', 'video/mp4; codecs="avc1.640033"', [
      'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
      'video/webm;codecs=h264,opus',
      'video/webm;codecs=h264',
    ]),
    probeCodec('h265', 'H.265 (HEVC)', 'video/mp4; codecs="hvc1.1.6.L153.B0"', [
      'video/mp4;codecs=hvc1',
      'video/mp4;codecs=hev1',
    ]),
    probeCodec('av1', 'AV1', 'video/mp4; codecs="av01.0.12M.08"', [
      'video/webm;codecs=av01,opus',
      'video/mp4;codecs=av01',
    ]),
  ]);

  const audioProto = HTMLMediaElement.prototype as HTMLMediaElement & { setSinkId?: unknown };

  return {
    webUsbSupported: typeof nav.usb !== 'undefined',
    webBluetoothSupported: typeof nav.bluetooth !== 'undefined',
    displayMediaSupported:
      typeof navigator.mediaDevices !== 'undefined' &&
      typeof navigator.mediaDevices.getDisplayMedia === 'function',
    audioOutputSelectionSupported: typeof audioProto.setSinkId === 'function',
    clipboardApiSupported: typeof navigator.clipboard !== 'undefined',
    cpuLogicalCores: navigator.hardwareConcurrency || 0,
    deviceMemoryGb: typeof nav.deviceMemory === 'number' ? nav.deviceMemory : null,
    gpuRenderer: getGpuRenderer(),
    networkDownlinkMbps:
      typeof nav.connection?.downlink === 'number' ? nav.connection.downlink : null,
    networkRttMs: typeof nav.connection?.rtt === 'number' ? nav.connection.rtt : null,
    networkEffectiveType: nav.connection?.effectiveType ?? null,
    codecs,
  };
}

export function chooseRecordingMimeType(
  preferredFormat: 'auto' | 'mp4' | 'webm',
  preferredCodec: VideoCodec
): { mimeType: string; ext: string; label: string } {
  const candidates: Array<{ mimeType: string; ext: string; label: string; group: 'mp4' | 'webm'; codec: VideoCodec }> = [
    { mimeType: 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', ext: 'mp4', label: 'MP4 (H.264)', group: 'mp4', codec: 'h264' },
    { mimeType: 'video/mp4;codecs=hvc1', ext: 'mp4', label: 'MP4 (HEVC)', group: 'mp4', codec: 'h265' },
    { mimeType: 'video/mp4', ext: 'mp4', label: 'MP4', group: 'mp4', codec: 'h264' },
    { mimeType: 'video/webm;codecs=vp9,opus', ext: 'webm', label: 'WebM (VP9)', group: 'webm', codec: 'h264' },
    { mimeType: 'video/webm;codecs=h264,opus', ext: 'webm', label: 'WebM (H.264)', group: 'webm', codec: 'h264' },
    { mimeType: 'video/webm;codecs=av01,opus', ext: 'webm', label: 'WebM (AV1)', group: 'webm', codec: 'av1' },
    { mimeType: 'video/webm', ext: 'webm', label: 'WebM', group: 'webm', codec: 'h264' },
  ];

  const filtered =
    preferredFormat === 'auto'
      ? candidates
      : [...candidates.filter((c) => c.group === preferredFormat), ...candidates];

  const codecPrioritized = [
    ...filtered.filter((c) => c.codec === preferredCodec),
    ...filtered,
  ];

  if (typeof MediaRecorder !== 'undefined') {
    for (const item of codecPrioritized) {
      try {
        if (MediaRecorder.isTypeSupported(item.mimeType)) {
          return { mimeType: item.mimeType, ext: item.ext, label: item.label };
        }
      } catch {
        // continue
      }
    }
  }
  return { mimeType: 'video/webm', ext: 'webm', label: 'WebM' };
}

export function resolutionToConstraints(res: ResolutionPreset): { width?: number; height?: number } {
  switch (res) {
    case '360p':
      return { width: 640, height: 360 };
    case '480p':
      return { width: 854, height: 480 };
    case '720p':
      return { width: 1280, height: 720 };
    case '1080p':
      return { width: 1920, height: 1080 };
    case '1440p':
      return { width: 2560, height: 1440 };
    case '2160p':
      return { width: 3840, height: 2160 };
    case 'original':
    case 'auto':
    default:
      return {};
  }
}

export const DEFAULT_KEY_MAPPINGS = [
  { id: 'k-w', key: 'W', label: 'Move Up', xPercent: 18, yPercent: 62, actionType: 'hold' as const },
  { id: 'k-a', key: 'A', label: 'Move Left', xPercent: 11, yPercent: 72, actionType: 'hold' as const },
  { id: 'k-s', key: 'S', label: 'Move Down', xPercent: 18, yPercent: 82, actionType: 'hold' as const },
  { id: 'k-d', key: 'D', label: 'Move Right', xPercent: 25, yPercent: 72, actionType: 'hold' as const },
  { id: 'k-space', key: 'Space', label: 'Jump', xPercent: 84, yPercent: 74, actionType: 'tap' as const },
  { id: 'k-shift', key: 'Shift', label: 'Sprint', xPercent: 74, yPercent: 60, actionType: 'hold' as const },
  { id: 'k-r', key: 'R', label: 'Reload', xPercent: 78, yPercent: 84, actionType: 'tap' as const },
  { id: 'k-e', key: 'E', label: 'Interact', xPercent: 88, yPercent: 56, actionType: 'tap' as const },
];
