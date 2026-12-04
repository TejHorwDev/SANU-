'use client';

import { useState } from 'react';
import { Music2, Save, Sliders, Volume2 } from 'lucide-react';
import type { DashboardState } from '@/lib/dashboardData';
import { MUSIC_FILTER_CHOICES } from '@/lib/shared';
import ColorControlField from './ColorControlField';
import DashboardShell from './DashboardShell';
import DiscordCardPreview from './DiscordCardPreview';
import MediaPickerField, { type MediaAssetItem } from './MediaPickerModal';
import ToastBar, { type ToastNotice } from './ToastBar';

export default function MusicClient({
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

  const [form, setForm] = useState({
    defaultVolume: initialState.music.defaultVolume,
    defaultFilter: initialState.music.defaultFilter,
    twentyFourSeven: initialState.music.twentyFourSeven,
    autoplay: initialState.music.autoplay,
    enforceMusicChannel: initialState.music.enforceMusicChannel,
    voiceChannelId:
      initialState.music.voiceChannelId ?? initialState.config.musicVoiceChannelId ?? '',
    textChannelId:
      initialState.music.textChannelId ?? initialState.config.musicTextChannelId ?? '',
    cardStyle: initialState.music.cardStyle,
    cardBackgroundUrl: initialState.music.cardBackgroundUrl,
    cardAccentColor: initialState.music.cardAccentColor,
  });

  const globalHex = state.config.globalAccentHex;
  const textChannels = state.entities.channels.filter((c) => c.kind === 'text');
  const voiceChannels = state.entities.channels.filter((c) => c.kind === 'voice');
  const filterMeta =
    MUSIC_FILTER_CHOICES.find((f) => f.value === form.defaultFilter) ??
    MUSIC_FILTER_CHOICES[0];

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

  async function saveMusicSettings() {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch('/api/music', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        warning?: string | null;
        error?: string;
      };
      if (!res.ok || !json.ok) {
        setNotice({ type: 'error', message: json.error || 'Could not save music settings' });
        return;
      }
      setNotice({
        type: 'success',
        message:
          json.warning ||
          'Music settings saved in Neon DB and applied live to the SANU audio engine.',
      });
      await refreshState();
    } finally {
      setBusy(false);
    }
  }

  const CARD_MODES: Array<{
    value: 'native' | 'canvas_png' | 'canvas_gif';
    title: string;
    desc: string;
  }> = [
    {
      value: 'native',
      title: 'Zero-CPU Banner / Custom GIF (Recommended)',
      desc: 'Displays your uploaded permanent Neon GIF/image natively on Discord — 0% FFmpeg/Canvas CPU overhead.',
    },
    {
      value: 'canvas_png',
      title: 'Rendered Static Artwork PNG',
      desc: 'Generates a single crisp song banner per track once.',
    },
    {
      value: 'canvas_gif',
      title: 'Spinning Vinyl GIF Renderer',
      desc: 'Renders multi-frame spinning vinyl GIF artwork when no custom Neon GIF is overriding.',
    },
  ];

  return (
    <DashboardShell
      title="Music Console"
      subtitle="Default volume, 14 DSP audio presets, 24/7 mode, music channels, and permanent Now-Playing artwork"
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
          disabled={busy}
          onClick={saveMusicSettings}
          className="btn-primary text-xs"
        >
          <Save className="h-3.5 w-3.5" />
          <span>{busy ? 'Syncing...' : 'Save & Sync Live'}</span>
        </button>
      }
    >
      <ToastBar notice={notice} onDismiss={() => setNotice(null)} />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Controls Column */}
        <div className="card-obsidian p-5 lg:col-span-7 space-y-5">
          {/* Volume & Filter */}
          <div className="space-y-4">
            <div className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
              <Sliders className="h-4 w-4 text-zinc-400" />
              <span>Playback Defaults</span>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="inline-flex items-center gap-1.5 font-medium text-zinc-300">
                  <Volume2 className="h-3.5 w-3.5 text-zinc-400" />
                  <span>Default Volume</span>
                </span>
                <span className="font-mono text-zinc-200">{form.defaultVolume}%</span>
              </div>
              <input
                type="range"
                min={1}
                max={150}
                value={form.defaultVolume}
                onChange={(e) =>
                  setForm((p) => ({ ...p, defaultVolume: Number(e.target.value) }))
                }
                className="w-full accent-zinc-200 cursor-pointer"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-zinc-300">Default DSP Filter</label>
              <select
                value={form.defaultFilter}
                onChange={(e) => setForm((p) => ({ ...p, defaultFilter: e.target.value }))}
                className="input-obsidian text-xs"
              >
                {MUSIC_FILTER_CHOICES.map((f) => (
                  <option key={f.value} value={f.value}>
                    {f.label} — {f.desc}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3 pt-1">
              {[
                { key: 'twentyFourSeven' as const, label: '24/7 Voice Stay' },
                { key: 'autoplay' as const, label: 'Autoplay Related' },
                { key: 'enforceMusicChannel' as const, label: 'Lock to Music Channel' },
              ].map((toggle) => (
                <label
                  key={toggle.key}
                  className="flex items-center gap-2.5 rounded-lg border border-white/8 bg-[#0e1015] px-3 py-2.5 text-xs text-zinc-200 cursor-pointer"
                >
                  <input
                    type="checkbox"
                    checked={form[toggle.key]}
                    onChange={(e) =>
                      setForm((p) => ({ ...p, [toggle.key]: e.target.checked }))
                    }
                    className="h-4 w-4"
                  />
                  <span>{toggle.label}</span>
                </label>
              ))}
            </div>
          </div>

          {/* Dedicated Channels */}
          <div className="grid grid-cols-1 gap-3 border-t border-white/8 pt-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-zinc-300">
                Dedicated Music Text Channel
              </label>
              <select
                value={form.textChannelId}
                onChange={(e) => setForm((p) => ({ ...p, textChannelId: e.target.value }))}
                className="input-obsidian text-xs"
              >
                <option value="">Auto-managed (#music-commands)</option>
                {textChannels.map((c) => (
                  <option key={c.id} value={c.id}>
                    #{c.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-zinc-300">
                Locked Voice Channel (Optional)
              </label>
              <select
                value={form.voiceChannelId}
                onChange={(e) => setForm((p) => ({ ...p, voiceChannelId: e.target.value }))}
                className="input-obsidian text-xs"
              >
                <option value="">Any Voice Channel</option>
                {voiceChannels.map((c) => (
                  <option key={c.id} value={c.id}>
                    🔊 {c.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Card Render Style */}
          <div className="space-y-2.5 border-t border-white/8 pt-4">
            <label className="flex items-center gap-2 text-xs font-medium text-zinc-300">
              <Music2 className="h-3.5 w-3.5 text-zinc-400" />
              <span>Now-Playing Card Mode</span>
            </label>
            <div className="space-y-2">
              {CARD_MODES.map((mode) => {
                const active = form.cardStyle === mode.value;
                return (
                  <button
                    key={mode.value}
                    type="button"
                    onClick={() => setForm((p) => ({ ...p, cardStyle: mode.value }))}
                    className={`w-full rounded-lg border p-3 text-left transition-colors ${
                      active
                        ? 'border-white/35 bg-[#171a22]'
                        : 'border-white/8 bg-[#0e1015] hover:border-white/20'
                    }`}
                  >
                    <p className="text-xs font-semibold text-zinc-100">{mode.title}</p>
                    <p className="mt-0.5 text-[11px] text-zinc-400">{mode.desc}</p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Permanent Neon Background GIF / Image + Accent Color */}
          <div className="space-y-4 border-t border-white/8 pt-4">
            <MediaPickerField
              label="Permanent Now-Playing Banner (GIF / Image)"
              value={form.cardBackgroundUrl}
              onChange={(url) => setForm((p) => ({ ...p, cardBackgroundUrl: url }))}
              mediaList={mediaList}
              onMediaUploaded={(asset) => setMediaList((prev) => [asset, ...prev])}
              defaultTag="music"
              allowVideo={false}
              helperText="Saved permanently in Neon DB — displayed every time someone plays music without needing CPU GIF encoding."
            />

            <ColorControlField
              label="Music Player Card Line Color"
              value={form.cardAccentColor}
              onChange={(hex) => setForm((p) => ({ ...p, cardAccentColor: hex }))}
              globalHex={globalHex}
            />
          </div>

          <button
            type="button"
            disabled={busy}
            onClick={saveMusicSettings}
            className="btn-primary"
          >
            <Save className="h-4 w-4" />
            <span>{busy ? 'Syncing Music Engine...' : 'Save & Sync Live Music Player'}</span>
          </button>
        </div>

        {/* Live Music Card Preview */}
        <div className="lg:col-span-5">
          <div className="sticky top-20 space-y-3">
            <p className="text-xs font-medium text-zinc-400">
              Live Now-Playing Card Preview
            </p>
            <DiscordCardPreview
              brandName={state.config.brandName}
              accentHex={form.cardAccentColor}
              eyebrow="NOW PLAYING"
              title="Kaalpanik / Maayajastai"
              subtitle="Bartika Eam Rai • Requested by Server Admin"
              bannerUrl={form.cardBackgroundUrl}
              musicTrack={{
                trackTitle: 'Kaalpanik / Maayajastai',
                author: 'Bartika Eam Rai',
                volume: form.defaultVolume,
                filterLabel: filterMeta.label,
                cardStyle: form.cardStyle,
                twentyFourSeven: form.twentyFourSeven,
                autoplay: form.autoplay,
              }}
              buttons={[
                { label: 'Prev', tone: 'secondary' },
                { label: 'Pause', tone: 'primary' },
                { label: 'Skip', tone: 'primary' },
                { label: 'Stop', tone: 'danger' },
              ]}
              footerText={`Mode: ${form.cardStyle.toUpperCase()} • ${
                form.cardBackgroundUrl ? 'Permanent Neon Media' : 'Track Thumbnail'
              }`}
            />
          </div>
        </div>
      </div>
    </DashboardShell>
  );
}
