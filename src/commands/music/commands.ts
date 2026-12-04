import {
  ChannelType,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
} from 'discord.js';
import {
  AUDIO_FILTERS,
  buildPlayAutocompleteChoices,
  fetchLyrics,
  formatDurationSeconds,
  RANDOM_GENRES,
  type FilterKey,
} from '../../services/musicSearch.js';
import {
  DEFAULT_VOLUME_PERCENT,
  MAX_VOLUME_PERCENT,
  MIN_VOLUME_PERCENT,
  MusicTrack,
  isValidFilterKey,
  type LoopMode,
  type MusicCardStyle,
} from '../../services/musicService.js';
import type { BotClient, BotCommand } from '../../types/bot.js';
import { ensureAdminCommand } from '../../utils/adminGuard.js';
import { INDRA_COLORS } from '../../utils/cardBuilder.js';
import {
  deletePersistentMediaFile,
  isSupportedMediaAttachment,
  savePersistentMediaFile,
} from '../../utils/mediaHelper.js';
import {
  clearRenderedCardCache,
  DEFAULT_CARD_ACCENT_HEX,
  normalizeHexColor,
} from '../../utils/musicCardRenderer.js';
import {
  buildLyricsCard,
  buildMusicNoticeCard,
  buildQueueCard,
  buildRenderedNowPlayingPayload,
} from '../../utils/musicCards.js';
import { isValidHttpUrl, truncateText } from '../../utils/validation.js';
import {
  ensureMusicChannelAccess,
  ensureSameVoiceForControl,
  ensureVoiceForPlayback,
  handlePlayQueryFlow,
  parseSeekSeconds,
  runSearchPreviewFlow,
  syncNowPlayingMessage,
} from './handlers.js';

const ALL_GENRE_CHOICES = [
  { name: '🎲 Surprise Mix (All Genres)', value: 'all' },
  ...Object.keys(RANDOM_GENRES).map((genre) => ({
    name: `🎵 ${genre.charAt(0).toUpperCase() + genre.slice(1)}`,
    value: genre,
  })),
] as const;

const FILTER_ENTRIES = Object.entries(AUDIO_FILTERS) as Array<
  [FilterKey, (typeof AUDIO_FILTERS)[FilterKey]]
>;

function stripTitleNoise(title: string): string {
  return title
    .replace(/\([^)]*(official|video|audio|lyrics|lyric|hd|4k|visualizer|mv)[^)]*\)/gi, '')
    .replace(/\[[^\]]*(official|video|audio|lyrics|lyric|hd|4k|visualizer|mv)[^\]]*\]/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

async function replyEphemeralNotice(
  interaction: ChatInputCommandInteraction,
  title: string,
  description: string,
  color: number = INDRA_COLORS.GOLD,
): Promise<void> {
  await interaction.reply({
    ...buildMusicNoticeCard({ title, description, color }),
    flags: [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral],
  });
}

async function requireGuildAndPlayer(interaction: ChatInputCommandInteraction, client: BotClient) {
  if (!interaction.guild || !client.musicService) {
    await replyEphemeralNotice(
      interaction,
      'UNAVAILABLE',
      'Music commands can only be used inside a server.',
      INDRA_COLORS.RED,
    );
    return null;
  }
  const player = await client.musicService.getOrCreatePlayer(interaction.guild.id);
  return { guild: interaction.guild, player };
}

export const playCommand: BotCommand = {
  category: 'music',
  cooldownSeconds: 2,
  data: new SlashCommandBuilder()
    .setName('play')
    .setDescription('Play a song, YouTube/Spotify link, playlist, random mix, or preview:<query>.')
    .addStringOption((opt) =>
      opt
        .setName('query')
        .setDescription('Song name, URL, playlist, random:<genre>, or preview:<query>')
        .setRequired(true)
        .setAutocomplete(true),
    ),
  async autocomplete(interaction) {
    const focused = interaction.options.getFocused(true);
    if (focused.name !== 'query') {
      await interaction.respond([]);
      return;
    }
    const choices = await buildPlayAutocompleteChoices(String(focused.value ?? ''));
    await interaction.respond(choices.slice(0, 25));
  },
  async execute(interaction, client) {
    const query = interaction.options.getString('query', true);
    await handlePlayQueryFlow(interaction, client, query);
  },
};

export const randomCommand: BotCommand = {
  category: 'music',
  cooldownSeconds: 2,
  data: new SlashCommandBuilder()
    .setName('random')
    .setDescription('Play a random curated track by genre or surprise mix.')
    .addStringOption((opt) =>
      opt
        .setName('genre')
        .setDescription('Choose a vibe or leave blank for a random mix')
        .setRequired(false)
        .addChoices(...ALL_GENRE_CHOICES),
    ),
  async execute(interaction, client) {
    const genre = interaction.options.getString('genre') ?? 'all';
    const rawQuery = genre === 'all' ? 'random' : `random ${genre}`;
    await handlePlayQueryFlow(interaction, client, rawQuery);
  },
};

export const searchCommand: BotCommand = {
  category: 'music',
  cooldownSeconds: 2,
  data: new SlashCommandBuilder()
    .setName('search')
    .setDescription('Search YouTube Music & browse song cover previews before playing.')
    .addStringOption((opt) =>
      opt.setName('query').setDescription('Song or artist to search for').setRequired(true),
    ),
  async execute(interaction, client) {
    const query = interaction.options.getString('query', true);
    if (interaction.guild && client.musicService) {
      const player = await client.musicService.getOrCreatePlayer(interaction.guild.id);
      const allowed = await ensureMusicChannelAccess(interaction, client, player);
      if (!allowed) return;
    }
    await runSearchPreviewFlow(interaction, query);
  },
};

