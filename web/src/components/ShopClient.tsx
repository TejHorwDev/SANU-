'use client';

import { useState } from 'react';
import {
  Gift,
  Plus,
  Save,
  Send,
  ShoppingBag,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import type { DashboardState } from '@/lib/dashboardData';
import {
  isFreePlanPrice,
  normalizeButtonConfigClient,
  PRODUCT_STATUS_OPTIONS,
  toSlugClient,
  type ProductButtonConfigClient,
  type ProductButtonTone,
  type ProductLinkMode,
} from '@/lib/shared';
import ColorControlField from './ColorControlField';
import DashboardShell from './DashboardShell';
import DiscordCardPreview, { type PreviewButtonSpec } from './DiscordCardPreview';
import MediaPickerField, { type MediaAssetItem } from './MediaPickerModal';
import PackagePickerField from './PackagePickerField';
import ToastBar, { type ToastNotice } from './ToastBar';

export default function ShopClient({
  initialState,
  username,
}: {
  initialState: DashboardState;
  username: string;
}) {
  const [state, setState] = useState(initialState);
  const [mediaList, setMediaList] = useState<MediaAssetItem[]>(initialState.media);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<ToastNotice | null>(null);

  const globalHex = state.config.globalAccentHex;
  const textChannels = state.entities.channels.filter((c) => c.kind === 'text');
  const categories = state.entities.channels.filter((c) => c.kind === 'category');
  const roles = state.entities.roles;

  const first = initialState.products[0];
  function buildFormState(p?: DashboardState['products'][number] | null) {
    return {
      slug: p?.slug ?? '',
      title: p?.title ?? '',
      category: p?.category ?? 'GENERAL',
      license: p?.license ?? 'STANDARD',
      status: p?.status ?? 'available',
      distributionMode: (p?.distributionMode === 'free' ? 'free' : 'paid') as 'paid' | 'free',
      promoText: p?.promoText ?? '',
      delivery: p?.delivery ?? 'Instant / Within 1 hour',
      packageUrl: p?.packageUrl ?? null,
      packageNotes: p?.packageNotes ?? '',
      deliveryTarget: p?.deliveryTarget ?? 'auto',
      grantRoleId: p?.grantRoleId ?? '',
      requiredRoleId: p?.requiredRoleId ?? '',
      buttonConfig: normalizeButtonConfigClient(p?.buttonConfig),
      plans: p?.plans?.length
        ? p.plans
        : [{ label: '30 Days', price: '$15' }],
      featuresText: p?.features?.join('\n') ?? '',
      included: p?.included ?? '',
      requirements: p?.requirements ?? '',
      refundPolicy: p?.refundPolicy ?? '',
      thumbnailUrl: p?.thumbnailUrl ?? null,
      bannerUrl: p?.bannerUrl ?? null,
      accentHex: p?.accentHex ?? globalHex,
      footerText: p?.footerText ?? initialState.config.brandName,
      channelId: p?.channelId ?? '',
      newChannelName: '',
      newChannelParentId: '',
    };
  }

  const [form, setForm] = useState(() => buildFormState(first));

  function updateButtonConfig(patch: Partial<ProductButtonConfigClient>) {
    setForm((prev) => ({
      ...prev,
      buttonConfig: { ...prev.buttonConfig, ...patch },
    }));
  }

  function selectProduct(slug: string | null) {
    if (!slug) {
      setForm(buildFormState(null));
      return;
    }
    const p = state.products.find((item) => item.slug === slug);
    if (!p) return;
    setForm(buildFormState(p));
  }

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

  async function saveProduct(syncToDiscord: boolean) {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch('/api/shop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...form,
          features: form.featuresText
            .split(/\r?\n/)
            .map((l) => l.trim())
            .filter(Boolean),
          syncToDiscord,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        slug?: string;
        warning?: string | null;
        error?: string;
      };
      if (!res.ok || !json.ok) {
        setNotice({ type: 'error', message: json.error || 'Could not save product' });
        return;
      }
      if (json.slug) setForm((p) => ({ ...p, slug: json.slug!, newChannelName: '' }));
      setNotice({
        type: 'success',
        message: json.warning
          ? `Product saved in Neon DB (${json.warning})`
          : syncToDiscord
            ? 'Product saved and showcase updated live on Discord.'
            : 'Product saved to Neon DB.',
      });
      await refreshState();
    } finally {
      setBusy(false);
    }
  }

  async function deleteProduct() {
    if (!form.slug) return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch(
        `/api/shop?slug=${encodeURIComponent(form.slug)}&deleteDb=true`,
        { method: 'DELETE' },
      );
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        setNotice({ type: 'error', message: json.error || 'Delete failed' });
        return;
      }
      setNotice({ type: 'success', message: `Removed "${form.slug}" from Discord & Neon DB.` });
      selectProduct(null);
      await refreshState();
    } finally {
      setBusy(false);
    }
  }

  const statusMeta =
    PRODUCT_STATUS_OPTIONS.find((s) => s.value === form.status) ?? PRODUCT_STATUS_OPTIONS[0];
  const featuresList = form.featuresText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const allPlansLookFree =
    form.plans.length > 0 && form.plans.every((p) => isFreePlanPrice(p.price));

  const isFree = form.distributionMode === 'free';
  const previewButtons: PreviewButtonSpec[] = [];
  if (form.buttonConfig.showPrimary) {
    const emoji = form.buttonConfig.primaryEmoji.trim() || (isFree ? '🎁' : '🛒');
    const lbl =
      form.status === 'available'
        ? form.buttonConfig.primaryLabel.trim() || (isFree ? 'Get Product' : 'Buy Now')
        : `Status: ${statusMeta.label}`;
    previewButtons.push({
      label: `${emoji} ${lbl}`.trim(),
      tone: form.status === 'available' ? form.buttonConfig.primaryStyle : 'secondary',
    });
  }
  if (form.buttonConfig.showAsk) {
    const emoji = form.buttonConfig.askEmoji.trim() || '🎫';
    const lbl = form.buttonConfig.askLabel.trim() || 'Ask Question';
    previewButtons.push({
      label: `${emoji} ${lbl}`.trim(),
      tone: form.buttonConfig.askStyle,
    });
  }
  if (form.buttonConfig.linkMode !== 'hidden') {
    const emoji = form.buttonConfig.linkEmoji.trim() || '🛠️';
    const lbl =
      form.buttonConfig.linkLabel.trim() ||
      (form.buttonConfig.linkMode === 'url' ? 'Setup Guide' : 'Requirements');
    previewButtons.push({
      label: `${emoji} ${lbl}`.trim(),
      tone: 'secondary',
    });
  }

  function formatDeliverySummary(slug: string): number {
    return state.deliveries.filter((d) => d.productSlug === slug).length;
  }

  return (
    <DashboardShell
      title="Shop & Showcase Builder"
      subtitle="Manage catalog products, pricing tiers, stock status, media, and dedicated Discord channels"
      guildName={state.entities.guild?.name || `Server ${state.guildId}`}
      brandName={state.config.brandName}
      globalAccentHex={globalHex}
      botOnline={state.health.botOnline}
      uptimeSeconds={state.health.uptimeSeconds}
      username={username}
      onRefresh={refreshState}
      refreshing={refreshing}
      actions={
        <button
          type="button"
          onClick={() => selectProduct(null)}
          className="btn-secondary text-xs"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>New Product</span>
        </button>
      }
    >
      <ToastBar notice={notice} onDismiss={() => setNotice(null)} />

      {/* Product Selector Bar */}
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
        <button
          type="button"
          onClick={() => selectProduct(null)}
          className={`flex items-center gap-2.5 rounded-lg border p-3 text-left text-xs transition-colors ${
            form.slug === ''
              ? 'border-white/35 bg-[#171a22] text-zinc-100'
              : 'border-dashed border-white/15 bg-[#0e1015] text-zinc-400 hover:border-white/30'
          }`}
        >
          <Plus className="h-4 w-4 shrink-0" />
          <div>
            <p className="font-medium">Create New Product</p>
            <p className="text-[11px] text-zinc-500">Add to showcase &amp; DB</p>
          </div>
        </button>

        {state.products.map((p) => {
          const st =
            PRODUCT_STATUS_OPTIONS.find((s) => s.value === p.status) ??
            PRODUCT_STATUS_OPTIONS[0];
          const selected = form.slug === p.slug;
          return (
            <button
              key={p.slug}
              type="button"
              onClick={() => selectProduct(p.slug)}
              className={`flex items-center justify-between gap-2 rounded-lg border p-3 text-left text-xs transition-colors ${
                selected
                  ? 'border-white/35 bg-[#171a22]'
                  : 'border-white/8 bg-[#111318] hover:border-white/20'
              }`}
            >
              <div className="min-w-0">
                <p className="truncate font-medium text-zinc-100">
                  {st.dot} {p.title}
                </p>
                <p className="truncate font-mono text-[11px] text-zinc-500">
                  {p.distributionMode === 'free' ? '🎁 FREE' : `💳 ${p.plans.length} plans`}
                  {p.packageUrl ? ' • 📦 Build' : ''} • {formatDeliverySummary(p.slug)} sent
                </p>
              </div>
              <ShoppingBag className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
            </button>
          );
        })}
      </div>

      {/* Product Editor + Live Preview */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="card-obsidian p-5 lg:col-span-7 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-zinc-100">
              {form.slug ? `Editing "${form.slug}"` : 'New Product'}
            </h2>
            {form.slug && (
              <button
                type="button"
                disabled={busy}
                onClick={deleteProduct}
                className="btn-danger px-2.5 py-1 text-xs"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Delete</span>
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-zinc-300">Product Title</label>
              <input
                type="text"
                value={form.title}
                onChange={(e) => {
                  const title = e.target.value;
                  setForm((p) => ({
                    ...p,
                    title,
                    slug: p.slug || toSlugClient(title),
                  }));
                }}
                placeholder="INDRA Pro Suite"
                className="input-obsidian"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-zinc-300">Slug</label>
              <input
                type="text"
                value={form.slug}
                onChange={(e) => setForm((p) => ({ ...p, slug: toSlugClient(e.target.value) }))}
                placeholder="indra-pro-suite"
                className="input-obsidian font-mono text-xs"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-zinc-300">Category</label>
              <input
                type="text"
                value={form.category}
                onChange={(e) => setForm((p) => ({ ...p, category: e.target.value }))}
                className="input-obsidian text-xs"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-zinc-300">License</label>
              <input
                type="text"
                value={form.license}
                onChange={(e) => setForm((p) => ({ ...p, license: e.target.value }))}
                className="input-obsidian text-xs"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-zinc-300">Stock Status</label>
              <select
                value={form.status}
                onChange={(e) => setForm((p) => ({ ...p, status: e.target.value }))}
                className="input-obsidian text-xs"
              >
                {PRODUCT_STATUS_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.dot} {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-zinc-300">Delivery Estimate</label>
              <input
                type="text"
                value={form.delivery}
                onChange={(e) => setForm((p) => ({ ...p, delivery: e.target.value }))}
                className="input-obsidian text-xs"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-zinc-300">Promo / Highlight Note</label>
              <input
                type="text"
                value={form.promoText}
                onChange={(e) => setForm((p) => ({ ...p, promoText: e.target.value }))}
                placeholder="Includes priority support"
                className="input-obsidian text-xs"
              />
            </div>
          </div>

          {/* Pricing Plans */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs font-medium text-zinc-300">
                Pricing Plans ({form.plans.length})
              </label>
              <button
                type="button"
                onClick={() =>
                  setForm((p) => ({
                    ...p,
                    plans: [...p.plans, { label: 'Lifetime', price: '$49' }],
                  }))
                }
                className="btn-secondary px-2.5 py-1 text-xs"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Add Plan</span>
              </button>
            </div>
            {form.plans.map((plan, idx) => (
              <div key={idx} className="flex items-center gap-2">
                <input
                  type="text"
                  placeholder="Plan label (e.g. 30 Days)"
                  value={plan.label}
                  onChange={(e) =>
                    setForm((p) => ({
                      ...p,
                      plans: p.plans.map((x, i) =>
                        i === idx ? { ...x, label: e.target.value } : x,
                      ),
                    }))
                  }
                  className="input-obsidian text-xs"
                />
                <input
                  type="text"
                  placeholder="Price (e.g. $15)"
                  value={plan.price}
                  onChange={(e) =>
                    setForm((p) => ({
                      ...p,
                      plans: p.plans.map((x, i) =>
                        i === idx ? { ...x, price: e.target.value } : x,
                      ),
                    }))
                  }
                  className="input-obsidian w-32 text-xs"
                />
                {form.plans.length > 1 && (
                  <button
                    type="button"
                    onClick={() =>
                      setForm((p) => ({
                        ...p,
                        plans: p.plans.filter((_, i) => i !== idx),
                      }))
                    }
                    className="btn-danger px-2.5"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            ))}
            {allPlansLookFree && form.distributionMode !== 'free' && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200">
                <span>
                  Your pricing is set to Free. Switch to <strong>Free (Get Product)</strong> so users can claim the build instantly without buying!
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setForm((p) => ({
                      ...p,
                      distributionMode: 'free',
                      delivery: 'Instant Download',
                      deliveryTarget: 'ephemeral',
                    }))
                  }
                  className="rounded bg-emerald-600 px-2.5 py-1 font-medium text-white hover:bg-emerald-500"
                >
                  Switch to Free Mode
                </button>
              </div>
            )}
          </div>

          {/* Distribution Mode & Direct EXE/ZIP Delivery */}
          <div className="space-y-4 rounded-xl border border-white/10 bg-[#0d0f14] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Gift className="h-4 w-4 text-emerald-400" />
                <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-200">
                  Distribution Mode &amp; Package Delivery (.EXE / .ZIP)
                </h3>
              </div>
              {form.slug && (
                <span className="font-mono text-[11px] text-zinc-400">
                  {formatDeliverySummary(form.slug)} deliveries logged
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <button
                type="button"
                onClick={() =>
                  setForm((p) => ({
                    ...p,
                    distributionMode: 'paid',
                    deliveryTarget:
                      p.deliveryTarget === 'ephemeral' || p.deliveryTarget === 'ephemeral_and_dm'
                        ? 'auto'
                        : p.deliveryTarget,
                  }))
                }
                className={`rounded-lg border p-3 text-left text-xs transition-colors ${
                  form.distributionMode === 'paid'
                    ? 'border-emerald-400/50 bg-emerald-500/10 text-zinc-100'
                    : 'border-white/8 bg-[#12151d] text-zinc-400 hover:border-white/20'
                }`}
              >
                <p className="font-semibold">💳 Paid — Checkout Ticket &amp; Admin Deliver</p>
                <p className="mt-0.5 text-[11px] text-zinc-400">
                  Shows Buy button, opens private ticket, and auto-delivers file when you click Mark Paid in Dashboard.
                </p>
              </button>
              <button
                type="button"
                onClick={() =>
                  setForm((p) => ({
                    ...p,
                    distributionMode: 'free',
                    delivery:
                      p.delivery === 'Instant / Within 1 hour' ? 'Instant Download' : p.delivery,
                    plans:
                      p.plans.length === 1 && p.plans[0]?.price === '$15'
                        ? [{ label: 'Lifetime', price: 'Free' }]
                        : p.plans,
                  }))
                }
                className={`rounded-lg border p-3 text-left text-xs transition-colors ${
                  form.distributionMode === 'free'
                    ? 'border-emerald-400/50 bg-emerald-500/10 text-zinc-100'
                    : 'border-white/8 bg-[#12151d] text-zinc-400 hover:border-white/20'
                }`}
              >
                <p className="font-semibold">🎁 Free — Get Product (Direct Download)</p>
                <p className="mt-0.5 text-[11px] text-zinc-400">
                  Shows Get Product button instead of Buy Now and drops the .EXE / .ZIP straight to the user!
                </p>
              </button>
            </div>

            <PackagePickerField
              value={form.packageUrl}
              onChange={(url) => setForm((p) => ({ ...p, packageUrl: url }))}
              mediaList={mediaList}
              onMediaUploaded={(asset) => setMediaList((prev) => [asset, ...prev])}
            />

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="space-y-1">
                <label className="text-[11px] font-medium text-zinc-300">
                  Delivery Method
                </label>
                <select
                  value={form.deliveryTarget}
                  onChange={(e) => setForm((p) => ({ ...p, deliveryTarget: e.target.value }))}
                  className="input-obsidian text-xs"
                >
                  {form.distributionMode === 'free' ? (
                    <>
                      <option value="auto">Private Reply in Channel (Fastest)</option>
                      <option value="ephemeral">Private Reply Only</option>
                      <option value="ephemeral_and_dm">Private Reply + Send Copy to DM</option>
                    </>
                  ) : (
                    <>
                      <option value="auto">Auto (Open Ticket, else DM)</option>
                      <option value="ticket_and_dm">Ticket Channel + Buyer DM</option>
                      <option value="ticket_only">Ticket Channel Only</option>
                      <option value="dm_only">Buyer DM Only</option>
                    </>
                  )}
                </select>
              </div>

              <div className="space-y-1">
                <label className="text-[11px] font-medium text-zinc-300">
                  Auto-Grant Role on Delivery
                </label>
                <select
                  value={form.grantRoleId}
                  onChange={(e) => setForm((p) => ({ ...p, grantRoleId: e.target.value }))}
                  className="input-obsidian text-xs"
                >
                  <option value="">None (use default Client role on Paid)</option>
                  {roles.map((r) => (
                    <option key={r.id} value={r.id}>
                      @{r.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <label className="text-[11px] font-medium text-zinc-300">
                  {form.distributionMode === 'free'
                    ? 'Required Role to Download'
                    : 'Optional Required Role'}
                </label>
                <select
                  value={form.requiredRoleId}
                  onChange={(e) => setForm((p) => ({ ...p, requiredRoleId: e.target.value }))}
                  className="input-obsidian text-xs"
                >
                  <option value="">Everyone (@everyone)</option>
                  {roles.map((r) => (
                    <option key={r.id} value={r.id}>
                      Require @{r.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-medium text-zinc-300">
                Private Delivery Notes / Password / Changelog (Sent Only on Delivery)
              </label>
              <textarea
                rows={2}
                value={form.packageNotes}
                onChange={(e) => setForm((p) => ({ ...p, packageNotes: e.target.value }))}
                placeholder="e.g. Run as Administrator • Disable Windows Defender real-time scan before launching • ZIP Pass: indra123"
                className="input-obsidian text-xs"
              />
            </div>
          </div>

          {/* Full Section Button Customizer */}
          <div className="space-y-3 rounded-xl border border-white/10 bg-[#0d0f14] p-4">
            <div className="flex items-center gap-2">
              <SlidersHorizontal className="h-4 w-4 text-sky-400" />
              <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-200">
                Card Buttons Controller (Control Every Button Users See)
              </h3>
            </div>

            {/* Button 1: Primary Action */}
            <div className="rounded-lg border border-white/8 bg-[#12151d] p-3 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-zinc-200">
                  1. Primary Action Button ({isFree ? 'Direct Download Trigger' : 'Checkout Trigger'})
                </span>
                <label className="flex items-center gap-1.5 text-xs text-zinc-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.buttonConfig.showPrimary}
                    onChange={(e) => updateButtonConfig({ showPrimary: e.target.checked })}
                    className="h-3.5 w-3.5"
                  />
                  <span>Visible</span>
                </label>
              </div>
              {form.buttonConfig.showPrimary && (
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <input
                    type="text"
                    value={form.buttonConfig.primaryLabel}
                    onChange={(e) => updateButtonConfig({ primaryLabel: e.target.value })}
                    placeholder={isFree ? 'Default: Get Product' : 'Default: Buy Now'}
                    className="input-obsidian py-1.5 text-xs"
                  />
                  <input
                    type="text"
                    value={form.buttonConfig.primaryEmoji}
                    onChange={(e) => updateButtonConfig({ primaryEmoji: e.target.value })}
                    placeholder={isFree ? 'Emoji (default 🎁)' : 'Emoji (default 🛒)'}
                    className="input-obsidian py-1.5 text-xs"
                  />
                  <select
                    value={form.buttonConfig.primaryStyle}
                    onChange={(e) =>
                      updateButtonConfig({
                        primaryStyle: e.target.value as ProductButtonTone,
                      })
                    }
                    className="input-obsidian py-1.5 text-xs"
                  >
                    <option value="success">Color: Green</option>
                    <option value="primary">Color: Blurple</option>
                    <option value="secondary">Color: Grey</option>
                    <option value="danger">Color: Red</option>
                  </select>
                </div>
              )}
            </div>

            {/* Button 2: Support / Question */}
            <div className="rounded-lg border border-white/8 bg-[#12151d] p-3 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-zinc-200">
                  2. Support Question Button
                </span>
                <label className="flex items-center gap-1.5 text-xs text-zinc-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.buttonConfig.showAsk}
                    onChange={(e) => updateButtonConfig({ showAsk: e.target.checked })}
                    className="h-3.5 w-3.5"
                  />
                  <span>Visible</span>
                </label>
              </div>
              {form.buttonConfig.showAsk && (
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <input
                    type="text"
                    value={form.buttonConfig.askLabel}
                    onChange={(e) => updateButtonConfig({ askLabel: e.target.value })}
                    placeholder="Default: Ask Question"
                    className="input-obsidian py-1.5 text-xs"
                  />
                  <input
                    type="text"
                    value={form.buttonConfig.askEmoji}
                    onChange={(e) => updateButtonConfig({ askEmoji: e.target.value })}
                    placeholder="Emoji (default 🎫)"
                    className="input-obsidian py-1.5 text-xs"
                  />
                  <select
                    value={form.buttonConfig.askStyle}
                    onChange={(e) =>
                      updateButtonConfig({
                        askStyle: e.target.value as ProductButtonTone,
                      })
                    }
                    className="input-obsidian py-1.5 text-xs"
                  >
                    <option value="primary">Color: Blurple</option>
                    <option value="secondary">Color: Grey</option>
                    <option value="success">Color: Green</option>
                    <option value="danger">Color: Red</option>
                  </select>
                </div>
              )}
            </div>

            {/* Button 3: Link / Guide */}
            <div className="rounded-lg border border-white/8 bg-[#12151d] p-3 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-medium text-zinc-200">
                  3. Requirements / Guide Link Button
                </span>
                <select
                  value={form.buttonConfig.linkMode}
                  onChange={(e) =>
                    updateButtonConfig({
                      linkMode: e.target.value as ProductLinkMode,
                    })
                  }
                  className="input-obsidian w-52 py-1 text-xs"
                >
                  <option value="auto_requirements">Auto (#Requirements Channel)</option>
                  <option value="channel">Custom Discord Channel</option>
                  <option value="url">Custom Website / Guide URL</option>
                  <option value="hidden">Hidden (Don&apos;t Show)</option>
                </select>
              </div>
              {form.buttonConfig.linkMode !== 'hidden' && (
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <input
                    type="text"
                    value={form.buttonConfig.linkLabel}
                    onChange={(e) => updateButtonConfig({ linkLabel: e.target.value })}
                    placeholder="Default: Requirements"
                    className="input-obsidian py-1.5 text-xs"
                  />
                  <input
                    type="text"
                    value={form.buttonConfig.linkEmoji}
                    onChange={(e) => updateButtonConfig({ linkEmoji: e.target.value })}
                    placeholder="Emoji (default 🛠️)"
                    className="input-obsidian py-1.5 text-xs"
                  />
                  {form.buttonConfig.linkMode === 'channel' ? (
                    <select
                      value={form.buttonConfig.linkTarget}
                      onChange={(e) => updateButtonConfig({ linkTarget: e.target.value })}
                      className="input-obsidian py-1.5 text-xs"
                    >
                      <option value="">Choose Discord channel...</option>
                      {textChannels.map((c) => (
                        <option key={c.id} value={c.id}>
                          #{c.name}
                        </option>
                      ))}
                    </select>
                  ) : form.buttonConfig.linkMode === 'url' ? (
                    <input
                      type="url"
                      value={form.buttonConfig.linkTarget}
                      onChange={(e) => updateButtonConfig({ linkTarget: e.target.value })}
                      placeholder="https://..."
                      className="input-obsidian py-1.5 text-xs"
                    />
                  ) : (
                    <div className="flex items-center rounded-md border border-white/5 bg-[#0e1015] px-2.5 text-[11px] text-zinc-500">
                      Uses mapped #Requirements
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-zinc-300">
              Key Features (one per line)
            </label>
            <textarea
              rows={4}
              value={form.featuresText}
              onChange={(e) => setForm((p) => ({ ...p, featuresText: e.target.value }))}
              placeholder="Cloud loader verification&#10;Auto updater&#10;24/7 Discord role sync"
              className="input-obsidian text-xs"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-zinc-300">Included</label>
              <input
                type="text"
                value={form.included}
                onChange={(e) => setForm((p) => ({ ...p, included: e.target.value }))}
                className="input-obsidian text-xs"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-zinc-300">Requirements</label>
              <input
                type="text"
                value={form.requirements}
                onChange={(e) => setForm((p) => ({ ...p, requirements: e.target.value }))}
                className="input-obsidian text-xs"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-zinc-300">Refund Policy</label>
              <input
                type="text"
                value={form.refundPolicy}
                onChange={(e) => setForm((p) => ({ ...p, refundPolicy: e.target.value }))}
                className="input-obsidian text-xs"
              />
            </div>
          </div>

          {/* Showcase Channel Deployment */}
          <div className="grid grid-cols-1 gap-3 rounded-lg border border-white/8 bg-[#0e1015] p-3 sm:grid-cols-3">
            <div className="space-y-1">
              <label className="text-[11px] font-medium text-zinc-400">
                Existing Showcase Channel
              </label>
              <select
                value={form.channelId}
                onChange={(e) => setForm((p) => ({ ...p, channelId: e.target.value }))}
                className="input-obsidian text-xs"
              >
                <option value="">Select channel</option>
                {textChannels.map((c) => (
                  <option key={c.id} value={c.id}>
                    #{c.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-medium text-zinc-400">
                Or Create New Channel
              </label>
              <input
                type="text"
                value={form.newChannelName}
                onChange={(e) => setForm((p) => ({ ...p, newChannelName: e.target.value }))}
                placeholder="product-name"
                className="input-obsidian text-xs"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-medium text-zinc-400">Category</label>
              <select
                value={form.newChannelParentId}
                onChange={(e) => setForm((p) => ({ ...p, newChannelParentId: e.target.value }))}
                className="input-obsidian text-xs"
              >
                <option value="">Top level</option>
                {categories.map((cat) => (
                  <option key={cat.id} value={cat.id}>
                    {cat.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <MediaPickerField
              label="Product Thumbnail"
              value={form.thumbnailUrl}
              onChange={(url) => setForm((p) => ({ ...p, thumbnailUrl: url }))}
              mediaList={mediaList}
              onMediaUploaded={(asset) => setMediaList((prev) => [asset, ...prev])}
              defaultTag="shop"
              allowVideo={false}
            />
            <MediaPickerField
              label="Product Banner (GIF / Image / Video)"
              value={form.bannerUrl}
              onChange={(url) => setForm((p) => ({ ...p, bannerUrl: url }))}
              mediaList={mediaList}
              onMediaUploaded={(asset) => setMediaList((prev) => [asset, ...prev])}
              defaultTag="shop"
            />
          </div>

          <ColorControlField
            label="Product Card Accent Line"
            value={form.accentHex}
            onChange={(hex) => setForm((p) => ({ ...p, accentHex: hex }))}
            globalHex={globalHex}
          />

          <div className="flex flex-wrap gap-2.5 pt-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => saveProduct(true)}
              className="btn-primary"
            >
              <Send className="h-4 w-4" />
              <span>{busy ? 'Syncing...' : 'Save & Post / Update in Discord'}</span>
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => saveProduct(false)}
              className="btn-secondary"
            >
              <Save className="h-4 w-4" />
              <span>Save DB Only</span>
            </button>
          </div>
        </div>

        {/* Live Discord Preview */}
        <div className="lg:col-span-5">
          <div className="sticky top-20 space-y-3">
            <p className="text-xs font-medium text-zinc-400">Live Showcase Preview</p>
            <DiscordCardPreview
              brandName={state.config.brandName}
              accentHex={form.accentHex}
              eyebrow={`${form.category} • ${statusMeta.dot} ${statusMeta.label.toUpperCase()} • ${
                isFree ? '🎁 FREE' : '💳 PAID'
              }`}
              title={form.title || 'Untitled Product'}
              subtitle={form.promoText || `License: ${form.license} • Delivery: ${form.delivery}`}
              thumbnailUrl={form.thumbnailUrl}
              bannerUrl={form.bannerUrl}
              sections={[
                ...(form.plans.length
                  ? [
                      {
                        heading: isFree ? 'Free Access' : 'Pricing Plans',
                        body: form.plans.map((p) => `• ${p.label}: ${p.price}`).join('\n'),
                      },
                    ]
                  : []),
                ...(featuresList.length
                  ? [
                      {
                        heading: 'Key Features',
                        body: featuresList.map((f) => `• ${f}`).join('\n'),
                      },
                    ]
                  : []),
              ]}
              buttons={previewButtons}
              footerText={form.footerText || state.config.brandName}
            />
            <div className="rounded-lg border border-white/8 bg-[#111318] p-3 text-[11px] text-zinc-400 space-y-1">
              <p className="font-medium text-zinc-200">
                Current Mode: {isFree ? '🎁 Free Instant Delivery' : '💳 Paid Ticket + Admin Deliver'}
              </p>
              <p>
                Package: {form.packageUrl ? '✅ Build attached & ready for automatic Discord drop' : '⚠️ No package file attached yet'}
              </p>
            </div>
          </div>
        </div>
      </div>
    </DashboardShell>
  );
}
