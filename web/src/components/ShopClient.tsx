'use client';

import { useState } from 'react';
import { Plus, Save, Send, ShoppingBag, Trash2 } from 'lucide-react';
import type { DashboardState } from '@/lib/dashboardData';
import { PRODUCT_STATUS_OPTIONS, toSlugClient } from '@/lib/shared';
import ColorControlField from './ColorControlField';
import DashboardShell from './DashboardShell';
import DiscordCardPreview from './DiscordCardPreview';
import MediaPickerField, { type MediaAssetItem } from './MediaPickerModal';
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

  const first = initialState.products[0];
  const [form, setForm] = useState({
    slug: first?.slug ?? '',
    title: first?.title ?? '',
    category: first?.category ?? 'GENERAL',
    license: first?.license ?? 'STANDARD',
    status: first?.status ?? 'available',
    promoText: first?.promoText ?? '',
    delivery: first?.delivery ?? 'Instant / Within 1 hour',
    plans: first?.plans?.length
      ? first.plans
      : [{ label: '30 Days', price: '$15' }],
    featuresText: first?.features?.join('\n') ?? '',
    included: first?.included ?? '',
    requirements: first?.requirements ?? '',
    refundPolicy: first?.refundPolicy ?? '',
    thumbnailUrl: first?.thumbnailUrl ?? null,
    bannerUrl: first?.bannerUrl ?? null,
    accentHex: first?.accentHex ?? globalHex,
    footerText: first?.footerText ?? initialState.config.brandName,
    channelId: first?.channelId ?? '',
    newChannelName: '',
    newChannelParentId: '',
  });

  function selectProduct(slug: string | null) {
    if (!slug) {
      setForm({
        slug: '',
        title: '',
        category: 'GENERAL',
        license: 'STANDARD',
        status: 'available',
        promoText: '',
        delivery: 'Instant / Within 1 hour',
        plans: [{ label: '30 Days', price: '$15' }],
        featuresText: '',
        included: '',
        requirements: '',
        refundPolicy: '',
        thumbnailUrl: null,
        bannerUrl: null,
        accentHex: globalHex,
        footerText: state.config.brandName,
        channelId: '',
        newChannelName: '',
        newChannelParentId: '',
      });
      return;
    }
    const p = state.products.find((item) => item.slug === slug);
    if (!p) return;
    setForm({
      slug: p.slug,
      title: p.title,
      category: p.category,
      license: p.license,
      status: p.status,
      promoText: p.promoText ?? '',
      delivery: p.delivery,
      plans: p.plans.length ? p.plans : [{ label: '30 Days', price: '$15' }],
      featuresText: p.features.join('\n'),
      included: p.included ?? '',
      requirements: p.requirements ?? '',
      refundPolicy: p.refundPolicy ?? '',
      thumbnailUrl: p.thumbnailUrl,
      bannerUrl: p.bannerUrl,
      accentHex: p.accentHex,
      footerText: p.footerText,
      channelId: p.channelId ?? '',
      newChannelName: '',
      newChannelParentId: '',
    });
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
                  {p.slug} • {p.plans.length} plans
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
              eyebrow={`${form.category} • ${statusMeta.dot} ${statusMeta.label.toUpperCase()}`}
              title={form.title || 'Untitled Product'}
              subtitle={form.promoText || `License: ${form.license} • Delivery: ${form.delivery}`}
              thumbnailUrl={form.thumbnailUrl}
              bannerUrl={form.bannerUrl}
              sections={[
                ...(form.plans.length
                  ? [
                      {
                        heading: 'Pricing Plans',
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
              buttons={[
                { label: 'Buy Now (Open Ticket)', tone: 'success' },
                { label: 'Setup Guide', tone: 'secondary' },
              ]}
              footerText={form.footerText || state.config.brandName}
            />
          </div>
        </div>
      </div>
    </DashboardShell>
  );
}
