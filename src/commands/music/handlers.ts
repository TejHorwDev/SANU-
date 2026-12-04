import { randomBytes } from 'node:crypto';
import {
  ChannelType,
  MessageFlags,
  PermissionsBitField,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type GuildMember,
  type StringSelectMenuInteraction,
  type TextBasedChannel,
  type VoiceBasedChannel,
} from 'discord.js';
import {
  AUDIO_FILTERS,
  extractTrackInfo,
  extractTracksInfo,
  fetchLyrics,
  formatDurationSeconds,
  resolveRandomQuery,
  searchYouTubeSongs,
  type FilterKey,
} from '../../services/musicSearch.js';
import {
  GuildMusicPlayer,
  MusicService,
  MusicTrack,
  isValidFilterKey,
} from '../../services/musicService.js';
import type { BotClient } from '../../types/bot.js';
import { TtlCache } from '../../utils/cache.js';
import { INDRA_COLORS } from '../../utils/cardBuilder.js';
import {
  dismissPendingPickerInteraction,
  trackPendingPickerInteraction,
} from '../../utils/ephemeralCleanup.js';
import { logger } from '../../utils/logger.js';
import {
  buildLyricsCard,
  buildMusicNoticeCard,
  buildQueueCard,
  buildRenderedNowPlayingPayload,
  buildSearchPreviewCard,
  formatQueuedTrackSummary,
  type SearchPreviewSession,
} from '../../utils/musicCards.js';
import { truncateText } from '../../utils/validation.js';
import { normalizeDiscordName } from '../../services/guildConfigService.js';
import { ensureDedicatedMusicChannel, resolveMusicCommandChannelId } from './channelManager.js';

const searchPreviewSessions = new TtlCache<string, SearchPreviewSession>(150_000);
const suppressNextHookGuilds = new Set<string>();

export function suppressNextUiHook(guildId: string): void {
  suppressNextHookGuilds.add(guildId);
}

export function clearSuppressedUiHook(guildId: string): void {
  suppressNextHookGuilds.delete(guildId);
}

/**
 * Parse human timestamps like "90", "90s", "1:30", or "1:02:05" into integer seconds.
 */
export function parseSeekSeconds(raw: string): number | null {
  const cleaned = raw.trim().toLowerCase().replace(/s$/i, '');
  if (!cleaned) return null;

  if (/^\d+$/.test(cleaned)) {
    const val = Number.parseInt(cleaned, 10);
    return Number.isFinite(val) && val >= 0 ? val : null;
  }

  const parts = cleaned.split(':');
  if (parts.length < 2 || parts.length > 3) return null;
  if (!parts.every((part) => /^\d+$/.test(part))) return null;

  const nums = parts.map((p) => Number.parseInt(p, 10));
  if (nums.length === 2) {
    const [mins, secs] = nums as [number, number];
    if (secs >= 60) return null;
    return mins * 60 + secs;
  }

  const [hours, mins, secs] = nums as [number, number, number];
  if (mins >= 60 || secs >= 60) return null;
  return hours * 3600 + mins * 60 + secs;
}

async function resolveInvokerMember(
  interaction: ChatInputCommandInteraction | ButtonInteraction | StringSelectMenuInteraction,
): Promise<GuildMember | null> {
  if (!interaction.guild) return null;
  const cached = interaction.member;
  if (cached && 'voice' in cached && cached.voice) {
    return cached;
  }
  return interaction.guild.members.fetch(interaction.user.id).catch(() => null);
}

function getHumanMemberCount(channel: VoiceBasedChannel): number {
  return channel.members.filter((m) => !m.user.bot).size;
}

async function ensureBotCanJoinVoice(
  channel: VoiceBasedChannel,
): Promise<string | null> {
  const me = channel.guild.members.me ?? (await channel.guild.members.fetchMe().catch(() => null));
  if (!me) {
    return 'Unable to verify bot voice permissions in this server.';
  }
  const perms = channel.permissionsFor(me);
  if (!perms) {
    return `Cannot inspect permissions for <#${channel.id}>.`;
  }
  if (!perms.has(PermissionsBitField.Flags.ViewChannel) || !perms.has(PermissionsBitField.Flags.Connect)) {
    return `I do not have **View Channel** or **Connect** permission in <#${channel.id}>.`;
  }
  if (!perms.has(PermissionsBitField.Flags.Speak)) {
    return `I do not have **Speak** permission in <#${channel.id}>.`;
  }
  return null;
}

