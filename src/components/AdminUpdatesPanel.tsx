import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Monitor,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  UpdateChannel,
  UpdateClientTelemetry,
  UpdatePlatformKey,
  UpdateReleaseRecord,
  UpdateRollbackEvent,
} from '../types';
import { formatBytes } from '../lib/releaseNotesParser';

interface AdminUpdatesPanelProps {
  authFetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
  onPolicyUpdated?: () => Promise<void>;
}

interface OverviewPayload {
  releases: UpdateReleaseRecord[];
  clients: UpdateClientTelemetry[];
  rollbacks: UpdateRollbackEvent[];
  signingKey: {
    keyId: string;
    algorithm: string;
    publicKeyPem: string;
  };
  platforms: Array<{ key: UpdatePlatformKey; label: string }>;
}

const DEFAULT_PLATFORMS: Array<{ key: UpdatePlatformKey; label: string }> = [
  { key: 'win-x64', label: 'Windows 64-bit (x64)' },
  { key: 'win-ia32', label: 'Windows 32-bit (x86 / ia32)' },
  { key: 'linux-x64', label: 'Linux 64-bit (x64)' },
  { key: 'linux-arm64', label: 'Linux ARM64' },
  { key: 'darwin-x64', label: 'macOS Intel (x64)' },
  { key: 'darwin-arm64', label: 'macOS Apple Silicon (ARM64)' },
];

