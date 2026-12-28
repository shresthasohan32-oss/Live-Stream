import { APP_FALLBACK_VERSION, normalizeVersion } from '../lib/appDiagnostics';
import type { UpdateChannel, UpdateCheckResponse } from '../types';

const CLIENT_ID_STORAGE_KEY = 'em_update_client_id';

let runtimeClientVersion = APP_FALLBACK_VERSION;
let runtimeClientPlatform = detectBrowserPlatform();
let runtimeClientArch = detectBrowserArch();
let runtimeClientTransport: 'desktop' | 'web' = 'web';

function detectBrowserPlatform(): string {
  if (typeof navigator === 'undefined') return 'linux';
  const ua = `${navigator.userAgent || ''} ${navigator.platform || ''}`.toLowerCase();
  if (ua.includes('win')) return 'win32';
  if (ua.includes('mac') || ua.includes('darwin')) return 'darwin';
  return 'linux';
}

function detectBrowserArch(): string {
  if (typeof navigator === 'undefined') return 'x64';
  const ua = `${navigator.userAgent || ''} ${navigator.platform || ''}`.toLowerCase();
  if (ua.includes('arm64') || ua.includes('aarch64') || ua.includes('apple silicon')) return 'arm64';
  if (ua.includes('win32') && !ua.includes('wow64') && !ua.includes('win64') && !ua.includes('x86_64')) {
    return 'ia32';
  }
  return 'x64';
}

export function getOrCreateClientId(): string {
  try {
    const existing = localStorage.getItem(CLIENT_ID_STORAGE_KEY);
    if (existing && existing.length >= 8) return existing;
    const created =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `em-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
    localStorage.setItem(CLIENT_ID_STORAGE_KEY, created);
    return created;
  } catch {
    return `em-session-${Math.random().toString(16).slice(2, 10)}`;
  }
}

export function setRuntimeClientIdentity(info: {
  version: string;
  platform?: string;
  arch?: string;
  transport?: 'desktop' | 'web';
}): void {
  runtimeClientVersion = normalizeVersion(info.version || APP_FALLBACK_VERSION);
  if (info.platform) runtimeClientPlatform = info.platform;
  if (info.arch) runtimeClientArch = info.arch;
  if (info.transport) runtimeClientTransport = info.transport;
}

export function getRuntimeClientVersion(): string {
  return runtimeClientVersion;
}

export function getRuntimeClientHeaders(): Record<string, string> {
  return {
    'X-Client-Version': runtimeClientVersion,
    'X-Client-Platform': runtimeClientPlatform,
    'X-Client-Arch': runtimeClientArch,
    'X-Client-Transport': runtimeClientTransport,
    'X-Client-Id': getOrCreateClientId(),
  };
}

export function appendVersionQueryToWsUrl(wsUrl: string): string {
  try {
    const parsed = new URL(wsUrl);
    parsed.searchParams.set('v', runtimeClientVersion);
    parsed.searchParams.set('clientId', getOrCreateClientId());
    return parsed.toString();
  } catch {
    const joiner = wsUrl.includes('?') ? '&' : '?';
    return `${wsUrl}${joiner}v=${encodeURIComponent(runtimeClientVersion)}`;
  }
}

export async function checkOfficialUpdateServer(options: {
  version: string;
  channel?: UpdateChannel;
  baseUrl?: string;
  authToken?: string | null;
}): Promise<UpdateCheckResponse> {
  const cleanBase = (options.baseUrl || '').trim().replace(/\/+$/, '');
  const qs = new URLSearchParams({
    version: normalizeVersion(options.version || runtimeClientVersion),
    channel: options.channel === 'beta' ? 'beta' : 'stable',
    platform: runtimeClientPlatform,
    arch: runtimeClientArch,
    transport: runtimeClientTransport,
    clientId: getOrCreateClientId(),
    _t: String(Date.now()),
  });

  const url = `${cleanBase}/api/updates/check?${qs.toString()}`;
  const headers: Record<string, string> = {
    'Cache-Control': 'no-cache, no-store, max-age=0',
    Pragma: 'no-cache',
    ...getRuntimeClientHeaders(),
  };
  if (options.authToken) {
    headers.Authorization = `Bearer ${options.authToken}`;
  }

  const res = await fetch(url, {
    method: 'GET',
    cache: 'no-store',
    credentials: 'include',
    headers,
    signal: AbortSignal.timeout(10_000),
  });

  const body = (await res.json().catch(() => ({}))) as Partial<UpdateCheckResponse> & {
    error?: string;
  };
  if (!res.ok || !body.ok) {
    throw new Error(body.error || `Update server unavailable (HTTP ${res.status}).`);
  }
  return body as UpdateCheckResponse;
}

export async function computeBufferSha256Hex(buffer: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  const bytes = new Uint8Array(digest);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function downloadAndVerifyBrowserPackage(params: {
  downloadUrl: string;
  fileName: string;
  expectedSha256?: string | null;
  onProgress: (stats: { percent: number; transferred: number; total: number; bytesPerSecond: number }) => void;
}): Promise<{ blob: Blob; sha256: string; sizeBytes: number }> {
  const res = await fetch(params.downloadUrl, {
    cache: 'no-store',
    credentials: 'include',
    headers: {
      'Cache-Control': 'no-cache',
      ...getRuntimeClientHeaders(),
    },
  });
  if (!res.ok || !res.body) {
    const errJson = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(errJson.error || `Download failed with HTTP ${res.status}.`);
  }

  const total = Number(res.headers.get('content-length')) || 0;
  const headerSha = res.headers.get('x-content-sha256')?.trim().toLowerCase() || null;
  const expected = (params.expectedSha256 || headerSha || '').trim().toLowerCase() || null;

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let transferred = 0;
  const startedAt = Date.now();
  let lastEmit = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value && value.byteLength > 0) {
      chunks.push(value);
      transferred += value.byteLength;
      const now = Date.now();
      if (now - lastEmit >= 80) {
        lastEmit = now;
        const elapsedSec = Math.max(0.1, (now - startedAt) / 1000);
        const percent = total > 0 ? Math.min(99, Math.round((transferred / total) * 100)) : 60;
        params.onProgress({
          percent,
          transferred,
          total,
          bytesPerSecond: Math.round(transferred / elapsedSec),
        });
      }
    }
  }

  params.onProgress({
    percent: 100,
    transferred,
    total: total || transferred,
    bytesPerSecond: Math.round(transferred / Math.max(0.1, (Date.now() - startedAt) / 1000)),
  });

  const blob = new Blob(chunks as BlobPart[], { type: 'application/octet-stream' });
  const buf = await blob.arrayBuffer();
  const actualSha = await computeBufferSha256Hex(buf);

  if (expected && actualSha !== expected) {
    throw new Error(
      'Integrity verification failed: SHA-256 mismatch. Package rejected without installing.'
    );
  }

  return { blob, sha256: actualSha, sizeBytes: transferred };
}