export async function validateVoiceForPlayback(
  interaction: ChatInputCommandInteraction | ButtonInteraction | StringSelectMenuInteraction,
  player: GuildMusicPlayer,
): Promise<{ readonly ok: true; readonly channel: VoiceBasedChannel } | { readonly ok: false; readonly reason: string }> {
  if (!interaction.guild) {
    return { ok: false, reason: 'Music commands can only be used inside a server.' };
  }
  const member = await resolveInvokerMember(interaction);
  const memberVc = member?.voice?.channel ?? null;
  if (!memberVc) {
    return { ok: false, reason: 'Please join a voice channel first!' };
  }

  const currentVcId = player.activeVoiceChannelId;
  if (player.isConnected && currentVcId && currentVcId !== memberVc.id) {
    const currentVc = interaction.guild.channels.cache.get(currentVcId);
    const hasHumans =
      currentVc && currentVc.isVoiceBased() ? getHumanMemberCount(currentVc) > 0 : false;
    if (hasHumans && (player.isPlaying || player.isPaused || player.queue.length > 0)) {
      return {
        ok: false,
        reason: `I am currently playing music in <#${currentVcId}>. Please join that voice channel to queue or control tracks!`,
      };
    }
  }

  const permError = await ensureBotCanJoinVoice(memberVc);
  if (permError) {
    return { ok: false, reason: permError };
  }

  return { ok: true, channel: memberVc };
}

export async function connectVoiceChannelForPlayback(
  interaction: ChatInputCommandInteraction | ButtonInteraction | StringSelectMenuInteraction,
  player: GuildMusicPlayer,
  memberVc: VoiceBasedChannel,
): Promise<{ readonly ok: true; readonly channel: VoiceBasedChannel } | { readonly ok: false; readonly reason: string }> {
  try {
    if (!player.isConnected || player.activeVoiceChannelId !== memberVc.id) {
      await player.connectToVoice(memberVc);
      if (memberVc.type === ChannelType.GuildStageVoice) {
        await interaction.guild?.members.me?.voice.setSuppressed(false).catch(() => undefined);
      }
    }
    player.textChannelId = player.textChannelId ?? interaction.channelId;
    return { ok: true, channel: memberVc };
  } catch (err) {
    return {
      ok: false,
      reason: err instanceof Error ? err.message : 'Unable to connect to voice channel.',
    };
  }
}

export async function ensureVoiceForPlayback(
  interaction: ChatInputCommandInteraction | ButtonInteraction | StringSelectMenuInteraction,
  player: GuildMusicPlayer,
): Promise<{ readonly ok: true; readonly channel: VoiceBasedChannel } | { readonly ok: false; readonly reason: string }> {
  const check = await validateVoiceForPlayback(interaction, player);
  if (!check.ok) return check;
  return connectVoiceChannelForPlayback(interaction, player, check.channel);
}

export async function ensureMusicChannelAccess(
  interaction: ChatInputCommandInteraction,
  client: BotClient,
  player: GuildMusicPlayer,
): Promise<boolean> {
  if (!interaction.guild) return false;

  // Ultra-fast cached path: avoid DB/REST calls before deferReply when dedicated channel is already known.
  let dedicatedChannelId: string | null = null;
  if (player.textChannelId) {
    const cachedCh = interaction.guild.channels.cache.get(player.textChannelId);
    if (cachedCh && cachedCh.isTextBased() && normalizeDiscordName(cachedCh.name) !== 'public chat') {
      dedicatedChannelId = cachedCh.id;
    }
  }

  if (!dedicatedChannelId) {
    const ensured = await ensureDedicatedMusicChannel(interaction.guild, client).catch(() => null);
    dedicatedChannelId =
      ensured?.channelId ?? (await resolveMusicCommandChannelId(interaction.guild, client));
    if (dedicatedChannelId) {
      player.textChannelId = dedicatedChannelId;
    } else if (!player.textChannelId) {
      player.textChannelId = interaction.channelId;
    }
  }

  if (
    dedicatedChannelId &&
    player.enforceMusicChannel &&
    interaction.channelId !== dedicatedChannelId
  ) {
    await interaction.reply({
      ...buildMusicNoticeCard({
        title: 'USE MUSIC CHANNEL',
        subtitle: 'Organized Music Center',
        description: `To keep chats clean, run music commands inside <#${dedicatedChannelId}>!`,
        color: INDRA_COLORS.BLURPLE,
        footer: `${interaction.guild.name} • Dedicated Music Channel`,
      }),
      flags: [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral],
    });
    return false;
  }

  return true;
}