export const previewCommand: BotCommand = {
  category: 'music',
  cooldownSeconds: 2,
  data: new SlashCommandBuilder()
    .setName('preview')
    .setDescription('Preview cover artwork, artist & duration before adding a song to queue.')
    .addStringOption((opt) =>
      opt.setName('query').setDescription('Song or artist to preview').setRequired(true),
    ),
  async execute(interaction, client) {
    const query = interaction.options.getString('query', true);
    if (interaction.guild && client.musicService) {
      const player = await client.musicService.getOrCreatePlayer(interaction.guild.id);
      const allowed = await ensureMusicChannelAccess(interaction, client, player);
      if (!allowed) return;
    }
    await runSearchPreviewFlow(interaction, query);
  },
};

export const joinCommand: BotCommand = {
  category: 'music',
  cooldownSeconds: 2,
  data: new SlashCommandBuilder()
    .setName('join')
    .setDescription('Connect SANU to your current voice channel.'),
  async execute(interaction, client) {
    const ctx = await requireGuildAndPlayer(interaction, client);
    if (!ctx) return;

    const allowed = await ensureMusicChannelAccess(interaction, client, ctx.player);
    if (!allowed) return;

    await interaction.deferReply();
    const voiceCheck = await ensureVoiceForPlayback(interaction, ctx.player);
    if (!voiceCheck.ok) {
      await interaction.editReply(
        buildMusicNoticeCard({
          title: 'CANNOT JOIN VOICE',
          description: voiceCheck.reason,
          color: INDRA_COLORS.GOLD,
        }),
      );
      return;
    }

    await interaction.editReply(
      buildMusicNoticeCard({
        title: 'CONNECTED TO VOICE',
        subtitle: `#${voiceCheck.channel.name}`,
        description: `🎧 Joined <#${voiceCheck.channel.id}> and bound player updates to <#${interaction.channelId}>.\nUse \`/play <song>\` to start streaming!`,
        color: INDRA_COLORS.GREEN,
        footer: `${ctx.guild.name} • Volume: ${ctx.player.volumePercent}%`,
      }),
    );
  },
};

export const unmuteCommand: BotCommand = {
  category: 'music',
  cooldownSeconds: 3,
  data: new SlashCommandBuilder()
    .setName('unmute')
    .setDescription('Attempt to fix server mute or stage suppression on SANU in voice.'),
  async execute(interaction, client) {
    const ctx = await requireGuildAndPlayer(interaction, client);
    if (!ctx) return;

    const me = ctx.guild.members.me ?? (await ctx.guild.members.fetchMe().catch(() => null));
    if (!me?.voice.channel) {
      await replyEphemeralNotice(
        interaction,
        'NOT IN VOICE',
        'SANU is not connected to any voice channel right now. Run `/join` or `/play` first.',
      );
      return;
    }

    const actions: string[] = [];
    if (me.voice.serverMute) {
      const ok = await me.voice.setMute(false).then(() => true, () => false);
      actions.push(ok ? 'Removed server mute' : 'Could not remove server mute (missing Mute Members permission)');
    }
    if (me.voice.channel.type === ChannelType.GuildStageVoice && me.voice.suppress) {
      const ok = await me.voice.setSuppressed(false).then(() => true, () => false);
      actions.push(ok ? 'Requested/enabled Stage speaker status' : 'Could not unsuppress in Stage channel');
    }

    await ctx.player.connectToVoice(me.voice.channel).catch(() => undefined);

    await interaction.reply(
      buildMusicNoticeCard({
        title: 'VOICE STATE REFRESHED',
        subtitle: `#${me.voice.channel.name}`,
        description:
          actions.length > 0
            ? actions.map((line) => `• ${line}`).join('\n')
            : '• Voice state checked (`selfMute: false`, ready to transmit audio).',
        color: INDRA_COLORS.GREEN,
      }),
    );
  },
};

export const pauseCommand: BotCommand = {
  category: 'music',
  cooldownSeconds: 1,
  data: new SlashCommandBuilder()
    .setName('pause')
    .setDescription('Pause the currently playing track.'),
  async execute(interaction, client) {
    const ctx = await requireGuildAndPlayer(interaction, client);
    if (!ctx) return;

    const sameVc = await ensureSameVoiceForControl(interaction, ctx.player);
    if (!sameVc.ok) {
      await replyEphemeralNotice(interaction, 'VOICE CHECK FAILED', sameVc.reason);
      return;
    }
    if (!ctx.player.current) {
      await replyEphemeralNotice(interaction, 'NOTHING PLAYING', 'No song is currently playing.');
      return;
    }
    if (ctx.player.isPaused) {
      await replyEphemeralNotice(interaction, 'ALREADY PAUSED', 'Playback is already paused. Use `/resume` to continue.');
      return;
    }

    await ctx.player.pause();
    await interaction.reply(
      buildMusicNoticeCard({
        title: 'PLAYBACK PAUSED',
        description: `⏸️ Paused **${truncateText(ctx.player.current.title, 90)}** at \`${formatDurationSeconds(ctx.player.current.getElapsed())}\`.`,
        color: INDRA_COLORS.GOLD,
      }),
    );
    void syncNowPlayingMessage(client, ctx.player, 'edit-or-send').catch(() => undefined);
  },
};

export const resumeCommand: BotCommand = {
  category: 'music',
  cooldownSeconds: 1,
  data: new SlashCommandBuilder()
    .setName('resume')
    .setDescription('Resume the paused track.'),
  async execute(interaction, client) {
    const ctx = await requireGuildAndPlayer(interaction, client);
    if (!ctx) return;

    const sameVc = await ensureSameVoiceForControl(interaction, ctx.player);
    if (!sameVc.ok) {
      await replyEphemeralNotice(interaction, 'VOICE CHECK FAILED', sameVc.reason);
      return;
    }
    if (!ctx.player.current || !ctx.player.isPaused) {
      await replyEphemeralNotice(interaction, 'NOT PAUSED', 'Playback is not paused right now.');
      return;
    }

    await ctx.player.resume();
    await interaction.reply(
      buildMusicNoticeCard({
        title: 'PLAYBACK RESUMED',
        description: `▶️ Resumed **${truncateText(ctx.player.current.title, 90)}** at \`${formatDurationSeconds(ctx.player.current.getElapsed())}\`.`,
        color: INDRA_COLORS.GREEN,
      }),
    );
    void syncNowPlayingMessage(client, ctx.player, 'edit-or-send').catch(() => undefined);
  },
};

