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
  Mail,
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
        const res = await fetch('/api/auth/bootstrap', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            username: username.trim(),
            email: email.trim(),
            displayName: displayName.trim() || username.trim(),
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
        const otpRes = await fetch('/api/auth/otp/register/send', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            username: username.trim(),
            email: email.trim(),
            displayName: displayName.trim() || username.trim(),
            password,
            rememberMe,
          }),
        });
        const otpData = await otpRes.json();
        if (otpRes.ok && otpData.challengeId) {
          setOtpChallengeId(otpData.challengeId);
          setOtpEmailHint(email.trim());
          setOtpCooldown(otpData.cooldownSec || 60);
          setOtpCode('');
          setNotice(`We sent a 6-digit verification code to ${email.trim()}.`);
          setMode('otp-register');
          return;
        }

        setError(
          otpData.error ||
            'Email verification is temporarily unavailable. Please try again later.'
        );
      }
    } catch {
      setError('Unable to reach the server right now. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const isOtpMode = mode === 'otp-register' || mode === 'otp-login';

  return (
    <div className="relative min-h-screen w-full overflow-hidden bg-[#07090D] text-slate-100 flex items-center justify-center p-4 sm:p-6">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 overflow-hidden"
      >
        <div
          className="absolute -top-40 -left-40 h-[520px] w-[520px] rounded-full bg-blue-600/12 blur-[120px] motion-safe:animate-pulse"
          style={{ animationDuration: '7s' }}
        />
        <div
          className="absolute -bottom-48 -right-32 h-[560px] w-[560px] rounded-full bg-violet-600/12 blur-[130px] motion-safe:animate-pulse"
          style={{ animationDuration: '9s' }}
        />
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_0%,rgba(59,130,246,0.08),transparent_55%)]" />
      </div>

      <div className="relative z-10 w-full max-w-[440px]">
        <div className="rounded-2xl border border-white/[0.08] bg-[#0D1017]/95 shadow-2xl shadow-black/60 backdrop-blur-xl overflow-hidden">
          <div className="h-[2px] w-full bg-gradient-to-r from-blue-500 via-indigo-500 to-violet-500" />

          <div className="p-6 sm:p-8">
            <div className="flex items-center gap-3.5 mb-6">
              <div className="h-12 w-12 rounded-xl overflow-hidden border border-white/[0.12] bg-[#07090D] shrink-0 shadow-lg shadow-blue-500/10">
                <img
                  src={emblemImg}
                  alt="Exclusive Mirror Pro"
                  className="h-full w-full object-cover"
                />
              </div>
              <div className="min-w-0">
                <h1 className="font-display text-xl font-semibold tracking-tight text-white">
                  Exclusive Mirror Pro
                </h1>
                <p className="text-xs text-slate-400">
                  {mode === 'bootstrap' && 'First-Run Administrator Setup'}
                  {mode === 'login' && 'Sign in to mirroring & Live Studio'}
                  {mode === 'register' && 'Create an account with 6-digit email verification'}
                  {mode === 'forgot' && 'Send an access approval button to your Gmail'}
                  {mode === 'access-link-reset' && 'Approve access & set a new password'}
                  {mode === 'otp-register' && 'Verify your Gmail address'}
                  {mode === 'otp-login' && 'Verify this sign-in'}
                </p>
              </div>
            </div>

            {mode === 'bootstrap' && !error && !notice && (
              <div className="mb-5 rounded-xl border border-blue-500/25 bg-blue-500/[0.08] px-3.5 py-2.5 text-xs text-blue-200 flex items-start gap-2.5">
                <ShieldCheck className="h-4 w-4 text-blue-400 shrink-0 mt-0.5" />
                <span>
                  Create the first Administrator account to get started.
                </span>
              </div>
            )}

            {error ? (
              <div
                role="alert"
                className="mb-4 rounded-xl bg-[#111726]/95 panel-border px-3.5 py-2.5 text-xs text-[#E2E8F0] flex items-start gap-2.5"
              >
                <AlertCircle className="h-4 w-4 text-[#FBBF24] shrink-0 mt-0.5" />
                <span>{toFriendlyMessage(error, 'Please check your details and try again.')}</span>
              </div>
            ) : notice ? (
              <div
                role="status"
                className="mb-4 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-200 flex items-start gap-2"
              >
                <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0 mt-0.5" />
                <p>{notice}</p>
              </div>
            ) : mode === 'register' && smtpConfigured === false ? (
              <div className="mb-4 rounded-xl border border-amber-500/30 bg-amber-500/[0.08] px-3.5 py-2.5 text-xs text-amber-200 flex items-start gap-2">
                <Mail className="h-4 w-4 text-amber-400 shrink-0 mt-0.5" />
                <span>Email verification is unavailable right now.</span>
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
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    Username or Email
                  </label>
                  <input
                    type="text"
                    required
                    autoComplete="username"
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    placeholder="Enter username or email"
                    className="w-full rounded-xl border border-white/[0.1] bg-[#07090D] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-blue-500/70 focus:outline-none focus:ring-2 focus:ring-blue-500/20 transition"
                  />
                </div>
              )}

              {(mode === 'bootstrap' || mode === 'register') && (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-300 mb-1.5">
                        Username
                      </label>
                      <input
                        type="text"
                        required
                        autoComplete="username"
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        placeholder="yourname"
                        className="w-full rounded-xl border border-white/[0.1] bg-[#07090D] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-blue-500/70 focus:outline-none focus:ring-2 focus:ring-blue-500/20 transition"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-300 mb-1.5">
                        Display Name
                      </label>
                      <input
                        type="text"
                        value={displayName}
                        onChange={(e) => setDisplayName(e.target.value)}
                        placeholder="Full Name"
                        className="w-full rounded-xl border border-white/[0.1] bg-[#07090D] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-blue-500/70 focus:outline-none focus:ring-2 focus:ring-blue-500/20 transition"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1.5">
                      Gmail / Email Address
                    </label>
                    <input
                      type="email"
                      required
                      autoComplete="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@gmail.com"
                      className="w-full rounded-xl border border-white/[0.1] bg-[#07090D] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-blue-500/70 focus:outline-none focus:ring-2 focus:ring-blue-500/20 transition"
                    />
                  </div>
                </>
              )}

              {mode === 'forgot' && (
                <div className="space-y-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1.5">
                      Account Username or Gmail
                    </label>
                    <input
                      type="text"
                      required
                      value={identifier}
                      onChange={(e) => setIdentifier(e.target.value)}
                      placeholder="you@gmail.com"
                      className="w-full rounded-xl border border-white/[0.1] bg-[#07090D] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-blue-500/70 focus:outline-none focus:ring-2 focus:ring-blue-500/20 transition"
                    />
                  </div>

                  {/* Google Gmail connection card for sending the one-click access button */}
                  <div className="rounded-xl border border-white/[0.08] bg-[#07090D] p-3.5 space-y-2.5 text-xs">
                    {googleTokenReady ? (
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <GoogleLogo />
                          <span className="text-slate-200 truncate">{googleEmail}</span>
                        </div>
                        <button
                          type="button"
                          onClick={handleDisconnectGoogle}
                          className="text-slate-400 hover:text-white shrink-0 cursor-pointer"
                        >
                          Disconnect
                        </button>
                      </div>
                    ) : (
                      <>
                        <p className="text-slate-400">
                          Connect Gmail to send an email containing a one-click <strong className="text-slate-200">Give Access &amp; Reset Password</strong> button.
                        </p>
                        <button
                          type="button"
                          disabled={connectingGoogle}
                          onClick={handleConnectGoogle}
                          className="w-full inline-flex items-center justify-center gap-2.5 rounded-lg border border-white/[0.18] bg-white hover:bg-slate-100 disabled:opacity-60 px-4 py-2 text-xs font-medium text-[#1F1F1F] transition cursor-pointer"
                        >
                          {connectingGoogle ? (
                            <Loader2 className="h-4 w-4 animate-spin text-slate-600" />
                          ) : (
                            <GoogleLogo />
                          )}
                          <span>Sign in with Google</span>
                        </button>
                        <p className="text-[11px] text-slate-500 leading-snug">
                          If Google shows &ldquo;Google hasn&rsquo;t verified this app&rdquo;, click <strong className="text-slate-300">Continue</strong> on the left.
                        </p>
                      </>
                    )}
                  </div>
                </div>
              )}

              {mode === 'access-link-reset' && validatingLink && (
                <div className="flex items-center justify-center py-6 gap-2 text-xs text-slate-400">
                  <Loader2 className="h-4 w-4 animate-spin text-blue-500" />
                  Verifying access link…
                </div>
              )}

              {mode === 'access-link-reset' && !validatingLink && accessLinkInfo && (
                <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/[0.06] px-3.5 py-2.5 text-xs text-emerald-200">
                  Account: <strong className="text-white">@{accessLinkInfo.username}</strong> ({accessLinkInfo.emailHint})
                </div>
              )}

              {!isOtpMode &&
                mode !== 'forgot' &&
                !(mode === 'access-link-reset' && (validatingLink || !accessLinkInfo)) && (
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1.5">
                      {mode === 'access-link-reset' ? 'New Password' : 'Password'}
                    </label>
                    <div className="relative">
                      <input
                        type={showPassword ? 'text' : 'password'}
                        required
                        autoComplete={
                          mode === 'login' ? 'current-password' : 'new-password'
                        }
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder={
                          mode === 'login' ? 'Enter password' : 'Minimum 8 characters'
                        }
                        className="w-full rounded-xl border border-white/[0.1] bg-[#07090D] pl-3.5 pr-10 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-blue-500/70 focus:outline-none focus:ring-2 focus:ring-blue-500/20 transition"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((prev) => !prev)}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1 text-slate-400 hover:text-slate-200 transition cursor-pointer"
                      >
                        {showPassword ? (
                          <EyeOff className="h-4 w-4" />
                        ) : (
                          <Eye className="h-4 w-4" />
                        )}
                      </button>
                    </div>
                  </div>
                )}

              {(mode === 'bootstrap' ||
                mode === 'register' ||
                (mode === 'access-link-reset' && !validatingLink && Boolean(accessLinkInfo))) && (
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    Confirm Password
                  </label>
                  <div className="relative">
                    <input
                      type={showConfirm ? 'text' : 'password'}
                      required
                      autoComplete="new-password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Re-enter password"
                      className="w-full rounded-xl border border-white/[0.1] bg-[#07090D] pl-3.5 pr-10 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-blue-500/70 focus:outline-none focus:ring-2 focus:ring-blue-500/20 transition"
                    />
                    <button
                      type="button"
                      onClick={() => setShowConfirm((prev) => !prev)}
                      aria-label={
                        showConfirm ? 'Hide confirm password' : 'Show confirm password'
                      }
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1 text-slate-400 hover:text-slate-200 transition cursor-pointer"
                    >
                      {showConfirm ? (
                        <EyeOff className="h-4 w-4" />
                      ) : (
                        <Eye className="h-4 w-4" />
                      )}
                    </button>
                  </div>
                </div>
              )}

              {(mode === 'login' || mode === 'bootstrap' || mode === 'register') && (
                <div className="flex items-center justify-between pt-0.5">
                  <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={rememberMe}
                      onChange={(e) => setRememberMe(e.target.checked)}
                      className="h-3.5 w-3.5 rounded border-white/20 bg-[#07090D] accent-blue-500"
                    />
                    <span>Remember this device</span>
                  </label>
                  {mode === 'login' && (
                    <button
                      type="button"
                      onClick={() => switchMode('forgot')}
                      className="text-xs text-blue-400 hover:text-blue-300 transition whitespace-nowrap cursor-pointer"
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
                  className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-60 px-4 py-2.5 text-sm font-medium text-white shadow-lg shadow-blue-600/20 transition cursor-pointer"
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
                          Create Administrator Account
                        </>
                      )}
                      {mode === 'login' && (
                        <>
                          <Lock className="h-4 w-4" />
                          Sign In
                        </>
                      )}
                      {mode === 'register' && (
                        <>
                          <UserPlus className="h-4 w-4" />
                          Send 6-Digit Verification Code
                        </>
                      )}
                      {mode === 'forgot' && (
                        <>
                          <Send className="h-4 w-4" />
                          Send Access Button to Gmail
                        </>
                      )}
                      {mode === 'access-link-reset' && (
                        <>
                          <KeyRound className="h-4 w-4" />
                          Save Password &amp; Sign In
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

            <div className="mt-5 pt-4 border-t border-white/[0.06] flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
              {mode === 'login' && meta.allowPublicRegistration && (
                <button
                  type="button"
                  onClick={() => switchMode('register')}
                  className="text-blue-400 hover:text-blue-300 font-medium transition cursor-pointer"
                >
                  Create an account
                </button>
              )}
              {(mode === 'register' ||
                mode === 'forgot' ||
                mode === 'access-link-reset' ||
                isOtpMode) && (
                <button
                  type="button"
                  onClick={() => switchMode('login')}
                  className="inline-flex items-center gap-1.5 text-slate-300 hover:text-white transition cursor-pointer"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  Back to sign in
                </button>
              )}
            </div>
          </div>
        </div>
        <p className="mt-4 text-center text-[11px] text-slate-500">
          Passwords are salted and hashed. Access buttons expire in 15 minutes and work once.
        </p>
      </div>

      {/* Explicit user confirmation dialog before sending Gmail email */}
      {confirmSendOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div className="w-full max-w-sm rounded-2xl border border-white/[0.1] bg-[#0D1017] p-6 shadow-2xl space-y-4 text-xs">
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
            <p className="text-slate-300 leading-relaxed">
              Send an email from <strong className="text-white">{googleEmail}</strong> to{' '}
              <strong className="text-white">{identifier.trim()}</strong> containing a one-time{' '}
              <strong className="text-white">Give Access &amp; Reset Password</strong> button?
            </p>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setConfirmSendOpen(false)}
                className="rounded-lg border border-white/[0.1] bg-[#161E2E] hover:bg-[#1E2940] px-4 py-2 text-slate-200 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmedSendAccessEmail}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 px-4 py-2 font-medium text-white cursor-pointer"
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
