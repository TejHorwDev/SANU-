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

  // Fast path: owners, guild owner, and Administrators never need a Neon DB round-trip before deferring.
  const ownerIds = client.env?.BOT_OWNER_IDS ?? [];
  const quickAccess = checkInteractionAdminAccess(interaction, [], ownerIds);
  let allowed = quickAccess.allowed;
  let denialReason = quickAccess.reason;

  if (!allowed && client.guildConfigService) {
    const existing = await client.guildConfigService.getConfig(interaction.guild.id);
    const fullCheck = checkInteractionAdminAccess(
      interaction,
      existing?.staffRoleIds ?? [],
      ownerIds,
    );
    allowed = fullCheck.allowed;
    denialReason = fullCheck.reason;
  }

  if (!allowed) {
    await interaction.reply({
      content: denialReason ?? 'Permission denied.',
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
