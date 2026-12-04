import type { FilterKey } from '../services/musicSearch.js';
import { AUDIO_FILTERS, formatDurationSeconds, type SongSearchResult } from '../services/musicSearch.js';
import type { MediaService } from '../services/mediaService.js';
import type { GuildMusicPlayer, MusicTrack } from '../services/musicService.js';
import {
  buildComponentsV2Message,
  INDRA_COLORS,
  type CardBlock,
  type CardButtonSpec,
  type ComponentsV2Payload,
} from './cardBuilder.js';
import { collectPersistentAttachments } from './mediaHelper.js';
import { isMediaUrlAllowed } from './landingCards.js';
import { renderPlayerNowPlayingCard, type RenderedCardAsset } from './musicCardRenderer.js';
import { truncateText } from './validation.js';

export interface SearchPreviewSession {
  readonly id: string;
  readonly guildId: string;
  readonly userId: string;
  readonly query: string;
  readonly results: readonly SongSearchResult[];
  index: number;
  readonly createdAt: number;
}

const ALL_FILTER_ENTRIES = Object.entries(AUDIO_FILTERS) as Array<[FilterKey, (typeof AUDIO_FILTERS)[FilterKey]]>;

function safeTrackLink(title: string, url: string, maxLen = 100): string {
  const cleanTitle = truncateText(title.replace(/[[\]()]/g, ''), maxLen);
  if (url.startsWith('https://') || url.startsWith('http://')) {
    return `[**${cleanTitle}**](${url})`;
  }
  return `**${cleanTitle}**`;
}

