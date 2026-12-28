import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Ban,
  CreditCard,
  FileText,
  Gift,
  LifeBuoy,
  Loader2,
  RefreshCw,
  RotateCcw,
  Search,
  Settings2,
  Shield,
  ShieldCheck,
  Tag,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { AdminUpdatesPanel } from './AdminUpdatesPanel';
import type {
  AuthUser,
  PaymentRecord,
  PaymentStatus,
  PaymentVerificationLog,
  PlanDefinition,
  PlanId,
  PromoCodeRecord,
  SupportTicket,
  SystemAuditLog,
  UserSubscription,
} from '../types';

type AdminTab =
  | 'overview'
  | 'users'
  | 'plans'
  | 'payments'
  | 'verification-logs'
  | 'promos'
  | 'support'
  | 'logs'
  | 'security'
  | 'updates';

interface AdminUserRow extends AuthUser {
  subscription: UserSubscription;
}

interface AdminConsoleViewProps {
  authFetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
  onPolicyUpdated: () => Promise<void>;
  initialTab?: AdminTab;
}

const PAYMENT_FILTER_OPTIONS: Array<'all' | PaymentStatus> = [
  'all',
  'pending',
  'processing',
  'successful',
  'failed',
  'expired',
  'refunded',
];

const PAYMENT_STATUS_CLASSES: Record<PaymentStatus, string> = {
  pending: 'text-amber-300',
  processing: 'text-blue-300',
  successful: 'text-emerald-400',
  failed: 'text-rose-400',
  expired: 'text-slate-400',
  refunded: 'text-sky-300',
};

