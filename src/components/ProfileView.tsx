import React, { useCallback, useEffect, useState } from 'react';
import {
  Camera,
  Check,
  CheckCircle2,
  Copy,
  Crown,
  KeyRound,
  LifeBuoy,
  Loader2,
  Lock,
  LogOut,
  Mail,
  ShieldCheck,
  Trash2,
  AlertCircle,
  Send,
} from 'lucide-react';
import { toFriendlyMessage } from '../lib/friendlyMessage';
import type {
  AuthUser,
  PlanDefinition,
  ProfileThemeAccent,
  SupportTicket,
  UpgradePromptPayload,
  UserSubscription,
} from '../types';
import { OtpCodeInput } from './OtpCodeInput';

interface ProfileViewProps {
  authUser: AuthUser;
  effectivePlan: PlanDefinition | null;
  subscription: UserSubscription | null;
  authFetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  onUserUpdated: (user: AuthUser) => void;
  onUpgradeRequired: (prompt: UpgradePromptPayload) => void;
  onNavigateSubscription: () => void;
  onLogoutAll: () => Promise<void>;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

const EMOJI_CHOICES = ['🎮', '🔥', '⚡', '🎯', '🚀', '🛡️', '👑', '🎧', '📱', '✨', '🐉', '💎'];

const THEME_ACCENTS: Array<{ id: ProfileThemeAccent; label: string; swatch: string; ring: string }> = [
  { id: 'blue', label: 'Electric Blue', swatch: 'bg-[#3B82F6]', ring: 'border-[#3B82F6]' },
  { id: 'violet', label: 'Studio Violet', swatch: 'bg-[#7C3AED]', ring: 'border-[#7C3AED]' },
  { id: 'emerald', label: 'Emerald Pulse', swatch: 'bg-[#10B981]', ring: 'border-[#10B981]' },
  { id: 'amber', label: 'Solar Amber', swatch: 'bg-[#F59E0B]', ring: 'border-[#F59E0B]' },
  { id: 'rose', label: 'Crimson Rose', swatch: 'bg-[#F43F5E]', ring: 'border-[#F43F5E]' },
];

export const ProfileView: React.FC<ProfileViewProps> = ({
  authUser,
  effectivePlan,
  subscription,
  authFetch,
  onUserUpdated,
  onUpgradeRequired,
  onNavigateSubscription,
  onLogoutAll,
  onNotify,
}) => {
  const [displayName, setDisplayName] = useState(authUser.displayName || '');
  const [bio, setBio] = useState(authUser.bio || '');
  const [emoji, setEmoji] = useState(authUser.emoji || '🎮');
  const [themeAccent, setThemeAccent] = useState<ProfileThemeAccent>(authUser.themeAccent || 'blue');
  const [loginOtpEnabled, setLoginOtpEnabled] = useState(Boolean(authUser.loginOtpEnabled));
  const [savingProfile, setSavingProfile] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [copiedId, setCopiedId] = useState(false);

  // Email OTP verification
  const [smtpConfigured, setSmtpConfigured] = useState<boolean | null>(null);
  const [otpChallengeId, setOtpChallengeId] = useState<string | null>(null);
  const [otpCode, setOtpCode] = useState('');
  const [otpCooldown, setOtpCooldown] = useState(0);
  const [otpBusy, setOtpBusy] = useState(false);
  const [otpError, setOtpError] = useState<string | null>(null);

  // Password change
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [changingPass, setChangingPass] = useState(false);

  // Support requests
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [ticketSubject, setTicketSubject] = useState('');
  const [ticketCategory, setTicketCategory] = useState<SupportTicket['category']>('technical');
  const [ticketMessage, setTicketMessage] = useState('');
  const [sendingTicket, setSendingTicket] = useState(false);
  const [loggingOutAll, setLoggingOutAll] = useState(false);

  useEffect(() => {
    setDisplayName(authUser.displayName || '');
    setBio(authUser.bio || '');
    setEmoji(authUser.emoji || '🎮');
    setThemeAccent(authUser.themeAccent || 'blue');
    setLoginOtpEnabled(Boolean(authUser.loginOtpEnabled));
  }, [authUser]);

  const loadMeta = useCallback(async () => {
    try {
      const [profRes, tickRes] = await Promise.all([
        authFetch('/api/profile'),
        authFetch('/api/support/tickets/me'),
      ]);
      if (profRes.ok) {
        const data = await profRes.json();
        setSmtpConfigured(Boolean(data.smtpConfigured));
        if (data.user) onUserUpdated(data.user as AuthUser);
      }
      if (tickRes.ok) {
        const data = await tickRes.json();
        setTickets(Array.isArray(data.tickets) ? data.tickets : []);
      }
    } catch {
      // ignore transient error
    }
  }, [authFetch, onUserUpdated]);

  useEffect(() => {
    loadMeta();
  }, [loadMeta]);

  const handleCopyId = async () => {
    try {
      await navigator.clipboard.writeText(authUser.id);
      setCopiedId(true);
      setTimeout(() => setCopiedId(false), 1800);
      onNotify('Copied User ID to clipboard.', 'info');
    } catch {
      // ignore
    }
  };

  const handleAvatarUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      onNotify('Avatar image must be 2 MB or smaller.', 'error');
      return;
    }
    setUploadingAvatar(true);
    try {
      const form = new FormData();
      form.append('avatar', file);
      const res = await authFetch('/api/profile/avatar', {
        method: 'POST',
        body: form,
      });
      const data = await res.json();
      if (!res.ok) {
        onNotify(data.error || 'Could not upload avatar.', 'error');
        return;
      }
      onUserUpdated(data.user as AuthUser);
      onNotify('Profile avatar updated.', 'success');
    } catch {
      onNotify('Network error uploading avatar.', 'error');
    } finally {
      setUploadingAvatar(false);
      e.target.value = '';
    }
  };

  const handleRemoveAvatar = async () => {
    setUploadingAvatar(true);
    try {
      const res = await authFetch('/api/profile/avatar', { method: 'DELETE' });
      const data = await res.json();
      if (res.ok && data.user) {
        onUserUpdated(data.user as AuthUser);
        onNotify('Removed profile avatar.', 'info');
      }
    } finally {
      setUploadingAvatar(false);
    }
  };

  const handleThemeSelect = (accent: ProfileThemeAccent) => {
    if (accent !== 'blue' && effectivePlan && !effectivePlan.entitlements.profileThemes) {
      onUpgradeRequired({
        feature: 'Custom Profile Themes',
        requiredPlan: 'STANDARD',
        requiredPlanName: 'STANDARD',
        requiredPriceNpr: 500,
        message: 'Custom profile theme accents require the STANDARD plan (NPR 500/mo) or higher.',
      });
      return;
    }
    setThemeAccent(accent);
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    try {
      const res = await authFetch('/api/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          displayName: displayName.trim(),
          bio: bio.trim(),
          emoji,
          themeAccent,
          loginOtpEnabled,
        }),
      });
      const data = await res.json();
      if (res.status === 403 && data.code === 'UPGRADE_REQUIRED') {
        onUpgradeRequired({
          feature: data.feature,
          requiredPlan: data.requiredPlan,
          requiredPlanName: data.requiredPlanName,
          requiredPriceNpr: data.requiredPriceNpr,
          message: data.error,
        });
        return;
      }
      if (!res.ok) {
        onNotify(data.error || 'Could not save profile.', 'error');
        return;
      }
      onUserUpdated(data.user as AuthUser);
      onNotify('Profile saved.', 'success');
    } catch {
      onNotify('Network error saving profile.', 'error');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleSendEmailOtp = async () => {
    setOtpBusy(true);
    setOtpError(null);
    try {
      const res = await authFetch('/api/profile/verify-email/send', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) {
        setOtpError(data.error || 'Could not send verification code.');
        return;
      }
      if (data.alreadyVerified) {
        onUserUpdated({ ...authUser, emailVerified: true });
        onNotify('Your email address is already verified.', 'success');
        return;
      }
      setOtpChallengeId(data.challengeId);
      setOtpCooldown(data.cooldownSec || 60);
      setOtpCode('');
      onNotify('6-digit verification code sent to your Gmail.', 'success');
    } catch {
      setOtpError('Network error sending verification code.');
    } finally {
      setOtpBusy(false);
    }
  };

  const handleConfirmEmailOtp = async () => {
    if (!otpChallengeId || otpCode.length !== 6) return;
    setOtpBusy(true);
    setOtpError(null);
    try {
      const res = await authFetch('/api/profile/verify-email/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ challengeId: otpChallengeId, code: otpCode }),
      });
      const data = await res.json();
      if (!res.ok) {
        setOtpError(data.error || 'Invalid verification code.');
        return;
      }
      onUserUpdated(data.user as AuthUser);
      setOtpChallengeId(null);
      setOtpCode('');
      onNotify('Email address verified successfully.', 'success');
    } catch {
      setOtpError('Network error confirming verification code.');
    } finally {
      setOtpBusy(false);
    }
  };

  const handleResendOtp = async () => {
    if (!otpChallengeId) return;
    const res = await authFetch('/api/auth/otp/resend', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        challengeId: otpChallengeId,
        email: authUser.email,
        purpose: 'verify',
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setOtpError(data.error || 'Could not resend code.');
      return;
    }
    setOtpCooldown(data.cooldownSec || 60);
    onNotify('A new 6-digit code has been emailed.', 'info');
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPassword !== confirmPassword) {
      onNotify('New passwords do not match.', 'error');
      return;
    }
    if (newPassword.length < 8) {
      onNotify('New password must be at least 8 characters.', 'error');
      return;
    }
    setChangingPass(true);
    try {
      const res = await authFetch('/api/auth/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      const data = await res.json();
      if (!res.ok) {
        onNotify(data.error || 'Password update failed.', 'error');
        return;
      }
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      onNotify('Password changed successfully.', 'success');
    } catch {
      onNotify('Network error updating password.', 'error');
    } finally {
      setChangingPass(false);
    }
  };

  const handleLogoutAllDevices = async () => {
    setLoggingOutAll(true);
    try {
      await onLogoutAll();
    } finally {
      setLoggingOutAll(false);
    }
  };

  const handleSubmitTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (ticketSubject.trim().length < 3 || ticketMessage.trim().length < 10) {
      onNotify('Provide a clear subject and at least 10 characters of detail.', 'error');
      return;
    }
    setSendingTicket(true);
    try {
      const res = await authFetch('/api/support/tickets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          subject: ticketSubject.trim(),
          category: ticketCategory,
          message: ticketMessage.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        onNotify(data.error || 'Could not submit support request.', 'error');
        return;
      }
      setTickets((prev) => [data.ticket as SupportTicket, ...prev]);
      setTicketSubject('');
      setTicketMessage('');
      onNotify('Support request submitted.', 'success');
    } catch {
      onNotify('Network error submitting support request.', 'error');
    } finally {
      setSendingTicket(false);
    }
  };

  const activeSwatch = THEME_ACCENTS.find((t) => t.id === themeAccent) || THEME_ACCENTS[0];

  return (
    <div className="grid grid-cols-1 gap-6 xl:grid-cols-12 items-start">
      {/* Left column: Profile summary & editing */}
      <div className="xl:col-span-7 space-y-6">
        <div className="rounded-xl bg-[#0D1017] p-6 panel-border space-y-6">
          {/* Header with avatar */}
          <div className="flex flex-wrap items-center gap-5">
            <div className="relative group shrink-0">
              <div
                className={`h-20 w-20 rounded-2xl overflow-hidden border-2 ${activeSwatch.ring} bg-[#07090D] flex items-center justify-center`}
              >
                {authUser.avatarUrl ? (
                  <img
                    src={authUser.avatarUrl}
                    alt={authUser.displayName}
                    referrerPolicy="no-referrer"
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <span className="text-3xl select-none">{emoji}</span>
                )}
              </div>
              <label
                title="Upload profile picture (PNG, JPEG, WebP <= 2 MB)"
                className="absolute -bottom-1.5 -right-1.5 flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg bg-[#1E2940] text-white panel-border hover:bg-[#3B82F6] transition"
              >
                {uploadingAvatar ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Camera className="h-3.5 w-3.5" />
                )}
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="hidden"
                  onChange={handleAvatarUpload}
                  disabled={uploadingAvatar}
                />
              </label>
            </div>

            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-display text-lg font-semibold text-white truncate">
                  {authUser.displayName}
                </h2>
                <span className="font-mono text-xs text-[#94A3B8]">@{authUser.username}</span>
                <span className="font-mono text-[10px] uppercase text-[#60A5FA] bg-blue-500/10 border border-blue-500/25 rounded px-1.5 py-0.5">
                  {authUser.role}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-3 text-xs">
                <span className="text-[#CBD5E1]">{authUser.email}</span>
                {authUser.emailVerified ? (
                  <span className="inline-flex items-center gap-1 text-emerald-400 font-medium">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Verified Email
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-amber-400 font-medium">
                    <AlertCircle className="h-3.5 w-3.5" />
                    Unverified
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-3 pt-1 text-[11px] text-[#64748B]">
                <button
                  type="button"
                  onClick={handleCopyId}
                  className="inline-flex items-center gap-1 font-mono hover:text-white cursor-pointer"
                >
                  ID: {authUser.id.slice(0, 12)}…
                  {copiedId ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
                </button>
                <span>
                  Joined {new Date(authUser.createdAt).toLocaleDateString()}
                </span>
                {authUser.avatarUrl && (
                  <button
                    type="button"
                    onClick={handleRemoveAvatar}
                    className="inline-flex items-center gap-1 text-rose-400 hover:text-rose-300 cursor-pointer"
                  >
                    <Trash2 className="h-3 w-3" />
                    Remove photo
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Email OTP verification banner if unverified */}
          {!authUser.emailVerified && (
            <div className="rounded-xl border border-amber-500/25 bg-amber-500/[0.06] p-4 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex items-start gap-2.5 text-xs">
                  <Mail className="h-4 w-4 text-amber-400 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold text-amber-200">Verify your Gmail address</p>
                    <p className="text-amber-200/75 mt-0.5">
                      {smtpConfigured === false
                        ? 'Verification codes are currently unavailable.'
                        : 'Confirm your email with a 6-digit code.'}
                    </p>
                  </div>
                </div>
                {!otpChallengeId && (
                  <button
                    type="button"
                    disabled={otpBusy || smtpConfigured === false}
                    onClick={handleSendEmailOtp}
                    className="rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/35 px-3 py-1.5 text-xs font-medium text-amber-100 disabled:opacity-50 whitespace-nowrap cursor-pointer"
                  >
                    {otpBusy ? 'Sending…' : 'Send 6-Digit Code'}
                  </button>
                )}
              </div>
              {otpError && (
                <p className="text-xs text-[#FBBF24] flex items-center gap-1.5">
                  <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                  {toFriendlyMessage(otpError, 'Please check the code and try again.')}
                </p>
              )}
              {otpChallengeId && (
                <div className="space-y-3 pt-2 border-t border-amber-500/20">
                  <OtpCodeInput
                    value={otpCode}
                    onChange={setOtpCode}
                    disabled={otpBusy}
                    resendCooldownSec={otpCooldown}
                    onResend={handleResendOtp}
                    onSubmit={handleConfirmEmailOtp}
                  />
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setOtpChallengeId(null);
                        setOtpCode('');
                      }}
                      className="rounded-lg px-3 py-1.5 text-xs text-slate-300 hover:text-white cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={otpBusy || otpCode.length !== 6}
                      onClick={handleConfirmEmailOtp}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 px-4 py-1.5 text-xs font-medium text-white cursor-pointer"
                    >
                      {otpBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                      Verify Email
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Profile Form */}
          <form onSubmit={handleSaveProfile} className="space-y-4 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <label className="block text-[#94A3B8]">
                Display Name
                <input
                  type="text"
                  maxLength={48}
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  className="mt-1.5 w-full rounded-lg bg-[#07090D] px-3 py-2 text-sm text-white panel-border focus:border-[#3B82F6] focus:outline-none"
                />
              </label>
              <label className="block text-[#94A3B8]">
                Username (immutable)
                <input
                  type="text"
                  disabled
                  value={`@${authUser.username}`}
                  className="mt-1.5 w-full rounded-lg bg-[#07090D]/60 px-3 py-2 font-mono text-sm text-[#64748B] panel-border cursor-not-allowed"
                />
              </label>
            </div>

            <label className="block text-[#94A3B8]">
              Bio / Status
              <textarea
                rows={3}
                maxLength={240}
                value={bio}
                onChange={(e) => setBio(e.target.value)}
                placeholder="Share your device setup, stream schedule, or creator note..."
                className="mt-1.5 w-full rounded-lg bg-[#07090D] px-3 py-2 text-xs text-white placeholder-[#475569] panel-border focus:border-[#3B82F6] focus:outline-none"
              />
            </label>

            <div>
              <span className="block text-[#94A3B8] mb-2">Profile Emoji</span>
              <div className="flex flex-wrap gap-1.5">
                {EMOJI_CHOICES.map((em) => (
                  <button
                    key={em}
                    type="button"
                    onClick={() => setEmoji(em)}
                    className={`h-9 w-9 rounded-lg text-base transition cursor-pointer ${
                      emoji === em
                        ? 'bg-[#1D273B] accent-focus-border'
                        : 'bg-[#07090D] panel-border hover:bg-[#121722]'
                    }`}
                  >
                    {em}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-2">
                <span className="text-[#94A3B8]">Profile Theme Accent</span>
                {effectivePlan && !effectivePlan.entitlements.profileThemes && (
                  <span className="inline-flex items-center gap-1 text-[11px] text-amber-400">
                    <Lock className="h-3 w-3" />
                    Standard+
                  </span>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                {THEME_ACCENTS.map((t) => {
                  const locked =
                    t.id !== 'blue' &&
                    effectivePlan &&
                    !effectivePlan.entitlements.profileThemes;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => handleThemeSelect(t.id)}
                      className={`inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs transition cursor-pointer ${
                        themeAccent === t.id
                          ? 'bg-[#161E2E] text-white accent-focus-border'
                          : 'bg-[#07090D] text-[#94A3B8] panel-border hover:text-white'
                      }`}
                    >
                      <span className={`h-2.5 w-2.5 rounded-full ${t.swatch}`} />
                      {t.label}
                      {locked && <Lock className="h-3 w-3 text-amber-400" />}
                    </button>
                  );
                })}
              </div>
            </div>

            <label className="flex items-center justify-between gap-4 rounded-xl bg-[#07090D] p-3.5 panel-border cursor-pointer">
              <div className="space-y-0.5">
                <span className="font-medium text-white flex items-center gap-2">
                  <ShieldCheck className="h-4 w-4 text-blue-400" />
                  Require 6-digit Gmail OTP on login
                </span>
                <p className="text-[11px] text-[#64748B]">
                  {smtpConfigured === false
                    ? 'Currently unavailable.'
                    : 'Adds two-factor verification on sign-in.'}
                </p>
              </div>
              <input
                type="checkbox"
                checked={loginOtpEnabled}
                disabled={smtpConfigured === false && !loginOtpEnabled}
                onChange={(e) => setLoginOtpEnabled(e.target.checked)}
                className="h-4 w-4 rounded accent-[#3B82F6] shrink-0 disabled:opacity-40"
              />
            </label>

            <div className="flex justify-end pt-1">
              <button
                type="submit"
                disabled={savingProfile}
                className="inline-flex items-center gap-2 rounded-lg bg-[#3B82F6] hover:bg-[#2563EB] disabled:opacity-50 px-5 py-2 text-xs font-medium text-white cursor-pointer"
              >
                {savingProfile && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Save Profile Changes
              </button>
            </div>
          </form>
        </div>

        {/* Support Request Submission */}
        <div className="rounded-xl bg-[#0D1017] p-6 panel-border space-y-4">
          <div className="flex items-center gap-2.5">
            <LifeBuoy className="h-4 w-4 text-[#60A5FA]" />
            <div>
              <h3 className="text-sm font-semibold text-white">Support Requests</h3>
              <p className="text-xs text-[#64748B]">
                {effectivePlan?.entitlements.prioritySupport
                  ? 'Priority creator support queue enabled on your membership.'
                  : 'Submit billing, device compatibility, or technical questions.'}
              </p>
            </div>
          </div>

          <form onSubmit={handleSubmitTicket} className="space-y-3 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <input
                type="text"
                value={ticketSubject}
                onChange={(e) => setTicketSubject(e.target.value)}
                placeholder="Subject (e.g. eSewa receipt review)"
                className="sm:col-span-2 rounded-lg bg-[#07090D] px-3 py-2 text-white placeholder-[#475569] panel-border"
              />
              <select
                value={ticketCategory}
                onChange={(e) => setTicketCategory(e.target.value as SupportTicket['category'])}
                className="rounded-lg bg-[#07090D] px-3 py-2 text-white panel-border"
              >
                <option value="technical">Technical</option>
                <option value="billing">Billing</option>
                <option value="device">Device</option>
                <option value="account">Account</option>
                <option value="other">Other</option>
              </select>
            </div>
            <textarea
              rows={2}
              value={ticketMessage}
              onChange={(e) => setTicketMessage(e.target.value)}
              placeholder="Describe your issue or invoice number..."
              className="w-full rounded-lg bg-[#07090D] px-3 py-2 text-white placeholder-[#475569] panel-border"
            />
            <button
              type="submit"
              disabled={sendingTicket}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#161E2E] hover:bg-[#1E2940] px-4 py-2 text-xs font-medium text-white panel-border disabled:opacity-50 cursor-pointer"
            >
              <Send className="h-3.5 w-3.5" />
              {sendingTicket ? 'Submitting…' : 'Submit Support Request'}
            </button>
          </form>

          {tickets.length > 0 && (
            <div className="space-y-2 pt-2 border-t border-white/8">
              {tickets.map((t) => (
                <div key={t.id} className="rounded-lg bg-[#07090D] p-3 panel-border text-xs space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium text-white">{t.subject}</span>
                    <span
                      className={`font-mono text-[10px] uppercase ${
                        t.status === 'resolved'
                          ? 'text-emerald-400'
                          : t.status === 'in_progress'
                            ? 'text-blue-400'
                            : 'text-amber-400'
                      }`}
                    >
                      {t.status.replace('_', ' ')}
                    </span>
                  </div>
                  <p className="text-[#94A3B8]">{t.message}</p>
                  {t.adminNote && (
                    <p className="text-[11px] text-emerald-300 pt-1 border-t border-white/6">
                      Admin response: {t.adminNote}
                    </p>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Right column: Membership status & Security */}
      <div className="xl:col-span-5 space-y-6">
        <div className="rounded-xl bg-[#0D1017] p-6 panel-border space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <Crown className="h-4 w-4 text-violet-400" />
              <h3 className="text-sm font-semibold text-white">Active Membership</h3>
            </div>
            <span className="font-mono text-xs uppercase text-blue-300">
              {effectivePlan?.name || 'BASIC'}
            </span>
          </div>
          <div className="rounded-lg bg-[#07090D] p-4 panel-border text-xs space-y-2">
            <div className="flex justify-between">
              <span className="text-[#94A3B8]">Role Status</span>
              <span className="text-white capitalize">
                {(subscription?.status || 'active').replace('_', ' ')}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#94A3B8]">Renewal Status</span>
              <span className="text-white capitalize">
                {subscription?.renewalStatus || 'none'}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#94A3B8]">Payment Status</span>
              <span className="font-mono uppercase text-[#CBD5E1]">
                {subscription?.paymentStatus || 'none'}
              </span>
            </div>
            {subscription?.paymentReference && (
              <div className="flex justify-between gap-2">
                <span className="text-[#94A3B8]">Payment Reference</span>
                <span className="font-mono text-[#CBD5E1] truncate max-w-[160px]">
                  {subscription.paymentReference}
                </span>
              </div>
            )}
            <div className="flex justify-between">
              <span className="text-[#94A3B8]">Max Stream Resolution</span>
              <span className="font-mono text-white">{effectivePlan?.entitlements.maxResolution || '720p'}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#94A3B8]">Max FPS</span>
              <span className="font-mono tabular-nums text-white">{effectivePlan?.entitlements.maxFps || 30} FPS</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#94A3B8]">Expiry</span>
              <span className="font-mono text-white">
                {subscription?.expiresAt
                  ? new Date(subscription.expiresAt).toLocaleDateString()
                  : 'Never (BASIC)'}
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={onNavigateSubscription}
            className="w-full rounded-lg bg-[#3B82F6] hover:bg-[#2563EB] px-4 py-2 text-xs font-medium text-white cursor-pointer"
          >
            Manage Plan & Billing
          </button>
        </div>

        <div className="rounded-xl bg-[#0D1017] p-6 panel-border space-y-4">
          <div className="flex items-center gap-2.5">
            <KeyRound className="h-4 w-4 text-[#60A5FA]" />
            <h3 className="text-sm font-semibold text-white">Change Password</h3>
          </div>
          <form onSubmit={handleChangePassword} className="space-y-3 text-xs">
            <input
              type="password"
              required
              autoComplete="current-password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              placeholder="Current password"
              className="w-full rounded-lg bg-[#07090D] px-3 py-2 text-white placeholder-[#475569] panel-border"
            />
            <input
              type="password"
              required
              autoComplete="new-password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="New password (min 8 chars)"
              className="w-full rounded-lg bg-[#07090D] px-3 py-2 text-white placeholder-[#475569] panel-border"
            />
            <input
              type="password"
              required
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Confirm new password"
              className="w-full rounded-lg bg-[#07090D] px-3 py-2 text-white placeholder-[#475569] panel-border"
            />
            <button
              type="submit"
              disabled={changingPass}
              className="w-full rounded-lg bg-[#161E2E] hover:bg-[#1E2940] px-4 py-2 text-xs font-medium text-white panel-border disabled:opacity-50 cursor-pointer"
            >
              {changingPass ? 'Updating…' : 'Update Password'}
            </button>
          </form>
        </div>

        <div className="rounded-xl bg-[#0D1017] p-6 panel-border space-y-3">
          <h3 className="text-sm font-semibold text-white">Active Sessions</h3>
          <p className="text-xs text-[#94A3B8]">
            Revoke every active sign-in cookie and bearer token across all PCs and browsers.
          </p>
          <button
            type="button"
            disabled={loggingOutAll}
            onClick={handleLogoutAllDevices}
            className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#2A141A] hover:bg-[#3A1B23] px-4 py-2 text-xs font-medium text-[#FCA5A5] panel-border disabled:opacity-50 cursor-pointer"
          >
            <LogOut className="h-3.5 w-3.5" />
            {loggingOutAll ? 'Signing out…' : 'Logout From All Devices'}
          </button>
        </div>
      </div>
    </div>
  );
};
