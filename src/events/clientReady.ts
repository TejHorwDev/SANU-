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

    if (!client.guildConfigService && !client.musicService) return;

    await Promise.allSettled(
      [...readyClient.guilds.cache.values()].map(async (guild) => {
        if (client.guildConfigService) {
          try {
            await ensureDedicatedMusicChannel(guild, client);
          } catch (err) {
            logger.warn('MusicChannel', `Startup music channel sync skipped in ${guild.id}`, err);
          }
        }
        if (client.musicService) {
          await client.musicService.getOrCreatePlayer(guild.id).catch(() => undefined);
        }
      }),
    );
  },
});
