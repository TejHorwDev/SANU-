'use client';

import { useState } from 'react';
import {
  Clock,
  FileText,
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
import { intToHexColor, PANEL_DEFAULTS } from '@/lib/shared';
import ColorControlField from './ColorControlField';
import DashboardShell from './DashboardShell';
import MediaPickerField, { type MediaAssetItem } from './MediaPickerModal';
import ToastBar, { type ToastNotice } from './ToastBar';

type OpsTab = 'orders' | 'tickets' | 'proofs' | 'reviews';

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

  // Grant order form
  const [grantForm, setGrantForm] = useState({
    userId: '',
    productSlug: initialState.products[0]?.slug ?? '',
    planLabel: initialState.products[0]?.plans[0]?.label ?? '30 Days',
    durationRaw: '30d',
    amountText: initialState.products[0]?.plans[0]?.price ?? '$15',
    paymentMethod: 'UPI / Card / Crypto',
    postProof: true,
    proofUrl: null as string | null,
  });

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
    description: String(rawTicketPanel.description ?? PANEL_DEFAULTS.ticket.description),
    footerText: String(rawTicketPanel.footerText ?? PANEL_DEFAULTS.ticket.footerText),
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
      setNotice({ type: 'success', message: json.warning || successMsg });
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

  const TABS: Array<{ key: OpsTab; label: string; count: number; icon: React.ComponentType<{ className?: string }> }> = [
    { key: 'orders', label: 'Client Orders', count: state.orders.length, icon: UserCheck },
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
          <div className="card-obsidian p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-zinc-100">
                Grant Client License &amp; Role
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
                    onChange={(e) => setGrantForm((p) => ({ ...p, productSlug: e.target.value }))}
                    className="input-obsidian text-xs"
                  >
                    {state.products.map((pr) => (
                      <option key={pr.slug} value={pr.slug}>
                        {pr.title} ({pr.slug})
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

            <MediaPickerField
              label="Optional Payment Proof Media"
              value={grantForm.proofUrl}
              onChange={(url) => setGrantForm((p) => ({ ...p, proofUrl: url }))}
              mediaList={mediaList}
              onMediaUploaded={(asset) => setMediaList((prev) => [asset, ...prev])}
              defaultTag="proof"
            />

            <div className="flex flex-wrap items-center justify-between gap-3">
              <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={grantForm.postProof}
                  onChange={(e) => setGrantForm((p) => ({ ...p, postProof: e.target.checked }))}
                  className="h-4 w-4"
                />
                <span>Also publish receipt to #Payment-Proof</span>
              </label>

              <button
                type="button"
                disabled={busy || !grantForm.userId.trim() || !grantForm.productSlug.trim()}
                onClick={() =>
                  runOpsAction(
                    { action: 'order_grant', ...grantForm },
                    'Client order granted and Discord role assigned!',
                  )
                }
                className="btn-primary"
              >
                <Plus className="h-4 w-4" />
                <span>Grant License Now</span>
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
                    <th className="pb-2 font-medium">Plan</th>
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
                    state.orders.map((ord) => (
                      <tr key={ord.id}>
                        <td className="py-2.5 font-mono text-zinc-400">#{ord.id}</td>
                        <td className="py-2.5 font-mono text-zinc-200">{ord.userId}</td>
                        <td className="py-2.5 font-medium text-zinc-100">{ord.productSlug}</td>
                        <td className="py-2.5 text-zinc-400">{ord.planLabel}</td>
                        <td className="py-2.5 text-zinc-400">
                          {ord.expiresAt
                            ? new Date(ord.expiresAt).toLocaleDateString()
                            : 'Lifetime'}
                        </td>
                        <td className="py-2.5">
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-medium uppercase ${
                              ord.status === 'active'
                                ? 'bg-emerald-500/15 text-emerald-300'
                                : 'bg-rose-500/15 text-rose-300'
                            }`}
                          >
                            {ord.status}
                          </span>
                        </td>
                        <td className="py-2.5 text-right space-x-1.5">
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
                    ))
                  )}
                </tbody>
              </table>
            </div>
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
                        onClick={() => setSelectedTicketId(t.id)}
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
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <input
                type="text"
                value={ticketPanel.title}
                onChange={(e) => setTicketPanel((p) => ({ ...p, title: e.target.value }))}
                placeholder="Panel Title"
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
