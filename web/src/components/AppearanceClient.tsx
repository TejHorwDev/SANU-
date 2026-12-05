'use client';

import { useState } from 'react';
import { Check, FolderPlus, Hash, Palette, Save, Shield } from 'lucide-react';
import type { DashboardState } from '@/lib/dashboardData';
import ColorControlField from './ColorControlField';
import DashboardShell from './DashboardShell';
import DiscordCardPreview from './DiscordCardPreview';
import ToastBar, { type ToastNotice } from './ToastBar';

export default function AppearanceClient({
  initialState,
  username,
}: {
  initialState: DashboardState;
  username: string;
}) {
  const [state, setState] = useState(initialState);
  const [form, setForm] = useState({
    brandName: initialState.config.brandName,
    globalAccentHex: initialState.config.globalAccentHex,
    memberRoleId: initialState.config.memberRoleId ?? '',
    clientRoleId: initialState.config.clientRoleId ?? '',
    staffRoleIds: initialState.config.staffRoleIds,
    adminChannelId: initialState.config.adminChannelId ?? '',
    registrationChannelId: initialState.config.registrationChannelId ?? '',
    welcomeChannelId: initialState.config.welcomeChannelId ?? '',
    rulesChannelId: initialState.config.rulesChannelId ?? '',
    linksChannelId: initialState.config.linksChannelId ?? '',
    announcementChannelId: initialState.config.announcementChannelId ?? '',
    paymentProofChannelId: initialState.config.paymentProofChannelId ?? '',
    reviewChannelId: initialState.config.reviewChannelId ?? '',
    reviewSubmitChannelId: initialState.config.reviewSubmitChannelId ?? '',
    ticketChannelId: initialState.config.ticketChannelId ?? '',
    ticketCategoryId: initialState.config.ticketCategoryId ?? '',
    transcriptChannelId: initialState.config.transcriptChannelId ?? '',
    clientChatChannelId: initialState.config.clientChatChannelId ?? '',
    supportVoiceChannelId: initialState.config.supportVoiceChannelId ?? '',
    musicTextChannelId: initialState.config.musicTextChannelId ?? '',
    musicVoiceChannelId: initialState.config.musicVoiceChannelId ?? '',
    giveawayChannelId: initialState.config.giveawayChannelId ?? '',
  });

  const [saving, setSaving] = useState(false);
  const [creatingChannel, setCreatingChannel] = useState(false);
  const [newChannelName, setNewChannelName] = useState('');
  const [newChannelParentId, setNewChannelParentId] = useState('');
  const [newChannelTopic, setNewChannelTopic] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [notice, setNotice] = useState<ToastNotice | null>(null);

  const textChannels = state.entities.channels.filter((c) => c.kind === 'text');
  const voiceChannels = state.entities.channels.filter((c) => c.kind === 'voice');
  const categories = state.entities.channels.filter((c) => c.kind === 'category');

  async function refreshState() {
    setRefreshing(true);
    try {
      const res = await fetch('/api/dashboard/state', { cache: 'no-store' });
      if (res.ok) {
        const next = (await res.json()) as DashboardState;
        setState(next);
      }
    } finally {
      setRefreshing(false);
    }
  }

  async function handleSave(applyEverywhere: boolean) {
    setSaving(true);
    setNotice(null);
    try {
      const res = await fetch('/api/appearance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'save_config',
          applyEverywhere,
          ...form,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        warning?: string | null;
        error?: string;
      };
      if (!res.ok || !json.ok) {
        setNotice({ type: 'error', message: json.error || 'Failed to save configuration' });
        return;
      }
      setNotice({
        type: 'success',
        message: json.warning
          ? json.warning
          : applyEverywhere
            ? 'Saved routing, brand, and applied unified line color across every bot feature.'
            : 'Saved appearance & server channel routing.',
      });
      await refreshState();
    } catch {
      setNotice({ type: 'error', message: 'Network error saving configuration.' });
    } finally {
      setSaving(false);
    }
  }

  async function handleCreateChannel(e: React.FormEvent) {
    e.preventDefault();
    if (!newChannelName.trim()) return;
    setCreatingChannel(true);
    setNotice(null);
    try {
      const res = await fetch('/api/appearance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'create_channel',
          name: newChannelName.trim(),
          parentId: newChannelParentId || null,
          topic: newChannelTopic.trim() || null,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        name?: string;
        error?: string;
      };
      if (!res.ok || !json.ok) {
        setNotice({ type: 'error', message: json.error || 'Could not create Discord channel' });
        return;
      }
      setNewChannelName('');
      setNewChannelTopic('');
      setNotice({ type: 'success', message: `Created Discord channel #${json.name}.` });
      await refreshState();
    } finally {
      setCreatingChannel(false);
    }
  }

  function toggleStaffRole(roleId: string) {
    setForm((prev) => ({
      ...prev,
      staffRoleIds: prev.staffRoleIds.includes(roleId)
        ? prev.staffRoleIds.filter((id) => id !== roleId)
        : [...prev.staffRoleIds, roleId],
    }));
  }

  function renderSelect(
    label: string,
    key: keyof typeof form,
    options: Array<{ id: string; name: string; parentName?: string | null }>,
    placeholder = 'Not assigned',
  ) {
    return (
      <div className="space-y-1.5">
        <label className="text-xs font-medium text-zinc-300">{label}</label>
        <select
          value={String(form[key] ?? '')}
          onChange={(e) => setForm((prev) => ({ ...prev, [key]: e.target.value }))}
          className="input-obsidian text-xs"
        >
          <option value="">{placeholder}</option>
          {options.map((opt) => (
            <option key={opt.id} value={opt.id}>
              {opt.parentName ? `${opt.parentName} / #${opt.name}` : `#${opt.name}`}
            </option>
          ))}
        </select>
      </div>
    );
  }

  return (
    <DashboardShell
      title="Appearance & Routing"
      subtitle="Brand title, uniform card line color, server channels, and role permissions"
      guildName={state.entities.guild?.name || `Server ${state.guildId}`}
      brandName={form.brandName}
      globalAccentHex={form.globalAccentHex}
      botOnline={state.health.botOnline}
      uptimeSeconds={state.health.uptimeSeconds}
      username={username}
      onRefresh={refreshState}
      refreshing={refreshing}
      actions={
        <button
          type="button"
          onClick={() => handleSave(false)}
          disabled={saving}
          className="btn-primary text-xs"
        >
          <Save className="h-3.5 w-3.5" />
          <span>{saving ? 'Saving...' : 'Save Changes'}</span>
        </button>
      }
    >
      <ToastBar notice={notice} onDismiss={() => setNotice(null)} />

      {/* Brand + Global Line Color */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="card-obsidian p-5 lg:col-span-6 space-y-5">
          <div className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
            <Palette className="h-4 w-4 text-zinc-400" />
            <span>Global Brand &amp; Line Color</span>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-zinc-300">Server Brand Name</label>
            <input
              type="text"
              value={form.brandName}
              onChange={(e) => setForm((prev) => ({ ...prev, brandName: e.target.value }))}
              className="input-obsidian text-sm"
              placeholder="INDRA BOT SYSTEM"
            />
          </div>

          <ColorControlField
            label="Global Card Accent Line Color"
            value={form.globalAccentHex}
            onChange={(hex) => setForm((prev) => ({ ...prev, globalAccentHex: hex }))}
            helperText="Click 'Apply Same Color Everywhere' to push this exact stripe color across Rules, Links, Products, Guides, Tickets, Reviews, and Music cards."
          />

          <div className="flex flex-wrap gap-2.5 pt-1">
            <button
              type="button"
              disabled={saving}
              onClick={() => handleSave(true)}
              className="btn-primary"
            >
              <Check className="h-4 w-4" />
              <span>{saving ? 'Applying...' : 'Apply Same Color Everywhere'}</span>
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => handleSave(false)}
              className="btn-secondary"
            >
              <Save className="h-4 w-4" />
              <span>Save Brand Only</span>
            </button>
          </div>
        </div>

        <div className="lg:col-span-6">
          <DiscordCardPreview
            brandName={form.brandName}
            accentHex={form.globalAccentHex}
            eyebrow="UNIFIED SERVER STYLE"
            title={form.brandName || 'INDRA BOT SYSTEM'}
            subtitle="All SANU cards across every channel render with this vertical left accent bar and consistent typography."
            buttons={[
              { label: 'Visit Store', tone: 'primary' },
              { label: 'Open Support Ticket', tone: 'secondary' },
            ]}
          />
        </div>
      </div>

      {/* Roles Mapping */}
      <div className="card-obsidian p-5 space-y-4">
        <div className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
          <Shield className="h-4 w-4 text-zinc-400" />
          <span>Role Permissions</span>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-zinc-300">Default Member Role</label>
            <select
              value={form.memberRoleId}
              onChange={(e) => setForm((p) => ({ ...p, memberRoleId: e.target.value }))}
              className="input-obsidian text-xs"
            >
              <option value="">Not assigned</option>
              {state.entities.roles.map((r) => (
                <option key={r.id} value={r.id}>
                  @{r.name}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-zinc-300">Verified Client Role</label>
            <select
              value={form.clientRoleId}
              onChange={(e) => setForm((p) => ({ ...p, clientRoleId: e.target.value }))}
              className="input-obsidian text-xs"
            >
              <option value="">Not assigned</option>
              {state.entities.roles.map((r) => (
                <option key={r.id} value={r.id}>
                  @{r.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="space-y-2">
          <label className="text-xs font-medium text-zinc-300">
            Staff Roles (Allowed to claim tickets, grant orders, and manage showcase)
          </label>
          <div className="flex flex-wrap gap-2">
            {state.entities.roles.length === 0 ? (
              <span className="text-xs text-zinc-500">
                Bot offline or no roles loaded — start bot to pick roles.
              </span>
            ) : (
              state.entities.roles.map((role) => {
                const selected = form.staffRoleIds.includes(role.id);
                return (
                  <button
                    key={role.id}
                    type="button"
                    onClick={() => toggleStaffRole(role.id)}
                    className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs transition-colors ${
                      selected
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
              })
            )}
          </div>
        </div>
      </div>

      {/* Channel Routing Grid */}
      <div className="card-obsidian p-5 space-y-4">
        <div className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
          <Hash className="h-4 w-4 text-zinc-400" />
          <span>Discord Channel Routing</span>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {renderSelect('Welcome Channel', 'welcomeChannelId', textChannels)}
          {renderSelect('Rules Panel Channel', 'rulesChannelId', textChannels)}
          {renderSelect('Website Links Channel', 'linksChannelId', textChannels)}
          {renderSelect('Announcements Channel', 'announcementChannelId', textChannels)}
          {renderSelect('Giveaways Drop Channel', 'giveawayChannelId', textChannels)}
          {renderSelect('Payment Proof Channel', 'paymentProofChannelId', textChannels)}
          {renderSelect('Client Reviews Display', 'reviewChannelId', textChannels)}
          {renderSelect('Review Submit Panel', 'reviewSubmitChannelId', textChannels)}
          {renderSelect('Ticket Open Panel Channel', 'ticketChannelId', textChannels)}
          {renderSelect('Ticket Category Folder', 'ticketCategoryId', categories)}
          {renderSelect('Ticket Transcript Logs', 'transcriptChannelId', textChannels)}
          {renderSelect('Registration Channel', 'registrationChannelId', textChannels)}
          {renderSelect('Client Chat Channel', 'clientChatChannelId', textChannels)}
          {renderSelect('Admin Alerts Channel', 'adminChannelId', textChannels)}
          {renderSelect('Music Commands Channel', 'musicTextChannelId', textChannels)}
          {renderSelect('Music Voice Channel', 'musicVoiceChannelId', voiceChannels)}
          {renderSelect('Support Voice Channel', 'supportVoiceChannelId', voiceChannels)}
        </div>
      </div>

      {/* Create New Discord Channel Helper */}
      <form onSubmit={handleCreateChannel} className="card-obsidian p-5 space-y-4">
        <div className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
          <FolderPlus className="h-4 w-4 text-zinc-400" />
          <span>Create New Discord Text Channel</span>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <input
            type="text"
            value={newChannelName}
            onChange={(e) => setNewChannelName(e.target.value)}
            placeholder="channel-name (e.g. vip-showcase)"
            className="input-obsidian text-xs"
            required
          />
          <select
            value={newChannelParentId}
            onChange={(e) => setNewChannelParentId(e.target.value)}
            className="input-obsidian text-xs"
          >
            <option value="">No Category (Top level)</option>
            {categories.map((cat) => (
              <option key={cat.id} value={cat.id}>
                {cat.name}
              </option>
            ))}
          </select>
          <div className="flex gap-2">
            <input
              type="text"
              value={newChannelTopic}
              onChange={(e) => setNewChannelTopic(e.target.value)}
              placeholder="Optional topic..."
              className="input-obsidian text-xs"
            />
            <button type="submit" disabled={creatingChannel} className="btn-secondary shrink-0">
              <span>{creatingChannel ? 'Creating...' : 'Create'}</span>
            </button>
          </div>
        </div>
      </form>
    </DashboardShell>
  );
}
