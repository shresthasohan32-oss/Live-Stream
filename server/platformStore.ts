import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from './dataPaths.ts';

export type PlanId = 'BASIC' | 'STANDARD' | 'PRO' | 'PRO_MAX';
export type SubscriptionStatus = 'active' | 'expired' | 'cancelled';
export type SubscriptionRenewalStatus = 'active' | 'cancelled' | 'expired' | 'none';
export type PaymentProvider = 'esewa' | 'khalti' | 'bank';
export type PaymentStatus = 'pending' | 'processing' | 'successful' | 'failed' | 'expired' | 'refunded';
export type VerificationStatus =
  | 'awaiting_payment'
  | 'awaiting_merchant_api'
  | 'verifying'
  | 'verified'
  | 'rejected'
  | 'expired'
  | 'refunded';

export interface PlanEntitlements {
  maxResolution: '720p' | '1080p' | '1440p' | '2160p';
  maxFps: 30 | 60 | 90 | 120;
  wirelessMirroring: boolean;
  customBitrate: boolean;
  advancedAudio: boolean;
  advancedEncoding: boolean;
  multistream: boolean;
  customProfiles: boolean;
  publicViewerLinks: boolean;
  profileThemes: boolean;
  advancedAnalytics: boolean;
  prioritySupport: boolean;
}

export interface PlanDefinition {
  id: PlanId;
  name: string;
  tagline: string;
  priceNpr: number;
  billingDays: number;
  active: boolean;
  features: string[];
  entitlements: PlanEntitlements;
}

export interface SubscriptionHistoryEntry {
  at: string;
  event: string;
  fromPlan?: PlanId;
  toPlan: PlanId;
  note: string;
}

export interface UserSubscription {
  userId: string;
  planId: PlanId;
  role: PlanId;
  status: SubscriptionStatus;
  renewalStatus: SubscriptionRenewalStatus;
  startedAt: string;
  renewsAt: string | null;
  expiresAt: string | null;
  paymentReference: string | null;
  paymentStatus: PaymentStatus | 'none';
  cancelAtPeriodEnd: boolean;
  history: SubscriptionHistoryEntry[];
}

export interface PaymentRecord {
  id: string;
  invoiceNumber: string;
  userId: string;
  customerAccountId: string;
  planId: PlanId;
  provider: PaymentProvider;
  subtotalNpr: number;
  discountNpr: number;
  totalNpr: number;
  promoCode: string | null;
  status: PaymentStatus;
  verificationStatus: VerificationStatus;
  externalRef: string;
  providerTxnId: string | null;
  expiresAt: string;
  note: string | null;
  verificationSnapshot: Record<string, unknown> | null;
  createdAt: string;
  verifiedAt: string | null;
  refundedAt: string | null;
}

export interface PaymentVerificationLog {
  id: string;
  at: string;
  paymentId: string | null;
  orderRef: string | null;
  userId: string | null;
  event:
    | 'order_created'
    | 'order_reused'
    | 'order_expired'
    | 'verify_requested'
    | 'verify_success'
    | 'verify_failed'
    | 'amount_mismatch'
    | 'duplicate_txn'
    | 'manual_ref_logged'
    | 'refunded'
    | 'promo_granted'
    | 'auto_downgrade'
    | 'manual_approved';
  status: 'info' | 'success' | 'warning' | 'error';
  message: string;
  details: Record<string, unknown> | null;
}

export interface PromoCodeRecord {
  code: string;
  type: 'percent' | 'flat_npr';
  value: number;
  maxUses: number;
  usedCount: number;
  expiresAt: string | null;
  active: boolean;
  createdAt: string;
}

