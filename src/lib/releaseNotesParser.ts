export type ReleaseCategoryKey =
  | 'performance'
  | 'features'
  | 'improvements'
  | 'fixes'
  | 'ui'
  | 'security'
  | 'compatibility'
  | 'other';

export interface ReleaseNoteCategory {
  key: ReleaseCategoryKey;
  label: string;
  items: string[];
}

export interface ParsedReleaseNotes {
  categories: ReleaseNoteCategory[];
  changelogUrl: string | null;
  rawClean: string;
}

export const CATEGORY_META: Array<{
  key: ReleaseCategoryKey;
  label: string;
  shortLabel: string;
  order: number;
}> = [
  { key: 'features', label: 'New Features', shortLabel: 'Features', order: 1 },
  { key: 'performance', label: 'Performance Improvements', shortLabel: 'Performance', order: 2 },
  { key: 'improvements', label: 'Improvements', shortLabel: 'Improvements', order: 3 },
  { key: 'fixes', label: 'Bug Fixes', shortLabel: 'Fixes', order: 4 },
  { key: 'ui', label: 'UI/UX Improvements', shortLabel: 'UI/UX', order: 5 },
  { key: 'security', label: 'Security Updates', shortLabel: 'Security', order: 6 },
  { key: 'compatibility', label: 'Compatibility', shortLabel: 'Compatibility', order: 7 },
  { key: 'other', label: 'Other Changes', shortLabel: 'Changes', order: 8 },
];

const HEADING_TO_CATEGORY: Array<[RegExp, ReleaseCategoryKey]> = [
  [/performance|speed|optimi[sz]|latency|memory|fps/i, 'performance'],
  [/new feature|feature|added|highlight/i, 'features'],
  [/ui\s*\/?\s*ux|design|visual|theme|layout|interface|accessibilit/i, 'ui'],
  [/security|auth|encrypt|privacy|hardening/i, 'security'],
  [/compatibilit|platform|browser|windows|macos|linux|dependenc|android/i, 'compatibility'],
  [/bug\s*fix|fix|patch|resolved|crash/i, 'fixes'],
  [/improvement|enhance|refactor|update|change/i, 'improvements'],
];

const PREFIX_TO_CATEGORY: Array<[RegExp, ReleaseCategoryKey]> = [
  [/^perf(\([^)]*\))?!?:\s*/i, 'performance'],
  [/^feat(\([^)]*\))?!?:\s*/i, 'features'],
  [/^fix(\([^)]*\))?!?:\s*/i, 'fixes'],
  [/^sec(urity)?(\([^)]*\))?!?:\s*/i, 'security'],
  [/^(ui|ux|style)(\([^)]*\))?!?:\s*/i, 'ui'],
  [/^(compat|deps?|build|ci)(\([^)]*\))?!?:\s*/i, 'compatibility'],
  [/^(improve|enhance|refactor|chore)(\([^)]*\))?!?:\s*/i, 'improvements'],
];

const KEYWORD_TO_CATEGORY: Array<[RegExp, ReleaseCategoryKey]> = [
  [/\b(faster|speed|latency|fps|h\.?264|websocket|memory|cpu|cache|caching|lag|laggy|smooth|optimi[sz]|startup|load(ing)? time|throttle|bandwidth|bitrate|throughput)\b/i, 'performance'],
  [/\b(security|encrypt|token|csrf|xss|ssrf|cookie|hmac|sha-?256|sanitiz|permission|audit|rate[- ]?limit|secret|credential|auth(?!or))\b/i, 'security'],
  [/\b(fix(ed|es)?|bug|crash|error|broken|fail(ed|ing)?|stuck|freeze|timeout|503|404|repair|resolve[sd]?|workflow|yaml|autofill)\b/i, 'fixes'],
  [/\b(ui|ux|theme|color|colour|logo|icon|emblem|favicon|splash|modal|popup|dialog|glass|layout|sidebar|header|responsive|animation|notification|dark mode|button|redesign|polish)\b/i, 'ui'],
  [/\b(windows|macos|linux|ubuntu|arm64|x64|intel|apple silicon|msi|nsis|dmg|appimage|deb|electron|browser|android|adb|scrcpy|ffmpeg|node|dependenc|compatib|upgrade)\b/i, 'compatibility'],
  [/\b(add(ed|s)?|new|introduce[sd]?|support(s|ed)?|launch(ed)?|create[sd]?|download center|version history|auto[- ]?detect|payment|khalti|esewa|live studio|companion|recording)\b/i, 'features'],
  [/\b(improv(e|ed|es|ement)|better|clean(er|ed)?|updat(e|ed|es)|enhanc(e|ed|ement)|refin(e|ed)|streamlin(e|ed)|simplif(y|ied)|clarity|handling|experience|notes?|changelog)\b/i, 'improvements'],
];

