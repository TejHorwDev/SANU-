import { GatewayIntentBits } from 'discord.js';
import { BotClient } from './types/bot.js';

/**
 * Create the configured Discord client instance.
 * Add extra GatewayIntentBits here as future features require them.
 */
export function createBotClient(): BotClient {
  return new BotClient({
    intents: [GatewayIntentBits.Guilds],
  });
}