export interface SupportTicket {
  id: string;
  userId: string;
  username: string;
  email: string;
  subject: string;
  category: 'billing' | 'technical' | 'device' | 'account' | 'other';
  message: string;
  priority: 'standard' | 'priority';
  status: 'open' | 'in_progress' | 'resolved';
  adminNote: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ViewerLinkRecord {
  token: string;
  ownerUserId: string;
  title: string;
  description: string;
  resolution: string;
  fps: number;
  active: boolean;
  views: number;
  createdAt: string;
}

export interface SystemAuditLog {
  id: string;
  at: string;
  category: 'auth' | 'otp' | 'payment' | 'subscription' | 'admin' | 'device' | 'system';
  severity: 'info' | 'warning' | 'error';
  actorId: string | null;
  message: string;
}

interface PlatformDb {
  plans: PlanDefinition[];
  subscriptions: Record<string, UserSubscription>;
  payments: PaymentRecord[];
  verificationLogs: PaymentVerificationLog[];
  promos: PromoCodeRecord[];
  supportTickets: SupportTicket[];
  viewerLinks: ViewerLinkRecord[];
  auditLogs: SystemAuditLog[];
}

const PLATFORM_DB_PATH = path.resolve(DATA_DIR, 'platform-store.json');
const PAYMENT_TTL_MS = 15 * 60 * 1000; // 15 minutes
const MAX_LOGS = 500;

export const ESEWA_STATIC_QR_PATH = '/assets/esewa-qr-only.png';
export const KHALTI_STATIC_QR_PATH = '/assets/aistudio/IMG-20261223-WA0001_d30c46e5.jpg';
export const BANK_STATIC_QR_PATH = '/assets/aistudio/IMG-20261223-WA0003_7816ceaf.jpg';

export const DEFAULT_PLANS: PlanDefinition[] = [
  {
    id: 'BASIC',
    name: 'BASIC',
    tagline: 'Essential USB mirroring to get started',
    priceNpr: 0,
    billingDays: 30,
    active: true,
    features: [
      '720p maximum streaming',
      'Basic USB mirroring',
      'Standard ADB connection',
      'Basic screen recording',
      'Basic mirroring settings',
    ],
    entitlements: {
      maxResolution: '720p',
      maxFps: 30,
      wirelessMirroring: false,
      customBitrate: false,
      advancedAudio: false,
      advancedEncoding: false,
      multistream: false,
      customProfiles: false,
      publicViewerLinks: false,
      profileThemes: false,
      advancedAnalytics: false,
      prioritySupport: false,
    },
  },
  {
    id: 'STANDARD',
    name: 'STANDARD',
    tagline: 'Smooth 1080p60 wireless mirroring & custom profiles',
    priceNpr: 200,
    billingDays: 30,
    active: true,
    features: [
      'Up to 1080p streaming',
      '60 FPS where supported',
      'Wireless mirroring',
      'Advanced bitrate settings',
      'Audio controls',
      'Recording and screenshots',
      'Custom streaming profiles',
    ],
    entitlements: {
      maxResolution: '1080p',
      maxFps: 60,
      wirelessMirroring: true,
      customBitrate: true,
      advancedAudio: true,
      advancedEncoding: false,
      multistream: false,
      customProfiles: true,
      publicViewerLinks: true,
      profileThemes: true,
      advancedAnalytics: false,
      prioritySupport: false,
    },
  },
  {
    id: 'PRO',
    name: 'PRO',
    tagline: '1440p multi-platform broadcasting for creators',
    priceNpr: 300,
    billingDays: 30,
    active: true,
    features: [
      'Up to 1440p streaming',
      'Advanced encoding',
      'Higher bitrate settings',
      'Multi-platform streaming where supported',
      'Advanced performance monitoring',
      'Premium recording',
      'Priority support',
    ],
    entitlements: {
      maxResolution: '1440p',
      maxFps: 90,
      wirelessMirroring: true,
      customBitrate: true,
      advancedAudio: true,
      advancedEncoding: true,
      multistream: true,
      customProfiles: true,
      publicViewerLinks: true,
      profileThemes: true,
      advancedAnalytics: true,
      prioritySupport: true,
    },
  },
  {
    id: 'PRO_MAX',
    name: 'PRO MAX',
    tagline: 'Full 4K high-FPS studio performance & analytics',
    priceNpr: 500,
    billingDays: 30,
    active: true,
    features: [
      'Up to 4K streaming where supported',
      'Advanced streaming controls',
      'Maximum supported FPS (up to 120 FPS)',
      'Premium encoding options',
      'Advanced multistreaming',
      'Premium customization',
      'Advanced analytics',
      'Priority support',
    ],
    entitlements: {
      maxResolution: '2160p',
      maxFps: 120,
      wirelessMirroring: true,
      customBitrate: true,
      advancedAudio: true,
      advancedEncoding: true,
      multistream: true,
      customProfiles: true,
      publicViewerLinks: true,
      profileThemes: true,
      advancedAnalytics: true,
      prioritySupport: true,
    },
  },
];

const RESOLUTION_RANK: Record<string, number> = {
  '720p': 1,
  '1080p': 2,
  '1440p': 3,
  '2160p': 4,
};

const PLAN_ORDER: PlanId[] = ['BASIC', 'STANDARD', 'PRO', 'PRO_MAX'];

export function normalizePlanId(raw: unknown): PlanId {
  const s = String(raw || '').trim().toUpperCase();
  if (s === 'PRO_MAX' || s === 'ULTRA' || s === 'PROMAX' || s === 'PRO MAX') return 'PRO_MAX';
  if (s === 'PRO') return 'PRO';
  if (s === 'STANDARD') return 'STANDARD';
  return 'BASIC';
}

export function normalizePaymentProvider(raw: unknown): PaymentProvider {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'khalti') return 'khalti';
  if (s === 'bank' || s === 'prime' || s === 'prime_bank') return 'bank';
  return 'esewa';
}

function normalizePaymentStatus(raw: unknown): PaymentStatus {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'successful' || s === 'verified') return 'successful';
  if (s === 'processing') return 'processing';
  if (s === 'expired') return 'expired';
  if (s === 'refunded') return 'refunded';
  if (s === 'failed' || s === 'rejected') return 'failed';
  return 'pending';
}

function freshPlans(): PlanDefinition[] {
  return DEFAULT_PLANS.map((p) => ({
    ...p,
    features: [...p.features],
    entitlements: { ...p.entitlements },
  }));
}

