import React, { useEffect, useState } from 'react';
import {
  Eye,
  EyeOff,
  Lock,
  ShieldCheck,
  UserPlus,
  KeyRound,
  ArrowLeft,
  Loader2,
  AlertCircle,
  CheckCircle2,
  Send,
  X,
} from 'lucide-react';
import emblemImg from '../assets/images/exclusive_mirror_emblem_1797998586654.jpg';
import type { AuthMeta, AuthUser } from '../types';
import { OtpCodeInput } from './OtpCodeInput';
import { toFriendlyMessage } from '../lib/friendlyMessage';
import {
  getGoogleAccessToken,
  googleSignIn,
  googleSignOut,
  initGoogleAuth,
} from '../services/googleAuth';

type AuthMode =
  | 'bootstrap'
  | 'login'
  | 'register'
  | 'forgot'
  | 'access-link-reset'
  | 'otp-register'
  | 'otp-login';

interface AuthGateProps {
  meta: AuthMeta;
  onAuthenticated: (user: AuthUser, token: string, rememberMe: boolean) => void;
  onMetaRefresh: () => Promise<void>;
}

const GoogleLogo: React.FC = () => (
  <svg
    version="1.1"
    xmlns="http://www.w3.org/2000/svg"
    viewBox="0 0 48 48"
    className="h-4 w-4 shrink-0"
    aria-hidden="true"
  >
    <path
      fill="#EA4335"
      d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
    />
    <path
      fill="#4285F4"
      d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
    />
    <path
      fill="#FBBC05"
      d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
    />
    <path
      fill="#34A853"
      d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
    />
  </svg>
);

