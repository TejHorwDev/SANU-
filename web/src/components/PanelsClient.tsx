'use client';

import { useState } from 'react';
import {
  BookOpen,
  Link2,
  Megaphone,
  Plus,
  Save,
  ScrollText,
  Send,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { DashboardState } from '@/lib/dashboardData';
import { intToHexColor, PANEL_DEFAULTS, toSlugClient } from '@/lib/shared';
import ColorControlField from './ColorControlField';
import DashboardShell from './DashboardShell';
import DiscordCardPreview from './DiscordCardPreview';
import MediaPickerField, { type MediaAssetItem } from './MediaPickerModal';
import ToastBar, { type ToastNotice } from './ToastBar';

type PanelTab = 'welcome' | 'rules' | 'links' | 'announcement' | 'guides';

interface LinkItemForm {
  id: string;
  label: string;
  url: string;
  description?: string;
}

export default function PanelsClient({
  initialState,
  username,
}: {
  initialState: DashboardState;
  username: string;
}) {
  const [state, setState] = useState(initialState);
  const [tab, setTab] = useState<PanelTab>('welcome');
  const [mediaList, setMediaList] = useState<MediaAssetItem[]>(initialState.media);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<ToastNotice | null>(null);

  const globalHex = state.config.globalAccentHex;
  const textChannels = state.entities.channels.filter((c) => c.kind === 'text');
  const categories = state.entities.channels.filter((c) => c.kind === 'category');

  // Welcome state
  const rawWelcome = (initialState.panels['welcome-config']?.payloadJson ?? {}) as Record<string, unknown>;
  const [welcome, setWelcome] = useState({
    title: String(rawWelcome.title ?? PANEL_DEFAULTS.welcome.title),
    subtitle: String(rawWelcome.subtitle ?? PANEL_DEFAULTS.welcome.subtitle),
    bannerUrl: (rawWelcome.bannerUrl as string | null) ?? null,
    pingUser: typeof rawWelcome.pingUser === 'boolean' ? rawWelcome.pingUser : true,
    accentHex:
      typeof rawWelcome.accentColor === 'number'
        ? intToHexColor(rawWelcome.accentColor)
        : globalHex,
  });

  // Rules state
  const rawRules = (initialState.panels.rules?.payloadJson ?? {}) as Record<string, unknown>;
  const [rules, setRules] = useState({
    title: String(rawRules.title ?? PANEL_DEFAULTS.rules.title),
    subtitle: String(rawRules.subtitle ?? PANEL_DEFAULTS.rules.subtitle),
    rulesText: String(rawRules.rulesText ?? PANEL_DEFAULTS.rules.rulesText),
    thumbnailUrl: (rawRules.thumbnailUrl as string | null) ?? null,
    bannerUrl: (rawRules.bannerUrl as string | null) ?? null,
    accentHex:
      typeof rawRules.accentColor === 'number'
        ? intToHexColor(rawRules.accentColor)
        : globalHex,
  });

  // Links state
  const rawLinks = (initialState.panels.links?.payloadJson ?? {}) as Record<string, unknown>;
  const [links, setLinks] = useState({
    title: String(rawLinks.title ?? PANEL_DEFAULTS.links.title),
    description: String(rawLinks.description ?? PANEL_DEFAULTS.links.description),
    pingMembers: typeof rawLinks.pingMembers === 'boolean' ? rawLinks.pingMembers : true,
    thumbnailUrl: (rawLinks.thumbnailUrl as string | null) ?? null,
    bannerUrl: (rawLinks.bannerUrl as string | null) ?? null,
    accentHex:
      typeof rawLinks.accentColor === 'number'
        ? intToHexColor(rawLinks.accentColor)
        : globalHex,
    items: (Array.isArray(rawLinks.items) ? rawLinks.items : []) as LinkItemForm[],
  });

  // Announcement composer
  const [announce, setAnnounce] = useState({
    channelId: initialState.config.announcementChannelId ?? '',
    tag: 'SERVER UPDATE',
    title: '',
    message: '',
    pingMode: 'none' as 'none' | 'members' | 'clients' | 'everyone',
    bannerUrl: null as string | null,
    accentHex: globalHex,
  });

  // Guides state
  const firstGuide = initialState.guides[0];
  const [guideForm, setGuideForm] = useState({
    slug: firstGuide?.slug ?? '',
    title: firstGuide?.title ?? '',
    subtitle: firstGuide?.subtitle ?? '',
    bannerUrl: firstGuide?.bannerUrl ?? null,
    accentHex: firstGuide?.accentHex ?? globalHex,
    channelId: firstGuide?.channelId ?? '',
    newChannelName: '',
    newChannelParentId: '',
    sections: firstGuide?.sections?.length
      ? firstGuide.sections
      : [{ heading: 'Getting Started', body: 'Step-by-step setup instructions...' }],
    faqItems: firstGuide?.faqItems?.length ? firstGuide.faqItems : [],
  });

  function onMediaUploaded(asset: MediaAssetItem) {
    setMediaList((prev) => [asset, ...prev.filter((x) => x.id !== asset.id)]);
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

  function loadGuideIntoEditor(slug: string) {
    const found = state.guides.find((g) => g.slug === slug);
    if (!found) {
      setGuideForm({
        slug: '',
        title: '',
        subtitle: '',
        bannerUrl: null,
        accentHex: globalHex,
        channelId: '',
        newChannelName: '',
        newChannelParentId: '',
        sections: [{ heading: 'Overview', body: '' }],
        faqItems: [],
      });
      return;
    }
    setGuideForm({
      slug: found.slug,
      title: found.title,
      subtitle: found.subtitle ?? '',
      bannerUrl: found.bannerUrl,
      accentHex: found.accentHex,
      channelId: found.channelId ?? '',
      newChannelName: '',
      newChannelParentId: '',
      sections: found.sections.length
        ? found.sections
        : [{ heading: 'Overview', body: '' }],
      faqItems: found.faqItems,
    });
  }

  async function savePanel(
    panelKey: 'welcome-config' | 'rules' | 'links',
    payload: Record<string, unknown>,
    syncToDiscord: boolean,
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
          syncToDiscord,
          mediaChanged: true,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        botSynced?: boolean;
        warning?: string | null;
        error?: string;
      };
      if (!res.ok || !json.ok) {
        setNotice({ type: 'error', message: json.error || 'Failed to save panel' });
        return;
      }
      setNotice({
        type: 'success',
        message: json.warning
          ? `Saved to Neon DB (${json.warning})`
          : syncToDiscord && panelKey !== 'welcome-config'
            ? 'Saved to Neon DB and updated live Discord message cleanly.'
            : 'Saved configuration to Neon DB.',
      });
      await refreshState();
    } finally {
      setBusy(false);
    }
  }

  async function sendWelcomeTest() {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch('/api/panels', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'welcome_test' }),
      });
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        setNotice({ type: 'error', message: json.error || 'Could not dispatch test welcome' });
        return;
      }
      setNotice({ type: 'success', message: 'Dispatched welcome preview card into Discord welcome channel.' });
    } finally {
      setBusy(false);
    }
  }

  async function publishAnnouncement(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch('/api/panels', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'announcement', ...announce }),
      });
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        setNotice({ type: 'error', message: json.error || 'Could not post announcement' });
        return;
      }
      setNotice({ type: 'success', message: 'Announcement published live to Discord!' });
      setAnnounce((p) => ({ ...p, title: '', message: '' }));
    } finally {
      setBusy(false);
    }
  }

  async function saveGuide(syncToDiscord: boolean) {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch('/api/guides', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...guideForm, syncToDiscord }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        slug?: string;
        warning?: string | null;
        error?: string;
      };
      if (!res.ok || !json.ok) {
        setNotice({ type: 'error', message: json.error || 'Failed to save guide' });
        return;
      }
      if (json.slug) setGuideForm((g) => ({ ...g, slug: json.slug! }));
      setNotice({
        type: 'success',
        message: json.warning
          ? `Guide saved in Neon DB (${json.warning})`
          : syncToDiscord
            ? 'Guide saved and synced live to Discord channel.'
            : 'Guide draft saved to Neon DB.',
      });
      await refreshState();
    } finally {
      setBusy(false);
    }
  }

  async function deleteGuide() {
    if (!guideForm.slug) return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch(`/api/guides?slug=${encodeURIComponent(guideForm.slug)}&deleteDb=true`, {
        method: 'DELETE',
      });
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        setNotice({ type: 'error', message: json.error || 'Failed to delete guide' });
        return;
      }
      setNotice({ type: 'success', message: `Deleted guide "${guideForm.slug}".` });
      loadGuideIntoEditor('');
      await refreshState();
    } finally {
      setBusy(false);
    }
  }

  // Compute current live preview props for right column
  const previewProps = (() => {
    if (tab === 'welcome') {
      return {
        eyebrow: 'WELCOME ARRIVAL CARD',
        title: welcome.title,
        subtitle: welcome.subtitle,
        bannerUrl: welcome.bannerUrl,
        accentHex: welcome.accentHex,
        buttons: [
          { label: 'Read Rules', tone: 'secondary' as const },
          { label: 'Explore Store', tone: 'primary' as const },
        ],
      };
    }
    if (tab === 'rules') {
      return {
        eyebrow: 'COMMUNITY GUIDELINES',
        title: rules.title,
        subtitle: rules.subtitle,
        sections: [{ body: rules.rulesText }],
        thumbnailUrl: rules.thumbnailUrl,
        bannerUrl: rules.bannerUrl,
        accentHex: rules.accentHex,
      };
    }
    if (tab === 'links') {
      return {
        eyebrow: 'OFFICIAL DIRECTORY',
        title: links.title,
        subtitle: links.description,
        sections: links.items.map((it) => ({
          heading: it.label || 'Link',
          body: `${it.description ? `${it.description}\n` : ''}${it.url}`,
        })),
        thumbnailUrl: links.thumbnailUrl,
        bannerUrl: links.bannerUrl,
        accentHex: links.accentHex,
        buttons: links.items.slice(0, 4).map((it) => ({
          label: it.label || 'Visit',
          tone: 'secondary' as const,
        })),
      };
    }
    if (tab === 'announcement') {
      return {
        eyebrow: announce.tag || 'ANNOUNCEMENT',
        title: announce.title || 'Announcement Title',
        subtitle: announce.message || 'Your broadcast message appears here...',
        bannerUrl: announce.bannerUrl,
        accentHex: announce.accentHex,
        footerText: `Posted by ${username} • Ping: ${announce.pingMode}`,
      };
    }
    return {
      eyebrow: 'SETUP GUIDE & FAQ',
      title: guideForm.title || 'Untitled Guide',
      subtitle: guideForm.subtitle || undefined,
      sections: guideForm.sections,
      bannerUrl: guideForm.bannerUrl,
      accentHex: guideForm.accentHex,
      selectPlaceholder:
        guideForm.faqItems.length > 0
          ? `Select a question (${guideForm.faqItems.length} FAQ items)`
          : undefined,
    };
  })();

  const TABS: Array<{ key: PanelTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { key: 'welcome', label: 'Welcome', icon: Sparkles },
    { key: 'rules', label: 'Rules', icon: ScrollText },
    { key: 'links', label: 'Website Links', icon: Link2 },
    { key: 'announcement', label: 'Announcement', icon: Megaphone },
    { key: 'guides', label: 'Guides & FAQ', icon: BookOpen },
  ];

  return (
    <DashboardShell
      title="Panels, Broadcasts & Guides"
      subtitle="Design Discord Components V2 panels side-by-side with live preview and permanent media"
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

      {/* Segmented Tab Strip */}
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
                  : 'border-transparent bg-transparent text-zinc-400 hover:bg-white/[0.03] hover:text-zinc-200'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {/* Main Split Workspace */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left Editor Column */}
        <div className="card-obsidian p-5 lg:col-span-7 space-y-5">
          {tab === 'welcome' && (
            <>
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-zinc-300">Welcome Title</label>
                <input
                  type="text"
                  value={welcome.title}
                  onChange={(e) => setWelcome((p) => ({ ...p, title: e.target.value }))}
                  className="input-obsidian"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-zinc-300">
                  Welcome Message{' '}
                  <span className="font-normal text-zinc-500">
                    (Variables: {'{user}'}, {'{username}'}, {'{server}'}, {'{memberCount}'})
                  </span>
                </label>
                <textarea
                  rows={4}
                  value={welcome.subtitle}
                  onChange={(e) => setWelcome((p) => ({ ...p, subtitle: e.target.value }))}
                  className="input-obsidian"
                />
              </div>

              <MediaPickerField
                label="Welcome Banner (GIF / Image / Video)"
                value={welcome.bannerUrl}
                onChange={(url) => setWelcome((p) => ({ ...p, bannerUrl: url }))}
                mediaList={mediaList}
                onMediaUploaded={onMediaUploaded}
                defaultTag="welcome"
              />

              <ColorControlField
                label="Welcome Card Accent Line"
                value={welcome.accentHex}
                onChange={(hex) => setWelcome((p) => ({ ...p, accentHex: hex }))}
                globalHex={globalHex}
              />

              <label className="flex items-center gap-2.5 text-xs text-zinc-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={welcome.pingUser}
                  onChange={(e) => setWelcome((p) => ({ ...p, pingUser: e.target.checked }))}
                  className="h-4 w-4 rounded border-white/20 bg-[#0e1015]"
                />
                <span>Mention new member above welcome card</span>
              </label>

              <div className="flex flex-wrap gap-2.5 pt-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => savePanel('welcome-config', welcome, false)}
                  className="btn-primary"
                >
                  <Save className="h-4 w-4" />
                  <span>{busy ? 'Saving...' : 'Save Welcome Config'}</span>
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={sendWelcomeTest}
                  className="btn-secondary"
                >
                  <Send className="h-4 w-4" />
                  <span>Send Test Welcome Now</span>
                </button>
              </div>
            </>
          )}

          {tab === 'rules' && (
            <>
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-zinc-300">Rules Title</label>
                <input
                  type="text"
                  value={rules.title}
                  onChange={(e) => setRules((p) => ({ ...p, title: e.target.value }))}
                  className="input-obsidian"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-zinc-300">Subtitle</label>
                <input
                  type="text"
                  value={rules.subtitle}
                  onChange={(e) => setRules((p) => ({ ...p, subtitle: e.target.value }))}
                  className="input-obsidian"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-zinc-300">Rules Content</label>
                <textarea
                  rows={8}
                  value={rules.rulesText}
                  onChange={(e) => setRules((p) => ({ ...p, rulesText: e.target.value }))}
                  className="input-obsidian font-mono text-xs"
                />
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <MediaPickerField
                  label="Right Thumbnail"
                  value={rules.thumbnailUrl}
                  onChange={(url) => setRules((p) => ({ ...p, thumbnailUrl: url }))}
                  mediaList={mediaList}
                  onMediaUploaded={onMediaUploaded}
                  defaultTag="rules"
                  allowVideo={false}
                />
                <MediaPickerField
                  label="Bottom Banner"
                  value={rules.bannerUrl}
                  onChange={(url) => setRules((p) => ({ ...p, bannerUrl: url }))}
                  mediaList={mediaList}
                  onMediaUploaded={onMediaUploaded}
                  defaultTag="rules"
                />
              </div>

              <ColorControlField
                label="Rules Card Line Color"
                value={rules.accentHex}
                onChange={(hex) => setRules((p) => ({ ...p, accentHex: hex }))}
                globalHex={globalHex}
              />

              <div className="flex flex-wrap gap-2.5 pt-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => savePanel('rules', rules, true)}
                  className="btn-primary"
                >
                  <Send className="h-4 w-4" />
                  <span>{busy ? 'Syncing...' : 'Save & Update Live #Rules'}</span>
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => savePanel('rules', rules, false)}
                  className="btn-secondary"
                >
                  <Save className="h-4 w-4" />
                  <span>Save Draft Only</span>
                </button>
              </div>
            </>
          )}

          {tab === 'links' && (
            <>
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-zinc-300">Directory Title</label>
                <input
                  type="text"
                  value={links.title}
                  onChange={(e) => setLinks((p) => ({ ...p, title: e.target.value }))}
                  className="input-obsidian"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-zinc-300">Description</label>
                <textarea
                  rows={3}
                  value={links.description}
                  onChange={(e) => setLinks((p) => ({ ...p, description: e.target.value }))}
                  className="input-obsidian"
                />
              </div>

              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-medium text-zinc-300">
                    Website / Portal Links ({links.items.length})
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      setLinks((p) => ({
                        ...p,
                        items: [
                          ...p.items,
                          {
                            id: `link-${Date.now()}`,
                            label: 'Official Store',
                            url: 'https://example.com',
                            description: '',
                          },
                        ],
                      }))
                    }
                    className="btn-secondary px-2.5 py-1 text-xs"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Add Link</span>
                  </button>
                </div>

                {links.items.map((item, idx) => (
                  <div
                    key={item.id || idx}
                    className="space-y-2 rounded-lg border border-white/8 bg-[#0e1015] p-3"
                  >
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <input
                        type="text"
                        placeholder="Button Label"
                        value={item.label}
                        onChange={(e) =>
                          setLinks((p) => ({
                            ...p,
                            items: p.items.map((x, i) =>
                              i === idx ? { ...x, label: e.target.value } : x,
                            ),
                          }))
                        }
                        className="input-obsidian text-xs"
                      />
                      <div className="flex gap-2">
                        <input
                          type="url"
                          placeholder="https://..."
                          value={item.url}
                          onChange={(e) =>
                            setLinks((p) => ({
                              ...p,
                              items: p.items.map((x, i) =>
                                i === idx ? { ...x, url: e.target.value } : x,
                              ),
                            }))
                          }
                          className="input-obsidian text-xs"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setLinks((p) => ({
                              ...p,
                              items: p.items.filter((_, i) => i !== idx),
                            }))
                          }
                          className="btn-danger px-2.5"
                          title="Remove link"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                    <input
                      type="text"
                      placeholder="Short note (optional)"
                      value={item.description ?? ''}
                      onChange={(e) =>
                        setLinks((p) => ({
                          ...p,
                          items: p.items.map((x, i) =>
                            i === idx ? { ...x, description: e.target.value } : x,
                          ),
                        }))
                      }
                      className="input-obsidian text-xs"
                    />
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <MediaPickerField
                  label="Right Thumbnail"
                  value={links.thumbnailUrl}
                  onChange={(url) => setLinks((p) => ({ ...p, thumbnailUrl: url }))}
                  mediaList={mediaList}
                  onMediaUploaded={onMediaUploaded}
                  defaultTag="links"
                  allowVideo={false}
                />
                <MediaPickerField
                  label="Banner GIF / Image"
                  value={links.bannerUrl}
                  onChange={(url) => setLinks((p) => ({ ...p, bannerUrl: url }))}
                  mediaList={mediaList}
                  onMediaUploaded={onMediaUploaded}
                  defaultTag="links"
                />
              </div>

              <ColorControlField
                label="Links Card Line Color"
                value={links.accentHex}
                onChange={(hex) => setLinks((p) => ({ ...p, accentHex: hex }))}
                globalHex={globalHex}
              />

              <label className="flex items-center gap-2.5 text-xs text-zinc-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={links.pingMembers}
                  onChange={(e) => setLinks((p) => ({ ...p, pingMembers: e.target.checked }))}
                  className="h-4 w-4"
                />
                <span>Ping member role when posting directory</span>
              </label>

              <div className="flex flex-wrap gap-2.5 pt-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => savePanel('links', links, true)}
                  className="btn-primary"
                >
                  <Send className="h-4 w-4" />
                  <span>{busy ? 'Syncing...' : 'Save & Update Live #Links'}</span>
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => savePanel('links', links, false)}
                  className="btn-secondary"
                >
                  <Save className="h-4 w-4" />
                  <span>Save Draft Only</span>
                </button>
              </div>
            </>
          )}

          {tab === 'announcement' && (
            <form onSubmit={publishAnnouncement} className="space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-zinc-300">Target Channel</label>
                  <select
                    value={announce.channelId}
                    onChange={(e) => setAnnounce((p) => ({ ...p, channelId: e.target.value }))}
                    className="input-obsidian text-xs"
                  >
                    <option value="">Default #Announcements Channel</option>
                    {textChannels.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.parentName ? `${c.parentName} / #${c.name}` : `#${c.name}`}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-zinc-300">Ping Audience</label>
                  <select
                    value={announce.pingMode}
                    onChange={(e) =>
                      setAnnounce((p) => ({
                        ...p,
                        pingMode: e.target.value as 'none' | 'members' | 'clients' | 'everyone',
                      }))
                    }
                    className="input-obsidian text-xs"
                  >
                    <option value="none">No Ping</option>
                    <option value="members">Member Role</option>
                    <option value="clients">Client Role</option>
                    <option value="everyone">@everyone</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-zinc-300">Eyebrow Tag</label>
                  <input
                    type="text"
                    value={announce.tag}
                    onChange={(e) => setAnnounce((p) => ({ ...p, tag: e.target.value }))}
                    className="input-obsidian"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-zinc-300">Announcement Title</label>
                  <input
                    type="text"
                    value={announce.title}
                    onChange={(e) => setAnnounce((p) => ({ ...p, title: e.target.value }))}
                    placeholder="v2.4 Update Now Live"
                    required
                    className="input-obsidian"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-zinc-300">Message</label>
                <textarea
                  rows={6}
                  value={announce.message}
                  onChange={(e) => setAnnounce((p) => ({ ...p, message: e.target.value }))}
                  placeholder="Write your full update announcement..."
                  required
                  className="input-obsidian"
                />
              </div>

              <MediaPickerField
                label="Announcement Media (GIF / Image / Video)"
                value={announce.bannerUrl}
                onChange={(url) => setAnnounce((p) => ({ ...p, bannerUrl: url }))}
                mediaList={mediaList}
                onMediaUploaded={onMediaUploaded}
                defaultTag="announcement"
              />

              <ColorControlField
                label="Announcement Card Accent"
                value={announce.accentHex}
                onChange={(hex) => setAnnounce((p) => ({ ...p, accentHex: hex }))}
                globalHex={globalHex}
              />

              <button type="submit" disabled={busy} className="btn-primary">
                <Megaphone className="h-4 w-4" />
                <span>{busy ? 'Publishing...' : 'Publish Announcement to Discord'}</span>
              </button>
            </form>
          )}

          {tab === 'guides' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <select
                    value={guideForm.slug}
                    onChange={(e) => loadGuideIntoEditor(e.target.value)}
                    className="input-obsidian w-56 text-xs"
                  >
                    <option value="">+ Create New Guide</option>
                    {state.guides.map((g) => (
                      <option key={g.slug} value={g.slug}>
                        {g.title} ({g.slug})
                      </option>
                    ))}
                  </select>
                </div>
                {guideForm.slug && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={deleteGuide}
                    className="btn-danger text-xs"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Delete Guide</span>
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-zinc-300">Guide Title</label>
                  <input
                    type="text"
                    value={guideForm.title}
                    onChange={(e) => {
                      const title = e.target.value;
                      setGuideForm((p) => ({
                        ...p,
                        title,
                        slug: p.slug || toSlugClient(title),
                      }));
                    }}
                    placeholder="Windows Loader Setup"
                    className="input-obsidian"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-zinc-300">Guide Slug</label>
                  <input
                    type="text"
                    value={guideForm.slug}
                    onChange={(e) => setGuideForm((p) => ({ ...p, slug: toSlugClient(e.target.value) }))}
                    placeholder="windows-loader-setup"
                    className="input-obsidian font-mono text-xs"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-zinc-300">Subtitle</label>
                <input
                  type="text"
                  value={guideForm.subtitle}
                  onChange={(e) => setGuideForm((p) => ({ ...p, subtitle: e.target.value }))}
                  placeholder="Read before launching..."
                  className="input-obsidian"
                />
              </div>

              {/* Target channel or Create New Channel */}
              <div className="grid grid-cols-1 gap-3 rounded-lg border border-white/8 bg-[#0e1015] p-3 sm:grid-cols-3">
                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-zinc-400">
                    Existing Channel
                  </label>
                  <select
                    value={guideForm.channelId}
                    onChange={(e) => setGuideForm((p) => ({ ...p, channelId: e.target.value }))}
                    className="input-obsidian text-xs"
                  >
                    <option value="">Auto / Existing</option>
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
                    value={guideForm.newChannelName}
                    onChange={(e) => setGuideForm((p) => ({ ...p, newChannelName: e.target.value }))}
                    placeholder="setup-guide"
                    className="input-obsidian text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-zinc-400">
                    New Channel Category
                  </label>
                  <select
                    value={guideForm.newChannelParentId}
                    onChange={(e) =>
                      setGuideForm((p) => ({ ...p, newChannelParentId: e.target.value }))
                    }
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

              {/* Sections */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-medium text-zinc-300">
                    Guide Sections ({guideForm.sections.length})
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      setGuideForm((p) => ({
                        ...p,
                        sections: [...p.sections, { heading: 'Step', body: '' }],
                      }))
                    }
                    className="btn-secondary px-2.5 py-1 text-xs"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Add Section</span>
                  </button>
                </div>
                {guideForm.sections.map((sec, idx) => (
                  <div key={idx} className="space-y-2 rounded-lg border border-white/8 bg-[#0e1015] p-3">
                    <div className="flex gap-2">
                      <input
                        type="text"
                        placeholder="Heading"
                        value={sec.heading}
                        onChange={(e) =>
                          setGuideForm((p) => ({
                            ...p,
                            sections: p.sections.map((s, i) =>
                              i === idx ? { ...s, heading: e.target.value } : s,
                            ),
                          }))
                        }
                        className="input-obsidian text-xs"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setGuideForm((p) => ({
                            ...p,
                            sections: p.sections.filter((_, i) => i !== idx),
                          }))
                        }
                        className="btn-danger px-2.5"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <textarea
                      rows={3}
                      placeholder="Instructions body..."
                      value={sec.body}
                      onChange={(e) =>
                        setGuideForm((p) => ({
                          ...p,
                          sections: p.sections.map((s, i) =>
                            i === idx ? { ...s, body: e.target.value } : s,
                          ),
                        }))
                      }
                      className="input-obsidian text-xs"
                    />
                  </div>
                ))}
              </div>

              {/* FAQ Dropdown Items */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-medium text-zinc-300">
                    Interactive FAQ Dropdown Items ({guideForm.faqItems.length})
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      setGuideForm((p) => ({
                        ...p,
                        faqItems: [
                          ...p.faqItems,
                          { id: `faq-${Date.now()}`, label: 'Common question?', answer: '' },
                        ],
                      }))
                    }
                    className="btn-secondary px-2.5 py-1 text-xs"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Add FAQ</span>
                  </button>
                </div>
                {guideForm.faqItems.map((faq, idx) => (
                  <div key={faq.id || idx} className="space-y-2 rounded-lg border border-white/8 bg-[#0e1015] p-3">
                    <div className="flex gap-2">
                      <input
                        type="text"
                        placeholder="Question shown in Discord dropdown"
                        value={faq.label}
                        onChange={(e) =>
                          setGuideForm((p) => ({
                            ...p,
                            faqItems: p.faqItems.map((f, i) =>
                              i === idx ? { ...f, label: e.target.value } : f,
                            ),
                          }))
                        }
                        className="input-obsidian text-xs"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setGuideForm((p) => ({
                            ...p,
                            faqItems: p.faqItems.filter((_, i) => i !== idx),
                          }))
                        }
                        className="btn-danger px-2.5"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <textarea
                      rows={2}
                      placeholder="Ephemeral answer displayed when user selects this question"
                      value={faq.answer}
                      onChange={(e) =>
                        setGuideForm((p) => ({
                          ...p,
                          faqItems: p.faqItems.map((f, i) =>
                            i === idx ? { ...f, answer: e.target.value } : f,
                          ),
                        }))
                      }
                      className="input-obsidian text-xs"
                    />
                  </div>
                ))}
              </div>

              <MediaPickerField
                label="Guide Banner Media"
                value={guideForm.bannerUrl}
                onChange={(url) => setGuideForm((p) => ({ ...p, bannerUrl: url }))}
                mediaList={mediaList}
                onMediaUploaded={onMediaUploaded}
                defaultTag="guide"
              />

              <ColorControlField
                label="Guide Accent Line Color"
                value={guideForm.accentHex}
                onChange={(hex) => setGuideForm((p) => ({ ...p, accentHex: hex }))}
                globalHex={globalHex}
              />

              <div className="flex flex-wrap gap-2.5 pt-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => saveGuide(true)}
                  className="btn-primary"
                >
                  <Send className="h-4 w-4" />
                  <span>{busy ? 'Syncing...' : 'Save & Publish / Update Guide'}</span>
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => saveGuide(false)}
                  className="btn-secondary"
                >
                  <Save className="h-4 w-4" />
                  <span>Save Draft</span>
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Right Live Discord Preview */}
        <div className="lg:col-span-5">
          <div className="sticky top-20 space-y-3">
            <p className="text-xs font-medium text-zinc-400">Live Discord Card Preview</p>
            <DiscordCardPreview brandName={state.config.brandName} {...previewProps} />
          </div>
        </div>
      </div>
    </DashboardShell>
  );
}