function loadPlatformDb(): PlatformDb {
  try {
    if (!fs.existsSync(PLATFORM_DB_PATH)) {
      return {
        plans: freshPlans(),
        subscriptions: {},
        payments: [],
        verificationLogs: [],
        promos: [],
        supportTickets: [],
        viewerLinks: [],
        auditLogs: [],
      };
    }
    const raw = fs.readFileSync(PLATFORM_DB_PATH, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<PlatformDb>;

    // Seamlessly migrate legacy plan IDs (free/standard/pro/ultra -> BASIC/STANDARD/PRO/PRO_MAX)
    let plans = freshPlans();
    if (Array.isArray(parsed.plans) && parsed.plans.length === 4) {
      const legacyIds = new Set(['BASIC', 'STANDARD', 'PRO', 'PRO_MAX']);
      const allModern = parsed.plans.every((p) => legacyIds.has(String(p?.id)));
      if (allModern) {
        plans = parsed.plans.map((p) => {
          const def = DEFAULT_PLANS.find((d) => d.id === p.id) || DEFAULT_PLANS[0];
          return {
            ...def,
            name: typeof p.name === 'string' && p.name.trim() ? p.name.trim() : def.name,
            tagline: typeof p.tagline === 'string' ? p.tagline : def.tagline,
            priceNpr: typeof p.priceNpr === 'number' && p.priceNpr >= 0 ? Math.round(p.priceNpr) : def.priceNpr,
            active: p.id === 'BASIC' ? true : Boolean(p.active ?? true),
          };
        });
      }
    }

    const subscriptions: Record<string, UserSubscription> = {};
    if (parsed.subscriptions && typeof parsed.subscriptions === 'object') {
      for (const [uid, rawSub] of Object.entries(parsed.subscriptions as unknown as Record<string, Record<string, unknown>>)) {
        const planId = normalizePlanId(rawSub.role || rawSub.planId);
        const statusRaw = String(rawSub.status || 'active');
        const status: SubscriptionStatus =
          statusRaw === 'expired' ? 'expired' : statusRaw === 'cancelled' ? 'cancelled' : 'active';
        const renewalStatus: SubscriptionRenewalStatus =
          planId === 'BASIC'
            ? 'none'
            : status === 'expired'
              ? 'expired'
              : rawSub.cancelAtPeriodEnd || status === 'cancelled'
                ? 'cancelled'
                : 'active';
        subscriptions[uid] = {
          userId: uid,
          planId,
          role: planId,
          status,
          renewalStatus,
          startedAt: String(rawSub.startedAt || new Date().toISOString()),
          renewsAt: typeof rawSub.renewsAt === 'string' ? rawSub.renewsAt : null,
          expiresAt: typeof rawSub.expiresAt === 'string' ? rawSub.expiresAt : null,
          paymentReference: typeof rawSub.paymentReference === 'string' ? rawSub.paymentReference : null,
          paymentStatus:
            rawSub.paymentStatus && rawSub.paymentStatus !== 'none'
              ? normalizePaymentStatus(rawSub.paymentStatus)
              : 'none',
          cancelAtPeriodEnd: Boolean(rawSub.cancelAtPeriodEnd),
          history: Array.isArray(rawSub.history)
            ? rawSub.history.map((h) => ({
                at: String(h.at || new Date().toISOString()),
                event: String(h.event || 'updated'),
                fromPlan: h.fromPlan ? normalizePlanId(h.fromPlan) : undefined,
                toPlan: normalizePlanId(h.toPlan),
                note: String(h.note || ''),
              }))
            : [],
        };
      }
    }

    const payments: PaymentRecord[] = Array.isArray(parsed.payments)
      ? (parsed.payments as unknown as Array<Record<string, unknown>>).map((p) => ({
          id: String(p.id),
          invoiceNumber: String(p.invoiceNumber || ''),
          userId: String(p.userId || ''),
          customerAccountId: String(p.customerAccountId || p.userId || ''),
          planId: normalizePlanId(p.planId),
          provider: normalizePaymentProvider(p.provider),
          subtotalNpr: Number(p.subtotalNpr) || 0,
          discountNpr: Number(p.discountNpr) || 0,
          totalNpr: Number(p.totalNpr) || 0,
          promoCode: typeof p.promoCode === 'string' ? p.promoCode : null,
          status: normalizePaymentStatus(p.status),
          verificationStatus: (p.verificationStatus as VerificationStatus) || 'awaiting_payment',
          externalRef: String(p.externalRef || ''),
          providerTxnId: typeof p.providerTxnId === 'string' ? p.providerTxnId : null,
          expiresAt:
            typeof p.expiresAt === 'string'
              ? p.expiresAt
              : new Date(new Date(String(p.createdAt || Date.now())).getTime() + PAYMENT_TTL_MS).toISOString(),
          note: typeof p.note === 'string' ? p.note : null,
          verificationSnapshot: (p.verificationSnapshot as Record<string, unknown>) || null,
          createdAt: String(p.createdAt || new Date().toISOString()),
          verifiedAt: typeof p.verifiedAt === 'string' ? p.verifiedAt : null,
          refundedAt: typeof p.refundedAt === 'string' ? p.refundedAt : null,
        }))
      : [];

    return {
      plans,
      subscriptions,
      payments,
      verificationLogs: Array.isArray(parsed.verificationLogs) ? parsed.verificationLogs : [],
      promos: Array.isArray(parsed.promos) ? parsed.promos : [],
      supportTickets: Array.isArray(parsed.supportTickets) ? parsed.supportTickets : [],
      viewerLinks: Array.isArray(parsed.viewerLinks) ? parsed.viewerLinks : [],
      auditLogs: Array.isArray(parsed.auditLogs) ? parsed.auditLogs : [],
    };
  } catch {
    return {
      plans: freshPlans(),
      subscriptions: {},
      payments: [],
      verificationLogs: [],
      promos: [],
      supportTickets: [],
      viewerLinks: [],
      auditLogs: [],
    };
  }
}

function savePlatformDb(db: PlatformDb): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmpPath = `${PLATFORM_DB_PATH}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(db, null, 2), 'utf-8');
  fs.renameSync(tmpPath, PLATFORM_DB_PATH);
}

export function appendAuditLog(
  category: SystemAuditLog['category'],
  severity: SystemAuditLog['severity'],
  actorId: string | null,
  message: string
): void {
  const db = loadPlatformDb();
  db.auditLogs.unshift({
    id: crypto.randomUUID(),
    at: new Date().toISOString(),
    category,
    severity,
    actorId,
    message: message.slice(0, 320),
  });
  if (db.auditLogs.length > MAX_LOGS) db.auditLogs.length = MAX_LOGS;
  savePlatformDb(db);
}

export function listAuditLogs(limit = 150): SystemAuditLog[] {
  return loadPlatformDb().auditLogs.slice(0, Math.min(MAX_LOGS, Math.max(10, limit)));
}

export function appendVerificationLog(entry: Omit<PaymentVerificationLog, 'id' | 'at'>): void {
  const db = loadPlatformDb();
  db.verificationLogs.unshift({
    id: crypto.randomUUID(),
    at: new Date().toISOString(),
    ...entry,
    message: entry.message.slice(0, 360),
  });
  if (db.verificationLogs.length > MAX_LOGS) db.verificationLogs.length = MAX_LOGS;
  savePlatformDb(db);
}

export function listVerificationLogs(limit = 150): PaymentVerificationLog[] {
  return loadPlatformDb().verificationLogs.slice(0, Math.min(MAX_LOGS, Math.max(10, limit)));
}

export function listPlans(): PlanDefinition[] {
  return loadPlatformDb().plans;
}

export function getPlanById(planId: PlanId): PlanDefinition {
  const normalized = normalizePlanId(planId);
  const plans = listPlans();
  return plans.find((p) => p.id === normalized) || DEFAULT_PLANS[0];
}

export function updatePlanDefinition(
  planId: PlanId,
  patch: Partial<Pick<PlanDefinition, 'name' | 'tagline' | 'priceNpr' | 'active'>>
): PlanDefinition | null {
  const normalized = normalizePlanId(planId);
  const db = loadPlatformDb();
  const idx = db.plans.findIndex((p) => p.id === normalized);
  if (idx === -1) return null;
  if (typeof patch.name === 'string' && patch.name.trim()) db.plans[idx].name = patch.name.trim().slice(0, 40);
  if (typeof patch.tagline === 'string') db.plans[idx].tagline = patch.tagline.trim().slice(0, 120);
  if (typeof patch.priceNpr === 'number' && Number.isFinite(patch.priceNpr) && patch.priceNpr >= 0) {
    db.plans[idx].priceNpr = Math.round(patch.priceNpr);
  }
  if (typeof patch.active === 'boolean' && normalized !== 'BASIC') {
    db.plans[idx].active = patch.active;
  }
  savePlatformDb(db);
  return db.plans[idx];
}

export function expireStalePayments(): number {
  const db = loadPlatformDb();
  const now = Date.now();
  let expiredCount = 0;
  for (const pay of db.payments) {
    if ((pay.status === 'pending' || pay.status === 'processing') && new Date(pay.expiresAt).getTime() <= now) {
      pay.status = 'expired';
      pay.verificationStatus = 'expired';
      pay.note = 'Payment order expired before authoritative eSewa verification completed.';
      expiredCount += 1;
      db.verificationLogs.unshift({
        id: crypto.randomUUID(),
        at: new Date(now).toISOString(),
        paymentId: pay.id,
        orderRef: pay.externalRef,
        userId: pay.userId,
        event: 'order_expired',
        status: 'warning',
        message: `Order ${pay.invoiceNumber} (${pay.externalRef}) expired after 15-minute window.`,
        details: { planId: pay.planId, totalNpr: pay.totalNpr },
      });
    }
  }
  if (expiredCount > 0) {
    if (db.verificationLogs.length > MAX_LOGS) db.verificationLogs.length = MAX_LOGS;
    savePlatformDb(db);
  }
  return expiredCount;
}

export function getUserSubscription(userId: string): UserSubscription {
  const db = loadPlatformDb();
  let sub = db.subscriptions[userId];
  const now = Date.now();
  if (!sub) {
    sub = {
      userId,
      planId: 'BASIC',
      role: 'BASIC',
      status: 'active',
      renewalStatus: 'none',
      startedAt: new Date(now).toISOString(),
      renewsAt: null,
      expiresAt: null,
      paymentReference: null,
      paymentStatus: 'none',
      cancelAtPeriodEnd: false,
      history: [
        {
          at: new Date(now).toISOString(),
          event: 'initialized',
          toPlan: 'BASIC',
          note: 'Assigned BASIC membership role on account creation.',
        },
      ],
    };
    db.subscriptions[userId] = sub;
    savePlatformDb(db);
    return sub;
  }

  // Automatic downgrade to BASIC immediately on subscription expiry
  if (sub.planId !== 'BASIC' && sub.expiresAt) {
    const expMs = new Date(sub.expiresAt).getTime();
    if (now > expMs) {
      const previous = sub.planId;
      sub.planId = 'BASIC';
      sub.role = 'BASIC';
      sub.status = 'expired';
      sub.renewalStatus = 'expired';
      sub.renewsAt = null;
      sub.history.unshift({
        at: new Date(now).toISOString(),
        event: 'expired',
        fromPlan: previous,
        toPlan: 'BASIC',
        note: `Subscription expired and automatically downgraded from ${previous} to BASIC. Profile and payment history preserved.`,
      });
      db.verificationLogs.unshift({
        id: crypto.randomUUID(),
        at: new Date(now).toISOString(),
        paymentId: null,
        orderRef: sub.paymentReference,
        userId,
        event: 'auto_downgrade',
        status: 'info',
        message: `Auto-downgraded user ${userId} from ${previous} to BASIC upon expiry.`,
        details: { previous, expiredAt: sub.expiresAt },
      });
      if (db.verificationLogs.length > MAX_LOGS) db.verificationLogs.length = MAX_LOGS;
      savePlatformDb(db);
    }
  }
  return sub;
}

export function activateSubscription(
  userId: string,
  planId: PlanId,
  note: string,
  options: {
    durationDays?: number;
    paymentReference?: string | null;
    paymentStatus?: PaymentStatus | 'none';
  } = {}
): UserSubscription {
  const normalized = normalizePlanId(planId);
  const durationDays = options.durationDays ?? 30;
  const db = loadPlatformDb();
  const prev = db.subscriptions[userId];
  const now = Date.now();
  const isBasic = normalized === 'BASIC';
  const expiresAt = isBasic ? null : new Date(now + durationDays * 24 * 60 * 60 * 1000).toISOString();
  const next: UserSubscription = {
    userId,
    planId: normalized,
    role: normalized,
    status: 'active',
    renewalStatus: isBasic ? 'none' : 'active',
    startedAt: new Date(now).toISOString(),
    renewsAt: expiresAt,
    expiresAt,
    paymentReference: options.paymentReference !== undefined ? options.paymentReference : prev?.paymentReference ?? null,
    paymentStatus: options.paymentStatus !== undefined ? options.paymentStatus : prev?.paymentStatus ?? 'none',
    cancelAtPeriodEnd: false,
    history: [
      {
        at: new Date(now).toISOString(),
        event: prev?.planId === normalized ? 'renewed' : 'role_changed',
        fromPlan: prev?.planId,
        toPlan: normalized,
        note,
      },
      ...(prev?.history || []).slice(0, 49),
    ],
  };
  db.subscriptions[userId] = next;
  savePlatformDb(db);
  return next;
}

export function cancelSubscriptionRenewal(userId: string): UserSubscription {
  const sub = getUserSubscription(userId);
  const db = loadPlatformDb();
  sub.cancelAtPeriodEnd = true;
  if (sub.planId !== 'BASIC') {
    sub.status = 'cancelled';
    sub.renewalStatus = 'cancelled';
    sub.renewsAt = null;
  }
  sub.history.unshift({
    at: new Date().toISOString(),
    event: 'cancel_renewal',
    fromPlan: sub.planId,
    toPlan: sub.planId,
    note: sub.expiresAt
      ? `Renewal cancelled. ${sub.planId} access remains until ${new Date(sub.expiresAt).toLocaleDateString()}.`
      : 'Renewal cancelled.',
  });
  db.subscriptions[userId] = sub;
  savePlatformDb(db);
  return sub;
}

export function listAllSubscriptions(): UserSubscription[] {
  const db = loadPlatformDb();
  return Object.keys(db.subscriptions).map((uid) => getUserSubscription(uid));
}

export function getEffectiveEntitlements(userId: string, accountRole: 'admin' | 'user'): {
  plan: PlanDefinition;
  subscription: UserSubscription;
} {
  const subscription = getUserSubscription(userId);
  if (accountRole === 'admin') {
    return { plan: getPlanById('PRO_MAX'), subscription };
  }
  const activePlanId: PlanId =
    subscription.status === 'expired' ? 'BASIC' : subscription.role;
  return { plan: getPlanById(activePlanId), subscription };
}

export function minimumPlanForResolution(res: string): PlanId {
  if (res === '2160p' || res === '4k') return 'PRO_MAX';
  if (res === '1440p') return 'PRO';
  if (res === '1080p') return 'STANDARD';
  return 'BASIC';
}

export function isResolutionAllowed(plan: PlanDefinition, requested: string): boolean {
  const maxRank = RESOLUTION_RANK[plan.entitlements.maxResolution] ?? 1;
  const reqRank = RESOLUTION_RANK[requested] ?? 1;
  return reqRank <= maxRank;
}

export function findRequiredPlanForFeature(feature: keyof PlanEntitlements): PlanId {
  for (const pid of PLAN_ORDER) {
    const plan = getPlanById(pid);
    if (Boolean(plan.entitlements[feature])) return pid;
  }
  return 'PRO_MAX';
}

// ---------- Promo Codes ----------
export function listPromos(): PromoCodeRecord[] {
  return loadPlatformDb().promos;
}

export function upsertPromo(input: {
  code: string;
  type: 'percent' | 'flat_npr';
  value: number;
  maxUses: number;
  expiresAt?: string | null;
}): { promo?: PromoCodeRecord; error?: string } {
  const code = input.code.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 24);
  if (code.length < 3) return { error: 'Promo code must be at least 3 characters.' };
  if (!Number.isFinite(input.value) || input.value <= 0) return { error: 'Discount value must be greater than 0.' };
  if (input.type === 'percent' && input.value > 100) return { error: 'Percentage discount cannot exceed 100%.' };
  const db = loadPlatformDb();
  const existing = db.promos.find((p) => p.code === code);
  if (existing) {
    existing.type = input.type;
    existing.value = Math.round(input.value);
    existing.maxUses = Math.max(1, Math.round(input.maxUses || 100));
    existing.expiresAt = input.expiresAt || null;
    existing.active = true;
    savePlatformDb(db);
    return { promo: existing };
  }
  const promo: PromoCodeRecord = {
    code,
    type: input.type,
    value: Math.round(input.value),
    maxUses: Math.max(1, Math.round(input.maxUses || 100)),
    usedCount: 0,
    expiresAt: input.expiresAt || null,
    active: true,
    createdAt: new Date().toISOString(),
  };
  db.promos.unshift(promo);
  savePlatformDb(db);
  return { promo };
}

export function deletePromo(code: string): boolean {
  const db = loadPlatformDb();
  const prevLen = db.promos.length;
  db.promos = db.promos.filter((p) => p.code !== code.toUpperCase());
  savePlatformDb(db);
  return db.promos.length < prevLen;
}

export function evaluatePromoDiscount(
  codeRaw: string | undefined,
  subtotalNpr: number
): { valid: boolean; code: string | null; discountNpr: number; error?: string } {
  const code = (codeRaw || '').trim().toUpperCase();
  if (!code) return { valid: true, code: null, discountNpr: 0 };
  const db = loadPlatformDb();
  const promo = db.promos.find((p) => p.code === code && p.active);
  if (!promo) return { valid: false, code: null, discountNpr: 0, error: 'Promo code is invalid or inactive.' };
  if (promo.expiresAt && new Date(promo.expiresAt).getTime() < Date.now()) {
    return { valid: false, code: null, discountNpr: 0, error: 'Promo code has expired.' };
  }
  if (promo.usedCount >= promo.maxUses) {
    return { valid: false, code: null, discountNpr: 0, error: 'Promo code usage limit has been reached.' };
  }
  const discount =
    promo.type === 'percent' ? Math.round((subtotalNpr * promo.value) / 100) : Math.round(promo.value);
  return {
    valid: true,
    code: promo.code,
    discountNpr: Math.min(subtotalNpr, Math.max(0, discount)),
  };
}

function incrementPromoUse(code: string | null): void {
  if (!code) return;
  const db = loadPlatformDb();
  const promo = db.promos.find((p) => p.code === code);
  if (promo) {
    promo.usedCount += 1;
    savePlatformDb(db);
  }
}

// ---------- QR Payment Methods (eSewa, Khalti, Prime Bank) ----------
export function getEsewaServerCredentials(): {
  env: 'production' | 'sandbox';
  productCode: string;
  secretKey: string;
  apiConfigured: boolean;
  usingSandboxFallback: boolean;
} {
  const env = process.env.ESEWA_ENV === 'production' ? 'production' : 'sandbox';
  const envProductCode = (process.env.ESEWA_PRODUCT_CODE || '').trim();
  const envSecretKey = (process.env.ESEWA_SECRET_KEY || '').trim();
  if (envProductCode && envSecretKey) {
    return {
      env,
      productCode: envProductCode,
      secretKey: envSecretKey,
      apiConfigured: true,
      usingSandboxFallback: false,
    };
  }
  if (env === 'sandbox') {
    const sandboxSecret = ['8gBm/:&', 'EnhH.1/q'].join('');
    return {
      env: 'sandbox',
      productCode: envProductCode || 'EPAYTEST',
      secretKey: envSecretKey || sandboxSecret,
      apiConfigured: true,
      usingSandboxFallback: true,
    };
  }
  return {
    env: 'production',
    productCode: envProductCode,
    secretKey: envSecretKey,
    apiConfigured: false,
    usingSandboxFallback: false,
  };
}

export function getEsewaGatewayStatus() {
  const creds = getEsewaServerCredentials();
  return {
    provider: 'esewa' as const,
    configured: creds.apiConfigured,
    apiConfigured: creds.apiConfigured,
    mode: creds.apiConfigured ? ('dynamic_api' as const) : ('static_qr' as const),
    env: creds.env,
    usingSandboxFallback: creds.usingSandboxFallback,
    qrImageUrl: ESEWA_STATIC_QR_PATH,
    merchantName: (process.env.ESEWA_MERCHANT_NAME || '').trim(),
    merchantId: (process.env.ESEWA_MERCHANT_ID || '').trim(),
    formUrl:
      creds.env === 'production'
        ? 'https://epay.esewa.com.np/api/epay/main/v2/form'
        : 'https://rc-epay.esewa.com.np/api/epay/main/v2/form',
    statusUrl:
      creds.env === 'production'
        ? 'https://epay.esewa.com.np/api/epay/transaction/status/'
        : 'https://rc-epay.esewa.com.np/api/epay/transaction/status/',
    notice: creds.apiConfigured
      ? creds.usingSandboxFallback
        ? 'eSewa sandbox verification active (EPAYTEST).'
        : `eSewa ePay v2 (${creds.env}) verification is active.`
      : 'Scan the eSewa QR code and submit your transaction reference for confirmation.',
  };
}

export function getKhaltiGatewayStatus() {
  const env = process.env.KHALTI_ENV === 'production' ? 'production' : 'sandbox';
  const secretKey = (process.env.KHALTI_SECRET_KEY || '').trim();
  const apiConfigured = Boolean(secretKey);
  return {
    provider: 'khalti' as const,
    configured: apiConfigured,
    apiConfigured,
    mode: apiConfigured ? ('dynamic_api' as const) : ('static_qr' as const),
    env,
    lookupUrl:
      env === 'production'
        ? 'https://a.khalti.com/api/v2/epayment/lookup/'
        : 'https://dev.khalti.com/api/v2/epayment/lookup/',
  };
}

export function getPaymentMethods() {
  const esewa = getEsewaGatewayStatus();
  return [
    {
      id: 'esewa' as const,
      label: 'eSewa',
      subtitle: 'eSewa QR',
      merchantName: '',
      accountId: '',
      qrImageUrl: ESEWA_STATIC_QR_PATH,
      apiConfigured: esewa.apiConfigured,
      mode: esewa.mode,
      instructions: '',
    },
  ];
}

export function getPaymentMethodLabel(provider: PaymentProvider): string {
  if (provider === 'khalti') return 'Khalti QR';
  if (provider === 'bank') return 'Bank QR';
  return 'eSewa QR';
}

export function getOrCreateEsewaOrder(input: {
  userId: string;
  planId: PlanId;
  provider?: PaymentProvider;
  subtotalNpr: number;
  discountNpr: number;
  promoCode: string | null;
  apiConfigured: boolean;
}): { payment: PaymentRecord; reused: boolean } {
  expireStalePayments();
  const db = loadPlatformDb();
  const now = Date.now();
  const provider: PaymentProvider = normalizePaymentProvider(input.provider);
  const totalNpr = Math.max(0, input.subtotalNpr - input.discountNpr);

  // Reuse an unexpired pending order for the exact same user, plan, provider, and total amount
  const existing = db.payments.find(
    (p) =>
      p.userId === input.userId &&
      p.planId === input.planId &&
      p.provider === provider &&
      p.totalNpr === totalNpr &&
      p.promoCode === input.promoCode &&
      (p.status === 'pending' || p.status === 'processing') &&
      new Date(p.expiresAt).getTime() > now
  );
  if (existing) {
    db.verificationLogs.unshift({
      id: crypto.randomUUID(),
      at: new Date(now).toISOString(),
      paymentId: existing.id,
      orderRef: existing.externalRef,
      userId: input.userId,
      event: 'order_reused',
      status: 'info',
      message: `Reused active pending order ${existing.invoiceNumber} (${getPaymentMethodLabel(provider)}).`,
      details: { planId: input.planId, provider, totalNpr },
    });
    if (db.verificationLogs.length > MAX_LOGS) db.verificationLogs.length = MAX_LOGS;
    savePlatformDb(db);
    return { payment: existing, reused: true };
  }

  // Expire any older pending orders for this user when they switch plan/method/amount
  for (const old of db.payments) {
    if (old.userId === input.userId && (old.status === 'pending' || old.status === 'processing')) {
      old.status = 'expired';
      old.verificationStatus = 'expired';
      old.note = 'Replaced by a newer checkout order.';
    }
  }

  const prefix = provider === 'khalti' ? 'KHL' : provider === 'bank' ? 'BNK' : 'ESW';
  const externalRef = `EM-${prefix}-${Date.now()}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  const invoiceNumber = `EMP-${new Date().getFullYear()}-${String(db.payments.length + 1001)}`;
  const isDynamicApi = provider === 'esewa' && input.apiConfigured;
  const record: PaymentRecord = {
    id: crypto.randomUUID(),
    invoiceNumber,
    userId: input.userId,
    customerAccountId: input.userId,
    planId: input.planId,
    provider,
    subtotalNpr: input.subtotalNpr,
    discountNpr: input.discountNpr,
    totalNpr,
    promoCode: input.promoCode,
    status: 'pending',
    verificationStatus: isDynamicApi ? 'awaiting_payment' : 'awaiting_merchant_api',
    externalRef,
    providerTxnId: null,
    expiresAt: new Date(now + PAYMENT_TTL_MS).toISOString(),
    note: isDynamicApi
      ? 'Awaiting eSewa payment.'
      : `Awaiting ${getPaymentMethodLabel(provider)} payment confirmation.`,
    verificationSnapshot: null,
    createdAt: new Date(now).toISOString(),
    verifiedAt: null,
    refundedAt: null,
  };
  db.payments.unshift(record);
  db.verificationLogs.unshift({
    id: crypto.randomUUID(),
    at: new Date(now).toISOString(),
    paymentId: record.id,
    orderRef: record.externalRef,
    userId: record.userId,
    event: 'order_created',
    status: 'info',
    message: `Created ${getPaymentMethodLabel(provider)} order ${record.invoiceNumber} for ${record.planId} (NPR ${record.totalNpr}).`,
    details: { provider, mode: isDynamicApi ? 'dynamic_api' : 'static_qr', expiresAt: record.expiresAt },
  });
  if (db.verificationLogs.length > MAX_LOGS) db.verificationLogs.length = MAX_LOGS;
  savePlatformDb(db);
  return { payment: record, reused: false };
}