export function isNoiseLine(line: string): boolean {
  const t = line.trim();
  if (!t) return true;
  if (/^new contributors$/i.test(t)) return true;
  if (/made their first contribution in\s+#?\d+/i.test(t)) return true;
  if (/^full changelog\s*:/i.test(t)) return true;
  if (/^what'?s changed$/i.test(t)) return true;
  if (/^merge (pull request|branch|remote-tracking)/i.test(t)) return true;
  if (/^bump (version|package)/i.test(t)) return true;
  if (/^v?\d+\.\d+\.\d+(-[A-Za-z0-9.-]+)?$/.test(t)) return true;
  return false;
}

export function cleanBulletText(raw: string): string {
  let s = raw.trim();
  // Remove leading markdown bullets or checkboxes
  s = s.replace(/^[-*•]\s+/, '').replace(/^\[[ xX]\]\s+/, '');
  // Strip conventional commit prefix for human readability
  for (const [rx] of PREFIX_TO_CATEGORY) {
    if (rx.test(s)) {
      s = s.replace(rx, '');
      break;
    }
  }
  // Clean GitHub PR auto-note trailing "by @user in #12" or "in https://..."
  s = s.replace(/\s+by\s+@[A-Za-z0-9-]+\s+in\s+(https?:\/\/\S+|#\d+)/i, '');
  s = s.replace(/\s+in\s+https?:\/\/github\.com\/\S+\/(pull|commit)\/(\S+)/i, '');
  // Clean branch-like PR titles such as "Copilot/fix electron release workflow"
  s = s.replace(/^[A-Za-z0-9_-]+\/([A-Za-z])/, (_m, c: string) => c.toUpperCase());
  // Convert trailing bare markdown bold markers nicely
  s = s.replace(/\*\*([^*]+)\*\*/g, '$1').replace(/`([^`]+)`/g, '$1');
  s = s.trim();
  if (s.length > 0) {
    s = s.charAt(0).toUpperCase() + s.slice(1);
  }
  return s;
}

export function classifyLine(raw: string, sectionHint?: ReleaseCategoryKey | null): ReleaseCategoryKey {
  if (sectionHint && sectionHint !== 'other') {
    return sectionHint;
  }
  const trimmed = raw.trim().replace(/^[-*•]\s+/, '');
  for (const [rx, cat] of PREFIX_TO_CATEGORY) {
    if (rx.test(trimmed)) return cat;
  }
  for (const [rx, cat] of KEYWORD_TO_CATEGORY) {
    if (rx.test(trimmed)) return cat;
  }
  return 'other';
}

export function extractChangelogUrl(text: string): string | null {
  const match = text.match(/full changelog\s*:\s*(https:\/\/github\.com\/[^\s)]+)/i);
  if (match && match[1]) {
    return match[1].replace(/[.,;)]+$/, '');
  }
  return null;
}

export function parseReleaseNotes(
  rawBody: string,
  extraCommits: string[] = []
): ParsedReleaseNotes {
  const body = (rawBody || '').trim();
  const changelogUrl = extractChangelogUrl(body);
  const buckets = new Map<ReleaseCategoryKey, string[]>();
  const seen = new Set<string>();

  const addItem = (cat: ReleaseCategoryKey, rawItem: string) => {
    const cleaned = cleanBulletText(rawItem);
    if (!cleaned || cleaned.length < 4 || isNoiseLine(cleaned)) return;
    const dedupeKey = cleaned.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    if (!dedupeKey || seen.has(dedupeKey)) return;
    seen.add(dedupeKey);
    const list = buckets.get(cat) || [];
    list.push(cleaned);
    buckets.set(cat, list);
  };

  let currentSection: ReleaseCategoryKey | null = null;
  for (const rawLine of body.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;

    // Check Markdown heading
    const headingMatch = line.match(/^#{1,4}\s+(.+)$/);
    if (headingMatch) {
      const title = headingMatch[1].replace(/[:*`]/g, '').trim();
      if (/^new contributors$/i.test(title) || /^what'?s changed$/i.test(title)) {
        currentSection = null;
        continue;
      }
      const mapped = HEADING_TO_CATEGORY.find(([rx]) => rx.test(title));
      currentSection = mapped ? mapped[1] : null;
      continue;
    }

    // Check standalone bold heading e.g. "**Bug Fixes**"
    const boldHeading = line.match(/^\*\*([^*]{3,40})\*\*:?$/);
    if (boldHeading) {
      const mapped = HEADING_TO_CATEGORY.find(([rx]) => rx.test(boldHeading[1]));
      currentSection = mapped ? mapped[1] : null;
      continue;
    }

    if (isNoiseLine(line)) continue;
    const cat = classifyLine(line, currentSection);
    addItem(cat, line);
  }

  // Merge real commit summaries from GitHub Compare API if provided
  for (const commitMsg of extraCommits) {
    const firstLine = String(commitMsg || '').split(/\r?\n/)[0].trim();
    if (!firstLine || isNoiseLine(firstLine)) continue;
    const cat = classifyLine(firstLine, null);
    addItem(cat, firstLine);
  }

  const categories: ReleaseNoteCategory[] = CATEGORY_META
    .map((meta) => ({
      key: meta.key,
      label: meta.label,
      items: buckets.get(meta.key) || [],
    }))
    .filter((cat) => cat.items.length > 0);

  return {
    categories,
    changelogUrl,
    rawClean: body.replace(/^\s*full changelog\s*:.*$/gim, '').trim(),
  };
}

