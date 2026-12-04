import { MessageFlags, type ChatInputCommandInteraction, type Guild } from 'discord.js';
import type { BotClient } from '../types/bot.js';
import { checkInteractionAdminAccess } from './permissions.js';

export interface AdminCommandContext {
  readonly guild: Guild;
}

export interface AdminGuardOptions {
  readonly requireDb: boolean;
  readonly deferEphemeral?: boolean;
}

/**
 * Shared guard for admin slash commands: checks guild context, DB availability, and Staff/Admin authority.
 */
export async function ensureAdminCommand(
  interaction: ChatInputCommandInteraction,
  client: BotClient,
  options: AdminGuardOptions,
): Promise<AdminCommandContext | null> {
  if (!interaction.inGuild() || !interaction.guild) {
    await interaction.reply({
      content: 'This command can only be used inside a Discord server.',
      flags: MessageFlags.Ephemeral,
    });
    return null;
  }

  let staffRoleIds: string[] = [];
  if (client.guildConfigService) {
    const existing = await client.guildConfigService.getConfig(interaction.guild.id);
    staffRoleIds = existing?.staffRoleIds ?? [];
  }

  const access = checkInteractionAdminAccess(
    interaction,
    staffRoleIds,
    client.env?.BOT_OWNER_IDS ?? [],
  );

  if (!access.allowed) {
    await interaction.reply({
      content: access.reason ?? 'Permission denied.',
      flags: MessageFlags.Ephemeral,
    });
    return null;
  }

  if (options.requireDb && !client.guildConfigService) {
    await interaction.reply({
      content:
        'Database is not connected yet. Set `DATABASE_URL` (Supabase or Neon PostgreSQL) in `.env` and restart SANU.',
      flags: MessageFlags.Ephemeral,
    });
    return null;
  }

  if (options.deferEphemeral && !interaction.deferred && !interaction.replied) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  }

  return { guild: interaction.guild };
}
