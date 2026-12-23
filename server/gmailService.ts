import crypto from 'node:crypto';
import nodemailer from 'nodemailer';
import { getSmtpConfigStatus } from './otpService.ts';

interface ResetAccessEntry {
  tokenHash: string;
  userId: string;
  email: string;
  expiresAt: number;
}

const RESET_ACCESS_TTL_MS = 15 * 60 * 1000; // 15 minutes

const g = globalThis as typeof globalThis & {
  __emResetAccessLinks?: Map<string, ResetAccessEntry>;
};

const resetAccessLinks: Map<string, ResetAccessEntry> =
  (g.__emResetAccessLinks ??= new Map<string, ResetAccessEntry>());

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function pruneExpired(): void {
  const now = Date.now();
  for (const [k, v] of resetAccessLinks.entries()) {
    if (v.expiresAt <= now) resetAccessLinks.delete(k);
  }
}

export function createResetAccessLinkToken(userId: string, email: string): {
  rawToken: string;
  expiresAt: string;
} {
  pruneExpired();
  // Remove any previous unused links for the same user
  for (const [k, v] of resetAccessLinks.entries()) {
    if (v.userId === userId) resetAccessLinks.delete(k);
  }
  const rawToken = crypto.randomBytes(32).toString('base64url');
  const tokenHash = sha256Hex(rawToken);
  const expiresAt = Date.now() + RESET_ACCESS_TTL_MS;
  resetAccessLinks.set(tokenHash, {
    tokenHash,
    userId,
    email: email.toLowerCase(),
    expiresAt,
  });
  return { rawToken, expiresAt: new Date(expiresAt).toISOString() };
}

export function peekResetAccessLink(rawToken: string): ResetAccessEntry | null {
  pruneExpired();
  if (!rawToken || rawToken.length < 16) return null;
  const hash = sha256Hex(rawToken.trim());
  const entry = resetAccessLinks.get(hash);
  if (!entry || entry.expiresAt <= Date.now()) {
    if (entry) resetAccessLinks.delete(hash);
    return null;
  }
  return entry;
}

export function consumeResetAccessLink(rawToken: string): ResetAccessEntry | null {
  const entry = peekResetAccessLink(rawToken);
  if (!entry) return null;
  resetAccessLinks.delete(entry.tokenHash);
  return entry;
}

function encodeMimeHeader(value: string): string {
  return `=?UTF-8?B?${Buffer.from(value, 'utf8').toString('base64')}?=`;
}

function buildMimeMessage(input: {
  fromEmail?: string;
  to: string;
  subject: string;
  text: string;
  html: string;
}): string {
  const boundary = `em_${crypto.randomBytes(12).toString('hex')}`;
  const cleanFrom = (input.fromEmail || '').trim();
  const lines = [
    ...(cleanFrom ? [`From: "Exclusive Mirror Pro" <${cleanFrom}>`] : []),
    `To: ${input.to}`,
    `Subject: ${encodeMimeHeader(input.subject)}`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    Buffer.from(input.text, 'utf8').toString('base64'),
    '',
    `--${boundary}`,
    'Content-Type: text/html; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    Buffer.from(input.html, 'utf8').toString('base64'),
    '',
    `--${boundary}--`,
  ];
  return Buffer.from(lines.join('\r\n'), 'utf8').toString('base64url');
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function buildAccessResetEmailContent(input: {
  displayName: string;
  resetUrl: string;
}): { subject: string; text: string; html: string } {
  const safeName = escapeHtml(input.displayName || 'there');
  const safeUrl = escapeHtml(input.resetUrl);
  const subject = 'Exclusive Mirror Pro — Approve Access & Reset Password';
  const text = [
    `Hi ${input.displayName || 'there'},`,
    '',
    'We received a request to recover access to your Exclusive Mirror Pro account.',
    'Open the link below to give access and choose a new password (valid for 15 minutes):',
    '',
    input.resetUrl,
    '',
    'If you did not request this, you can safely ignore this email.',
  ].join('\n');

  const html = `
    <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;background:#07090D;color:#E6EBF5;padding:32px;border-radius:14px;max-width:560px;margin:0 auto;">
      <div style="border:1px solid rgba(255,255,255,0.08);background:#0D1017;border-radius:12px;padding:28px;">
        <h2 style="margin:0 0 8px;color:#FFFFFF;font-size:20px;">Exclusive Mirror Pro</h2>
        <p style="margin:0 0 18px;color:#94A3B8;font-size:14px;">Hi ${safeName},</p>
        <p style="margin:0 0 22px;color:#CBD5E1;font-size:14px;line-height:1.5;">
          Someone requested access recovery for your account. Click the button below to approve access and set a new password.
        </p>
        <div style="margin:24px 0;">
          <a href="${safeUrl}" style="display:inline-block;background:#2563EB;color:#FFFFFF;text-decoration:none;font-weight:600;font-size:14px;padding:13px 24px;border-radius:10px;">
            Give Access &amp; Reset Password
          </a>
        </div>
        <p style="margin:18px 0 6px;color:#64748B;font-size:12px;">
          This button works once and expires in 15 minutes.
        </p>
        <p style="margin:0;color:#64748B;font-size:11px;word-break:break-all;">
          If the button does not open, paste this link into your browser: ${safeUrl}
        </p>
      </div>
      <p style="margin:16px 0 0;color:#475569;font-size:11px;text-align:center;">
        If you did not request account access, you can safely ignore this email.
      </p>
    </div>
  `;

  return { subject, text, html };
}

export async function sendEmailViaGmailBearer(input: {
  accessToken: string;
  fromEmail?: string;
  to: string;
  subject: string;
  text: string;
  html: string;
}): Promise<{ ok: boolean; status?: number; messageId?: string; error?: string }> {
  const raw = buildMimeMessage({
    fromEmail: input.fromEmail,
    to: input.to,
    subject: input.subject,
    text: input.text,
    html: input.html,
  });

  try {
    const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${input.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ raw }),
    });

    if (res.status === 401 || res.status === 403) {
      return {
        ok: false,
        status: 401,
        error: 'Your Gmail permission expired. Please reconnect with Google and try again.',
      };
    }

    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      console.error('[gmailService] Gmail send failed:', res.status, detail.slice(0, 300));
      return {
        ok: false,
        status: 502,
        error: "We couldn't send the email right now. Please try again shortly.",
      };
    }

    const data = (await res.json()) as { id?: string };
    return { ok: true, messageId: data.id };
  } catch (err) {
    console.error('[gmailService] Gmail network error:', err);
    return {
      ok: false,
      status: 502,
      error: "We couldn't reach Gmail right now. Please try again shortly.",
    };
  }
}

export async function sendEmailViaSmtpFallback(input: {
  to: string;
  subject: string;
  text: string;
  html: string;
}): Promise<{ ok: boolean; error?: string }> {
  const cfg = getSmtpConfigStatus();
  if (!cfg.configured) {
    return { ok: false, error: 'Email service unavailable.' };
  }
  try {
    const transport = nodemailer.createTransport({
      host: cfg.host,
      port: cfg.port,
      secure: cfg.secure,
      auth: {
        user: (process.env.SMTP_USER || '').trim(),
        pass: (process.env.SMTP_PASS || '').trim(),
      },
    });
    await transport.sendMail({
      from: cfg.from ? `"Exclusive Mirror Pro" <${cfg.from}>` : undefined,
      to: input.to,
      subject: input.subject,
      text: input.text,
      html: input.html,
    });
    return { ok: true };
  } catch (err) {
    console.error('[gmailService] SMTP fallback error:', err);
    return { ok: false, error: "We couldn't send the email right now." };
  }
}
