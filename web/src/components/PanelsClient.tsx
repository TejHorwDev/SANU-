'use client';

import {
  BookOpen,
  CopyPlus,
  Download,
  Link2,
  Megaphone,
  Plus,
  Save,
  ScrollText,
  Send,
  Sparkles,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import { useRef, useState } from 'react';
import type { DashboardState } from '@/lib/dashboardData';
import { intToHexColor, PANEL_DEFAULTS, toSlugClient } from '@/lib/shared';
import ColorControlField from './ColorControlField';
import DashboardShell from './DashboardShell';
import DiscordCardPreview, { type PreviewButtonSpec, type PreviewSectionSpec } from './DiscordCardPreview';
import LinkButtonsEditor, { type EditableButtonItem } from './LinkButtonsEditor';
import MediaPickerField, { type MediaAssetItem } from './MediaPickerModal';
import ToastBar, { type ToastNotice } from './ToastBar';

type PanelTab = 'welcome' | 'rules' | 'links' | 'announcement' | 'guides';

interface GuideSectionForm {
  heading: string;
  body: string;
  linkLabel?: string | null;
  linkUrl?: string | null;
  linkEmoji?: string | null;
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
  const [uploadingSecIdx, setUploadingSecIdx] = useState<number | null>(null);
  const [notice, setNotice] = useState<ToastNotice | null>(null);
  const sectionFileRefs = useRef<Record<number, HTMLInputElement | null>>({});

  const globalHex = state.config.globalAccentHex;
  const textChannels = state.entities.channels.filter((c) => c.kind === 'text');
  const categories = state.entities.channels.filter((c) => c.kind === 'category');
  const roles = state.entities.roles;

  // Welcome state
  const rawWelcome = (initialState.panels['welcome-config']?.payloadJson ?? {}) as Record<string, unknown>;
  const [welcome, setWelcome] = useState({
    title: String(rawWelcome.title ?? PANEL_DEFAULTS.welcome.title),
    eyebrow: typeof rawWelcome.eyebrow === 'string' ? rawWelcome.eyebrow : '',
    greetingHeading:
      typeof rawWelcome.greetingHeading === 'string' ? rawWelcome.greetingHeading : '',
    subtitle: String(rawWelcome.subtitle ?? PANEL_DEFAULTS.welcome.subtitle),
    pingText: typeof rawWelcome.pingText === 'string' ? rawWelcome.pingText : '',
    footerText: typeof rawWelcome.footerText === 'string' ? rawWelcome.footerText : '',
    thumbnailUrl: (rawWelcome.thumbnailUrl as string | null) ?? null,
    bannerUrl: (rawWelcome.bannerUrl as string | null) ?? null,
    pingUser: typeof rawWelcome.pingUser === 'boolean' ? rawWelcome.pingUser : true,
    showQuickStart:
      typeof rawWelcome.showQuickStart === 'boolean' ? rawWelcome.showQuickStart : true,
    quickStartTitle:
      typeof rawWelcome.quickStartTitle === 'string' ? rawWelcome.quickStartTitle : '',
    customButtons: (Array.isArray(rawWelcome.customButtons)
      ? rawWelcome.customButtons
      : []) as EditableButtonItem[],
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
    eyebrow: typeof rawRules.eyebrow === 'string' ? rawRules.eyebrow : '',
    sectionHeading:
      typeof rawRules.sectionHeading === 'string' ? rawRules.sectionHeading : '',
    rulesText: String(rawRules.rulesText ?? PANEL_DEFAULTS.rules.rulesText),
    footerText: typeof rawRules.footerText === 'string' ? rawRules.footerText : '',
    pingMode: (typeof rawRules.pingMode === 'string' ? rawRules.pingMode : 'none') as
      | 'none'
      | 'members'
      | 'clients'
      | 'everyone',
    buttons: (Array.isArray(rawRules.buttons) ? rawRules.buttons : []) as EditableButtonItem[],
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
    eyebrow: typeof rawLinks.eyebrow === 'string' ? rawLinks.eyebrow : '',
    description: String(rawLinks.description ?? PANEL_DEFAULTS.links.description),
    footerText: typeof rawLinks.footerText === 'string' ? rawLinks.footerText : '',
    pingMembers: typeof rawLinks.pingMembers === 'boolean' ? rawLinks.pingMembers : true,
    thumbnailUrl: (rawLinks.thumbnailUrl as string | null) ?? null,
    bannerUrl: (rawLinks.bannerUrl as string | null) ?? null,
    accentHex:
      typeof rawLinks.accentColor === 'number'
        ? intToHexColor(rawLinks.accentColor)
        : globalHex,
    items: (Array.isArray(rawLinks.items) ? rawLinks.items : []) as EditableButtonItem[],
  });

  // Announcement composer
  const [announce, setAnnounce] = useState({
    channelId: initialState.config.announcementChannelId ?? '',
    tag: 'SERVER UPDATE',
    title: '',
    message: '',
    pingMode: 'none' as 'none' | 'members' | 'clients' | 'everyone',
    thumbnailUrl: null as string | null,
    bannerUrl: null as string | null,
    footerText: '',
    buttons: [] as EditableButtonItem[],
    accentHex: globalHex,
  });

  // Guides & Downloads state
  function buildGuideFormState(g?: DashboardState['guides'][number] | null) {
    return {
      slug: g?.slug ?? '',
      title: g?.title ?? '',
      subtitle: g?.subtitle ?? '',
      eyebrow: g?.eyebrow ?? '',
      footerText: g?.footerText ?? '',
      thumbnailUrl: g?.thumbnailUrl ?? null,
      bannerUrl: g?.bannerUrl ?? null,
      accentHex: g?.accentHex ?? globalHex,
      channelId: g?.channelId ?? '',
      newChannelName: '',
      newChannelParentId: '',
      sections: (g?.sections?.length
        ? g.sections.map((s) => ({
            heading: s.heading,
            body: s.body,
            linkLabel: s.linkLabel ?? '',
            linkUrl: s.linkUrl ?? '',
            linkEmoji: s.linkEmoji ?? '',
          }))
        : [
            {
              heading: 'Download & Info',
              body: 'Step-by-step setup instructions or version notes...',
              linkLabel: '',
              linkUrl: '',
              linkEmoji: '',
            },
          ]) as GuideSectionForm[],
      buttons: (g?.buttons?.length
        ? g.buttons.map((b) => ({
            id: b.id,
            label: b.label,
            url: b.url,
            emoji: b.emoji ?? '⬇️',
            note: b.note ?? '',
          }))
        : []) as EditableButtonItem[],
      faqItems: g?.faqItems?.length ? g.faqItems : [],
      layoutConfig: {
        showHeader: g?.layoutConfig?.showHeader ?? true,
        showFooter: g?.layoutConfig?.showFooter ?? true,
        showFaq: g?.layoutConfig?.showFaq ?? true,
        showDownloadList: g?.layoutConfig?.showDownloadList ?? true,
        faqPlaceholder: g?.layoutConfig?.faqPlaceholder ?? '',
        pingTarget: g?.layoutConfig?.pingTarget ?? '',
      },
    };
  }

  const firstGuide = initialState.guides[0];
  const [guideForm, setGuideForm] = useState(() => buildGuideFormState(firstGuide));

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
    setGuideForm(buildGuideFormState(found ?? null));
  }

  function duplicateGuideIntoSameChannel() {
    const baseSlug = guideForm.slug || toSlugClient(guideForm.title) || 'resource';
    let counter = 2;
    while (state.guides.some((g) => g.slug === `${baseSlug}-${counter}`)) {
      counter += 1;
    }
    setGuideForm((prev) => ({
      ...prev,
      slug: `${baseSlug}-${counter}`,
      title: prev.title ? `${prev.title} #${counter}` : `Card #${counter}`,
      newChannelName: '',
    }));
    setNotice({
      type: 'success',
      message: `Prepared new card "${baseSlug}-${counter}" targeting the same channel — customize it and click Save & Publish!`,
    });
  }

  async function uploadSectionVaultFile(idx: number, file: File | undefined | null) {
    if (!file) return;
    setUploadingSecIdx(idx);
    setNotice(null);
    try {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('tag', 'package');
      const res = await fetch('/api/media/upload', { method: 'POST', body: formData });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        asset?: MediaAssetItem;
        error?: string;
      };
      if (!res.ok || !json.ok || !json.asset) {
        setNotice({ type: 'error', message: json.error || 'Upload failed' });
        return;
      }
      onMediaUploaded(json.asset);
      setGuideForm((prev) => ({
        ...prev,
        sections: prev.sections.map((s, i) =>
          i === idx
            ? {
                ...s,
                linkUrl: json.asset!.dbUri,
                linkLabel: s.linkLabel?.trim() || `Download ${json.asset!.filename}`,
                linkEmoji: s.linkEmoji?.trim() || '📦',
              }
            : s,
        ),
      }));
    } finally {
      setUploadingSecIdx(null);
      const ref = sectionFileRefs.current[idx];
      if (ref) ref.value = '';
    }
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
      setAnnounce((p) => ({ ...p, title: '', message: '', buttons: [] }));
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
      const customBtns: PreviewButtonSpec[] = welcome.customButtons
        .filter((b) => b.label.trim())
        .map((b) => ({
          label: `${b.emoji ? `${b.emoji} ` : ''}${b.label}`,
          tone: 'secondary',
        }));
      const quickBtns: PreviewButtonSpec[] =
        welcome.showQuickStart !== false
          ? [
              { label: '📜 Rules', tone: 'secondary' },
              { label: '🛒 Shop', tone: 'secondary' },
              { label: '🎟️ Support Ticket', tone: 'primary' },
            ]
          : [];
      return {
        eyebrow: welcome.eyebrow.trim() || 'WELCOME ARRIVAL CARD',
        title: welcome.title,
        subtitle: welcome.subtitle,
        thumbnailUrl: welcome.thumbnailUrl,
        bannerUrl: welcome.bannerUrl,
        accentHex: welcome.accentHex,
        buttons: [...customBtns, ...quickBtns].slice(0, 5),
        footerText: welcome.footerText.trim() || `${state.config.brandName} • Community & Storefront`,
      };
    }
    if (tab === 'rules') {
      return {
        eyebrow: rules.eyebrow.trim() || rules.subtitle || 'COMMUNITY GUIDELINES',
        title: rules.title,
        subtitle: rules.eyebrow.trim() ? rules.subtitle : undefined,
        sections: [{ heading: rules.sectionHeading.trim() || 'Community Guidelines', body: rules.rulesText }],
        thumbnailUrl: rules.thumbnailUrl,
        bannerUrl: rules.bannerUrl,
        accentHex: rules.accentHex,
        buttons: rules.buttons
          .filter((b) => b.label.trim())
          .slice(0, 5)
          .map((b) => ({
            label: `${b.emoji ? `${b.emoji} ` : ''}${b.label}`,
            tone: 'secondary' as const,
          })),
        footerText: rules.footerText.trim() || undefined,
      };
    }
    if (tab === 'links') {
      return {
        eyebrow: links.eyebrow.trim() || 'OFFICIAL DIRECTORY',
        title: links.title,
        subtitle: links.description,
        sections: links.items.map((it) => ({
          heading: `${it.emoji ? `${it.emoji} ` : ''}${it.label || 'Link'}`,
          body: `${it.note ? `${it.note}\n` : ''}${it.url}`,
        })),
        thumbnailUrl: links.thumbnailUrl,
        bannerUrl: links.bannerUrl,
        accentHex: links.accentHex,
        buttons: links.items.slice(0, 5).map((it) => ({
          label: `${it.emoji ? `${it.emoji} ` : ''}${it.label || 'Visit'}`,
          tone: 'secondary' as const,
        })),
        footerText: links.footerText.trim() || undefined,
      };
    }
    if (tab === 'announcement') {
      return {
        eyebrow: announce.tag || 'ANNOUNCEMENT',
        title: announce.title || 'Announcement Title',
        subtitle: announce.message || 'Your broadcast message appears here...',
        thumbnailUrl: announce.thumbnailUrl,
        bannerUrl: announce.bannerUrl,
        accentHex: announce.accentHex,
        buttons: announce.buttons
          .filter((b) => b.label.trim())
          .slice(0, 5)
          .map((b) => ({
            label: `${b.emoji ? `${b.emoji} ` : ''}${b.label}`,
            tone: 'secondary' as const,
          })),
        footerText: announce.footerText.trim() || `Posted by ${username} • Ping: ${announce.pingMode}`,
      };
    }

    const previewSections: PreviewSectionSpec[] = guideForm.sections.map((sec) => ({
      heading: sec.heading,
      body: sec.body,
      buttonLabel: sec.linkUrl?.trim()
        ? `${sec.linkEmoji?.trim() ? `${sec.linkEmoji.trim()} ` : '⬇️ '}${sec.linkLabel?.trim() || 'Download'}`
        : null,
    }));
    const guideBtns: PreviewButtonSpec[] = guideForm.buttons
      .filter((b) => b.label.trim() && b.url.trim())
      .slice(0, 10)
      .map((b) => ({
        label: `${b.emoji ? `${b.emoji} ` : '⬇️ '}${b.label}`,
        tone: b.url.startsWith('dbmedia://') ? 'success' : 'secondary',
      }));
    return {
      eyebrow: guideForm.eyebrow.trim() || 'SETUP GUIDE & DOWNLOADS',
      title: guideForm.title || 'Untitled Card',
      subtitle: guideForm.subtitle || undefined,
      sections: previewSections,
      thumbnailUrl: guideForm.thumbnailUrl,
      bannerUrl: guideForm.bannerUrl,
      accentHex: guideForm.accentHex,
      buttons: guideBtns,
      selectPlaceholder:
        guideForm.layoutConfig.showFaq && guideForm.faqItems.length > 0
          ? guideForm.layoutConfig.faqPlaceholder.trim() ||
            `Select a question (${guideForm.faqItems.length} FAQ items)`
          : undefined,
      footerText: guideForm.layoutConfig.showFooter
        ? guideForm.footerText.trim() || `Guide: ${guideForm.slug || 'preview'} • ${state.config.brandName}`
        : undefined,
    };
  })();

  const TABS: Array<{ key: PanelTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { key: 'welcome', label: 'Welcome', icon: Sparkles },
    { key: 'rules', label: 'Rules', icon: ScrollText },
    { key: 'links', label: 'Website Links', icon: Link2 },
    { key: 'announcement', label: 'Announcement', icon: Megaphone },
    { key: 'guides', label: 'Guides & Downloads', icon: BookOpen },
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
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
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
                    Header Subline / Eyebrow (Optional)
                  </label>
                  <input
                    type="text"
                    value={welcome.eyebrow}
                    onChange={(e) => setWelcome((p) => ({ ...p, eyebrow: e.target.value }))}
                    placeholder="{server} • Member #{memberCount}"
                    className="input-obsidian text-xs"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-zinc-300">
                  Greeting Headline (Optional)
                </label>
                <input
                  type="text"
                  value={welcome.greetingHeading}
                  onChange={(e) =>
                    setWelcome((p) => ({ ...p, greetingHeading: e.target.value }))
                  }
                  placeholder="Default: 👋 Welcome, {user}!"
                  className="input-obsidian text-xs"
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

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <MediaPickerField
                  label="Right Thumbnail (Blank = User Avatar)"
                  value={welcome.thumbnailUrl}
                  onChange={(url) => setWelcome((p) => ({ ...p, thumbnailUrl: url }))}
                  mediaList={mediaList}
                  onMediaUploaded={onMediaUploaded}
                  defaultTag="welcome"
                  allowVideo={false}
                />
                <MediaPickerField
                  label="Welcome Banner (GIF / Image / Video)"
                  value={welcome.bannerUrl}
                  onChange={(url) => setWelcome((p) => ({ ...p, bannerUrl: url }))}
                  mediaList={mediaList}
                  onMediaUploaded={onMediaUploaded}
                  defaultTag="welcome"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-zinc-300">
                    Mention Ping Text Above Card
                  </label>
                  <input
                    type="text"
                    value={welcome.pingText}
                    onChange={(e) => setWelcome((p) => ({ ...p, pingText: e.target.value }))}
                    placeholder="Default: 👋 Welcome {user}!"
                    className="input-obsidian text-xs"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-zinc-300">Custom Footer</label>
                  <input
                    type="text"
                    value={welcome.footerText}
                    onChange={(e) => setWelcome((p) => ({ ...p, footerText: e.target.value }))}
                    placeholder="Default: INDRA BOT SYSTEM • Community & Storefront"
                    className="input-obsidian text-xs"
                  />
                </div>
              </div>

              <div className="space-y-2 rounded-lg border border-white/8 bg-[#0e1015] p-3">
                <div className="flex flex-wrap items-center gap-4">
                  <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={welcome.pingUser}
                      onChange={(e) => setWelcome((p) => ({ ...p, pingUser: e.target.checked }))}
                      className="h-4 w-4 rounded border-white/20 bg-[#0e1015]"
                    />
                    <span>Mention new member above card</span>
                  </label>
                  <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={welcome.showQuickStart}
                      onChange={(e) =>
                        setWelcome((p) => ({ ...p, showQuickStart: e.target.checked }))
                      }
                      className="h-4 w-4 rounded border-white/20 bg-[#0e1015]"
                    />
                    <span>Show Quick Start Jump Links (#Rules, #Shop, #Ticket)</span>
                  </label>
                </div>
                {welcome.showQuickStart && (
                  <input
                    type="text"
                    value={welcome.quickStartTitle}
                    onChange={(e) =>
                      setWelcome((p) => ({ ...p, quickStartTitle: e.target.value }))
                    }
                    placeholder="Quick Start section heading (default: Quick Start)"
                    className="input-obsidian py-1.5 text-xs"
                  />
                )}
              </div>

              <LinkButtonsEditor
                title="Custom Welcome Buttons"
                helperText="Add clickable external links (website, YouTube setup guide, store, etc.) right on Welcome cards."
                items={welcome.customButtons}
                onChange={(next) => setWelcome((p) => ({ ...p, customButtons: next }))}
                maxItems={5}
                defaultNewLabel="Visit Site"
              />

              <ColorControlField
                label="Welcome Card Accent Line"
                value={welcome.accentHex}
                onChange={(hex) => setWelcome((p) => ({ ...p, accentHex: hex }))}
                globalHex={globalHex}
              />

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
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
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
                  <label className="text-xs font-medium text-zinc-300">Section Heading</label>
                  <input
                    type="text"
                    value={rules.sectionHeading}
                    onChange={(e) => setRules((p) => ({ ...p, sectionHeading: e.target.value }))}
                    placeholder="Default: Community Guidelines"
                    className="input-obsidian text-xs"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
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
                  <label className="text-xs font-medium text-zinc-300">Ping Role on Sync</label>
                  <select
                    value={rules.pingMode}
                    onChange={(e) =>
                      setRules((p) => ({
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

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-zinc-300">Rules Content</label>
                <textarea
                  rows={8}
                  value={rules.rulesText}
                  onChange={(e) => setRules((p) => ({ ...p, rulesText: e.target.value }))}
                  className="input-obsidian font-mono text-xs"
                />
              </div>

              <LinkButtonsEditor
                title="Optional Link Buttons Below Rules"
                helperText="Add links to #SHOP, #TICKET, or Terms of Service webpage."
                items={rules.buttons}
                onChange={(next) => setRules((p) => ({ ...p, buttons: next }))}
                maxItems={5}
                defaultNewLabel="Explore Shop"
              />

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-zinc-300">Custom Footer</label>
                <input
                  type="text"
                  value={rules.footerText}
                  onChange={(e) => setRules((p) => ({ ...p, footerText: e.target.value }))}
                  placeholder="Default: Last updated: ... • INDRA BOT SYSTEM"
                  className="input-obsidian text-xs"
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
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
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
                  <label className="text-xs font-medium text-zinc-300">Eyebrow Subline</label>
                  <input
                    type="text"
                    value={links.eyebrow}
                    onChange={(e) => setLinks((p) => ({ ...p, eyebrow: e.target.value }))}
                    placeholder="Default: Verified Portals • Updated..."
                    className="input-obsidian text-xs"
                  />
                </div>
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

              <LinkButtonsEditor
                title="Website / Portal / Download Links"
                helperText="Add up to 15 links (chunks cleanly into 5 buttons per row in Discord)."
                items={links.items}
                onChange={(next) => setLinks((p) => ({ ...p, items: next }))}
                maxItems={15}
                showNote={false}
                defaultNewLabel="Official Portal"
              />

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-zinc-300">Custom Footer</label>
                <input
                  type="text"
                  value={links.footerText}
                  onChange={(e) => setLinks((p) => ({ ...p, footerText: e.target.value }))}
                  placeholder="Default: INDRA BOT SYSTEM • Official Links & Directory"
                  className="input-obsidian text-xs"
                />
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

              <LinkButtonsEditor
                title="Announcement Download / Link Buttons"
                helperText="Attach clickable MediaFire / Update / Changelog link buttons right on your announcement."
                items={announce.buttons}
                onChange={(next) => setAnnounce((p) => ({ ...p, buttons: next }))}
                maxItems={10}
                defaultNewLabel="Download Update"
              />

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <MediaPickerField
                  label="Right Thumbnail (Optional)"
                  value={announce.thumbnailUrl}
                  onChange={(url) => setAnnounce((p) => ({ ...p, thumbnailUrl: url }))}
                  mediaList={mediaList}
                  onMediaUploaded={onMediaUploaded}
                  defaultTag="announcement"
                  allowVideo={false}
                />
                <MediaPickerField
                  label="Announcement Media (GIF / Image / Video)"
                  value={announce.bannerUrl}
                  onChange={(url) => setAnnounce((p) => ({ ...p, bannerUrl: url }))}
                  mediaList={mediaList}
                  onMediaUploaded={onMediaUploaded}
                  defaultTag="announcement"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-zinc-300">Custom Footer (Optional)</label>
                <input
                  type="text"
                  value={announce.footerText}
                  onChange={(e) => setAnnounce((p) => ({ ...p, footerText: e.target.value }))}
                  placeholder="Default: Posted by Admin • time • INDRA BOT SYSTEM"
                  className="input-obsidian text-xs"
                />
              </div>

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
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={guideForm.slug}
                    onChange={(e) => loadGuideIntoEditor(e.target.value)}
                    className="input-obsidian w-60 text-xs"
                  >
                    <option value="">+ Create New Guide / Download Card</option>
                    {state.guides.map((g) => (
                      <option key={g.slug} value={g.slug}>
                        {g.title} ({g.slug})
                      </option>
                    ))}
                  </select>
                  {guideForm.slug && (
                    <button
                      type="button"
                      onClick={duplicateGuideIntoSameChannel}
                      className="btn-secondary px-2.5 py-1.5 text-xs"
                      title="Create another stacked card inside the same Discord channel (e.g. Free Fire V1 / V2 / V3)"
                    >
                      <CopyPlus className="h-3.5 w-3.5" />
                      <span>New Card in Same Channel</span>
                    </button>
                  )}
                </div>
                {guideForm.slug && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={deleteGuide}
                    className="btn-danger text-xs"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Delete Card</span>
                  </button>
                )}
              </div>

              <div className="rounded-lg border border-sky-500/20 bg-sky-500/5 px-3 py-2 text-[11px] text-sky-200">
                <strong>Multi-Version Channels (#FREE-FIRE, #EMULATOR, #REQUIREMENTS):</strong> Add inline{' '}
                <strong>MediaFire / Vault Download Buttons</strong> to each section, add up to{' '}
                <strong>15 bottom link buttons</strong>, or click <strong>New Card in Same Channel</strong>{' '}
                to post multiple separate cards inside one channel!
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-zinc-300">Eyebrow Badge (Optional)</label>
                  <input
                    type="text"
                    value={guideForm.eyebrow}
                    onChange={(e) => setGuideForm((p) => ({ ...p, eyebrow: e.target.value }))}
                    placeholder="FREE FIRE • OB47 APKS"
                    className="input-obsidian text-xs"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-zinc-300">Card Title</label>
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
                    placeholder="Free Fire Official Downloads"
                    className="input-obsidian text-xs"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-zinc-300">Unique Card Slug</label>
                  <input
                    type="text"
                    value={guideForm.slug}
                    onChange={(e) => setGuideForm((p) => ({ ...p, slug: toSlugClient(e.target.value) }))}
                    placeholder="free-fire-global"
                    className="input-obsidian font-mono text-xs"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-zinc-300">Subtitle</label>
                  <input
                    type="text"
                    value={guideForm.subtitle}
                    onChange={(e) => setGuideForm((p) => ({ ...p, subtitle: e.target.value }))}
                    placeholder="Pick your version below to download..."
                    className="input-obsidian text-xs"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-zinc-300">Custom Footer</label>
                  <input
                    type="text"
                    value={guideForm.footerText}
                    onChange={(e) => setGuideForm((p) => ({ ...p, footerText: e.target.value }))}
                    placeholder="Default: Guide: slug • INDRA BOT SYSTEM"
                    className="input-obsidian text-xs"
                  />
                </div>
              </div>

              {/* Target channel or Create New Channel + Ping */}
              <div className="grid grid-cols-1 gap-3 rounded-lg border border-white/8 bg-[#0e1015] p-3 sm:grid-cols-4">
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
                    placeholder="new-channel"
                    className="input-obsidian text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-zinc-400">
                    Category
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
                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-zinc-400">Ping on Sync</label>
                  <select
                    value={guideForm.layoutConfig.pingTarget}
                    onChange={(e) =>
                      setGuideForm((p) => ({
                        ...p,
                        layoutConfig: { ...p.layoutConfig, pingTarget: e.target.value },
                      }))
                    }
                    className="input-obsidian text-xs"
                  >
                    <option value="">No Ping</option>
                    <option value="members">Member Role</option>
                    <option value="clients">Client Role</option>
                    <option value="everyone">@everyone</option>
                    {roles.map((r) => (
                      <option key={r.id} value={r.id}>
                        @{r.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Visibility Toggles */}
              <div className="flex flex-wrap gap-4 rounded-lg border border-white/8 bg-[#0e1015] px-3 py-2.5 text-xs text-zinc-300">
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={guideForm.layoutConfig.showHeader}
                    onChange={(e) =>
                      setGuideForm((p) => ({
                        ...p,
                        layoutConfig: { ...p.layoutConfig, showHeader: e.target.checked },
                      }))
                    }
                    className="h-3.5 w-3.5"
                  />
                  <span>Show Header Container</span>
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={guideForm.layoutConfig.showDownloadList}
                    onChange={(e) =>
                      setGuideForm((p) => ({
                        ...p,
                        layoutConfig: { ...p.layoutConfig, showDownloadList: e.target.checked },
                      }))
                    }
                    className="h-3.5 w-3.5"
                  />
                  <span>Show Download Notes List</span>
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={guideForm.layoutConfig.showFaq}
                    onChange={(e) =>
                      setGuideForm((p) => ({
                        ...p,
                        layoutConfig: { ...p.layoutConfig, showFaq: e.target.checked },
                      }))
                    }
                    className="h-3.5 w-3.5"
                  />
                  <span>Show FAQ Dropdown</span>
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={guideForm.layoutConfig.showFooter}
                    onChange={(e) =>
                      setGuideForm((p) => ({
                        ...p,
                        layoutConfig: { ...p.layoutConfig, showFooter: e.target.checked },
                      }))
                    }
                    className="h-3.5 w-3.5"
                  />
                  <span>Show Footer</span>
                </label>
              </div>

              {/* Sections with optional inline Download Link / MediaFire / Vault button */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <div>
                    <label className="text-xs font-medium text-zinc-300">
                      Sections ({guideForm.sections.length})
                    </label>
                    <p className="text-[11px] text-zinc-500">
                      Each section can include a right-side MediaFire link button or uploaded file!
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setGuideForm((p) => ({
                        ...p,
                        sections: [
                          ...p.sections,
                          {
                            heading: `Version / Item #${p.sections.length + 1}`,
                            body: '',
                            linkLabel: '',
                            linkUrl: '',
                            linkEmoji: '⬇️',
                          },
                        ],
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
                        placeholder="Section Heading (e.g. Free Fire Global v7a)"
                        value={sec.heading}
                        onChange={(e) =>
                          setGuideForm((p) => ({
                            ...p,
                            sections: p.sections.map((s, i) =>
                              i === idx ? { ...s, heading: e.target.value } : s,
                            ),
                          }))
                        }
                        className="input-obsidian text-xs font-medium"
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
                      rows={2}
                      placeholder="Description, version info, password, or install steps..."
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
                    <div className="rounded-md border border-white/6 bg-[#131620] p-2.5 space-y-2">
                      <div className="flex items-center gap-1.5 text-[11px] font-medium text-zinc-400">
                        <Download className="h-3 w-3 text-emerald-400" />
                        <span>Optional Inline Download / MediaFire Button (Right of Section)</span>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <input
                          type="text"
                          placeholder="Emoji (⬇️)"
                          value={sec.linkEmoji ?? ''}
                          onChange={(e) =>
                            setGuideForm((p) => ({
                              ...p,
                              sections: p.sections.map((s, i) =>
                                i === idx ? { ...s, linkEmoji: e.target.value } : s,
                              ),
                            }))
                          }
                          className="input-obsidian w-16 py-1 text-center text-xs"
                        />
                        <input
                          type="text"
                          placeholder="Button Label (e.g. Download APK)"
                          value={sec.linkLabel ?? ''}
                          onChange={(e) =>
                            setGuideForm((p) => ({
                              ...p,
                              sections: p.sections.map((s, i) =>
                                i === idx ? { ...s, linkLabel: e.target.value } : s,
                              ),
                            }))
                          }
                          className="input-obsidian w-44 py-1 text-xs"
                        />
                        <input
                          type="text"
                          placeholder="https://www.mediafire.com/... (leave empty for no button)"
                          value={sec.linkUrl ?? ''}
                          onChange={(e) =>
                            setGuideForm((p) => ({
                              ...p,
                              sections: p.sections.map((s, i) =>
                                i === idx ? { ...s, linkUrl: e.target.value } : s,
                              ),
                            }))
                          }
                          className="input-obsidian flex-1 min-w-[180px] py-1 font-mono text-xs"
                        />
                        <input
                          ref={(el) => {
                            sectionFileRefs.current[idx] = el;
                          }}
                          type="file"
                          accept=".exe,.zip,.rar,.7z,.msi,.dll,.jar,.apk,.bat,.cmd,.ps1,.sh,.txt,.cfg,.json,.reg"
                          onChange={(e) => void uploadSectionVaultFile(idx, e.target.files?.[0])}
                          className="hidden"
                        />
                        <button
                          type="button"
                          disabled={uploadingSecIdx === idx}
                          onClick={() => sectionFileRefs.current[idx]?.click()}
                          className="btn-secondary shrink-0 px-2.5 py-1 text-[11px]"
                        >
                          <UploadCloud className="h-3 w-3" />
                          <span>{uploadingSecIdx === idx ? 'Uploading...' : 'Upload File'}</span>
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              {/* Dedicated Download / External Link Buttons Grid */}
              <div className="rounded-xl border border-white/10 bg-[#0d0f14] p-4">
                <LinkButtonsEditor
                  title="Download & Resource Buttons Grid"
                  helperText="Great for MediaFire / MEGA / Drive links OR Vault files (.apk / .zip / .exe) — displayed cleanly in rows of 5."
                  items={guideForm.buttons}
                  onChange={(next) => setGuideForm((p) => ({ ...p, buttons: next }))}
                  maxItems={15}
                  showNote={true}
                  allowVaultUpload={true}
                  onMediaUploaded={onMediaUploaded}
                  defaultNewLabel="Download"
                />
              </div>

              {/* FAQ Dropdown Items */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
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
                {guideForm.faqItems.length > 0 && (
                  <input
                    type="text"
                    value={guideForm.layoutConfig.faqPlaceholder}
                    onChange={(e) =>
                      setGuideForm((p) => ({
                        ...p,
                        layoutConfig: { ...p.layoutConfig, faqPlaceholder: e.target.value },
                      }))
                    }
                    placeholder="Custom dropdown text (default: Select an issue or question for an instant fix...)"
                    className="input-obsidian py-1.5 text-xs"
                  />
                )}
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

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <MediaPickerField
                  label="Right Thumbnail (Optional)"
                  value={guideForm.thumbnailUrl}
                  onChange={(url) => setGuideForm((p) => ({ ...p, thumbnailUrl: url }))}
                  mediaList={mediaList}
                  onMediaUploaded={onMediaUploaded}
                  defaultTag="guide"
                  allowVideo={false}
                />
                <MediaPickerField
                  label="Guide Banner Media (GIF / Image / Video)"
                  value={guideForm.bannerUrl}
                  onChange={(url) => setGuideForm((p) => ({ ...p, bannerUrl: url }))}
                  mediaList={mediaList}
                  onMediaUploaded={onMediaUploaded}
                  defaultTag="guide"
                />
              </div>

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
                  <span>{busy ? 'Syncing...' : 'Save & Publish / Update Card'}</span>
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