export function getPaymentById(id: string): PaymentRecord | null {
  expireStalePayments();
  return loadPlatformDb().payments.find((p) => p.id === id) || null;
}

export function getPaymentByRef(externalRef: string): PaymentRecord | null {
  expireStalePayments();
  return loadPlatformDb().payments.find((p) => p.externalRef === externalRef) || null;
}

export function findPaymentByProviderTxnId(txnId: string): PaymentRecord | null {
  const clean = txnId.trim();
  if (!clean) return null;
  return (
    loadPlatformDb().payments.find(
      (p) => p.providerTxnId && p.providerTxnId.trim().toLowerCase() === clean.toLowerCase()
    ) || null
  );
}

export function listPaymentsForUser(userId: string): PaymentRecord[] {
  expireStalePayments();
  return loadPlatformDb().payments.filter((p) => p.userId === userId);
}

export function listAllPayments(): PaymentRecord[] {
  expireStalePayments();
  return loadPlatformDb().payments;
}

export function setPaymentStatus(
  paymentId: string,
  status: PaymentStatus,
  verificationStatus: VerificationStatus,
  note?: string | null
): PaymentRecord | null {
  const db = loadPlatformDb();
  const target = db.payments.find((p) => p.id === paymentId);
  if (!target) return null;
  target.status = status;
  target.verificationStatus = verificationStatus;
  if (note !== undefined) target.note = note;
  savePlatformDb(db);
  return target;
}

