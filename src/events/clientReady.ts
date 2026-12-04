import { Events } from 'discord.js';
import { ensureDedicatedMusicChannel } from '../commands/music/channelManager.js';
import { defineEvent } from '../types/bot.js';
import { logger } from '../utils/logger.js';

export const clientReadyEvent = defineEvent({
  name: Events.ClientReady,
  once: true,
  async execute(client, readyClient) {
    logger.info(
      'Gateway',
      `Logged in as ${readyClient.user.tag} (${readyClient.user.id}) across ${readyClient.guilds.cache.size} guild(s).`,
    );

    if (!client.guildConfigService) return;

    for (const guild of readyClient.guilds.cache.values()) {
      try {
        await ensureDedicatedMusicChannel(guild, client);
      } catch (err) {
        logger.warn('MusicChannel', `Startup music channel sync skipped in ${guild.id}`, err);
      }
    }
  },
});
