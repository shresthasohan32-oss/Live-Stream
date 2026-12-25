import crypto from 'node:crypto';
import nodemailer from 'nodemailer';

export type OtpPurpose = 'register' | 'login' | 'reset' | 'verify';

interface OtpChallenge {
  id: string;
  email: string;
  purpose: OtpPurpose;
  codeSalt: string;
  codeHash: string;
  expiresAt: number;
  resendAvailableAt: number;
  attemptsRemaining: number;
  payload?: Record<string, unknown>;
}

interface RateBucket {
  timestamps: number[];
}

const OTP_TTL_MS = 5 * 60 * 1000; // 5 minutes
const RESEND_COOLDOWN_MS = 60 * 1000; // 60 seconds
const RATE_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
const MAX_REQUESTS_PER_WINDOW = 5;
const MAX_VERIFY_ATTEMPTS = 5;

const g = globalThis as typeof globalThis & {
  __emOtpChallenges?: Map<string, OtpChallenge>;
  __emOtpRateLimits?: Map<string, RateBucket>;
};

const challenges: Map<string, OtpChallenge> = (g.__emOtpChallenges ??= new Map());
const rateLimits: Map<string, RateBucket> = (g.__emOtpRateLimits ??= new Map());

function hashOtpCode(code: string, salt: string): string {
  return crypto.createHmac('sha256', salt).update(code, 'utf8').digest('hex');
}

function safeEqualHex(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'hex');
  const bufB = Buffer.from(b, 'hex');
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
}

export function getSmtpConfigStatus() {
  const host = (process.env.SMTP_HOST || '').trim();
  const user = (process.env.SMTP_USER || '').trim();
  const pass = (process.env.SMTP_PASS || '').trim();
  const port = Number(process.env.SMTP_PORT || 465);
  const secure = process.env.SMTP_SECURE !== 'false';
  const configured = Boolean(host && user && pass);
  return {
    configured,
    host: host || 'smtp.gmail.com',
    port: Number.isFinite(port) && port > 0 ? port : 465,
    secure,
    from: (process.env.SMTP_FROM || user || '').trim(),
  };
}

function createTransport() {
  const cfg = getSmtpConfigStatus();
  if (!cfg.configured) return null;
  return nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    auth: {
      user: (process.env.SMTP_USER || '').trim(),
      pass: (process.env.SMTP_PASS || '').trim(),
    },
  });
}

function pruneExpired(): void {
  const now = Date.now();
  for (const [id, entry] of challenges.entries()) {
    if (entry.expiresAt <= now) challenges.delete(id);
  }
  for (const [key, bucket] of rateLimits.entries()) {
    bucket.timestamps = bucket.timestamps.filter((ts) => now - ts < RATE_WINDOW_MS);
    if (bucket.timestamps.length === 0) rateLimits.delete(key);
  }
}

export function checkOtpRateLimit(email: string, purpose: OtpPurpose): { allowed: boolean; retryAfterSec?: number } {
  pruneExpired();
  const key = `${email.toLowerCase()}::${purpose}`;
  const now = Date.now();
  const bucket = rateLimits.get(key) || { timestamps: [] };
  bucket.timestamps = bucket.timestamps.filter((ts) => now - ts < RATE_WINDOW_MS);
  if (bucket.timestamps.length >= MAX_REQUESTS_PER_WINDOW) {
    const oldest = bucket.timestamps[0];
    const retryAfterSec = Math.max(1, Math.ceil((RATE_WINDOW_MS - (now - oldest)) / 1000));
    return { allowed: false, retryAfterSec };
  }
  return { allowed: true };
}

function recordOtpSend(email: string, purpose: OtpPurpose): void {
  const key = `${email.toLowerCase()}::${purpose}`;
  const now = Date.now();
  const bucket = rateLimits.get(key) || { timestamps: [] };
  bucket.timestamps = bucket.timestamps.filter((ts) => now - ts < RATE_WINDOW_MS);
  bucket.timestamps.push(now);
  rateLimits.set(key, bucket);
}