export const skipCommand: BotCommand = {
  category: 'music',
  cooldownSeconds: 1,
  data: new SlashCommandBuilder()
    .setName('skip')
    .setDescription('Skip the current song and advance to the next queued track.'),
  async execute(interaction, client) {
    const ctx = await requireGuildAndPlayer(interaction, client);
    if (!ctx) return;

    const sameVc = await ensureSameVoiceForControl(interaction, ctx.player);
    if (!sameVc.ok) {
      await replyEphemeralNotice(interaction, 'VOICE CHECK FAILED', sameVc.reason);
      return;
    }
    if (!ctx.player.current && ctx.player.queue.length === 0) {
      await replyEphemeralNotice(interaction, 'NOTHING TO SKIP', 'Queue is empty right now.');
      return;
    }

    await interaction.deferReply();
    const { skipped, next } = await ctx.player.skip();
    await interaction.editReply(
      buildMusicNoticeCard({
        title: 'TRACK SKIPPED',
        description: next
          ? `⏭️ Skipped **${truncateText(skipped?.title ?? 'track', 80)}**.\n▶️ Up Next: **${truncateText(next.title, 80)}**`
          : `⏭️ Skipped **${truncateText(skipped?.title ?? 'track', 80)}**. Queue is now empty.`,
        color: INDRA_COLORS.RED,
      }),
    );
  },
};

export const previousCommand: BotCommand = {
  category: 'music',
  cooldownSeconds: 1,
  data: new SlashCommandBuilder()
    .setName('previous')
    .setDescription('Play the previous song from recent playback history.'),
  async execute(interaction, client) {
    const ctx = await requireGuildAndPlayer(interaction, client);
    if (!ctx) return;

    const sameVc = await ensureSameVoiceForControl(interaction, ctx.player);
    if (!sameVc.ok) {
      await replyEphemeralNotice(interaction, 'VOICE CHECK FAILED', sameVc.reason);
      return;
    }
    if (ctx.player.history.length === 0) {
      await replyEphemeralNotice(interaction, 'NO HISTORY', 'There is no previous track in history.');
      return;
    }

    await interaction.deferReply();
    const prev = await ctx.player.playPrevious();
    if (!prev) {
      await interaction.editReply(
        buildMusicNoticeCard({
          title: 'UNABLE TO REPLAY',
          description: 'Could not reload the previous track stream.',
          color: INDRA_COLORS.GOLD,
        }),
      );
      return;
    }

    await interaction.editReply(
      buildMusicNoticeCard({
        title: 'PLAYING PREVIOUS TRACK',
        description: `⏮️ Replaying **${truncateText(prev.title, 90)}** (\`${prev.getFormattedDuration()}\`).`,
        color: INDRA_COLORS.GREEN,
        thumbnailUrl: prev.thumbnail,
      }),
    );
  },
};

export const stopCommand: BotCommand = {
  category: 'music',
  cooldownSeconds: 1,
  data: new SlashCommandBuilder()
    .setName('stop')
    .setDescription('Stop playback and clear the queue (stays in voice until /leave).'),
  async execute(interaction, client) {
    const ctx = await requireGuildAndPlayer(interaction, client);
    if (!ctx) return;

    const sameVc = await ensureSameVoiceForControl(interaction, ctx.player);
    if (!sameVc.ok) {
      await replyEphemeralNotice(interaction, 'VOICE CHECK FAILED', sameVc.reason);
      return;
    }

    await ctx.player.stopAsync(true);
    await interaction.reply(
      buildMusicNoticeCard({
        title: 'PLAYBACK STOPPED',
        description: '⏹️ Music stopped and queue cleared. Use `/play <song>` to queue tracks or `/leave` to disconnect.',
        color: INDRA_COLORS.RED,
      }),
    );
    void syncNowPlayingMessage(client, ctx.player, 'edit-or-send').catch(() => undefined);
  },
};

export const leaveCommand: BotCommand = {
  category: 'music',
  cooldownSeconds: 2,
  data: new SlashCommandBuilder()
    .setName('leave')
    .setDescription('Stop playback, clear the queue, and disconnect SANU from voice.'),
  async execute(interaction, client) {
    const ctx = await requireGuildAndPlayer(interaction, client);
    if (!ctx) return;

    const sameVc = await ensureSameVoiceForControl(interaction, ctx.player);
    if (!sameVc.ok && ctx.player.isConnected) {
      await replyEphemeralNotice(interaction, 'VOICE CHECK FAILED', sameVc.reason);
      return;
    }

    ctx.player.stop(true, false);
    ctx.player.disconnect();

    await interaction.reply(
      buildMusicNoticeCard({
        title: 'DISCONNECTED',
        description: '👋 Left the voice channel and cleared the queue.',
        color: INDRA_COLORS.NEUTRAL,
      }),
    );
    void syncNowPlayingMessage(client, ctx.player, 'edit-or-send').catch(() => undefined);
  },
};

export const queueCommand: BotCommand = {
  category: 'music',
  cooldownSeconds: 2,
  data: new SlashCommandBuilder()
    .setName('queue')
    .setDescription('View the currently playing track and upcoming music queue.')
    .addIntegerOption((opt) =>
      opt.setName('page').setDescription('Page number (10 tracks per page)').setMinValue(1).setRequired(false),
    ),
  async execute(interaction, client) {
    const ctx = await requireGuildAndPlayer(interaction, client);
    if (!ctx) return;

    const page = interaction.options.getInteger('page') ?? 1;
    await interaction.reply(buildQueueCard(ctx.player, ctx.guild.name, page));
  },
};

