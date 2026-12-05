'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  Bot,
  CheckCircle2,
  ExternalLink,
  Gift,
  KeyRound,
  Lock,
  MessageSquare,
  Plus,
  Radio,
  RefreshCw,
  Save,
  Send,
  ShieldAlert,
  Sparkles,
  Trash2,
  Users,
  XCircle,
  Youtube,
} from 'lucide-react';
import type { DashboardState } from '@/lib/dashboardData';
import ColorControlField from './ColorControlField';
import DashboardShell from './DashboardShell';
import DiscordCardPreview from './DiscordCardPreview';
import MediaPickerField, { type MediaAssetItem } from './MediaPickerModal';
import PackagePickerField from './PackagePickerField';
import ToastBar, { type ToastNotice } from './ToastBar';

type PrizeMode = 'license_key' | 'account_pass' | 'both' | 'package_only';
type ShareMode = 'unique_pool' | 'shared_single';
type GiveawayStatus = 'draft' | 'active' | 'ended';
type VerifyMode = 'ai_with_fallback' | 'staff_only' | 'none';
type DeliveryTarget = 'ticket_only' | 'dm_only' | 'ticket_and_dm';

function formatPoolForTextarea(
  g: DashboardState['giveaways'][number] | undefined | null,
): string {
  if (!g) return '';
  return (g.prizePool ?? [])
    .filter((item) => !item.claimedByUserId)
    .map((item) => {
      if (g.prizeMode === 'license_key') {
        return item.note ? `${item.licenseKey ?? ''} | ${item.note}` : item.licenseKey ?? '';
      }
      if (g.prizeMode === 'account_pass') {
        const pair = `${item.username ?? ''}:${item.password ?? ''}`;
        return item.note ? `${pair} | ${item.note}` : pair;
      }
      if (g.prizeMode === 'both') {
        return [item.licenseKey ?? '', item.username ?? '', item.password ?? '', item.note ?? '']
          .filter(Boolean)
          .join(' | ');
      }
      return '';
    })
    .filter(Boolean)
    .join('\n');
}

function countNonEmptyLines(text: string): number {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('#')).length;
}