export function recordManualReferenceNote(
  paymentId: string,
  refNote: string
): { payment?: PaymentRecord; duplicate?: boolean; error?: string } {
  const db = loadPlatformDb();
  const target = db.payments.find((p) => p.id === paymentId);
  if (!target || target.status === 'successful' || target.status === 'refunded') {
    return { error: 'This order cannot be updated.' };
  }
  const cleanRef = refNote.trim().slice(0, 120);
  const normalizedRef = cleanRef.toLowerCase();
  const alreadyUsed = db.payments.find(
    (p) =>
      p.id !== target.id &&
      p.status !== 'failed' &&
      p.status !== 'expired' &&
      p.providerTxnId &&
      p.providerTxnId.trim().toLowerCase() === normalizedRef
  );
  if (alreadyUsed) {
    db.verificationLogs.unshift({
      id: crypto.randomUUID(),
      at: new Date().toISOString(),
      paymentId: target.id,
      orderRef: target.externalRef,
      userId: target.userId,
      event: 'duplicate_txn',
      status: 'error',
      message: `Rejected duplicate eSewa reference "${cleanRef}" (already linked to ${alreadyUsed.invoiceNumber}).`,
      details: { duplicateOf: alreadyUsed.invoiceNumber },
    });
    if (db.verificationLogs.length > MAX_LOGS) db.verificationLogs.length = MAX_LOGS;
    savePlatformDb(db);
    return {
      duplicate: true,
      error: 'This transaction reference has already been used on another order.',
    };
  }
  target.providerTxnId = cleanRef;
  target.verificationStatus = 'awaiting_merchant_api';
  target.note =
    'Customer recorded an eSewa reference for verification. Subscription activates only after server confirmation succeeds.';
  db.verificationLogs.unshift({
    id: crypto.randomUUID(),
    at: new Date().toISOString(),
    paymentId: target.id,
    orderRef: target.externalRef,
    userId: target.userId,
    event: 'manual_ref_logged',
    status: 'warning',
    message: `Logged unverified customer reference for ${target.invoiceNumber}. Did NOT auto-activate.`,
    details: { refNote: target.providerTxnId },
  });
  if (db.verificationLogs.length > MAX_LOGS) db.verificationLogs.length = MAX_LOGS;
  savePlatformDb(db);
  return { payment: target };
}