export async function ensureSameVoiceForControl(
  interaction: ChatInputCommandInteraction | ButtonInteraction | StringSelectMenuInteraction,
  player: GuildMusicPlayer,
): Promise<{ readonly ok: true } | { readonly ok: false; readonly reason: string }> {
  if (!interaction.guild) {
    return { ok: false, reason: 'Music controls can only be used inside a server.' };
  }
  const member = await resolveInvokerMember(interaction);
  const memberVc = member?.voice?.channel ?? null;
  if (!memberVc) {
    return { ok: false, reason: 'Join the voice channel first to control playback!' };
  }
  const activeVcId = player.activeVoiceChannelId;
  if (player.isConnected && activeVcId && memberVc.id !== activeVcId) {
    return { ok: false, reason: `Please join <#${activeVcId}> to use these player controls!` };
  }
  return { ok: true };
}

async function fetchSendableTextChannel(
  client: BotClient,
  channelId: string | null,
): Promise<(TextBasedChannel & { send: Function; messages: { fetch: Function } }) | null> {
  if (!channelId) return null;
  const cached = client.channels.cache.get(channelId);
  const ch = cached ?? (await client.channels.fetch(channelId).catch(() => null));
  if (!ch || !ch.isTextBased() || !('send' in ch)) {
    return null;
  }
  return ch as unknown as TextBasedChannel & { send: Function; messages: { fetch: Function } };
}

export async function syncNowPlayingMessage(
  client: BotClient,
  player: GuildMusicPlayer,
  mode: 'edit-or-send' | 'replace',
): Promise<void> {
  const channel = await fetchSendableTextChannel(client, player.textChannelId);
  if (!channel) return;

  const guild = client.guilds.cache.get(player.guildId);
  const payload = await buildRenderedNowPlayingPayload(player, guild?.name ?? 'SANU 𐙚', {
    replaceAttachments: mode === 'edit-or-send',
  });

  if (mode === 'edit-or-send' && player.nowPlayingMessageId) {
    try {
      const existingMsg = await channel.messages.fetch(player.nowPlayingMessageId);
      if (existingMsg && 'edit' in existingMsg) {
        await existingMsg.edit(payload as any);
        return;
      }
    } catch {
      // Fall through to sending fresh card if old message was deleted.
    }
  }

  if (mode === 'replace' && player.nowPlayingMessageId) {
    try {
      const oldMsg = await channel.messages.fetch(player.nowPlayingMessageId);
      if (oldMsg && 'delete' in oldMsg) {
        await oldMsg.delete();
      }
    } catch {
      // Ignore already deleted messages.
    }
    player.nowPlayingMessageId = null;
  }

  try {
    const sent = await channel.send(payload);
    if (sent && typeof sent === 'object' && 'id' in sent) {
      player.nowPlayingMessageId = String((sent as { id: string }).id);
    }
  } catch (error) {
    logger.warn('MusicUI', `Failed sending Now Playing card in guild ${player.guildId}`, error);
  }
}