export const nowPlayingCommand: BotCommand = {
  category: 'music',
  cooldownSeconds: 2,
  data: new SlashCommandBuilder()
    .setName('nowplaying')
    .setDescription('Show the live interactive Now Playing card with spinning vinyl & controls.'),
  async execute(interaction, client) {
    const ctx = await requireGuildAndPlayer(interaction, client);
    if (!ctx) return;

    const allowed = await ensureMusicChannelAccess(interaction, client, ctx.player);
    if (!allowed) return;

    await interaction.deferReply();
    const npPayload = await buildRenderedNowPlayingPayload(ctx.player, ctx.guild.name, {
      replaceAttachments: true,
    });
    const msg = await interaction.editReply(npPayload as unknown as Record<string, unknown>);
    if (ctx.player.current && msg && 'id' in msg) {
      ctx.player.nowPlayingMessageId = msg.id;
    }
  },
};

export const filterCommand: BotCommand = {
  category: 'music',
  cooldownSeconds: 2,
  data: new SlashCommandBuilder()
    .setName('filter')
    .setDescription('Apply one of 14 real-time FFmpeg DSP audio filters seamlessly.')
    .addStringOption((opt) =>
      opt
        .setName('preset')
        .setDescription('Choose audio effect (Normal, Bass Boost, Nightcore, Vaporwave, 8D, etc.)')
        .setRequired(true)
        .setAutocomplete(true),
    ),
  async autocomplete(interaction) {
    const query = String(interaction.options.getFocused(true).value ?? '').trim().toLowerCase();
    const matched = FILTER_ENTRIES.filter(
      ([key, spec]) =>
        !query ||
        key.includes(query) ||
        spec.name.toLowerCase().includes(query) ||
        spec.desc.toLowerCase().includes(query),
    )
      .slice(0, 25)
      .map(([key, spec]) => ({
        name: truncateText(`${spec.emoji} ${spec.name} — ${spec.desc}`, 100),
        value: key,
      }));
    await interaction.respond(matched);
  },
  async execute(interaction, client) {
    const ctx = await requireGuildAndPlayer(interaction, client);
    if (!ctx) return;

    const rawPreset = interaction.options.getString('preset', true).trim().toLowerCase();
    if (!isValidFilterKey(rawPreset)) {
      await replyEphemeralNotice(
        interaction,
        'UNKNOWN FILTER',
        `\`${truncateText(rawPreset, 40)}\` is not a valid preset. Pick one from the \`preset:\` autocomplete list.`,
      );
      return;
    }

    const sameVc = await ensureSameVoiceForControl(interaction, ctx.player);
    if (!sameVc.ok) {
      await replyEphemeralNotice(interaction, 'VOICE CHECK FAILED', sameVc.reason);
      return;
    }

    await interaction.deferReply();
    await ctx.player.applyFilter(rawPreset);
    const spec = AUDIO_FILTERS[rawPreset];
    await interaction.editReply(
      buildMusicNoticeCard({
        title: `${spec.emoji} AUDIO FILTER UPDATED`,
        subtitle: spec.name,
        description: `Applied **${spec.name}** (*${spec.desc}*).`,
        color: INDRA_COLORS.CYAN,
      }),
    );
  },
};

export const seekCommand: BotCommand = {
  category: 'music',
  cooldownSeconds: 2,
  data: new SlashCommandBuilder()
    .setName('seek')
    .setDescription('Jump playback to a specific timestamp in the current track.')
    .addStringOption((opt) =>
      opt.setName('timestamp').setDescription('Position like 1:30, 90, or 90s').setRequired(true),
    ),
  async execute(interaction, client) {
    const ctx = await requireGuildAndPlayer(interaction, client);
    if (!ctx) return;

    const sameVc = await ensureSameVoiceForControl(interaction, ctx.player);
    if (!sameVc.ok) {
      await replyEphemeralNotice(interaction, 'VOICE CHECK FAILED', sameVc.reason);
      return;
    }
    if (!ctx.player.current) {
      await replyEphemeralNotice(interaction, 'NOTHING PLAYING', 'No song is currently playing.');
      return;
    }

    const rawTs = interaction.options.getString('timestamp', true);
    const seconds = parseSeekSeconds(rawTs);
    if (seconds === null) {
      await replyEphemeralNotice(
        interaction,
        'INVALID TIMESTAMP',
        'Provide seconds (`90` / `90s`) or `mm:ss` (`1:30`).',
      );
      return;
    }
    if (ctx.player.current.duration > 0 && seconds >= ctx.player.current.duration) {
      await replyEphemeralNotice(
        interaction,
        'TIMESTAMP OUT OF RANGE',
        `Current track length is \`${ctx.player.current.getFormattedDuration()}\`.`,
      );
      return;
    }

    await interaction.deferReply();
    await ctx.player.seek(seconds);
    await interaction.editReply(
      buildMusicNoticeCard({
        title: 'SEEKED TRACK',
        description: `⏩ Jumped to \`${formatDurationSeconds(seconds)}\` in **${truncateText(ctx.player.current.title, 85)}**.`,
        color: INDRA_COLORS.GREEN,
      }),
    );
  },
};

export const jumpCommand: BotCommand = {
  category: 'music',
  cooldownSeconds: 2,
  data: new SlashCommandBuilder()
    .setName('jump')
    .setDescription('Jump immediately to a specific track number in the queue.')
    .addIntegerOption((opt) =>
      opt.setName('position').setDescription('Queue number (1 = first up next)').setMinValue(1).setRequired(true),
    ),
  async execute(interaction, client) {
    const ctx = await requireGuildAndPlayer(interaction, client);
    if (!ctx) return;

    const sameVc = await ensureSameVoiceForControl(interaction, ctx.player);
    if (!sameVc.ok) {
      await replyEphemeralNotice(interaction, 'VOICE CHECK FAILED', sameVc.reason);
      return;
    }

    const pos = interaction.options.getInteger('position', true);
    if (pos < 1 || pos > ctx.player.queue.length) {
      await replyEphemeralNotice(
        interaction,
        'INVALID POSITION',
        `Queue currently has \`${ctx.player.queue.length}\` track(s). Pick between \`1\` and \`${Math.max(1, ctx.player.queue.length)}\`.`,
      );
      return;
    }

    await interaction.deferReply();
    const target = await ctx.player.jumpTo(pos);
    if (!target) {
      await interaction.editReply(
        buildMusicNoticeCard({
          title: 'JUMP FAILED',
          description: `Could not load stream for queue position #${pos}.`,
          color: INDRA_COLORS.GOLD,
        }),
      );
      return;
    }

    await interaction.editReply(
      buildMusicNoticeCard({
        title: `JUMPED TO #${pos}`,
        description: `🎯 Now playing **${truncateText(target.title, 90)}** (\`${target.getFormattedDuration()}\`).`,
        color: INDRA_COLORS.GREEN,
        thumbnailUrl: target.thumbnail,
      }),
    );
  },
};

