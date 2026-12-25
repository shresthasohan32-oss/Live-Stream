export const APP_FALLBACK_VERSION = '2.0.4';

const LAST_SEEN_VERSION_KEY = 'em_last_seen_version';
const LAST_STARTUP_KEY = 'em_last_startup_metric';

export interface StartupSnapshot {
  currentMs: number | null;
  previousMs: number | null;
  previousVersion: string | null;
  deltaMs: number | null;
  heapMb: number | null;
}

interface StoredStartupMetric {
  version: string;
  ms: number;
  recordedAt: string;
}

let cachedStartupSnapshot: StartupSnapshot | null = null;

export function compareSemver(a: string, b: string): number {
  const cleanA = a.trim().replace(/^v/i, '').split('-')[0].split('.').map(Number);
  const cleanB = b.trim().replace(/^v/i, '').split('-')[0].split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    const na = Number.isFinite(cleanA[i]) ? cleanA[i] : 0;
    const nb = Number.isFinite(cleanB[i]) ? cleanB[i] : 0;
    if (na > nb) return 1;
    if (na < nb) return -1;
  }
  return 0;
}

export function normalizeVersion(v: string): string {
  return v.trim().replace(/^v/i, '');
}

export function readJsHeapMb(): number | null {
  try {
    const perf = performance as Performance & {
      memory?: { usedJSHeapSize?: number };
    };
    const bytes = perf.memory?.usedJSHeapSize;
    if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes <= 0) {
      return null;
    }
    return Math.round(bytes / (1024 * 1024));
  } catch {
    return null;
  }
}

export function measureStartupMs(): number | null {
  try {
    const navEntries = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[];
    if (navEntries.length > 0) {
      const nav = navEntries[0];
      const end = nav.domContentLoadedEventEnd > 0 ? nav.domContentLoadedEventEnd : performance.now();
      const elapsed = Math.round(end - nav.startTime);
      if (Number.isFinite(elapsed) && elapsed > 0 && elapsed < 120_000) {
        return elapsed;
      }
    }
    const fallback = Math.round(performance.now());
    return Number.isFinite(fallback) && fallback > 0 && fallback < 120_000 ? fallback : null;
  } catch {
    return null;
  }
}

export function captureStartupSnapshot(currentVersion: string): StartupSnapshot {
  if (cachedStartupSnapshot) {
    return {
      ...cachedStartupSnapshot,
      heapMb: readJsHeapMb(),
    };
  }

  const currentMs = measureStartupMs();
  const heapMb = readJsHeapMb();
  let previousMs: number | null = null;
  let previousVersion: string | null = null;

  try {
    const raw = localStorage.getItem(LAST_STARTUP_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<StoredStartupMetric>;
      if (typeof parsed.ms === 'number' && Number.isFinite(parsed.ms) && parsed.ms > 0) {
        previousMs = Math.round(parsed.ms);
        previousVersion = typeof parsed.version === 'string' ? parsed.version : null;
      }
    }
  } catch {
    // ignore storage read error
  }

  if (currentMs !== null) {
    try {
      const next: StoredStartupMetric = {
        version: normalizeVersion(currentVersion),
        ms: currentMs,
        recordedAt: new Date().toISOString(),
      };
      localStorage.setItem(LAST_STARTUP_KEY, JSON.stringify(next));
    } catch {
      // ignore storage write error
    }
  }

  const deltaMs =
    currentMs !== null && previousMs !== null ? currentMs - previousMs : null;

  cachedStartupSnapshot = {
    currentMs,
    previousMs,
    previousVersion,
    deltaMs,
    heapMb,
  };

  return cachedStartupSnapshot;
}

export function getLastStartupSnapshot(): StartupSnapshot {
  if (cachedStartupSnapshot) {
    return {
      ...cachedStartupSnapshot,
      heapMb: readJsHeapMb(),
    };
  }
  return {
    currentMs: measureStartupMs(),
    previousMs: null,
    previousVersion: null,
    deltaMs: null,
    heapMb: readJsHeapMb(),
  };
}

export function formatDurationMs(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms) || ms <= 0) return '—';
  if (ms >= 1000) return `${(ms / 1000).toFixed(2)} s`;
  return `${Math.round(ms)} ms`;
}

export function checkPostUpdateLaunch(currentVersion: string): {
  shouldShow: boolean;
  previousVersion: string | null;
} {
  const cleanCurrent = normalizeVersion(currentVersion);
  try {
    const stored = localStorage.getItem(LAST_SEEN_VERSION_KEY);
    if (!stored) {
      // First-ever session on this profile: seed baseline silently without interrupting onboarding.
      localStorage.setItem(LAST_SEEN_VERSION_KEY, cleanCurrent);
      return { shouldShow: false, previousVersion: null };
    }
    const cleanStored = normalizeVersion(stored);
    if (compareSemver(cleanCurrent, cleanStored) > 0) {
      return { shouldShow: true, previousVersion: cleanStored };
    }
    return { shouldShow: false, previousVersion: cleanStored };
  } catch {
    return { shouldShow: false, previousVersion: null };
  }
}

export function markVersionSeen(currentVersion: string): void {
  try {
    localStorage.setItem(LAST_SEEN_VERSION_KEY, normalizeVersion(currentVersion));
  } catch {
    // ignore storage write error
  }
}