export function attachMusicServiceHooks(client: BotClient, service: MusicService): void {
  service.setHooks({
    onTrackStart: async (player, _track, isRestart) => {
      if (suppressNextHookGuilds.has(player.guildId)) {
        suppressNextHookGuilds.delete(player.guildId);
        return;
      }
      await syncNowPlayingMessage(client, player, isRestart ? 'edit-or-send' : 'replace');
    },
    onQueueEnd: async (player) => {
      if (player.nowPlayingMessageId) {
        await syncNowPlayingMessage(client, player, 'edit-or-send');
      }
    },
    onAutoDisconnect: async (player, reason) => {
      if (player.nowPlayingMessageId) {
        await syncNowPlayingMessage(client, player, 'edit-or-send');
      }
      const channel = await fetchSendableTextChannel(client, player.textChannelId);
      if (!channel) return;
      const card = buildMusicNoticeCard({
        title: reason === 'empty' ? 'VOICE CHANNEL EMPTY' : 'INACTIVITY TIMEOUT',
        subtitle: reason === 'empty' ? 'Everyone left voice for 2 minutes' : 'No music played for 5 minutes',
        description:
          reason === 'empty'
            ? 'Disconnected to save resources after everyone left the voice channel.\nUse `/play` anytime to start again, or enable `/247` to stay anchored!'
            : 'Disconnected after 5 minutes of queue inactivity.\nEnable `/247` if you want me to stay connected permanently!',
        color: INDRA_COLORS.NEUTRAL,
        footer: 'SANU Music Engine • Smart Power Saving',
      });
      await channel.send(card).catch(() => undefined);
    },
    onTrackError: async (player, _track, message) => {
      const channel = await fetchSendableTextChannel(client, player.textChannelId);
      if (!channel) return;
      const card = buildMusicNoticeCard({
        title: 'STREAM SKIPPED',
        description: message,
        color: INDRA_COLORS.GOLD,
      });
      await channel.send(card).catch(() => undefined);
    },
  });
}

export async function runSearchPreviewFlow(
  interaction: ChatInputCommandInteraction,
  rawQuery: string,
): Promise<void> {
  if (!interaction.guild) {
    await interaction.reply({
      ...buildMusicNoticeCard({
        title: 'SERVER ONLY',
        description: 'Music search can only be used inside a Discord server.',
        color: INDRA_COLORS.RED,
      }),
      flags: [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral],
    });
    return;
  }

  await interaction.deferReply();

  const results = await searchYouTubeSongs(rawQuery, 10);
  if (results.length === 0) {
    await interaction.editReply(
      buildMusicNoticeCard({
        title: 'NO RESULTS FOUND',
        description: `Could not find any matching songs for **${truncateText(rawQuery, 100)}**.\nTry typing the artist and song name clearly.`,
        color: INDRA_COLORS.GOLD,
      }),
    );
    return;
  }

  const session: SearchPreviewSession = {
    id: randomBytes(6).toString('hex'),
    guildId: interaction.guild.id,
    userId: interaction.user.id,
    query: rawQuery,
    results,
    index: 0,
    createdAt: Date.now(),
  };
  searchPreviewSessions.set(session.id, session);

  await interaction.editReply(buildSearchPreviewCard(session));
}