export default function GiveawaysClient({
  initialState,
  username,
}: {
  initialState: DashboardState;
  username: string;
}) {
  const [state, setState] = useState(initialState);
  const [mediaList, setMediaList] = useState<MediaAssetItem[]>(initialState.media);
  const [refreshing, setRefreshing] = useState(false);
  const [liveSyncEnabled, setLiveSyncEnabled] = useState(true);
  const [lastLiveSync, setLastLiveSync] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<ToastNotice | null>(null);

  // YouTube + Gemini AI Config State (never holds raw stored key; only accepts new input)
  const [aiForm, setAiForm] = useState({
    geminiApiKey: '',
    youtubeChannelName: initialState.config.youtubeChannelName || 'DEV INDRA',
    youtubeChannelHandle: initialState.config.youtubeChannelHandle || '@devindra_oo',
    youtubeChannelUrl:
      initialState.config.youtubeChannelUrl || 'https://www.youtube.com/@devindra_oo',
    giveawayChannelId: initialState.config.giveawayChannelId ?? '',
  });
  const [aiTestMsg, setAiTestMsg] = useState<string | null>(null);

  const textChannels = state.entities.channels.filter((c) => c.kind === 'text');
  const roles = state.entities.roles;

  function buildGiveawayForm(g?: DashboardState['giveaways'][number] | null) {
    return {
      id: g?.id ?? null,
      slug: g?.slug ?? '',
      title: g?.title ?? '',
      description:
        g?.description ??
        'Subscribe to our YouTube channel and open a ticket screenshot to claim this drop!',
      productSlug: g?.productSlug ?? '',
      prizeMode: (g?.prizeMode ?? 'license_key') as PrizeMode,
      shareMode: (g?.shareMode ?? 'unique_pool') as ShareMode,
      prizePoolText: formatPoolForTextarea(g),
      maxClaims: g?.maxClaims ? String(g.maxClaims) : '10',
      packageFilename: g?.packageFilename ?? '',
      packageUrl: g?.packageUrl ?? null,
      packageNotes: g?.packageNotes ?? '',
      requirementsText: g?.requirementsText ?? '',
      requireYoutubeVerify: g?.requireYoutubeVerify ?? true,
      verifyMode: (g?.verifyMode ?? 'ai_with_fallback') as VerifyMode,
      deliveryTarget: (g?.deliveryTarget ?? 'ticket_only') as DeliveryTarget,
      requiredRoleId: g?.requiredRoleId ?? '',
      grantRoleId: g?.grantRoleId ?? '',
      channelId: g?.channelId ?? state.config.giveawayChannelId ?? '',
      thumbnailUrl: g?.thumbnailUrl ?? null,
      bannerUrl: g?.bannerUrl ?? null,
      accentHex: g?.accentHex ?? state.config.globalAccentHex,
      buttonLabel: g?.buttonLabel ?? '🎁 Claim Giveaway',
      status: (g?.status ?? 'active') as GiveawayStatus,
    };
  }

  const [form, setForm] = useState(() => buildGiveawayForm(initialState.giveaways[0]));
  const editingGiveaway = useMemo(
    () => state.giveaways.find((g) => g.id === form.id) ?? null,
    [state.giveaways, form.id],
  );

  const alreadyClaimedPoolCount = useMemo(
    () => (editingGiveaway?.prizePool ?? []).filter((i) => Boolean(i.claimedByUserId)).length,
    [editingGiveaway],
  );

  const unclaimedEnteredCount = useMemo(
    () =>
      form.prizeMode === 'package_only' ? 0 : countNonEmptyLines(form.prizePoolText),
    [form.prizeMode, form.prizePoolText],
  );

  const linkedProduct = useMemo(
    () => state.products.find((p) => p.slug === form.productSlug) ?? null,
    [state.products, form.productSlug],
  );

  async function syncLiveSnapshot() {
    if (typeof document !== 'undefined' && document.hidden) return;
    try {
      const res = await fetch('/api/giveaways/live', { cache: 'no-store' });
      if (!res.ok) return;
      const live = (await res.json()) as {
        ok?: boolean;
        serverTime?: string;
        giveaways?: DashboardState['giveaways'];
        giveawayClaims?: DashboardState['giveawayClaims'];
        aiConfig?: {
          giveawayChannelId: string | null;
          hasGeminiApiKey: boolean;
          geminiKeySource: 'dashboard' | 'env' | 'none';
          geminiKeyLast4: string | null;
          youtubeChannelName: string;
          youtubeChannelHandle: string;
          youtubeChannelUrl: string;
        };
        stats?: {
          giveawayCount: number;
          activeGiveaways: number;
          pendingGiveawayClaims: number;
        };
      };
      if (!live.ok) return;

      setState((prev) => ({
        ...prev,
        giveaways: live.giveaways ?? prev.giveaways,
        giveawayClaims: live.giveawayClaims ?? prev.giveawayClaims,
        config: live.aiConfig ? { ...prev.config, ...live.aiConfig } : prev.config,
        stats: live.stats ? { ...prev.stats, ...live.stats } : prev.stats,
      }));
      if (live.serverTime) {
        setLastLiveSync(live.serverTime);
      }
    } catch {
      // Transient network hiccups ignored silently on background poll.
    }
  }

  useEffect(() => {
    if (!liveSyncEnabled) return;
    const timer = setInterval(() => {
      void syncLiveSnapshot();
    }, 3000);
    const onVisible = () => {
      if (!document.hidden) {
        void syncLiveSnapshot();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [liveSyncEnabled]);

  async function refreshState() {
    setRefreshing(true);
    try {
      const res = await fetch('/api/dashboard/state', { cache: 'no-store' });
      if (res.ok) {
        const next = (await res.json()) as DashboardState;
        setState(next);
        setMediaList(next.media);
        setAiForm((prev) => ({
          ...prev,
          youtubeChannelName: next.config.youtubeChannelName || 'DEV INDRA',
          youtubeChannelHandle: next.config.youtubeChannelHandle || '@devindra_oo',
          youtubeChannelUrl:
            next.config.youtubeChannelUrl || 'https://www.youtube.com/@devindra_oo',
          giveawayChannelId: next.config.giveawayChannelId ?? prev.giveawayChannelId,
        }));
      }
    } finally {
      setRefreshing(false);
    }
  }

  async function saveAiSettings(clearKey = false) {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch('/api/giveaways', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'save_ai_settings',
          geminiApiKey: clearKey ? '' : aiForm.geminiApiKey,
          clearGeminiApiKey: clearKey,
          youtubeChannelName: aiForm.youtubeChannelName,
          youtubeChannelHandle: aiForm.youtubeChannelHandle,
          youtubeChannelUrl: aiForm.youtubeChannelUrl,
          giveawayChannelId: aiForm.giveawayChannelId || null,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        setNotice({ type: 'error', message: json.error || 'Failed to save AI & YouTube settings.' });
        return;
      }
      setAiForm((prev) => ({ ...prev, geminiApiKey: '' }));
      setNotice({
        type: 'success',
        message: clearKey
          ? 'Cleared stored Gemini API key (Staff review mode remains active).'
          : 'Saved YouTube Verification & Google AI settings cleanly!',
      });
      await refreshState();
    } finally {
      setBusy(false);
    }
  }

  async function handleTestGeminiKey() {
    setBusy(true);
    setAiTestMsg(null);
    try {
      const res = await fetch('/api/giveaways', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'test_gemini_key',
          geminiApiKey: aiForm.geminiApiKey,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        message?: string;
        error?: string;
      };
      if (res.ok && json.ok) {
        setAiTestMsg(json.message || 'Connected to Google AI Studio!');
        setNotice({ type: 'success', message: json.message || 'Gemini API key verified!' });
      } else {
        setAiTestMsg(json.error || 'Key check failed');
        setNotice({ type: 'error', message: json.error || 'Key check failed' });
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleEnsureChannel() {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch('/api/giveaways', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'ensure_channel' }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        channelId?: string;
        autoCreated?: boolean;
        error?: string;
      };
      if (!res.ok || !json.ok || !json.channelId) {
        setNotice({ type: 'error', message: json.error || 'Could not create #🎉ɢɪᴠᴇᴀᴡᴀʏꜱ channel.' });
        return;
      }
      setAiForm((prev) => ({ ...prev, giveawayChannelId: json.channelId! }));
      setForm((prev) => ({ ...prev, channelId: prev.channelId || json.channelId! }));
      setNotice({
        type: 'success',
        message: json.autoCreated
          ? 'Auto-created read-only #🎉ɢɪᴠᴇᴀᴡᴀʏꜱ channel in Discord!'
          : 'Linked existing Giveaways channel cleanly!',
      });
      await refreshState();
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveGiveaway(syncDiscord: boolean) {
    if (!form.title.trim()) {
      setNotice({ type: 'error', message: 'Enter a Giveaway Title first.' });
      return;
    }

    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch('/api/giveaways', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'save',
          id: form.id,
          slug: form.slug,
          title: form.title,
          description: form.description,
          productSlug: form.productSlug || null,
          prizeMode: form.prizeMode,
          shareMode: form.shareMode,
          prizePoolText: form.prizePoolText,
          maxClaims: Number(form.maxClaims) || 0,
          packageFilename: form.packageFilename || null,
          packageUrl: form.packageUrl,
          packageNotes: form.packageNotes || null,
          requirementsText: form.requirementsText || null,
          requireYoutubeVerify: form.verifyMode !== 'none',
          verifyMode: form.verifyMode,
          deliveryTarget: form.deliveryTarget,
          requiredRoleId: form.requiredRoleId || null,
          grantRoleId: form.grantRoleId || null,
          channelId: form.channelId || aiForm.giveawayChannelId || null,
          thumbnailUrl: form.thumbnailUrl,
          bannerUrl: form.bannerUrl,
          accentHex: form.accentHex,
          buttonLabel: form.buttonLabel,
          status: form.status,
          syncDiscord,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        id?: number;
        warning?: string | null;
        error?: string;
      };
      if (!res.ok || !json.ok) {
        setNotice({ type: 'error', message: json.error || 'Could not save giveaway.' });
        return;
      }
      setNotice({
        type: 'success',
        message: json.warning
          ? json.warning
          : syncDiscord
            ? 'Saved Giveaway & synced Claim Card live in Discord!'
            : 'Saved Giveaway draft cleanly!',
      });
      await refreshState();
      if (json.id && !form.id) {
        setForm((prev) => ({ ...prev, id: json.id! }));
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleStatusChange(giveawayId: number, status: GiveawayStatus) {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch('/api/giveaways', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'set_status', id: giveawayId, status }),
      });
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        setNotice({ type: 'error', message: json.error || 'Could not update giveaway status.' });
        return;
      }
      setNotice({ type: 'success', message: `Giveaway marked ${status.toUpperCase()} cleanly!` });
      await refreshState();
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteGiveaway(giveawayId: number, title: string) {
    if (!window.confirm(`Delete giveaway "${title}" and its claim logs?`)) {
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch('/api/giveaways', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'delete', id: giveawayId }),
      });
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        setNotice({ type: 'error', message: json.error || 'Could not delete giveaway.' });
        return;
      }
      setNotice({ type: 'success', message: `Deleted giveaway "${title}".` });
      if (form.id === giveawayId) {
        setForm(buildGiveawayForm(null));
      }
      await refreshState();
    } finally {
      setBusy(false);
    }
  }

  async function handleClaimModeration(
    claimId: number,
    claimAction: 'approve' | 'reject_retry' | 'reject_close',
  ) {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch('/api/giveaways', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'claim_action',
          claimId,
          claimAction,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        setNotice({ type: 'error', message: json.error || 'Claim moderation action failed.' });
        return;
      }
      setNotice({
        type: 'success',
        message:
          claimAction === 'approve'
            ? `Approved Claim #${claimId} and delivered prize inside Discord ticket!`
            : claimAction === 'reject_close'
              ? `Rejected Claim #${claimId}, released slot, and closed ticket.`
              : `Asked user for a clearer screenshot on Claim #${claimId}.`,
      });
      await refreshState();
    } finally {
      setBusy(false);
    }
  }

  const pendingClaims = useMemo(
    () => state.giveawayClaims.filter((c) => c.status !== 'delivered'),
    [state.giveawayClaims],
  );
  const deliveredClaims = useMemo(
    () => state.giveawayClaims.filter((c) => c.status === 'delivered'),
    [state.giveawayClaims],
  );

  const previewSlots =
    form.prizeMode === 'package_only'
      ? Math.max(1, Number(form.maxClaims) || 1)
      : form.shareMode === 'shared_single'
        ? Math.max(1, Number(form.maxClaims) || 1)
        : Math.max(alreadyClaimedPoolCount + unclaimedEnteredCount, Number(form.maxClaims) || 0);

  const prizePoolPlaceholder =
    form.prizeMode === 'license_key'
      ? 'INDRA-KEY-0001\nINDRA-KEY-0002\nINDRA-KEY-0003'
      : form.prizeMode === 'account_pass'
        ? 'indra_user1:Pass@2026\nindra_user2:Pass@9999'
        : 'INDRA-KEY-01 | user1 | pass123\nINDRA-KEY-02 | user2 | pass456';

  return (
    <DashboardShell
      title="Giveaways & YouTube AI Verification"
      subtitle="Host limited key/login & panel drops with 1-claim-per-account protection and automatic YouTube screenshot verification"
      guildName={state.entities.guild?.name || `Server ${state.guildId}`}
      brandName={state.config.brandName}
      globalAccentHex={state.config.globalAccentHex}
      botOnline={state.health.botOnline}
      uptimeSeconds={state.health.uptimeSeconds}
      username={username}
      onRefresh={refreshState}
      refreshing={refreshing}
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setLiveSyncEnabled((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
              liveSyncEnabled
                ? 'border-emerald-500/35 bg-emerald-500/12 text-emerald-300'
                : 'border-white/10 bg-[#0d0f14] text-zinc-400'
            }`}
            title={
              lastLiveSync
                ? `Last live update: ${new Date(lastLiveSync).toLocaleTimeString()}`
                : 'Polls Discord claims & distributed stock every 3 seconds'
            }
          >
            <Radio className={`h-3.5 w-3.5 ${liveSyncEnabled ? 'animate-pulse text-emerald-400' : ''}`} />
            <span>{liveSyncEnabled ? 'Live Sync ON' : 'Live Sync Paused'}</span>
          </button>
          <button
            type="button"
            onClick={() => setForm(buildGiveawayForm(null))}
            className="btn-secondary text-xs"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>New Giveaway</span>
          </button>
        </div>
      }
    >
      <ToastBar notice={notice} onDismiss={() => setNotice(null)} />

      {/* Top KPI Summary */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="card-obsidian p-4">
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span>Active Giveaways</span>
            <Gift className="h-4 w-4 text-emerald-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-zinc-100">
            {state.stats.activeGiveaways}
            <span className="ml-1.5 text-xs font-normal text-zinc-500">
              / {state.stats.giveawayCount} total
            </span>
          </div>
        </div>

        <div className="card-obsidian p-4">
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span>Prizes Delivered</span>
            <KeyRound className="h-4 w-4 text-sky-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-zinc-100">{deliveredClaims.length}</div>
        </div>

        <div className="card-obsidian p-4">
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span>Pending Verification</span>
            <ShieldAlert
              className={`h-4 w-4 ${pendingClaims.length > 0 ? 'text-amber-400' : 'text-zinc-500'}`}
            />
          </div>
          <div className="mt-2 text-2xl font-bold text-zinc-100">{pendingClaims.length}</div>
        </div>

        <div className="card-obsidian p-4">
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span>Google AI Vision</span>
            <Bot
              className={`h-4 w-4 ${state.config.hasGeminiApiKey ? 'text-emerald-400' : 'text-amber-400'}`}
            />
          </div>
          <div className="mt-2 text-sm font-semibold text-zinc-100">
            {state.config.hasGeminiApiKey
              ? `Connected (${state.config.geminiKeyLast4 ? `••••${state.config.geminiKeyLast4}` : 'env'})`
              : 'Manual Staff Review'}
          </div>
          <div className="mt-0.5 text-[11px] text-zinc-500">
            Target: {state.config.youtubeChannelName} ({state.config.youtubeChannelHandle})
          </div>
        </div>
      </div>

      {/* Section 1: Google AI API Key + YouTube Target + Auto-Create #GIVEAWAYS */}
      <div className="card-obsidian p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Youtube className="h-4 w-4 text-red-400" />
            <h2 className="text-sm font-semibold text-zinc-100">
              YouTube Verification &amp; Google AI Studio Settings
            </h2>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={handleEnsureChannel}
            className="btn-secondary text-xs"
          >
            <Sparkles className="h-3.5 w-3.5 text-amber-300" />
            <span>Auto-Create #🎉ɢɪᴠᴇᴀᴡᴀʏꜱ Channel</span>
          </button>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-5">
          <div className="space-y-1.5 lg:col-span-2">
            <label className="text-xs font-medium text-zinc-300">
              Google AI (Gemini) API Key{' '}
              {state.config.hasGeminiApiKey && (
                <span className="ml-1 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] text-emerald-300">
                  Saved {state.config.geminiKeyLast4 ? `(••••${state.config.geminiKeyLast4})` : '(ENV)'}
                </span>
              )}
            </label>
            <input
              type="password"
              value={aiForm.geminiApiKey}
              onChange={(e) => setAiForm((p) => ({ ...p, geminiApiKey: e.target.value }))}
              placeholder={
                state.config.hasGeminiApiKey
                  ? 'Leave blank to keep existing saved API key'
                  : 'Paste AIza... key from aistudio.google.com'
              }
              className="input-obsidian text-xs font-mono"
              autoComplete="off"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-zinc-300">YouTube Channel Name</label>
            <input
              type="text"
              value={aiForm.youtubeChannelName}
              onChange={(e) => setAiForm((p) => ({ ...p, youtubeChannelName: e.target.value }))}
              placeholder="DEV INDRA"
              className="input-obsidian text-xs"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-zinc-300">YouTube Handle</label>
            <input
              type="text"
              value={aiForm.youtubeChannelHandle}
              onChange={(e) => setAiForm((p) => ({ ...p, youtubeChannelHandle: e.target.value }))}
              placeholder="@devindra_oo"
              className="input-obsidian text-xs"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-zinc-300">Default Giveaways Channel</label>
            <select
              value={aiForm.giveawayChannelId}
              onChange={(e) => setAiForm((p) => ({ ...p, giveawayChannelId: e.target.value }))}
              className="input-obsidian text-xs"
            >
              <option value="">Auto-create on first post</option>
              {textChannels.map((ch) => (
                <option key={ch.id} value={ch.id}>
                  #{ch.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-12 md:items-end">
          <div className="space-y-1.5 md:col-span-6">
            <label className="text-xs font-medium text-zinc-300">YouTube Subscribe Link URL</label>
            <input
              type="url"
              value={aiForm.youtubeChannelUrl}
              onChange={(e) => setAiForm((p) => ({ ...p, youtubeChannelUrl: e.target.value }))}
              placeholder="https://www.youtube.com/@devindra_oo"
              className="input-obsidian text-xs"
            />
          </div>
          <div className="flex flex-wrap gap-2 md:col-span-6 md:justify-end">
            <button
              type="button"
              disabled={busy}
              onClick={handleTestGeminiKey}
              className="btn-secondary text-xs"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>Test AI Key</span>
            </button>
            {state.config.geminiKeySource === 'dashboard' && (
              <button
                type="button"
                disabled={busy}
                onClick={() => saveAiSettings(true)}
                className="btn-danger text-xs"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Clear Key</span>
              </button>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={() => saveAiSettings(false)}
              className="btn-primary text-xs"
            >
              <Save className="h-3.5 w-3.5" />
              <span>Save AI &amp; YouTube Settings</span>
            </button>
          </div>
        </div>

        {aiTestMsg && (
          <div className="rounded-lg border border-white/10 bg-[#0e1015] px-3 py-2 text-xs text-zinc-200">
            {aiTestMsg}
          </div>
        )}
      </div>

      {/* Section 2: Pending Screenshot Review Queue (if any) */}
      {pendingClaims.length > 0 && (
        <div className="card-obsidian p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 text-amber-400" />
              <h2 className="text-sm font-semibold text-zinc-100">
                Verification Queue ({pendingClaims.length} Waiting)
              </h2>
            </div>
            <span className="text-xs text-zinc-400">
              Approve with 1 click to auto-deliver key/login &amp; .EXE/.ZIP inside their ticket
            </span>
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {pendingClaims.map((claim) => {
              const parent = state.giveaways.find((g) => g.id === claim.giveawayId);
              return (
                <div
                  key={claim.id}
                  className="rounded-lg border border-white/10 bg-[#0d0f14] p-4 space-y-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-xs font-semibold text-zinc-100">
                        Claim #{claim.id} • {claim.username ? `@${claim.username}` : claim.userId}
                      </div>
                      <div className="text-[11px] text-zinc-400">
                        {parent?.title || `Giveaway #${claim.giveawayId}`}
                      </div>
                    </div>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                        claim.status === 'needs_staff'
                          ? 'bg-amber-500/20 text-amber-300'
                          : 'bg-sky-500/20 text-sky-300'
                      }`}
                    >
                      {claim.status === 'needs_staff' ? 'Needs Staff Review' : 'Awaiting Screenshot'}
                    </span>
                  </div>

                  {claim.aiReason && (
                    <div className="rounded border border-white/5 bg-[#12151d] px-2.5 py-2 text-[11px] text-zinc-300">
                      <span className="font-semibold text-zinc-200">Check Note:</span> {claim.aiReason}
                      {claim.aiConfidence !== null && claim.aiConfidence > 0
                        ? ` (${claim.aiConfidence}% confidence)`
                        : ''}
                    </div>
                  )}

                  {claim.screenshotUrl && (
                    <a
                      href={claim.screenshotUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 text-xs text-sky-400 hover:underline"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      <span>View Uploaded Screenshot Proof</span>
                    </a>
                  )}

                  <div className="flex flex-wrap gap-2 pt-1">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleClaimModeration(claim.id, 'approve')}
                      className="btn-primary text-xs"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      <span>Approve &amp; Deliver</span>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleClaimModeration(claim.id, 'reject_retry')}
                      className="btn-secondary text-xs"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      <span>Ask New Screenshot</span>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleClaimModeration(claim.id, 'reject_close')}
                      className="btn-danger text-xs"
                    >
                      <XCircle className="h-3.5 w-3.5" />
                      <span>Reject &amp; Release Slot</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Section 3: Giveaway Builder + Live Discord Preview */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        <div className="card-obsidian p-5 xl:col-span-7 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
              <Gift className="h-4 w-4 text-rose-400" />
              <span>{form.id ? `Editing: ${form.title}` : 'Create New Giveaway Drop'}</span>
            </div>

            {state.giveaways.length > 0 && (
              <select
                value={form.id ?? ''}
                onChange={(e) => {
                  const selectedId = Number(e.target.value);
                  const found = state.giveaways.find((g) => g.id === selectedId) ?? null;
                  setForm(buildGiveawayForm(found));
                }}
                className="input-obsidian w-auto text-xs"
              >
                <option value="">+ Create New Giveaway</option>
                {state.giveaways.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.title} ({g.status})
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-zinc-300">Giveaway Title</label>
              <input
                type="text"
                value={form.title}
                onChange={(e) => setForm((p) => ({ ...p, title: e.target.value }))}
                placeholder="INDRA LOADER FREE KEYS"
                className="input-obsidian text-xs"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-zinc-300">Linked Shop Panel / Product (Optional)</label>
              <select
                value={form.productSlug}
                onChange={(e) => {
                  const slug = e.target.value;
                  const prod = state.products.find((p) => p.slug === slug);
                  setForm((p) => ({
                    ...p,
                    productSlug: slug,
                    packageUrl: p.packageUrl || prod?.packageUrl || null,
                    grantRoleId: p.grantRoleId || prod?.grantRoleId || '',
                  }));
                }}
                className="input-obsidian text-xs"
              >
                <option value="">Standalone Giveaway (.exe/.zip uploaded below)</option>
                {state.products.map((prod) => (
                  <option key={prod.slug} value={prod.slug}>
                    {prod.title} ({prod.slug})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-zinc-300">Card Description</label>
            <textarea
              rows={2}
              value={form.description}
              onChange={(e) => setForm((p) => ({ ...p, description: e.target.value }))}
              className="input-obsidian text-xs"
            />
          </div>

          {/* Prize Mode & Distribution Style */}
          <div className="space-y-2">
            <label className="text-xs font-medium text-zinc-300">What Reward Should SANU Deliver?</label>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {(
                [
                  { id: 'license_key', label: '🔑 License Keys' },
                  { id: 'account_pass', label: '👤 User & Pass' },
                  { id: 'both', label: '🧩 Key + Login' },
                  { id: 'package_only', label: '📦 File Only' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setForm((p) => ({ ...p, prizeMode: opt.id }))}
                  className={`rounded-lg border px-2.5 py-2 text-xs font-medium transition ${
                    form.prizeMode === opt.id
                      ? 'border-white/35 bg-white/12 text-zinc-100'
                      : 'border-white/10 bg-[#0d0f14] text-zinc-400 hover:border-white/20'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {form.prizeMode !== 'package_only' && (
            <div className="space-y-3 rounded-lg border border-white/10 bg-[#0d0f14] p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-zinc-200">
                  Prize Pool ({unclaimedEnteredCount} unclaimed ready
                  {alreadyClaimedPoolCount > 0 ? ` • ${alreadyClaimedPoolCount} already claimed` : ''})
                </span>
                <select
                  value={form.shareMode}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, shareMode: e.target.value as ShareMode }))
                  }
                  className="input-obsidian w-auto text-[11px]"
                >
                  <option value="unique_pool">1 Unique Prize Per Winner</option>
                  <option value="shared_single">Shared Same Key/Login For Up To N Users</option>
                </select>
              </div>

              <textarea
                rows={5}
                value={form.prizePoolText}
                onChange={(e) => setForm((p) => ({ ...p, prizePoolText: e.target.value }))}
                placeholder={prizePoolPlaceholder}
                className="input-obsidian font-mono text-xs"
              />
              <p className="text-[11px] text-zinc-500">
                1 item per line. For Username &amp; Password enter <code>username:password</code>. For
                Both enter <code>KEY | username | password</code>. Previously claimed items are kept safely when restocking.
              </p>

              {editingGiveaway && editingGiveaway.prizePool.length > 0 && (
                <div className="border-t border-white/10 pt-3 space-y-2">
                  <div className="flex items-center justify-between text-[11px] font-semibold text-zinc-300">
                    <span>Live Stock Distribution Tracker (Realtime)</span>
                    <span className="text-zinc-500">
                      {editingGiveaway.prizePool.filter((i) => !i.claimedByUserId).length} available •{' '}
                      {editingGiveaway.prizePool.filter((i) => Boolean(i.claimedByUserId)).length} distributed
                    </span>
                  </div>
                  <div className="max-h-44 overflow-y-auto space-y-1.5 pr-1">
                    {editingGiveaway.prizePool.map((item, idx) => {
                      const label = [
                        item.licenseKey,
                        item.username ? `${item.username}:${item.password ?? ''}` : null,
                      ]
                        .filter(Boolean)
                        .join(' | ');
                      const claimed = Boolean(item.claimedByUserId);
                      return (
                        <div
                          key={item.id}
                          className={`flex items-center justify-between gap-2 rounded border px-2.5 py-1.5 text-[11px] ${
                            claimed
                              ? 'border-zinc-700/60 bg-zinc-900/60 text-zinc-400'
                              : 'border-emerald-500/25 bg-emerald-500/5 text-emerald-200'
                          }`}
                        >
                          <span className="font-mono truncate">
                            #{idx + 1} {label || item.id}
                          </span>
                          {claimed ? (
                            <span className="inline-flex shrink-0 items-center gap-1 rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] text-zinc-300">
                              <Lock className="h-3 w-3 text-amber-400" />
                              Distributed to {item.claimedByUsername ? `@${item.claimedByUsername}` : item.claimedByUserId}
                            </span>
                          ) : (
                            <span className="shrink-0 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
                              Available
                            </span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-zinc-300">Max Claim Slots</label>
              <input
                type="number"
                min={1}
                max={5000}
                value={form.maxClaims}
                onChange={(e) => setForm((p) => ({ ...p, maxClaims: e.target.value }))}
                className="input-obsidian text-xs"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-zinc-300">Post to Channel</label>
              <select
                value={form.channelId}
                onChange={(e) => setForm((p) => ({ ...p, channelId: e.target.value }))}
                className="input-obsidian text-xs"
              >
                <option value="">Default (#🎉ɢɪᴠᴇᴀᴡᴀʏꜱ)</option>
                {textChannels.map((ch) => (
                  <option key={ch.id} value={ch.id}>
                    #{ch.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-zinc-300">Status</label>
              <select
                value={form.status}
                onChange={(e) =>
                  setForm((p) => ({ ...p, status: e.target.value as GiveawayStatus }))
                }
                className="input-obsidian text-xs"
              >
                <option value="active">🟢 Active (Live)</option>
                <option value="draft">📝 Draft (Hidden)</option>
                <option value="ended">🔒 Ended (Locked)</option>
              </select>
            </div>
          </div>

          <PackagePickerField
            label="Panel Build (.EXE / .ZIP / .7Z / MediaFire Link)"
            value={form.packageUrl}
            onChange={(next) => setForm((p) => ({ ...p, packageUrl: next }))}
            mediaList={mediaList}
            onMediaUploaded={(asset) => setMediaList((prev) => [asset, ...prev])}
            helperText={
              linkedProduct?.packageUrl
                ? `Optional override — leaves linked product "${linkedProduct.title}" package as automatic fallback if empty.`
                : 'Files ≤ 9.5 MB attach straight in Discord ticket; larger files & MediaFire URLs deliver as download buttons.'
            }
          />

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-zinc-300">Setup / Delivery Notes</label>
              <textarea
                rows={2}
                value={form.packageNotes}
                onChange={(e) => setForm((p) => ({ ...p, packageNotes: e.target.value }))}
                placeholder="Run as Administrator -> Paste Key -> Enjoy!"
                className="input-obsidian text-xs"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-zinc-300">Requirements Note (Shown on Card)</label>
              <textarea
                rows={2}
                value={form.requirementsText}
                onChange={(e) => setForm((p) => ({ ...p, requirementsText: e.target.value }))}
                placeholder="Windows 10/11 • Disable Defender before extracting"
                className="input-obsidian text-xs"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-zinc-300">Required Role (Optional)</label>
              <select
                value={form.requiredRoleId}
                onChange={(e) => setForm((p) => ({ ...p, requiredRoleId: e.target.value }))}
                className="input-obsidian text-xs"
              >
                <option value="">Anyone in Server</option>
                {roles.map((r) => (
                  <option key={r.id} value={r.id}>
                    @{r.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-zinc-300">Grant Role On Claim</label>
              <select
                value={form.grantRoleId}
                onChange={(e) => setForm((p) => ({ ...p, grantRoleId: e.target.value }))}
                className="input-obsidian text-xs"
              >
                <option value="">None</option>
                {roles.map((r) => (
                  <option key={r.id} value={r.id}>
                    @{r.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-zinc-300">Claim Button Label</label>
              <input
                type="text"
                value={form.buttonLabel}
                onChange={(e) => setForm((p) => ({ ...p, buttonLabel: e.target.value }))}
                className="input-obsidian text-xs"
              />
            </div>
          </div>

          <div className="space-y-2.5 rounded-lg border border-white/10 bg-[#0d0f14] p-4">
            <label className="text-xs font-semibold text-zinc-200">
              YouTube Screenshot Verification Mode (
              <strong>{aiForm.youtubeChannelName}</strong> / <code>{aiForm.youtubeChannelHandle}</code>)
            </label>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {(
                [
                  {
                    id: 'ai_with_fallback',
                    title: '🤖 AI Auto-Verify + Staff Fallback',
                    desc: 'Opens ticket, asks screenshot, Gemini AI verifies (pings Staff if busy/no key).',
                  },
                  {
                    id: 'staff_only',
                    title: '🛡️ Staff Manual Approval Only',
                    desc: 'Opens ticket, asks screenshot, waits for your 1-click Approve button.',
                  },
                  {
                    id: 'none',
                    title: '⚡ Instant (Skip Screenshot)',
                    desc: 'Caution: delivers Key & .EXE immediately with zero YouTube screenshot.',
                  },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() =>
                    setForm((p) => ({
                      ...p,
                      verifyMode: opt.id,
                      requireYoutubeVerify: opt.id !== 'none',
                    }))
                  }
                  className={`rounded-lg border p-2.5 text-left transition ${
                    form.verifyMode === opt.id
                      ? opt.id === 'none'
                        ? 'border-red-500/50 bg-red-500/12 text-red-200'
                        : 'border-emerald-500/45 bg-emerald-500/12 text-zinc-100'
                      : 'border-white/10 bg-[#12151d] text-zinc-400 hover:border-white/25'
                  }`}
                >
                  <div className="text-xs font-semibold">{opt.title}</div>
                  <div className="mt-0.5 text-[11px] opacity-80">{opt.desc}</div>
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2.5 rounded-lg border border-white/10 bg-[#0d0f14] p-4">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
              <MessageSquare className="h-3.5 w-3.5 text-sky-400" />
              <span>Where Should Verified Winners Receive Prize?</span>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {(
                [
                  {
                    id: 'ticket_only',
                    title: '💬 Ticket Chat Only',
                    desc: 'Sends key/login & package only inside the private #claim ticket.',
                  },
                  {
                    id: 'dm_only',
                    title: '📩 User DM Only',
                    desc: 'DMs prize + Done button cleanly (falls back to ticket if DMs locked).',
                  },
                  {
                    id: 'ticket_and_dm',
                    title: '📩💬 Both Ticket + DM',
                    desc: 'Sends prize card inside both the ticket channel and user DM.',
                  },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setForm((p) => ({ ...p, deliveryTarget: opt.id }))}
                  className={`rounded-lg border p-2.5 text-left transition ${
                    form.deliveryTarget === opt.id
                      ? 'border-sky-400/50 bg-sky-500/12 text-zinc-100'
                      : 'border-white/10 bg-[#12151d] text-zinc-400 hover:border-white/25'
                  }`}
                >
                  <div className="text-xs font-semibold">{opt.title}</div>
                  <div className="mt-0.5 text-[11px] opacity-80">{opt.desc}</div>
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <MediaPickerField
              label="Thumbnail Icon (Optional)"
              value={form.thumbnailUrl}
              onChange={(next) => setForm((p) => ({ ...p, thumbnailUrl: next }))}
              mediaList={mediaList}
              onMediaUploaded={(asset) => setMediaList((prev) => [asset, ...prev])}
              defaultTag="giveaway"
            />
            <MediaPickerField
              label="Banner Image / GIF (Optional)"
              value={form.bannerUrl}
              onChange={(next) => setForm((p) => ({ ...p, bannerUrl: next }))}
              mediaList={mediaList}
              onMediaUploaded={(asset) => setMediaList((prev) => [asset, ...prev])}
              defaultTag="giveaway"
            />
          </div>

          <ColorControlField
            label="Giveaway Card Accent Color"
            value={form.accentHex}
            onChange={(hex) => setForm((p) => ({ ...p, accentHex: hex }))}
          />

          <div className="flex flex-wrap gap-2.5 pt-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => handleSaveGiveaway(true)}
              className="btn-primary"
            >
              <Send className="h-4 w-4" />
              <span>{busy ? 'Syncing...' : 'Save & Post / Update in Discord'}</span>
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => handleSaveGiveaway(false)}
              className="btn-secondary"
            >
              <Save className="h-4 w-4" />
              <span>Save Draft Only</span>
            </button>
          </div>
        </div>

        {/* Live Card Preview */}
        <div className="xl:col-span-5 space-y-4">
          <DiscordCardPreview
            brandName={state.config.brandName}
            accentHex={form.accentHex}
            eyebrow={`🎁 GIVEAWAY DROP • ${form.status === 'active' ? '🟢 LIVE NOW' : form.status === 'ended' ? '🔒 ENDED' : '📝 DRAFT'}`}
            title={form.title || 'YOUR GIVEAWAY TITLE'}
            subtitle={`${form.description}\n\n• Remaining Slots: ${Math.max(0, previewSlots - (editingGiveaway?.claimedCount ?? 0))} / ${previewSlots}\n• Delivery: ${
              form.deliveryTarget === 'dm_only'
                ? 'Private User DM Only (+ Done auto-close)'
                : form.deliveryTarget === 'ticket_and_dm'
                  ? 'Ticket Chat + DM Backup (+ Done auto-close)'
                  : 'Private Ticket Chat Only (+ Done auto-close)'
            }\n• Verification: ${
              form.verifyMode === 'none'
                ? 'Instant Claim (No Screenshot)'
                : form.verifyMode === 'staff_only'
                  ? `YouTube Screenshot -> Staff Approval (${aiForm.youtubeChannelName})`
                  : `Subscribe to ${aiForm.youtubeChannelName} (${aiForm.youtubeChannelHandle})`
            }`}
            thumbnailUrl={form.thumbnailUrl}
            bannerUrl={form.bannerUrl}
            buttons={[
              {
                label: form.buttonLabel.replace(/^🎁\s*/u, '') || 'Claim Giveaway',
                tone: form.status === 'active' ? 'success' : 'secondary',
              },
              ...(form.verifyMode !== 'none'
                ? [{ label: `Subscribe: ${aiForm.youtubeChannelName}`, tone: 'secondary' as const }]
                : []),
            ]}
            footerText="Claiming opens private ticket • 1 claim per account"
          />
        </div>
      </div>

      {/* Section 4: Existing Giveaways List */}
      <div className="card-obsidian p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
            <Gift className="h-4 w-4 text-zinc-400" />
            <span>Configured Giveaways ({state.giveaways.length})</span>
          </div>
        </div>

        {state.giveaways.length === 0 ? (
          <p className="text-xs text-zinc-500">
            No giveaways created yet — fill out the Giveaway Builder above and hit Save &amp; Post!
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
            {state.giveaways.map((g) => {
              const capacity =
                g.prizeMode === 'package_only' || g.shareMode === 'shared_single'
                  ? Math.max(1, g.maxClaims)
                  : g.maxClaims > 0
                    ? Math.min(g.maxClaims, g.prizePool.length)
                    : g.prizePool.length;
              return (
                <div
                  key={g.id}
                  className="rounded-lg border border-white/10 bg-[#0d0f14] p-4 space-y-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-sm font-semibold text-zinc-100">{g.title}</div>
                      <div className="text-[11px] font-mono text-zinc-500">{g.slug}</div>
                    </div>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                        g.status === 'active'
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : g.status === 'ended'
                            ? 'bg-zinc-600/25 text-zinc-300'
                            : 'bg-amber-500/20 text-amber-300'
                      }`}
                    >
                      {g.status}
                    </span>
                  </div>

                  <div className="flex flex-wrap gap-3 text-xs text-zinc-400">
                    <span>
                      Claimed: <strong className="text-zinc-200">{g.claimedCount}</strong> / {capacity}
                    </span>
                    <span>Mode: {g.prizeMode}</span>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => setForm(buildGiveawayForm(g))}
                      className="btn-secondary text-xs"
                    >
                      Edit
                    </button>
                    {g.status === 'active' ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleStatusChange(g.id, 'ended')}
                        className="btn-secondary text-xs"
                      >
                        End Now
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleStatusChange(g.id, 'active')}
                        className="btn-secondary text-xs"
                      >
                        Reopen
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleDeleteGiveaway(g.id, g.title)}
                      className="btn-danger text-xs"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Section 5: Claim Audit Log */}
      <div className="card-obsidian p-5 space-y-3">
        <div className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
          <Users className="h-4 w-4 text-zinc-400" />
          <span>Recent Claim Audit Log ({deliveredClaims.length} Delivered)</span>
        </div>

        {deliveredClaims.length === 0 ? (
          <p className="text-xs text-zinc-500">No prizes delivered yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-white/10 text-zinc-400">
                <tr>
                  <th className="py-2 pr-3">User</th>
                  <th className="py-2 pr-3">Giveaway</th>
                  <th className="py-2 pr-3">Delivered Key / Login</th>
                  <th className="py-2 pr-3">Verified By</th>
                  <th className="py-2">Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5 text-zinc-200">
                {deliveredClaims.slice(0, 40).map((c) => {
                  const parent = state.giveaways.find((g) => g.id === c.giveawayId);
                  const cred = [
                    c.deliveredKey,
                    c.deliveredUsername ? `${c.deliveredUsername}:${c.deliveredPassword ?? ''}` : null,
                  ]
                    .filter(Boolean)
                    .join(' | ');
                  return (
                    <tr key={c.id}>
                      <td className="py-2 pr-3 font-mono text-[11px]">
                        {c.username ? `@${c.username}` : c.userId}
                      </td>
                      <td className="py-2 pr-3">{parent?.title || `#${c.giveawayId}`}</td>
                      <td className="py-2 pr-3 font-mono text-[11px] text-emerald-300">
                        {cred || c.deliveredPackageFilename || 'Package Delivered'}
                      </td>
                      <td className="py-2 pr-3 text-zinc-400">{c.reviewedBy || c.aiVerdict || '—'}</td>
                      <td className="py-2 text-zinc-500">
                        {c.deliveredAt ? new Date(c.deliveredAt).toLocaleString() : '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </DashboardShell>
  );
}