function purposeCopy(purpose: OtpPurpose): { subject: string; headline: string; note: string } {
  switch (purpose) {
    case 'register':
      return {
        subject: 'Exclusive Mirror Pro — Verify Your Email',
        headline: 'Confirm your new account',
        note: 'Enter this 6-digit code to finish creating your Exclusive Mirror Pro account.',
      };
    case 'login':
      return {
        subject: 'Exclusive Mirror Pro — Sign-In Verification Code',
        headline: 'Verify your sign-in',
        note: 'Use this 6-digit code to complete your login.',
      };
    case 'reset':
      return {
        subject: 'Exclusive Mirror Pro — Password Reset Code',
        headline: 'Reset your password',
        note: 'Enter this 6-digit code to authorize changing your password.',
      };
    case 'verify':
      return {
        subject: 'Exclusive Mirror Pro — Email Verification Code',
        headline: 'Verify your email address',
        note: 'Use this 6-digit code to confirm ownership of your email address.',
      };
  }
}

export async function issueAndSendOtp(input: {
  email: string;
  purpose: OtpPurpose;
  existingChallengeId?: string;
  payload?: Record<string, unknown>;
}): Promise<{
  ok: boolean;
  challengeId?: string;
  expiresAt?: string;
  resendAvailableAt?: string;
  cooldownSec?: number;
  error?: string;
  code?: string;
  status?: number;
}> {
  pruneExpired();
  const email = input.email.trim().toLowerCase();
  const smtp = getSmtpConfigStatus();
  if (!smtp.configured) {
    return {
      ok: false,
      code: 'SMTP_NOT_CONFIGURED',
      status: 503,
      error:
        'Email verification is temporarily unavailable right now. Please try again later.',
    };
  }

  if (input.existingChallengeId) {
    const prev = challenges.get(input.existingChallengeId);
    if (prev && prev.resendAvailableAt > Date.now()) {
      const waitSec = Math.ceil((prev.resendAvailableAt - Date.now()) / 1000);
      return {
        ok: false,
        code: 'COOLDOWN_ACTIVE',
        status: 429,
        cooldownSec: waitSec,
        error: `Please wait ${waitSec}s before requesting another code.`,
      };
    }
  }

  const rate = checkOtpRateLimit(email, input.purpose);
  if (!rate.allowed) {
    return {
      ok: false,
      code: 'RATE_LIMITED',
      status: 429,
      cooldownSec: rate.retryAfterSec,
      error: `Too many verification requests. Try again in ${rate.retryAfterSec}s.`,
    };
  }

  const code = String(crypto.randomInt(100000, 1000000));
  const codeSalt = crypto.randomBytes(16).toString('hex');
  const codeHash = hashOtpCode(code, codeSalt);
  const now = Date.now();
  const challengeId = input.existingChallengeId && challenges.has(input.existingChallengeId)
    ? input.existingChallengeId
    : crypto.randomUUID();
  const prevPayload = challenges.get(challengeId)?.payload;

  const copy = purposeCopy(input.purpose);
  const transport = createTransport();
  if (!transport) {
    return {
      ok: false,
      code: 'SMTP_NOT_CONFIGURED',
      status: 503,
      error: 'Email verification is temporarily unavailable right now. Please try again later.',
    };
  }

  try {
    await transport.sendMail({
      from: smtp.from ? `"Exclusive Mirror Pro" <${smtp.from}>` : undefined,
      to: email,
      subject: copy.subject,
      text: `${copy.headline}\n\n${copy.note}\n\nYour 6-digit code: ${code}\n\nThis code expires in 5 minutes. If you did not request it, ignore this email.`,
      html: `
        <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; background:#050B16; color:#EAF2FB; padding:28px; border-radius:14px; border:1px solid rgba(125,211,252,0.18);">
          <h2 style="margin:0 0 8px; color:#FFFFFF; font-size:20px;">${copy.headline}</h2>
          <p style="margin:0 0 20px; color:#93B4D3; font-size:14px;">${copy.note}</p>
          <div style="display:inline-block; background:#081322; border:1px solid rgba(56,189,248,0.45); border-radius:10px; padding:14px 24px; font-family:monospace; font-size:28px; letter-spacing:6px; color:#38BDF8; font-weight:700;">
            ${code}
          </div>
          <p style="margin:20px 0 0; color:#64748B; font-size:12px;">
            This code expires in 5 minutes. If you did not request this, you can safely ignore this message.
          </p>
        </div>
      `,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'SMTP delivery failed';
    console.error('[otpService] Email delivery error:', msg);
    return {
      ok: false,
      code: 'SMTP_SEND_FAILED',
      status: 502,
      error: "We couldn't send the verification email right now. Please try again in a few minutes.",
    };
  }

  recordOtpSend(email, input.purpose);

  const entry: OtpChallenge = {
    id: challengeId,
    email,
    purpose: input.purpose,
    codeSalt,
    codeHash,
    expiresAt: now + OTP_TTL_MS,
    resendAvailableAt: now + RESEND_COOLDOWN_MS,
    attemptsRemaining: MAX_VERIFY_ATTEMPTS,
    payload: input.payload ?? prevPayload,
  };
  challenges.set(challengeId, entry);

  return {
    ok: true,
    challengeId,
    expiresAt: new Date(entry.expiresAt).toISOString(),
    resendAvailableAt: new Date(entry.resendAvailableAt).toISOString(),
    cooldownSec: 60,
  };
}

export function getChallengeMeta(challengeId: string) {
  pruneExpired();
  const entry = challenges.get(challengeId);
  if (!entry) return null;
  return {
    challengeId: entry.id,
    email: entry.email,
    purpose: entry.purpose,
    expiresAt: new Date(entry.expiresAt).toISOString(),
    resendAvailableAt: new Date(entry.resendAvailableAt).toISOString(),
    attemptsRemaining: entry.attemptsRemaining,
  };
}

export function verifyAndConsumeOtp(input: {
  challengeId: string;
  purpose: OtpPurpose;
  code: string;
}): { ok: boolean; email?: string; payload?: Record<string, unknown>; attemptsRemaining?: number; error?: string; status?: number } {
  pruneExpired();
  const entry = challenges.get(input.challengeId);
  if (!entry || entry.purpose !== input.purpose) {
    return { ok: false, status: 400, error: 'Verification session expired or not found. Request a new code.' };
  }
  if (entry.expiresAt <= Date.now()) {
    challenges.delete(input.challengeId);
    return { ok: false, status: 400, error: 'Verification code has expired. Request a new code.' };
  }
  if (entry.attemptsRemaining <= 0) {
    challenges.delete(input.challengeId);
    return { ok: false, status: 429, error: 'Too many incorrect attempts. Request a new code.' };
  }

  const normalized = input.code.replace(/\D/g, '').slice(0, 6);
  if (normalized.length !== 6) {
    return {
      ok: false,
      status: 400,
      attemptsRemaining: entry.attemptsRemaining,
      error: 'Enter the full 6-digit verification code.',
    };
  }

  const actualHash = hashOtpCode(normalized, entry.codeSalt);
  if (!safeEqualHex(actualHash, entry.codeHash)) {
    entry.attemptsRemaining -= 1;
    if (entry.attemptsRemaining <= 0) {
      challenges.delete(input.challengeId);
      return {
        ok: false,
        status: 429,
        attemptsRemaining: 0,
        error: 'Too many incorrect attempts. Please request a new code.',
      };
    }
    return {
      ok: false,
      status: 400,
      attemptsRemaining: entry.attemptsRemaining,
      error: `Incorrect code. ${entry.attemptsRemaining} attempt(s) remaining.`,
    };
  }

  challenges.delete(input.challengeId);
  return { ok: true, email: entry.email, payload: entry.payload };
}
