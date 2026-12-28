import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from './dataPaths.ts';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type express from 'express';
import multer from 'multer';
import {
  TRUSTED_DEVICE_COOKIE_NAME,
  changeUserPassword,
  createSession,
  createUser,
  findUserById,
  findUserByIdentifier,
  getAuthMeta,
  getAuthSettings,
  issueTrustedDeviceToken,
  listPublicUsers,
  revokeUserSessions,
  setUserAvatar,
  setUserEmailVerified,
  setUserSuspended,
  touchLastLogin,
  toPublicUser,
  updateAuthSettings,
  updateUserProfile,
  verifyPassword,
  type ProfileThemeAccent,
  type PublicUser,
} from './authStore.ts';
import {
  getSmtpConfigStatus,
  issueAndSendOtp,
  verifyAndConsumeOtp,
  type OtpPurpose,
} from './otpService.ts';
import {
  buildAccessResetEmailContent,
  consumeResetAccessLink,
  createResetAccessLinkToken,
  peekResetAccessLink,
  sendEmailViaGmailBearer,
  sendEmailViaSmtpFallback,
} from './gmailService.ts';
import {
  activateSubscription,
  appendAuditLog,
  appendVerificationLog,
  approvePaymentByAdmin,
  cancelSubscriptionRenewal,
  createSupportTicket,
  createViewerLink,
  deletePromo,
  evaluatePromoDiscount,
  finalizeEsewaPayment,
  findRequiredPlanForFeature,
  getEffectiveEntitlements,
  getEsewaGatewayStatus,
  getEsewaServerCredentials,
  getKhaltiGatewayStatus,
  getOrCreateEsewaOrder,
  getPaymentById,
  getPaymentByRef,
  getPaymentMethodLabel,
  getPaymentMethods,
  getPlanById,
  getPublicViewerLink,
  getUserSubscription,
  isResolutionAllowed,
  listAllPayments,
  listAllSubscriptions,
  listAllSupportTickets,
  listAuditLogs,
  listPaymentsForUser,
  listPlans,
  listPromos,
  listSupportTicketsForUser,
  listVerificationLogs,
  listViewerLinksForUser,
  minimumPlanForResolution,
  normalizePaymentProvider,
  normalizePlanId,
  recordManualReferenceNote,
  refundPayment,
  revokeViewerLink,
  setPaymentStatus,
  signEsewaPayload,
  updatePlanDefinition,
  updateSupportTicket,
  upsertPromo,
  verifyEsewaCallbackSignature,
  type PlanEntitlements,
  type PlanId,
} from './platformStore.ts';

const execFileAsync = promisify(execFile);
const SERIAL_REGEX = /^[a-zA-Z0-9._:\-]{2,64}$/;
const AVATAR_DIR = path.resolve(DATA_DIR, 'avatars');
const AVATAR_FILE_REGEX = /^[a-f0-9\-]{36}\.(png|jpg|jpeg|webp)$/i;

type AuthedReq = express.Request & { authUser?: PublicUser; authSessionHash?: string };

interface RouteDeps {
  requireAuth: express.RequestHandler;
  requireAdmin: express.RequestHandler;
  setRememberCookie: (res: express.Response, rawToken: string, maxAgeMs: number, rememberMe: boolean) => void;
  getAppBaseUrl: (req: express.Request) => string;
}

const avatarUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowed = ['image/png', 'image/jpeg', 'image/webp'];
    if (allowed.includes(file.mimetype)) cb(null, true);
    else cb(new Error('Only PNG, JPEG, or WebP images under 2 MB are allowed.'));
  },
});

function extForMime(mime: string): string {
  if (mime === 'image/png') return 'png';
  if (mime === 'image/webp') return 'webp';
  return 'jpg';
}

function sendUpgradeRequired(
  res: express.Response,
  requiredPlan: PlanId,
  feature: string,
  message: string
) {
  const plan = getPlanById(requiredPlan);
  res.status(403).json({
    code: 'UPGRADE_REQUIRED',
    requiredPlan,
    requiredPlanName: plan.name,
    requiredPriceNpr: plan.priceNpr,
    feature,
    error: message,
  });
}

export function createEntitlementMiddleware(feature: keyof PlanEntitlements, label: string) {
  return (req: AuthedReq, res: express.Response, next: express.NextFunction) => {
    if (!req.authUser) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const { plan } = getEffectiveEntitlements(req.authUser.id, req.authUser.role);
    if (!plan.entitlements[feature]) {
      const requiredPlan = findRequiredPlanForFeature(feature);
      sendUpgradeRequired(
        res,
        requiredPlan,
        label,
        `${label} requires the ${getPlanById(requiredPlan).name} plan or higher.`
      );
      return;
    }
    next();
  };
}

export function checkResolutionEntitlement(
  req: AuthedReq,
  res: express.Response,
  resolution: string
): boolean {
  if (!req.authUser) {
    res.status(401).json({ error: 'Authentication required.' });
    return false;
  }
  if (!resolution || resolution === 'auto') return true;
  const { plan } = getEffectiveEntitlements(req.authUser.id, req.authUser.role);
  if (!isResolutionAllowed(plan, resolution)) {
    const requiredPlan = minimumPlanForResolution(resolution);
    sendUpgradeRequired(
      res,
      requiredPlan,
      `${resolution.toUpperCase()} Streaming`,
      `Streaming at ${resolution} requires the ${getPlanById(requiredPlan).name} plan (NPR ${getPlanById(requiredPlan).priceNpr}/mo) or higher.`
    );
    return false;
  }
  return true;
}