export const removeCommand: BotCommand = {
  category: 'music',
  cooldownSeconds: 1,
  data: new SlashCommandBuilder()
    .setName('remove')
    .setDescription('Remove a track from the upcoming queue by its position.')
    .addIntegerOption((opt) =>
      opt.setName('position').setDescription('Queue number to remove (starts at 1)').setMinValue(1).setRequired(true),
    ),
  async execute(interaction, client) {
    const ctx = await requireGuildAndPlayer(interaction, client);
    if (!ctx) return;

    const sameVc = await ensureSameVoiceForControl(interaction, ctx.player);
    if (!sameVc.ok) {
      await replyEphemeralNotice(interaction, 'VOICE CHECK FAILED', sameVc.reason);
      return;
    }

    const pos = interaction.options.getInteger('position', true);
    const removed = ctx.player.removeTrack(pos);
    if (!removed) {
      await replyEphemeralNotice(
        interaction,
        'NOT FOUND',
        `No track exists at queue position #${pos}.`,
      );
      return;
    }

    await interaction.reply(
      buildMusicNoticeCard({
        title: 'REMOVED FROM QUEUE',
        description: `🗑️ Removed **#${pos} — ${truncateText(removed.title, 90)}** from queue.`,
        color: INDRA_COLORS.RED,
      }),
    );
    void syncNowPlayingMessage(client, ctx.player, 'edit-or-send').catch(() => undefined);
  },
};

export const clearQueueCommand: BotCommand = {
  category: 'music',
  cooldownSeconds: 2,
  data: new SlashCommandBuilder()
    .setName('clearqueue')
    .setDescription('Remove all upcoming tracks from the queue while keeping the current song.'),
  async execute(interaction, client) {
    const ctx = await requireGuildAndPlayer(interaction, client);
    if (!ctx) return;

    const sameVc = await ensureSameVoiceForControl(interaction, ctx.player);
    if (!sameVc.ok) {
      await replyEphemeralNotice(interaction, 'VOICE CHECK FAILED', sameVc.reason);
      return;
    }

    const cleared = ctx.player.clearQueue();
    await interaction.reply(
      buildMusicNoticeCard({
        title: 'QUEUE CLEARED',
        description: `🧹 Cleared **${cleared}** upcoming track(s) from the queue.`,
        color: INDRA_COLORS.RED,
      }),
    );
    void syncNowPlayingMessage(client, ctx.player, 'edit-or-send').catch(() => undefined);
  },
};

export const volumeCommand: BotCommand = {
  category: 'music',
  cooldownSeconds: 1,
  data: new SlashCommandBuilder()
    .setName('volume')
    .setDescription(`Adjust player volume (${MIN_VOLUME_PERCENT}% to ${MAX_VOLUME_PERCENT}%, saved per server).`)
    .addIntegerOption((opt) =>
      opt
        .setName('level')
        .setDescription(`Volume percentage (${MIN_VOLUME_PERCENT}-${MAX_VOLUME_PERCENT}, default ${DEFAULT_VOLUME_PERCENT})`)
        .setMinValue(MIN_VOLUME_PERCENT)
        .setMaxValue(MAX_VOLUME_PERCENT)
        .setRequired(true),
    ),
  async execute(interaction, client) {
    const ctx = await requireGuildAndPlayer(interaction, client);
    if (!ctx) return;

    const sameVc = await ensureSameVoiceForControl(interaction, ctx.player);
    if (!sameVc.ok) {
      await replyEphemeralNotice(interaction, 'VOICE CHECK FAILED', sameVc.reason);
      return;
    }

    const level = interaction.options.getInteger('level', true);
    const applied = ctx.player.setVolume(level);

    await interaction.reply(
      buildMusicNoticeCard({
        title: 'VOLUME UPDATED',
        description: `🔊 Volume set to **${applied}%** (saved for **${truncateText(ctx.guild.name, 50)}**).`,
        color: INDRA_COLORS.GREEN,
      }),
    );
    void syncNowPlayingMessage(client, ctx.player, 'edit-or-send').catch(() => undefined);
  },
};

export const loopCommand: BotCommand = {
  category: 'music',
  cooldownSeconds: 1,
  data: new SlashCommandBuilder()
    .setName('loop')
    .setDescription('Set repeat mode for playback (Off, Track, or Queue).')
    .addStringOption((opt) =>
      opt
        .setName('mode')
        .setDescription('Loop mode')
        .setRequired(true)
        .addChoices(
          { name: '➡️ Off', value: 'off' },
          { name: '🔂 Track (Repeat Current Song)', value: 'track' },
          { name: '🔁 Queue (Repeat All)', value: 'queue' },
        ),
    ),
  async execute(interaction, client) {
    const ctx = await requireGuildAndPlayer(interaction, client);
    if (!ctx) return;

    const sameVc = await ensureSameVoiceForControl(interaction, ctx.player);
    if (!sameVc.ok) {
      await replyEphemeralNotice(interaction, 'VOICE CHECK FAILED', sameVc.reason);
      return;
    }

    const mode = interaction.options.getString('mode', true) as LoopMode;
    ctx.player.setLoopMode(mode);

    const desc =
      mode === 'track'
        ? '🔂 Loop set to **TRACK** — repeating the current song.'
        : mode === 'queue'
          ? '🔁 Loop set to **QUEUE** — repeating all played songs.'
          : '➡️ Loop turned **OFF**.';

    await interaction.reply(
      buildMusicNoticeCard({
        title: 'LOOP MODE UPDATED',
        description: desc,
        color: INDRA_COLORS.CYAN,
      }),
    );
    void syncNowPlayingMessage(client, ctx.player, 'edit-or-send').catch(() => undefined);
  },
};