function parseHexToDiscordColor(hex: string | undefined, fallback: number): number {
  if (!hex || !/^#[0-9a-f]{6}$/i.test(hex)) return fallback;
  const parsed = Number.parseInt(hex.slice(1), 16);
  return Number.isFinite(parsed) ? parsed : fallback;
}

/**
 * Build the interactive Now Playing Components V2 card (supports both graphic banner & text fallback).
 */
export function buildNowPlayingCard(
  player: GuildMusicPlayer,
  guildName = 'SANU 𐙚',
  options?: { asset?: RenderedCardAsset | null },
): ComponentsV2Payload {
  const track = player.current;
  if (!track) {
    return buildMusicNoticeCard({
      title: 'NO TRACK PLAYING',
      subtitle: 'Queue Idle • Ready for Requests',
      description: 'Nothing is playing right now. Use `/play <song>` or `/random` to start streaming audio!',
      color: INDRA_COLORS.NEUTRAL,
      footer: `${guildName} • SANU Music Engine`,
    });
  }

  const isPaused = player.isPaused;
  const asset = options?.asset ?? null;
  const parsedAssetColor = asset?.accentHex
    ? Number.parseInt(asset.accentHex.replace('#', ''), 16)
    : Number.NaN;
  const parsedThemeColor =
    player.cardAccentColor && /^#[0-9a-f]{6}$/i.test(player.cardAccentColor)
      ? Number.parseInt(player.cardAccentColor.slice(1), 16)
      : Number.NaN;
  const accentColor = isPaused
    ? INDRA_COLORS.GOLD
    : Number.isFinite(parsedAssetColor)
      ? parsedAssetColor
      : Number.isFinite(parsedThemeColor)
        ? parsedThemeColor
        : INDRA_COLORS.BLURPLE;
  const filterMeta = AUDIO_FILTERS[player.currentFilter] ?? AUDIO_FILTERS.clear;
  const loopLabel = player.loopMode.toUpperCase();

  const headerLine = isPaused
    ? '✦ **⏸️ PLAYBACK PAUSED** ✦'
    : '✦ **🎵 NOW PLAYING** ✦';

  const mainBlocks: CardBlock[] = [];
  if (asset) {
    mainBlocks.push({
      type: 'gallery',
      items: [
        {
          url: asset.attachmentUrl,
          description: truncateText(`${track.title} — ${track.author}`, 180),
        },
      ],
    });
  } else {
    if (isMediaUrlAllowed(player.cardBackgroundUrl)) {
      mainBlocks.push({
        type: 'gallery',
        items: [
          {
            url: player.cardBackgroundUrl,
            description: truncateText(`${track.title} — Now Playing Banner`, 180),
          },
        ],
      });
      mainBlocks.push({ type: 'divider' });
    }

    const summaryBlock = [
      safeTrackLink(track.title, track.url, 95),
      `> 🎤 **Artist / Channel:** ${truncateText(track.author, 70)}`,
      `> 👤 **Requested By:** \`${truncateText(track.requesterTag, 45)}\``,
    ].join('\n');

    const progressBlock = track.getProgressBar(14);
    const statsBlock = [
      `🔊 **Volume:** \`${player.volumePercent}%\` • 🔁 **Loop:** \`${loopLabel}\` • 🎚️ **Filter:** \`${filterMeta.emoji} ${filterMeta.name}\``,
      `📜 **Up Next:** \`${player.queue.length}\` • 🎧 **24/7:** \`${player.is247 ? 'ON' : 'OFF'}\` • ♾️ **Autoplay:** \`${player.autoplay ? 'ON' : 'OFF'}\``,
    ].join('\n');

    if (isMediaUrlAllowed(track.thumbnail)) {
      mainBlocks.push({
        type: 'section',
        texts: [summaryBlock, progressBlock, statsBlock],
        thumbnailUrl: track.thumbnail,
        thumbnailDescription: truncateText(track.title, 120),
      });
    } else {
      mainBlocks.push({
        type: 'text',
        content: `${summaryBlock}\n\n${progressBlock}\n\n${statsBlock}`,
      });
    }
  }

  mainBlocks.push({ type: 'divider' });

  mainBlocks.push({
    type: 'select',
    customId: 'music:filter',
    placeholder: '🎚️ Choose Real-Time Audio Filter...',
    options: ALL_FILTER_ENTRIES.slice(0, 25).map(([key, spec]) => ({
      label: truncateText(spec.name, 100),
      value: key,
      description: truncateText(spec.desc, 100),
      emoji: spec.emoji,
      default: key === player.currentFilter,
    })),
  });

  const row1: CardButtonSpec[] = [
    {
      customId: 'music:shuffle',
      emoji: '🔀',
      label: 'Shuffle',
      style: 'secondary',
      disabled: player.queue.length < 2,
    },
    {
      customId: 'music:prev',
      emoji: '⏮️',
      label: 'Prev',
      style: 'secondary',
      disabled: player.history.length === 0,
    },
    {
      customId: 'music:pause',
      emoji: isPaused ? '▶️' : '⏸️',
      label: isPaused ? 'Resume' : 'Pause',
      style: isPaused ? 'success' : 'primary',
    },
    {
      customId: 'music:skip',
      emoji: '⏭️',
      label: 'Skip',
      style: 'secondary',
    },
    {
      customId: 'music:loop',
      emoji: player.loopMode === 'track' ? '🔂' : '🔁',
      label: `Loop: ${loopLabel}`,
      style: player.loopMode !== 'off' ? 'success' : 'secondary',
    },
  ];

  const row2: CardButtonSpec[] = [
    {
      customId: 'music:voldown',
      emoji: '🔉',
      label: '-10%',
      style: 'secondary',
    },
    {
      customId: 'music:volup',
      emoji: '🔊',
      label: '+10%',
      style: 'secondary',
    },
    {
      customId: 'music:lyrics',
      emoji: '📝',
      label: 'Lyrics',
      style: 'primary',
    },
    {
      customId: 'music:queue',
      emoji: '📜',
      label: 'Queue',
      style: 'secondary',
    },
    {
      customId: 'music:stop',
      emoji: '⏹️',
      label: 'Stop',
      style: 'danger',
    },
  ];

  const row3: CardButtonSpec[] = [
    {
      customId: 'music:247',
      emoji: '🎧',
      label: '24/7 Voice',
      style: player.is247 ? 'success' : 'secondary',
    },
    {
      customId: 'music:autoplay',
      emoji: '♾️',
      label: 'Autoplay',
      style: player.autoplay ? 'success' : 'secondary',
    },
  ];

  mainBlocks.push({ type: 'buttons', buttons: row1 });
  mainBlocks.push({ type: 'buttons', buttons: row2 });
  mainBlocks.push({ type: 'buttons', buttons: row3 });
  mainBlocks.push({ type: 'divider' });
  mainBlocks.push({
    type: 'text',
    content: `-# ${truncateText(guildName, 50)} • Up Next: ${player.queue.length} • ${player.voiceChannelId ? `<#${player.voiceChannelId}>` : 'Voice Connected'}`,
  });

  return buildComponentsV2Message({
    containers: [
      {
        blocks: [
          {
            type: 'text',
            content: `${headerLine}\n-# High-Definition Stream • Use controls or slash commands below`,
          },
        ],
      },
      {
        accentColor,
        blocks: mainBlocks,
      },
    ],
  });
}

export type RenderedNowPlayingPayload = ComponentsV2Payload & {
  files?: Array<{ attachment: Buffer | string; name: string }>;
  attachments?: [];
};

let defaultMusicMediaService: MediaService | null = null;

export function setMusicCardMediaService(mediaService: MediaService | null): void {
  defaultMusicMediaService = mediaService;
}

/**
 * Package Now Playing Components V2 controls cleanly (default zero-CPU native banner/GIF + optional rendered card).
 */
export async function buildRenderedNowPlayingPayload(
  player: GuildMusicPlayer,
  guildName = 'SANU 𐙚',
  options?: { replaceAttachments?: boolean; mediaService?: MediaService | null },
): Promise<RenderedNowPlayingPayload> {
  if (!player.current) {
    const idleCard = buildNowPlayingCard(player, guildName);
    return options?.replaceAttachments
      ? { ...idleCard, files: [], attachments: [] }
      : idleCard;
  }

  // Zero-CPU default: attach uploaded local or Neon DB banner/GIF directly without server-side GIF encoding.
  if (player.cardStyle === 'native') {
    const card = buildNowPlayingCard(player, guildName);
    const localFiles = collectPersistentAttachments([player.cardBackgroundUrl]);
    const mediaSvc = options?.mediaService ?? defaultMusicMediaService;
    const dbFiles = mediaSvc
      ? await mediaSvc.resolveDiscordAttachments([player.cardBackgroundUrl])
      : [];
    const allFiles: Array<{ attachment: Buffer | string; name: string }> = [
      ...localFiles,
      ...dbFiles,
    ];
    if (allFiles.length > 0) {
      return {
        ...card,
        files: allFiles,
        ...(options?.replaceAttachments ? { attachments: [] } : {}),
      };
    }
    return options?.replaceAttachments
      ? { ...card, files: [], attachments: [] }
      : card;
  }

  let asset: RenderedCardAsset | null = null;
  try {
    asset = await renderPlayerNowPlayingCard(player);
  } catch {
    asset = null;
  }

  const card = buildNowPlayingCard(player, guildName, { asset });
  if (!asset) {
    return options?.replaceAttachments
      ? { ...card, files: [], attachments: [] }
      : card;
  }

  return {
    ...card,
    files: [{ attachment: asset.buffer, name: asset.filename }],
    ...(options?.replaceAttachments ? { attachments: [] } : {}),
  };
}

/**
 * Build interactive photo-preview carousel for /search, /preview, and autocomplete preview selections.
 */
export function buildSearchPreviewCard(session: SearchPreviewSession): ComponentsV2Payload {
  const total = session.results.length;
  const safeIndex = Math.max(0, Math.min(total - 1, session.index));
  const track = session.results[safeIndex]!;

  const mainBlocks: CardBlock[] = [];
  if (isMediaUrlAllowed(track.thumbnail)) {
    mainBlocks.push({
      type: 'gallery',
      items: [
        {
          url: track.thumbnail,
          description: truncateText(`${track.title} • ${track.channel}`, 180),
        },
      ],
    });
  }

  mainBlocks.push({
    type: 'text',
    content: [
      `### ${safeIndex + 1}. ${safeTrackLink(track.title, track.url, 95)}`,
      `> 🎤 **Artist / Channel:** ${truncateText(track.channel || track.uploader, 80)}`,
      `> ⏱️ **Duration:** \`${track.duration}\` • **Source:** \`${track.source.toUpperCase()}\``,
    ].join('\n'),
  });

  mainBlocks.push({ type: 'divider' });

  mainBlocks.push({
    type: 'select',
    customId: `music:searchselect:${session.id}`,
    placeholder: 'Select any result to inspect cover & details...',
    options: session.results.slice(0, 10).map((item, idx) => ({
      label: truncateText(`${idx + 1}. ${item.title}`, 100),
      value: String(idx),
      description: truncateText(`${item.channel} • [${item.duration}]`, 100),
      emoji: idx === safeIndex ? '▶️' : '🎵',
      default: idx === safeIndex,
    })),
  });

  mainBlocks.push({
    type: 'buttons',
    buttons: [
      {
        customId: `music:searchprev:${session.id}`,
        emoji: '◀️',
        label: 'Prev Photo',
        style: 'secondary',
        disabled: total <= 1,
      },
      {
        customId: `music:searchplay:${session.id}`,
        emoji: '▶️',
        label: 'Play This Song',
        style: 'success',
      },
      {
        customId: `music:searchnext:${session.id}`,
        emoji: '▶️',
        label: 'Next Photo',
        style: 'secondary',
        disabled: total <= 1,
      },
      {
        customId: `music:searchcancel:${session.id}`,
        emoji: '❌',
        label: 'Cancel',
        style: 'danger',
      },
    ],
  });

  mainBlocks.push({ type: 'divider' });
  mainBlocks.push({
    type: 'text',
    content: `-# Preview Result ${safeIndex + 1} of ${total} • Session expires automatically after 2 minutes`,
  });

  return buildComponentsV2Message({
    containers: [
      {
        blocks: [
          {
            type: 'text',
            content: [
              '✦ **🔍 SONG PHOTO PREVIEW & SELECT** ✦',
              `-# Search Query: ${truncateText(session.query, 90)}`,
            ].join('\n'),
          },
        ],
      },
      {
        accentColor: INDRA_COLORS.RED,
        blocks: mainBlocks,
      },
    ],
  });
}

/**
 * Build paginated music queue card showing current track + upcoming playlist items.
 */
export function buildQueueCard(
  player: GuildMusicPlayer,
  guildName = 'SANU 𐙚',
  page = 1,
): ComponentsV2Payload {
  const perPage = 10;
  const totalItems = player.queue.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / perPage));
  const safePage = Math.max(1, Math.min(totalPages, page));
  const start = (safePage - 1) * perPage;
  const slice = player.queue.slice(start, start + perPage);

  const totalQueueSeconds = player.queue.reduce((acc, item) => acc + Math.max(0, item.duration), 0);
  const filterMeta = AUDIO_FILTERS[player.currentFilter] ?? AUDIO_FILTERS.clear;

  const lines: string[] = [];
  if (player.current) {
    lines.push('### ▶️ Currently Streaming');
    lines.push(
      `> ${safeTrackLink(player.current.title, player.current.url, 85)} \`[${player.current.getFormattedDuration()}]\`\n> ${player.current.getProgressBar(12)}`,
    );
  } else {
    lines.push('### ⏸️ Player Idle');
    lines.push('> No track is currently playing.');
  }

  lines.push('');
  lines.push(`### 📜 Up Next (${totalItems} track${totalItems === 1 ? '' : 's'})`);

  if (slice.length === 0) {
    lines.push('> Queue is currently empty. Add tracks with `/play` or `/random`!');
  } else {
    slice.forEach((track, idx) => {
      const pos = start + idx + 1;
      lines.push(
        `\`${pos}.\` ${safeTrackLink(track.title, track.url, 68)} \`[${track.getFormattedDuration()}]\` • *${truncateText(track.requesterTag, 25)}*`,
      );
    });
  }

  const blocks: CardBlock[] = [
    {
      type: 'text',
      content: truncateText(lines.join('\n'), 3600),
    },
    { type: 'divider' },
    {
      type: 'text',
      content: `-# Page ${safePage}/${totalPages} • Total Upcoming Duration: ${formatDurationSeconds(totalQueueSeconds)} • Loop: ${player.loopMode.toUpperCase()} • Filter: ${filterMeta.name} • 24/7: ${player.is247 ? 'ON' : 'OFF'} • Autoplay: ${player.autoplay ? 'ON' : 'OFF'}`,
    },
  ];

  if (totalPages > 1) {
    blocks.push({
      type: 'buttons',
      buttons: [
        {
          customId: `music:qpage:${Math.max(1, safePage - 1)}`,
          emoji: '◀️',
          label: 'Previous Page',
          style: 'secondary',
          disabled: safePage <= 1,
        },
        {
          customId: `music:qpage:${Math.min(totalPages, safePage + 1)}`,
          emoji: '▶️',
          label: 'Next Page',
          style: 'secondary',
          disabled: safePage >= totalPages,
        },
      ],
    });
  }

  return buildComponentsV2Message({
    containers: [
      {
        blocks: [
          {
            type: 'text',
            content: `✦ **🎶 MUSIC QUEUE • ${truncateText(guildName, 50)}** ✦\n-# Volume: ${player.volumePercent}% • History: ${player.history.length} recent track(s)`,
          },
        ],
      },
      {
        accentColor: INDRA_COLORS.RED,
        blocks,
      },
    ],
  });
}