export async function handlePlayQueryFlow(
  interaction: ChatInputCommandInteraction,
  client: BotClient,
  rawQuery: string,
): Promise<void> {
  if (!interaction.guild || !client.musicService) {
    await interaction.reply({
      ...buildMusicNoticeCard({
        title: 'MUSIC ENGINE UNAVAILABLE',
        description: 'Music playback service is unavailable right now.',
        color: INDRA_COLORS.RED,
      }),
      flags: [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral],
    });
    return;
  }

  const trimmed = rawQuery.trim();
  const player = await client.musicService.getOrCreatePlayer(interaction.guild.id);
  const allowedChannel = await ensureMusicChannelAccess(interaction, client, player);
  if (!allowedChannel) {
    return;
  }

  if (trimmed.toLowerCase().startsWith('preview:')) {
    const previewQuery = trimmed.slice('preview:'.length).trim();
    if (!previewQuery) {
      await interaction.reply({
        ...buildMusicNoticeCard({
          title: 'EMPTY PREVIEW QUERY',
          description: 'Please enter a song name after `preview:` (or use `/search`).',
          color: INDRA_COLORS.GOLD,
        }),
        flags: [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral],
      });
      return;
    }
    await runSearchPreviewFlow(interaction, previewQuery);
    return;
  }

  await interaction.deferReply();

  const voiceValid = await validateVoiceForPlayback(interaction, player);
  if (!voiceValid.ok) {
    await interaction.editReply(
      buildMusicNoticeCard({
        title: 'VOICE CHANNEL REQUIRED',
        description: voiceValid.reason,
        color: INDRA_COLORS.GOLD,
      }),
    );
    return;
  }

  const randomInfo = resolveRandomQuery(trimmed);
  const effectiveQuery = randomInfo.query;

  // Connect voice & resolve track metadata in parallel for sub-second startup!
  const [voiceConnRes, extracted] = await Promise.all([
    connectVoiceChannelForPlayback(interaction, player, voiceValid.channel),
    extractTracksInfo(effectiveQuery, 100),
  ]);

  if (!voiceConnRes.ok) {
    await interaction.editReply(
      buildMusicNoticeCard({
        title: 'VOICE CONNECTION FAILED',
        description: voiceConnRes.reason,
        color: INDRA_COLORS.RED,
      }),
    );
    return;
  }
  if (extracted.tracks.length === 0) {
    await interaction.editReply(
      buildMusicNoticeCard({
        title: 'TRACK NOT FOUND',
        description: `Could not find or load audio for **${truncateText(trimmed, 120)}**.\nTry choosing a song from autocomplete or pasting a direct YouTube / Spotify / SoundCloud link.`,
        color: INDRA_COLORS.GOLD,
      }),
    );
    return;
  }

  const requester = {
    id: interaction.user.id,
    tag: interaction.user.username,
  };
  const tracks = extracted.tracks.map((info) => MusicTrack.fromExtracted(info, requester));
  const wasIdle = !player.current && player.queue.length === 0;

  if (wasIdle) {
    suppressNextHookGuilds.add(player.guildId);
  }

  let result: { startedNow: MusicTrack | null; queuedCount: number };
  try {
    result = await player.addAndPlay(tracks);
  } finally {
    if (wasIdle) {
      suppressNextHookGuilds.delete(player.guildId);
    }
  }

  const guildName = interaction.guild.name;

  if (extracted.playlistTitle && tracks.length > 1) {
    await interaction.editReply(
      buildMusicNoticeCard({
        title: 'PLAYLIST ADDED TO QUEUE',
        subtitle: `${tracks.length} Track(s) • ${truncateText(extracted.playlistTitle, 80)}`,
        description: [
          `📜 Enqueued **${tracks.length}** tracks from **${truncateText(extracted.playlistTitle, 100)}**.`,
          result.startedNow
            ? `▶️ Started streaming: **${truncateText(result.startedNow.title, 90)}** (\`${result.startedNow.getFormattedDuration()}\`)`
            : `📍 Queue total: **${player.queue.length}** upcoming tracks.`,
        ].join('\n'),
        color: INDRA_COLORS.RED,
        thumbnailUrl: (result.startedNow ?? tracks[0])?.thumbnail ?? null,
        footer: `${guildName} • Requested by ${requester.tag}`,
      }),
    );
    if (result.startedNow) {
      await syncNowPlayingMessage(client, player, 'replace');
    }
    return;
  }

  const primary = tracks[0]!;
  if (result.startedNow) {
    const renderedPayload = await buildRenderedNowPlayingPayload(player, guildName);
    const msg = await interaction.editReply(renderedPayload as any);
    if (msg && 'id' in msg) {
      if (player.nowPlayingMessageId && player.nowPlayingMessageId !== msg.id) {
        const ch = await fetchSendableTextChannel(client, player.textChannelId);
        await ch?.messages.fetch(player.nowPlayingMessageId).then((m: any) => m?.delete?.()).catch(() => undefined);
      }
      player.nowPlayingMessageId = msg.id;
    }
    return;
  }

  const queuePos = player.queue.length;
  await interaction.editReply(
    buildMusicNoticeCard({
      title: randomInfo.isRandom ? `ADDED TO QUEUE (${randomInfo.label.toUpperCase()})` : 'ADDED TO QUEUE',
      subtitle: `Position #${queuePos} • ${primary.getFormattedDuration()}`,
      description: formatQueuedTrackSummary(primary, queuePos),
      color: INDRA_COLORS.GREEN,
      thumbnailUrl: primary.thumbnail,
      footer: `${guildName} • ${player.queue.length} track(s) waiting in queue`,
    }),
  );
}