export const shuffleCommand: BotCommand = {
  category: 'music',
  cooldownSeconds: 1,
  data: new SlashCommandBuilder()
    .setName('shuffle')
    .setDescription('Shuffle all upcoming tracks in the queue randomly.'),
  async execute(interaction, client) {
    const ctx = await requireGuildAndPlayer(interaction, client);
    if (!ctx) return;

    const sameVc = await ensureSameVoiceForControl(interaction, ctx.player);
    if (!sameVc.ok) {
      await replyEphemeralNotice(interaction, 'VOICE CHECK FAILED', sameVc.reason);
      return;
    }
    if (ctx.player.queue.length < 2) {
      await replyEphemeralNotice(
        interaction,
        'QUEUE TOO SHORT',
        'Add at least 2 tracks to the upcoming queue before shuffling.',
      );
      return;
    }

    const count = ctx.player.shuffleQueue();
    await interaction.reply(
      buildMusicNoticeCard({
        title: 'QUEUE SHUFFLED',
        description: `🔀 Randomly shuffled **${count}** upcoming track(s).`,
        color: INDRA_COLORS.GREEN,
      }),
    );
    void syncNowPlayingMessage(client, ctx.player, 'edit-or-send').catch(() => undefined);
  },
};

export const twentyFourSevenCommand: BotCommand = {
  category: 'music',
  cooldownSeconds: 2,
  data: new SlashCommandBuilder()
    .setName('247')
    .setDescription('Toggle 24/7 mode (keep SANU anchored in voice with no idle timeout).')
    .addBooleanOption((opt) =>
      opt.setName('enabled').setDescription('Explicitly enable or disable 24/7 mode').setRequired(false),
    ),
  async execute(interaction, client) {
    const ctx = await requireGuildAndPlayer(interaction, client);
    if (!ctx) return;

    const explicit = interaction.options.getBoolean('enabled');
    const state = ctx.player.toggle247(explicit ?? undefined);

    await interaction.reply(
      buildMusicNoticeCard({
        title: `24/7 VOICE ${state ? 'ENABLED' : 'DISABLED'}`,
        description: state
          ? '🎧 **24/7 Mode is ON** — SANU will stay connected in voice even when the queue ends or everyone leaves.'
          : '⏱️ **24/7 Mode is OFF** — SANU will disconnect automatically after inactivity.',
        color: state ? INDRA_COLORS.GREEN : INDRA_COLORS.NEUTRAL,
      }),
    );
    void syncNowPlayingMessage(client, ctx.player, 'edit-or-send').catch(() => undefined);
  },
};

export const autoplayCommand: BotCommand = {
  category: 'music',
  cooldownSeconds: 2,
  data: new SlashCommandBuilder()
    .setName('autoplay')
    .setDescription('Toggle endless autoplay mode (auto-queue similar songs when queue finishes).')
    .addBooleanOption((opt) =>
      opt.setName('enabled').setDescription('Explicitly enable or disable Autoplay').setRequired(false),
    ),
  async execute(interaction, client) {
    const ctx = await requireGuildAndPlayer(interaction, client);
    if (!ctx) return;

    const explicit = interaction.options.getBoolean('enabled');
    const state = ctx.player.toggleAutoplay(explicit ?? undefined);

    await interaction.reply(
      buildMusicNoticeCard({
        title: `AUTOPLAY ${state ? 'ENABLED' : 'DISABLED'}`,
        description: state
          ? '♾️ **Autoplay is ON** — SANU will automatically queue similar songs when the queue runs out.'
          : '⏹️ **Autoplay is OFF** — playback stops once the queue completes.',
        color: state ? INDRA_COLORS.GREEN : INDRA_COLORS.NEUTRAL,
      }),
    );
    void syncNowPlayingMessage(client, ctx.player, 'edit-or-send').catch(() => undefined);
  },
};

export const lyricsCommand: BotCommand = {
  category: 'music',
  cooldownSeconds: 3,
  data: new SlashCommandBuilder()
    .setName('lyrics')
    .setDescription('Fetch synchronized lyrics for the current track or any custom query.')
    .addStringOption((opt) =>
      opt.setName('query').setDescription('Optional "Artist - Song" or song title').setRequired(false),
    ),
  async execute(interaction, client) {
    const ctx = await requireGuildAndPlayer(interaction, client);
    if (!ctx) return;

    const explicitQuery = interaction.options.getString('query')?.trim() ?? '';
    let searchArtist = '';
    let searchSong = '';

    if (explicitQuery) {
      if (explicitQuery.includes(' - ')) {
        const [a, ...rest] = explicitQuery.split(' - ');
        searchArtist = a?.trim() ?? '';
        searchSong = rest.join(' - ').trim();
      } else {
        searchSong = explicitQuery;
      }
    } else if (ctx.player.current) {
      searchArtist = ctx.player.current.author === 'Unknown Artist' ? '' : ctx.player.current.author;
      searchSong = stripTitleNoise(ctx.player.current.title);
    } else {
      await replyEphemeralNotice(
        interaction,
        'NO SONG SPECIFIED',
        'Nothing is playing right now. Provide a query like `/lyrics The Weeknd - Blinding Lights`.',
      );
      return;
    }

    await interaction.deferReply();
    const lyrics = await fetchLyrics(searchArtist, searchSong);
    if (!lyrics) {
      await interaction.editReply(
        buildMusicNoticeCard({
          title: 'LYRICS NOT FOUND',
          description: `No lyrics found for **${truncateText(`${searchArtist ? `${searchArtist} - ` : ''}${searchSong}`, 100)}**.`,
          color: INDRA_COLORS.GOLD,
        }),
      );
      return;
    }

    await interaction.editReply(
      buildLyricsCard(searchSong, searchArtist || 'Unknown Artist', lyrics),
    );
  },
};

