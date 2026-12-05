import { GatewayIntentBits } from 'discord.js';
import { BotClient } from './types/bot.js';

/**
 * Create the configured Discord client instance.
 * Includes GuildMembers for #WELCOME onboarding and role automation.
 */
export function createBotClient(): BotClient {
  return new BotClient({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMembers,
      GatewayIntentBits.GuildVoiceStates,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
    ],
  });
}
