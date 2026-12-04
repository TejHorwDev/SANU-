'use client';

import Link from 'next/link';
import { useState } from 'react';
import {
  ArrowUpRight,
  Check,
  Film,
  Layers,
  Music2,
  Palette,
  ShieldCheck,
  ShoppingBag,
  Star,
  Ticket,
  Users,
} from 'lucide-react';
import type { DashboardState } from '@/lib/dashboardData';
import { formatBytes } from '@/lib/shared';
import ColorControlField from './ColorControlField';
import DashboardShell from './DashboardShell';
import DiscordCardPreview from './DiscordCardPreview';
import ToastBar, { type ToastNotice } from './ToastBar';

export default function OverviewClient({
  initialState,
  username,
}: {
  initialState: DashboardState;
  username: string;
}) {
  const [state, setState] = useState(initialState);
  const [refreshing, setRefreshing] = useState(false);
  const [accentHex, setAccentHex] = useState(initialState.config.globalAccentHex);
  const [applyingColor, setApplyingColor] = useState(false);
  const [notice, setNotice] = useState<ToastNotice | null>(null);

  async function refreshState() {
    setRefreshing(true);
    try {
      const res = await fetch('/api/dashboard/state', { cache: 'no-store' });
      if (res.ok) {
        const next = (await res.json()) as DashboardState;
        setState(next);
        setAccentHex(next.config.globalAccentHex);
      }
    } finally {
      setRefreshing(false);
    }
  }

  async function handleApplyEverywhere() {
    setApplyingColor(true);
    setNotice(null);
    try {
      const res = await fetch('/api/appearance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'apply_global_color',
          colorHex: accentHex,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        botSynced?: boolean;
        warning?: string | null;
        error?: string;
      };
      if (!res.ok || !json.ok) {
        setNotice({ type: 'error', message: json.error || 'Could not update global accent color' });
        return;
      }
      setNotice({
        type: 'success',
        message: json.botSynced
          ? `Applied ${accentHex.toUpperCase()} across all bot cards and live Discord messages.`
          : json.warning || `Saved ${accentHex.toUpperCase()} to Neon DB.`,
      });
      await refreshState();
    } catch {
      setNotice({ type: 'error', message: 'Request failed while applying accent color.' });
    } finally {
      setApplyingColor(false);
    }
  }

  const statCards = [
    {
      label: 'Active Clients',
      value: state.stats.activeOrders,
      meta: `${state.stats.totalOrders} total orders`,
      icon: Users,
      href: '/operations',
    },
    {
      label: 'Open Tickets',
      value: state.stats.openTickets,
      meta: `${state.stats.totalTickets} recorded`,
      icon: Ticket,
      href: '/operations',
    },
    {
      label: 'Verified Rating',
      value: state.stats.reviewCount > 0 ? `★ ${state.stats.avgRating}` : '—',
      meta: `${state.stats.reviewCount} reviews`,
      icon: Star,
      href: '/operations',
    },
    {
      label: 'Shop & Guides',
      value: state.stats.productCount + state.stats.guideCount,
      meta: `${state.stats.productCount} products • ${state.stats.guideCount} guides`,
      icon: ShoppingBag,
      href: '/shop',
    },
    {
      label: 'Neon Media Vault',
      value: state.stats.mediaCount,
      meta: `${formatBytes(state.stats.totalMediaBytes)} saved permanently`,
      icon: Film,
      href: '/media',
    },
  ];

  return (
    <DashboardShell
      title="Overview"
      subtitle="Unified status across Discord server, Neon database, and SANU bot modules"
      guildName={state.entities.guild?.name || `Server ${state.guildId}`}
      brandName={state.config.brandName}
      globalAccentHex={state.config.globalAccentHex}
      botOnline={state.health.botOnline}
      uptimeSeconds={state.health.uptimeSeconds}
      username={username}
      onRefresh={refreshState}
      refreshing={refreshing}
    >
      <ToastBar notice={notice} onDismiss={() => setNotice(null)} />

      {/* Summary Metric Strip */}
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-5">
        {statCards.map((card) => {
          const Icon = card.icon;
          return (
            <Link
              key={card.label}
              href={card.href}
              className="card-obsidian group flex flex-col justify-between p-4 transition-colors hover:border-white/20"
            >
              <div className="flex items-center justify-between text-xs text-zinc-400">
                <span>{card.label}</span>
                <Icon className="h-4 w-4 text-zinc-500 group-hover:text-zinc-300" />
              </div>
              <div className="mt-3">
                <div className="text-2xl font-semibold tracking-tight text-zinc-100">
                  {card.value}
                </div>
                <p className="mt-1 text-[11px] text-zinc-500">{card.meta}</p>
              </div>
            </Link>
          );
        })}
      </div>

      {/* Global Accent Line Color Control + Live Discord Card Preview */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="card-obsidian flex flex-col justify-between p-5 lg:col-span-6 space-y-5">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2 text-xs font-medium text-zinc-300">
              <Palette className="h-4 w-4 text-zinc-400" />
              <span>Unified Card Line Color</span>
            </div>
            <p className="text-xs leading-relaxed text-zinc-400">
              Controls the vertical left accent bar shown on Welcome, Rules, Links, Products,
              Guides, Tickets, Announcements, Proofs, Reviews, and Music cards across your server.
            </p>
          </div>

          <ColorControlField
            label="Pick Uniform Accent Color"
            value={accentHex}
            onChange={setAccentHex}
            helperText="Applying everywhere updates Neon database records and refreshes live Discord messages in-place."
          />

          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <button
              type="button"
              onClick={handleApplyEverywhere}
              disabled={applyingColor}
              className="btn-primary"
            >
              <Check className="h-4 w-4" />
              <span>{applyingColor ? 'Syncing Every Panel...' : 'Apply Same Color Everywhere'}</span>
            </button>
            <Link href="/appearance" className="btn-secondary">
              <span>Channel &amp; Role Routing</span>
              <ArrowUpRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>

        <div className="lg:col-span-6">
          <DiscordCardPreview
            brandName={state.config.brandName}
            accentHex={accentHex}
            eyebrow="UNIFIED SERVER APPEARANCE"
            title={state.config.brandName}
            subtitle="Every Discord container uses this vertical left line stripe so your entire server looks cohesive and uniform."
            buttons={[
              { label: 'Rules & Directory', tone: 'secondary' },
              { label: 'Open Shop', tone: 'primary' },
            ]}
          />
        </div>
      </div>

      {/* Quick Workspaces & Recent Activity */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="card-obsidian p-5 lg:col-span-7 space-y-3.5">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-zinc-100">Recent Client Orders</h2>
            <Link href="/operations" className="text-xs text-zinc-400 hover:text-zinc-200">
              Manage all
            </Link>
          </div>
          {state.orders.length === 0 ? (
            <p className="rounded-lg border border-white/8 bg-[#0e1015] py-8 text-center text-xs text-zinc-500">
              No client orders recorded yet.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-white/8 text-zinc-500">
                    <th className="pb-2 font-medium">User ID</th>
                    <th className="pb-2 font-medium">Product</th>
                    <th className="pb-2 font-medium">Plan</th>
                    <th className="pb-2 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/6">
                  {state.orders.slice(0, 6).map((ord) => (
                    <tr key={ord.id} className="text-zinc-300">
                      <td className="py-2.5 font-mono text-[11px]">{ord.userId}</td>
                      <td className="py-2.5 font-medium text-zinc-200">{ord.productSlug}</td>
                      <td className="py-2.5 text-zinc-400">{ord.planLabel}</td>
                      <td className="py-2.5">
                        <span
                          className={`inline-block rounded px-1.5 py-0.5 text-[10px] font-medium capitalize ${
                            ord.status === 'active'
                              ? 'bg-emerald-500/15 text-emerald-300'
                              : 'bg-zinc-500/15 text-zinc-400'
                          }`}
                        >
                          {ord.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="card-obsidian p-5 lg:col-span-5 space-y-3">
          <h2 className="text-sm font-semibold text-zinc-100">Quick Modules</h2>
          <div className="grid grid-cols-1 gap-2">
            {[
              {
                href: '/panels',
                label: 'Panels, Rules, Links & Guides',
                desc: 'Edit cards and sync messages cleanly without spam',
                icon: Layers,
              },
              {
                href: '/shop',
                label: 'Shop Product Builder',
                desc: 'Create products, plans & dedicated channels',
                icon: ShoppingBag,
              },
              {
                href: '/music',
                label: 'Music Console & Custom GIF Card',
                desc: 'Volume, DSP filters, 24/7 & permanent card GIF',
                icon: Music2,
              },
              {
                href: '/operations',
                label: 'Tickets, Proofs & Reviews',
                desc: 'Read transcripts, grant orders & moderate reviews',
                icon: ShieldCheck,
              },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className="flex items-center justify-between gap-3 rounded-lg border border-white/8 bg-[#0e1015] px-3.5 py-2.5 hover:border-white/20"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <Icon className="h-4 w-4 shrink-0 text-zinc-400" />
                    <div className="min-w-0">
                      <p className="truncate text-xs font-medium text-zinc-200">{item.label}</p>
                      <p className="truncate text-[11px] text-zinc-500">{item.desc}</p>
                    </div>
                  </div>
                  <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                </Link>
              );
            })}
          </div>
        </div>
      </div>
    </DashboardShell>
  );
}
