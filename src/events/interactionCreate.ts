import { Collection, Events, MessageFlags, type ChatInputCommandInteraction } from 'discord.js';
import { defineEvent, type BotClient, type BotCommand } from '../types/bot.js';
import { logger } from '../utils/logger.js';

function getRemainingCooldownSeconds(
  client: BotClient,
  command: BotCommand,
  userId: string,
): number {
  const cooldownSeconds = command.cooldownSeconds ?? 0;
  if (cooldownSeconds <= 0) {
    return 0;
  }

  let timestamps = client.cooldowns.get(command.data.name);
  if (!timestamps) {
    timestamps = new Collection<string, number>();
    client.cooldowns.set(command.data.name, timestamps);
  }

  const now = Date.now();
  const cooldownMs = cooldownSeconds * 1000;
  const lastUsedAt = timestamps.get(userId);

  if (lastUsedAt !== undefined) {
    const expiresAt = lastUsedAt + cooldownMs;
    if (now < expiresAt) {
      return Math.ceil((expiresAt - now) / 1000);
    }
  }

  timestamps.set(userId, now);
  return 0;
}

async function handleChatInputCommand(
  client: BotClient,
  interaction: ChatInputCommandInteraction,
): Promise<void> {
  const command = client.commands.get(interaction.commandName);
  if (!command) {
    logger.warn('Commands', `No handler found for "/${interaction.commandName}".`);
    await interaction.reply({
      content: 'This command is not currently loaded on the bot.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const remaining = getRemainingCooldownSeconds(client, command, interaction.user.id);
  if (remaining > 0) {
    await interaction.reply({
      content: `Please wait ${remaining}s before using \`/${command.data.name}\` again.`,
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  try {
    await command.execute(interaction, client);
  } catch (error) {
    logger.error('Commands', `Failed executing "/${interaction.commandName}"`, error);
    const payload = {
      content: 'Something went wrong while running this command.',
      flags: MessageFlags.Ephemeral,
    } as const;

    if (interaction.replied || interaction.deferred) {
      await interaction.followUp(payload);
    } else {
      await interaction.reply(payload);
    }
  }
}

export const interactionCreateEvent = defineEvent({
  name: Events.InteractionCreate,
  async execute(client, interaction) {
    if (interaction.isChatInputCommand()) {
      await handleChatInputCommand(client, interaction);
      return;
    }

    // Extension point for buttons, select menus, modals, and autocomplete.
  },
});