const COLOR_PRESET_CHOICES = [
  { name: '🟣 Purple Neon (Default #8b5cf6)', value: '#8b5cf6' },
  { name: '🎨 Auto-Match Album Cover', value: 'auto' },
  { name: '🔴 INDRA Crimson (#ef4444)', value: '#ef4444' },
  { name: '💎 Electric Cyan (#38bdf8)', value: '#38bdf8' },
  { name: '🟢 Emerald Neon (#22c55e)', value: '#22c55e' },
  { name: '🟡 Amber Gold (#f59e0b)', value: '#f59e0b' },
  { name: '💖 Cyber Pink (#ec4899)', value: '#ec4899' },
] as const;

function makePreviewFallbackPlayer(
  sourcePlayer: import('../../services/musicService.js').GuildMusicPlayer,
  guildName: string,
  requesterTag: string,
): import('../../services/musicService.js').GuildMusicPlayer {
  if (sourcePlayer.current) {
    return sourcePlayer;
  }
  const clone = Object.create(Object.getPrototypeOf(sourcePlayer)) as typeof sourcePlayer;
  Object.assign(clone, sourcePlayer);
  clone.current = new MusicTrack({
    title: 'Kaalpanik / Maayajastai',
    url: 'https://www.youtube.com/watch?v=60ItHLz5WEA',
    streamUrl: '',
    duration: 273,
    thumbnail: 'https://i.ytimg.com/vi/60ItHLz5WEA/hqdefault.jpg',
    author: 'Bartika Eam Rai',
    requesterId: 'preview',
    requesterTag,
    httpHeaders: null,
  });
  clone.current.resetPlaybackTiming(64);
  void guildName;
  return clone;
}

