import type { Collection, RESTPostAPIApplicationCommandsJSONBody } from 'discord.js';
import type { BotClient, BotCommand } from '../types/bot.js';
import { logger } from '../utils/logger.js';

/**
 * Validate that all registered commands have unique names.
 */
export function assertUniqueCommands(commands: readonly BotCommand[]): readonly BotCommand[] {
  const seen = new Set<string>();
  for (const command of commands) {
    const name = command.data.name;
    if (seen.has(name)) {
      throw new Error(`Duplicate command name detected: "${name}"`);
    }
    seen.add(name);
  }
  return commands;
}

/**
 * Serialize validated commands into Discord REST registration payloads.
 */
export function serializeCommands(
  commands: readonly BotCommand[],
): RESTPostAPIApplicationCommandsJSONBody[] {
  return assertUniqueCommands(commands).map((command) => command.data.toJSON());
}

/**
 * Register slash commands onto the client, rejecting duplicate names early.
 */
export function registerCommands(
  client: BotClient,
  commands: readonly BotCommand[],
): Collection<string, BotCommand> {
  assertUniqueCommands(commands);
  client.commands.clear();

  for (const command of commands) {
    client.commands.set(command.data.name, command);
  }

  logger.info('Commands', `Registered ${client.commands.size} slash command(s).`);
  return client.commands;
}