export const ALL_RELEASE_CATEGORY_KEYS: ReleaseCategoryKey[] = CATEGORY_META.map(
  (c) => c.key
);

export const VERIFIED_FEATURE_MANIFEST: Array<{
  key: ReleaseCategoryKey;
  items: string[];
}> = [
  {
    key: 'features',
    items: [
      'Hardware-accelerated Android-to-PC screen mirroring over USB ADB and Wireless ADB (720p, 1080p, 2K 1440p, and 4K 2160p at 30–120 FPS matched to device & plan limits)',
      'Bidirectional wireless QR pairing and LAN WebRTC Mobile Companion screen casting without extra player windows',
      'Mandatory automatic update system with launch version gate, HTTP 426 / WebSocket 4426 backend validation, offline Retry protection, and Owner Release Recovery',
      'Live Stream Studio with multi-platform destination presets (YouTube, Twitch, Facebook, TikTok), public watch links, and bitrate controls',
      'In-app WebM/MP4 screen recording, instant PNG screenshots, live audio gain/peak monitoring, and local transfer staging queue',
      'Multi-tier subscription system (Basic, Standard, Pro, Pro Max) with eSewa payment verification, promo discounts, and automatic expiry management',
      'Admin Operations & Update Console for separate Windows x64/x86, Linux, and macOS release uploads, rollbacks, and live client fleet monitoring',
    ],
  },
  {
    key: 'performance',
    items: [
      'Zero-queue video pipeline drops stale buffered frames instead of queuing and keeps video buffers outside React state',
      'Real-time capture, received, and displayed FPS telemetry alongside latency and dropped-frame counters with automatic freeze/USB disconnect recovery',
      'Default hardware H.264 encoder/decoder pipeline with 16px macroblock alignment for broad Android OEM stability',
      'Disables live backdrop blur while mirroring is active to preserve dedicated GPU fill-rate',
    ],
  },
  {
    key: 'improvements',
    items: [
      'Interactive Mirror Stage controls including full-screen mode, touch/pointer injection, Android hardware key actions, and quick quality/FPS switching',
      'Direct WebUSB and Web Bluetooth device discovery pickers plus TCP/IP wireless pairing helper',
      'One-click platform auto-detection in Download Center for Windows (.exe/.msi), macOS (.dmg/.zip), and Linux (.AppImage/.deb)',
    ],
  },
  {
    key: 'security',
    items: [
      'Ed25519 digital signature and SHA-256 checksum verification before streaming or installing update packages',
      'Strict parameterized ADB command execution preventing shell injection and validating serials, ports, and hostnames',
      'Email 6-digit OTP verification, session revocation, trusted device tracking, and non-destructive updates preserving user data',
    ],
  },
  {
    key: 'compatibility',
    items: [
      'Cross-platform desktop installers for Windows 64-bit & 32-bit, macOS Apple Silicon & Intel, and Linux AppImage/Debian',
      'Works with Android devices over USB ADB, Wi-Fi ADB, and direct LAN WebRTC companion streaming',
    ],
  },
];