/**
 * Build lyrics display card with clean formatting and character safety.
 */
export function buildLyricsCard(title: string, author: string, lyrics: string): ComponentsV2Payload {
  const safeLyrics = truncateText(lyrics.trim(), 3450);

  return buildComponentsV2Message({
    containers: [
      {
        blocks: [
          {
            type: 'text',
            content: `✦ **📝 LYRICS • ${truncateText(title, 95)}** ✦\n-# Artist: ${truncateText(author, 80)} • Multi-Source (LRCLIB / Lyrics.ovh)`,
          },
        ],
      },
      {
        accentColor: INDRA_COLORS.RED,
        blocks: [
          {
            type: 'text',
            content: safeLyrics,
          },
          { type: 'divider' },
          {
            type: 'text',
            content: '-# SANU Music Engine • Synchronized Lyrics Reader',
          },
        ],
      },
    ],
  });
}

/**
 * Build a crisp status/feedback Components V2 card for music actions.
 */
export function buildMusicNoticeCard(options: {
  title: string;
  subtitle?: string;
  description: string;
  color?: number;
  thumbnailUrl?: string | null;
  footer?: string;
}): ComponentsV2Payload {
  const blocks: CardBlock[] = [];
  if (isMediaUrlAllowed(options.thumbnailUrl)) {
    blocks.push({
      type: 'section',
      texts: [truncateText(options.description, 3200)],
      thumbnailUrl: options.thumbnailUrl,
      thumbnailDescription: truncateText(options.title, 120),
    });
  } else {
    blocks.push({
      type: 'text',
      content: truncateText(options.description, 3200),
    });
  }

  if (options.footer) {
    blocks.push({ type: 'divider' });
    blocks.push({
      type: 'text',
      content: `-# ${truncateText(options.footer, 120)}`,
    });
  }

  return buildComponentsV2Message({
    containers: [
      {
        blocks: [
          {
            type: 'text',
            content: options.subtitle
              ? `✦ **${truncateText(options.title, 120)}** ✦\n-# ${truncateText(options.subtitle, 140)}`
              : `✦ **${truncateText(options.title, 120)}** ✦`,
          },
        ],
      },
      {
        accentColor: options.color ?? INDRA_COLORS.RED,
        blocks,
      },
    ],
  });
}

export function formatQueuedTrackSummary(track: MusicTrack, position: number): string {
  return [
    safeTrackLink(track.title, track.url, 90),
    `> 🎤 **Artist:** ${truncateText(track.author, 70)} • ⏱️ \`${track.getFormattedDuration()}\``,
    `> 📍 **Queue Position:** \`#${position}\` • 👤 Requested by \`${truncateText(track.requesterTag, 45)}\``,
  ].join('\n');
}