export const AuthGate: React.FC<AuthGateProps> = ({
  meta,
  onAuthenticated,
  onMetaRefresh,
}) => {
  const [mode, setMode] = useState<AuthMode>(
    meta.bootstrapRequired ? 'bootstrap' : 'login'
  );
  const [identifier, setIdentifier] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(true);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Google Gmail integration state (token cached strictly in memory)
  const [googleEmail, setGoogleEmail] = useState<string | null>(null);
  const [googleTokenReady, setGoogleTokenReady] = useState(false);
  const [connectingGoogle, setConnectingGoogle] = useState(false);
  const [confirmSendOpen, setConfirmSendOpen] = useState(false);

  // One-click email access-reset link state (?reset_access=...)
  const [accessLinkToken, setAccessLinkToken] = useState('');
  const [accessLinkInfo, setAccessLinkInfo] = useState<{
    username: string;
    emailHint: string;
  } | null>(null);
  const [validatingLink, setValidatingLink] = useState(false);

  // 6-digit Email Verification OTP state (for registration & new-device login)
  const [smtpConfigured, setSmtpConfigured] = useState<boolean | null>(null);
  const [otpChallengeId, setOtpChallengeId] = useState('');
  const [otpEmailHint, setOtpEmailHint] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [otpCooldown, setOtpCooldown] = useState(60);
  const [resending, setResending] = useState(false);

  useEffect(() => {
    fetch('/api/otp/status')
      .then((r) => r.json())
      .then((d) => setSmtpConfigured(Boolean(d.configured)))
      .catch(() => setSmtpConfigured(false));
  }, []);

  useEffect(() => {
    return initGoogleAuth(
      (gUser) => {
        setGoogleEmail(gUser.email || 'Connected Gmail');
        setGoogleTokenReady(true);
      },
      () => {
        setGoogleEmail(null);
        setGoogleTokenReady(false);
      }
    );
  }, []);

  // Detect one-click "Give Access & Reset Password" button link from Gmail
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const token = params.get('reset_access');
    if (!token) return;

    // Remove token from address bar immediately after reading it
    const url = new URL(window.location.href);
    url.searchParams.delete('reset_access');
    window.history.replaceState({}, '', url.pathname + url.search);

    setAccessLinkToken(token);
    setMode('access-link-reset');
    setValidatingLink(true);
    setError(null);

    fetch(`/api/auth/reset-link/validate?token=${encodeURIComponent(token)}`)
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok || !data.valid) {
          setError(data.error || 'This access link is invalid or expired.');
          setAccessLinkInfo(null);
          return;
        }
        setAccessLinkInfo({
          username: data.username,
          emailHint: data.emailHint,
        });
      })
      .catch(() => {
        setError('Unable to verify this access link right now.');
      })
      .finally(() => {
        setValidatingLink(false);
      });
  }, []);

  useEffect(() => {
    if (
      meta.bootstrapRequired &&
      mode !== 'bootstrap' &&
      mode !== 'otp-register' &&
      mode !== 'access-link-reset'
    ) {
      setMode('bootstrap');
    } else if (!meta.bootstrapRequired && mode === 'bootstrap') {
      setMode('login');
    }
  }, [meta.bootstrapRequired, mode]);

  const clearFeedback = () => {
    setError(null);
    setNotice(null);
  };

  const switchMode = (next: AuthMode) => {
    clearFeedback();
    setPassword('');
    setConfirmPassword('');
    setOtpCode('');
    setShowPassword(false);
    setShowConfirm(false);
    setConfirmSendOpen(false);
    setMode(next);
  };

  const handleConnectGoogle = async () => {
    setConnectingGoogle(true);
    clearFeedback();
    try {
      const result = await googleSignIn();
      setGoogleEmail(result.user.email || 'Connected Gmail');
      setGoogleTokenReady(true);
      if (!identifier.trim() && result.user.email) {
        setIdentifier(result.user.email);
      }
    } catch {
      setError('Google sign-in was cancelled. Please try again.');
    } finally {
      setConnectingGoogle(false);
    }
  };

  const handleDisconnectGoogle = async () => {
    await googleSignOut();
    setGoogleEmail(null);
    setGoogleTokenReady(false);
  };

  const handleConfirmedSendAccessEmail = async () => {
    setConfirmSendOpen(false);
    setSubmitting(true);
    clearFeedback();
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      const gToken = getGoogleAccessToken();
      if (gToken) {
        headers.Authorization = `Bearer ${gToken}`;
      }
      const res = await fetch('/api/auth/reset-link/send', {
        method: 'POST',
        credentials: 'include',
        headers,
        body: JSON.stringify({
          identifier: identifier.trim(),
          senderEmail: googleEmail || undefined,
        }),
      });
      const data = await res.json();
      if (res.status === 401 && data.code === 'GMAIL_TOKEN_EXPIRED') {
        await handleDisconnectGoogle();
        setError(data.error || 'Your Gmail session expired. Please sign in with Google again.');
        return;
      }
      if (!res.ok) {
        setError(data.error || "We couldn't send the access email right now. Please try again.");
        return;
      }
      setNotice(
        data.message ||
          'Email sent! Open your Gmail and click "Give Access & Reset Password".'
      );
    } catch {
      setError('Unable to reach the server right now. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleResendOtp = async () => {
    if (!otpChallengeId) return;
    setResending(true);
    clearFeedback();
    const purpose = mode === 'otp-register' ? 'register' : 'login';
    try {
      const res = await fetch('/api/auth/otp/resend', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          challengeId: otpChallengeId,
          email: otpEmailHint || email || identifier,
          purpose,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Could not resend verification code.');
        return;
      }
      setOtpCooldown(data.cooldownSec || 60);
      setNotice('A new 6-digit verification code has been sent.');
    } catch {
      setError('Unable to connect right now. Please try again.');
    } finally {
      setResending(false);
    }
  };

  const handleVerifyOtp = async () => {
    clearFeedback();
    if (otpCode.length !== 6) {
      setError('Enter the full 6-digit verification code.');
      return;
    }

    setSubmitting(true);
    try {
      if (mode === 'otp-register') {
        const res = await fetch('/api/auth/otp/register/verify', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ challengeId: otpChallengeId, code: otpCode }),
        });
        const data = await res.json();
        if (!res.ok) {
          setError(data.error || 'Verification failed.');
          return;
        }
        await onMetaRefresh();
        onAuthenticated(data.user, data.token, rememberMe);
        return;
      }

      if (mode === 'otp-login') {
        const res = await fetch('/api/auth/otp/login/verify', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ challengeId: otpChallengeId, code: otpCode }),
        });
        const data = await res.json();
        if (!res.ok) {
          setError(data.error || 'Verification failed.');
          return;
        }
        onAuthenticated(data.user, data.token, rememberMe);
      }
    } catch {
      setError('Unable to verify right now. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (mode === 'otp-register' || mode === 'otp-login') {
      await handleVerifyOtp();
      return;
    }

    clearFeedback();

    if (mode === 'forgot') {
      if (!identifier.trim()) {
        setError('Enter your username or Gmail address.');
        return;
      }
      if (!googleTokenReady && !smtpConfigured) {
        setError('Connect your Gmail account below to send the access button email.');
        return;
      }
      // Show mandatory confirmation modal before sending an email via Gmail on user's behalf
      if (googleTokenReady) {
        setConfirmSendOpen(true);
        return;
      }
      await handleConfirmedSendAccessEmail();
      return;
    }

    if (mode === 'access-link-reset') {
      if (!accessLinkInfo || !accessLinkToken) {
        setError('Request a new access email from Forgot Password.');
        return;
      }
      if (password !== confirmPassword) {
        setError('New passwords do not match.');
        return;
      }
      if (password.length < 8) {
        setError('Password must be at least 8 characters.');
        return;
      }
      setSubmitting(true);
      try {
        const res = await fetch('/api/auth/reset-link/complete', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            token: accessLinkToken,
            newPassword: password,
            rememberMe,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          setError(data.error || 'Could not update password.');
          return;
        }
        onAuthenticated(data.user, data.token, rememberMe);
      } catch {
        setError('Unable to reach the server right now. Please try again.');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (mode === 'bootstrap' || mode === 'register') {
      const cleanUser = username.trim();
      const cleanName = displayName.trim().replace(/\s+/g, ' ');
      const cleanEmail = email.trim().toLowerCase();
      if (!/^[A-Za-z0-9]{3,32}$/.test(cleanUser)) {
        setError('Username must be 3–32 characters using letters and numbers only.');
        return;
      }
      if (cleanName && (!/^[A-Za-z]+(?: [A-Za-z]+)*$/.test(cleanName) || cleanName.length < 2)) {
        setError('Name must contain letters only (no numbers or symbols).');
        return;
      }
      if (!/^[a-z0-9._%+-]+@gmail\.com$/i.test(cleanEmail)) {
        setError('Please use a valid @gmail.com email address.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Passwords do not match.');
        return;
      }
      if (password.length < 8) {
        setError('Password must be at least 8 characters.');
        return;
      }
    }

    setSubmitting(true);
    try {
      if (mode === 'bootstrap') {
        const cleanUser = username.trim();
        const cleanName = displayName.trim().replace(/\s+/g, ' ');
        const cleanEmail = email.trim().toLowerCase();
        const res = await fetch('/api/auth/bootstrap', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            username: cleanUser,
            email: cleanEmail,
            displayName: cleanName || undefined,
            password,
            rememberMe,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          setError(data.error || 'Unable to create administrator account.');
          return;
        }
        await onMetaRefresh();
        onAuthenticated(data.user, data.token, rememberMe);
        return;
      }

      if (mode === 'login') {
        const res = await fetch('/api/auth/login', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            identifier: identifier.trim(),
            password,
            rememberMe,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          setError(data.error || 'Invalid credentials.');
          return;
        }
        if (data.otpRequired && data.challengeId) {
          setOtpChallengeId(data.challengeId);
          setOtpEmailHint(data.email || identifier.trim());
          setOtpCooldown(data.cooldownSec || 60);
          setOtpCode('');
          setNotice(
            data.reason === 'new_device'
              ? `New device sign-in detected. Enter the 6-digit verification code sent to ${data.emailHint || 'your email'}.`
              : `Enter the 6-digit verification code sent to ${data.emailHint || 'your email'}.`
          );
          setMode('otp-login');
          return;
        }
        onAuthenticated(data.user, data.token, rememberMe);
        return;
      }

      if (mode === 'register') {
        const cleanUser = username.trim();
        const cleanName = displayName.trim().replace(/\s+/g, ' ');
        const cleanEmail = email.trim().toLowerCase();

        // When email delivery is configured, send the 6-digit verification code on sign-up.
        if (smtpConfigured) {
          const otpRes = await fetch('/api/auth/otp/register/send', {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              username: cleanUser,
              email: cleanEmail,
              displayName: cleanName || undefined,
              password,
              rememberMe,
            }),
          });
          const otpData = await otpRes.json();
          if (otpRes.ok && otpData.challengeId) {
            setOtpChallengeId(otpData.challengeId);
            setOtpEmailHint(cleanEmail);
            setOtpCooldown(otpData.cooldownSec || 60);
            setOtpCode('');
            setNotice(`We sent a 6-digit verification code to ${cleanEmail}.`);
            setMode('otp-register');
            return;
          }
          // Only fall back to direct registration if SMTP became unavailable; surface real validation/conflict errors.
          if (otpData.code !== 'SMTP_NOT_CONFIGURED') {
            setError(otpData.error || 'Could not start verification. Please check your details.');
            return;
          }
        }

        // Smooth direct BASIC account creation when SMTP secrets are not yet configured.
        const regRes = await fetch('/api/auth/register', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            username: cleanUser,
            email: cleanEmail,
            displayName: cleanName || undefined,
            password,
            rememberMe,
          }),
        });
        const regData = await regRes.json();
        if (!regRes.ok) {
          setError(regData.error || 'Could not create your account. Please check your details.');
          return;
        }
        await onMetaRefresh();
        onAuthenticated(regData.user, regData.token, rememberMe);
      }
    } catch {
      setError('Unable to reach the server right now. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const isOtpMode = mode === 'otp-register' || mode === 'otp-login';

  const inputClass =
    'w-full rounded-xl border border-slate-200/12 bg-[#071322]/75 px-4 py-3 text-sm text-white placeholder:text-slate-400/60 shadow-inner focus:border-[#22D3EE]/75 focus:bg-[#0A1A2E]/90 focus:outline-none focus:ring-2 focus:ring-[#06B6D4]/25 transition';
  const labelClass =
    'block text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-200/85 mb-1.5';

  return (
    <div className="relative min-h-screen w-full overflow-hidden bg-[#040914] text-white flex items-center justify-center p-3">
      {/* Ambient obsidian / sapphire / cyan background lighting */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_85%_70%_at_50%_15%,#0C2D57_0%,#071529_52%,#040914_100%)]" />
        <div
          className="absolute -bottom-36 left-1/2 -translate-x-1/2 h-[380px] w-[1120px] rounded-full bg-gradient-to-r from-[#0284C7]/35 via-[#06B6D4]/40 to-[#10B981]/30 blur-[115px]"
        />
        <div
          className="absolute top-10 left-[12%] h-[320px] w-[320px] rounded-full bg-[#2563EB]/20 blur-[120px]"
        />
        <div
          className="absolute -bottom-24 left-1/2 -translate-x-1/2 h-[220px] w-[840px] rounded-[100%] border-t-2 border-[#38BDF8]/40 opacity-75 blur-[2px]"
        />
      </div>

      {/* Outer translucent midnight-slate frame (485 x 646) */}
      <div className="relative z-10 w-full max-w-[485px] h-[646px] max-h-[646px] rounded-[28px] border border-white/12 bg-[#07111E]/72 p-3.5 sm:p-4 shadow-[0_30px_90px_rgba(0,0,0,0.72)] backdrop-blur-2xl flex items-center justify-center">
        {/* Inner luminous sapphire-teal glass card (409 x 511) */}
        <div className="relative w-full max-w-[409px] h-[511px] max-h-[511px] overflow-y-auto rounded-[22px] border border-sky-200/20 bg-[linear-gradient(160deg,rgba(14,50,92,0.82)_0%,rgba(8,76,104,0.68)_52%,rgba(7,24,44,0.94)_100%)] px-5 py-4 sm:px-5 sm:py-5 shadow-[inset_0_1px_0_rgba(186,230,253,0.28),0_20px_50px_rgba(2,8,20,0.65)] flex flex-col justify-between">
          {/* Top-right specular cyan glow */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -top-24 -right-20 h-56 w-56 rounded-full bg-[#22D3EE]/20 blur-[65px]"
          />

          <div className="relative z-10 flex-1 flex flex-col justify-between">
            {/* Centered brand header */}
            <div className="flex flex-col items-center text-center mb-3">
              <div className="mb-2 h-10 w-10 rounded-xl overflow-hidden border border-sky-200/25 bg-[#061324]/85 shadow-lg shadow-cyan-950/60 flex items-center justify-center">
                <img
                  src={emblemImg}
                  alt="Exclusive Mirror Pro"
                  className="h-full w-full object-cover"
                />
              </div>
              <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-white drop-shadow-sm">
                Exclusive Mirror Pro
              </h1>
              <p className="mt-0.5 text-[10px] font-semibold uppercase tracking-[0.18em] text-[#38BDF8]">
                {mode === 'bootstrap' && 'Administrator Setup'}
                {mode === 'login' && 'Desktop Mirror & Live Studio'}
                {mode === 'register' && 'Create Basic Account'}
                {mode === 'forgot' && 'Account Recovery'}
                {mode === 'access-link-reset' && 'Reset Password'}
                {mode === 'otp-register' && 'Email Verification'}
                {mode === 'otp-login' && 'Verify Sign-In'}
              </p>
              {mode === 'register' && (
                <div className="mt-2 inline-flex items-center gap-1 rounded-full border border-emerald-300/25 bg-[#071B2A]/65 px-2.5 py-0.5 text-[10px] text-slate-100">
                  <ShieldCheck className="h-3 w-3 text-[#34D399]" />
                  <span>Starts on <strong>BASIC</strong> plan</span>
                </div>
              )}
            </div>

            {mode === 'bootstrap' && !error && !notice && (
              <div className="mb-4 rounded-xl border border-sky-300/22 bg-[#071B2A]/65 px-3.5 py-2.5 text-xs text-slate-100 flex items-start gap-2.5">
                <ShieldCheck className="h-4 w-4 text-[#38BDF8] shrink-0 mt-0.5" />
                <span>Create the primary Administrator account to unlock full console access.</span>
              </div>
            )}

            {error ? (
              <div
                role="alert"
                className="mb-4 rounded-xl border border-amber-300/30 bg-[#071526]/85 px-3.5 py-2.5 text-xs text-[#F8FAFC] flex items-start gap-2.5"
              >
                <AlertCircle className="h-4 w-4 text-[#FBBF24] shrink-0 mt-0.5" />
                <span>{toFriendlyMessage(error, 'Please check your details and try again.')}</span>
              </div>
            ) : notice ? (
              <div
                role="status"
                className="mb-4 rounded-xl border border-emerald-300/30 bg-[#072420]/75 px-3.5 py-2.5 text-xs text-emerald-100 flex items-start gap-2"
              >
                <CheckCircle2 className="h-4 w-4 text-emerald-300 shrink-0 mt-0.5" />
                <p>{notice}</p>
              </div>
            ) : null}

            <form onSubmit={handleSubmit} className="space-y-4">
              {isOtpMode && (
                <OtpCodeInput
                  value={otpCode}
                  onChange={setOtpCode}
                  disabled={submitting}
                  resendCooldownSec={otpCooldown}
                  onResend={handleResendOtp}
                  resending={resending}
                  onSubmit={handleVerifyOtp}
                />
              )}

              {mode === 'login' && (
                <div>
                  <label className={labelClass}>Username or Email</label>
                  <input
                    type="text"
                    required
                    autoComplete="username"
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    placeholder="Enter username or email"
                    className={inputClass}
                  />
                </div>
              )}

              {(mode === 'bootstrap' || mode === 'register') && (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className={labelClass}>Username</label>
                      <input
                        type="text"
                        required
                        minLength={3}
                        maxLength={32}
                        autoComplete="username"
                        value={username}
                        onChange={(e) => {
                          setUsername(e.target.value.replace(/[^A-Za-z0-9]/g, ''));
                          if (error) setError(null);
                        }}
                        placeholder="Sohan1"
                        className={inputClass}
                      />
                      <p className="mt-1 text-[10px] text-sky-200/65">Letters &amp; numbers only</p>
                    </div>
                    <div>
                      <label className={labelClass}>Name</label>
                      <input
                        type="text"
                        minLength={2}
                        maxLength={48}
                        autoComplete="name"
                        value={displayName}
                        onChange={(e) => {
                          setDisplayName(e.target.value.replace(/[^A-Za-z ]/g, '').replace(/\s{2,}/g, ' '));
                          if (error) setError(null);
                        }}
                        placeholder="Full Name"
                        className={inputClass}
                      />
                      <p className="mt-1 text-[10px] text-sky-200/65">Letters only</p>
                    </div>
                  </div>
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-1.5">
                      <label className="text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-200/85">
                        Gmail Address
                      </label>
                      <span className="text-[10px] font-medium text-[#34D399]">
                        @gmail.com required
                      </span>
                    </div>
                    <input
                      type="email"
                      required
                      autoComplete="email"
                      value={email}
                      onChange={(e) => {
                        setEmail(e.target.value);
                        if (error) setError(null);
                      }}
                      placeholder="you@gmail.com"
                      className={inputClass}
                    />
                    {/@gamil\.com$/i.test(email.trim()) ? (
                      <button
                        type="button"
                        onClick={() => setEmail((prev) => prev.trim().replace(/@gamil\.com$/i, '@gmail.com'))}
                        className="mt-1 text-[11px] text-[#38BDF8] hover:text-[#7DD3FC] underline underline-offset-2 cursor-pointer"
                      >
                        Did you mean @gmail.com? Click to fix
                      </button>
                    ) : email.trim().includes('@') && !/@gmail\.com$/i.test(email.trim()) ? (
                      <p className="mt-1 text-[10px] text-amber-200/80">
                        @gmail.com is recommended for instant verification delivery.
                      </p>
                    ) : null}
                  </div>
                </>
              )}

              {mode === 'forgot' && (
                <div className="space-y-3">
                  <div>
                    <label className={labelClass}>Account Username or Gmail</label>
                    <input
                      type="text"
                      required
                      value={identifier}
                      onChange={(e) => setIdentifier(e.target.value)}
                      placeholder="you@gmail.com"
                      className={inputClass}
                    />
                  </div>

                  <div className="rounded-xl border border-white/15 bg-[#071322]/70 p-3.5 space-y-2.5 text-xs">
                    {googleTokenReady ? (
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <GoogleLogo />
                          <span className="text-slate-100 truncate">{googleEmail}</span>
                        </div>
                        <button
                          type="button"
                          onClick={handleDisconnectGoogle}
                          className="text-slate-300 hover:text-white shrink-0 cursor-pointer"
                        >
                          Disconnect
                        </button>
                      </div>
                    ) : (
                      <>
                        <p className="text-slate-300">
                          Connect Gmail to send an email containing a one-time <strong className="text-white">Give Access &amp; Reset Password</strong> button.
                        </p>
                        <button
                          type="button"
                          disabled={connectingGoogle}
                          onClick={handleConnectGoogle}
                          className="w-full inline-flex items-center justify-center gap-2.5 rounded-xl border border-white/20 bg-white hover:bg-slate-100 disabled:opacity-60 px-4 py-2 text-xs font-medium text-[#1F1F1F] transition cursor-pointer"
                        >
                          {connectingGoogle ? (
                            <Loader2 className="h-4 w-4 animate-spin text-slate-600" />
                          ) : (
                            <GoogleLogo />
                          )}
                          <span>Sign in with Google</span>
                        </button>
                      </>
                    )}
                  </div>
                </div>
              )}

              {mode === 'access-link-reset' && validatingLink && (
                <div className="flex items-center justify-center py-6 gap-2 text-xs text-slate-200">
                  <Loader2 className="h-4 w-4 animate-spin text-[#38BDF8]" />
                  Verifying access link…
                </div>
              )}

              {mode === 'access-link-reset' && !validatingLink && accessLinkInfo && (
                <div className="rounded-xl border border-emerald-300/30 bg-[#072420]/75 px-3.5 py-2.5 text-xs text-emerald-100">
                  Account: <strong className="text-white">@{accessLinkInfo.username}</strong> ({accessLinkInfo.emailHint})
                </div>
              )}

              {!isOtpMode &&
                mode !== 'forgot' &&
                !(mode === 'access-link-reset' && (validatingLink || !accessLinkInfo)) && (
                  <div>
                    <label className={labelClass}>
                      {mode === 'access-link-reset' ? 'New Password' : 'Password'}
                    </label>
                    <div className="relative">
                      <input
                        type={showPassword ? 'text' : 'password'}
                        required
                        autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder={mode === 'login' ? 'Enter password' : 'Minimum 8 characters'}
                        className={`${inputClass} pr-10`}
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((prev) => !prev)}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1 text-slate-300/75 hover:text-white transition cursor-pointer"
                      >
                        {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    </div>
                  </div>
                )}

              {(mode === 'bootstrap' ||
                mode === 'register' ||
                (mode === 'access-link-reset' && !validatingLink && Boolean(accessLinkInfo))) && (
                <div>
                  <label className={labelClass}>Confirm Password</label>
                  <div className="relative">
                    <input
                      type={showConfirm ? 'text' : 'password'}
                      required
                      autoComplete="new-password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Re-enter password"
                      className={`${inputClass} pr-10`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowConfirm((prev) => !prev)}
                      aria-label={showConfirm ? 'Hide confirm password' : 'Show confirm password'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1 text-slate-300/75 hover:text-white transition cursor-pointer"
                    >
                      {showConfirm ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>
              )}

              {(mode === 'login' || mode === 'bootstrap' || mode === 'register') && (
                <div className="flex items-center justify-between pt-0.5">
                  <label className="inline-flex items-center gap-2 text-xs text-slate-200 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={rememberMe}
                      onChange={(e) => setRememberMe(e.target.checked)}
                      className="h-3.5 w-3.5 rounded border-white/30 bg-[#071322] accent-[#06B6D4]"
                    />
                    <span>Remember Credentials</span>
                  </label>
                  {mode === 'login' && (
                    <button
                      type="button"
                      onClick={() => switchMode('forgot')}
                      className="text-xs text-[#38BDF8] hover:text-[#7DD3FC] underline underline-offset-2 transition whitespace-nowrap cursor-pointer"
                    >
                      Forgot password?
                    </button>
                  )}
                </div>
              )}

              {!(mode === 'access-link-reset' && (validatingLink || !accessLinkInfo)) && (
                <button
                  type="submit"
                  disabled={
                    submitting ||
                    (isOtpMode && otpCode.length !== 6) ||
                    (mode === 'forgot' && !googleTokenReady && !smtpConfigured)
                  }
                  className="mt-1 w-full inline-flex items-center justify-center gap-2 rounded-xl border border-sky-200/25 bg-gradient-to-r from-[#0284C7] via-[#0EA5E9] to-[#10B981] hover:brightness-110 active:scale-[0.99] disabled:opacity-60 px-4 py-3 text-sm font-bold uppercase tracking-[0.08em] text-white shadow-[0_10px_28px_rgba(14,165,233,0.35)] transition cursor-pointer"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Processing…
                    </>
                  ) : (
                    <>
                      {mode === 'bootstrap' && (
                        <>
                          <ShieldCheck className="h-4 w-4" />
                          Create Admin Account
                        </>
                      )}
                      {mode === 'login' && (
                        <>
                          <Lock className="h-4 w-4" />
                          Login
                        </>
                      )}
                      {mode === 'register' && (
                        <>
                          <UserPlus className="h-4 w-4" />
                          Create Account
                        </>
                      )}
                      {mode === 'forgot' && (
                        <>
                          <Send className="h-4 w-4" />
                          Send Access Button
                        </>
                      )}
                      {mode === 'access-link-reset' && (
                        <>
                          <KeyRound className="h-4 w-4" />
                          Save Password
                        </>
                      )}
                      {isOtpMode && (
                        <>
                          <ShieldCheck className="h-4 w-4" />
                          Verify &amp; Continue
                        </>
                      )}
                    </>
                  )}
                </button>
              )}
            </form>

            {/* Divider & secondary actions */}
            <div className="mt-6 pt-5 border-t border-white/15 flex flex-col items-center gap-3 text-center">
              {mode === 'login' && meta.allowPublicRegistration && (
                <>
                  <button
                    type="button"
                    onClick={() => switchMode('register')}
                    className="text-xs font-medium text-[#34D399] hover:text-[#6EE7B7] underline underline-offset-2 transition cursor-pointer"
                  >
                    Need an account? Create one here
                  </button>
                  <button
                    type="button"
                    onClick={() => switchMode('register')}
                    className="w-full inline-flex items-center justify-center gap-2 rounded-xl border border-sky-200/20 bg-[#071526]/65 hover:bg-[#0B223C]/80 px-4 py-2.5 text-xs font-semibold text-white transition cursor-pointer"
                  >
                    <UserPlus className="h-3.5 w-3.5 text-[#38BDF8]" />
                    <span>Sign Up Free (BASIC Plan)</span>
                  </button>
                </>
              )}
              {(mode === 'register' ||
                mode === 'forgot' ||
                mode === 'access-link-reset' ||
                isOtpMode) && (
                <button
                  type="button"
                  onClick={() => switchMode('login')}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-xl border border-sky-200/20 bg-[#071526]/65 hover:bg-[#0B223C]/80 px-4 py-2.5 text-xs font-semibold text-white transition cursor-pointer"
                >
                  <ArrowLeft className="h-3.5 w-3.5 text-[#38BDF8]" />
                  <span>Back to Sign In</span>
                </button>
              )}
              <p className="text-[11px] text-slate-300/65">
                Exclusive Mirror Pro · New accounts start on BASIC
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Explicit user confirmation dialog before sending Gmail email */}
      {confirmSendOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div className="w-full max-w-sm rounded-2xl border border-sky-200/18 bg-[#071526] p-6 shadow-2xl space-y-4 text-xs">
            <div className="flex items-start justify-between gap-3">
              <h2 className="font-display text-base font-semibold text-white">
                Send Access Email?
              </h2>
              <button
                type="button"
                onClick={() => setConfirmSendOpen(false)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-slate-200 leading-relaxed">
              Send an email from <strong className="text-white">{googleEmail}</strong> to{' '}
              <strong className="text-white">{identifier.trim()}</strong> containing a one-time{' '}
              <strong className="text-white">Give Access &amp; Reset Password</strong> button?
            </p>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setConfirmSendOpen(false)}
                className="rounded-lg border border-white/15 bg-[#0D2138] hover:bg-[#143050] px-4 py-2 text-slate-100 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmedSendAccessEmail}
                className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-[#0284C7] to-[#10B981] hover:brightness-110 px-4 py-2 font-medium text-white cursor-pointer"
              >
                <Send className="h-3.5 w-3.5" />
                Confirm &amp; Send
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
