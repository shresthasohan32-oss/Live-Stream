import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const RELEASE_TAG = (process.env.RELEASE_TAG || process.argv[2] || '').trim();
const REPO = (process.env.RELEASE_REPO || process.env.GITHUB_REPOSITORY || '').trim();
const OUT_FILE = process.argv[3] || path.join('downloaded-artifacts', 'RELEASE_NOTES.md');

const SECTIONS = [
  { key: 'features', heading: 'New Features' },
  { key: 'performance', heading: 'Performance Improvements' },
  { key: 'improvements', heading: 'Improvements' },
  { key: 'fixes', heading: 'Bug Fixes' },
  { key: 'ui', heading: 'UI/UX Improvements' },
  { key: 'security', heading: 'Security Updates' },
  { key: 'compatibility', heading: 'Compatibility' },
  { key: 'other', heading: 'Other Changes' },
];

const PREFIXES = [
  [/^perf(\([^)]*\))?!?:\s*/i, 'performance'],
  [/^feat(\([^)]*\))?!?:\s*/i, 'features'],
  [/^fix(\([^)]*\))?!?:\s*/i, 'fixes'],
  [/^sec(urity)?(\([^)]*\))?!?:\s*/i, 'security'],
  [/^(ui|ux|style)(\([^)]*\))?!?:\s*/i, 'ui'],
  [/^(compat|deps?|build|ci)(\([^)]*\))?!?:\s*/i, 'compatibility'],
  [/^(improve|enhance|refactor|chore)(\([^)]*\))?!?:\s*/i, 'improvements'],
];

const KEYWORDS = [
  [/\b(faster|speed|latency|fps|h\.?264|websocket|memory|cpu|cache|caching|lag|smooth|optimi[sz]|startup|load(ing)? time|bandwidth|bitrate|throughput)\b/i, 'performance'],
  [/\b(security|encrypt|token|csrf|xss|ssrf|cookie|hmac|sha-?256|sanitiz|permission|audit|rate[- ]?limit|secret|credential)\b/i, 'security'],
  [/\b(fix(ed|es)?|bug|crash|error|broken|fail(ed|ing)?|stuck|freeze|timeout|repair|resolve[sd]?|workflow|yaml|autofill)\b/i, 'fixes'],
  [/\b(ui|ux|theme|color|colour|logo|icon|emblem|favicon|splash|modal|popup|dialog|glass|layout|sidebar|header|responsive|animation|notification|dark mode|redesign|polish)\b/i, 'ui'],
  [/\b(windows|macos|linux|ubuntu|arm64|x64|intel|apple silicon|msi|nsis|dmg|appimage|deb|electron|browser|android|adb|scrcpy|ffmpeg|dependenc|compatib|upgrade)\b/i, 'compatibility'],
  [/\b(add(ed|s)?|new|introduce[sd]?|support(s|ed)?|launch(ed)?|create[sd]?|download center|version history|auto[- ]?detect|payment|khalti|esewa)\b/i, 'features'],
  [/\b(improv(e|ed|es|ement)|better|clean(er|ed)?|updat(e|ed|es)|enhanc(e|ed|ement)|refin(e|ed)|streamlin(e|ed)|simplif(y|ied)|handling|notes?|changelog)\b/i, 'improvements'],
];

function git(args) {
  return execFileSync('git', args, { encoding: 'utf8' }).trim();
}

function findPreviousTag(currentTag) {
  try {
    const tags = git(['tag', '--list', 'v*.*.*', '--sort=-v:refname'])
      .split(/\r?\n/)
      .map((t) => t.trim())
      .filter(Boolean);
    return tags.find((t) => t !== currentTag) || null;
  } catch {
    return null;
  }
}

function classify(raw) {
  for (const [rx, key] of PREFIXES) {
    if (rx.test(raw)) return key;
  }
  for (const [rx, key] of KEYWORDS) {
    if (rx.test(raw)) return key;
  }
  return 'other';
}

function cleanSubject(raw) {
  let s = raw.trim();
  for (const [rx] of PREFIXES) {
    if (rx.test(s)) {
      s = s.replace(rx, '');
      break;
    }
  }
  s = s.trim();
  if (!s) return '';
  return s.charAt(0).toUpperCase() + s.slice(1);
}

const prevTag = findPreviousTag(RELEASE_TAG);
let rawLines = [];
try {
  const rangeArgs = prevTag
    ? ['log', `${prevTag}..HEAD`, '--no-merges', '--pretty=format:%s']
    : ['log', '-n', '20', '--no-merges', '--pretty=format:%s'];
  rawLines = git(rangeArgs).split(/\r?\n/).filter(Boolean);
} catch {
  rawLines = [];
}

const buckets = new Map();
const seen = new Set();

for (const line of rawLines) {
  if (/^v?\d+\.\d+\.\d+(-[A-Za-z0-9.-]+)?$/.test(line.trim())) continue;
  if (/^bump (version|package)/i.test(line.trim())) continue;
  const key = classify(line);
  const cleaned = cleanSubject(line);
  if (!cleaned) continue;
  const norm = cleaned.toLowerCase();
  if (seen.has(norm)) continue;
  seen.add(norm);
  const list = buckets.get(key) || [];
  list.push(cleaned);
  buckets.set(key, list);
}

const parts = [];
for (const section of SECTIONS) {
  const items = buckets.get(section.key);
  if (!items || items.length === 0) continue;
  parts.push(`### ${section.heading}\n${items.map((item) => `- ${item}`).join('\n')}`);
}

if (parts.length === 0) {
  parts.push(`### Improvements\n- Release build for ${RELEASE_TAG || 'latest version'}.`);
}

if (REPO && RELEASE_TAG) {
  const url = prevTag
    ? `https://github.com/${REPO}/compare/${prevTag}...${RELEASE_TAG}`
    : `https://github.com/${REPO}/commits/${RELEASE_TAG}`;
  parts.push(`**Full Changelog**: ${url}`);
}

fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
fs.writeFileSync(OUT_FILE, `${parts.join('\n\n')}\n`, 'utf8');
console.log(`Generated categorized release notes at ${OUT_FILE} (from ${prevTag || 'recent commits'})`);