export const AdminUpdatesPanel: React.FC<AdminUpdatesPanelProps> = ({
  authFetch,
  onNotify,
  onPolicyUpdated,
}) => {
  const [loading, setLoading] = useState(true);
  const [releases, setReleases] = useState<UpdateReleaseRecord[]>([]);
  const [clients, setClients] = useState<UpdateClientTelemetry[]>([]);
  const [rollbacks, setRollbacks] = useState<UpdateRollbackEvent[]>([]);
  const [signingKey, setSigningKey] = useState<OverviewPayload['signingKey'] | null>(null);
  const [platforms, setPlatforms] = useState(DEFAULT_PLATFORMS);

  // Create release form
  const [versionInput, setVersionInput] = useState('');
  const [channelInput, setChannelInput] = useState<UpdateChannel>('stable');
  const [minSupportedInput, setMinSupportedInput] = useState('2.0.4');
  const [mandatoryInput, setMandatoryInput] = useState(true);
  const [notesInput, setNotesInput] = useState('');
  const [savingRelease, setSavingRelease] = useState(false);

  // Upload tracking per release + platformKey
  const [uploadingSlot, setUploadingSlot] = useState<string | null>(null);

  // Rollback modal / inline prompt
  const [rollbackTarget, setRollbackTarget] = useState<string | null>(null);
  const [rollbackReason, setRollbackReason] = useState('');
  const [rollbackToVersion, setRollbackToVersion] = useState('');
  const [rollbackBusy, setRollbackBusy] = useState(false);

  // Client monitor filters
  const [clientFilter, setClientFilter] = useState<'all' | 'outdated'>('all');
  const [clientSearch, setClientSearch] = useState('');

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const res = await authFetch('/api/admin/updates/overview', { cache: 'no-store' });
      const data = (await res.json()) as OverviewPayload & { error?: string };
      if (!res.ok) {
        onNotify(data.error || 'Could not load updates console.', 'error');
        return;
      }
      setReleases(Array.isArray(data.releases) ? data.releases : []);
      setClients(Array.isArray(data.clients) ? data.clients : []);
      setRollbacks(Array.isArray(data.rollbacks) ? data.rollbacks : []);
      setSigningKey(data.signingKey || null);
      if (Array.isArray(data.platforms) && data.platforms.length > 0) {
        setPlatforms(data.platforms);
      }
    } catch {
      onNotify('Network error loading release management data.', 'error');
    } finally {
      setLoading(false);
    }
  }, [authFetch, onNotify]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const handlePublishRelease = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!versionInput.trim()) {
      onNotify('Enter a semantic version number (e.g. 2.1.0).', 'error');
      return;
    }
    setSavingRelease(true);
    try {
      const res = await authFetch('/api/admin/updates/releases', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          version: versionInput.trim(),
          channel: channelInput,
          minSupportedVersion: minSupportedInput.trim() || '2.0.0',
          mandatory: channelInput === 'stable' ? mandatoryInput : false,
          releaseNotes: notesInput.trim(),
          activate: true,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        onNotify(data.error || 'Could not publish release.', 'error');
        return;
      }
      onNotify(
        `Release v${data.release.version} (${data.release.channel}) saved. Upload OS installers below.`,
        'success'
      );
      setVersionInput('');
      setNotesInput('');
      await loadOverview();
      await onPolicyUpdated?.();
    } finally {
      setSavingRelease(false);
    }
  };

  const handleUploadBinary = async (
    version: string,
    platformKey: UpdatePlatformKey,
    file: File | undefined
  ) => {
    if (!file) return;
    const slotKey = `${version}:${platformKey}`;
    setUploadingSlot(slotKey);
    try {
      const form = new FormData();
      form.append('file', file);
      const res = await authFetch(
        `/api/admin/updates/releases/${encodeURIComponent(version)}/upload/${encodeURIComponent(platformKey)}`,
        {
          method: 'POST',
          body: form,
        }
      );
      const data = await res.json();
      if (!res.ok) {
        onNotify(data.error || `Failed to upload ${platformKey} package.`, 'error');
        return;
      }
      onNotify(
        `Signed & attached ${file.name} (${platformKey}) for v${version}.`,
        'success'
      );
      await loadOverview();
    } catch {
      onNotify('Upload failed due to a network interruption.', 'error');
    } finally {
      setUploadingSlot(null);
    }
  };

  const handleToggleMandatory = async (rel: UpdateReleaseRecord) => {
    if (rel.channel !== 'stable') {
      onNotify('Mandatory updates are enforced for Stable releases only.', 'info');
      return;
    }
    const res = await authFetch(`/api/admin/updates/releases/${encodeURIComponent(rel.version)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mandatory: !rel.mandatoryEffective }),
    });
    const data = await res.json();
    if (!res.ok) {
      onNotify(data.error || 'Could not update release policy.', 'error');
      return;
    }
    onNotify(
      `v${rel.version} is now ${data.release.mandatoryEffective ? 'Mandatory' : 'Optional'}.`,
      'success'
    );
    await loadOverview();
    await onPolicyUpdated?.();
  };

  const handleReactivate = async (version: string) => {
    const res = await authFetch(`/api/admin/updates/releases/${encodeURIComponent(version)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'active' }),
    });
    const data = await res.json();
    if (!res.ok) {
      onNotify(data.error || 'Could not activate release.', 'error');
      return;
    }
    onNotify(`Release v${version} re-activated.`, 'success');
    await loadOverview();
    await onPolicyUpdated?.();
  };

  const handleConfirmRollback = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rollbackTarget) return;
    setRollbackBusy(true);
    try {
      const res = await authFetch(
        `/api/admin/updates/releases/${encodeURIComponent(rollbackTarget)}/rollback`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            reason: rollbackReason.trim() || 'Faulty build disabled by administrator',
            targetStableVersion: rollbackToVersion.trim() || null,
          }),
        }
      );
      const data = await res.json();
      if (!res.ok) {
        onNotify(data.error || 'Rollback failed.', 'error');
        return;
      }
      onNotify(
        data.restored
          ? `Disabled v${rollbackTarget} and rolled back clients to v${data.restored.version}.`
          : `Disabled faulty release v${rollbackTarget}.`,
        'success'
      );
      setRollbackTarget(null);
      setRollbackReason('');
      setRollbackToVersion('');
      await loadOverview();
      await onPolicyUpdated?.();
    } finally {
      setRollbackBusy(false);
    }
  };

  const handleDeleteRelease = async (version: string) => {
    const res = await authFetch(`/api/admin/updates/releases/${encodeURIComponent(version)}`, {
      method: 'DELETE',
    });
    const data = await res.json();
    if (!res.ok) {
      onNotify(data.error || 'Could not delete release.', 'error');
      return;
    }
    onNotify(`Removed v${version} from repository.`, 'info');
    await loadOverview();
  };

  const filteredClients = useMemo(() => {
    const q = clientSearch.trim().toLowerCase();
    return clients.filter((c) => {
      if (clientFilter === 'outdated' && c.complianceState === 'up_to_date') return false;
      if (!q) return true;
      return (
        c.clientId.toLowerCase().includes(q) ||
        (c.username || '').toLowerCase().includes(q) ||
        c.installedVersion.toLowerCase().includes(q) ||
        c.platformKey.toLowerCase().includes(q)
      );
    });
  }, [clients, clientFilter, clientSearch]);

  const outdatedCount = clients.filter(
    (c) => c.complianceState === 'mandatory_locked' || c.complianceState === 'optional_update'
  ).length;
  const lockedCount = clients.filter((c) => c.complianceState === 'mandatory_locked').length;
  const activeStable = releases.find((r) => r.channel === 'stable' && r.status === 'active');

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20 text-sm text-[#94A3B8] gap-2">
        <Loader2 className="h-4 w-4 animate-spin text-sky-400" />
        Loading release management console…
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Top KPI & Signing Authority Bar */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <div className="rounded-xl bg-[#081322] p-4 panel-border">
          <p className="text-xs text-[#94A3B8]">Active Stable Release</p>
          <p className="mt-1.5 font-mono text-xl font-semibold tabular-nums text-[#34D399]">
            {activeStable ? `v${activeStable.version}` : 'None (GitHub Fallback)'}
          </p>
        </div>
        <div className="rounded-xl bg-[#081322] p-4 panel-border">
          <p className="text-xs text-[#94A3B8]">Signing Key (Ed25519)</p>
          <p className="mt-1.5 font-mono text-sm font-semibold tabular-nums text-white truncate">
            {signingKey ? signingKey.keyId : '—'}
          </p>
        </div>
        <div className="rounded-xl bg-[#081322] p-4 panel-border">
          <p className="text-xs text-[#94A3B8]">Tracked Clients</p>
          <p className="mt-1.5 font-mono text-xl font-semibold tabular-nums text-white">
            {clients.length}
          </p>
        </div>
        <div className="rounded-xl bg-[#081322] p-4 panel-border">
          <p className="text-xs text-[#94A3B8]">Outdated / Locked</p>
          <p className="mt-1.5 font-mono text-xl font-semibold tabular-nums text-amber-300">
            {outdatedCount} <span className="text-xs text-rose-400">({lockedCount} locked)</span>
          </p>
        </div>
      </div>

      {/* Create / Publish Release Form */}
      <form
        onSubmit={handlePublishRelease}
        className="rounded-xl bg-[#081322] p-5 panel-border space-y-4 text-xs"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-white">Publish New Update Release</h3>
            <p className="text-[#94A3B8]">
              Every uploaded binary is hashed with SHA-256 and signed server-side with Ed25519.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadOverview()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#0B1C33] px-3 py-1.5 text-xs text-[#CBE4FA] panel-border hover:bg-[#122B4B] cursor-pointer"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <label className="block text-[#94A3B8]">
            Version (SemVer)
            <input
              type="text"
              value={versionInput}
              onChange={(e) => setVersionInput(e.target.value)}
              placeholder="e.g. 2.1.0"
              className="mt-1 w-full rounded-lg bg-[#050B16] px-3 py-2 font-mono text-white placeholder-[#475569] panel-border"
            />
          </label>
          <label className="block text-[#94A3B8]">
            Channel
            <select
              value={channelInput}
              onChange={(e) => {
                const next = e.target.value === 'beta' ? 'beta' : 'stable';
                setChannelInput(next);
                if (next === 'beta') setMandatoryInput(false);
              }}
              className="mt-1 w-full rounded-lg bg-[#050B16] px-3 py-2 text-white panel-border"
            >
              <option value="stable">Stable (Production)</option>
              <option value="beta">Beta (Optional Only)</option>
            </select>
          </label>
          <label className="block text-[#94A3B8]">
            Min Supported Version
            <input
              type="text"
              value={minSupportedInput}
              onChange={(e) => setMinSupportedInput(e.target.value)}
              placeholder="e.g. 2.0.4"
              className="mt-1 w-full rounded-lg bg-[#050B16] px-3 py-2 font-mono text-white placeholder-[#475569] panel-border"
            />
          </label>
          <div className="flex flex-col justify-end pb-1">
            <label className="inline-flex items-center gap-2 text-white cursor-pointer">
              <input
                type="checkbox"
                checked={channelInput === 'stable' ? mandatoryInput : false}
                disabled={channelInput === 'beta'}
                onChange={(e) => setMandatoryInput(e.target.checked)}
                className="rounded border-white/20 bg-[#050B16]"
              />
              <span>Enforce Mandatory Lock</span>
            </label>
            <span className="mt-1 text-[11px] text-[#64748B]">
              {channelInput === 'beta'
                ? 'Disabled on Beta releases'
                : 'Locks outdated clients until updated'}
            </span>
          </div>
        </div>

        <label className="block text-[#94A3B8]">
          Release Notes / What&apos;s New
          <textarea
            rows={3}
            value={notesInput}
            onChange={(e) => setNotesInput(e.target.value)}
            placeholder="- Low-latency H.264 pipeline fixes&#10;- Mandatory cryptographic package signing"
            className="mt-1 w-full rounded-lg bg-[#050B16] px-3 py-2 text-white placeholder-[#475569] panel-border"
          />
        </label>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={savingRelease}
            className="inline-flex items-center gap-2 rounded-lg bg-[#0EA5E9] hover:bg-[#0284C7] disabled:opacity-50 px-4 py-2 font-semibold text-white cursor-pointer"
          >
            {savingRelease ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ShieldCheck className="h-3.5 w-3.5" />}
            Create / Publish Release
          </button>
        </div>
      </form>

      {/* Release Matrix & OS Installer Uploads */}
      <div className="space-y-4">
        <h3 className="text-sm font-semibold text-white">
          Published Releases &amp; Platform Packages ({releases.length})
        </h3>
        {releases.length === 0 ? (
          <div className="rounded-xl bg-[#081322] p-6 panel-border text-xs text-[#94A3B8]">
            No self-hosted releases published yet. Clients fall back to GitHub Releases until you publish a release above.
          </div>
        ) : (
          releases.map((rel) => {
            const stableAlternatives = releases.filter(
              (other) => other.channel === 'stable' && other.version !== rel.version
            );
            return (
              <div key={rel.version} className="rounded-xl bg-[#081322] p-5 panel-border space-y-4 text-xs">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <span className="font-mono text-base font-semibold text-white">
                        v{rel.version}
                      </span>
                      <span className="font-mono text-[11px] uppercase text-[#38BDF8]">
                        {rel.channel}
                      </span>
                      <span
                        className={`font-mono text-[11px] uppercase ${
                          rel.status === 'active'
                            ? 'text-emerald-400'
                            : rel.status === 'rolled_back'
                              ? 'text-amber-400'
                              : 'text-rose-400'
                        }`}
                      >
                        {rel.status}
                      </span>
                      {rel.mandatoryEffective && (
                        <span className="font-mono text-[11px] text-rose-300">
                          Mandatory Lock
                        </span>
                      )}
                      <span className="font-mono text-[11px] text-[#94A3B8]">
                        Min Supported: v{rel.minSupportedVersion}
                      </span>
                    </div>
                    {rel.disabledReason && (
                      <p className="text-amber-300">
                        Disabled reason: {rel.disabledReason}
                        {rel.rollbackTargetVersion ? ` (Rolled back to v${rel.rollbackTargetVersion})` : ''}
                      </p>
                    )}
                    {rel.releaseNotes && (
                      <p className="text-[#CBD5E1] whitespace-pre-line">{rel.releaseNotes}</p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {rel.channel === 'stable' && rel.status === 'active' && (
                      <button
                        type="button"
                        onClick={() => void handleToggleMandatory(rel)}
                        className="rounded-lg bg-[#0B1C33] px-3 py-1.5 text-white panel-border hover:bg-[#132B4B] cursor-pointer"
                      >
                        {rel.mandatoryEffective ? 'Make Optional' : 'Mark Mandatory'}
                      </button>
                    )}
                    {rel.status === 'active' ? (
                      <button
                        type="button"
                        onClick={() => {
                          setRollbackTarget(rel.version);
                          setRollbackToVersion(stableAlternatives[0]?.version || '');
                        }}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500/15 border border-amber-400/35 px-3 py-1.5 text-amber-300 hover:bg-amber-500/25 cursor-pointer"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        Disable &amp; Roll Back
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => void handleReactivate(rel.version)}
                          className="rounded-lg bg-emerald-500/15 border border-emerald-400/35 px-3 py-1.5 text-emerald-300 hover:bg-emerald-500/25 cursor-pointer"
                        >
                          Re-Activate
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteRelease(rel.version)}
                          aria-label={`Delete release ${rel.version}`}
                          className="rounded-lg bg-rose-500/15 border border-rose-400/35 p-1.5 text-rose-300 hover:bg-rose-500/25 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {/* Inline Rollback Confirmation */}
                {rollbackTarget === rel.version && (
                  <form
                    onSubmit={handleConfirmRollback}
                    className="rounded-lg bg-[#050B16] p-4 border border-amber-400/35 space-y-3"
                  >
                    <p className="font-semibold text-amber-300 flex items-center gap-1.5">
                      <AlertTriangle className="h-4 w-4" />
                      Disable faulty v{rel.version} and roll back?
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <label className="block text-[#94A3B8]">
                        Restore Stable Version
                        <select
                          value={rollbackToVersion}
                          onChange={(e) => setRollbackToVersion(e.target.value)}
                          className="mt-1 w-full rounded bg-[#081322] px-2.5 py-1.5 text-white panel-border"
                        >
                          <option value="">Previous active Stable release (auto)</option>
                          {stableAlternatives.map((alt) => (
                            <option key={alt.version} value={alt.version}>
                              v{alt.version} ({alt.status})
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="block text-[#94A3B8]">
                        Rollback Reason
                        <input
                          type="text"
                          value={rollbackReason}
                          onChange={(e) => setRollbackReason(e.target.value)}
                          placeholder="e.g. Encoder crash on Windows 32-bit"
                          className="mt-1 w-full rounded bg-[#081322] px-2.5 py-1.5 text-white panel-border"
                        />
                      </label>
                    </div>
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setRollbackTarget(null)}
                        className="rounded bg-[#112540] px-3 py-1.5 text-[#E2E8F0] cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={rollbackBusy}
                        className="rounded bg-amber-500 hover:bg-amber-400 px-3.5 py-1.5 font-semibold text-[#050B16] cursor-pointer"
                      >
                        {rollbackBusy ? 'Rolling Back…' : 'Confirm Rollback'}
                      </button>
                    </div>
                  </form>
                )}

                {/* Per-Platform Binary Upload Grid (Win64, Win32, Linux, macOS) */}
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 pt-1">
                  {platforms.map((plat) => {
                    const art = rel.artifacts?.[plat.key];
                    const slotKey = `${rel.version}:${plat.key}`;
                    const isUploading = uploadingSlot === slotKey;
                    return (
                      <div
                        key={plat.key}
                        className="rounded-lg bg-[#050B16] p-3 panel-border flex flex-col justify-between gap-2"
                      >
                        <div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-medium text-white">{plat.label}</span>
                            {art ? (
                              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                            ) : (
                              <Monitor className="h-3.5 w-3.5 text-[#475569] shrink-0" />
                            )}
                          </div>
                          {art ? (
                            <div className="mt-1 space-y-0.5 font-mono text-[10px] text-[#94A3B8]">
                              <p className="text-[#CBD5E1] truncate">{art.fileName}</p>
                              <p className="tabular-nums">
                                {formatBytes(art.sizeBytes)} · SHA {art.sha256.slice(0, 10)}…
                              </p>
                              <p className="text-emerald-400">Ed25519 Signed ({art.keyId.slice(0, 8)})</p>
                            </div>
                          ) : (
                            <p className="mt-1 text-[11px] text-[#64748B]">
                              No installer uploaded yet
                            </p>
                          )}
                        </div>

                        <label className="inline-flex items-center justify-center gap-1.5 rounded-md bg-[#0B1C33] hover:bg-[#132B4B] px-2.5 py-1.5 text-[11px] font-medium text-[#CBE4FA] panel-border cursor-pointer">
                          {isUploading ? (
                            <>
                              <Loader2 className="h-3 w-3 animate-spin" />
                              Signing &amp; Uploading…
                            </>
                          ) : (
                            <>
                              <Upload className="h-3 w-3" />
                              {art ? 'Replace Installer' : 'Upload Installer'}
                            </>
                          )}
                          <input
                            type="file"
                            className="hidden"
                            disabled={isUploading}
                            onChange={(e) => {
                              const picked = e.target.files?.[0];
                              e.currentTarget.value = '';
                              void handleUploadBinary(rel.version, plat.key, picked);
                            }}
                          />
                        </label>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Installed Versions & Outdated Client Monitor */}
      <div className="rounded-xl bg-[#081322] p-5 panel-border space-y-4 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-white">
              Client Version Monitor ({filteredClients.length})
            </h3>
            <p className="text-[#94A3B8]">
              Live version checks reported on app launch across Windows, Linux, macOS, and Web clients.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={clientFilter}
              onChange={(e) => setClientFilter(e.target.value === 'outdated' ? 'outdated' : 'all')}
              className="rounded-lg bg-[#050B16] px-2.5 py-1.5 text-white panel-border"
            >
              <option value="all">All Clients</option>
              <option value="outdated">Outdated / Locked Only</option>
            </select>
            <div className="relative">
              <Search className="h-3.5 w-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={clientSearch}
                onChange={(e) => setClientSearch(e.target.value)}
                placeholder="Search user, version, OS..."
                className="rounded-lg bg-[#050B16] pl-8 pr-3 py-1.5 text-white placeholder-[#475569] panel-border"
              />
            </div>
          </div>
        </div>

        {filteredClients.length === 0 ? (
          <p className="text-[#64748B]">No clients match the selected filter.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left">
              <thead>
                <tr className="border-b border-white/10 text-[#64748B]">
                  <th className="py-2 pr-3 font-medium">Client / Account</th>
                  <th className="py-2 pr-3 font-medium">Installed</th>
                  <th className="py-2 pr-3 font-medium">OS Target</th>
                  <th className="py-2 pr-3 font-medium">Runtime</th>
                  <th className="py-2 pr-3 font-medium">Compliance</th>
                  <th className="py-2 text-right font-medium">Last Check</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {filteredClients.map((c) => (
                  <tr key={c.clientId} className="h-11">
                    <td className="pr-3">
                      <span className="font-medium text-white">
                        {c.username ? `@${c.username}` : 'Pre-Auth Client'}
                      </span>
                      <span className="block font-mono text-[10px] text-[#64748B]">
                        {c.clientId.slice(0, 18)}
                      </span>
                    </td>
                    <td className="pr-3 font-mono tabular-nums text-white">v{c.installedVersion}</td>
                    <td className="pr-3 font-mono text-[#94A3B8]">{c.platformKey}</td>
                    <td className="pr-3 uppercase font-mono text-[10px] text-[#38BDF8]">
                      {c.transportMode}
                    </td>
                    <td className="pr-3">
                      <span
                        className={
                          c.complianceState === 'up_to_date'
                            ? 'text-emerald-400'
                            : c.complianceState === 'mandatory_locked'
                              ? 'text-rose-400 font-semibold'
                              : c.complianceState === 'optional_update'
                                ? 'text-amber-300'
                                : 'text-[#94A3B8]'
                        }
                      >
                        {c.complianceState === 'up_to_date'
                          ? 'Up to Date'
                          : c.complianceState === 'mandatory_locked'
                            ? 'Mandatory Locked'
                            : c.complianceState === 'optional_update'
                              ? 'Update Available'
                              : 'Unverified'}
                      </span>
                    </td>
                    <td className="text-right font-mono tabular-nums text-[#64748B]">
                      {new Date(c.lastSeenAt).toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Rollback History */}
      {rollbacks.length > 0 && (
        <div className="rounded-xl bg-[#081322] p-5 panel-border space-y-2.5 text-xs">
          <h3 className="text-sm font-semibold text-white">Rollback Audit Trail</h3>
          <div className="space-y-2">
            {rollbacks.slice(0, 15).map((rb) => (
              <div
                key={rb.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[#050B16] px-3 py-2 panel-border"
              >
                <span className="text-[#CBD5E1]">
                  Disabled <strong className="font-mono text-rose-300">v{rb.disabledVersion}</strong>{' '}
                  → Restored{' '}
                  <strong className="font-mono text-emerald-400">
                    {rb.restoredVersion ? `v${rb.restoredVersion}` : 'None'}
                  </strong>{' '}
                  · {rb.reason} (@{rb.actor})
                </span>
                <span className="font-mono tabular-nums text-[#64748B]">
                  {new Date(rb.at).toLocaleString()}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
