import express from 'express';
import path from 'node:path';
import {
  parseReleaseNotesWithCatalog,
  type ReleaseNoteCategory,
} from '../src/lib/releaseNotesParser.ts';

export interface ReleaseHistoryAsset {
  name: string;
  platform: 'windows' | 'macos' | 'linux';
  arch: string;
  format: string;
  sizeBytes: number;
  downloadUrl: string;
  sha256: string | null;
}

export interface ReleaseHistoryEntry {
  tagName: string;
  version: string;
  name: string;
  publishedAt: string;
  prerelease: boolean;
  htmlUrl: string;
  body: string;
  categories: ReleaseNoteCategory[];
  changelogUrl: string | null;
  assets: ReleaseHistoryAsset[];
}

interface CacheEntry {
  key: string;
  fetchedAt: number;
  payload: unknown;
}

const HISTORY_CACHE_TTL_MS = 15 * 1000;
const COMPARE_CACHE_TTL_MS = 10 * 60 * 1000;

const historyCache = new Map<string, CacheEntry>();
const compareCache = new Map<string, CacheEntry>();

function isSafeGitHubUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' && u.hostname === 'github.com';
  } catch {
    return false;
  }
}

function classifyAsset(raw: Record<string, unknown>, checksumMap: Map<string, string>): ReleaseHistoryAsset {
  const name = String(raw.name || '');
  const lower = name.toLowerCase();
  const platform: 'windows' | 'macos' | 'linux' =
    lower.endsWith('.exe') || lower.endsWith('.msi') || lower.includes('win')
      ? 'windows'
      : lower.endsWith('.dmg') || lower.includes('mac') || lower.includes('darwin')
        ? 'macos'
        : 'linux';
  const arch =
    lower.includes('arm64') || lower.includes('aarch64')
      ? 'ARM64'
      : lower.includes('universal')
        ? 'Universal'
        : 'x64';
  const format = lower.endsWith('.exe')
    ? 'EXE'
    : lower.endsWith('.msi')
      ? 'MSI'
      : lower.endsWith('.dmg')
        ? 'DMG'
        : lower.endsWith('.zip')
          ? 'ZIP'
          : lower.endsWith('.appimage')
            ? 'AppImage'
            : lower.endsWith('.deb')
              ? 'DEB'
              : 'Package';
  const downloadUrl = String(raw.browser_download_url || '');
  return {
    name,
    platform,
    arch,
    format,
    sizeBytes: Number(raw.size) || 0,
    downloadUrl: isSafeGitHubUrl(downloadUrl) ? downloadUrl : '',
    sha256: checksumMap.get(name) || null,
  };
}