export const musicThemeCommand: BotCommand = {
  category: 'music',
  cooldownSeconds: 3,
  data: new SlashCommandBuilder()
    .setName('music-theme')
    .setDescription('Customize Now Playing background photo, neon glow, vinyl spin & channel lock (Admin).')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addSubcommand((sub) =>
      sub
        .setName('background')
        .setDescription('Upload a wallpaper image or set a background URL for Now Playing cards.')
        .addAttachmentOption((opt) =>
          opt.setName('image_file').setDescription('Upload custom PNG/JPG/WEBP/GIF wallpaper').setRequired(false),
        )
        .addStringOption((opt) =>
          opt.setName('image_url').setDescription('Or paste a direct HTTPS image URL').setRequired(false),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('color')
        .setDescription('Set card glow / equalizer color preset or custom hex (#RRGGBB).')
        .addStringOption((opt) =>
          opt
            .setName('accent')
            .setDescription('Choose preset, "auto" (match album art), or hex like #8b5cf6')
            .setRequired(true)
            .setAutocomplete(true),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('style')
        .setDescription('Choose lightweight custom GIF/banner mode (Zero CPU) or generated vinyl card.')
        .addStringOption((opt) =>
          opt
            .setName('mode')
            .setDescription('Player card rendering mode')
            .setRequired(true)
            .addChoices(
              { name: '⚡ Zero-CPU Banner / Uploaded GIF (Default)', value: 'native' },
              { name: '🖼️ Static Vinyl Glass Card (PNG)', value: 'canvas_png' },
              { name: '💿 Animated Spinning Vinyl Card (Heavy GIF)', value: 'canvas_gif' },
            ),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('channel-lock')
        .setDescription('Restrict music commands strictly to #🎵ᴍᴜꜱɪᴄ-ᴄᴏᴍᴍᴀɴᴅꜱ or allow anywhere.')
        .addBooleanOption((opt) =>
          opt.setName('enabled').setDescription('True = require #music-commands, False = allow any channel').setRequired(true),
        ),
    )
    .addSubcommand((sub) =>
      sub.setName('preview').setDescription('Render a live preview of your current Now Playing card theme.'),
    )
    .addSubcommand((sub) =>
      sub.setName('reset').setDescription('Restore default dark glow theme, #8b5cf6 accent & animated vinyl.'),
    ),

  async autocomplete(interaction) {
    const query = String(interaction.options.getFocused(true).value ?? '').trim().toLowerCase();
    const choices = COLOR_PRESET_CHOICES.filter(
      (c) => !query || c.name.toLowerCase().includes(query) || c.value.includes(query),
    ).slice(0, 25);
    await interaction.respond([...choices]);
  },

  async execute(interaction, client) {
    const ctx = await ensureAdminCommand(interaction, client, {
      requireDb: false,
      deferEphemeral: true,
    });
    if (!ctx || !client.musicService) return;

    const player = await client.musicService.getOrCreatePlayer(ctx.guild.id);
    const sub = interaction.options.getSubcommand(true);

    if (sub === 'background') {
      const file = interaction.options.getAttachment('image_file');
      const rawUrl = interaction.options.getString('image_url')?.trim() ?? '';

      if (!file && !rawUrl) {
        await interaction.editReply(
          buildMusicNoticeCard({
            title: 'UPLOAD OR PASTE BACKGROUND',
            description:
              'Attach an image (`image_file:`) or pass a direct HTTPS URL (`image_url:`).\nYou will also be able to upload this directly from the Phase 6 website dashboard!',
            color: INDRA_COLORS.GOLD,
          }),
        );
        return;
      }

      let nextBgUrl: string;
      if (file) {
        if (!isSupportedMediaAttachment(file)) {
          await interaction.editReply(
            buildMusicNoticeCard({
              title: 'UNSUPPORTED FILE',
              description: 'Please upload a `.png`, `.jpg`, `.jpeg`, `.webp`, or `.gif` image.',
              color: INDRA_COLORS.RED,
            }),
          );
          return;
        }
        const prevLocal = player.cardBackgroundUrl;
        const saved = await savePersistentMediaFile(ctx.guild.id, 'music-bg', file);
        if (prevLocal && prevLocal !== saved.attachmentUrl) {
          await deletePersistentMediaFile(prevLocal);
        }
        nextBgUrl = saved.attachmentUrl;
      } else {
        if (!isValidHttpUrl(rawUrl)) {
          await interaction.editReply(
            buildMusicNoticeCard({
              title: 'INVALID IMAGE URL',
              description: 'Please provide a valid `http://` or `https://` image URL.',
              color: INDRA_COLORS.RED,
            }),
          );
          return;
        }
        if (player.cardBackgroundUrl?.startsWith('attachment://')) {
          await deletePersistentMediaFile(player.cardBackgroundUrl);
        }
        nextBgUrl = rawUrl;
      }

      player.setCardTheme({ backgroundUrl: nextBgUrl });
      clearRenderedCardCache();
      if (player.current) {
        await syncNowPlayingMessage(client, player, 'edit-or-send');
      }

      const previewTarget = makePreviewFallbackPlayer(player, ctx.guild.name, interaction.user.username);
      const rendered = await buildRenderedNowPlayingPayload(previewTarget, ctx.guild.name, {
        replaceAttachments: true,
      });
      await interaction.editReply(rendered as unknown as Record<string, unknown>);
      return;
    }

    if (sub === 'color') {
      const rawAccent = interaction.options.getString('accent', true);
      const normalized = normalizeHexColor(rawAccent, '');
      if (!normalized) {
        await interaction.editReply(
          buildMusicNoticeCard({
            title: 'INVALID ACCENT COLOR',
            description: 'Use `auto` or a 6-digit hex code like `#8b5cf6`, `#ef4444`, `#38bdf8`.',
            color: INDRA_COLORS.RED,
          }),
        );
        return;
      }

      player.setCardTheme({ accentColor: normalized });
      clearRenderedCardCache();
      if (player.current) {
        await syncNowPlayingMessage(client, player, 'edit-or-send');
      }

      const previewTarget = makePreviewFallbackPlayer(player, ctx.guild.name, interaction.user.username);
      const rendered = await buildRenderedNowPlayingPayload(previewTarget, ctx.guild.name, {
        replaceAttachments: true,
      });
      await interaction.editReply(rendered as unknown as Record<string, unknown>);
      return;
    }

    if (sub === 'style') {
      const mode = interaction.options.getString('mode', true) as MusicCardStyle;
      player.setCardTheme({ cardStyle: mode, animated: mode === 'canvas_gif' });
      clearRenderedCardCache();
      if (player.current) {
        await syncNowPlayingMessage(client, player, 'edit-or-send');
      }
      const desc =
        mode === 'native'
          ? '⚡ **Zero-CPU Mode active!** Uploaded `.gif` banners or photos play natively at full quality with zero server GIF-generation load.'
          : mode === 'canvas_png'
            ? '🖼️ **Static Glass Card (PNG)** enabled — renders crisp single-frame artwork cleanly.'
            : '💿 **Spinning Vinyl (GIF)** enabled — generates animated spinning vinyl cards.';
      await interaction.editReply(
        buildMusicNoticeCard({
          title: 'PLAYER CARD STYLE UPDATED',
          description: desc,
          color: INDRA_COLORS.GREEN,
        }),
      );
      return;
    }

    if (sub === 'channel-lock') {
      const enabled = interaction.options.getBoolean('enabled', true);
      player.setEnforceMusicChannel(enabled);
      await interaction.editReply(
        buildMusicNoticeCard({
          title: `MUSIC CHANNEL LOCK ${enabled ? 'ENABLED' : 'DISABLED'}`,
          description: enabled
            ? '🔒 Users must run music commands inside your dedicated `#🎵ᴍᴜꜱɪᴄ-ᴄᴏᴍᴍᴀɴᴅꜱ` channel.'
            : '🔓 Music commands can now be run from any text channel (player cards still stay organized).',
          color: enabled ? INDRA_COLORS.GREEN : INDRA_COLORS.GOLD,
        }),
      );
      return;
    }

    if (sub === 'preview') {
      const previewTarget = makePreviewFallbackPlayer(player, ctx.guild.name, interaction.user.username);
      const rendered = await buildRenderedNowPlayingPayload(previewTarget, ctx.guild.name, {
        replaceAttachments: true,
      });
      await interaction.editReply(rendered as unknown as Record<string, unknown>);
      return;
    }

    if (sub === 'reset') {
      if (player.cardBackgroundUrl?.startsWith('attachment://')) {
        await deletePersistentMediaFile(player.cardBackgroundUrl);
      }
      player.setCardTheme({
        backgroundUrl: null,
        accentColor: DEFAULT_CARD_ACCENT_HEX,
        animated: false,
        cardStyle: 'native',
      });
      player.setEnforceMusicChannel(true);
      clearRenderedCardCache();
      if (player.current) {
        await syncNowPlayingMessage(client, player, 'edit-or-send');
      }
      await interaction.editReply(
        buildMusicNoticeCard({
          title: 'MUSIC THEME RESET',
          description:
            'Restored lightweight Zero-CPU mode, `#8b5cf6` glow accent, cleared uploaded wallpaper, and kept dedicated channel lock enabled.',
          color: INDRA_COLORS.BLURPLE,
        }),
      );
    }
  },
};

export const musicCommands: readonly BotCommand[] = [
  playCommand,
  randomCommand,
  searchCommand,
  previewCommand,
  joinCommand,
  unmuteCommand,
  pauseCommand,
  resumeCommand,
  skipCommand,
  previousCommand,
  stopCommand,
  leaveCommand,
  queueCommand,
  nowPlayingCommand,
  filterCommand,
  seekCommand,
  jumpCommand,
  removeCommand,
  clearQueueCommand,
  volumeCommand,
  loopCommand,
  shuffleCommand,
  twentyFourSevenCommand,
  autoplayCommand,
  lyricsCommand,
  musicThemeCommand,
];