export async function handleMusicButton(
  interaction: ButtonInteraction,
  client: BotClient,
): Promise<void> {
  if (!interaction.guild || !client.musicService) {
    await interaction.reply({
      ...buildMusicNoticeCard({
        title: 'UNAVAILABLE',
        description: 'Music controls can only be used inside a server.',
        color: INDRA_COLORS.RED,
      }),
      flags: [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral],
    });
    return;
  }

  const parts = interaction.customId.split(':');
  const action = parts[1];
  const sessionId = parts[2];

  // Search preview carousel actions
  if (action === 'searchprev' || action === 'searchnext' || action === 'searchcancel' || action === 'searchplay') {
    const session = sessionId ? searchPreviewSessions.get(sessionId) : undefined;
    if (!session) {
      await interaction.reply({
        ...buildMusicNoticeCard({
          title: 'PREVIEW EXPIRED',
          description: 'This search preview expired. Run `/search` again to browse fresh tracks.',
          color: INDRA_COLORS.GOLD,
        }),
        flags: [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral],
      });
      return;
    }
    if (session.userId !== interaction.user.id) {
      await interaction.reply({
        ...buildMusicNoticeCard({
          title: 'NOT YOUR PREVIEW',
          description: `Only <@${session.userId}> can control this search preview. Run your own \`/search\`!`,
          color: INDRA_COLORS.GOLD,
        }),
        flags: [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral],
      });
      return;
    }

    if (action === 'searchprev') {
      session.index = (session.index - 1 + session.results.length) % session.results.length;
      searchPreviewSessions.set(session.id, session);
      await interaction.update(buildSearchPreviewCard(session));
      return;
    }

    if (action === 'searchnext') {
      session.index = (session.index + 1) % session.results.length;
      searchPreviewSessions.set(session.id, session);
      await interaction.update(buildSearchPreviewCard(session));
      return;
    }

    if (action === 'searchcancel') {
      searchPreviewSessions.delete(session.id);
      dismissPendingPickerInteraction(interaction.message.id);
      await interaction.update(
        buildMusicNoticeCard({
          title: 'SEARCH CANCELLED',
          description: `Cancelled preview search for **${truncateText(session.query, 80)}**.`,
          color: INDRA_COLORS.NEUTRAL,
        }),
      );
      return;
    }

    // searchplay
    await interaction.deferUpdate();
    const chosen = session.results[session.index];
    if (!chosen) return;

    const player = await client.musicService.getOrCreatePlayer(interaction.guild.id);
    const voiceCheck = await ensureVoiceForPlayback(interaction, player);
    if (!voiceCheck.ok) {
      await interaction.followUp({
        ...buildMusicNoticeCard({
          title: 'VOICE CHANNEL REQUIRED',
          description: voiceCheck.reason,
          color: INDRA_COLORS.GOLD,
        }),
        flags: [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral],
      });
      return;
    }

    const info = await extractTrackInfo(chosen.url);
    if (!info) {
      await interaction.followUp({
        ...buildMusicNoticeCard({
          title: 'EXTRACTION FAILED',
          description: `Could not load audio stream for **${truncateText(chosen.title, 90)}**. Please try another result.`,
          color: INDRA_COLORS.RED,
        }),
        flags: [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral],
      });
      return;
    }

    const track = MusicTrack.fromExtracted(info, {
      id: interaction.user.id,
      tag: interaction.user.username,
    });
    const result = await player.addAndPlay([track]);
    searchPreviewSessions.delete(session.id);

    await interaction.editReply(
      buildMusicNoticeCard({
        title: result.startedNow ? 'NOW PLAYING SELECTED TRACK' : 'ADDED TO QUEUE',
        subtitle: `${chosen.duration} • Selected from Preview #${session.index + 1}`,
        description: result.startedNow
          ? `▶️ Now streaming **[${truncateText(track.title, 90)}](${track.url})** by ${truncateText(track.author, 70)}.`
          : formatQueuedTrackSummary(track, player.queue.length),
        color: INDRA_COLORS.GREEN,
        thumbnailUrl: track.thumbnail,
        footer: `${interaction.guild.name} • Requested by ${interaction.user.username}`,
      }),
    );
    return;
  }

  const player = await client.musicService.getOrCreatePlayer(interaction.guild.id);

  // Pagination on queue card
  if (action === 'qpage') {
    const requestedPage = Number.parseInt(parts[2] ?? '1', 10) || 1;
    await interaction.update(buildQueueCard(player, interaction.guild.name, requestedPage));
    return;
  }

  // View-only modal/ephemeral info buttons (queue, lyrics)
  if (action === 'queue') {
    await interaction.reply({
      ...buildQueueCard(player, interaction.guild.name, 1),
      flags: [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral],
    });
    return;
  }

  if (action === 'lyrics') {
    const track = player.current;
    if (!track) {
      await interaction.reply({
        ...buildMusicNoticeCard({
          title: 'NO ACTIVE SONG',
          description: 'Nothing is playing right now. Use `/lyrics <song>` to look up any song manually!',
          color: INDRA_COLORS.GOLD,
        }),
        flags: [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral],
      });
      return;
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const lyrics = await fetchLyrics(track.author === 'Unknown Artist' ? '' : track.author, track.title);
    if (!lyrics) {
      await interaction.editReply(
        buildMusicNoticeCard({
          title: 'LYRICS NOT FOUND',
          description: `No lyrics matched **${truncateText(track.title, 90)}**.\nTry \`/lyrics <song title>\` with a cleaner song name.`,
          color: INDRA_COLORS.GOLD,
        }),
      );
      return;
    }

    await interaction.editReply(buildLyricsCard(track.title, track.author, lyrics));
    return;
  }

  // Playback-mutating buttons require caller to be in the same voice channel
  const sameVc = await ensureSameVoiceForControl(interaction, player);
  if (!sameVc.ok) {
    await interaction.reply({
      ...buildMusicNoticeCard({
        title: 'VOICE CHECK FAILED',
        description: sameVc.reason,
        color: INDRA_COLORS.GOLD,
      }),
      flags: [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral],
    });
    return;
  }

  if (action === 'pause') {
    await interaction.deferUpdate();
    if (player.current) {
      if (player.isPaused) {
        await player.resume();
      } else {
        await player.pause();
      }
    }
    const payload = await buildRenderedNowPlayingPayload(player, interaction.guild.name, {
      replaceAttachments: true,
    });
    await interaction.editReply(payload as any);
    return;
  }

  if (action === 'skip') {
    await interaction.deferUpdate();
    suppressNextHookGuilds.add(player.guildId);
    try {
      await player.skip();
    } finally {
      suppressNextHookGuilds.delete(player.guildId);
    }
    const payload = await buildRenderedNowPlayingPayload(player, interaction.guild.name, {
      replaceAttachments: true,
    });
    await interaction.editReply(payload as any);
    return;
  }

  if (action === 'prev') {
    if (player.history.length === 0) {
      await interaction.reply({
        ...buildMusicNoticeCard({
          title: 'NO PREVIOUS TRACK',
          description: 'History is empty — no previous song to go back to.',
          color: INDRA_COLORS.GOLD,
        }),
        flags: [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral],
      });
      return;
    }
    await interaction.deferUpdate();
    suppressNextHookGuilds.add(player.guildId);
    try {
      await player.playPrevious();
    } finally {
      suppressNextHookGuilds.delete(player.guildId);
    }
    const payload = await buildRenderedNowPlayingPayload(player, interaction.guild.name, {
      replaceAttachments: true,
    });
    await interaction.editReply(payload as any);
    return;
  }

  if (action === 'stop') {
    await player.stopAsync(true);
    await interaction.update({
      ...buildMusicNoticeCard({
        title: 'PLAYBACK STOPPED',
        subtitle: 'Queue Cleared',
        description: `Stopped by <@${interaction.user.id}>. Queue has been cleared.\nUse \`/play <song>\` anytime to queue more tracks, or \`/leave\` to disconnect.`,
        color: INDRA_COLORS.RED,
        footer: `${interaction.guild.name} • SANU Music Engine`,
      }),
      files: [],
      attachments: [],
    } as any);
    return;
  }

  if (action === 'shuffle') {
    await interaction.deferUpdate();
    player.shuffleQueue();
    const payload = await buildRenderedNowPlayingPayload(player, interaction.guild.name, {
      replaceAttachments: true,
    });
    await interaction.editReply(payload as any);
    return;
  }

  if (action === 'loop') {
    await interaction.deferUpdate();
    player.cycleLoop();
    const payload = await buildRenderedNowPlayingPayload(player, interaction.guild.name, {
      replaceAttachments: true,
    });
    await interaction.editReply(payload as any);
    return;
  }

  if (action === 'voldown') {
    await interaction.deferUpdate();
    player.setVolume(player.volumePercent - 10);
    const payload = await buildRenderedNowPlayingPayload(player, interaction.guild.name, {
      replaceAttachments: true,
    });
    await interaction.editReply(payload as any);
    return;
  }

  if (action === 'volup') {
    await interaction.deferUpdate();
    player.setVolume(player.volumePercent + 10);
    const payload = await buildRenderedNowPlayingPayload(player, interaction.guild.name, {
      replaceAttachments: true,
    });
    await interaction.editReply(payload as any);
    return;
  }

  if (action === '247') {
    await interaction.deferUpdate();
    player.toggle247();
    const payload = await buildRenderedNowPlayingPayload(player, interaction.guild.name, {
      replaceAttachments: true,
    });
    await interaction.editReply(payload as any);
    return;
  }

  if (action === 'autoplay') {
    await interaction.deferUpdate();
    player.toggleAutoplay();
    const payload = await buildRenderedNowPlayingPayload(player, interaction.guild.name, {
      replaceAttachments: true,
    });
    await interaction.editReply(payload as any);
  }
}

export async function handleMusicSelectMenu(
  interaction: StringSelectMenuInteraction,
  client: BotClient,
): Promise<void> {
  if (!interaction.guild || !client.musicService) return;

  const parts = interaction.customId.split(':');
  const action = parts[1];
  const sessionId = parts[2];

  if (action === 'searchselect') {
    const session = sessionId ? searchPreviewSessions.get(sessionId) : undefined;
    if (!session) {
      await interaction.reply({
        ...buildMusicNoticeCard({
          title: 'PREVIEW EXPIRED',
          description: 'This search preview expired. Run `/search` again to browse tracks.',
          color: INDRA_COLORS.GOLD,
        }),
        flags: [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral],
      });
      return;
    }
    if (session.userId !== interaction.user.id) {
      await interaction.reply({
        ...buildMusicNoticeCard({
          title: 'NOT YOUR PREVIEW',
          description: `Only <@${session.userId}> can switch preview results.`,
          color: INDRA_COLORS.GOLD,
        }),
        flags: [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral],
      });
      return;
    }

    const pickedIdx = Number.parseInt(interaction.values[0] ?? '0', 10);
    if (Number.isFinite(pickedIdx) && pickedIdx >= 0 && pickedIdx < session.results.length) {
      session.index = pickedIdx;
      searchPreviewSessions.set(session.id, session);
    }
    await interaction.update(buildSearchPreviewCard(session));
    if (interaction.user?.id) {
      trackPendingPickerInteraction(`music:${interaction.user.id}`, interaction);
    }
    return;
  }

  if (action === 'filter') {
    const player = await client.musicService.getOrCreatePlayer(interaction.guild.id);
    const sameVc = await ensureSameVoiceForControl(interaction, player);
    if (!sameVc.ok) {
      await interaction.reply({
        ...buildMusicNoticeCard({
          title: 'VOICE CHECK FAILED',
          description: sameVc.reason,
          color: INDRA_COLORS.GOLD,
        }),
        flags: [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral],
      });
      return;
    }

    const rawKey = interaction.values[0] ?? 'clear';
    const filterKey: FilterKey = isValidFilterKey(rawKey) ? rawKey : 'clear';

    await interaction.deferUpdate();
    suppressNextHookGuilds.add(player.guildId);
    try {
      await player.applyFilter(filterKey);
    } finally {
      suppressNextHookGuilds.delete(player.guildId);
    }

    const spec = AUDIO_FILTERS[filterKey];
    const npPayload = await buildRenderedNowPlayingPayload(player, interaction.guild.name, {
      replaceAttachments: true,
    });
    await interaction.editReply(npPayload as any);
    await interaction
      .followUp({
        ...buildMusicNoticeCard({
          title: `${spec.emoji} FILTER APPLIED`,
          description: `Active audio preset is now **${spec.name}** (*${spec.desc}*).`,
          color: INDRA_COLORS.CYAN,
        }),
        flags: [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral],
      })
      .catch(() => undefined);
  }
}