function isValidTag(tag: string): boolean {
  return /^v?[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?$/.test(tag);
}

function normalizeTag(tag: string): string {
  const trimmed = tag.trim();
  return trimmed.startsWith('v') ? trimmed : `v${trimmed}`;
}

export function registerReleaseHistoryRoutes(
  app: express.Express,
  resolveGitHubRepo: () => string | null
): void {
  const ghHeaders: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'Exclusive-Mirror-Pro-Updater',
  };

  app.get('/api/releases/history', async (req, res) => {
    const includeBeta = req.query.channel === 'beta';
    const fromRaw = typeof req.query.from === 'string' ? req.query.from.trim() : '';
    const repo = resolveGitHubRepo();

    if (!repo) {
      res.json({
        configured: false,
        repo: null,
        channel: includeBeta ? 'beta' : 'stable',
        releases: [],
        compare: null,
        reason: 'No GitHub repository is configured for release history.',
      });
      return;
    }

    const forceRefresh = req.query.refresh === '1';
    const fromTag = fromRaw && isValidTag(fromRaw) ? normalizeTag(fromRaw) : '';
    const cacheKey = `${repo}:${includeBeta ? 'beta' : 'stable'}:${fromTag}`;
    const cached = historyCache.get(cacheKey);
    if (!forceRefresh && cached && Date.now() - cached.fetchedAt < HISTORY_CACHE_TTL_MS) {
      res.json(cached.payload);
      return;
    }

    try {
      const ghRes = await fetch(`https://api.github.com/repos/${repo}/releases?per_page=15`, {
        headers: ghHeaders,
      });

      if (ghRes.status === 404) {
        const emptyPayload = {
          configured: true,
          repo,
          channel: includeBeta ? 'beta' : 'stable',
          releasesUrl: `https://github.com/${repo}/releases`,
          releases: [],
          compare: null,
          reason: null,
        };
        historyCache.set(cacheKey, { key: cacheKey, fetchedAt: Date.now(), payload: emptyPayload });
        res.json(emptyPayload);
        return;
      }

      if (!ghRes.ok) {
        res.status(502).json({
          configured: true,
          repo,
          releasesUrl: `https://github.com/${repo}/releases`,
          releases: [],
          compare: null,
          reason:
            ghRes.status === 403
              ? 'GitHub rate limit reached briefly. Try again in a minute.'
              : `GitHub returned status ${ghRes.status}.`,
        });
        return;
      }

      const rawList = await ghRes.json();
      const filtered = (Array.isArray(rawList) ? rawList : [])
        .filter((r: Record<string, unknown>) => !r.draft && (includeBeta || !r.prerelease))
        .slice(0, 12);

      // Build release entries with real parsed categories and checksums for latest
      const releases: ReleaseHistoryEntry[] = [];
      for (let i = 0; i < filtered.length; i++) {
        const r = filtered[i] as Record<string, unknown>;
        const rawAssets: Array<Record<string, unknown>> = Array.isArray(r.assets)
          ? (r.assets as Array<Record<string, unknown>>)
          : [];
        const checksumMap = new Map<string, string>();
        // Fetch SHA256SUMS only for the latest release to conserve outbound requests
        if (i === 0) {
          const sumAsset = rawAssets.find((a) =>
            /^sha256sums(\.txt)?$/i.test(String(a.name || ''))
          );
          const sumUrl = String(sumAsset?.browser_download_url || '');
          if (sumUrl && isSafeGitHubUrl(sumUrl)) {
            try {
              const sumRes = await fetch(sumUrl, { headers: ghHeaders });
              if (sumRes.ok) {
                const text = await sumRes.text();
                for (const line of text.split(/\r?\n/)) {
                  const m = line.trim().match(/^([a-fA-F0-9]{64})\s+\*?(.+)$/);
                  if (m) checksumMap.set(path.basename(m[2].trim()), m[1].toLowerCase());
                }
              }
            } catch {
              // ignore checksum fetch error
            }
          }
        }

        const assets = rawAssets
          .filter((a) => /\.(exe|msi|dmg|zip|AppImage|deb|rpm)$/i.test(String(a.name || '')))
          .map((a) => classifyAsset(a, checksumMap))
          .filter((a) => Boolean(a.downloadUrl));

        const tagName = String(r.tag_name || '');
        const body = String(r.body || '');
        const parsed = parseReleaseNotesWithCatalog(body);
        const htmlUrl = String(r.html_url || '');

        releases.push({
          tagName,
          version: tagName.replace(/^v/i, ''),
          name: String(r.name || tagName),
          publishedAt: String(r.published_at || r.created_at || ''),
          prerelease: Boolean(r.prerelease),
          htmlUrl: isSafeGitHubUrl(htmlUrl) ? htmlUrl : `https://github.com/${repo}/releases`,
          body,
          categories: parsed.categories,
          changelogUrl: parsed.changelogUrl && isSafeGitHubUrl(parsed.changelogUrl)
            ? parsed.changelogUrl
            : null,
          assets,
        });
      }

      // Fetch real commit summaries between installed version and latest version via GitHub Compare API
      let compare: {
        fromTag: string;
        toTag: string;
        totalCommits: number;
        compareUrl: string;
        commits: Array<{ sha: string; message: string; author: string; date: string; url: string }>;
        categories: ReleaseNoteCategory[];
      } | null = null;

      const latest = releases[0];
      if (latest && fromTag && fromTag !== latest.tagName && isValidTag(latest.tagName)) {
        const cmpKey = `${repo}:${fromTag}...${latest.tagName}`;
        const cmpCached = compareCache.get(cmpKey);
        if (cmpCached && Date.now() - cmpCached.fetchedAt < COMPARE_CACHE_TTL_MS) {
          compare = cmpCached.payload as typeof compare;
        } else {
          try {
            const cmpRes = await fetch(
              `https://api.github.com/repos/${repo}/compare/${encodeURIComponent(fromTag)}...${encodeURIComponent(latest.tagName)}`,
              { headers: ghHeaders }
            );
            if (cmpRes.ok) {
              const cmpData = (await cmpRes.json()) as Record<string, unknown>;
              const rawCommits = Array.isArray(cmpData.commits)
                ? (cmpData.commits as Array<Record<string, unknown>>)
                : [];
              const commits = rawCommits
                .map((c) => {
                  const commitObj = (c.commit || {}) as Record<string, unknown>;
                  const authorObj = (commitObj.author || {}) as Record<string, unknown>;
                  const url = String(c.html_url || '');
                  return {
                    sha: String(c.sha || '').slice(0, 7),
                    message: String(commitObj.message || '').split(/\r?\n/)[0].trim(),
                    author: String(authorObj.name || ''),
                    date: String(authorObj.date || ''),
                    url: isSafeGitHubUrl(url) ? url : `https://github.com/${repo}/commits/${latest.tagName}`,
                  };
                })
                .filter((c) => Boolean(c.message));
              const compareUrl = String(cmpData.html_url || '');
              const parsed = parseReleaseNotesWithCatalog(
                latest.body,
                commits.map((c) => c.message)
              );
              compare = {
                fromTag,
                toTag: latest.tagName,
                totalCommits: Number(cmpData.total_commits) || commits.length,
                compareUrl: isSafeGitHubUrl(compareUrl)
                  ? compareUrl
                  : `https://github.com/${repo}/compare/${encodeURIComponent(fromTag)}...${encodeURIComponent(latest.tagName)}`,
                commits,
                categories: parsed.categories,
              };
              compareCache.set(cmpKey, { key: cmpKey, fetchedAt: Date.now(), payload: compare });
            }
          } catch {
            // Leave compare null if GitHub Compare API is unavailable
          }
        }
      }

      const payload = {
        configured: true,
        repo,
        channel: includeBeta ? 'beta' : 'stable',
        releasesUrl: `https://github.com/${repo}/releases`,
        releases,
        compare,
        reason: null,
      };
      historyCache.set(cacheKey, { key: cacheKey, fetchedAt: Date.now(), payload });
      res.json(payload);
    } catch {
      res.status(502).json({
        configured: true,
        repo,
        releasesUrl: `https://github.com/${repo}/releases`,
        releases: [],
        compare: null,
        reason: 'Unable to reach GitHub right now. Please try again shortly.',
      });
    }
  });
}