export function finalizeEsewaPayment(
  paymentId: string,
  outcome: 'successful' | 'failed' | 'expired',
  meta: {
    providerTxnId?: string | null;
    note?: string | null;
    snapshot?: Record<string, unknown> | null;
  }
): { payment?: PaymentRecord; subscription?: UserSubscription; duplicate?: boolean; error?: string } {
  const db = loadPlatformDb();
  const target = db.payments.find((p) => p.id === paymentId);
  if (!target) return { error: 'Payment order not found.' };

  // Idempotency guard: already successful
  if (target.status === 'successful') {
    return { payment: target, subscription: getUserSubscription(target.userId) };
  }

  // Strict duplicate provider transaction ID check across all orders
  if (outcome === 'successful' && meta.providerTxnId) {
    const cleanTxn = meta.providerTxnId.trim().toLowerCase();
    const dup = db.payments.find(
      (p) =>
        p.id !== target.id &&
        p.status === 'successful' &&
        p.providerTxnId &&
        p.providerTxnId.trim().toLowerCase() === cleanTxn
    );
    if (dup) {
      db.verificationLogs.unshift({
        id: crypto.randomUUID(),
        at: new Date().toISOString(),
        paymentId: target.id,
        orderRef: target.externalRef,
        userId: target.userId,
        event: 'duplicate_txn',
        status: 'error',
        message: `Blocked duplicate eSewa transaction ${meta.providerTxnId} (already used on ${dup.invoiceNumber}).`,
        details: { duplicateOf: dup.invoiceNumber },
      });
      if (db.verificationLogs.length > MAX_LOGS) db.verificationLogs.length = MAX_LOGS;
      savePlatformDb(db);
      return { duplicate: true, error: 'Duplicate transaction ID detected; activation blocked.' };
    }
  }

  target.status = outcome;
  target.verificationStatus =
    outcome === 'successful' ? 'verified' : outcome === 'expired' ? 'expired' : 'rejected';
  target.providerTxnId = meta.providerTxnId ?? target.providerTxnId;
  target.note = meta.note ?? target.note;
  target.verificationSnapshot = meta.snapshot ?? null;
  if (outcome === 'successful') {
    target.verifiedAt = new Date().toISOString();
  }
  savePlatformDb(db);

  if (outcome === 'successful') {
    incrementPromoUse(target.promoCode);
    const subscription = activateSubscription(
      target.userId,
      target.planId,
      `Activated automatically via verified eSewa invoice ${target.invoiceNumber}`,
      {
        durationDays: 30,
        paymentReference: target.providerTxnId || target.externalRef,
        paymentStatus: 'successful',
      }
    );
    appendVerificationLog({
      paymentId: target.id,
      orderRef: target.externalRef,
      userId: target.userId,
      event: 'verify_success',
      status: 'success',
      message: `Authoritatively verified eSewa payment ${target.invoiceNumber} (NPR ${target.totalNpr}) -> activated ${target.planId}.`,
      details: { providerTxnId: target.providerTxnId, planId: target.planId },
    });
    return { payment: target, subscription };
  }

  appendVerificationLog({
    paymentId: target.id,
    orderRef: target.externalRef,
    userId: target.userId,
    event: outcome === 'expired' ? 'order_expired' : 'verify_failed',
    status: 'warning',
    message: `Order ${target.invoiceNumber} marked ${outcome}: ${target.note || 'Verification did not succeed.'}`,
    details: meta.snapshot ?? null,
  });
  return { payment: target };
}