export function mergeReleaseCategories(
  primary: ReleaseNoteCategory[],
  supplemental: Array<{ key: ReleaseCategoryKey; items: string[] }>
): ReleaseNoteCategory[] {
  const buckets = new Map<ReleaseCategoryKey, string[]>();
  const seen = new Set<string>();

  const pushUnique = (key: ReleaseCategoryKey, item: string) => {
    const cleaned = item.trim();
    if (!cleaned) return;
    const norm = cleaned.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    if (!norm || seen.has(norm)) return;
    seen.add(norm);
    const list = buckets.get(key) || [];
    list.push(cleaned);
    buckets.set(key, list);
  };

  for (const cat of primary) {
    for (const item of cat.items) {
      pushUnique(cat.key, item);
    }
  }
  for (const cat of supplemental) {
    for (const item of cat.items) {
      pushUnique(cat.key, item);
    }
  }

  return CATEGORY_META.map((meta) => ({
    key: meta.key,
    label: meta.label,
    items: buckets.get(meta.key) || [],
  })).filter((cat) => cat.items.length > 0);
}

export function parseReleaseNotesWithCatalog(
  rawBody: string,
  extraCommits: string[] = []
): ParsedReleaseNotes {
  const base = parseReleaseNotes(rawBody, extraCommits);
  const totalItems = base.categories.reduce((sum, c) => sum + c.items.length, 0);
  if (totalItems >= 6) {
    return base;
  }
  return {
    ...base,
    categories: mergeReleaseCategories(base.categories, VERIFIED_FEATURE_MANIFEST),
  };
}

export function enrichReleaseNotesMarkdown(rawBody: string): string {
  const base = parseReleaseNotes(rawBody);
  const totalItems = base.categories.reduce((sum, c) => sum + c.items.length, 0);
  if (totalItems >= 6) {
    return rawBody;
  }
  const merged = mergeReleaseCategories(base.categories, VERIFIED_FEATURE_MANIFEST);
  const sections = merged.map(
    (cat) => `### ${cat.label}\n${cat.items.map((item) => `- ${item}`).join('\n')}`
  );
  if (base.changelogUrl) {
    sections.push(`**Full Changelog**: ${base.changelogUrl}`);
  }
  return sections.join('\n\n');
}

export function formatBytes(bytes: number | null | undefined): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return '—';
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${Math.round(bytes)} B`;
}

export function formatSpeed(bytesPerSec: number | null | undefined): string | null {
  if (!bytesPerSec || !Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return null;
  if (bytesPerSec >= 1024 * 1024) return `${(bytesPerSec / (1024 * 1024)).toFixed(1)} MB/s`;
  if (bytesPerSec >= 1024) return `${Math.round(bytesPerSec / 1024)} KB/s`;
  return `${Math.round(bytesPerSec)} B/s`;
}

export function formatEta(remainingBytes: number, bytesPerSec: number): string | null {
  if (
    !Number.isFinite(remainingBytes) ||
    !Number.isFinite(bytesPerSec) ||
    remainingBytes <= 0 ||
    bytesPerSec <= 1024
  ) {
    return null;
  }
  const seconds = Math.ceil(remainingBytes / bytesPerSec);
  if (seconds < 60) return `${seconds}s left`;
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins}m ${secs.toString().padStart(2, '0')}s left`;
}

export function formatReleaseDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}
