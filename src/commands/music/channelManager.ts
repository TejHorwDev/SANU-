import {
  ChannelType,
  PermissionFlagsBits,
  type Guild,
  type GuildBasedChannel,
  type OverwriteResolvable,
  type TextChannel,
} from 'discord.js';
import type { GuildConfigRow } from '../../db/schema.js';
import { normalizeDiscordName } from '../../services/guildConfigService.js';
import type { BotClient } from '../../types/bot.js';
import { INDRA_COLORS } from '../../utils/cardBuilder.js';
import { logger } from '../../utils/logger.js';
import { buildMusicNoticeCard } from '../../utils/musicCards.js';

const DEDICATED_MUSIC_ALIASES = new Set([
  'music commands',
  'music command',
  'music channel',
  'music player',
  'songs',
  'music',
  'bot commands',
]);

export interface EnsureMusicChannelResult {
  readonly ok: boolean;
  readonly channelId: string | null;
  readonly autoCreated: boolean;
  readonly reason?: string;
}

/**
 * Resolve or automatically provision `#🎵ᴍᴜꜱɪᴄ-ᴄᴏᴍᴍᴀɴᴅꜱ` directly below `#PUBLIC-CHAT`.
 */
export async function ensureDedicatedMusicChannel(
  guild: Guild,
  client: BotClient,
  guildConfig?: GuildConfigRow | null,
): Promise<EnsureMusicChannelResult> {
  if (!client.guildConfigService) {
    return {
      ok: false,
      channelId: null,
      autoCreated: false,
      reason: 'Database guild config service is not connected.',
    };
  }

  const config = guildConfig ?? (await client.guildConfigService.getConfig(guild.id));
  if (config?.musicTextChannelId) {
    const mapped =
      guild.channels.cache.get(config.musicTextChannelId) ??
      (await guild.channels.fetch(config.musicTextChannelId).catch(() => null));
    if (
      mapped &&
      mapped.isTextBased() &&
      normalizeDiscordName(mapped.name) !== 'public chat'
    ) {
      return { ok: true, channelId: mapped.id, autoCreated: false };
    }
  }

  const findDedicatedChannel = (list: ReadonlyArray<GuildBasedChannel | null>) =>
    list.find(
      (ch): ch is GuildBasedChannel =>
        Boolean(ch) &&
        ch!.isTextBased() &&
        (ch!.type === ChannelType.GuildText || ch!.type === ChannelType.GuildAnnouncement) &&
        DEDICATED_MUSIC_ALIASES.has(normalizeDiscordName(ch!.name)),
    );

  let channelList: Array<GuildBasedChannel | null> = [...(guild.channels?.cache?.values?.() ?? [])];
  let existingDedicated = findDedicatedChannel(channelList);

  if (!existingDedicated && typeof guild.channels?.fetch === 'function') {
    const allChannels = await guild.channels.fetch().catch(() => null);
    if (allChannels) {
      channelList = [...allChannels.values()];
      existingDedicated = findDedicatedChannel(channelList);
    }
  }

  if (channelList.length === 0) {
    return { ok: false, channelId: config?.musicTextChannelId ?? null, autoCreated: false };
  }

  if (existingDedicated) {
    await client.guildConfigService.setChannelSlot(guild.id, 'music_text', existingDedicated.id);
    const player = client.musicService?.getPlayer(guild.id);
    if (player) {
      player.textChannelId = existingDedicated.id;
    }
    return { ok: true, channelId: existingDedicated.id, autoCreated: false };
  }

  const botMember = guild.members?.me ?? (await guild.members?.fetchMe?.().catch(() => null));
  if (!botMember?.permissions?.has(PermissionFlagsBits.ManageChannels)) {
    return {
      ok: false,
      channelId: config?.musicTextChannelId ?? null,
      autoCreated: false,
      reason:
        'Missing `Manage Channels` permission to create `#🎵ᴍᴜꜱɪᴄ-ᴄᴏᴍᴍᴀɴᴅꜱ` automatically below `#PUBLIC-CHAT`.',
    };
  }

  const publicChatChannel = channelList.find(
    (ch) =>
      Boolean(ch) &&
      ch!.isTextBased() &&
      normalizeDiscordName(ch!.name) === 'public chat',
  ) as TextChannel | undefined;

  const everyoneId = guild.roles.everyone?.id ?? guild.id;
  const overwrites: OverwriteResolvable[] = [];
  let sawEveryone = false;
  let sawBot = false;

  if (publicChatChannel?.permissionOverwrites?.cache) {
    for (const ow of publicChatChannel.permissionOverwrites.cache.values()) {
      if (ow.id === everyoneId) {
        sawEveryone = true;
        overwrites.push({
          id: ow.id,
          type: ow.type,
          allow:
            ow.allow.bitfield |
            PermissionFlagsBits.ViewChannel |
            PermissionFlagsBits.SendMessages |
            PermissionFlagsBits.UseApplicationCommands,
          deny: ow.deny.bitfield & ~(PermissionFlagsBits.ViewChannel | PermissionFlagsBits.SendMessages),
        });
      } else {
        if (ow.id === botMember.id) sawBot = true;
        overwrites.push({
          id: ow.id,
          type: ow.type,
          allow: ow.allow.bitfield,
          deny: ow.deny.bitfield,
        });
      }
    }
  }

  if (!sawEveryone) {
    overwrites.push({
      id: everyoneId,
      allow: [
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.ReadMessageHistory,
        PermissionFlagsBits.UseApplicationCommands,
      ],
    });
  }

  if (!sawBot) {
    overwrites.push({
      id: botMember.id,
      allow: [
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.EmbedLinks,
        PermissionFlagsBits.AttachFiles,
        PermissionFlagsBits.ManageMessages,
      ],
    });
  }

  const created = await guild.channels.create({
    name: '🎵ᴍᴜꜱɪᴄ-ᴄᴏᴍᴍᴀɴᴅꜱ',
    type: ChannelType.GuildText,
    parent: publicChatChannel?.parentId ?? undefined,
    topic:
      '🎵 SANU Music Command Center — Use /play, /random, /search, /filter & interactive controls right here!',
    permissionOverwrites: overwrites,
    reason: 'SANU Phase 5.5 — Dedicated music commands channel below PUBLIC CHAT',
  });

  if (publicChatChannel && typeof publicChatChannel.position === 'number') {
    await created.setPosition(publicChatChannel.position + 1).catch(() => undefined);
  }

  await client.guildConfigService.setChannelSlot(guild.id, 'music_text', created.id);
  const player = await client.musicService?.getOrCreatePlayer(guild.id);
  if (player) {
    player.textChannelId = created.id;
    await client.musicService?.saveSettings(guild.id, { textChannelId: created.id });
  }

  await created
    .send(
      buildMusicNoticeCard({
        title: '🎵 MUSIC COMMAND CENTER',
        subtitle: `${guild.name} • Dedicated Player Channel`,
        description: [
          'Welcome to your dedicated music room right below **#PUBLIC-CHAT**!',
          '',
          '• **`/play <song | link | playlist | random>`** — Stream high-definition audio with an animated spinning-vinyl Now Playing card',
          '• **`/search <query>`** / **`/preview <query>`** — Browse cover previews before queueing',
          '• **`/filter`** — Choose from **14 real-time FFmpeg DSP audio filters**',
          '• **`/queue` • `/volume` • `/loop` • `/247` • `/autoplay` • `/lyrics`** — Full live controls right below every player card',
        ].join('\n'),
        color: INDRA_COLORS.BLURPLE,
        footer: 'Admins can customize the player wallpaper & glow with /music-theme',
      }),
    )
    .catch((err) => {
      logger.warn('MusicChannel', `Created channel <#${created.id}> but failed welcome card`, err);
    });

  logger.info(
    'MusicChannel',
    `Auto-created dedicated music channel #${created.name} (${created.id}) in guild ${guild.id}`,
  );
  return { ok: true, channelId: created.id, autoCreated: true };
}

/**
 * Look up the configured dedicated music channel ID (ignoring legacy #PUBLIC-CHAT mapping if a dedicated one exists).
 */
export async function resolveMusicCommandChannelId(
  guild: Guild,
  client: BotClient,
): Promise<string | null> {
  if (!client.guildConfigService) return null;
  const config = await client.guildConfigService.getConfig(guild.id);
  if (!config?.musicTextChannelId) return null;

  const ch = guild.channels.cache.get(config.musicTextChannelId);
  if (ch && normalizeDiscordName(ch.name) === 'public chat') {
    return null;
  }
  return config.musicTextChannelId;
}