export function refundPayment(
  paymentId: string,
  adminId: string,
  reason: string
): { payment?: PaymentRecord; downgraded?: boolean; error?: string } {
  const db = loadPlatformDb();
  const target = db.payments.find((p) => p.id === paymentId);
  if (!target) return { error: 'Payment record not found.' };
  if (target.status !== 'successful') {
    return { error: 'Only successful payments can be marked as refunded.' };
  }
  target.status = 'refunded';
  target.verificationStatus = 'refunded';
  target.refundedAt = new Date().toISOString();
  target.note = `Refunded by administrator: ${reason.trim().slice(0, 180) || 'Refund processed.'}`;
  savePlatformDb(db);

  let downgraded = false;
  const sub = getUserSubscription(target.userId);
  if (
    sub.paymentReference &&
    (sub.paymentReference === target.providerTxnId || sub.paymentReference === target.externalRef)
  ) {
    activateSubscription(
      target.userId,
      'BASIC',
      `Downgraded to BASIC after refund of invoice ${target.invoiceNumber}`,
      { paymentReference: target.externalRef, paymentStatus: 'refunded' }
    );
    downgraded = true;
  }

  appendVerificationLog({
    paymentId: target.id,
    orderRef: target.externalRef,
    userId: target.userId,
    event: 'refunded',
    status: 'warning',
    message: `Admin ${adminId} marked invoice ${target.invoiceNumber} as refunded${downgraded ? ' and downgraded user to BASIC' : ''}.`,
    details: { reason },
  });
  return { payment: target, downgraded };
}

