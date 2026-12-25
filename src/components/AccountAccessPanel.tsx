import React, { useCallback, useEffect, useState } from 'react';
import {
  Shield,
  LogOut,
  KeyRound,
  Users,
  Trash2,
  Copy,
  Check,
  Loader2,
  Laptop,
  RefreshCw,
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
} from 'lucide-react';
import type { AuthMeta, AuthUser, UserRole, UserSessionSummary } from '../types';
import { toFriendlyMessage } from '../lib/friendlyMessage';

interface AccountAccessPanelProps {
  user: AuthUser;
  authFetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  onLogout: () => Promise<void>;
  onMetaUpdated: (meta: AuthMeta) => void;
}

export const AccountAccessPanel: React.FC<AccountAccessPanelProps> = ({
  user,
  authFetch,
  onLogout,
  onMetaUpdated,
}) => {
  const [sessions, setSessions] = useState<UserSessionSummary[]>([]);
  const [adminUsers, setAdminUsers] = useState<AuthUser[]>([]);
  const [allowPublicRegistration, setAllowPublicRegistration] = useState(false);
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<{
    type: 'ok' | 'error';
    text: string;
  } | null>(null);

  // Change password state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [changingPw, setChangingPw] = useState(false);

  // Admin reset token display
  const [issuedReset, setIssuedReset] = useState<{
    username: string;
    token: string;
  } | null>(null);
  const [copiedReset, setCopiedReset] = useState(false);

  const loadAccountData = useCallback(async () => {
    setLoading(true);
    try {
      const meRes = await authFetch('/api/auth/me');
      if (meRes.ok) {
        const meData = await meRes.json();
        setSessions(Array.isArray(meData.sessions) ? meData.sessions : []);
      }

      if (user.role === 'admin') {
        const [usersRes, metaRes] = await Promise.all([
          authFetch('/api/auth/admin/users'),
          authFetch('/api/auth/meta'),
        ]);
        if (usersRes.ok) {
          const usersData = await usersRes.json();
          setAdminUsers(Array.isArray(usersData.users) ? usersData.users : []);
        }
        if (metaRes.ok) {
          const metaData = (await metaRes.json()) as AuthMeta;
          setAllowPublicRegistration(Boolean(metaData.allowPublicRegistration));
          onMetaUpdated(metaData);
        }
      }
    } catch {
      setFeedback({ type: 'error', text: 'Failed to load account details.' });
    } finally {
      setLoading(false);
    }
  }, [authFetch, onMetaUpdated, user.role]);

  useEffect(() => {
    loadAccountData();
  }, [loadAccountData]);

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    if (newPassword.length < 8) {
      setFeedback({
        type: 'error',
        text: 'New password must be at least 8 characters.',
      });
      return;
    }
    setChangingPw(true);
    try {
      const res = await authFetch('/api/auth/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: 'error', text: data.error || 'Password update failed.' });
        return;
      }
      setCurrentPassword('');
      setNewPassword('');
      setFeedback({ type: 'ok', text: 'Password updated successfully.' });
      await loadAccountData();
    } catch {
      setFeedback({ type: 'error', text: 'Network error updating password.' });
    } finally {
      setChangingPw(false);
    }
  };

  const handleRevokeOthers = async () => {
    setFeedback(null);
    try {
      const res = await authFetch('/api/auth/sessions/revoke-others', {
        method: 'POST',
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: 'error', text: data.error || 'Could not revoke sessions.' });
        return;
      }
      setFeedback({
        type: 'ok',
        text: `Signed out ${data.revoked ?? 0} other active session(s).`,
      });
      await loadAccountData();
    } catch {
      setFeedback({ type: 'error', text: 'Network error revoking sessions.' });
    }
  };

  const handleToggleRegistration = async () => {
    setFeedback(null);
    const nextVal = !allowPublicRegistration;
    try {
      const res = await authFetch('/api/auth/admin/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ allowPublicRegistration: nextVal }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: 'error', text: data.error || 'Failed to update policy.' });
        return;
      }
      setAllowPublicRegistration(Boolean(data.allowPublicRegistration));
      onMetaUpdated({
        bootstrapRequired: false,
        allowPublicRegistration: Boolean(data.allowPublicRegistration),
        userCount: adminUsers.length,
      });
      setFeedback({
        type: 'ok',
        text: nextVal
          ? 'Public registration is now enabled.'
          : 'Public registration is now restricted to admins.',
      });
    } catch {
      setFeedback({ type: 'error', text: 'Network error updating settings.' });
    }
  };

  const handleRoleChange = async (targetId: string, role: UserRole) => {
    setFeedback(null);
    try {
      const res = await authFetch(`/api/auth/admin/users/${targetId}/role`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: 'error', text: data.error || 'Failed to change role.' });
        return;
      }
      setFeedback({ type: 'ok', text: `Updated role to ${role}.` });
      await loadAccountData();
    } catch {
      setFeedback({ type: 'error', text: 'Network error changing role.' });
    }
  };

  const handleDeleteUser = async (target: AuthUser) => {
    setFeedback(null);
    try {
      const res = await authFetch(`/api/auth/admin/users/${target.id}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: 'error', text: data.error || 'Failed to delete user.' });
        return;
      }
      setFeedback({ type: 'ok', text: `Removed account "${target.username}".` });
      await loadAccountData();
    } catch {
      setFeedback({ type: 'error', text: 'Network error deleting user.' });
    }
  };

  const handleIssueResetToken = async (target: AuthUser) => {
    setFeedback(null);
    try {
      const res = await authFetch(`/api/auth/admin/users/${target.id}/reset-token`, {
        method: 'POST',
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: 'error', text: data.error || 'Unable to generate reset token.' });
        return;
      }
      setIssuedReset({ username: target.username, token: data.resetToken });
      setFeedback({
        type: 'ok',
        text: `Generated single-use reset token for ${target.username}.`,
      });
    } catch {
      setFeedback({ type: 'error', text: 'Network error issuing reset token.' });
    }
  };

  const handleCopyToken = async () => {
    if (!issuedReset) return;
    try {
      await navigator.clipboard.writeText(issuedReset.token);
      setCopiedReset(true);
      setTimeout(() => setCopiedReset(false), 1800);
    } catch {
      // ignore
    }
  };

  return (
    <div className="space-y-6">
      {feedback && (
        <div
          className={`rounded-xl bg-[#111726]/95 panel-border px-4 py-2.5 text-xs text-[#E2E8F0] flex items-center gap-2.5 ${
            feedback.type === 'ok'
              ? 'border-[#22C55E]/25'
              : 'border-[#F59E0B]/25'
          }`}
        >
          {feedback.type === 'ok' ? (
            <CheckCircle2 className="h-4 w-4 text-[#4ADE80] shrink-0" />
          ) : (
            <AlertCircle className="h-4 w-4 text-[#FBBF24] shrink-0" />
          )}
          <span>{feedback.type === 'ok' ? feedback.text : toFriendlyMessage(feedback.text)}</span>
        </div>
      )}

      {/* Profile Summary */}
      <div className="rounded-2xl border border-white/[0.08] bg-[#0D1017] p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3.5 min-w-0">
          <div className="h-11 w-11 rounded-xl bg-blue-600/15 border border-blue-500/30 flex items-center justify-center shrink-0">
            <Shield className="h-5 w-5 text-blue-400" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-sm font-semibold text-white truncate">
                {user.displayName}
              </h3>
              <span className="text-[11px] font-mono uppercase tracking-wider text-blue-300">
                {user.role}
              </span>
            </div>
            <p className="text-xs text-slate-400 truncate">
              @{user.username} · {user.email}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={loadAccountData}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.1] bg-white/[0.03] hover:bg-white/[0.07] px-3 py-2 text-xs font-medium text-slate-200 transition whitespace-nowrap cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={onLogout}
            className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 px-3 py-2 text-xs font-medium text-rose-200 transition whitespace-nowrap cursor-pointer"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sign Out
          </button>
        </div>
      </div>

      {/* Password & Sessions Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <form
          onSubmit={handleChangePassword}
          className="rounded-2xl border border-white/[0.08] bg-[#0D1017] p-5 space-y-4"
        >
          <div className="flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-blue-400" />
            <h4 className="text-sm font-semibold text-white">Change Password</h4>
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1.5">
              Current Password
            </label>
            <div className="relative">
              <input
                type={showCurrent ? 'text' : 'password'}
                required
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                className="w-full rounded-xl border border-white/[0.1] bg-[#07090D] pl-3.5 pr-10 py-2 text-sm text-white focus:border-blue-500/70 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowCurrent((p) => !p)}
                aria-label={showCurrent ? 'Hide current password' : 'Show current password'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200"
              >
                {showCurrent ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1.5">
              New Password (min 8 chars)
            </label>
            <div className="relative">
              <input
                type={showNew ? 'text' : 'password'}
                required
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="w-full rounded-xl border border-white/[0.1] bg-[#07090D] pl-3.5 pr-10 py-2 text-sm text-white focus:border-blue-500/70 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowNew((p) => !p)}
                aria-label={showNew ? 'Hide new password' : 'Show new password'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200"
              >
                {showNew ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>
          <button
            type="submit"
            disabled={changingPw}
            className="inline-flex items-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-60 px-4 py-2 text-xs font-medium text-white transition cursor-pointer"
          >
            {changingPw && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            Update Password
          </button>
        </form>

        {/* Active Sessions */}
        <div className="rounded-2xl border border-white/[0.08] bg-[#0D1017] p-5 flex flex-col">
          <div className="flex items-center justify-between gap-3 mb-4">
            <div className="flex items-center gap-2">
              <Laptop className="h-4 w-4 text-violet-400" />
              <h4 className="text-sm font-semibold text-white">Active Sessions</h4>
            </div>
            <button
              type="button"
              onClick={handleRevokeOthers}
              disabled={sessions.length <= 1}
              className="rounded-lg border border-white/[0.1] bg-white/[0.03] hover:bg-white/[0.08] disabled:opacity-40 px-2.5 py-1.5 text-[11px] font-medium text-slate-200 transition whitespace-nowrap cursor-pointer"
            >
              Revoke Others
            </button>
          </div>
          <div className="space-y-2.5 flex-1">
            {sessions.length === 0 ? (
              <p className="text-xs text-slate-500">No session records available.</p>
            ) : (
              sessions.map((s) => (
                <div
                  key={s.id}
                  className="rounded-xl border border-white/[0.06] bg-[#07090D] p-3 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-medium text-slate-200 truncate max-w-[200px]">
                        {s.userAgent || 'Browser Session'}
                      </span>
                      {s.current && (
                        <span className="text-[10px] font-mono uppercase text-emerald-400">
                          Current
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-500 font-mono tabular-nums mt-0.5">
                      {s.rememberMe ? 'Remembered · ' : 'Standard · '}
                      Expires {new Date(s.expiresAt).toLocaleDateString()}
                    </p>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Admin Management Panel */}
      {user.role === 'admin' && (
        <div className="rounded-2xl border border-white/[0.08] bg-[#0D1017] p-5 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-2.5">
              <Users className="h-4 w-4 text-blue-400" />
              <div>
                <h4 className="text-sm font-semibold text-white">
                  Administrator Access Control
                </h4>
                <p className="text-xs text-slate-400">
                  Manage operator roles, public registration, and password resets.
                </p>
              </div>
            </div>
            <label className="inline-flex items-center gap-2.5 text-xs text-slate-200 cursor-pointer select-none">
              <span>Allow Public Registration</span>
              <button
                type="button"
                role="switch"
                aria-checked={allowPublicRegistration}
                onClick={handleToggleRegistration}
                className={`relative h-5 w-9 rounded-full transition cursor-pointer ${
                  allowPublicRegistration ? 'bg-blue-600' : 'bg-white/15'
                }`}
              >
                <span
                  className={`absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-white transition-transform ${
                    allowPublicRegistration ? 'translate-x-4' : 'translate-x-0'
                  }`}
                />
              </button>
            </label>
          </div>

          {issuedReset && (
            <div className="rounded-xl border border-blue-500/30 bg-blue-500/10 p-3 flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs font-medium text-blue-200">
                  One-time reset token for @{issuedReset.username}
                </p>
                <code className="block font-mono text-[11px] text-blue-300 truncate mt-0.5">
                  {issuedReset.token}
                </code>
              </div>
              <button
                type="button"
                onClick={handleCopyToken}
                className="inline-flex items-center gap-1.5 rounded-lg border border-blue-400/30 bg-[#07090D] px-3 py-1.5 text-xs text-blue-100 hover:bg-white/5 transition cursor-pointer"
              >
                {copiedReset ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-400" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    Copy Token
                  </>
                )}
              </button>
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-white/[0.06] text-[11px] uppercase tracking-wider text-slate-500">
                  <th className="pb-2.5 pr-4 font-medium">User</th>
                  <th className="pb-2.5 pr-4 font-medium">Email</th>
                  <th className="pb-2.5 pr-4 font-medium">Role</th>
                  <th className="pb-2.5 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05] text-xs">
                {adminUsers.map((u) => (
                  <tr key={u.id}>
                    <td className="py-3 pr-4">
                      <p className="font-medium text-slate-100">{u.displayName}</p>
                      <p className="text-[11px] text-slate-500">@{u.username}</p>
                    </td>
                    <td className="py-3 pr-4 text-slate-300">{u.email}</td>
                    <td className="py-3 pr-4">
                      <select
                        value={u.role}
                        disabled={u.id === user.id}
                        onChange={(e) =>
                          handleRoleChange(u.id, e.target.value as UserRole)
                        }
                        className="rounded-lg border border-white/[0.1] bg-[#07090D] px-2 py-1 text-xs text-slate-200 disabled:opacity-50"
                      >
                        <option value="user">User</option>
                        <option value="admin">Admin</option>
                      </select>
                    </td>
                    <td className="py-3 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleIssueResetToken(u)}
                          title="Generate one-time password reset token"
                          className="rounded-lg border border-white/[0.1] bg-white/[0.03] hover:bg-white/[0.08] px-2 py-1 text-[11px] text-slate-200 transition whitespace-nowrap cursor-pointer"
                        >
                          Reset Token
                        </button>
                        <button
                          type="button"
                          disabled={u.id === user.id}
                          onClick={() => handleDeleteUser(u)}
                          title="Delete account"
                          className="rounded-lg border border-rose-500/25 bg-rose-500/10 hover:bg-rose-500/20 disabled:opacity-30 p-1.5 text-rose-300 transition cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
