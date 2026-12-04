import {
  Collection,
  Events,
  MessageFlags,
  type ChatInputCommandInteraction,
  type RepliableInteraction,
} from 'discord.js';
import { defineEvent, type BotClient, type BotCommand } from '../types/bot.js';
import {
  scheduleEphemeralAutoDelete,
  scheduleMessageAutoDelete,
} from '../utils/ephemeralCleanup.js';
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

async function sendInteractionError(
  interaction: RepliableInteraction,
  message: string,
): Promise<void> {
  const payload = {
    content: message,
    flags: MessageFlags.Ephemeral,
  } as const;

  if (interaction.replied || interaction.deferred) {
    const sent = await interaction.followUp(payload);
    scheduleMessageAutoDelete(sent);
  } else {
    await interaction.reply(payload);
  }
}

async function handleChatInputCommand(
  client: BotClient,
  interaction: ChatInputCommandInteraction,
): Promise<void> {
  const command = client.commands.get(interaction.commandName);
  if (!command) {
    logger.warn('Commands', `No handler found for "/${interaction.commandName}".`);
    await sendInteractionError(interaction, 'This command is not currently loaded on the bot.');
    return;
  }

  const remaining = getRemainingCooldownSeconds(client, command, interaction.user.id);
  if (remaining > 0) {
    await sendInteractionError(
      interaction,
      `Please wait ${remaining}s before using \`/${command.data.name}\` again.`,
    );
    return;
  }

  try {
    await command.execute(interaction, client);
  } catch (error) {
    logger.error('Commands', `Failed executing "/${interaction.commandName}"`, error);
    await sendInteractionError(interaction, 'Something went wrong while running this command.');
  }
}

function getCustomIdPrefix(customId: string): string {
  return customId.split(':')[0] ?? customId;
}

export const interactionCreateEvent = defineEvent({
  name: Events.InteractionCreate,
  async execute(client, interaction) {
    if (interaction.isAutocomplete()) {
      const command = client.commands.get(interaction.commandName);
      if (!command?.autocomplete) {
        await interaction.respond([]).catch(() => undefined);
        return;
      }
      try {
        await command.autocomplete(interaction, client);
      } catch (error) {
        logger.error('Autocomplete', `Autocomplete failed for "/${interaction.commandName}"`, error);
        await interaction.respond([]).catch(() => undefined);
      }
      return;
    }

    try {
      if (interaction.isChatInputCommand()) {
        await handleChatInputCommand(client, interaction);
        return;
      }

      if (interaction.isButton()) {
        const prefix = getCustomIdPrefix(interaction.customId);
        const handler = client.buttons.get(prefix);
        if (!handler) {
          await sendInteractionError(interaction, 'This button action is not currently active.');
          return;
        }
        try {
          await handler(interaction, client);
        } catch (error) {
          logger.error('Interactions', `Button handler "${prefix}" failed`, error);
          await sendInteractionError(interaction, 'Something went wrong handling that button.');
        }
        return;
      }

      if (interaction.isStringSelectMenu()) {
        const prefix = getCustomIdPrefix(interaction.customId);
        const handler = client.selectMenus.get(prefix);
        if (!handler) {
          await sendInteractionError(interaction, 'This menu action is not currently active.');
          return;
        }
        try {
          await handler(interaction, client);
        } catch (error) {
          logger.error('Interactions', `Select handler "${prefix}" failed`, error);
          await sendInteractionError(interaction, 'Something went wrong handling that selection.');
        }
        return;
      }

      if (interaction.isModalSubmit()) {
        const prefix = getCustomIdPrefix(interaction.customId);
        const handler = client.modals.get(prefix);
        if (!handler) {
          await sendInteractionError(interaction, 'This form submission is not currently active.');
          return;
        }
        try {
          await handler(interaction, client);
        } catch (error) {
          logger.error('Interactions', `Modal handler "${prefix}" failed`, error);
          await sendInteractionError(interaction, 'Something went wrong processing that form.');
        }
      }
    } finally {
      if (
        'deleteReply' in interaction &&
        interaction.ephemeral &&
        (interaction.replied || interaction.deferred)
      ) {
        scheduleEphemeralAutoDelete(interaction);
      }
    }
  },
});