export const AdminConsoleView: React.FC<AdminConsoleViewProps> = ({
  authFetch,
  onNotify,
  onPolicyUpdated,
  initialTab,
}) => {
  const [tab, setTab] = useState<AdminTab>(initialTab ?? 'overview');

  useEffect(() => {
    if (initialTab) {
      setTab(initialTab);
    }
  }, [initialTab]);
  const [loading, setLoading] = useState(true);
  const [stats, setStats] = useState<Record<string, number>>({});
  const [policy, setPolicy] = useState({
    allowPublicRegistration: true,
    requireLoginOtpGlobal: false,
  });
  const [smtpConfigured, setSmtpConfigured] = useState(false);
  const [esewaApiConfigured, setEsewaApiConfigured] = useState(false);
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [userSearch, setUserSearch] = useState('');
  const [plans, setPlans] = useState<PlanDefinition[]>([]);
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [paymentFilter, setPaymentFilter] = useState<'all' | PaymentStatus>('all');
  const [verificationLogs, setVerificationLogs] = useState<PaymentVerificationLog[]>([]);
  const [promos, setPromos] = useState<PromoCodeRecord[]>([]);
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [logs, setLogs] = useState<SystemAuditLog[]>([]);

  // Promotional grant modal state
  const [grantTarget, setGrantTarget] = useState<AdminUserRow | null>(null);
  const [grantRole, setGrantRole] = useState<PlanId>('STANDARD');
  const [grantDays, setGrantDays] = useState('30');
  const [grantReason, setGrantReason] = useState('');
  const [grantBusy, setGrantBusy] = useState(false);

  // Refund modal state
  const [refundTarget, setRefundTarget] = useState<PaymentRecord | null>(null);
  const [refundReason, setRefundReason] = useState('');
  const [refundBusy, setRefundBusy] = useState(false);

  // Promo code creation form
  const [newPromoCode, setNewPromoCode] = useState('');
  const [newPromoType, setNewPromoType] = useState<'percent' | 'flat_npr'>('percent');
  const [newPromoVal, setNewPromoVal] = useState('20');
  const [newPromoMax, setNewPromoMax] = useState('50');

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [ov, us, pl, pa, vl, pr, su, lg] = await Promise.all([
        authFetch('/api/admin/overview'),
        authFetch('/api/admin/users'),
        authFetch('/api/admin/plans'),
        authFetch('/api/admin/payments'),
        authFetch('/api/admin/verification-logs?limit=200'),
        authFetch('/api/admin/promos'),
        authFetch('/api/admin/support'),
        authFetch('/api/admin/logs?limit=150'),
      ]);
      if (ov.ok) {
        const d = await ov.json();
        setStats(d.stats || {});
        if (d.settings) setPolicy(d.settings);
        setSmtpConfigured(Boolean(d.smtp?.configured));
        setEsewaApiConfigured(Boolean(d.esewa?.apiConfigured));
      }
      if (us.ok) setUsers((await us.json()).users || []);
      if (pl.ok) setPlans((await pl.json()).plans || []);
      if (pa.ok) setPayments((await pa.json()).payments || []);
      if (vl.ok) setVerificationLogs((await vl.json()).logs || []);
      if (pr.ok) setPromos((await pr.json()).promos || []);
      if (su.ok) setTickets((await su.json()).tickets || []);
      if (lg.ok) setLogs((await lg.json()).logs || []);
    } catch {
      onNotify('Failed to load admin console data.', 'error');
    } finally {
      setLoading(false);
    }
  }, [authFetch, onNotify]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    if (!q) return users;
    return users.filter(
      (u) =>
        u.username.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        u.displayName.toLowerCase().includes(q)
    );
  }, [users, userSearch]);

  const filteredPayments = useMemo(() => {
    if (paymentFilter === 'all') return payments;
    return payments.filter((p) => p.status === paymentFilter);
  }, [payments, paymentFilter]);

  const handleToggleSuspend = async (u: AdminUserRow) => {
    const res = await authFetch(`/api/admin/users/${encodeURIComponent(u.id)}/suspend`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ suspended: !u.suspended }),
    });
    const data = await res.json();
    if (!res.ok) {
      onNotify(data.error || 'Could not update user state.', 'error');
      return;
    }
    onNotify(`${u.suspended ? 'Restored' : 'Suspended'} @${u.username}.`, 'info');
    loadAll();
  };

  const handleToggleEmailVerified = async (u: AdminUserRow) => {
    const res = await authFetch(`/api/admin/users/${encodeURIComponent(u.id)}/verify-email`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ verified: !u.emailVerified }),
    });
    if (res.ok) {
      onNotify(`Updated email verification for @${u.username}.`, 'success');
      loadAll();
    }
  };

  const handleSubmitGrant = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!grantTarget) return;
    if (grantReason.trim().length < 4) {
      onNotify('Enter a clear reason for this promotional grant.', 'error');
      return;
    }
    setGrantBusy(true);
    try {
      const res = await authFetch(
        `/api/admin/users/${encodeURIComponent(grantTarget.id)}/subscription`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            planId: grantRole,
            durationDays: Math.max(1, Math.min(365, Number(grantDays) || 30)),
            reason: grantReason.trim(),
          }),
        }
      );
      const data = await res.json();
      if (!res.ok) {
        onNotify(data.error || 'Could not update subscription role.', 'error');
        return;
      }
      onNotify(
        `Granted ${grantRole.replace('_', ' ')} (${grantDays}d) to @${grantTarget.username}.`,
        'success'
      );
      setGrantTarget(null);
      setGrantReason('');
      loadAll();
    } finally {
      setGrantBusy(false);
    }
  };

  const handleSavePlan = async (plan: PlanDefinition) => {
    const res = await authFetch(`/api/admin/plans/${plan.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: plan.name,
        priceNpr: Number(plan.priceNpr),
        active: plan.active,
      }),
    });
    if (res.ok) {
      onNotify(`Updated ${plan.name} plan pricing (NPR ${plan.priceNpr}).`, 'success');
      loadAll();
    }
  };

  const [approvingId, setApprovingId] = useState<string | null>(null);

  const handleApprovePayment = async (pay: PaymentRecord) => {
    setApprovingId(pay.id);
    try {
      const res = await authFetch(
        `/api/admin/payments/${encodeURIComponent(pay.id)}/approve`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ note: 'Confirmed by admin' }),
        }
      );
      const data = await res.json();
      if (!res.ok) {
        onNotify(data.error || 'Could not approve payment.', 'error');
        return;
      }
      onNotify(`Approved ${pay.invoiceNumber} — ${pay.planId.replace('_', ' ')} activated.`, 'success');
      loadAll();
    } finally {
      setApprovingId(null);
    }
  };

  const handleConfirmRefund = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!refundTarget) return;
    setRefundBusy(true);
    try {
      const res = await authFetch(
        `/api/admin/payments/${encodeURIComponent(refundTarget.id)}/refund`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            reason: refundReason.trim() || 'Refunded by administrator',
          }),
        }
      );
      const data = await res.json();
      if (!res.ok) {
        onNotify(data.error || 'Could not refund payment.', 'error');
        return;
      }
      onNotify(
        `Marked ${refundTarget.invoiceNumber} refunded${
          data.downgraded ? ' and downgraded account to BASIC' : ''
        }.`,
        'info'
      );
      setRefundTarget(null);
      setRefundReason('');
      loadAll();
    } finally {
      setRefundBusy(false);
    }
  };

  const handleCreatePromo = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await authFetch('/api/admin/promos', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        code: newPromoCode.trim(),
        type: newPromoType,
        value: Number(newPromoVal),
        maxUses: Number(newPromoMax) || 50,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      onNotify(data.error || 'Could not save promo code.', 'error');
      return;
    }
    setNewPromoCode('');
    onNotify(`Saved promo code ${data.promo.code}.`, 'success');
    loadAll();
  };

  const handleDeletePromo = async (code: string) => {
    const res = await authFetch(`/api/admin/promos/${encodeURIComponent(code)}`, {
      method: 'DELETE',
    });
    if (res.ok) {
      onNotify(`Deleted promo ${code}.`, 'info');
      loadAll();
    }
  };

  const handleUpdateTicket = async (id: string, status: SupportTicket['status'], adminNote: string) => {
    const res = await authFetch(`/api/admin/support/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status, adminNote }),
    });
    if (res.ok) {
      onNotify('Support ticket updated.', 'success');
      loadAll();
    }
  };

  const handleSavePolicy = async (next: typeof policy) => {
    const res = await authFetch('/api/admin/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(next),
    });
    if (res.ok) {
      setPolicy((await res.json()).settings);
      await onPolicyUpdated();
      onNotify('Security policy updated.', 'success');
    }
  };

  const tabs: Array<{ id: AdminTab; label: string; icon: React.ReactNode }> = [
    { id: 'overview', label: 'Overview', icon: <Activity className="h-3.5 w-3.5" /> },
    { id: 'users', label: 'Users', icon: <Users className="h-3.5 w-3.5" /> },
    { id: 'plans', label: 'Plans', icon: <Settings2 className="h-3.5 w-3.5" /> },
    { id: 'payments', label: 'eSewa Payments', icon: <CreditCard className="h-3.5 w-3.5" /> },
    { id: 'verification-logs', label: 'Verification Logs', icon: <ShieldCheck className="h-3.5 w-3.5" /> },
    { id: 'promos', label: 'Promos', icon: <Tag className="h-3.5 w-3.5" /> },
    { id: 'support', label: 'Support', icon: <LifeBuoy className="h-3.5 w-3.5" /> },
    { id: 'logs', label: 'Audit Logs', icon: <FileText className="h-3.5 w-3.5" /> },
    { id: 'security', label: 'Security', icon: <Shield className="h-3.5 w-3.5" /> },
    { id: 'updates', label: 'Updates & Releases', icon: <RefreshCw className="h-3.5 w-3.5" /> },
  ];

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-1 overflow-x-auto rounded-xl bg-[#081322] p-1.5 panel-border">
        {tabs.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition ${
              tab === item.id
                ? 'bg-[#0EA5E9] text-white'
                : 'text-[#94A3B8] hover:text-white hover:bg-white/5'
            }`}
          >
            {item.icon}
            {item.label}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-20 text-sm text-[#94A3B8] gap-2">
          <Loader2 className="h-4 w-4 animate-spin text-blue-500" />
          Loading admin console…
        </div>
      ) : (
        <>
          {tab === 'overview' && (
            <div className="space-y-6">
              <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
                {[
                  { label: 'Total Users', value: stats.totalUsers ?? 0 },
                  { label: 'Verified Revenue', value: `NPR ${(stats.verifiedRevenueNpr ?? 0).toLocaleString()}` },
                  { label: 'Active Paid Roles', value: stats.activePaidSubscriptions ?? 0 },
                  { label: 'Pending / Processing', value: stats.pendingPaymentsCount ?? 0 },
                  { label: 'Successful Payments', value: stats.successfulPaymentsCount ?? 0 },
                  { label: 'Failed / Expired Txns', value: stats.failedPaymentsCount ?? 0 },
                  { label: 'Expired Subscriptions', value: stats.expiredSubscriptions ?? 0 },
                  { label: 'Open Support Tickets', value: stats.openTicketsCount ?? 0 },
                ].map((k) => (
                  <div key={k.label} className="rounded-xl bg-[#081322] p-4 panel-border">
                    <p className="text-xs text-[#94A3B8]">{k.label}</p>
                    <p className="mt-1.5 font-mono text-xl font-semibold tabular-nums text-white">
                      {k.value}
                    </p>
                  </div>
                ))}
              </div>

              <div className="rounded-xl bg-[#081322] p-4 panel-border flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="flex items-center gap-2">
                  <ShieldCheck className={`h-4 w-4 ${esewaApiConfigured ? 'text-emerald-400' : 'text-amber-400'}`} />
                  <span className="text-[#CBD5E1]">
                    eSewa Verification Mode:{' '}
                    <strong className="text-white">
                      {esewaApiConfigured ? 'Authoritative ePay v2 API Active' : 'Static QR Only (Needs Merchant API Keys)'}
                    </strong>
                  </span>
                </div>
                {!esewaApiConfigured && (
                  <span className="font-mono text-[11px] text-amber-300">
                    Automatic verification service not connected yet
                  </span>
                )}
              </div>

              <div className="rounded-xl bg-[#081322] p-5 panel-border space-y-3">
                <h3 className="text-sm font-semibold text-white">Recent System Activity</h3>
                {logs.length === 0 ? (
                  <p className="text-xs text-[#64748B]">No events logged yet.</p>
                ) : (
                  <div className="space-y-2 text-xs">
                    {logs.slice(0, 10).map((lg) => (
                      <div key={lg.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[#050B16] px-3 py-2 panel-border">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="font-mono text-[10px] uppercase text-[#38BDF8]">{lg.category}</span>
                          <span className="text-[#CBD5E1] truncate">{lg.message}</span>
                        </div>
                        <span className="font-mono text-[11px] tabular-nums text-[#64748B]">
                          {new Date(lg.at).toLocaleString()}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === 'users' && (
            <div className="rounded-xl bg-[#081322] p-5 panel-border space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h3 className="text-sm font-semibold text-white">Customers &amp; Roles ({filteredUsers.length})</h3>
                <div className="relative w-full sm:w-64">
                  <Search className="h-3.5 w-3.5 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={userSearch}
                    onChange={(e) => setUserSearch(e.target.value)}
                    placeholder="Search user or email..."
                    className="w-full rounded-lg bg-[#050B16] pl-8 pr-3 py-1.5 text-xs text-white placeholder-[#475569] panel-border"
                  />
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-white/8 text-[#64748B]">
                      <th className="py-2 pr-3 font-medium">Customer</th>
                      <th className="py-2 pr-3 font-medium">Access</th>
                      <th className="py-2 pr-3 font-medium">Email</th>
                      <th className="py-2 pr-3 font-medium">Subscription Role</th>
                      <th className="py-2 pr-3 font-medium">Expires / Renewal</th>
                      <th className="py-2 pr-3 font-medium">Account</th>
                      <th className="py-2 text-right font-medium">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.06]">
                    {filteredUsers.map((u) => {
                      const subRole = u.subscription?.role || u.subscription?.planId || 'BASIC';
                      return (
                        <tr key={u.id} className="h-12">
                          <td className="pr-3">
                            <p className="font-medium text-white">{u.displayName}</p>
                            <p className="font-mono text-[11px] text-[#64748B]">@{u.username} · {u.email}</p>
                          </td>
                          <td className="pr-3 font-mono uppercase text-[10px] text-[#38BDF8]">{u.role}</td>
                          <td className="pr-3">
                            <button
                              type="button"
                              onClick={() => handleToggleEmailVerified(u)}
                              className={`text-[11px] font-medium cursor-pointer ${
                                u.emailVerified ? 'text-emerald-400' : 'text-amber-400'
                              }`}
                            >
                              {u.emailVerified ? 'Verified' : 'Mark Verified'}
                            </button>
                          </td>
                          <td className="pr-3">
                            <span className="font-mono text-[11px] text-white">
                              {subRole.replace('_', ' ')}
                            </span>
                            <span className="block font-mono text-[10px] text-[#64748B] uppercase">
                              {u.subscription?.status || 'active'}
                            </span>
                          </td>
                          <td className="pr-3 font-mono text-[11px] text-[#94A3B8]">
                            {u.subscription?.expiresAt
                              ? new Date(u.subscription.expiresAt).toLocaleDateString()
                              : 'Never'}
                            <span className="block text-[10px] text-[#64748B] uppercase">
                              {u.subscription?.renewalStatus || 'none'}
                            </span>
                          </td>
                          <td className="pr-3">
                            <span className={u.suspended ? 'text-rose-400' : 'text-emerald-400'}>
                              {u.suspended ? 'Suspended' : 'Active'}
                            </span>
                          </td>
                          <td className="text-right whitespace-nowrap space-x-2">
                            <button
                              type="button"
                              onClick={() => {
                                setGrantTarget(u);
                                setGrantRole(subRole);
                                setGrantDays('30');
                                setGrantReason('');
                              }}
                              className="inline-flex items-center gap-1 rounded px-2.5 py-1 bg-blue-500/15 hover:bg-blue-500/25 border border-blue-500/30 text-[11px] text-blue-300 cursor-pointer"
                            >
                              <Gift className="h-3 w-3" />
                              Grant Role
                            </button>
                            <button
                              type="button"
                              onClick={() => handleToggleSuspend(u)}
                              className="inline-flex items-center gap-1 rounded px-2.5 py-1 bg-[#112540] hover:bg-[#1E2940] text-[11px] text-[#E2E8F0] panel-border cursor-pointer"
                            >
                              <Ban className="h-3 w-3" />
                              {u.suspended ? 'Restore' : 'Suspend'}
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {tab === 'plans' && (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {plans.map((p) => (
                <div key={p.id} className="rounded-xl bg-[#081322] p-5 panel-border space-y-3 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-xs uppercase text-[#38BDF8]">{p.id}</span>
                    {p.id !== 'BASIC' && (
                      <label className="inline-flex items-center gap-1.5 text-[#CBD5E1] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={p.active}
                          onChange={(e) =>
                            setPlans((prev) =>
                              prev.map((x) => (x.id === p.id ? { ...x, active: e.target.checked } : x))
                            )
                          }
                          className="h-3.5 w-3.5 accent-[#0EA5E9]"
                        />
                        Active
                      </label>
                    )}
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <label className="text-[#94A3B8]">
                      Display Name
                      <input
                        type="text"
                        value={p.name}
                        onChange={(e) =>
                          setPlans((prev) =>
                            prev.map((x) => (x.id === p.id ? { ...x, name: e.target.value } : x))
                          )
                        }
                        className="mt-1 w-full rounded-lg bg-[#050B16] px-3 py-1.5 text-white panel-border"
                      />
                    </label>
                    <label className="text-[#94A3B8]">
                      Price (NPR / 30d)
                      <input
                        type="number"
                        min={0}
                        value={p.priceNpr}
                        onChange={(e) =>
                          setPlans((prev) =>
                            prev.map((x) => (x.id === p.id ? { ...x, priceNpr: Number(e.target.value) } : x))
                          )
                        }
                        className="mt-1 w-full rounded-lg bg-[#050B16] px-3 py-1.5 font-mono tabular-nums text-white panel-border"
                      />
                    </label>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleSavePlan(p)}
                    className="rounded-lg bg-[#0EA5E9] hover:bg-[#0284C7] px-4 py-1.5 text-xs font-medium text-white cursor-pointer"
                  >
                    Save Plan Pricing
                  </button>
                </div>
              ))}
            </div>
          )}

          {tab === 'payments' && (
            <div className="rounded-xl bg-[#081322] p-5 panel-border space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-white">QR Payments ({filteredPayments.length})</h3>
                <div className="flex flex-wrap gap-1.5">
                  {PAYMENT_FILTER_OPTIONS.map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setPaymentFilter(f)}
                      className={`rounded-md px-2.5 py-1 text-xs capitalize cursor-pointer ${
                        paymentFilter === f
                          ? 'bg-[#0EA5E9] text-white'
                          : 'bg-[#050B16] text-[#94A3B8] panel-border'
                      }`}
                    >
                      {f}
                    </button>
                  ))}
                </div>
              </div>
              {filteredPayments.length === 0 ? (
                <p className="text-xs text-[#64748B] py-4">No orders match this status.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-white/8 text-[#64748B]">
                        <th className="py-2 pr-3 font-medium">Invoice / Ref</th>
                        <th className="py-2 pr-3 font-medium">Method</th>
                        <th className="py-2 pr-3 font-medium">Customer</th>
                        <th className="py-2 pr-3 font-medium">Role</th>
                        <th className="py-2 pr-3 font-medium">Amount</th>
                        <th className="py-2 pr-3 font-medium">Status</th>
                        <th className="py-2 text-right font-medium">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.06]">
                      {filteredPayments.map((pay) => (
                        <tr key={pay.id} className="h-12">
                          <td className="pr-3">
                            <p className="font-mono text-white">{pay.invoiceNumber}</p>
                            <p className="font-mono text-[10px] text-[#64748B]">
                              {pay.providerTxnId || pay.externalRef}
                            </p>
                          </td>
                          <td className="pr-3 uppercase font-mono text-[10px] text-[#CBD5E1]">
                            {pay.provider === 'khalti' ? 'Khalti' : pay.provider === 'bank' ? 'Bank' : 'eSewa'}
                          </td>
                          <td className="pr-3 text-[#CBD5E1]">
                            {pay.userSummary?.username || pay.userId.slice(0, 8)}
                          </td>
                          <td className="pr-3 font-mono text-[#CBD5E1]">
                            {pay.planId.replace('_', ' ')}
                          </td>
                          <td className="pr-3 font-mono tabular-nums text-white">
                            NPR {pay.totalNpr.toLocaleString()}
                          </td>
                          <td className="pr-3">
                            <span className={`font-mono text-[10px] uppercase ${PAYMENT_STATUS_CLASSES[pay.status] || 'text-[#CBD5E1]'}`}>
                              {pay.status}
                            </span>
                          </td>
                          <td className="text-right whitespace-nowrap">
                            {pay.status === 'successful' ? (
                              <button
                                type="button"
                                onClick={() => {
                                  setRefundTarget(pay);
                                  setRefundReason('');
                                }}
                                className="inline-flex items-center gap-1 rounded bg-sky-500/15 border border-sky-400/30 px-2.5 py-1 text-[11px] text-sky-300 cursor-pointer"
                              >
                                <RotateCcw className="h-3 w-3" />
                                Refund
                              </button>
                            ) : pay.status === 'pending' || pay.status === 'processing' ? (
                              <button
                                type="button"
                                disabled={approvingId === pay.id}
                                onClick={() => handleApprovePayment(pay)}
                                className="inline-flex items-center gap-1 rounded bg-emerald-600/20 border border-emerald-500/35 px-2.5 py-1 text-[11px] text-emerald-300 hover:bg-emerald-600/30 disabled:opacity-50 cursor-pointer"
                              >
                                <ShieldCheck className="h-3 w-3" />
                                {approvingId === pay.id ? 'Approving…' : 'Approve'}
                              </button>
                            ) : (
                              <span className="text-[#64748B]">—</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {tab === 'verification-logs' && (
            <div className="rounded-xl bg-[#081322] p-5 panel-border space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-white">
                  Payment Verification Logs ({verificationLogs.length})
                </h3>
                <span className="text-[11px] text-[#64748B]">
                  Tracks eSewa API checks, amount mismatches, duplicates, expirations &amp; refunds
                </span>
              </div>
              {verificationLogs.length === 0 ? (
                <p className="text-xs text-[#64748B] py-4">No verification events recorded yet.</p>
              ) : (
                <div className="max-h-[520px] overflow-y-auto space-y-1.5 text-xs">
                  {verificationLogs.map((vl) => (
                    <div
                      key={vl.id}
                      className="flex flex-wrap items-start justify-between gap-2 rounded-lg bg-[#050B16] px-3 py-2.5 panel-border"
                    >
                      <div className="space-y-0.5 min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`font-mono text-[10px] uppercase ${
                              vl.status === 'error'
                                ? 'text-rose-400'
                                : vl.status === 'warning'
                                  ? 'text-amber-400'
                                  : vl.status === 'success'
                                    ? 'text-emerald-400'
                                    : 'text-blue-400'
                            }`}
                          >
                            {vl.event}
                          </span>
                          {vl.orderRef && (
                            <span className="font-mono text-[10px] text-[#64748B]">
                              {vl.orderRef}
                            </span>
                          )}
                        </div>
                        <p className="text-[#CBD5E1]">{vl.message}</p>
                      </div>
                      <span className="font-mono text-[11px] tabular-nums text-[#64748B] shrink-0">
                        {new Date(vl.at).toLocaleString()}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {tab === 'promos' && (
            <div className="rounded-xl bg-[#081322] p-5 panel-border space-y-5">
              <form onSubmit={handleCreatePromo} className="grid grid-cols-1 sm:grid-cols-5 gap-2.5 text-xs">
                <input
                  type="text"
                  required
                  value={newPromoCode}
                  onChange={(e) => setNewPromoCode(e.target.value.toUpperCase())}
                  placeholder="CODE (e.g. NEPAL20)"
                  className="sm:col-span-2 rounded-lg bg-[#050B16] px-3 py-2 font-mono text-white panel-border"
                />
                <select
                  value={newPromoType}
                  onChange={(e) => setNewPromoType(e.target.value as 'percent' | 'flat_npr')}
                  className="rounded-lg bg-[#050B16] px-3 py-2 text-white panel-border"
                >
                  <option value="percent">% Off</option>
                  <option value="flat_npr">Flat NPR</option>
                </select>
                <input
                  type="number"
                  min={1}
                  required
                  value={newPromoVal}
                  onChange={(e) => setNewPromoVal(e.target.value)}
                  placeholder="Value"
                  className="rounded-lg bg-[#050B16] px-3 py-2 font-mono text-white panel-border"
                />
                <input
                  type="number"
                  min={1}
                  value={newPromoMax}
                  onChange={(e) => setNewPromoMax(e.target.value)}
                  placeholder="Max uses"
                  className="rounded-lg bg-[#050B16] px-3 py-2 font-mono text-white panel-border"
                />
                <button
                  type="submit"
                  className="sm:col-span-5 rounded-lg bg-[#0EA5E9] hover:bg-[#0284C7] px-4 py-2 font-medium text-white cursor-pointer"
                >
                  Create / Update Promo Code
                </button>
              </form>
              {promos.length === 0 ? (
                <p className="text-xs text-[#64748B]">No promo codes configured.</p>
              ) : (
                <div className="space-y-2 text-xs">
                  {promos.map((pr) => (
                    <div key={pr.code} className="flex items-center justify-between rounded-lg bg-[#050B16] px-3.5 py-2.5 panel-border">
                      <div>
                        <span className="font-mono font-semibold text-white">{pr.code}</span>
                        <span className="ml-3 text-[#94A3B8]">
                          {pr.type === 'percent' ? `${pr.value}% off` : `NPR ${pr.value} off`} ·{' '}
                          {pr.usedCount}/{pr.maxUses} used
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleDeletePromo(pr.code)}
                        className="text-rose-400 hover:text-rose-300 p-1 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {tab === 'support' && (
            <div className="rounded-xl bg-[#081322] p-5 panel-border space-y-3">
              <h3 className="text-sm font-semibold text-white">Support Requests ({tickets.length})</h3>
              {tickets.length === 0 ? (
                <p className="text-xs text-[#64748B] py-4">No support requests submitted yet.</p>
              ) : (
                <div className="space-y-3 text-xs">
                  {tickets.map((t) => (
                    <SupportTicketRow key={t.id} ticket={t} onUpdate={handleUpdateTicket} />
                  ))}
                </div>
              )}
            </div>
          )}

          {tab === 'logs' && (
            <div className="rounded-xl bg-[#081322] p-5 panel-border space-y-3">
              <h3 className="text-sm font-semibold text-white">System Audit Logs ({logs.length})</h3>
              <div className="max-h-[480px] overflow-y-auto space-y-1.5 text-xs">
                {logs.map((lg) => (
                  <div key={lg.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[#050B16] px-3 py-2 panel-border">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className={`font-mono text-[10px] uppercase ${
                          lg.severity === 'error'
                            ? 'text-rose-400'
                            : lg.severity === 'warning'
                              ? 'text-amber-400'
                              : 'text-blue-400'
                        }`}
                      >
                        {lg.category}
                      </span>
                      <span className="text-[#CBD5E1]">{lg.message}</span>
                    </div>
                    <span className="font-mono text-[11px] tabular-nums text-[#64748B]">
                      {new Date(lg.at).toLocaleString()}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {tab === 'security' && (
            <div className="rounded-xl bg-[#081322] p-6 panel-border space-y-4 text-xs max-w-xl">
              <h3 className="text-sm font-semibold text-white">Security &amp; Registration Policy</h3>
              <label className="flex items-center justify-between gap-4 rounded-xl bg-[#050B16] p-4 panel-border cursor-pointer">
                <div>
                  <p className="font-medium text-white">Allow Public Registration</p>
                  <p className="text-[#64748B] mt-0.5">
                    When disabled, only existing administrators can provision accounts.
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={policy.allowPublicRegistration}
                  onChange={(e) =>
                    handleSavePolicy({ ...policy, allowPublicRegistration: e.target.checked })
                  }
                  className="h-4 w-4 accent-[#0EA5E9]"
                />
              </label>

              <label className="flex items-center justify-between gap-4 rounded-xl bg-[#050B16] p-4 panel-border cursor-pointer">
                <div>
                  <p className="font-medium text-white">Require 6-Digit Gmail OTP on Every Login</p>
                  <p className="text-[#64748B] mt-0.5">
                    Enforces global email 2FA for all users.{' '}
                    {smtpConfigured
                      ? 'Active.'
                      : 'Currently unavailable.'}
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={policy.requireLoginOtpGlobal}
                  disabled={!smtpConfigured && !policy.requireLoginOtpGlobal}
                  onChange={(e) =>
                    handleSavePolicy({ ...policy, requireLoginOtpGlobal: e.target.checked })
                  }
                  className="h-4 w-4 accent-[#0EA5E9] disabled:opacity-40"
                />
              </label>
            </div>
          )}

          {tab === 'updates' && (
            <AdminUpdatesPanel
              authFetch={authFetch}
              onNotify={onNotify}
              onPolicyUpdated={onPolicyUpdated}
            />
          )}
        </>
      )}

      {/* Promotional Grant Modal */}
      {grantTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <form
            onSubmit={handleSubmitGrant}
            className="w-full max-w-md rounded-2xl border border-white/[0.1] bg-[#081322] p-6 shadow-2xl space-y-4 text-xs"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="font-display text-base font-semibold text-white">
                  Grant Promotional Role
                </h3>
                <p className="text-[#94A3B8]">
                  @{grantTarget.username} ({grantTarget.email})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setGrantTarget(null)}
                className="text-[#94A3B8] hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <label className="text-[#94A3B8]">
                Role
                <select
                  value={grantRole}
                  onChange={(e) => setGrantRole(e.target.value as PlanId)}
                  className="mt-1 w-full rounded-lg bg-[#050B16] px-3 py-2 text-white panel-border"
                >
                  <option value="BASIC">BASIC</option>
                  <option value="STANDARD">STANDARD</option>
                  <option value="PRO">PRO</option>
                  <option value="PRO_MAX">PRO MAX</option>
                </select>
              </label>
              <label className="text-[#94A3B8]">
                Duration (Days)
                <input
                  type="number"
                  min={1}
                  max={365}
                  value={grantDays}
                  onChange={(e) => setGrantDays(e.target.value)}
                  className="mt-1 w-full rounded-lg bg-[#050B16] px-3 py-2 font-mono text-white panel-border"
                />
              </label>
            </div>
            <label className="block text-[#94A3B8]">
              Reason (mandatory for audit log)
              <input
                type="text"
                required
                minLength={4}
                maxLength={180}
                value={grantReason}
                onChange={(e) => setGrantReason(e.target.value)}
                placeholder="e.g. Launch creator giveaway or verified settlement"
                className="mt-1 w-full rounded-lg bg-[#050B16] px-3 py-2 text-white placeholder-[#475569] panel-border"
              />
            </label>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setGrantTarget(null)}
                className="rounded-lg bg-[#112540] px-4 py-2 text-[#E2E8F0] panel-border cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={grantBusy}
                className="rounded-lg bg-[#0EA5E9] hover:bg-[#0284C7] disabled:opacity-50 px-4 py-2 font-medium text-white cursor-pointer"
              >
                {grantBusy ? 'Granting…' : 'Confirm Grant'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Refund Confirmation Modal */}
      {refundTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <form
            onSubmit={handleConfirmRefund}
            className="w-full max-w-md rounded-2xl border border-white/[0.1] bg-[#081322] p-6 shadow-2xl space-y-4 text-xs"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="font-display text-base font-semibold text-white">
                  Mark Payment Refunded
                </h3>
                <p className="text-[#94A3B8]">
                  {refundTarget.invoiceNumber} · NPR {refundTarget.totalNpr.toLocaleString()}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRefundTarget(null)}
                className="text-[#94A3B8] hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-amber-300">
              If this invoice activated the customer&apos;s current subscription, their account will immediately downgrade to BASIC while preserving payment history.
            </p>
            <label className="block text-[#94A3B8]">
              Refund Reason
              <input
                type="text"
                maxLength={180}
                value={refundReason}
                onChange={(e) => setRefundReason(e.target.value)}
                placeholder="e.g. Customer requested refund within 24 hours"
                className="mt-1 w-full rounded-lg bg-[#050B16] px-3 py-2 text-white placeholder-[#475569] panel-border"
              />
            </label>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setRefundTarget(null)}
                className="rounded-lg bg-[#112540] px-4 py-2 text-[#E2E8F0] panel-border cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={refundBusy}
                className="rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-50 px-4 py-2 font-medium text-white cursor-pointer"
              >
                {refundBusy ? 'Refunding…' : 'Confirm Refund'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

const SupportTicketRow: React.FC<{
  ticket: SupportTicket;
  onUpdate: (id: string, status: SupportTicket['status'], note: string) => Promise<void>;
}> = ({ ticket, onUpdate }) => {
  const [status, setStatus] = useState<SupportTicket['status']>(ticket.status);
  const [note, setNote] = useState(ticket.adminNote || '');
  return (
    <div className="rounded-lg bg-[#050B16] p-4 panel-border space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <span className="font-semibold text-white">{ticket.subject}</span>
          <span className="ml-2 text-[#64748B]">
            @{ticket.username} ({ticket.email}) · {ticket.category}
          </span>
        </div>
        <span
          className={`font-mono text-[10px] uppercase ${
            ticket.priority === 'priority' ? 'text-sky-400' : 'text-[#94A3B8]'
          }`}
        >
          {ticket.priority}
        </span>
      </div>
      <p className="text-[#CBD5E1]">{ticket.message}</p>
      <div className="flex flex-wrap gap-2 pt-2 border-t border-white/6">
        <select
          value={status}
          onChange={(e) => setStatus(e.target.value as SupportTicket['status'])}
          className="rounded bg-[#081322] px-2.5 py-1.5 text-white panel-border"
        >
          <option value="open">Open</option>
          <option value="in_progress">In Progress</option>
          <option value="resolved">Resolved</option>
        </select>
        <input
          type="text"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Admin response note..."
          className="flex-1 min-w-[180px] rounded bg-[#081322] px-3 py-1.5 text-white placeholder-[#475569] panel-border"
        />
        <button
          type="button"
          onClick={() => onUpdate(ticket.id, status, note)}
          className="rounded bg-[#0EA5E9] hover:bg-[#0284C7] px-3.5 py-1.5 font-medium text-white cursor-pointer"
        >
          Update
        </button>
      </div>
    </div>
  );
};
