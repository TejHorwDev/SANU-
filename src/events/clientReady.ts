import { Events } from 'discord.js';
import { defineEvent } from '../types/bot.js';
import { logger } from '../utils/logger.js';

export const clientReadyEvent = defineEvent({
  name: Events.ClientReady,
  once: true,
  execute(_client, readyClient) {
    logger.info(
      'Gateway',
      `Logged in as ${readyClient.user.tag} (${readyClient.user.id}) across ${readyClient.guilds.cache.size} guild(s).`,
    );
  },
});
