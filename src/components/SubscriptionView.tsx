import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Building2,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Crown,
  ExternalLink,
  Loader2,
  Printer,
  QrCode,
  Receipt,
  RefreshCw,
  Tag,
  Wallet,
  X,
} from 'lucide-react';
import { toFriendlyMessage } from '../lib/friendlyMessage';
import type {
  EsewaGatewayStatus,
  PaymentMethodOption,
  PaymentProvider,
  PaymentRecord,
  PaymentStatus,
  PlanDefinition,
  PlanId,
  UserSubscription,
} from '../types';

interface SubscriptionViewProps {
  authFetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  preselectedPlan?: PlanId | null;
  onSubscriptionChanged: () => Promise<void>;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

interface InvoicePayload {
  invoice: PaymentRecord;
  plan: PlanDefinition;
  customer: { displayName: string; email: string; username: string } | null;
  currency: string;
}

interface ActiveOrderState {
  mode: 'esewa_api' | 'static_qr';
  payment: PaymentRecord;
  plan: PlanDefinition;
  method: PaymentMethodOption;
  esewaForm: { formUrl: string; fields: Record<string, string> } | null;
}

const FALLBACK_METHODS: PaymentMethodOption[] = [
  {
    id: 'esewa',
    label: 'eSewa',
    subtitle: 'Digital Wallet QR',
    merchantName: 'Susma Kumari Shrestha',
    accountId: '9804202225',
    qrImageUrl: '/assets/aistudio/IMG-20261223-WA0002_ba09a5fa.jpg',
    apiConfigured: false,
    mode: 'static_qr',
    instructions: 'Scan with the eSewa app and enter your Order ID in remarks.',
  },
  {
    id: 'khalti',
    label: 'Khalti',
    subtitle: 'Khalti by IME QR',
    merchantName: 'Sohan shrestha',
    accountId: '9804202225',
    qrImageUrl: '/assets/aistudio/IMG-20261223-WA0001_d30c46e5.jpg',
    apiConfigured: false,
    mode: 'static_qr',
    instructions: 'Scan with the Khalti app and enter your Order ID in remarks.',
  },
  {
    id: 'bank',
    label: 'Bank',
    subtitle: 'Prime Commercial Bank',
    merchantName: 'Prime Commercial Bank Ltd.',
    accountId: 'Mobile Banking QR',
    qrImageUrl: '/assets/aistudio/IMG-20261223-WA0003_7816ceaf.jpg',
    apiConfigured: false,
    mode: 'static_qr',
    instructions: 'Scan with any NepalPay or mobile banking app and enter your Order ID in remarks.',
  },
];

const PAYMENT_STATUS_META: Record<
  PaymentStatus,
  { label: string; className: string }
> = {
  pending: { label: 'Pending', className: 'text-amber-300 bg-amber-500/10 border-amber-500/25' },
  processing: { label: 'Processing', className: 'text-blue-300 bg-blue-500/10 border-blue-500/25' },
  successful: { label: 'Paid', className: 'text-emerald-300 bg-emerald-500/10 border-emerald-500/25' },
  failed: { label: 'Failed', className: 'text-rose-300 bg-rose-500/10 border-rose-500/25' },
  expired: { label: 'Expired', className: 'text-slate-300 bg-slate-500/10 border-slate-500/25' },
  refunded: { label: 'Refunded', className: 'text-sky-300 bg-sky-500/10 border-sky-400/25' },
};

const METHOD_BADGE: Record<PaymentProvider, string> = {
  esewa: 'text-emerald-300 bg-emerald-500/10 border-emerald-500/25',
  khalti: 'text-sky-300 bg-sky-500/10 border-sky-400/25',
  bank: 'text-sky-300 bg-sky-500/10 border-sky-500/25',
};

const METHOD_NAME: Record<PaymentProvider, string> = {
  esewa: 'eSewa QR',
  khalti: 'Khalti QR',
  bank: 'Bank QR',
};

function formatCountdown(msRemaining: number): string {
  if (msRemaining <= 0) return '00:00';
  const totalSec = Math.floor(msRemaining / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export const SubscriptionView: React.FC<SubscriptionViewProps> = ({
  authFetch,
  preselectedPlan,
  onSubscriptionChanged,
  onNotify,
}) => {
  const [loading, setLoading] = useState(true);
  const [plans, setPlans] = useState<PlanDefinition[]>([]);
  const [subscription, setSubscription] = useState<UserSubscription | null>(null);
  const [effectivePlan, setEffectivePlan] = useState<PlanDefinition | null>(null);
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [paymentMethods, setPaymentMethods] = useState<PaymentMethodOption[]>(FALLBACK_METHODS);

  // Checkout modal state
  const [checkoutPlan, setCheckoutPlan] = useState<PlanDefinition | null>(null);
  const [selectedProvider, setSelectedProvider] = useState<PaymentProvider>('esewa');
  const [promoCode, setPromoCode] = useState('');
  const [promoResult, setPromoResult] = useState<{
    valid: boolean;
    code: string;
    discountNpr: number;
    totalNpr: number;
  } | null>(null);
  const [promoError, setPromoError] = useState<string | null>(null);
  const [checkingOut, setCheckingOut] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);

  // Active QR Order state
  const [activeOrder, setActiveOrder] = useState<ActiveOrderState | null>(null);
  const [nowTs, setNowTs] = useState(() => Date.now());
  const [verifying, setVerifying] = useState(false);
  const [statusFeedback, setStatusFeedback] = useState<{
    tone: 'info' | 'error' | 'success';
    text: string;
  } | null>(null);

  const [refNote, setRefNote] = useState('');
  const [savingRef, setSavingRef] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const [activeInvoice, setActiveInvoice] = useState<InvoicePayload | null>(null);
  const [busyAction, setBusyAction] = useState(false);

  const getMethod = useCallback(
    (id: PaymentProvider): PaymentMethodOption =>
      paymentMethods.find((m) => m.id === id) ||
      FALLBACK_METHODS.find((m) => m.id === id) ||
      FALLBACK_METHODS[0],
    [paymentMethods]
  );

  const loadBilling = useCallback(async () => {
    setLoading(true);
    try {
      const res = await authFetch('/api/subscriptions/me');
      if (res.ok) {
        const data = await res.json();
        setPlans(data.plans || []);
        setSubscription(data.subscription || null);
        setEffectivePlan(data.effectivePlan || null);
        setPayments(data.payments || []);
        if (Array.isArray(data.paymentMethods) && data.paymentMethods.length > 0) {
          setPaymentMethods(data.paymentMethods as PaymentMethodOption[]);
        } else if (data.esewa) {
          const e = data.esewa as EsewaGatewayStatus;
          setPaymentMethods((prev) =>
            prev.map((m) =>
              m.id === 'esewa'
                ? {
                    ...m,
                    merchantName: e.merchantName,
                    accountId: e.merchantId,
                    qrImageUrl: e.qrImageUrl,
                    apiConfigured: e.apiConfigured,
                    mode: e.mode,
                  }
                : m
            )
          );
        }
      }
    } catch {
      onNotify('Unable to load billing right now.', 'error');
    } finally {
      setLoading(false);
    }
  }, [authFetch, onNotify]);

  useEffect(() => {
    loadBilling();
  }, [loadBilling]);

  useEffect(() => {
    if (!activeOrder) return;
    if (!['pending', 'processing'].includes(activeOrder.payment.status)) return;
    const id = window.setInterval(() => setNowTs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [activeOrder]);

  // Automatic payment detection: poll backend every 5s while an order is pending/processing
  // so completed eSewa/Khalti payments or admin confirmations upgrade the plan immediately.
  useEffect(() => {
    if (!activeOrder) return;
    if (!['pending', 'processing'].includes(activeOrder.payment.status)) return;
    const orderRef = activeOrder.payment.externalRef;
    let cancelled = false;

    const checkOnce = async () => {
      if (cancelled || document.visibilityState !== 'visible') return;
      try {
        const res = await authFetch('/api/payments/auto-check', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ orderRef }),
        });
        if (!res.ok || cancelled) return;
        const data = await res.json();
        if (data?.verified && data?.payment) {
          setActiveOrder((prev) =>
            prev && prev.payment.externalRef === orderRef
              ? { ...prev, payment: data.payment as PaymentRecord }
              : prev
          );
          setStatusFeedback({
            tone: 'success',
            text: `Payment confirmed. Your ${activeOrder.plan.name} plan is now active.`,
          });
          onNotify(`Payment confirmed! Upgraded to ${activeOrder.plan.name}.`, 'success');
          await Promise.all([loadBilling(), onSubscriptionChanged()]);
        } else if (data?.status === 'expired' && data?.payment) {
          setActiveOrder((prev) =>
            prev && prev.payment.externalRef === orderRef
              ? { ...prev, payment: data.payment as PaymentRecord }
              : prev
          );
        }
      } catch {
        // Silent retry on next interval
      }
    };

    const pollId = window.setInterval(() => {
      void checkOnce();
    }, 5000);
    return () => {
      cancelled = true;
      window.clearInterval(pollId);
    };
  }, [activeOrder, authFetch, loadBilling, onSubscriptionChanged, onNotify]);

  useEffect(() => {
    if (!preselectedPlan || plans.length === 0 || preselectedPlan === 'BASIC') return;
    const match = plans.find((p) => p.id === preselectedPlan && p.active);
    if (match && match.id !== (effectivePlan?.id || subscription?.role)) {
      setCheckoutPlan(match);
    }
  }, [preselectedPlan, plans, effectivePlan?.id, subscription?.role]);

  // Handle eSewa callback return parameters
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const paymentEvent = params.get('payment');
    if (!paymentEvent) return;

    const cleanUrl = () => {
      const url = new URL(window.location.href);
      url.searchParams.delete('payment');
      url.searchParams.delete('data');
      url.searchParams.delete('order');
      url.searchParams.delete('status');
      window.history.replaceState({}, '', url.pathname + url.search);
    };

    if (paymentEvent === 'esewa_failed') {
      const orderRef = params.get('order') || '';
      cleanUrl();
      (async () => {
        if (orderRef) {
          await authFetch('/api/payments/esewa/mark-failed', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ orderRef }),
          });
        }
        onNotify('Payment was cancelled.', 'error');
        await loadBilling();
      })();
      return;
    }

    if (paymentEvent === 'esewa_return') {
      const dataParam = params.get('data') || '';
      cleanUrl();
      (async () => {
        const res = await authFetch('/api/payments/esewa/verify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ data: dataParam }),
        });
        const out = await res.json();
        if (res.ok && out.verified) {
          onNotify('Payment confirmed. Your plan is active.', 'success');
          await Promise.all([loadBilling(), onSubscriptionChanged()]);
        } else {
          onNotify(out.error || 'Payment could not be verified.', 'error');
          await loadBilling();
        }
      })();
    }
  }, [authFetch, loadBilling, onSubscriptionChanged, onNotify]);

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1600);
    } catch {
      onNotify('Copy failed.', 'error');
    }
  };

  const handleValidatePromo = async () => {
    if (!checkoutPlan || !promoCode.trim()) return;
    setPromoError(null);
    setPromoResult(null);
    try {
      const res = await authFetch('/api/subscriptions/validate-promo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ planId: checkoutPlan.id, code: promoCode.trim() }),
      });
      const data = await res.json();
      if (!res.ok) {
        setPromoError(data.error || 'Invalid promo code.');
        return;
      }
      setPromoResult(data);
    } catch {
      setPromoError('Could not validate code.');
    }
  };

  const submitEsewaForm = (formUrl: string, fields: Record<string, string>) => {
    const form = document.createElement('form');
    form.method = 'POST';
    form.action = formUrl;
    Object.entries(fields).forEach(([k, v]) => {
      const input = document.createElement('input');
      input.type = 'hidden';
      input.name = k;
      input.value = v;
      form.appendChild(input);
    });
    document.body.appendChild(form);
    form.submit();
  };

  const handleCreateOrder = async () => {
    if (!checkoutPlan) return;
    setCheckingOut(true);
    setCheckoutError(null);
    setStatusFeedback(null);
    try {
      const res = await authFetch('/api/payments/initiate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          planId: checkoutPlan.id,
          provider: selectedProvider,
          promoCode: promoResult?.code || promoCode.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setCheckoutError(data.error || 'Unable to start payment.');
        return;
      }

      if (data.mode === 'instant-promo') {
        onNotify(`${checkoutPlan.name} plan activated.`, 'success');
        setCheckoutPlan(null);
        setActiveOrder(null);
        await Promise.all([loadBilling(), onSubscriptionChanged()]);
        return;
      }

      const list: PaymentMethodOption[] = Array.isArray(data.paymentMethods)
        ? data.paymentMethods
        : paymentMethods;
      if (Array.isArray(data.paymentMethods)) setPaymentMethods(list);
      const payment = data.payment as PaymentRecord;
      const method =
        list.find((m) => m.id === payment.provider) || getMethod(selectedProvider);

      setActiveOrder({
        mode: data.mode === 'esewa_api' ? 'esewa_api' : 'static_qr',
        payment,
        plan: data.plan as PlanDefinition,
        method,
        esewaForm: data.esewaForm || null,
      });
      setNowTs(Date.now());
      setRefNote('');
      await loadBilling();
    } catch {
      setCheckoutError('Network error. Please try again.');
    } finally {
      setCheckingOut(false);
    }
  };

  const handleOpenExistingOrder = async (paymentId: string) => {
    setCheckoutError(null);
    setStatusFeedback(null);
    try {
      const res = await authFetch(`/api/payments/esewa/order/${encodeURIComponent(paymentId)}`);
      const data = await res.json();
      if (!res.ok) {
        onNotify(data.error || 'Order not found.', 'error');
        return;
      }
      const list: PaymentMethodOption[] = Array.isArray(data.paymentMethods)
        ? data.paymentMethods
        : paymentMethods;
      if (Array.isArray(data.paymentMethods)) setPaymentMethods(list);
      const payment = data.payment as PaymentRecord;
      const method = list.find((m) => m.id === payment.provider) || getMethod(payment.provider);
      setSelectedProvider(payment.provider);
      setCheckoutPlan(data.plan as PlanDefinition);
      setActiveOrder({
        mode: payment.provider === 'esewa' && method.apiConfigured ? 'esewa_api' : 'static_qr',
        payment,
        plan: data.plan as PlanDefinition,
        method,
        esewaForm: null,
      });
      setNowTs(Date.now());
    } catch {
      onNotify('Network error loading order.', 'error');
    }
  };

  const handleVerifyOrder = async () => {
    if (!activeOrder) return;
    setVerifying(true);
    setStatusFeedback(null);
    try {
      const res = await authFetch('/api/payments/esewa/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderRef: activeOrder.payment.externalRef }),
      });
      const data = await res.json();
      if (data.payment) {
        setActiveOrder((prev) =>
          prev ? { ...prev, payment: data.payment as PaymentRecord } : prev
        );
      }
      if (res.ok && data.verified) {
        setStatusFeedback({ tone: 'success', text: 'Payment confirmed. Your plan is now active.' });
        await Promise.all([loadBilling(), onSubscriptionChanged()]);
      } else if (data.code === 'PENDING_VERIFICATION' || data.status === 'processing') {
        setStatusFeedback({
          tone: 'info',
          text: data.message || 'Pending confirmation. Save your transaction reference below.',
        });
      } else {
        setStatusFeedback({
          tone: 'error',
          text: data.error || 'Could not confirm this payment yet.',
        });
        await loadBilling();
      }
    } catch {
      setStatusFeedback({ tone: 'error', text: 'Network error. Please try again.' });
    } finally {
      setVerifying(false);
    }
  };

  const handleRecordRefNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeOrder || !refNote.trim()) return;
    setSavingRef(true);
    setStatusFeedback(null);
    try {
      const res = await authFetch('/api/payments/esewa/record-ref', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          paymentId: activeOrder.payment.id,
          reference: refNote.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setStatusFeedback({ tone: 'error', text: data.error || 'Could not save reference.' });
        return;
      }
      setActiveOrder((prev) =>
        prev ? { ...prev, payment: data.payment as PaymentRecord } : prev
      );
      setRefNote('');
      setStatusFeedback({
        tone: 'success',
        text: data.message || 'Reference saved. Your plan activates once confirmed.',
      });
      await loadBilling();
    } catch {
      setStatusFeedback({ tone: 'error', text: 'Network error. Please try again.' });
    } finally {
      setSavingRef(false);
    }
  };

  const handleDowngradeBasic = async () => {
    setBusyAction(true);
    try {
      const res = await authFetch('/api/subscriptions/downgrade', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ planId: 'BASIC' }),
      });
      if (!res.ok) {
        const data = await res.json();
        onNotify(data.error || 'Could not change plan.', 'error');
        return;
      }
      onNotify('Switched to BASIC plan.', 'info');
      await Promise.all([loadBilling(), onSubscriptionChanged()]);
    } finally {
      setBusyAction(false);
    }
  };

  const handleCancelRenewal = async () => {
    setBusyAction(true);
    try {
      const res = await authFetch('/api/subscriptions/cancel-renewal', { method: 'POST' });
      if (res.ok) {
        onNotify('Auto-renewal turned off.', 'info');
        await Promise.all([loadBilling(), onSubscriptionChanged()]);
      }
    } finally {
      setBusyAction(false);
    }
  };

  const handleOpenInvoice = async (paymentId: string) => {
    const res = await authFetch(`/api/payments/invoices/${encodeURIComponent(paymentId)}`);
    if (!res.ok) {
      onNotify('Receipt unavailable.', 'error');
      return;
    }
    setActiveInvoice((await res.json()) as InvoicePayload);
  };

  const activeOrderRemainingMs = useMemo(() => {
    if (!activeOrder) return 0;
    return Math.max(0, new Date(activeOrder.payment.expiresAt).getTime() - nowTs);
  }, [activeOrder, nowTs]);

  const activeOrderIsExpired =
    activeOrder !== null &&
    (activeOrder.payment.status === 'expired' ||
      (['pending', 'processing'].includes(activeOrder.payment.status) && activeOrderRemainingMs === 0));

  const closeCheckoutModal = () => {
    setCheckoutPlan(null);
    setActiveOrder(null);
    setCheckoutError(null);
    setStatusFeedback(null);
    setPromoError(null);
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20 text-sm text-[#94A3B8] gap-2">
        <Loader2 className="h-4 w-4 animate-spin text-blue-500" />
        Loading plans…
      </div>
    );
  }

  const currentRole = effectivePlan?.id || subscription?.role || 'BASIC';
  const finalTotalNpr = promoResult ? promoResult.totalNpr : checkoutPlan?.priceNpr ?? 0;
  const previewMethod = getMethod(selectedProvider);

  return (
    <div className="space-y-6">
      {/* Current Plan Summary */}
      <div className="rounded-xl bg-[#081322] p-5 panel-border flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3.5 min-w-0">
          <div className="h-10 w-10 rounded-xl bg-blue-500/15 border border-blue-500/25 flex items-center justify-center text-blue-400 shrink-0">
            <Crown className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-sm font-semibold text-white">
                {effectivePlan?.name || 'BASIC'} Plan
              </p>
              <span className="font-mono text-[10px] uppercase rounded px-1.5 py-0.5 bg-blue-500/10 border border-blue-500/25 text-blue-300">
                {subscription?.status || 'active'}
              </span>
            </div>
            <p className="mt-0.5 text-xs text-[#94A3B8]">
              {subscription?.expiresAt
                ? `Active through ${new Date(subscription.expiresAt).toLocaleDateString()}`
                : 'Free plan. Upgrade anytime using eSewa, Khalti, or Bank QR.'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {subscription && subscription.role !== 'BASIC' && !subscription.cancelAtPeriodEnd && (
            <button
              type="button"
              disabled={busyAction}
              onClick={handleCancelRenewal}
              className="rounded-lg bg-[#112540] hover:bg-[#1E2940] px-3.5 py-2 text-xs font-medium text-[#E2E8F0] panel-border disabled:opacity-50 cursor-pointer"
            >
              Cancel Renewal
            </button>
          )}
          {subscription && subscription.role !== 'BASIC' && (
            <button
              type="button"
              disabled={busyAction}
              onClick={handleDowngradeBasic}
              className="rounded-lg bg-[#2A141A] hover:bg-[#3A1B23] px-3.5 py-2 text-xs font-medium text-[#FCA5A5] panel-border disabled:opacity-50 cursor-pointer"
            >
              Switch to BASIC
            </button>
          )}
        </div>
      </div>

      {/* 4 Subscription Role Cards */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
        {plans.map((plan) => {
          const isCurrent = currentRole === plan.id;
          const isPro = plan.id === 'PRO';
          const isProMax = plan.id === 'PRO_MAX';
          return (
            <div
              key={plan.id}
              className={`flex flex-col rounded-xl bg-[#081322] p-5 transition ${
                isCurrent
                  ? 'accent-focus-border'
                  : isProMax
                    ? 'border border-emerald-500/35'
                    : isPro
                      ? 'border border-sky-400/35'
                      : 'panel-border'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="font-display text-base font-semibold text-white">{plan.name}</h3>
                  <p className="mt-0.5 text-xs text-[#64748B]">{plan.tagline}</p>
                </div>
                {isCurrent ? (
                  <span className="font-mono text-[10px] uppercase text-blue-300 bg-blue-500/10 border border-blue-500/25 rounded px-1.5 py-0.5 shrink-0">
                    Active
                  </span>
                ) : isProMax ? (
                  <span className="font-mono text-[10px] uppercase text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 rounded px-1.5 py-0.5 shrink-0">
                    Max
                  </span>
                ) : isPro ? (
                  <span className="font-mono text-[10px] uppercase text-sky-300 bg-sky-500/10 border border-sky-400/25 rounded px-1.5 py-0.5 shrink-0">
                    Popular
                  </span>
                ) : null}
              </div>

              <div className="mt-4 flex items-baseline gap-1">
                <span className="text-xs font-medium text-[#94A3B8]">NPR</span>
                <span className="font-mono text-2xl font-semibold tabular-nums text-white">
                  {plan.priceNpr.toLocaleString()}
                </span>
                <span className="text-xs text-[#64748B]">/month</span>
              </div>

              <div className="mt-3 flex flex-wrap gap-2 text-[11px] font-mono tabular-nums text-[#CBD5E1] pb-3 border-b border-white/8">
                <span>Max {plan.entitlements.maxResolution}</span>
                <span className="text-[#475569]">·</span>
                <span>{plan.entitlements.maxFps} FPS</span>
              </div>

              <ul className="mt-3 flex-1 space-y-2 text-xs text-[#CBD5E1]">
                {plan.features.map((feat) => (
                  <li key={feat} className="flex items-start gap-2">
                    <Check className="h-3.5 w-3.5 text-emerald-400 shrink-0 mt-0.5" />
                    <span>{feat}</span>
                  </li>
                ))}
              </ul>

              <div className="mt-5">
                {isCurrent ? (
                  <button
                    type="button"
                    disabled
                    className="w-full rounded-lg bg-[#112540] px-4 py-2 text-xs font-medium text-[#94A3B8] panel-border cursor-default"
                  >
                    Current Plan
                  </button>
                ) : plan.id === 'BASIC' ? (
                  <button
                    type="button"
                    disabled={busyAction}
                    onClick={handleDowngradeBasic}
                    className="w-full rounded-lg bg-[#112540] hover:bg-[#1E2940] px-4 py-2 text-xs font-medium text-[#E2E8F0] panel-border cursor-pointer"
                  >
                    Switch to BASIC
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={!plan.active}
                    onClick={() => {
                      setCheckoutPlan(plan);
                      setPromoCode('');
                      setPromoResult(null);
                      setPromoError(null);
                      setCheckoutError(null);
                      setStatusFeedback(null);
                      setActiveOrder(null);
                      setRefNote('');
                    }}
                    className={`w-full rounded-lg px-4 py-2 text-xs font-medium text-white disabled:opacity-50 cursor-pointer ${
                      isProMax
                        ? 'bg-[#059669] hover:bg-[#047857]'
                        : isPro
                          ? 'bg-[#0D9488] hover:bg-[#0F766E]'
                          : 'bg-[#0EA5E9] hover:bg-[#0284C7]'
                    }`}
                  >
                    {plan.active ? `Choose ${plan.name}` : 'Unavailable'}
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Accepted QR Payment Methods Showcase (All 3 Uploaded QR Photos) */}
      <div className="rounded-xl bg-[#081322] p-5 panel-border space-y-4">
        <div className="flex items-center gap-2">
          <QrCode className="h-4 w-4 text-emerald-400" />
          <h3 className="text-sm font-semibold text-white">Accepted Payment QRs (NPR)</h3>
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          {paymentMethods.map((m) => (
            <div
              key={m.id}
              className="rounded-xl bg-[#050B16] p-3.5 panel-border flex items-center gap-3.5"
            >
              <img
                src={m.qrImageUrl}
                alt={`${m.label} QR code`}
                className="h-20 w-20 rounded-lg border border-white/10 object-cover bg-white shrink-0"
              />
              <div className="min-w-0 space-y-1 text-xs">
                <div className="flex items-center gap-1.5">
                  {m.id === 'bank' ? (
                    <Building2 className="h-3.5 w-3.5 text-sky-400 shrink-0" />
                  ) : (
                    <Wallet className={`h-3.5 w-3.5 shrink-0 ${m.id === 'khalti' ? 'text-sky-400' : 'text-emerald-400'}`} />
                  )}
                  <span className="font-semibold text-white">{m.label}</span>
                </div>
                <p className="text-[#CBD5E1] truncate">{m.merchantName}</p>
                <p className="font-mono text-[11px] text-[#94A3B8] truncate">{m.accountId}</p>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Payment History & Receipts */}
      <div className="rounded-xl bg-[#081322] p-5 panel-border space-y-4">
        <div className="flex items-center gap-2">
          <Receipt className="h-4 w-4 text-[#38BDF8]" />
          <h3 className="text-sm font-semibold text-white">Payment History</h3>
        </div>
        {payments.length === 0 ? (
          <p className="text-xs text-[#64748B] py-4">No payments yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-white/8 text-[#64748B]">
                  <th className="py-2 pr-4 font-medium">Order / Invoice</th>
                  <th className="py-2 pr-4 font-medium">Method</th>
                  <th className="py-2 pr-4 font-medium">Plan</th>
                  <th className="py-2 pr-4 font-medium">Amount</th>
                  <th className="py-2 pr-4 font-medium">Status</th>
                  <th className="py-2 pr-4 font-medium">Date</th>
                  <th className="py-2 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {payments.map((pay) => {
                  const pMeta = PAYMENT_STATUS_META[pay.status] || PAYMENT_STATUS_META.pending;
                  const canResume = pay.status === 'pending' || pay.status === 'processing';
                  return (
                    <tr key={pay.id} className="h-11">
                      <td className="pr-4">
                        <p className="font-mono text-white">{pay.invoiceNumber}</p>
                        <p className="font-mono text-[10px] text-[#64748B]">{pay.externalRef}</p>
                      </td>
                      <td className="pr-4">
                        <span className={`inline-block font-mono text-[10px] uppercase rounded border px-1.5 py-0.5 ${METHOD_BADGE[pay.provider] || METHOD_BADGE.esewa}`}>
                          {METHOD_NAME[pay.provider] || 'eSewa QR'}
                        </span>
                      </td>
                      <td className="pr-4 font-mono text-[#CBD5E1]">{pay.planId.replace('_', ' ')}</td>
                      <td className="pr-4 font-mono tabular-nums text-white">
                        NPR {pay.totalNpr.toLocaleString()}
                      </td>
                      <td className="pr-4">
                        <span className={`inline-block font-mono text-[10px] uppercase rounded border px-1.5 py-0.5 ${pMeta.className}`}>
                          {pMeta.label}
                        </span>
                      </td>
                      <td className="pr-4 font-mono tabular-nums text-[#64748B]">
                        {new Date(pay.createdAt).toLocaleDateString()}
                      </td>
                      <td className="text-right whitespace-nowrap space-x-3">
                        {canResume && (
                          <button
                            type="button"
                            onClick={() => handleOpenExistingOrder(pay.id)}
                            className="text-emerald-400 hover:text-emerald-300 cursor-pointer"
                          >
                            Open QR
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleOpenInvoice(pay.id)}
                          className="text-blue-400 hover:text-blue-300 cursor-pointer"
                        >
                          Receipt
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Checkout Modal with eSewa, Khalti & Bank QR */}
      {checkoutPlan && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm">
          <div className="w-full max-w-2xl rounded-2xl border border-white/[0.1] bg-[#081322] p-6 shadow-2xl space-y-5 max-h-[92vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="font-display text-lg font-semibold text-white">
                  {activeOrder
                    ? `${activeOrder.method.label} QR — ${activeOrder.plan.name}`
                    : `Upgrade to ${checkoutPlan.name}`}
                </h2>
                <p className="text-xs text-[#94A3B8]">
                  30 days · NPR {finalTotalNpr.toLocaleString()}
                </p>
              </div>
              <button
                type="button"
                onClick={closeCheckoutModal}
                className="rounded-lg p-1.5 text-[#94A3B8] hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {!activeOrder ? (
              <div className="space-y-4 text-xs">
                {/* 3 Payment Method Selector */}
                <div className="grid grid-cols-3 gap-2.5">
                  {paymentMethods.map((m) => {
                    const active = selectedProvider === m.id;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => {
                          setSelectedProvider(m.id);
                          setCheckoutError(null);
                        }}
                        className={`rounded-xl p-3 text-left transition cursor-pointer ${
                          active
                            ? m.id === 'khalti'
                              ? 'bg-sky-500/15 border border-sky-400/50 text-white'
                              : m.id === 'bank'
                                ? 'bg-sky-500/15 border border-sky-500/50 text-white'
                                : 'bg-emerald-500/15 border border-emerald-500/50 text-white'
                            : 'bg-[#050B16] panel-border text-[#94A3B8] hover:text-white'
                        }`}
                      >
                        <p className="font-semibold text-sm">{m.label}</p>
                        <p className="text-[11px] opacity-80 truncate">{m.subtitle}</p>
                      </button>
                    );
                  })}
                </div>

                {/* Selected QR Preview */}
                <div className="flex flex-wrap items-center gap-4 rounded-xl bg-[#050B16] p-4 panel-border">
                  <img
                    src={previewMethod.qrImageUrl}
                    alt={`${previewMethod.label} QR`}
                    className="h-24 w-24 rounded-lg border border-white/10 object-cover bg-white shrink-0"
                  />
                  <div className="space-y-1 min-w-0 flex-1">
                    <p className="font-semibold text-white text-sm">{previewMethod.label} QR</p>
                    <p className="text-[#CBD5E1]">{previewMethod.merchantName}</p>
                    <p className="font-mono text-[#94A3B8]">{previewMethod.accountId}</p>
                  </div>
                </div>

                {/* Promo code */}
                <div className="flex gap-2">
                  <div className="relative flex-1">
                    <Tag className="h-3.5 w-3.5 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={promoCode}
                      onChange={(e) => setPromoCode(e.target.value.toUpperCase())}
                      placeholder="Promo code (optional)"
                      className="w-full rounded-lg bg-[#050B16] pl-8 pr-3 py-2 font-mono text-white placeholder-[#475569] panel-border"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={handleValidatePromo}
                    className="rounded-lg bg-[#112540] hover:bg-[#1E2940] px-3.5 py-2 font-medium text-white panel-border cursor-pointer"
                  >
                    Apply
                  </button>
                </div>
                {promoError && (
                  <p className="text-[#FBBF24] flex items-center gap-1.5">
                    <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                    {toFriendlyMessage(promoError, 'Promo code could not be applied.')}
                  </p>
                )}
                {promoResult && (
                  <p className="text-emerald-400 flex items-center gap-1.5">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    {promoResult.code} applied (-NPR {promoResult.discountNpr.toLocaleString()})
                  </p>
                )}

                {checkoutError && (
                  <div className="rounded-lg bg-[#111726]/95 panel-border border-[#F59E0B]/25 p-3 text-[#E2E8F0] flex items-start gap-2.5">
                    <AlertCircle className="h-4 w-4 text-[#FBBF24] shrink-0 mt-0.5" />
                    <span>{toFriendlyMessage(checkoutError, 'Unable to start checkout right now.')}</span>
                  </div>
                )}

                <button
                  type="button"
                  disabled={checkingOut}
                  onClick={handleCreateOrder}
                  className={`w-full inline-flex items-center justify-center gap-2 rounded-lg disabled:opacity-50 px-4 py-2.5 text-xs font-medium text-white cursor-pointer ${
                    selectedProvider === 'khalti'
                      ? 'bg-[#0D9488] hover:bg-[#0F766E]'
                      : selectedProvider === 'bank'
                        ? 'bg-[#0284C7] hover:bg-[#0369A1]'
                        : 'bg-[#059669] hover:bg-[#047857]'
                  }`}
                >
                  {checkingOut && <Loader2 className="h-4 w-4 animate-spin" />}
                  {finalTotalNpr === 0
                    ? 'Activate with Promo Code'
                    : `Continue with ${previewMethod.label} QR`}
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-12 gap-5 text-xs">
                {/* Left: Full QR Image */}
                <div className="md:col-span-5 flex flex-col items-center gap-3 rounded-xl bg-[#050B16] p-4 panel-border">
                  <div className="w-full rounded-xl overflow-hidden border border-white/10 bg-white">
                    <img
                      src={activeOrder.method.qrImageUrl}
                      alt={`${activeOrder.method.label} QR code`}
                      className="w-full h-auto object-contain block"
                    />
                  </div>
                  <div className="w-full text-center space-y-0.5">
                    <p className="font-semibold text-white">{activeOrder.method.merchantName}</p>
                    <p className="font-mono text-[#94A3B8]">{activeOrder.method.accountId}</p>
                    <p className="text-[11px] text-[#64748B]">{activeOrder.method.instructions}</p>
                  </div>
                </div>

                {/* Right: Order details & single status feedback */}
                <div className="md:col-span-7 flex flex-col gap-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#050B16] px-4 py-3 panel-border">
                    <span
                      className={`font-mono text-[10px] uppercase rounded border px-2 py-0.5 ${
                        PAYMENT_STATUS_META[
                          activeOrderIsExpired ? 'expired' : activeOrder.payment.status
                        ].className
                      }`}
                    >
                      {
                        PAYMENT_STATUS_META[
                          activeOrderIsExpired ? 'expired' : activeOrder.payment.status
                        ].label
                      }
                    </span>
                    {['pending', 'processing'].includes(activeOrder.payment.status) && (
                      <div
                        className={`inline-flex items-center gap-1.5 font-mono text-xs tabular-nums ${
                          activeOrderRemainingMs <= 120_000 ? 'text-rose-400' : 'text-amber-300'
                        }`}
                      >
                        <Clock className="h-3.5 w-3.5" />
                        {activeOrderIsExpired
                          ? 'Expired'
                          : formatCountdown(activeOrderRemainingMs)}
                      </div>
                    )}
                  </div>

                  <div className="rounded-xl bg-[#050B16] p-4 panel-border space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[#94A3B8]">Plan</span>
                      <span className="font-semibold text-white">
                        {activeOrder.plan.name} (30 days)
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[#94A3B8]">Amount</span>
                      <span className="font-mono text-sm font-semibold tabular-nums text-emerald-400">
                        NPR {activeOrder.payment.totalNpr.toLocaleString()}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[#94A3B8]">Order ID</span>
                      <button
                        type="button"
                        onClick={() => copyText('order', activeOrder.payment.externalRef)}
                        className="inline-flex items-center gap-1.5 font-mono text-white hover:text-blue-300 cursor-pointer"
                      >
                        <span className="truncate max-w-[180px]">
                          {activeOrder.payment.externalRef}
                        </span>
                        {copiedKey === 'order' ? (
                          <Check className="h-3.5 w-3.5 text-emerald-400" />
                        ) : (
                          <Copy className="h-3.5 w-3.5 text-[#64748B]" />
                        )}
                      </button>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[#94A3B8]">Invoice</span>
                      <span className="font-mono text-white">
                        {activeOrder.payment.invoiceNumber}
                      </span>
                    </div>
                  </div>

                  {statusFeedback && (
                    <div
                      role="status"
                      className={`rounded-lg bg-[#111726]/95 panel-border p-3 text-[11px] text-[#E2E8F0] flex items-start gap-2.5 ${
                        statusFeedback.tone === 'success'
                          ? 'border-[#22C55E]/25'
                          : statusFeedback.tone === 'info'
                            ? 'border-[#0EA5E9]/25'
                            : 'border-[#F59E0B]/25'
                      }`}
                    >
                      {statusFeedback.tone === 'success' ? (
                        <CheckCircle2 className="h-4 w-4 text-[#4ADE80] shrink-0 mt-0.5" />
                      ) : (
                        <AlertCircle
                          className={`h-4 w-4 shrink-0 mt-0.5 ${
                            statusFeedback.tone === 'info' ? 'text-[#38BDF8]' : 'text-[#FBBF24]'
                          }`}
                        />
                      )}
                      <span>
                        {statusFeedback.tone === 'success'
                          ? statusFeedback.text
                          : toFriendlyMessage(statusFeedback.text)}
                      </span>
                    </div>
                  )}

                  {activeOrderIsExpired || activeOrder.payment.status === 'failed' ? (
                    <button
                      type="button"
                      onClick={() => setActiveOrder(null)}
                      className="w-full rounded-lg bg-[#0EA5E9] hover:bg-[#0284C7] px-4 py-2.5 font-medium text-white cursor-pointer"
                    >
                      Start New Order
                    </button>
                  ) : activeOrder.payment.status === 'successful' ? (
                    <button
                      type="button"
                      onClick={closeCheckoutModal}
                      className="w-full rounded-lg bg-[#059669] hover:bg-[#047857] px-4 py-2.5 font-medium text-white cursor-pointer"
                    >
                      Done
                    </button>
                  ) : (
                    <>
                      <div className="rounded-xl bg-[#111726]/95 panel-border px-3 py-2 text-[11px] text-[#CBD5E1] flex items-center gap-2">
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-[#38BDF8] shrink-0" />
                        <span>
                          {activeOrder.method.apiConfigured
                            ? 'Auto-checking every 5 seconds — your plan upgrades automatically once payment is detected.'
                            : 'Watching order status automatically — your plan upgrades as soon as your payment is confirmed.'}
                        </span>
                      </div>

                      {activeOrder.esewaForm && (
                        <button
                          type="button"
                          onClick={() =>
                            submitEsewaForm(
                              activeOrder.esewaForm!.formUrl,
                              activeOrder.esewaForm!.fields
                            )
                          }
                          className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#059669] hover:bg-[#047857] px-4 py-2.5 font-medium text-white cursor-pointer"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                          Pay via eSewa
                        </button>
                      )}

                      <form
                        onSubmit={handleRecordRefNote}
                        className="rounded-xl bg-[#050B16] p-3 panel-border space-y-2"
                      >
                        <label className="block text-[11px] text-[#94A3B8]">
                          Transaction Reference Code
                        </label>
                        <div className="flex gap-2">
                          <input
                            type="text"
                            maxLength={120}
                            value={refNote}
                            onChange={(e) => setRefNote(e.target.value)}
                            placeholder={`Enter ${activeOrder.method.label} txn ref`}
                            className="flex-1 rounded-lg bg-[#081322] px-3 py-1.5 font-mono text-white placeholder-[#475569] panel-border"
                          />
                          <button
                            type="submit"
                            disabled={savingRef || !refNote.trim()}
                            className="rounded-lg bg-[#112540] hover:bg-[#1E2940] disabled:opacity-50 px-3 py-1.5 text-[#E2E8F0] panel-border cursor-pointer"
                          >
                            {savingRef ? 'Saving…' : 'Submit'}
                          </button>
                        </div>
                      </form>

                      {activeOrder.mode === 'esewa_api' && (
                        <button
                          type="button"
                          disabled={verifying}
                          onClick={handleVerifyOrder}
                          className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#0EA5E9] hover:bg-[#0284C7] disabled:opacity-50 px-4 py-2.5 font-medium text-white cursor-pointer"
                        >
                          {verifying ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <RefreshCw className="h-3.5 w-3.5" />
                          )}
                          Check Status
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Printable Receipt Modal */}
      {activeInvoice && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-white/[0.1] bg-[#081322] p-6 shadow-2xl space-y-5">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="font-display text-base font-semibold text-white">
                  Receipt {activeInvoice.invoice.invoiceNumber}
                </h2>
                <p className="text-xs text-[#94A3B8]">Exclusive Mirror Pro</p>
              </div>
              <button
                type="button"
                onClick={() => setActiveInvoice(null)}
                className="rounded-lg p-1.5 text-[#94A3B8] hover:text-white cursor-pointer print:hidden"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="rounded-xl bg-[#050B16] p-4 panel-border text-xs space-y-2">
              <div className="flex justify-between">
                <span className="text-[#94A3B8]">Customer</span>
                <span className="text-white">{activeInvoice.customer?.displayName || '—'}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#94A3B8]">Plan</span>
                <span className="text-white">{activeInvoice.plan.name}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#94A3B8]">Method</span>
                <span className="text-white">
                  {METHOD_NAME[activeInvoice.invoice.provider] || 'eSewa QR'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#94A3B8]">Status</span>
                <span className="uppercase font-mono text-white">
                  {PAYMENT_STATUS_META[activeInvoice.invoice.status]?.label ||
                    activeInvoice.invoice.status}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#94A3B8]">Reference</span>
                <span className="font-mono text-white truncate max-w-[180px]">
                  {activeInvoice.invoice.providerTxnId || activeInvoice.invoice.externalRef}
                </span>
              </div>
              <div className="flex justify-between pt-2 border-t border-white/8 text-sm font-semibold text-white">
                <span>Total</span>
                <span className="font-mono tabular-nums">
                  NPR {activeInvoice.invoice.totalNpr.toLocaleString()}
                </span>
              </div>
            </div>
            <div className="flex justify-end gap-2 print:hidden">
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#112540] hover:bg-[#1E2940] px-4 py-2 text-xs font-medium text-white panel-border cursor-pointer"
              >
                <Printer className="h-3.5 w-3.5" />
                Print
              </button>
              <button
                type="button"
                onClick={() => setActiveInvoice(null)}
                className="rounded-lg bg-[#0EA5E9] hover:bg-[#0284C7] px-4 py-2 text-xs font-medium text-white cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
