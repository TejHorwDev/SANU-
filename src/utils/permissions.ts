import { PermissionsBitField, type Interaction } from 'discord.js';

export interface AccessCheckInput {
  readonly userId: string;
  readonly guildOwnerId?: string | null;
  readonly hasAdministratorPermission: boolean;
  readonly memberRoleIds: readonly string[];
  readonly staffRoleIds: readonly string[];
  readonly botOwnerIds: readonly string[];
}

export interface AccessCheckResult {
  readonly allowed: boolean;
  readonly reason?: string;
}

/**
 * Pure permission check for admin/staff operations.
 */
export function evaluateAdminAccess(input: AccessCheckInput): AccessCheckResult {
  if (input.botOwnerIds.includes(input.userId)) {
    return { allowed: true };
  }

  if (input.guildOwnerId && input.guildOwnerId === input.userId) {
    return { allowed: true };
  }

  if (input.hasAdministratorPermission) {
    return { allowed: true };
  }

  const hasStaffRole = input.memberRoleIds.some((roleId) => input.staffRoleIds.includes(roleId));
  if (hasStaffRole) {
    return { allowed: true };
  }

  return {
    allowed: false,
    reason: 'Only the server owner, administrators, or configured Staff roles can use this command.',
  };
}

function extractMemberRoleIds(interaction: Interaction): string[] {
  const member = interaction.member;
  if (!member) {
    return [];
  }
  if (Array.isArray(member.roles)) {
    return [...member.roles];
  }
  return Array.from(member.roles.cache.keys());
}

function extractHasAdminPerm(interaction: Interaction): boolean {
  const perms = interaction.memberPermissions;
  if (!perms) {
    return false;
  }
  return perms.has(PermissionsBitField.Flags.Administrator);
}

/**
 * Check whether the interaction caller has admin/staff authority in the current guild.
 */
export function checkInteractionAdminAccess(
  interaction: Interaction,
  staffRoleIds: readonly string[],
  botOwnerIds: readonly string[],
): AccessCheckResult {
  if (!interaction.inGuild() || !interaction.guild) {
    return {
      allowed: false,
      reason: 'This command can only be used inside a Discord server.',
    };
  }

  return evaluateAdminAccess({
    userId: interaction.user.id,
    guildOwnerId: interaction.guild.ownerId,
    hasAdministratorPermission: extractHasAdminPerm(interaction),
    memberRoleIds: extractMemberRoleIds(interaction),
    staffRoleIds,
    botOwnerIds,
  });
}