export function approvePaymentByAdmin(
  paymentId: string,
  adminUsername: string,
  note: string
): { payment?: PaymentRecord; subscription?: UserSubscription; error?: string } {
  const db = loadPlatformDb();
  const target = db.payments.find((p) => p.id === paymentId);
  if (!target) return { error: 'Payment order not found.' };
  if (target.status === 'successful') {
    return { payment: target, subscription: getUserSubscription(target.userId) };
  }
  if (target.status === 'refunded') {
    return { error: 'Refunded orders cannot be approved.' };
  }

  target.status = 'successful';
  target.verificationStatus = 'verified';
  target.verifiedAt = new Date().toISOString();
  target.note = `Verified by admin @${adminUsername}: ${note.trim().slice(0, 180) || 'Payment confirmed.'}`;
  savePlatformDb(db);

  incrementPromoUse(target.promoCode);
  const subscription = activateSubscription(
    target.userId,
    target.planId,
    `Activated after admin confirmed ${getPaymentMethodLabel(target.provider)} invoice ${target.invoiceNumber}`,
    {
      durationDays: 30,
      paymentReference: target.providerTxnId || target.externalRef,
      paymentStatus: 'successful',
    }
  );
  appendVerificationLog({
    paymentId: target.id,
    orderRef: target.externalRef,
    userId: target.userId,
    event: 'manual_approved',
    status: 'success',
    message: `Admin @${adminUsername} approved ${getPaymentMethodLabel(target.provider)} invoice ${target.invoiceNumber} (NPR ${target.totalNpr}) -> ${target.planId}.`,
    details: { provider: target.provider, providerTxnId: target.providerTxnId, note },
  });
  return { payment: target, subscription };
}

export function signEsewaPayload(
  totalAmount: number,
  transactionUuid: string,
  productCode: string,
  secretKey: string
): string {
  const message = `total_amount=${totalAmount},transaction_uuid=${transactionUuid},product_code=${productCode}`;
  return crypto.createHmac('sha256', secretKey).update(message, 'utf8').digest('base64');
}

export function verifyEsewaCallbackSignature(
  payload: Record<string, unknown>,
  secretKey: string
): boolean {
  const signedFieldsRaw = typeof payload.signed_field_names === 'string' ? payload.signed_field_names : '';
  const receivedSignature = typeof payload.signature === 'string' ? payload.signature.trim() : '';
  if (!signedFieldsRaw || !receivedSignature || !secretKey) return false;

  const fields = signedFieldsRaw
    .split(',')
    .map((f) => f.trim())
    .filter(Boolean);
  if (fields.length === 0 || fields.includes('signature')) return false;

  const message = fields.map((f) => `${f}=${String(payload[f] ?? '')}`).join(',');
  const expected = crypto.createHmac('sha256', secretKey).update(message, 'utf8').digest('base64');
  const expectedBuf = Buffer.from(expected, 'utf8');
  const receivedBuf = Buffer.from(receivedSignature, 'utf8');
  if (expectedBuf.length !== receivedBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, receivedBuf);
}

// ---------- Support Requests ----------
export function createSupportTicket(input: {
  userId: string;
  username: string;
  email: string;
  subject: string;
  category: SupportTicket['category'];
  message: string;
  priority: 'standard' | 'priority';
}): SupportTicket {
  const db = loadPlatformDb();
  const now = new Date().toISOString();
  const ticket: SupportTicket = {
    id: crypto.randomUUID(),
    userId: input.userId,
    username: input.username,
    email: input.email,
    subject: input.subject.trim().slice(0, 120),
    category: input.category,
    message: input.message.trim().slice(0, 1500),
    priority: input.priority,
    status: 'open',
    adminNote: null,
    createdAt: now,
    updatedAt: now,
  };
  db.supportTickets.unshift(ticket);
  savePlatformDb(db);
  return ticket;
}

export function listSupportTicketsForUser(userId: string): SupportTicket[] {
  return loadPlatformDb().supportTickets.filter((t) => t.userId === userId);
}

export function listAllSupportTickets(): SupportTicket[] {
  return loadPlatformDb().supportTickets;
}

export function updateSupportTicket(
  id: string,
  patch: { status?: SupportTicket['status']; adminNote?: string }
): SupportTicket | null {
  const db = loadPlatformDb();
  const target = db.supportTickets.find((t) => t.id === id);
  if (!target) return null;
  if (patch.status && ['open', 'in_progress', 'resolved'].includes(patch.status)) {
    target.status = patch.status;
  }
  if (typeof patch.adminNote === 'string') {
    target.adminNote = patch.adminNote.trim().slice(0, 600);
  }
  target.updatedAt = new Date().toISOString();
  savePlatformDb(db);
  return target;
}

// ---------- Public Viewer Links ----------
export function createViewerLink(input: {
  ownerUserId: string;
  title: string;
  description: string;
  resolution: string;
  fps: number;
}): ViewerLinkRecord {
  const db = loadPlatformDb();
  const token = crypto.randomBytes(9).toString('base64url');
  const link: ViewerLinkRecord = {
    token,
    ownerUserId: input.ownerUserId,
    title: input.title.trim().slice(0, 100) || 'Exclusive Mirror Live Session',
    description: input.description.trim().slice(0, 300),
    resolution: input.resolution,
    fps: input.fps,
    active: true,
    views: 0,
    createdAt: new Date().toISOString(),
  };
  db.viewerLinks.unshift(link);
  savePlatformDb(db);
  return link;
}

export function listViewerLinksForUser(userId: string): ViewerLinkRecord[] {
  return loadPlatformDb().viewerLinks.filter((l) => l.ownerUserId === userId);
}

export function revokeViewerLink(token: string, ownerUserId: string, isAdmin: boolean): boolean {
  const db = loadPlatformDb();
  const target = db.viewerLinks.find((l) => l.token === token);
  if (!target) return false;
  if (!isAdmin && target.ownerUserId !== ownerUserId) return false;
  target.active = false;
  savePlatformDb(db);
  return true;
}

export function getPublicViewerLink(token: string): ViewerLinkRecord | null {
  const db = loadPlatformDb();
  const target = db.viewerLinks.find((l) => l.token === token && l.active);
  if (!target) return null;
  target.views += 1;
  savePlatformDb(db);
  return target;
}
