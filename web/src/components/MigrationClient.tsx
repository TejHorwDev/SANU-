'use client';

import { useState } from 'react';
import {
  ArrowLeftRight,
  Database,
  Eye,
  Play,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  Users,
} from 'lucide-react';
import type { DashboardState } from '@/lib/dashboardData';
import DashboardShell from './DashboardShell';
import ToastBar, { type ToastNotice } from './ToastBar';

interface PreviewScanItem {
  sourceMessageId: string;
  authorTag: string;
  createdAt: string;
  alreadySanuCard: boolean;
  summary: string;
  productSlug: string;
  userId: string | null;
  rating?: number;
  amountText?: string | null;
  paymentMethod?: string | null;
  mediaCount: number;
}

interface PreviewScanResponse {
  mode: 'proofs' | 'reviews' | 'general' | 'welcome';
  channelId: string;
  channelName: string;
  totalScanned: number;
  parseableCount: number;
  skippedAlreadyStyled: number;
  skippedUnparseable: number;
  items: PreviewScanItem[];
}

export default function MigrationClient({
  initialState,
  username,
}: {
  initialState: DashboardState;
  username: string;
}) {
  const [state, setState] = useState(initialState);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<ToastNotice | null>(null);

  // Legacy Channel Migration state
  const [mode, setMode] = useState<'proofs' | 'reviews' | 'general' | 'welcome'>('proofs');
  const [sourceChannelId, setSourceChannelId] = useState(
    initialState.config.paymentProofChannelId ?? '',
  );
  const [targetChannelId, setTargetChannelId] = useState('');
  const [limit, setLimit] = useState(100);
  const [defaultProductSlug, setDefaultProductSlug] = useState(
    initialState.products[0]?.slug ?? 'legacy-order',
  );
  const [deleteOriginals, setDeleteOriginals] = useState(true);
  const [saveMediaToNeon, setSaveMediaToNeon] = useState(true);
  const [createOrdersFromProofs, setCreateOrdersFromProofs] = useState(true);
  const [includeAlreadyStyled, setIncludeAlreadyStyled] = useState(false);
  const [previewResult, setPreviewResult] = useState<PreviewScanResponse | null>(null);

  // Legacy Role Migration state
  const [selectedRoleIds, setSelectedRoleIds] = useState<string[]>(
    initialState.config.clientRoleId ? [initialState.config.clientRoleId] : [],
  );
  const [roleProductSlug, setRoleProductSlug] = useState(
    initialState.products[0]?.slug ?? 'legacy-client',
  );
  const [rolePlanLabel, setRolePlanLabel] = useState('Legacy Verified Client');
  const [roleDuration, setRoleDuration] = useState('lifetime');
  const [grantUnifiedClientRole, setGrantUnifiedClientRole] = useState(true);
  const [rolePreview, setRolePreview] = useState<{
    totalMembersFound: number;
    createdOrders: number;
    alreadyHadOrder: number;
    members: Array<{ userId: string; username: string; alreadySynced: boolean }>;
  } | null>(null);

  const textChannels = state.entities.channels.filter((c) => c.kind === 'text');

  async function refreshState() {
    setRefreshing(true);
    try {
      const res = await fetch('/api/dashboard/state', { cache: 'no-store' });
      if (res.ok) {
        setState((await res.json()) as DashboardState);
      }
    } finally {
      setRefreshing(false);
    }
  }

  function switchMode(next: 'proofs' | 'reviews' | 'general' | 'welcome') {
    setMode(next);
    setPreviewResult(null);
    if (next === 'proofs') {
      setSourceChannelId(state.config.paymentProofChannelId ?? '');
      setDefaultProductSlug(state.products[0]?.slug ?? 'legacy-order');
    } else if (next === 'reviews') {
      setSourceChannelId(state.config.reviewChannelId ?? '');
      setDefaultProductSlug('general');
    } else if (next === 'welcome') {
      setSourceChannelId(state.config.welcomeChannelId ?? '');
    } else {
      setSourceChannelId('');
    }
  }

  async function handleFullSync() {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch('/api/migrate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'sync_all' }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        detectedChannels?: string[];
        detectedRoles?: string[];
        syncedCards?: string[];
        expiredOrdersSwept?: number;
        error?: string;
      };
      if (!res.ok || !json.ok) {
        setNotice({ type: 'error', message: json.error || 'Full sync failed' });
        return;
      }
      setNotice({
        type: 'success',
        message: `Synced server: detected ${json.detectedChannels?.length ?? 0} channel(s), ${json.detectedRoles?.length ?? 0} role(s), refreshed ${json.syncedCards?.length ?? 0} card group(s).`,
      });
      await refreshState();
    } finally {
      setBusy(false);
    }
  }

  async function handleChannelPreview() {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch('/api/migrate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'preview',
          mode,
          sourceChannelId: sourceChannelId || null,
          limit,
          defaultProductSlug,
          includeAlreadyStyled,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as PreviewScanResponse & {
        ok?: boolean;
        error?: string;
      };
      if (!res.ok || !json.ok) {
        setNotice({ type: 'error', message: json.error || 'Scan failed' });
        return;
      }
      setPreviewResult(json);
      setNotice({
        type: 'success',
        message: `Scanned ${json.totalScanned} messages in #${json.channelName}: ${json.parseableCount} ready to convert.`,
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleChannelExecute() {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch('/api/migrate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'execute',
          mode,
          sourceChannelId: sourceChannelId || null,
          targetChannelId: targetChannelId || null,
          limit,
          defaultProductSlug,
          deleteOriginals,
          saveMediaToNeon,
          createOrdersFromProofs,
          includeAlreadyStyled,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        migratedCount?: number;
        deletedCount?: number;
        savedMediaCount?: number;
        ordersCreatedCount?: number;
        error?: string;
      };
      if (!res.ok || !json.ok) {
        setNotice({ type: 'error', message: json.error || 'Migration failed' });
        return;
      }
      setNotice({
        type: 'success',
        message: `Migration complete: posted ${json.migratedCount ?? 0} new SANU card(s), saved ${json.savedMediaCount ?? 0} media file(s) to Neon, deleted ${json.deletedCount ?? 0} old message(s)${
          json.ordersCreatedCount ? `, created ${json.ordersCreatedCount} order(s)` : ''
        }.`,
      });
      setPreviewResult(null);
      await refreshState();
    } finally {
      setBusy(false);
    }
  }

  async function handleRoleSync(dryRun: boolean) {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch('/api/migrate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'roles',
          sourceRoleIds: selectedRoleIds,
          productSlug: roleProductSlug,
          planLabel: rolePlanLabel,
          durationRaw: roleDuration,
          grantUnifiedClientRole,
          dryRun,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        totalMembersFound?: number;
        createdOrders?: number;
        alreadyHadOrder?: number;
        syncedRoles?: number;
        members?: Array<{ userId: string; username: string; alreadySynced: boolean }>;
        error?: string;
      };
      if (!res.ok || !json.ok) {
        setNotice({ type: 'error', message: json.error || 'Role sync failed' });
        return;
      }
      setRolePreview({
        totalMembersFound: json.totalMembersFound ?? 0,
        createdOrders: json.createdOrders ?? 0,
        alreadyHadOrder: json.alreadyHadOrder ?? 0,
        members: json.members ?? [],
      });
      setNotice({
        type: 'success',
        message: dryRun
          ? `Found ${json.totalMembersFound ?? 0} member(s) holding selected role(s) (${json.alreadyHadOrder ?? 0} already synced).`
          : `Synced ${json.createdOrders ?? 0} new Client Order(s) across ${json.totalMembersFound ?? 0} member(s), assigned Client role to ${json.syncedRoles ?? 0}.`,
      });
      await refreshState();
    } finally {
      setBusy(false);
    }
  }

  function toggleRole(roleId: string) {
    setSelectedRoleIds((prev) =>
      prev.includes(roleId) ? prev.filter((id) => id !== roleId) : [...prev, roleId],
    );
  }

  return (
    <DashboardShell
      title="Sync & Legacy Migration"
      subtitle="Import existing roles, old payment proofs, old reviews & preview posts into unified SANU cards"
      guildName={state.entities.guild?.name || `Server ${state.guildId}`}
      brandName={state.config.brandName}
      globalAccentHex={state.config.globalAccentHex}
      botOnline={state.health.botOnline}
      uptimeSeconds={state.health.uptimeSeconds}
      username={username}
      onRefresh={refreshState}
      refreshing={refreshing}
      actions={
        <button
          type="button"
          disabled={busy}
          onClick={handleFullSync}
          className="btn-primary text-xs"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} />
          <span>Full Server Sync</span>
        </button>
      }
    >
      <ToastBar notice={notice} onDismiss={() => setNotice(null)} />

      {/* 1. One-Click Full Server Sync */}
      <div className="card-obsidian p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1 max-w-2xl">
          <div className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
            <Sparkles className="h-4 w-4 text-zinc-400" />
            <span>Auto-Detect Roles/Channels &amp; Unify All Existing SANU Cards</span>
          </div>
          <p className="text-xs text-zinc-400">
            Scans your Discord server to auto-map unconfigured channels/roles, refreshes Rules,
            Links, Shop, Guides, Ticket/Review panels, Music player, and enforces your global{' '}
            <code className="font-mono text-zinc-200">{state.config.globalAccentHex}</code> line
            color everywhere.
          </p>
        </div>
        <button type="button" disabled={busy} onClick={handleFullSync} className="btn-primary">
          <RefreshCw className={`h-4 w-4 ${busy ? 'animate-spin' : ''}`} />
          <span>{busy ? 'Syncing Server...' : 'Run Full Server Sync'}</span>
        </button>
      </div>

      {/* 2. Channel Message Migration Engine */}
      <div className="card-obsidian p-5 space-y-5">
        <div className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
          <ArrowLeftRight className="h-4 w-4 text-zinc-400" />
          <span>Legacy Channel Message Migrator (Read → Save Media to Neon → Repost → Clean Old)</span>
        </div>

        {/* Mode Selector */}
        <div className="flex flex-wrap gap-2">
          {(
            [
              {
                key: 'proofs',
                label: 'Old Payment Proofs',
                desc: 'Parses buyers, amounts, methods, downloads proof screenshots into Neon & optionally creates Orders',
              },
              {
                key: 'reviews',
                label: 'Old Client Reviews',
                desc: 'Imports stars, comments, reviewers & dates into Neon stats and updates #leave-a-review',
              },
              {
                key: 'welcome',
                label: 'Old Welcome Messages',
                desc: 'Converts past bot/join welcomes in #WELCOME into your active SANU Welcome Card design & removes old posts',
              },
              {
                key: 'general',
                label: 'Old Previews / Showcase / Posts',
                desc: 'Converts any old text/embed/media posts into uniform SANU cards + archives media permanently',
              },
            ] as const
          ).map((item) => {
            const active = mode === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => switchMode(item.key)}
                className={`flex-1 min-w-[220px] rounded-lg border p-3 text-left transition-colors ${
                  active
                    ? 'border-white/35 bg-[#171a22]'
                    : 'border-white/8 bg-[#0e1015] hover:border-white/20'
                }`}
              >
                <p className="text-xs font-semibold text-zinc-100">{item.label}</p>
                <p className="mt-1 text-[11px] text-zinc-400">{item.desc}</p>
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-1">
            <label className="text-xs font-medium text-zinc-300">Source Channel (Read Old)</label>
            <select
              value={sourceChannelId}
              onChange={(e) => setSourceChannelId(e.target.value)}
              className="input-obsidian text-xs"
            >
              <option value="">
                {mode === 'general' ? 'Select a channel...' : 'Mapped Default Channel'}
              </option>
              {textChannels.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.parentName ? `${c.parentName} / #${c.name}` : `#${c.name}`}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <label className="text-xs font-medium text-zinc-300">
              Target Channel (Post New)
            </label>
            <select
              value={targetChannelId}
              onChange={(e) => setTargetChannelId(e.target.value)}
              className="input-obsidian text-xs"
            >
              <option value="">Same as Source Channel</option>
              {textChannels.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.parentName ? `${c.parentName} / #${c.name}` : `#${c.name}`}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <label className="text-xs font-medium text-zinc-300">Max Messages to Read</label>
            <select
              value={limit}
              onChange={(e) => setLimit(Number(e.target.value))}
              className="input-obsidian text-xs"
            >
              <option value={25}>Last 25 messages</option>
              <option value={50}>Last 50 messages</option>
              <option value={100}>Last 100 messages</option>
              <option value={200}>Last 200 messages</option>
            </select>
          </div>

          {(mode === 'proofs' || mode === 'reviews') && (
            <div className="space-y-1">
              <label className="text-xs font-medium text-zinc-300">Fallback Product Slug</label>
              <input
                type="text"
                value={defaultProductSlug}
                onChange={(e) => setDefaultProductSlug(e.target.value)}
                className="input-obsidian font-mono text-xs"
              />
            </div>
          )}
        </div>

        {/* Options */}
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <label className="flex items-center gap-2.5 rounded-lg border border-white/8 bg-[#0e1015] px-3 py-2 text-xs text-zinc-200 cursor-pointer">
            <input
              type="checkbox"
              checked={saveMediaToNeon}
              onChange={(e) => setSaveMediaToNeon(e.target.checked)}
              className="h-4 w-4"
            />
            <Database className="h-3.5 w-3.5 text-zinc-400" />
            <span>Download old images / GIFs / videos permanently to Neon Vault</span>
          </label>

          <label className="flex items-center gap-2.5 rounded-lg border border-white/8 bg-[#0e1015] px-3 py-2 text-xs text-zinc-200 cursor-pointer">
            <input
              type="checkbox"
              checked={deleteOriginals}
              onChange={(e) => setDeleteOriginals(e.target.checked)}
              className="h-4 w-4"
            />
            <Trash2 className="h-3.5 w-3.5 text-zinc-400" />
            <span>Delete old original messages after new SANU card succeeds</span>
          </label>

          {mode === 'proofs' && (
            <label className="flex items-center gap-2.5 rounded-lg border border-white/8 bg-[#0e1015] px-3 py-2 text-xs text-zinc-200 cursor-pointer">
              <input
                type="checkbox"
                checked={createOrdersFromProofs}
                onChange={(e) => setCreateOrdersFromProofs(e.target.checked)}
                className="h-4 w-4"
              />
              <ShieldCheck className="h-3.5 w-3.5 text-zinc-400" />
              <span>Also create Client Orders for detected buyers</span>
            </label>
          )}

          <label className="flex items-center gap-2.5 rounded-lg border border-white/8 bg-[#0e1015] px-3 py-2 text-xs text-zinc-200 cursor-pointer">
            <input
              type="checkbox"
              checked={includeAlreadyStyled}
              onChange={(e) => setIncludeAlreadyStyled(e.target.checked)}
              className="h-4 w-4"
            />
            <span>Re-style existing SANU Components V2 cards too</span>
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={busy}
            onClick={handleChannelPreview}
            className="btn-secondary"
          >
            <Eye className="h-4 w-4" />
            <span>1. Preview Scan (Safe Dry-Run)</span>
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={handleChannelExecute}
            className="btn-primary"
          >
            <Play className="h-4 w-4" />
            <span>
              {busy ? 'Migrating & Reposting...' : '2. Run Migration & Post New Cards'}
            </span>
          </button>
        </div>

        {/* Preview Scan Results */}
        {previewResult && (
          <div className="space-y-3 rounded-lg border border-white/10 bg-[#0c0e12] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-zinc-100">
                Dry-Run Preview: #{previewResult.channelName}
              </span>
              <span className="font-mono text-zinc-400">
                Ready: {previewResult.parseableCount} • Already SANU:{' '}
                {previewResult.skippedAlreadyStyled} • Ignored: {previewResult.skippedUnparseable}
              </span>
            </div>

            {previewResult.items.length === 0 ? (
              <p className="py-4 text-center text-xs text-zinc-500">
                No un-migrated legacy messages found in the scanned window.
              </p>
            ) : (
              <div className="max-h-72 overflow-y-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-white/8 text-zinc-500">
                      <th className="pb-2 font-medium">Original Date</th>
                      <th className="pb-2 font-medium">Extracted Summary</th>
                      <th className="pb-2 font-medium">Product</th>
                      <th className="pb-2 font-medium">User / Meta</th>
                      <th className="pb-2 font-medium">Media</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/6">
                    {previewResult.items.map((item) => (
                      <tr key={item.sourceMessageId}>
                        <td className="py-2 font-mono text-[11px] text-zinc-400">
                          {new Date(item.createdAt).toLocaleDateString()}
                        </td>
                        <td className="py-2 text-zinc-200">{item.summary}</td>
                        <td className="py-2 font-mono text-[11px] text-zinc-300">
                          {item.productSlug}
                        </td>
                        <td className="py-2 font-mono text-[11px] text-zinc-400">
                          {item.userId || item.authorTag}
                          {item.rating ? ` • ★${item.rating}` : ''}
                          {item.amountText ? ` • ${item.amountText}` : ''}
                        </td>
                        <td className="py-2 font-mono text-[11px] text-zinc-300">
                          {item.mediaCount} file(s)
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>

      {/* 3. Legacy Roles -> Client Orders Importer */}
      <div className="card-obsidian p-5 space-y-4">
        <div className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
          <Users className="h-4 w-4 text-zinc-400" />
          <span>Legacy Buyer Roles → Client Orders Importer</span>
        </div>
        <p className="text-xs text-zinc-400">
          Select existing roles held by past buyers/clients on Discord. SANU scans members holding
          those roles, registers missing Client Orders in Neon without duplicates, and can unify them
          onto your main Client role.
        </p>

        <div className="flex flex-wrap gap-2">
          {state.entities.roles.map((role) => {
            const active = selectedRoleIds.includes(role.id);
            return (
              <button
                key={role.id}
                type="button"
                onClick={() => toggleRole(role.id)}
                className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs transition-colors ${
                  active
                    ? 'border-white/35 bg-white/12 text-zinc-100'
                    : 'border-white/8 bg-[#0e1015] text-zinc-400 hover:border-white/20'
                }`}
              >
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: role.hexColor || '#71717a' }}
                />
                <span>@{role.name}</span>
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="space-y-1">
            <label className="text-xs font-medium text-zinc-300">Recorded Product Slug</label>
            <input
              type="text"
              value={roleProductSlug}
              onChange={(e) => setRoleProductSlug(e.target.value)}
              className="input-obsidian font-mono text-xs"
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium text-zinc-300">Plan Label</label>
            <input
              type="text"
              value={rolePlanLabel}
              onChange={(e) => setRolePlanLabel(e.target.value)}
              className="input-obsidian text-xs"
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium text-zinc-300">
              License Duration (lifetime / 30d / 1y)
            </label>
            <input
              type="text"
              value={roleDuration}
              onChange={(e) => setRoleDuration(e.target.value)}
              className="input-obsidian text-xs"
            />
          </div>
        </div>

        <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
          <input
            type="checkbox"
            checked={grantUnifiedClientRole}
            onChange={(e) => setGrantUnifiedClientRole(e.target.checked)}
            className="h-4 w-4"
          />
          <span>Also assign your mapped unified @Client role to matched members</span>
        </label>

        <div className="flex flex-wrap gap-2.5">
          <button
            type="button"
            disabled={busy}
            onClick={() => handleRoleSync(true)}
            className="btn-secondary"
          >
            <Eye className="h-4 w-4" />
            <span>Scan Matching Members</span>
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => handleRoleSync(false)}
            className="btn-primary"
          >
            <Users className="h-4 w-4" />
            <span>Import &amp; Sync Client Orders</span>
          </button>
        </div>

        {rolePreview && (
          <div className="rounded-lg border border-white/10 bg-[#0c0e12] p-3.5 text-xs space-y-2">
            <p className="font-medium text-zinc-200">
              Matched {rolePreview.totalMembersFound} member(s) • Already had order:{' '}
              {rolePreview.alreadyHadOrder}
            </p>
            <div className="flex flex-wrap gap-1.5">
              {rolePreview.members.map((m) => (
                <span
                  key={m.userId}
                  className={`rounded border px-2 py-0.5 font-mono text-[11px] ${
                    m.alreadySynced
                      ? 'border-white/10 bg-white/5 text-zinc-400'
                      : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                  }`}
                >
                  @{m.username}
                </span>
              ))}
            </div>
          </div>
        )}
      </div>
    </DashboardShell>
  );
}
