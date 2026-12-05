'use client';

import { useState } from 'react';
import {
  CheckCircle2,
  Clock,
  FileText,
  Package,
  Plus,
  Receipt,
  RefreshCw,
  Save,
  Send,
  ShieldAlert,
  Star,
  Ticket,
  Trash2,
  UserCheck,
} from 'lucide-react';
import type { DashboardState } from '@/lib/dashboardData';
import {
  inferDurationFromPlanLabel,
  intToHexColor,
  PANEL_DEFAULTS,
} from '@/lib/shared';
import ColorControlField from './ColorControlField';
import DashboardShell from './DashboardShell';
import MediaPickerField, { type MediaAssetItem } from './MediaPickerModal';
import ToastBar, { type ToastNotice } from './ToastBar';

type OpsTab = 'orders' | 'deliveries' | 'tickets' | 'proofs' | 'reviews';

export default function OperationsClient({
  initialState,
  username,
}: {
  initialState: DashboardState;
  username: string;
}) {
  const [state, setState] = useState(initialState);
  const [tab, setTab] = useState<OpsTab>('orders');
  const [mediaList, setMediaList] = useState<MediaAssetItem[]>(initialState.media);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<ToastNotice | null>(null);

  const globalHex = state.config.globalAccentHex;

  // Grant order + direct delivery form
  const firstProduct = initialState.products[0];
  const [grantForm, setGrantForm] = useState({
    userId: '',
    productSlug: firstProduct?.slug ?? '',
    planLabel: firstProduct?.plans[0]?.label ?? '30 Days',
    durationRaw: inferDurationFromPlanLabel(firstProduct?.plans[0]?.label ?? '30d'),
    amountText: firstProduct?.plans[0]?.price ?? '$15',
    paymentMethod: 'UPI / Card / Crypto',
    licenseKey: '',
    customMessage: '',
    deliveryTarget: 'auto',
    deliverProduct: true,
    postProof: true,
    proofUrl: null as string | null,
  });

  // Inline quick Paid & Deliver controls for open Purchase Tickets
  const [ticketDeliverKey, setTicketDeliverKey] = useState('');
  const [ticketDeliverNote, setTicketDeliverNote] = useState('');
  const [ticketDeliverTarget, setTicketDeliverTarget] = useState('ticket_and_dm');
  const [ticketDeliverDuration, setTicketDeliverDuration] = useState('30d');
  const [ticketDeliverProof, setTicketDeliverProof] = useState(true);
  const [quickTicketSlug, setQuickTicketSlug] = useState<Record<number, string>>({});

  // Renew duration per order inline
  const [renewDuration, setRenewDuration] = useState('30d');

  // Ticket viewer & ticket panel quick config
  const [selectedTicketId, setSelectedTicketId] = useState<number | null>(
    initialState.tickets[0]?.id ?? null,
  );
  const rawTicketPanel = (initialState.panels['ticket-panel']?.payloadJson ?? {}) as Record<
    string,
    unknown
  >;
  const [ticketPanel, setTicketPanel] = useState({
    title: String(rawTicketPanel.title ?? PANEL_DEFAULTS.ticket.title),
    eyebrow: typeof rawTicketPanel.eyebrow === 'string' ? rawTicketPanel.eyebrow : '',
    description: String(rawTicketPanel.description ?? PANEL_DEFAULTS.ticket.description),
    footerText: String(rawTicketPanel.footerText ?? PANEL_DEFAULTS.ticket.footerText),
    selectPlaceholder:
      typeof rawTicketPanel.selectPlaceholder === 'string'
        ? rawTicketPanel.selectPlaceholder
        : '',
    showCategorySelect:
      typeof rawTicketPanel.showCategorySelect === 'boolean'
        ? rawTicketPanel.showCategorySelect
        : true,
    showQuickButtons:
      typeof rawTicketPanel.showQuickButtons === 'boolean'
        ? rawTicketPanel.showQuickButtons
        : true,
    thumbnailUrl: (rawTicketPanel.thumbnailUrl as string | null) ?? null,
    bannerUrl: (rawTicketPanel.bannerUrl as string | null) ?? null,
    accentHex:
      typeof rawTicketPanel.accentColor === 'number'
        ? intToHexColor(rawTicketPanel.accentColor)
        : globalHex,
  });

  // Proof composer
  const [proofForm, setProofForm] = useState({
    buyerUserId: '',
    productSlug: initialState.products[0]?.slug ?? '',
    planLabel: '30 Days',
    amountText: '$15',
    paymentMethod: 'UPI / Card',
    proofUrl: null as string | null,
    notes: '',
    anonymous: false,
  });

  // Review panel quick config
  const rawReviewPanel = (initialState.panels['review-panel']?.payloadJson ?? {}) as Record<
    string,
    unknown
  >;
  const [reviewPanel, setReviewPanel] = useState({
    title: String(rawReviewPanel.title ?? PANEL_DEFAULTS.review.title),
    description: String(rawReviewPanel.description ?? PANEL_DEFAULTS.review.description),
    footerText: String(rawReviewPanel.footerText ?? PANEL_DEFAULTS.review.footerText),
    buttonLabel: typeof rawReviewPanel.buttonLabel === 'string' ? rawReviewPanel.buttonLabel : '',
    viewButtonLabel:
      typeof rawReviewPanel.viewButtonLabel === 'string' ? rawReviewPanel.viewButtonLabel : '',
    showRatingBreakdown:
      typeof rawReviewPanel.showRatingBreakdown === 'boolean'
        ? rawReviewPanel.showRatingBreakdown
        : true,
    thumbnailUrl: (rawReviewPanel.thumbnailUrl as string | null) ?? null,
    bannerUrl: (rawReviewPanel.bannerUrl as string | null) ?? null,
    accentHex:
      typeof rawReviewPanel.accentColor === 'number'
        ? intToHexColor(rawReviewPanel.accentColor)
        : globalHex,
  });

  async function refreshState() {
    setRefreshing(true);
    try {
      const res = await fetch('/api/dashboard/state', { cache: 'no-store' });
      if (res.ok) {
        const next = (await res.json()) as DashboardState;
        setState(next);
        setMediaList(next.media);
      }
    } finally {
      setRefreshing(false);
    }
  }

  async function runOpsAction(payload: Record<string, unknown>, successMsg: string) {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch('/api/operations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        warning?: string | null;
        error?: string;
      };
      if (!res.ok || !json.ok) {
        setNotice({ type: 'error', message: json.error || 'Operation failed' });
        return;
      }
      setNotice({
        type: 'success',
        message: json.warning ? `${successMsg} (${json.warning})` : successMsg,
      });
      await refreshState();
    } finally {
      setBusy(false);
    }
  }

  async function syncManagedPanel(
    panelKey: 'ticket-panel' | 'review-panel',
    payload: Record<string, unknown>,
  ) {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch('/api/panels', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'save_panel',
          panelKey,
          payload,
          syncToDiscord: true,
          mediaChanged: true,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        warning?: string | null;
        error?: string;
      };
      if (!res.ok || !json.ok) {
        setNotice({ type: 'error', message: json.error || 'Failed to sync panel' });
        return;
      }
      setNotice({
        type: 'success',
        message: json.warning || `Saved and updated live Discord ${panelKey} panel.`,
      });
      await refreshState();
    } finally {
      setBusy(false);
    }
  }

  const selectedTicket = state.tickets.find((t) => t.id === selectedTicketId) ?? state.tickets[0];
  const pendingPurchaseTickets = state.tickets.filter(
    (t) => t.status !== 'closed' && (t.category === 'purchase' || Boolean(t.productSlug)),
  );

  function getProductBySlug(slug: string | null | undefined) {
    if (!slug) return undefined;
    return state.products.find((p) => p.slug === slug);
  }

  function handleGrantProductChange(nextSlug: string) {
    const pr = getProductBySlug(nextSlug);
    const firstPlan = pr?.plans[0];
    setGrantForm((p) => ({
      ...p,
      productSlug: nextSlug,
      planLabel: firstPlan?.label ?? p.planLabel,
      amountText: firstPlan?.price ?? p.amountText,
      durationRaw: inferDurationFromPlanLabel(firstPlan?.label ?? p.durationRaw),
    }));
  }

  const TABS: Array<{ key: OpsTab; label: string; count: number; icon: React.ComponentType<{ className?: string }> }> = [
    { key: 'orders', label: 'Client Orders', count: state.orders.length, icon: UserCheck },
    { key: 'deliveries', label: 'Deliveries & Claims', count: state.deliveries.length, icon: Package },
    { key: 'tickets', label: 'Tickets & Transcripts', count: state.tickets.length, icon: Ticket },
    { key: 'proofs', label: 'Payment Proofs', count: state.orders.filter((o) => o.proofMessageId).length, icon: Receipt },
    { key: 'reviews', label: 'Verified Reviews', count: state.reviews.length, icon: Star },
  ];

  return (
    <DashboardShell
      title="Orders, Tickets & Reviews"
      subtitle="Grant client licenses, inspect ticket transcripts, publish proofs, and moderate reviews"
      guildName={state.entities.guild?.name || `Server ${state.guildId}`}
      brandName={state.config.brandName}
      globalAccentHex={globalHex}
      botOnline={state.health.botOnline}
      uptimeSeconds={state.health.uptimeSeconds}
      username={username}
      onRefresh={refreshState}
      refreshing={refreshing}
    >
      <ToastBar notice={notice} onDismiss={() => setNotice(null)} />

      {/* Sub-navigation */}
      <div className="flex flex-wrap gap-1.5 border-b border-white/8 pb-3">
        {TABS.map((t) => {
          const Icon = t.icon;
          const active = tab === t.key;
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => setTab(t.key)}
              className={`inline-flex items-center gap-2 rounded-lg border px-3.5 py-2 text-xs font-medium transition-colors ${
                active
                  ? 'border-white/25 bg-[#171a22] text-zinc-100'
                  : 'border-transparent text-zinc-400 hover:bg-white/[0.03] hover:text-zinc-200'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{t.label}</span>
              <span className="rounded bg-white/8 px-1.5 py-0.5 font-mono text-[10px] text-zinc-300">
                {t.count}
              </span>
            </button>
          );
        })}
      </div>

      {/* CLIENT ORDERS */}
      {tab === 'orders' && (
        <div className="space-y-6">
          {/* Open Purchase Tickets awaiting Paid Confirmation */}
          {pendingPurchaseTickets.length > 0 && (
            <div className="card-obsidian p-5 space-y-3 border-emerald-500/20">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                  <h2 className="text-sm font-semibold text-zinc-100">
                    Pending Purchase Tickets — One-Click Mark Paid &amp; Deliver
                  </h2>
                </div>
                <span className="rounded bg-emerald-500/15 px-2 py-0.5 font-mono text-[11px] text-emerald-300">
                  {pendingPurchaseTickets.length} open
                </span>
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                <input
                  type="text"
                  value={ticketDeliverKey}
                  onChange={(e) => setTicketDeliverKey(e.target.value)}
                  placeholder="Optional License Key / Access Token"
                  className="input-obsidian font-mono text-xs"
                />
                <input
                  type="text"
                  value={ticketDeliverNote}
                  onChange={(e) => setTicketDeliverNote(e.target.value)}
                  placeholder="Optional custom delivery note for buyer"
                  className="input-obsidian text-xs"
                />
                <div className="flex items-center gap-2">
                  <select
                    value={ticketDeliverTarget}
                    onChange={(e) => setTicketDeliverTarget(e.target.value)}
                    className="input-obsidian text-xs"
                  >
                    <option value="ticket_and_dm">Send to Ticket + DM</option>
                    <option value="ticket_only">Send to Ticket Only</option>
                    <option value="dm_only">Send to DM Only</option>
                  </select>
                </div>
              </div>

              <div className="space-y-2">
                {pendingPurchaseTickets.map((t) => {
                  const chosenSlug =
                    quickTicketSlug[t.id] ?? t.productSlug ?? state.products[0]?.slug ?? '';
                  const matchedProd = getProductBySlug(chosenSlug);
                  const inferredDuration = inferDurationFromPlanLabel(t.planLabel);
                  const alreadyGranted = state.orders.some((o) => o.ticketId === t.id && o.status === 'active');

                  return (
                    <div
                      key={t.id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-white/10 bg-[#0e1015] p-3 text-xs"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-zinc-100">
                            Ticket #{String(t.ticketNumber).padStart(4, '0')}
                          </span>
                          <span className="font-mono text-zinc-300">User: {t.userId}</span>
                          {t.paymentMethod && (
                            <span className="rounded bg-white/8 px-1.5 py-0.5 text-[10px] text-zinc-300">
                              {t.paymentMethod}
                            </span>
                          )}
                          {alreadyGranted && (
                            <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] text-emerald-300">
                              Order Active
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-zinc-400">
                          Plan: <span className="text-zinc-200">{t.planLabel || 'Standard'}</span> •
                          Package:{' '}
                          {matchedProd?.packageUrl ? (
                            <span className="text-emerald-400">Ready ({matchedProd.title})</span>
                          ) : (
                            <span className="text-amber-300">No file attached (role/proof only)</span>
                          )}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {!t.productSlug && state.products.length > 0 && (
                          <select
                            value={chosenSlug}
                            onChange={(e) =>
                              setQuickTicketSlug((prev) => ({ ...prev, [t.id]: e.target.value }))
                            }
                            className="input-obsidian w-36 py-1 text-xs"
                          >
                            {state.products.map((pr) => (
                              <option key={pr.slug} value={pr.slug}>
                                {pr.title}
                              </option>
                            ))}
                          </select>
                        )}
                        <button
                          type="button"
                          disabled={busy || !chosenSlug}
                          onClick={() =>
                            runOpsAction(
                              {
                                action: 'order_grant',
                                userId: t.userId,
                                productSlug: chosenSlug,
                                planLabel: t.planLabel || matchedProd?.plans[0]?.label || 'Standard Access',
                                durationRaw: inferredDuration,
                                amountText:
                                  matchedProd?.plans.find((pl) => t.planLabel?.includes(pl.label))?.price ??
                                  matchedProd?.plans[0]?.price ??
                                  null,
                                paymentMethod: t.paymentMethod || 'Ticket Purchase',
                                ticketId: t.id,
                                ticketChannelId: t.channelId,
                                licenseKey: ticketDeliverKey,
                                customMessage: ticketDeliverNote,
                                deliverProduct: true,
                                deliveryTarget: ticketDeliverTarget,
                                postProof: ticketDeliverProof,
                              },
                              `Marked Ticket #${t.ticketNumber} Paid, granted role & delivered ${chosenSlug} to user!`,
                            )
                          }
                          className="btn-primary px-3 py-1.5 text-xs"
                        >
                          <Package className="h-3.5 w-3.5" />
                          <span>Mark Paid &amp; Deliver</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div className="card-obsidian p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-zinc-100">
                Grant Client License &amp; Deliver Product
              </h2>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  runOpsAction(
                    { action: 'order_sweep' },
                    'Swept expired licenses and updated client roles.',
                  )
                }
                className="btn-secondary text-xs"
              >
                <Clock className="h-3.5 w-3.5" />
                <span>Sweep Expired Licenses</span>
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="space-y-1">
                <label className="text-xs font-medium text-zinc-300">Discord User ID</label>
                <input
                  type="text"
                  value={grantForm.userId}
                  onChange={(e) => setGrantForm((p) => ({ ...p, userId: e.target.value }))}
                  placeholder="123456789012345678"
                  className="input-obsidian font-mono text-xs"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-zinc-300">Product</label>
                {state.products.length > 0 ? (
                  <select
                    value={grantForm.productSlug}
                    onChange={(e) => handleGrantProductChange(e.target.value)}
                    className="input-obsidian text-xs"
                  >
                    {state.products.map((pr) => (
                      <option key={pr.slug} value={pr.slug}>
                        {pr.title} ({pr.slug}) {pr.packageUrl ? '📦' : ''}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    type="text"
                    value={grantForm.productSlug}
                    onChange={(e) => setGrantForm((p) => ({ ...p, productSlug: e.target.value }))}
                    placeholder="product-slug"
                    className="input-obsidian text-xs"
                  />
                )}
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-zinc-300">Plan Label</label>
                <input
                  type="text"
                  value={grantForm.planLabel}
                  onChange={(e) => setGrantForm((p) => ({ ...p, planLabel: e.target.value }))}
                  className="input-obsidian text-xs"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="space-y-1">
                <label className="text-xs font-medium text-zinc-300">
                  Duration (e.g. 7d, 30d, lifetime)
                </label>
                <input
                  type="text"
                  value={grantForm.durationRaw}
                  onChange={(e) => setGrantForm((p) => ({ ...p, durationRaw: e.target.value }))}
                  className="input-obsidian text-xs"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-zinc-300">Amount Paid</label>
                <input
                  type="text"
                  value={grantForm.amountText}
                  onChange={(e) => setGrantForm((p) => ({ ...p, amountText: e.target.value }))}
                  className="input-obsidian text-xs"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-zinc-300">Payment Method</label>
                <input
                  type="text"
                  value={grantForm.paymentMethod}
                  onChange={(e) => setGrantForm((p) => ({ ...p, paymentMethod: e.target.value }))}
                  className="input-obsidian text-xs"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="space-y-1">
                <label className="text-xs font-medium text-zinc-300">
                  License Key / Token (Optional)
                </label>
                <input
                  type="text"
                  value={grantForm.licenseKey}
                  onChange={(e) => setGrantForm((p) => ({ ...p, licenseKey: e.target.value }))}
                  placeholder="INDRA-XXXX-YYYY"
                  className="input-obsidian font-mono text-xs"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-zinc-300">
                  Custom Delivery Note (Optional)
                </label>
                <input
                  type="text"
                  value={grantForm.customMessage}
                  onChange={(e) => setGrantForm((p) => ({ ...p, customMessage: e.target.value }))}
                  placeholder="Personal instructions sent privately"
                  className="input-obsidian text-xs"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-zinc-300">Deliver Product Where?</label>
                <select
                  value={grantForm.deliveryTarget}
                  onChange={(e) => setGrantForm((p) => ({ ...p, deliveryTarget: e.target.value }))}
                  className="input-obsidian text-xs"
                >
                  <option value="auto">Auto (Open Ticket, else DM)</option>
                  <option value="ticket_and_dm">Open Ticket + Buyer DM</option>
                  <option value="dm_only">Buyer DM Only</option>
                  <option value="ticket_only">Open Ticket Only</option>
                  <option value="none">Don&apos;t send package file</option>
                </select>
              </div>
            </div>

            <MediaPickerField
              label="Optional Payment Proof Media"
              value={grantForm.proofUrl}
              onChange={(url) => setGrantForm((p) => ({ ...p, proofUrl: url }))}
              mediaList={mediaList}
              onMediaUploaded={(asset) => setMediaList((prev) => [asset, ...prev])}
              defaultTag="proof"
            />

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-4">
                <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={grantForm.deliverProduct}
                    onChange={(e) =>
                      setGrantForm((p) => ({ ...p, deliverProduct: e.target.checked }))
                    }
                    className="h-4 w-4"
                  />
                  <span>
                    Send product build / key immediately (
                    {getProductBySlug(grantForm.productSlug)?.packageUrl
                      ? '📦 package ready'
                      : 'notes/key only'}
                    )
                  </span>
                </label>
                <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={grantForm.postProof}
                    onChange={(e) => setGrantForm((p) => ({ ...p, postProof: e.target.checked }))}
                    className="h-4 w-4"
                  />
                  <span>Publish to #Payment-Proof</span>
                </label>
              </div>

              <button
                type="button"
                disabled={busy || !grantForm.userId.trim() || !grantForm.productSlug.trim()}
                onClick={() =>
                  runOpsAction(
                    { action: 'order_grant', ...grantForm },
                    grantForm.deliverProduct
                      ? 'Client order marked Paid, Discord role assigned, and product delivered!'
                      : 'Client order granted and Discord role assigned!',
                  )
                }
                className="btn-primary"
              >
                <Plus className="h-4 w-4" />
                <span>
                  {grantForm.deliverProduct ? 'Mark Paid & Deliver Now' : 'Grant License Now'}
                </span>
              </button>
            </div>
          </div>

          {/* Orders table */}
          <div className="card-obsidian p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-zinc-100">Recorded Orders</h2>
              <div className="flex items-center gap-2 text-xs text-zinc-400">
                <span>Renew interval:</span>
                <input
                  type="text"
                  value={renewDuration}
                  onChange={(e) => setRenewDuration(e.target.value)}
                  className="input-obsidian w-24 py-1 text-xs"
                />
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-white/8 text-zinc-500">
                    <th className="pb-2 font-medium">#</th>
                    <th className="pb-2 font-medium">User ID</th>
                    <th className="pb-2 font-medium">Product</th>
                    <th className="pb-2 font-medium">Plan &amp; Key</th>
                    <th className="pb-2 font-medium">Expires</th>
                    <th className="pb-2 font-medium">Status</th>
                    <th className="pb-2 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/6">
                  {state.orders.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-zinc-500">
                        No client orders recorded yet.
                      </td>
                    </tr>
                  ) : (
                    state.orders.map((ord) => {
                      const orderDeliveries = state.deliveries.filter((d) => d.orderId === ord.id);
                      const matchedProd = getProductBySlug(ord.productSlug);
                      return (
                        <tr key={ord.id}>
                          <td className="py-2.5 font-mono text-zinc-400">#{ord.id}</td>
                          <td className="py-2.5 font-mono text-zinc-200">{ord.userId}</td>
                          <td className="py-2.5 font-medium text-zinc-100">{ord.productSlug}</td>
                          <td className="py-2.5 text-zinc-400">
                            <span>{ord.planLabel}</span>
                            {ord.licenseKey && (
                              <span className="ml-1.5 rounded bg-white/6 px-1.5 py-0.5 font-mono text-[10px] text-zinc-300">
                                🔑 {ord.licenseKey}
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 text-zinc-400">
                            {ord.expiresAt
                              ? new Date(ord.expiresAt).toLocaleDateString()
                              : 'Lifetime'}
                          </td>
                          <td className="py-2.5 space-x-1">
                            <span
                              className={`rounded px-1.5 py-0.5 text-[10px] font-medium uppercase ${
                                ord.status === 'active'
                                  ? 'bg-emerald-500/15 text-emerald-300'
                                  : 'bg-rose-500/15 text-rose-300'
                              }`}
                            >
                              {ord.status}
                            </span>
                            {orderDeliveries.length > 0 && (
                              <span className="rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] text-sky-300">
                                Sent ×{orderDeliveries.length}
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 text-right space-x-1.5 whitespace-nowrap">
                            {ord.status === 'active' &&
                              (matchedProd?.packageUrl || matchedProd?.packageNotes || ord.licenseKey) && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() =>
                                    runOpsAction(
                                      { action: 'order_deliver', orderId: ord.id },
                                      `Delivered ${ord.productSlug} package to user ${ord.userId}!`,
                                    )
                                  }
                                  className="btn-secondary px-2 py-1 text-[11px]"
                                  title="Send / re-send latest build & license key to user"
                                >
                                  <Package className="h-3 w-3 text-emerald-400" />
                                  <span>Deliver</span>
                                </button>
                              )}
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                runOpsAction(
                                  {
                                    action: 'order_renew',
                                    orderId: ord.id,
                                    durationRaw: renewDuration,
                                  },
                                  `Renewed order #${ord.id} (${renewDuration}).`,
                                )
                              }
                              className="btn-secondary px-2 py-1 text-[11px]"
                            >
                              <RefreshCw className="h-3 w-3" />
                              <span>Renew</span>
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                runOpsAction(
                                  { action: 'order_revoke', orderId: ord.id },
                                  `Revoked order #${ord.id}.`,
                                )
                              }
                              className="btn-danger px-2 py-1 text-[11px]"
                            >
                              <ShieldAlert className="h-3 w-3" />
                              <span>Revoke</span>
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* DELIVERIES & FREE CLAIMS AUDIT LOG */}
      {tab === 'deliveries' && (
        <div className="card-obsidian p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-zinc-100">
                Product Deliveries &amp; Free Claims Log
              </h2>
              <p className="text-xs text-zinc-400">
                Tracks every free Get Product claim and every paid package delivery sent via Discord channel or DM.
              </p>
            </div>
            <span className="font-mono text-xs text-zinc-400">
              {state.deliveries.length} recorded
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-white/8 text-zinc-500">
                  <th className="pb-2 font-medium">#</th>
                  <th className="pb-2 font-medium">Type</th>
                  <th className="pb-2 font-medium">User ID</th>
                  <th className="pb-2 font-medium">Product</th>
                  <th className="pb-2 font-medium">Package</th>
                  <th className="pb-2 font-medium">Destination</th>
                  <th className="pb-2 font-medium">By</th>
                  <th className="pb-2 font-medium">Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/6">
                {state.deliveries.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-8 text-center text-zinc-500">
                      No product downloads or deliveries yet.
                    </td>
                  </tr>
                ) : (
                  state.deliveries.map((del) => (
                    <tr key={del.id}>
                      <td className="py-2.5 font-mono text-zinc-400">#{del.id}</td>
                      <td className="py-2.5">
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-medium uppercase ${
                            del.deliveryType === 'free_claim'
                              ? 'bg-sky-500/15 text-sky-300'
                              : 'bg-emerald-500/15 text-emerald-300'
                          }`}
                        >
                          {del.deliveryType === 'free_claim' ? '🎁 Free' : '💳 Paid'}
                        </span>
                      </td>
                      <td className="py-2.5 font-mono text-zinc-200">{del.userId}</td>
                      <td className="py-2.5 font-medium text-zinc-100">{del.productSlug}</td>
                      <td className="py-2.5 font-mono text-zinc-400">
                        {del.packageFilename || 'Notes/Key'}
                      </td>
                      <td className="py-2.5 text-zinc-400">
                        {[
                          del.channelDelivered ? 'Channel' : null,
                          del.dmDelivered ? 'DM' : null,
                        ]
                          .filter(Boolean)
                          .join(' + ') || 'Logged'}
                      </td>
                      <td className="py-2.5 text-zinc-400">{del.deliveredBy || '—'}</td>
                      <td className="py-2.5 text-zinc-500">
                        {new Date(del.createdAt).toLocaleString()}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TICKETS & TRANSCRIPTS */}
      {tab === 'tickets' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            {/* Ticket list */}
            <div className="card-obsidian p-4 lg:col-span-5 space-y-2.5">
              <h2 className="text-sm font-semibold text-zinc-100">Support Tickets</h2>
              {state.tickets.length === 0 ? (
                <p className="py-8 text-center text-xs text-zinc-500">No tickets opened yet.</p>
              ) : (
                <div className="space-y-2 max-h-[420px] overflow-y-auto pr-1">
                  {state.tickets.map((t) => {
                    const selected = selectedTicket?.id === t.id;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => {
                          setSelectedTicketId(t.id);
                          setTicketDeliverDuration(inferDurationFromPlanLabel(t.planLabel));
                        }}
                        className={`w-full rounded-lg border p-3 text-left text-xs transition-colors ${
                          selected
                            ? 'border-white/35 bg-[#171a22]'
                            : 'border-white/8 bg-[#0e1015] hover:border-white/20'
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-zinc-100">
                            Ticket #{t.ticketNumber} • {t.category}
                          </span>
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] uppercase ${
                              t.status === 'closed'
                                ? 'bg-zinc-500/15 text-zinc-400'
                                : 'bg-emerald-500/15 text-emerald-300'
                            }`}
                          >
                            {t.status}
                          </span>
                        </div>
                        <p className="mt-1 font-mono text-[11px] text-zinc-400">
                          User: {t.userId}
                          {t.productSlug ? ` • ${t.productSlug}` : ''}
                        </p>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Transcript reader */}
            <div className="card-obsidian p-4 lg:col-span-7 space-y-3">
              {selectedTicket ? (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/8 pb-3">
                    <div className="flex items-center gap-2">
                      <FileText className="h-4 w-4 text-zinc-400" />
                      <span className="text-sm font-semibold text-zinc-100">
                        Transcript — Ticket #{selectedTicket.ticketNumber}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {(['open', 'claimed', 'closed'] as const).map((st) => (
                        <button
                          key={st}
                          type="button"
                          disabled={busy || selectedTicket.status === st}
                          onClick={() =>
                            runOpsAction(
                              {
                                action: 'update_ticket_status',
                                ticketId: selectedTicket.id,
                                status: st,
                              },
                              `Updated ticket #${selectedTicket.ticketNumber} status to ${st}.`,
                            )
                          }
                          className={`rounded px-2.5 py-1 text-[11px] font-medium capitalize ${
                            selectedTicket.status === st
                              ? 'bg-white/15 text-zinc-100'
                              : 'bg-[#0e1015] text-zinc-400 hover:text-zinc-200'
                          }`}
                        >
                          {st}
                        </button>
                      ))}
                    </div>
                  </div>
                  <pre className="max-h-80 overflow-y-auto whitespace-pre-wrap rounded-lg border border-white/8 bg-[#0e1015] p-3 font-mono text-[11px] leading-relaxed text-zinc-300">
                    {selectedTicket.transcriptText ||
                      'Transcript text will populate once closed or archived in Discord.'}
                  </pre>
                  {selectedTicket.status !== 'closed' && (
                    <div className="rounded-lg border border-emerald-500/20 bg-emerald-500/5 p-3 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-emerald-300">
                          💳 Mark Ticket Paid &amp; Deliver Product Package
                        </span>
                        <span className="font-mono text-[11px] text-zinc-400">
                          Product:{' '}
                          {quickTicketSlug[selectedTicket.id] ??
                            selectedTicket.productSlug ??
                            state.products[0]?.slug ??
                            '—'}
                        </span>
                      </div>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                        <input
                          type="text"
                          value={ticketDeliverKey}
                          onChange={(e) => setTicketDeliverKey(e.target.value)}
                          placeholder="License Key / Token (optional)"
                          className="input-obsidian py-1.5 font-mono text-xs"
                        />
                        <input
                          type="text"
                          value={ticketDeliverDuration}
                          onChange={(e) => setTicketDeliverDuration(e.target.value)}
                          placeholder="Duration (30d / lifetime)"
                          className="input-obsidian py-1.5 text-xs"
                        />
                        <select
                          value={ticketDeliverTarget}
                          onChange={(e) => setTicketDeliverTarget(e.target.value)}
                          className="input-obsidian py-1.5 text-xs"
                        >
                          <option value="ticket_and_dm">Deliver to Ticket + DM</option>
                          <option value="ticket_only">Deliver to Ticket Only</option>
                          <option value="dm_only">Deliver to DM Only</option>
                        </select>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={ticketDeliverProof}
                            onChange={(e) => setTicketDeliverProof(e.target.checked)}
                            className="h-3.5 w-3.5"
                          />
                          <span>Publish receipt to #Payment-Proof</span>
                        </label>
                        <button
                          type="button"
                          disabled={
                            busy ||
                            !(
                              quickTicketSlug[selectedTicket.id] ??
                              selectedTicket.productSlug ??
                              state.products[0]?.slug
                            )
                          }
                          onClick={() => {
                            const slug =
                              quickTicketSlug[selectedTicket.id] ??
                              selectedTicket.productSlug ??
                              state.products[0]?.slug ??
                              '';
                            const pr = getProductBySlug(slug);
                            void runOpsAction(
                              {
                                action: 'order_grant',
                                userId: selectedTicket.userId,
                                productSlug: slug,
                                planLabel:
                                  selectedTicket.planLabel ||
                                  pr?.plans[0]?.label ||
                                  'Standard Access',
                                durationRaw:
                                  ticketDeliverDuration.trim() ||
                                  inferDurationFromPlanLabel(selectedTicket.planLabel),
                                amountText:
                                  pr?.plans.find((pl) =>
                                    selectedTicket.planLabel?.includes(pl.label),
                                  )?.price ??
                                  pr?.plans[0]?.price ??
                                  null,
                                paymentMethod: selectedTicket.paymentMethod || 'Ticket Purchase',
                                ticketId: selectedTicket.id,
                                ticketChannelId: selectedTicket.channelId,
                                licenseKey: ticketDeliverKey,
                                customMessage: ticketDeliverNote,
                                deliverProduct: true,
                                deliveryTarget: ticketDeliverTarget,
                                postProof: ticketDeliverProof,
                              },
                              `Marked Ticket #${selectedTicket.ticketNumber} Paid, granted role & delivered ${slug}!`,
                            );
                          }}
                          className="btn-primary px-3 py-1.5 text-xs"
                        >
                          <Package className="h-3.5 w-3.5" />
                          <span>Mark Paid &amp; Deliver Now</span>
                        </button>
                      </div>
                    </div>
                  )}
                </>
              ) : (
                <p className="py-12 text-center text-xs text-zinc-500">
                  Select a ticket from the left to inspect its details and transcript.
                </p>
              )}
            </div>
          </div>

          {/* Ticket Panel Quick Designer */}
          <div className="card-obsidian p-5 space-y-4">
            <h3 className="text-sm font-semibold text-zinc-100">
              Support Ticket Launcher Card (#Ticket Panel)
            </h3>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <input
                type="text"
                value={ticketPanel.title}
                onChange={(e) => setTicketPanel((p) => ({ ...p, title: e.target.value }))}
                placeholder="Panel Title"
                className="input-obsidian text-xs"
              />
              <input
                type="text"
                value={ticketPanel.eyebrow}
                onChange={(e) => setTicketPanel((p) => ({ ...p, eyebrow: e.target.value }))}
                placeholder="Header Subline (optional)"
                className="input-obsidian text-xs"
              />
              <input
                type="text"
                value={ticketPanel.footerText}
                onChange={(e) => setTicketPanel((p) => ({ ...p, footerText: e.target.value }))}
                placeholder="Footer"
                className="input-obsidian text-xs"
              />
            </div>
            <textarea
              rows={3}
              value={ticketPanel.description}
              onChange={(e) => setTicketPanel((p) => ({ ...p, description: e.target.value }))}
              className="input-obsidian text-xs"
            />
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 rounded-lg border border-white/8 bg-[#0e1015] p-3">
              <div className="flex flex-wrap items-center gap-4 text-xs text-zinc-300">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={ticketPanel.showCategorySelect}
                    onChange={(e) =>
                      setTicketPanel((p) => ({ ...p, showCategorySelect: e.target.checked }))
                    }
                    className="h-3.5 w-3.5"
                  />
                  <span>Show Category Dropdown</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={ticketPanel.showQuickButtons}
                    onChange={(e) =>
                      setTicketPanel((p) => ({ ...p, showQuickButtons: e.target.checked }))
                    }
                    className="h-3.5 w-3.5"
                  />
                  <span>Show Quick Category Buttons</span>
                </label>
              </div>
              <input
                type="text"
                value={ticketPanel.selectPlaceholder}
                onChange={(e) =>
                  setTicketPanel((p) => ({ ...p, selectPlaceholder: e.target.value }))
                }
                placeholder="Dropdown Placeholder (default: Select ticket type...)"
                className="input-obsidian py-1.5 text-xs"
              />
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <MediaPickerField
                label="Ticket Card Thumbnail"
                value={ticketPanel.thumbnailUrl}
                onChange={(url) => setTicketPanel((p) => ({ ...p, thumbnailUrl: url }))}
                mediaList={mediaList}
                onMediaUploaded={(asset) => setMediaList((prev) => [asset, ...prev])}
                defaultTag="ticket"
                allowVideo={false}
              />
              <MediaPickerField
                label="Ticket Card Banner"
                value={ticketPanel.bannerUrl}
                onChange={(url) => setTicketPanel((p) => ({ ...p, bannerUrl: url }))}
                mediaList={mediaList}
                onMediaUploaded={(asset) => setMediaList((prev) => [asset, ...prev])}
                defaultTag="ticket"
              />
            </div>
            <ColorControlField
              label="Ticket Panel Line Color"
              value={ticketPanel.accentHex}
              onChange={(hex) => setTicketPanel((p) => ({ ...p, accentHex: hex }))}
              globalHex={globalHex}
            />
            <button
              type="button"
              disabled={busy}
              onClick={() => syncManagedPanel('ticket-panel', ticketPanel)}
              className="btn-primary text-xs"
            >
              <Save className="h-3.5 w-3.5" />
              <span>Save &amp; Sync Ticket Panel</span>
            </button>
          </div>
        </div>
      )}

      {/* PAYMENT PROOFS */}
      {tab === 'proofs' && (
        <div className="card-obsidian p-5 space-y-4">
          <h2 className="text-sm font-semibold text-zinc-100">
            Publish Verified Payment Proof
          </h2>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="space-y-1">
              <label className="text-xs font-medium text-zinc-300">
                Buyer Discord User ID
              </label>
              <input
                type="text"
                value={proofForm.buyerUserId}
                onChange={(e) => setProofForm((p) => ({ ...p, buyerUserId: e.target.value }))}
                disabled={proofForm.anonymous}
                placeholder="Optional if anonymous"
                className="input-obsidian font-mono text-xs"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-zinc-300">Product</label>
              {state.products.length > 0 ? (
                <select
                  value={proofForm.productSlug}
                  onChange={(e) => setProofForm((p) => ({ ...p, productSlug: e.target.value }))}
                  className="input-obsidian text-xs"
                >
                  {state.products.map((pr) => (
                    <option key={pr.slug} value={pr.slug}>
                      {pr.title}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  value={proofForm.productSlug}
                  onChange={(e) => setProofForm((p) => ({ ...p, productSlug: e.target.value }))}
                  className="input-obsidian text-xs"
                />
              )}
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-zinc-300">Plan Label</label>
              <input
                type="text"
                value={proofForm.planLabel}
                onChange={(e) => setProofForm((p) => ({ ...p, planLabel: e.target.value }))}
                className="input-obsidian text-xs"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <input
              type="text"
              placeholder="Amount (e.g. $25)"
              value={proofForm.amountText}
              onChange={(e) => setProofForm((p) => ({ ...p, amountText: e.target.value }))}
              className="input-obsidian text-xs"
            />
            <input
              type="text"
              placeholder="Method (e.g. UPI / Binance)"
              value={proofForm.paymentMethod}
              onChange={(e) => setProofForm((p) => ({ ...p, paymentMethod: e.target.value }))}
              className="input-obsidian text-xs"
            />
            <input
              type="text"
              placeholder="Optional note"
              value={proofForm.notes}
              onChange={(e) => setProofForm((p) => ({ ...p, notes: e.target.value }))}
              className="input-obsidian text-xs"
            />
          </div>

          <MediaPickerField
            label="Receipt Screenshot / GIF (Saved Permanently in Neon)"
            value={proofForm.proofUrl}
            onChange={(url) => setProofForm((p) => ({ ...p, proofUrl: url }))}
            mediaList={mediaList}
            onMediaUploaded={(asset) => setMediaList((prev) => [asset, ...prev])}
            defaultTag="proof"
          />

          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
              <input
                type="checkbox"
                checked={proofForm.anonymous}
                onChange={(e) => setProofForm((p) => ({ ...p, anonymous: e.target.checked }))}
                className="h-4 w-4"
              />
              <span>Mask buyer identity (Anonymous Buyer)</span>
            </label>

            <button
              type="button"
              disabled={busy || !proofForm.productSlug.trim()}
              onClick={() =>
                runOpsAction(
                  { action: 'post_proof', ...proofForm },
                  'Published verified payment proof to Discord!',
                )
              }
              className="btn-primary"
            >
              <Send className="h-4 w-4" />
              <span>Post Payment Proof</span>
            </button>
          </div>
        </div>
      )}

      {/* VERIFIED REVIEWS */}
      {tab === 'reviews' && (
        <div className="space-y-6">
          <div className="card-obsidian p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-zinc-100">Client Reviews</h2>
              <span className="font-mono text-xs text-zinc-300">
                Average: ★ {state.stats.avgRating} / 5 ({state.stats.reviewCount})
              </span>
            </div>

            {state.reviews.length === 0 ? (
              <p className="py-8 text-center text-xs text-zinc-500">No reviews submitted yet.</p>
            ) : (
              <div className="space-y-2.5">
                {state.reviews.map((rev) => (
                  <div
                    key={rev.id}
                    className="flex items-start justify-between gap-4 rounded-lg border border-white/8 bg-[#0e1015] p-3.5 text-xs"
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-amber-300">
                          {'★'.repeat(Math.max(1, Math.min(5, rev.rating)))}
                        </span>
                        <span className="font-medium text-zinc-100">{rev.productSlug}</span>
                        <span className="font-mono text-[11px] text-zinc-400">
                          by {rev.userId}
                        </span>
                        {rev.verifiedBuyer && (
                          <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] text-emerald-300">
                            Verified Buyer
                          </span>
                        )}
                      </div>
                      <p className="text-zinc-300">{rev.comment}</p>
                    </div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        runOpsAction(
                          { action: 'delete_review', reviewId: rev.id },
                          `Deleted review #${rev.id} from Neon & Discord.`,
                        )
                      }
                      className="btn-danger shrink-0 px-2.5 py-1 text-[11px]"
                    >
                      <Trash2 className="h-3 w-3" />
                      <span>Delete</span>
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Review Launcher Card Editor */}
          <div className="card-obsidian p-5 space-y-4">
            <h3 className="text-sm font-semibold text-zinc-100">
              Review Submission Panel Card
            </h3>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <input
                type="text"
                value={reviewPanel.title}
                onChange={(e) => setReviewPanel((p) => ({ ...p, title: e.target.value }))}
                className="input-obsidian text-xs"
              />
              <input
                type="text"
                value={reviewPanel.footerText}
                onChange={(e) => setReviewPanel((p) => ({ ...p, footerText: e.target.value }))}
                className="input-obsidian text-xs"
              />
            </div>
            <textarea
              rows={2}
              value={reviewPanel.description}
              onChange={(e) => setReviewPanel((p) => ({ ...p, description: e.target.value }))}
              className="input-obsidian text-xs"
            />
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 rounded-lg border border-white/8 bg-[#0e1015] p-3">
              <input
                type="text"
                value={reviewPanel.buttonLabel}
                onChange={(e) => setReviewPanel((p) => ({ ...p, buttonLabel: e.target.value }))}
                placeholder="Review Button Label (Leave a Review)"
                className="input-obsidian py-1.5 text-xs"
              />
              <input
                type="text"
                value={reviewPanel.viewButtonLabel}
                onChange={(e) =>
                  setReviewPanel((p) => ({ ...p, viewButtonLabel: e.target.value }))
                }
                placeholder="View Button Label (View Client Reviews)"
                className="input-obsidian py-1.5 text-xs"
              />
              <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={reviewPanel.showRatingBreakdown}
                  onChange={(e) =>
                    setReviewPanel((p) => ({ ...p, showRatingBreakdown: e.target.checked }))
                  }
                  className="h-3.5 w-3.5"
                />
                <span>Show 5★–1★ Breakdown Line</span>
              </label>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <MediaPickerField
                label="Review Panel Thumbnail"
                value={reviewPanel.thumbnailUrl}
                onChange={(url) => setReviewPanel((p) => ({ ...p, thumbnailUrl: url }))}
                mediaList={mediaList}
                onMediaUploaded={(asset) => setMediaList((prev) => [asset, ...prev])}
                defaultTag="review"
                allowVideo={false}
              />
              <MediaPickerField
                label="Review Panel Banner"
                value={reviewPanel.bannerUrl}
                onChange={(url) => setReviewPanel((p) => ({ ...p, bannerUrl: url }))}
                mediaList={mediaList}
                onMediaUploaded={(asset) => setMediaList((prev) => [asset, ...prev])}
                defaultTag="review"
              />
            </div>
            <ColorControlField
              label="Review Panel Line Color"
              value={reviewPanel.accentHex}
              onChange={(hex) => setReviewPanel((p) => ({ ...p, accentHex: hex }))}
              globalHex={globalHex}
            />
            <button
              type="button"
              disabled={busy}
              onClick={() => syncManagedPanel('review-panel', reviewPanel)}
              className="btn-primary text-xs"
            >
              <Save className="h-3.5 w-3.5" />
              <span>Save &amp; Sync Review Panel</span>
            </button>
          </div>
        </div>
      )}
    </DashboardShell>
  );
}