export function registerAdvancedRoutes(app: express.Express, deps: RouteDeps): void {
  const { requireAuth, requireAdmin, setRememberCookie, getAppBaseUrl } = deps;

  // ==========================================================
  // 1. GMAIL SMTP STATUS & 6-DIGIT OTP ROUTES
  // ==========================================================
  app.get('/api/otp/status', (_req, res) => {
    const status = getSmtpConfigStatus();
    res.json({
      configured: status.configured,
      host: status.host,
      port: status.port,
      message: status.configured
        ? 'Email verification service is ready.'
        : 'Email verification is temporarily unavailable. Please try again later.',
    });
  });

  app.post('/api/auth/otp/register/send', async (req, res) => {
    const settings = getAuthSettings();
    const meta = getAuthMeta();
    if (!meta.bootstrapRequired && !settings.allowPublicRegistration) {
      res.status(403).json({ error: 'Public registration is currently disabled by the administrator.' });
      return;
    }
    const username = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const displayName =
      typeof req.body?.displayName === 'string'
        ? req.body.displayName.trim().replace(/\s+/g, ' ')
        : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const rememberMe = Boolean(req.body?.rememberMe);

    if (!/^[A-Za-z0-9]{3,32}$/.test(username)) {
      res.status(400).json({ error: 'Username must be 3–32 characters using letters and numbers only.' });
      return;
    }
    if (displayName && (!/^[A-Za-z]+(?: [A-Za-z]+)*$/.test(displayName) || displayName.length < 2)) {
      res.status(400).json({ error: 'Name must contain letters only (at least 2 letters, no numbers or symbols).' });
      return;
    }
    if (!/^[a-z0-9._%+-]+@gmail\.com$/i.test(email)) {
      res.status(400).json({ error: 'Please use a valid @gmail.com email address.' });
      return;
    }
    if (password.length < 8 || password.length > 128) {
      res.status(400).json({ error: 'Password must be between 8 and 128 characters.' });
      return;
    }
    if (findUserByIdentifier(email)) {
      res.status(409).json({ error: 'An account with this Gmail address already exists.' });
      return;
    }
    if (findUserByIdentifier(username)) {
      res.status(409).json({ error: 'This username is already taken. Please choose another.' });
      return;
    }

    const result = await issueAndSendOtp({
      email,
      purpose: 'register',
      payload: {
        username,
        email,
        displayName,
        password,
        rememberMe,
        isBootstrap: meta.bootstrapRequired,
      },
    });
    if (!result.ok) {
      appendAuditLog('otp', 'warning', null, `Registration OTP send blocked (${result.code || 'ERR'}) for ${email}`);
      res.status(result.status || 400).json({
        error: result.error,
        code: result.code,
        cooldownSec: result.cooldownSec,
      });
      return;
    }
    appendAuditLog('otp', 'info', null, `Sent registration OTP to ${email}`);
    res.json(result);
  });

  app.post('/api/auth/otp/register/verify', async (req, res) => {
    const challengeId = typeof req.body?.challengeId === 'string' ? req.body.challengeId : '';
    const code = typeof req.body?.code === 'string' ? req.body.code : '';
    const verified = verifyAndConsumeOtp({ challengeId, purpose: 'register', code });
    if (!verified.ok || !verified.payload) {
      res.status(verified.status || 400).json({
        error: verified.error || 'Invalid verification code.',
        attemptsRemaining: verified.attemptsRemaining,
      });
      return;
    }

    const p = verified.payload;
    const isBootstrap = Boolean(p.isBootstrap && getAuthMeta().bootstrapRequired);
    const created = await createUser({
      username: String(p.username || ''),
      email: String(p.email || ''),
      displayName: String(p.displayName || p.username || ''),
      password: String(p.password || ''),
      role: isBootstrap ? 'admin' : 'user',
      emailVerified: true,
      onlyIfBootstrap: isBootstrap,
    });
    if (!created.user) {
      res.status(created.status || 400).json({ error: created.error || 'Account creation failed.' });
      return;
    }

    getUserSubscription(created.user.id);
    const rememberMe = Boolean(p.rememberMe);
    const { rawToken, maxAgeMs } = createSession(
      created.user.id,
      rememberMe,
      req.headers['user-agent'] || ''
    );
    touchLastLogin(created.user.id);
    setRememberCookie(res, rawToken, maxAgeMs, rememberMe);
    if (rememberMe) {
      const trusted = issueTrustedDeviceToken(created.user.id);
      res.cookie(TRUSTED_DEVICE_COOKIE_NAME, trusted.rawToken, {
        httpOnly: true,
        secure: true,
        sameSite: 'none',
        path: '/',
        maxAge: trusted.maxAgeMs,
      });
    }
    appendAuditLog('auth', 'info', created.user.id, `Registered & email-verified account @${created.user.username}`);
    res.status(201).json({ user: created.user, token: rawToken });
  });

  app.post('/api/auth/otp/login/verify', (req, res) => {
    const challengeId = typeof req.body?.challengeId === 'string' ? req.body.challengeId : '';
    const code = typeof req.body?.code === 'string' ? req.body.code : '';
    const verified = verifyAndConsumeOtp({ challengeId, purpose: 'login', code });
    if (!verified.ok || !verified.payload) {
      res.status(verified.status || 400).json({
        error: verified.error || 'Invalid verification code.',
        attemptsRemaining: verified.attemptsRemaining,
      });
      return;
    }
    const userId = String(verified.payload.userId || '');
    const rememberMe = Boolean(verified.payload.rememberMe);
    const stored = findUserById(userId);
    if (!stored || stored.suspended) {
      res.status(403).json({ error: stored?.suspended ? 'Account is suspended.' : 'Account unavailable.' });
      return;
    }
    const { rawToken, maxAgeMs } = createSession(
      stored.id,
      rememberMe,
      req.headers['user-agent'] || ''
    );
    touchLastLogin(stored.id);
    setRememberCookie(res, rawToken, maxAgeMs, rememberMe);
    if (rememberMe) {
      const trusted = issueTrustedDeviceToken(stored.id);
      res.cookie(TRUSTED_DEVICE_COOKIE_NAME, trusted.rawToken, {
        httpOnly: true,
        secure: true,
        sameSite: 'none',
        path: '/',
        maxAge: trusted.maxAgeMs,
      });
    }
    appendAuditLog('auth', 'info', stored.id, `Completed 2FA OTP login for @${stored.username}`);
    res.json({ user: toPublicUser(stored), token: rawToken });
  });

  app.post('/api/auth/otp/resend', async (req, res) => {
    const challengeId = typeof req.body?.challengeId === 'string' ? req.body.challengeId : '';
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const purpose = (req.body?.purpose || 'verify') as OtpPurpose;
    if (!['register', 'login', 'reset', 'verify'].includes(purpose) || !email) {
      res.status(400).json({ error: 'Valid email and verification purpose required.' });
      return;
    }
    const result = await issueAndSendOtp({
      email,
      purpose,
      existingChallengeId: challengeId || undefined,
    });
    if (!result.ok) {
      res.status(result.status || 400).json({
        error: result.error,
        code: result.code,
        cooldownSec: result.cooldownSec,
      });
      return;
    }
    res.json(result);
  });

  app.post('/api/auth/otp/reset/send', async (req, res) => {
    const identifier = typeof req.body?.identifier === 'string' ? req.body.identifier.trim() : '';
    if (!identifier) {
      res.status(400).json({ error: 'Enter your username or registered Gmail address.' });
      return;
    }
    const smtp = getSmtpConfigStatus();
    if (!smtp.configured) {
      res.status(503).json({
        code: 'SMTP_NOT_CONFIGURED',
        error:
          'Email verification is temporarily unavailable right now. Please try again later.',
      });
      return;
    }
    const user = findUserByIdentifier(identifier);
    if (!user) {
      res.json({
        ok: true,
        message: 'If an account matches, a 6-digit reset code has been emailed.',
      });
      return;
    }
    const result = await issueAndSendOtp({
      email: user.email,
      purpose: 'reset',
      payload: { userId: user.id },
    });
    if (!result.ok) {
      res.status(result.status || 400).json({ error: result.error, code: result.code });
      return;
    }
    appendAuditLog('otp', 'info', user.id, `Sent password reset OTP to ${user.email}`);
    res.json({ ...result, emailHint: user.email.replace(/(.{2}).*(@.*)/, '$1***$2') });
  });

  app.post('/api/auth/otp/reset/verify', async (req, res) => {
    const challengeId = typeof req.body?.challengeId === 'string' ? req.body.challengeId : '';
    const code = typeof req.body?.code === 'string' ? req.body.code : '';
    const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';
    if (newPassword.length < 8) {
      res.status(400).json({ error: 'New password must be at least 8 characters.' });
      return;
    }
    const verified = verifyAndConsumeOtp({ challengeId, purpose: 'reset', code });
    if (!verified.ok || !verified.payload) {
      res.status(verified.status || 400).json({
        error: verified.error || 'Invalid verification code.',
        attemptsRemaining: verified.attemptsRemaining,
      });
      return;
    }
    const userId = String(verified.payload.userId || '');
    const changed = await changeUserPassword(userId, newPassword);
    if (changed.error) {
      res.status(400).json({ error: changed.error });
      return;
    }
    revokeUserSessions(userId);
    appendAuditLog('auth', 'info', userId, 'Password reset completed via Gmail OTP');
    res.json({ ok: true });
  });

  // One-click "Give Access & Reset Password" email button endpoints (Gmail API Bearer or SMTP)
  app.post('/api/auth/reset-link/send', async (req, res) => {
    const identifier = typeof req.body?.identifier === 'string' ? req.body.identifier.trim() : '';
    if (!identifier) {
      res.status(400).json({ error: 'Enter your username or Gmail address.' });
      return;
    }

    const authHeader = req.headers.authorization;
    const gmailBearer =
      typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
        ? authHeader.slice(7).trim()
        : '';
    const smtpConfigured = getSmtpConfigStatus().configured;

    if (!gmailBearer && !smtpConfigured) {
      res.status(401).json({
        code: 'GMAIL_CONNECT_REQUIRED',
        error: 'Sign in with Google to send the access email to your Gmail address.',
      });
      return;
    }

    const user = findUserByIdentifier(identifier);
    if (!user) {
      res.json({
        ok: true,
        message: 'If an account matches, an email with a "Give Access & Reset Password" button has been sent.',
      });
      return;
    }

    const { rawToken, expiresAt } = createResetAccessLinkToken(user.id, user.email);
    const baseUrl = getAppBaseUrl(req);
    const resetUrl = `${baseUrl}/?reset_access=${encodeURIComponent(rawToken)}`;
    const content = buildAccessResetEmailContent({
      displayName: user.displayName || user.username,
      resetUrl,
    });

    const senderEmailRaw =
      typeof req.body?.senderEmail === 'string' ? req.body.senderEmail.trim() : '';
    const senderEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(senderEmailRaw)
      ? senderEmailRaw
      : undefined;

    if (gmailBearer) {
      const sent = await sendEmailViaGmailBearer({
        accessToken: gmailBearer,
        fromEmail: senderEmail,
        to: user.email,
        subject: content.subject,
        text: content.text,
        html: content.html,
      });
      if (!sent.ok) {
        res.status(sent.status || 502).json({
          code: sent.status === 401 ? 'GMAIL_TOKEN_EXPIRED' : 'EMAIL_SEND_FAILED',
          error: sent.error || "We couldn't send the email right now. Please try again.",
        });
        return;
      }
      appendAuditLog('auth', 'info', user.id, `Sent Gmail access-reset button email to ${user.email}`);
      res.json({
        ok: true,
        via: 'gmail',
        expiresAt,
        emailHint: user.email.replace(/(.{2}).*(@.*)/, '$1***$2'),
        message: `Email sent to ${user.email.replace(/(.{2}).*(@.*)/, '$1***$2')}. Click the "Give Access & Reset Password" button in your inbox.`,
      });
      return;
    }

    const smtpSent = await sendEmailViaSmtpFallback({
      to: user.email,
      subject: content.subject,
      text: content.text,
      html: content.html,
    });
    if (!smtpSent.ok) {
      res.status(502).json({
        error: smtpSent.error || "We couldn't send the email right now. Please try again.",
      });
      return;
    }
    appendAuditLog('auth', 'info', user.id, `Sent SMTP access-reset button email to ${user.email}`);
    res.json({
      ok: true,
      via: 'smtp',
      expiresAt,
      emailHint: user.email.replace(/(.{2}).*(@.*)/, '$1***$2'),
      message: `Email sent to ${user.email.replace(/(.{2}).*(@.*)/, '$1***$2')}. Click the "Give Access & Reset Password" button in your inbox.`,
    });
  });

  app.get('/api/auth/reset-link/validate', (req, res) => {
    const rawToken = typeof req.query.token === 'string' ? req.query.token : '';
    const entry = peekResetAccessLink(rawToken);
    if (!entry) {
      res.status(400).json({
        valid: false,
        error: 'This access link is invalid or has expired. Request a new email from Forgot Password.',
      });
      return;
    }
    const stored = findUserById(entry.userId);
    if (!stored || stored.suspended) {
      res.status(403).json({ valid: false, error: 'Account is unavailable.' });
      return;
    }
    res.json({
      valid: true,
      username: stored.username,
      emailHint: stored.email.replace(/(.{2}).*(@.*)/, '$1***$2'),
      expiresAt: new Date(entry.expiresAt).toISOString(),
    });
  });

  app.post('/api/auth/reset-link/complete', async (req, res) => {
    const rawToken = typeof req.body?.token === 'string' ? req.body.token : '';
    const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';
    const rememberMe = Boolean(req.body?.rememberMe);
    if (newPassword.length < 8 || newPassword.length > 128) {
      res.status(400).json({ error: 'New password must be between 8 and 128 characters.' });
      return;
    }
    const entry = consumeResetAccessLink(rawToken);
    if (!entry) {
      res.status(400).json({
        error: 'This access link is invalid or has expired. Request a new email from Forgot Password.',
      });
      return;
    }
    const changed = await changeUserPassword(entry.userId, newPassword);
    if (changed.error) {
      res.status(400).json({ error: changed.error });
      return;
    }
    revokeUserSessions(entry.userId);
    const stored = findUserById(entry.userId);
    if (!stored || stored.suspended) {
      res.status(403).json({ error: 'Account unavailable.' });
      return;
    }
    const { rawToken: sessionToken, maxAgeMs } = createSession(
      stored.id,
      rememberMe,
      req.headers['user-agent'] || ''
    );
    touchLastLogin(stored.id);
    setRememberCookie(res, sessionToken, maxAgeMs, rememberMe);
    if (rememberMe) {
      const trusted = issueTrustedDeviceToken(stored.id);
      res.cookie(TRUSTED_DEVICE_COOKIE_NAME, trusted.rawToken, {
        httpOnly: true,
        secure: true,
        sameSite: 'none',
        path: '/',
        maxAge: trusted.maxAgeMs,
      });
    }
    appendAuditLog('auth', 'info', stored.id, `Reset password & granted access via Gmail button for @${stored.username}`);
    res.json({ user: toPublicUser(stored), token: sessionToken, rememberMe });
  });

  // ==========================================================
  // 2. USER PROFILE & AVATAR UPLOAD ROUTES
  // ==========================================================
  app.get('/api/profile', requireAuth, (req: AuthedReq, res) => {
    const user = req.authUser!;
    const { plan, subscription } = getEffectiveEntitlements(user.id, user.role);
    res.json({
      user,
      subscription,
      effectivePlan: plan,
      smtpConfigured: getSmtpConfigStatus().configured,
    });
  });

  app.patch('/api/profile', requireAuth, (req: AuthedReq, res) => {
    const user = req.authUser!;
    const { plan } = getEffectiveEntitlements(user.id, user.role);
    const themeAccent = typeof req.body?.themeAccent === 'string'
      ? (req.body.themeAccent as ProfileThemeAccent)
      : undefined;

    if (themeAccent && themeAccent !== 'blue' && !plan.entitlements.profileThemes) {
      sendUpgradeRequired(
        res,
        'STANDARD',
        'Custom Profile Themes',
        'Custom profile themes require the STANDARD plan (NPR 200/mo) or higher.'
      );
      return;
    }

    const requestedLoginOtp =
      typeof req.body?.loginOtpEnabled === 'boolean' ? req.body.loginOtpEnabled : undefined;
    if (requestedLoginOtp === true && !getSmtpConfigStatus().configured) {
      res.status(503).json({
        error: 'Email verification is temporarily unavailable, so login OTP cannot be enabled right now.',
      });
      return;
    }

    const updated = updateUserProfile(user.id, {
      displayName: typeof req.body?.displayName === 'string' ? req.body.displayName : undefined,
      bio: typeof req.body?.bio === 'string' ? req.body.bio : undefined,
      emoji: typeof req.body?.emoji === 'string' ? req.body.emoji : undefined,
      themeAccent,
      loginOtpEnabled: requestedLoginOtp,
    });
    if (updated.error || !updated.user) {
      res.status(400).json({ error: updated.error || 'Could not update profile.' });
      return;
    }
    res.json({ user: updated.user });
  });

  app.post('/api/profile/verify-email/send', requireAuth, async (req: AuthedReq, res) => {
    const user = req.authUser!;
    if (user.emailVerified) {
      res.json({ ok: true, alreadyVerified: true });
      return;
    }
    const result = await issueAndSendOtp({
      email: user.email,
      purpose: 'verify',
      payload: { userId: user.id },
    });
    if (!result.ok) {
      res.status(result.status || 400).json({ error: result.error, code: result.code, cooldownSec: result.cooldownSec });
      return;
    }
    res.json(result);
  });

  app.post('/api/profile/verify-email/confirm', requireAuth, (req: AuthedReq, res) => {
    const user = req.authUser!;
    const challengeId = typeof req.body?.challengeId === 'string' ? req.body.challengeId : '';
    const code = typeof req.body?.code === 'string' ? req.body.code : '';
    const verified = verifyAndConsumeOtp({ challengeId, purpose: 'verify', code });
    if (!verified.ok) {
      res.status(verified.status || 400).json({
        error: verified.error || 'Verification failed.',
        attemptsRemaining: verified.attemptsRemaining,
      });
      return;
    }
    const updated = setUserEmailVerified(user.id, true);
    appendAuditLog('otp', 'info', user.id, `Verified email address ${user.email}`);
    res.json({ ok: true, user: updated.user });
  });

  app.post('/api/profile/avatar', requireAuth, (req: AuthedReq, res) => {
    avatarUpload.single('avatar')(req, res, (err) => {
      if (err) {
        res.status(400).json({ error: err.message || 'Invalid image upload.' });
        return;
      }
      if (!req.file) {
        res.status(400).json({ error: 'Select an image file to upload.' });
        return;
      }
      fs.mkdirSync(AVATAR_DIR, { recursive: true });
      const fileName = `${crypto.randomUUID()}.${extForMime(req.file.mimetype)}`;
      const targetPath = path.resolve(AVATAR_DIR, fileName);
      if (!targetPath.startsWith(AVATAR_DIR + path.sep)) {
        res.status(400).json({ error: 'Invalid upload destination.' });
        return;
      }
      fs.writeFileSync(targetPath, req.file.buffer);
      const updated = setUserAvatar(req.authUser!.id, fileName);
      if (updated.previousFile && AVATAR_FILE_REGEX.test(updated.previousFile)) {
        const oldPath = path.resolve(AVATAR_DIR, updated.previousFile);
        if (oldPath.startsWith(AVATAR_DIR + path.sep) && fs.existsSync(oldPath)) {
          fs.unlinkSync(oldPath);
        }
      }
      res.json({ user: updated.user });
    });
  });

  app.delete('/api/profile/avatar', requireAuth, (req: AuthedReq, res) => {
    const updated = setUserAvatar(req.authUser!.id, null);
    if (updated.previousFile && AVATAR_FILE_REGEX.test(updated.previousFile)) {
      const oldPath = path.resolve(AVATAR_DIR, updated.previousFile);
      if (oldPath.startsWith(AVATAR_DIR + path.sep) && fs.existsSync(oldPath)) {
        fs.unlinkSync(oldPath);
      }
    }
    res.json({ user: updated.user });
  });

  app.get('/api/profile/avatar/:filename', (req, res) => {
    const name = String(req.params.filename || '');
    if (!AVATAR_FILE_REGEX.test(name)) {
      res.status(404).end();
      return;
    }
    const targetPath = path.resolve(AVATAR_DIR, name);
    if (!targetPath.startsWith(AVATAR_DIR + path.sep) || !fs.existsSync(targetPath)) {
      res.status(404).end();
      return;
    }
    const ext = path.extname(name).toLowerCase();
    const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
    res.setHeader('Content-Type', mime);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=3600');
    fs.createReadStream(targetPath).pipe(res);
  });

  app.post('/api/profile/logout-all', requireAuth, (req: AuthedReq, res) => {
    const revoked = revokeUserSessions(req.authUser!.id);
    res.clearCookie('em_auth_remember', { httpOnly: true, secure: true, sameSite: 'none', path: '/' });
    appendAuditLog('auth', 'info', req.authUser!.id, `Signed out of all devices (${revoked} session(s))`);
    res.json({ ok: true, revoked });
  });

  // ==========================================================
  // 3. BYPASS CHARGING MODE (Honest Hardware & OEM Detection)
  // ==========================================================
  app.get('/api/adb/bypass-charging/status', requireAuth, async (req, res) => {
    const serial = typeof req.query.serial === 'string' ? req.query.serial.trim() : '';
    try {
      await execFileAsync('adb', ['version'], { timeout: 3000 });
    } catch {
      res.json({
        adbAvailable: false,
        connected: false,
        compatibility: 'no-device',
        directControlSupported: false,
        bypassActive: null,
        manufacturer: null,
        model: null,
        batteryLevel: null,
        batteryTempC: null,
        usbPowered: null,
        chargingStatus: null,
        summary: 'ADB is not available on this host runtime. Connect via the Windows Desktop companion with USB Debugging enabled to inspect bypass charging compatibility.',
        manualInstructions: [
          'Infinix GT 20 Pro / XOS 14+: Launch your game, swipe from the edge to open Game Assistant (XArena), and enable Bypass Charging.',
          'You can also visit Settings → Special Function → XArena / Game Mode to manage protected gaming power settings.',
          'Ordinary non-root ADB commands cannot toggle Infinix XOS proprietary bypass charging directly.',
        ],
      });
      return;
    }

    if (!serial || !SERIAL_REGEX.test(serial)) {
      res.json({
        adbAvailable: true,
        connected: false,
        compatibility: 'no-device',
        directControlSupported: false,
        bypassActive: null,
        manufacturer: null,
        model: null,
        batteryLevel: null,
        batteryTempC: null,
        usbPowered: null,
        chargingStatus: null,
        summary: 'No authorized USB Android device selected. Plug in your phone via USB with USB Debugging enabled.',
        manualInstructions: [
          'Connect your Android phone over USB and authorize this PC on the device screen.',
          'Once detected, Exclusive Mirror Pro will probe manufacturer, model, battery telemetry, and bypass charging compatibility.',
        ],
      });
      return;
    }

    try {
      const [mfgRes, modelRes, batRes, rootCheck] = await Promise.all([
        execFileAsync('adb', ['-s', serial, 'shell', 'getprop', 'ro.product.manufacturer'], { timeout: 4000 }),
        execFileAsync('adb', ['-s', serial, 'shell', 'getprop', 'ro.product.model'], { timeout: 4000 }),
        execFileAsync('adb', ['-s', serial, 'shell', 'dumpsys', 'battery'], { timeout: 4000 }),
        execFileAsync('adb', ['-s', serial, 'shell', 'su', '-c', 'id'], { timeout: 3000 }).catch(() => ({ stdout: '' })),
      ]);

      const manufacturer = mfgRes.stdout.trim() || 'Unknown';
      const model = modelRes.stdout.trim() || 'Android Device';
      const batText = batRes.stdout || '';
      const levelMatch = batText.match(/level:\s*(\d+)/i);
      const tempMatch = batText.match(/temperature:\s*(\d+)/i);
      const usbMatch = batText.match(/USB powered:\s*(true|false)/i);
      const statusMatch = batText.match(/status:\s*(\d+)/i);

      const isInfinix = /infinix|transsion|tecno/i.test(`${manufacturer} ${model}`);
      const isSamsung = /samsung/i.test(manufacturer);
      const isRooted = /uid=0\(root\)/i.test(rootCheck.stdout || '');

      let summary = `Connected to ${manufacturer} ${model}. Standard non-root ADB does not expose a universal hardware bypass charging toggle on this device.`;
      let compatibility: 'supported' | 'native-manual' | 'unsupported' = 'unsupported';
      let manualInstructions: string[] = [
        'Check your device manufacturer Game Mode / Battery Protection menu for Bypass Charging or Pause USB Power Delivery.',
        'Direct software toggling over ADB requires an official vendor API or root access with a compatible kernel power controller.',
      ];

      if (isInfinix) {
        compatibility = 'native-manual';
        summary = `${manufacturer} ${model} supports native XOS Bypass Charging inside Game Assistant (XArena), but Infinix firmware locks out direct non-root ADB toggling.`;
        manualInstructions = [
          '1. Keep your phone connected to USB with USB Debugging and Exclusive Mirror running.',
          '2. Launch a game or open XArena / Game Mode on your Infinix GT 20 Pro.',
          '3. Swipe inward from the side edge to open the Game Assistant sidebar.',
          '4. Tap Bypass Charging (or Intelligent Charging Protection) to route USB power directly to the system board.',
          '5. Note: On newer XOS builds, bypass charging may activate automatically under heavy gaming load or above your configured battery threshold.',
        ];
      } else if (isSamsung) {
        compatibility = 'native-manual';
        summary = `${manufacturer} ${model} manages "Pause USB Power Delivery" inside Samsung Gaming Hub / Game Booster (USB-PD PPS charger required).`;
        manualInstructions = [
          'Open Game Booster inside Samsung Gaming Hub while a game is running and enable Pause USB Power Delivery.',
          'A compatible USB-PD PPS charger (25W+) is required for Samsung hardware bypass.',
        ];
      } else if (isRooted) {
        compatibility = 'supported';
        summary = `Root access detected on ${manufacturer} ${model}. Hardware sysfs control availability depends on your kernel power supply driver.`;
      }

      res.json({
        adbAvailable: true,
        connected: true,
        serial,
        compatibility,
        directControlSupported: false,
        bypassActive: null,
        manufacturer,
        model,
        batteryLevel: levelMatch ? Number(levelMatch[1]) : null,
        batteryTempC: tempMatch ? Math.round((Number(tempMatch[1]) / 10) * 10) / 10 : null,
        usbPowered: usbMatch ? usbMatch[1].toLowerCase() === 'true' : null,
        chargingStatus: statusMatch ? Number(statusMatch[1]) : null,
        summary,
        manualInstructions,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to probe device battery telemetry.' });
    }
  });

  app.post('/api/adb/bypass-charging/toggle', requireAuth, async (req, res) => {
    const enabled = Boolean(req.body?.enabled);
    appendAuditLog('device', 'info', (req as AuthedReq).authUser?.id || null, `Requested bypass charging toggle (${enabled ? 'ON' : 'OFF'})`);
    res.status(422).json({
      ok: false,
      directControlSupported: false,
      error:
        'Direct hardware Bypass Charging toggling is restricted by Android OEM firmware (including Infinix GT 20 Pro XOS). Use the device Game Assistant (XArena) sidebar toggle while keeping USB Debugging and mirroring active.',
    });
  });

  // ==========================================================
  // 4. SUBSCRIPTION ROLES & ENTITLEMENTS (BASIC/STANDARD/PRO/PRO_MAX)
  // ==========================================================
  app.get('/api/subscriptions/plans', (_req, res) => {
    res.json({ plans: listPlans(), currency: 'NPR' });
  });

  app.get('/api/subscriptions/me', requireAuth, (req: AuthedReq, res) => {
    const user = req.authUser!;
    const { plan, subscription } = getEffectiveEntitlements(user.id, user.role);
    const payments = listPaymentsForUser(user.id);
    res.json({
      subscription,
      effectivePlan: plan,
      plans: listPlans(),
      payments,
      esewa: getEsewaGatewayStatus(),
      paymentMethods: getPaymentMethods(),
    });
  });

  app.post('/api/subscriptions/validate-promo', requireAuth, (req, res) => {
    const planId = normalizePlanId(req.body?.planId || 'STANDARD');
    const code = typeof req.body?.code === 'string' ? req.body.code : '';
    const plan = getPlanById(planId);
    const evalRes = evaluatePromoDiscount(code, plan.priceNpr);
    if (!evalRes.valid) {
      res.status(400).json({ error: evalRes.error });
      return;
    }
    res.json({
      valid: true,
      code: evalRes.code,
      subtotalNpr: plan.priceNpr,
      discountNpr: evalRes.discountNpr,
      totalNpr: Math.max(0, plan.priceNpr - evalRes.discountNpr),
    });
  });

  app.post('/api/subscriptions/downgrade', requireAuth, (req: AuthedReq, res) => {
    const user = req.authUser!;
    const targetPlan = normalizePlanId(req.body?.planId || 'BASIC');
    if (targetPlan !== 'BASIC') {
      res.status(403).json({
        error:
          'Customers cannot directly assign paid subscription roles. Complete verified eSewa QR payment to upgrade.',
      });
      return;
    }
    const sub = activateSubscription(user.id, 'BASIC', 'Downgraded to BASIC role by user.', {
      paymentStatus: 'none',
    });
    appendAuditLog('subscription', 'info', user.id, `Downgraded @${user.username} to BASIC role`);
    res.json({ subscription: sub, effectivePlan: getEffectiveEntitlements(user.id, user.role).plan });
  });

  app.post('/api/subscriptions/cancel-renewal', requireAuth, (req: AuthedReq, res) => {
    const user = req.authUser!;
    const sub = cancelSubscriptionRenewal(user.id);
    appendAuditLog('subscription', 'info', user.id, `Cancelled renewal for @${user.username}`);
    res.json({ subscription: sub });
  });

  // ==========================================================
  // 5. QR PAYMENTS (eSewa, Khalti, Prime Bank) & VERIFICATION
  // ==========================================================
  app.get('/api/payments/providers', requireAuth, (_req, res) => {
    res.json({
      esewa: getEsewaGatewayStatus(),
      paymentMethods: getPaymentMethods(),
      currency: 'NPR',
    });
  });

  const buildSignedEsewaForm = (
    payment: ReturnType<typeof getPaymentById>,
    esewa: ReturnType<typeof getEsewaGatewayStatus>,
    baseUrl: string
  ): { formUrl: string; fields: Record<string, string> } | null => {
    if (!payment || payment.provider !== 'esewa' || !esewa.apiConfigured) return null;
    if (payment.totalNpr <= 0 || (payment.status !== 'pending' && payment.status !== 'processing')) {
      return null;
    }
    const creds = getEsewaServerCredentials();
    if (!creds.productCode || !creds.secretKey) return null;
    const signature = signEsewaPayload(
      payment.totalNpr,
      payment.externalRef,
      creds.productCode,
      creds.secretKey
    );
    return {
      formUrl: esewa.formUrl,
      fields: {
        amount: String(payment.totalNpr),
        tax_amount: '0',
        total_amount: String(payment.totalNpr),
        transaction_uuid: payment.externalRef,
        product_code: creds.productCode,
        product_service_charge: '0',
        product_delivery_charge: '0',
        success_url: `${baseUrl}/?payment=esewa_return`,
        failure_url: `${baseUrl}/?payment=esewa_failed&order=${encodeURIComponent(payment.externalRef)}`,
        signed_field_names: 'total_amount,transaction_uuid,product_code',
        signature,
      },
    };
  };

  app.get('/api/payments/esewa/order/:id', requireAuth, (req: AuthedReq, res) => {
    const user = req.authUser!;
    const payment = getPaymentById(String(req.params.id));
    if (!payment || (payment.userId !== user.id && user.role !== 'admin')) {
      res.status(404).json({ error: 'Payment order not found.' });
      return;
    }
    const esewa = getEsewaGatewayStatus();
    const baseUrl = getAppBaseUrl(req);
    res.json({
      payment,
      plan: getPlanById(payment.planId),
      esewa,
      paymentMethods: getPaymentMethods(),
      esewaForm: buildSignedEsewaForm(payment, esewa, baseUrl),
    });
  });

  app.post('/api/payments/initiate', requireAuth, async (req: AuthedReq, res) => {
    const user = req.authUser!;
    const planId = normalizePlanId(req.body?.planId);
    const providerRaw = String(req.body?.provider || 'esewa').trim().toLowerCase();
    const promoRaw = typeof req.body?.promoCode === 'string' ? req.body.promoCode : '';

    if (providerRaw !== 'esewa') {
      res.status(400).json({
        error: 'Only eSewa QR is accepted.',
      });
      return;
    }
    const provider = normalizePaymentProvider('esewa');

    if (!['STANDARD', 'PRO', 'PRO_MAX'].includes(planId)) {
      res.status(400).json({ error: 'Select a paid plan (STANDARD, PRO, or PRO MAX).' });
      return;
    }

    const plan = getPlanById(planId);
    if (!plan.active) {
      res.status(400).json({ error: `${plan.name} plan is currently unavailable.` });
      return;
    }

    const promo = evaluatePromoDiscount(promoRaw, plan.priceNpr);
    if (!promo.valid) {
      res.status(400).json({ error: promo.error });
      return;
    }

    const esewa = getEsewaGatewayStatus();
    const { payment, reused } = getOrCreateEsewaOrder({
      userId: user.id,
      planId,
      provider,
      subtotalNpr: plan.priceNpr,
      discountNpr: promo.discountNpr,
      promoCode: promo.code,
      apiConfigured: esewa.apiConfigured,
    });

    // Authoritative 100% promo redemption (server-validated code only)
    if (payment.totalNpr === 0 && promo.code) {
      const done = finalizeEsewaPayment(payment.id, 'successful', {
        providerTxnId: `PROMO-${payment.externalRef}`,
        note: `100% discount redeemed via promo code ${promo.code}.`,
      });
      appendAuditLog('payment', 'info', user.id, `Redeemed 100% promo ${promo.code} for ${plan.name}`);
      res.json({
        mode: 'instant-promo',
        payment: done.payment,
        subscription: done.subscription,
      });
      return;
    }

    const baseUrl = getAppBaseUrl(req);
    const esewaForm = buildSignedEsewaForm(payment, esewa, baseUrl);

    appendAuditLog(
      'payment',
      'info',
      user.id,
      `${reused ? 'Reused' : 'Created'} ${getPaymentMethodLabel(provider)} order ${payment.invoiceNumber} (${plan.name}, NPR ${payment.totalNpr})`
    );

    res.json({
      mode: provider === 'esewa' && esewa.apiConfigured ? 'esewa_api' : 'static_qr',
      reused,
      payment,
      plan,
      esewa,
      paymentMethods: getPaymentMethods(),
      esewaForm,
    });
  });

  app.post('/api/payments/esewa/verify', requireAuth, async (req: AuthedReq, res) => {
    const user = req.authUser!;
    const rawData = typeof req.body?.data === 'string' ? req.body.data : '';
    const creds = getEsewaServerCredentials();
    let decodedCallback: Record<string, unknown> | null = null;
    let transactionUuid =
      typeof req.body?.transactionUuid === 'string'
        ? req.body.transactionUuid.trim()
        : typeof req.body?.orderRef === 'string'
          ? req.body.orderRef.trim()
          : '';

    if (rawData) {
      try {
        decodedCallback = JSON.parse(Buffer.from(rawData, 'base64').toString('utf8')) as Record<
          string,
          unknown
        >;
        if (!decodedCallback || typeof decodedCallback !== 'object') {
          res.status(400).json({ error: 'Malformed eSewa callback payload.' });
          return;
        }
        if (decodedCallback.transaction_uuid) {
          transactionUuid = String(decodedCallback.transaction_uuid).trim();
        }
      } catch {
        res.status(400).json({ error: 'Malformed eSewa callback payload.' });
        return;
      }
    }

    if (!transactionUuid) {
      res.status(400).json({ error: 'Order reference (transactionUuid) is required.' });
      return;
    }

    const payment = getPaymentByRef(transactionUuid);
    if (!payment || (payment.userId !== user.id && user.role !== 'admin')) {
      res.status(404).json({ error: 'Matching eSewa payment order not found for this account.' });
      return;
    }

    if (decodedCallback) {
      if (!creds.secretKey || !verifyEsewaCallbackSignature(decodedCallback, creds.secretKey)) {
        appendVerificationLog({
          paymentId: payment.id,
          orderRef: payment.externalRef,
          userId: user.id,
          event: 'verify_failed',
          status: 'error',
          message: `Rejected forged or tampered eSewa callback signature for ${payment.invoiceNumber}.`,
          details: { hasSignature: Boolean(decodedCallback.signature) },
        });
        res.status(400).json({
          verified: false,
          error: 'Invalid eSewa callback signature. Payment was NOT activated.',
        });
        return;
      }

      if (
        decodedCallback.product_code &&
        String(decodedCallback.product_code).trim() !== creds.productCode
      ) {
        appendVerificationLog({
          paymentId: payment.id,
          orderRef: payment.externalRef,
          userId: user.id,
          event: 'verify_failed',
          status: 'error',
          message: `Rejected eSewa callback product_code mismatch on ${payment.invoiceNumber}.`,
          details: { productCode: decodedCallback.product_code },
        });
        res.status(400).json({
          verified: false,
          error: 'eSewa callback merchant product code mismatch.',
        });
        return;
      }

      if (
        decodedCallback.status &&
        String(decodedCallback.status).trim().toUpperCase() !== 'COMPLETE'
      ) {
        res.status(400).json({
          verified: false,
          error: `eSewa callback reported status "${String(decodedCallback.status)}".`,
        });
        return;
      }

      if (decodedCallback.total_amount !== undefined) {
        const cbAmount = Math.round(
          Number(String(decodedCallback.total_amount).replace(/,/g, ''))
        );
        if (!Number.isFinite(cbAmount) || cbAmount !== payment.totalNpr) {
          appendVerificationLog({
            paymentId: payment.id,
            orderRef: payment.externalRef,
            userId: user.id,
            event: 'amount_mismatch',
            status: 'error',
            message: `Callback amount mismatch on ${payment.invoiceNumber}: expected NPR ${payment.totalNpr}, got NPR ${cbAmount}.`,
            details: decodedCallback,
          });
          res.status(400).json({
            verified: false,
            error: `Payment amount mismatch (expected NPR ${payment.totalNpr}, received NPR ${cbAmount}).`,
          });
          return;
        }
      }
    }

    if (payment.status === 'successful') {
      res.json({
        verified: true,
        alreadyVerified: true,
        payment,
        subscription: getUserSubscription(payment.userId),
      });
      return;
    }

    if (payment.status === 'expired' || new Date(payment.expiresAt).getTime() <= Date.now()) {
      const exp = finalizeEsewaPayment(payment.id, 'expired', {
        note: 'Order expired before eSewa confirmation completed.',
      });
      res.status(400).json({
        verified: false,
        status: 'expired',
        error: 'This payment order has expired. Start a new eSewa QR checkout.',
        payment: exp.payment,
      });
      return;
    }

    const esewa = getEsewaGatewayStatus();
    if (payment.provider !== 'esewa' || !esewa.apiConfigured) {
      appendVerificationLog({
        paymentId: payment.id,
        orderRef: payment.externalRef,
        userId: user.id,
        event: 'verify_requested',
        status: 'info',
        message: `Checked ${getPaymentMethodLabel(payment.provider)} order ${payment.invoiceNumber}: awaiting confirmation.`,
        details: { provider: payment.provider },
      });
      res.status(200).json({
        code: 'PENDING_VERIFICATION',
        verified: false,
        status: 'pending',
        payment,
        message: 'Pending verification. Save your transaction reference below so the admin can confirm it.',
      });
      return;
    }

    // Move order into processing while querying authoritative eSewa Status Check API
    setPaymentStatus(payment.id, 'processing', 'verifying', 'Querying eSewa Status Check API...');
    appendVerificationLog({
      paymentId: payment.id,
      orderRef: payment.externalRef,
      userId: user.id,
      event: 'verify_requested',
      status: 'info',
      message: `Verifying order ${payment.invoiceNumber} (NPR ${payment.totalNpr}) with eSewa Status Check API.`,
      details: { env: esewa.env },
    });

    const statusUrl = new URL(esewa.statusUrl);
    statusUrl.searchParams.set('product_code', creds.productCode);
    statusUrl.searchParams.set('total_amount', String(payment.totalNpr));
    statusUrl.searchParams.set('transaction_uuid', payment.externalRef);

    try {
      const checkRes = await fetch(statusUrl.toString());
      if (!checkRes.ok) {
        setPaymentStatus(
          payment.id,
          'pending',
          'awaiting_payment',
          `eSewa Status Check API returned HTTP ${checkRes.status}.`
        );
        res.status(502).json({
          verified: false,
          error: `eSewa verification endpoint returned HTTP ${checkRes.status}. Please retry shortly.`,
        });
        return;
      }
      const checkData = (await checkRes.json()) as {
        status?: string;
        total_amount?: string | number;
        transaction_code?: string;
        transaction_uuid?: string;
        product_code?: string;
      };
      const verifiedAmount = Math.round(Number(String(checkData.total_amount || 0).replace(/,/g, '')));
      const statusUpper = String(checkData.status || '').toUpperCase();
      const uuidMatches =
        !checkData.transaction_uuid ||
        String(checkData.transaction_uuid).trim() === payment.externalRef;
      const productMatches =
        !checkData.product_code ||
        String(checkData.product_code).trim() === creds.productCode;

      if (statusUpper === 'COMPLETE' && uuidMatches && productMatches) {
        if (verifiedAmount !== payment.totalNpr) {
          appendVerificationLog({
            paymentId: payment.id,
            orderRef: payment.externalRef,
            userId: user.id,
            event: 'amount_mismatch',
            status: 'error',
            message: `Amount mismatch on ${payment.invoiceNumber}: expected NPR ${payment.totalNpr}, eSewa reported NPR ${verifiedAmount}.`,
            details: checkData as Record<string, unknown>,
          });
          const failed = finalizeEsewaPayment(payment.id, 'failed', {
            providerTxnId: checkData.transaction_code || null,
            note: `Amount mismatch: expected NPR ${payment.totalNpr}, received NPR ${verifiedAmount}.`,
            snapshot: checkData as Record<string, unknown>,
          });
          res.status(400).json({
            verified: false,
            error: `Payment amount mismatch (expected NPR ${payment.totalNpr}, received NPR ${verifiedAmount}). Subscription was NOT activated.`,
            payment: failed.payment,
          });
          return;
        }

        const done = finalizeEsewaPayment(payment.id, 'successful', {
          providerTxnId:
            checkData.transaction_code ||
            (typeof decodedCallback?.transaction_code === 'string'
              ? decodedCallback.transaction_code
              : null) ||
            payment.externalRef,
          note: 'Authoritatively verified server-to-server via eSewa Status Check API.',
          snapshot: checkData as Record<string, unknown>,
        });
        if (done.duplicate) {
          res.status(409).json({
            verified: false,
            error: done.error || 'Duplicate eSewa transaction ID detected.',
          });
          return;
        }
        appendAuditLog(
          'payment',
          'info',
          user.id,
          `Auto-verified eSewa payment ${payment.invoiceNumber} and activated ${payment.planId}`
        );
        res.json({
          verified: true,
          payment: done.payment,
          subscription: done.subscription,
          effectivePlan: getEffectiveEntitlements(payment.userId, user.role).plan,
        });
      } else if (!uuidMatches || !productMatches) {
        const failed = finalizeEsewaPayment(payment.id, 'failed', {
          note: 'Order ID or product code mismatch from eSewa verification response.',
          snapshot: checkData as Record<string, unknown>,
        });
        res.status(400).json({
          verified: false,
          status: 'failed',
          error: 'eSewa order identity mismatch detected. Subscription was NOT activated.',
          payment: failed.payment,
        });
      } else if (statusUpper === 'PENDING' || statusUpper === 'AMBIGUOUS') {
        const current = setPaymentStatus(
          payment.id,
          'processing',
          'verifying',
          `eSewa reports transaction status: ${statusUpper}. Retry verification shortly.`
        );
        res.json({
          verified: false,
          status: 'processing',
          payment: current,
          message: `eSewa reports status "${statusUpper}". Please complete payment and check again.`,
        });
      } else {
        const failed = finalizeEsewaPayment(payment.id, 'failed', {
          note: `eSewa verification returned status: ${statusUpper || 'UNKNOWN'}`,
          snapshot: checkData as Record<string, unknown>,
        });
        appendAuditLog(
          'payment',
          'warning',
          user.id,
          `eSewa order ${payment.invoiceNumber} failed verification (${statusUpper || 'UNKNOWN'})`
        );
        res.status(400).json({
          verified: false,
          status: 'failed',
          error: `eSewa could not confirm this payment (status: ${statusUpper || 'UNKNOWN'}).`,
          payment: failed.payment,
        });
      }
    } catch (err) {
      setPaymentStatus(
        payment.id,
        'pending',
        'awaiting_payment',
        'Temporary network error contacting eSewa Status Check API.'
      );
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to reach eSewa verification API.',
      });
    }
  });

  app.post('/api/payments/esewa/mark-failed', requireAuth, (req: AuthedReq, res) => {
    const user = req.authUser!;
    const ref = typeof req.body?.orderRef === 'string' ? req.body.orderRef.trim() : '';
    const payment = getPaymentByRef(ref);
    if (!payment || payment.userId !== user.id) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }
    if (payment.status === 'successful') {
      res.status(409).json({ error: 'Completed orders cannot be marked failed.' });
      return;
    }
    const out = finalizeEsewaPayment(payment.id, 'failed', {
      note: 'Payment was cancelled or failed on eSewa checkout.',
    });
    res.json({ ok: true, payment: out.payment });
  });

  // Unified automatic payment detection endpoint polled by the client every 5s.
  // Authoritatively verifies eSewa ePay v2 / Khalti ePayment v2 when merchant API keys are configured,
  // or reports instant status changes when an administrator confirms a static QR order.
  app.post('/api/payments/auto-check', requireAuth, async (req: AuthedReq, res) => {
    const user = req.authUser!;
    const ref =
      typeof req.body?.orderRef === 'string'
        ? req.body.orderRef.trim()
        : typeof req.body?.transactionUuid === 'string'
          ? req.body.transactionUuid.trim()
          : '';
    if (!ref) {
      res.status(400).json({ error: 'Order reference is required.' });
      return;
    }

    const payment = getPaymentByRef(ref);
    if (!payment || (payment.userId !== user.id && user.role !== 'admin')) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }

    if (payment.status === 'successful') {
      res.json({
        verified: true,
        status: 'successful',
        payment,
        subscription: getUserSubscription(payment.userId),
        effectivePlan: getEffectiveEntitlements(payment.userId, user.role).plan,
      });
      return;
    }

    if (payment.status === 'expired' || new Date(payment.expiresAt).getTime() <= Date.now()) {
      const exp = finalizeEsewaPayment(payment.id, 'expired', {
        note: 'Order expired before payment confirmation completed.',
      });
      res.json({ verified: false, status: 'expired', payment: exp.payment });
      return;
    }

    // 1. Automatic eSewa ePay v2 server-to-server verification
    const esewa = getEsewaGatewayStatus();
    if (payment.provider === 'esewa' && esewa.apiConfigured) {
      const creds = getEsewaServerCredentials();
      const statusUrl = new URL(esewa.statusUrl);
      statusUrl.searchParams.set('product_code', creds.productCode);
      statusUrl.searchParams.set('total_amount', String(payment.totalNpr));
      statusUrl.searchParams.set('transaction_uuid', payment.externalRef);

      try {
        const checkRes = await fetch(statusUrl.toString());
        if (checkRes.ok) {
          const checkData = (await checkRes.json()) as {
            status?: string;
            total_amount?: string | number;
            transaction_code?: string;
            transaction_uuid?: string;
            product_code?: string;
          };
          const verifiedAmount = Math.round(Number(String(checkData.total_amount || 0).replace(/,/g, '')));
          const statusUpper = String(checkData.status || '').toUpperCase();
          const uuidMatches =
            !checkData.transaction_uuid ||
            String(checkData.transaction_uuid).trim() === payment.externalRef;
          const productMatches =
            !checkData.product_code ||
            String(checkData.product_code).trim() === creds.productCode;

          if (statusUpper === 'COMPLETE' && uuidMatches && productMatches && verifiedAmount === payment.totalNpr) {
            const done = finalizeEsewaPayment(payment.id, 'successful', {
              providerTxnId: checkData.transaction_code || payment.externalRef,
              note: 'Automatically detected and verified via eSewa Status Check API.',
              snapshot: checkData as Record<string, unknown>,
            });
            if (!done.duplicate) {
              appendAuditLog(
                'payment',
                'info',
                user.id,
                `Auto-detected eSewa payment ${payment.invoiceNumber} -> activated ${payment.planId}`
              );
              res.json({
                verified: true,
                status: 'successful',
                autoDetected: true,
                payment: done.payment,
                subscription: done.subscription,
                effectivePlan: getEffectiveEntitlements(payment.userId, user.role).plan,
              });
              return;
            }
          }
        }
      } catch {
        // Silent retry on next poll tick
      }
      res.json({ verified: false, status: payment.status, autoDetectMode: 'api', payment });
      return;
    }

    // 2. Automatic Khalti ePayment v2 server-to-server lookup (requires pidx in providerTxnId)
    const khalti = getKhaltiGatewayStatus();
    if (payment.provider === 'khalti' && khalti.apiConfigured && payment.providerTxnId) {
      const secretKey = (process.env.KHALTI_SECRET_KEY || '').trim();
      try {
        const lookupRes = await fetch(khalti.lookupUrl, {
          method: 'POST',
          headers: {
            Authorization: `Key ${secretKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ pidx: payment.providerTxnId }),
        });
        if (lookupRes.ok) {
          const data = (await lookupRes.json()) as {
            status?: string;
            total_amount?: number;
            transaction_id?: string;
          };
          const expectedPaisa = payment.totalNpr * 100;
          if (data.status === 'Completed' && Number(data.total_amount) === expectedPaisa) {
            const done = finalizeEsewaPayment(payment.id, 'successful', {
              providerTxnId: data.transaction_id || payment.providerTxnId,
              note: 'Automatically detected and verified via Khalti Lookup API.',
              snapshot: data as Record<string, unknown>,
            });
            if (!done.duplicate) {
              appendAuditLog(
                'payment',
                'info',
                user.id,
                `Auto-detected Khalti payment ${payment.invoiceNumber} -> activated ${payment.planId}`
              );
              res.json({
                verified: true,
                status: 'successful',
                autoDetected: true,
                payment: done.payment,
                subscription: done.subscription,
                effectivePlan: getEffectiveEntitlements(payment.userId, user.role).plan,
              });
              return;
            }
          }
        }
      } catch {
        // Silent retry on next poll tick
      }
      res.json({ verified: false, status: payment.status, autoDetectMode: 'api', payment });
      return;
    }

    res.json({ verified: false, status: payment.status, autoDetectMode: 'manual', payment });
  });

  // Records an optional customer reference note for static QR reconciliation ONLY (never activates plan)
  app.post('/api/payments/esewa/record-ref', requireAuth, (req: AuthedReq, res) => {
    const user = req.authUser!;
    const paymentId = typeof req.body?.paymentId === 'string' ? req.body.paymentId : '';
    const refNote = typeof req.body?.reference === 'string' ? req.body.reference.trim().slice(0, 120) : '';
    const payment = getPaymentById(paymentId);
    if (!payment || payment.userId !== user.id) {
      res.status(404).json({ error: 'Payment order not found.' });
      return;
    }
    if (!refNote) {
      res.status(400).json({ error: 'Enter your transaction reference code.' });
      return;
    }
    const out = recordManualReferenceNote(payment.id, refNote);
    if (!out.payment || out.error) {
      res.status(out.duplicate ? 409 : 400).json({ error: out.error || 'This order cannot be updated.' });
      return;
    }
    res.json({
      ok: true,
      activated: false,
      payment: out.payment,
      message: 'Reference saved. Your plan activates once payment verification succeeds.',
    });
  });

  app.get('/api/payments/invoices/:id', requireAuth, (req: AuthedReq, res) => {
    const user = req.authUser!;
    const payment = getPaymentById(String(req.params.id));
    if (!payment || (payment.userId !== user.id && user.role !== 'admin')) {
      res.status(404).json({ error: 'Invoice not found.' });
      return;
    }
    const owner = findUserById(payment.userId);
    res.json({
      invoice: payment,
      plan: getPlanById(payment.planId),
      customer: owner ? { displayName: owner.displayName || owner.username, email: owner.email, username: owner.username } : null,
      currency: 'NPR',
    });
  });

  // ==========================================================
  // 6. SUPPORT REQUESTS
  // ==========================================================
  app.get('/api/support/tickets/me', requireAuth, (req: AuthedReq, res) => {
    res.json({ tickets: listSupportTicketsForUser(req.authUser!.id) });
  });

  app.post('/api/support/tickets', requireAuth, (req: AuthedReq, res) => {
    const user = req.authUser!;
    const subject = typeof req.body?.subject === 'string' ? req.body.subject.trim() : '';
    const message = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
    const category = ['billing', 'technical', 'device', 'account', 'other'].includes(req.body?.category)
      ? req.body.category
      : 'technical';
    if (subject.length < 3 || message.length < 10) {
      res.status(400).json({ error: 'Provide a clear subject and description (at least 10 characters).' });
      return;
    }
    const { plan } = getEffectiveEntitlements(user.id, user.role);
    const ticket = createSupportTicket({
      userId: user.id,
      username: user.username,
      email: user.email,
      subject,
      category,
      message,
      priority: plan.entitlements.prioritySupport ? 'priority' : 'standard',
    });
    appendAuditLog('system', 'info', user.id, `Opened support ticket: ${subject}`);
    res.status(201).json({ ticket });
  });

  // ==========================================================
  // 7. PUBLIC VIEWER LINKS
  // ==========================================================
  app.get('/api/viewer-links/me', requireAuth, (req: AuthedReq, res) => {
    res.json({ links: listViewerLinksForUser(req.authUser!.id) });
  });

  app.post(
    '/api/viewer-links',
    requireAuth,
    createEntitlementMiddleware('publicViewerLinks', 'Public Viewer Links'),
    (req: AuthedReq, res) => {
      const user = req.authUser!;
      const title = typeof req.body?.title === 'string' ? req.body.title : 'Live Session';
      const description = typeof req.body?.description === 'string' ? req.body.description : '';
      const resolution = typeof req.body?.resolution === 'string' ? req.body.resolution : '720p';
      const fps = Number(req.body?.fps) || 60;
      const link = createViewerLink({
        ownerUserId: user.id,
        title,
        description,
        resolution,
        fps,
      });
      const baseUrl = getAppBaseUrl(req);
      res.status(201).json({
        link,
        url: `${baseUrl}/?watch=${encodeURIComponent(link.token)}`,
      });
    }
  );

  app.delete('/api/viewer-links/:token', requireAuth, (req: AuthedReq, res) => {
    const ok = revokeViewerLink(
      String(req.params.token),
      req.authUser!.id,
      req.authUser!.role === 'admin'
    );
    if (!ok) {
      res.status(404).json({ error: 'Viewer link not found.' });
      return;
    }
    res.json({ ok: true });
  });

  app.get('/api/public/watch/:token', (req, res) => {
    const link = getPublicViewerLink(String(req.params.token || ''));
    if (!link) {
      res.status(404).json({ error: 'This viewer link is invalid or has been revoked.' });
      return;
    }
    const owner = findUserById(link.ownerUserId);
    res.json({
      link: {
        token: link.token,
        title: link.title,
        description: link.description,
        resolution: link.resolution,
        fps: link.fps,
        views: link.views,
        createdAt: link.createdAt,
      },
      creator: owner
        ? {
            displayName: owner.displayName || owner.username,
            username: owner.username,
            emoji: owner.emoji || '🎮',
            avatarUrl: owner.avatarFileName
              ? `/api/profile/avatar/${encodeURIComponent(owner.avatarFileName)}`
              : owner.externalAvatarUrl || null,
            emailVerified: Boolean(owner.emailVerified),
          }
        : null,
    });
  });

  // ==========================================================
  // 8. PROTECTED ADMIN SUBSCRIPTION & ESEWA MANAGEMENT ROUTES
  // ==========================================================
  app.get('/api/admin/overview', requireAdmin, (_req, res) => {
    const users = listPublicUsers();
    const subs = listAllSubscriptions();
    const payments = listAllPayments();
    const tickets = listAllSupportTickets();
    const logs = listAuditLogs(50);

    const verifiedRevenueNpr = payments
      .filter((p) => p.status === 'successful')
      .reduce((acc, p) => acc + p.totalNpr, 0);

    res.json({
      stats: {
        totalUsers: users.length,
        verifiedEmails: users.filter((u) => u.emailVerified).length,
        suspendedUsers: users.filter((u) => u.suspended).length,
        activePaidSubscriptions: subs.filter((s) => s.role !== 'BASIC' && s.status === 'active').length,
        expiredSubscriptions: subs.filter((s) => s.status === 'expired').length,
        verifiedRevenueNpr,
        pendingPaymentsCount: payments.filter((p) => p.status === 'pending' || p.status === 'processing').length,
        successfulPaymentsCount: payments.filter((p) => p.status === 'successful').length,
        failedPaymentsCount: payments.filter((p) => p.status === 'failed' || p.status === 'expired').length,
        openTicketsCount: tickets.filter((t) => t.status !== 'resolved').length,
      },
      settings: getAuthSettings(),
      smtp: getSmtpConfigStatus(),
      esewa: getEsewaGatewayStatus(),
      recentLogs: logs.slice(0, 12),
    });
  });

  app.get('/api/admin/users', requireAdmin, (_req, res) => {
    const users = listPublicUsers().map((u) => ({
      ...u,
      subscription: getUserSubscription(u.id),
    }));
    res.json({ users });
  });

  app.patch('/api/admin/users/:id/suspend', requireAdmin, (req: AuthedReq, res) => {
    const suspended = Boolean(req.body?.suspended);
    const reason = typeof req.body?.reason === 'string' ? req.body.reason : '';
    const out = setUserSuspended(String(req.params.id), req.authUser!.id, suspended, reason);
    if (out.error || !out.user) {
      res.status(400).json({ error: out.error || 'Could not update suspension state.' });
      return;
    }
    appendAuditLog(
      'admin',
      suspended ? 'warning' : 'info',
      req.authUser!.id,
      `${suspended ? 'Suspended' : 'Restored'} account @${out.user.username}`
    );
    res.json({ user: out.user });
  });

  app.patch('/api/admin/users/:id/verify-email', requireAdmin, (req: AuthedReq, res) => {
    const verified = Boolean(req.body?.verified);
    const out = setUserEmailVerified(String(req.params.id), verified);
    if (out.error || !out.user) {
      res.status(404).json({ error: out.error || 'User not found.' });
      return;
    }
    appendAuditLog('admin', 'info', req.authUser!.id, `Marked @${out.user.username} email verified=${verified}`);
    res.json({ user: out.user });
  });

  // Manual promotional subscription grant with mandatory audit + verification log
  app.post('/api/admin/users/:id/subscription', requireAdmin, (req: AuthedReq, res) => {
    const planId = normalizePlanId(req.body?.planId || 'BASIC');
    const days = Math.max(1, Math.min(365, Number(req.body?.durationDays) || 30));
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 180) : 'Promotional grant';
    const target = findUserById(String(req.params.id));
    if (!target) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    const sub = activateSubscription(
      target.id,
      planId,
      `Promotional grant by admin @${req.authUser!.username}: ${reason}`,
      {
        durationDays: days,
        paymentReference: planId === 'BASIC' ? null : `ADMIN-PROMO-${Date.now()}`,
        paymentStatus: planId === 'BASIC' ? 'none' : 'successful',
      }
    );
    appendVerificationLog({
      paymentId: null,
      orderRef: sub.paymentReference,
      userId: target.id,
      event: 'promo_granted',
      status: 'info',
      message: `Admin @${req.authUser!.username} granted ${planId} (${days}d) to @${target.username}. Reason: ${reason}`,
      details: { planId, durationDays: days, reason },
    });
    appendAuditLog(
      'admin',
      'info',
      req.authUser!.id,
      `Granted promotional ${planId} (${days}d) to @${target.username} — ${reason}`
    );
    res.json({ subscription: sub });
  });

  app.get('/api/admin/plans', requireAdmin, (_req, res) => {
    res.json({ plans: listPlans() });
  });

  app.patch('/api/admin/plans/:id', requireAdmin, (req: AuthedReq, res) => {
    const id = normalizePlanId(req.params.id);
    const updated = updatePlanDefinition(id, {
      name: typeof req.body?.name === 'string' ? req.body.name : undefined,
      tagline: typeof req.body?.tagline === 'string' ? req.body.tagline : undefined,
      priceNpr: typeof req.body?.priceNpr === 'number' ? req.body.priceNpr : undefined,
      active: typeof req.body?.active === 'boolean' ? req.body.active : undefined,
    });
    if (!updated) {
      res.status(404).json({ error: 'Plan not found.' });
      return;
    }
    appendAuditLog('admin', 'info', req.authUser!.id, `Updated plan ${id} price to NPR ${updated.priceNpr}`);
    res.json({ plan: updated });
  });

  app.get('/api/admin/payments', requireAdmin, (_req, res) => {
    const users = new Map(listPublicUsers().map((u) => [u.id, u]));
    const payments = listAllPayments().map((p) => ({
      ...p,
      userSummary: users.get(p.userId)
        ? { username: users.get(p.userId)!.username, email: users.get(p.userId)!.email }
        : null,
    }));
    res.json({ payments });
  });

  app.post('/api/admin/payments/:id/approve', requireAdmin, (req: AuthedReq, res) => {
    const note = typeof req.body?.note === 'string' ? req.body.note : 'Confirmed in wallet/bank statement';
    const out = approvePaymentByAdmin(String(req.params.id), req.authUser!.username, note);
    if (out.error) {
      res.status(400).json({ error: out.error });
      return;
    }
    appendAuditLog(
      'payment',
      'info',
      req.authUser!.id,
      `Approved ${out.payment ? getPaymentMethodLabel(out.payment.provider) : 'QR'} invoice ${out.payment?.invoiceNumber}`
    );
    res.json(out);
  });

  app.post('/api/admin/payments/:id/refund', requireAdmin, (req: AuthedReq, res) => {
    const reason = typeof req.body?.reason === 'string' ? req.body.reason : 'Refunded by administrator';
    const out = refundPayment(String(req.params.id), req.authUser!.username, reason);
    if (out.error) {
      res.status(400).json({ error: out.error });
      return;
    }
    appendAuditLog(
      'payment',
      'warning',
      req.authUser!.id,
      `Marked invoice ${out.payment?.invoiceNumber} refunded${out.downgraded ? ' (downgraded to BASIC)' : ''}`
    );
    res.json(out);
  });

  app.get('/api/admin/verification-logs', requireAdmin, (req, res) => {
    res.json({ logs: listVerificationLogs(Number(req.query.limit) || 150) });
  });

  app.get('/api/admin/promos', requireAdmin, (_req, res) => {
    res.json({ promos: listPromos() });
  });

  app.post('/api/admin/promos', requireAdmin, (req: AuthedReq, res) => {
    const out = upsertPromo({
      code: String(req.body?.code || ''),
      type: req.body?.type === 'flat_npr' ? 'flat_npr' : 'percent',
      value: Number(req.body?.value),
      maxUses: Number(req.body?.maxUses) || 100,
      expiresAt: typeof req.body?.expiresAt === 'string' && req.body.expiresAt ? req.body.expiresAt : null,
    });
    if (out.error) {
      res.status(400).json({ error: out.error });
      return;
    }
    appendAuditLog('admin', 'info', req.authUser!.id, `Saved promo code ${out.promo?.code}`);
    res.status(201).json({ promo: out.promo });
  });

  app.delete('/api/admin/promos/:code', requireAdmin, (req: AuthedReq, res) => {
    const ok = deletePromo(String(req.params.code));
    if (!ok) {
      res.status(404).json({ error: 'Promo code not found.' });
      return;
    }
    res.json({ ok: true });
  });

  app.get('/api/admin/support', requireAdmin, (_req, res) => {
    res.json({ tickets: listAllSupportTickets() });
  });

  app.patch('/api/admin/support/:id', requireAdmin, (req: AuthedReq, res) => {
    const updated = updateSupportTicket(String(req.params.id), {
      status: req.body?.status,
      adminNote: typeof req.body?.adminNote === 'string' ? req.body.adminNote : undefined,
    });
    if (!updated) {
      res.status(404).json({ error: 'Support ticket not found.' });
      return;
    }
    appendAuditLog('admin', 'info', req.authUser!.id, `Updated support ticket ${updated.subject} -> ${updated.status}`);
    res.json({ ticket: updated });
  });

  app.get('/api/admin/logs', requireAdmin, (req, res) => {
    res.json({ logs: listAuditLogs(Number(req.query.limit) || 150) });
  });

  app.patch('/api/admin/settings', requireAdmin, (req: AuthedReq, res) => {
    if (req.body?.requireLoginOtpGlobal === true && !getSmtpConfigStatus().configured) {
      res.status(503).json({
        error: 'Email verification is temporarily unavailable, so global login OTP cannot be enabled right now.',
      });
      return;
    }
    const updated = updateAuthSettings({
      allowPublicRegistration:
        typeof req.body?.allowPublicRegistration === 'boolean'
          ? req.body.allowPublicRegistration
          : undefined,
      requireLoginOtpGlobal:
        typeof req.body?.requireLoginOtpGlobal === 'boolean'
          ? req.body.requireLoginOtpGlobal
          : undefined,
    });
    appendAuditLog('admin', 'info', req.authUser!.id, 'Updated security policy settings');
    res.json({ settings: updated });
  });
}
