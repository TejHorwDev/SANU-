import {
  ChannelType,
  ComponentType,
  MessageFlags,
  OverwriteType,
  PermissionFlagsBits,
  type Guild,
  type GuildTextBasedChannel,
  type Message,
  type TextChannel,
  type User,
} from 'discord.js';
import type { BotClient } from '../types/bot.js';
import { INDRA_COLORS, buildComponentsV2Message } from '../utils/cardBuilder.js';
import { logger } from '../utils/logger.js';
import {
  buildTicketControlCard,
  buildTicketTranscriptLogCard,
} from '../utils/ticketCards.js';
import {
  buildTranscriptText,
  formatTicketNumber,
  MAX_OPEN_TICKETS_PER_USER,
  sanitizeTicketChannelName,
  type TicketRow,
  type TranscriptMessageEntry,
} from './ticketService.js';

export type OpenTicketOutcome =
  | { readonly ok: true; readonly ticket: TicketRow; readonly channelId: string }
  | { readonly ok: false; readonly reason: string };

async function resolveValidStaffRoleIds(
  guild: Guild,
  staffRoleIds: readonly string[],
): Promise<string[]> {
  const valid: string[] = [];
  for (const roleId of staffRoleIds) {
    const role = guild.roles.cache.get(roleId) ?? (await guild.roles.fetch(roleId).catch(() => null));
    if (role) {
      valid.push(role.id);
    }
  }
  return valid;
}

function isComponentsV2ControlMessage(message: Message, botUserId: string | undefined): boolean {
  if (!botUserId || message.author?.id !== botUserId) {
    return false;
  }
  if (message.flags?.has(MessageFlags.IsComponentsV2)) {
    return true;
  }
  return Array.isArray(message.components) && message.components.some((c) => c.type === ComponentType.Container);
}

/**
 * Find the pinned Ticket Control Card message inside a ticket channel for live in-place updates.
 */
async function syncTicketControlCardInChannel(
  channel: GuildTextBasedChannel,
  guild: Guild,
  client: BotClient,
  ticket: TicketRow,
): Promise<void> {
  const botId = client.user?.id;
  const guildConfig = await client.guildConfigService?.getConfig(guild.id);
  const payload = buildTicketControlCard(
    ticket,
    guild.name,
    undefined,
    guildConfig?.globalAccentColor,
  );

  try {
    if ('messages' in channel && typeof channel.messages.fetchPinned === 'function') {
      const pinned = await channel.messages.fetchPinned();
      const target = pinned.find((m) => isComponentsV2ControlMessage(m, botId));
      if (target) {
        await target.edit({
          ...payload,
          allowedMentions: { parse: [] },
        });
        return;
      }
    }
  } catch (error) {
    logger.warn('Tickets', `Could not update pinned control card in ${channel.id}`, error);
  }

  await channel.send({
    ...payload,
    allowedMentions: { parse: [] },
  });
}

/**
 * Create a private Discord ticket channel with strict permission overwrites and save to PostgreSQL.
 */
export async function openPrivateTicket(input: {
  guild: Guild;
  client: BotClient;
  user: Pick<User, 'id' | 'username'>;
  category: string;
  productSlug?: string | null;
  planLabel?: string | null;
  paymentMethod?: string | null;
  notes?: string | null;
}): Promise<OpenTicketOutcome> {
  const { guild, client, user, category, productSlug, planLabel, paymentMethod, notes } = input;

  if (!client.guildConfigService || !client.ticketService) {
    return { ok: false, reason: 'Database is not connected.' };
  }

  const openTickets = await client.ticketService.listOpenTicketsForUser(guild.id, user.id);

  if (productSlug) {
    const sameProduct = openTickets.find(
      (t) => t.productSlug === productSlug && t.channelId !== 'pending',
    );
    if (sameProduct) {
      return {
        ok: false,
        reason: `You already have an open ticket for \`${productSlug}\`: <#${sameProduct.channelId}>.`,
      };
    }
  }

  if (openTickets.length >= MAX_OPEN_TICKETS_PER_USER) {
    const links = openTickets.map((t) => `<#${t.channelId}>`).join(', ');
    return {
      ok: false,
      reason: `You already have ${openTickets.length} open tickets (${links}). Close one before opening another.`,
    };
  }

  const botMember = guild.members.me ?? (await guild.members.fetchMe());
  if (!botMember.permissions.has(PermissionFlagsBits.ManageChannels)) {
    return {
      ok: false,
      reason: 'SANU needs the `Manage Channels` permission to create private ticket channels.',
    };
  }

  const guildConfig = await client.guildConfigService.getConfig(guild.id);
  const validStaffRoleIds = await resolveValidStaffRoleIds(
    guild,
    guildConfig?.staffRoleIds ?? [],
  );

  let parentId: string | undefined;
  if (guildConfig?.ticketCategoryId) {
    const parent = await guild.channels.fetch(guildConfig.ticketCategoryId).catch(() => null);
    if (parent && parent.type === ChannelType.GuildCategory) {
      parentId = parent.id;
    } else {
      logger.warn(
        'Tickets',
        `Configured ticket_category (${guildConfig.ticketCategoryId}) missing or not a category; creating top-level.`,
      );
    }
  }

  const createdTicket = await client.ticketService.createTicket({
    guildId: guild.id,
    channelId: 'pending',
    userId: user.id,
    category,
    productSlug: productSlug ?? null,
    planLabel: planLabel ?? null,
    paymentMethod: paymentMethod ?? null,
    notes: notes ?? null,
  });

  const channelName = sanitizeTicketChannelName(createdTicket.ticketNumber, user.username);
  const everyoneId = guild.roles.everyone?.id ?? guild.id;

  const permissionOverwrites = [
    {
      id: everyoneId,
      type: OverwriteType.Role,
      deny: [PermissionFlagsBits.ViewChannel],
    },
    {
      id: user.id,
      type: OverwriteType.Member,
      allow: [
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.ReadMessageHistory,
        PermissionFlagsBits.AttachFiles,
        PermissionFlagsBits.EmbedLinks,
      ],
    },
    {
      id: botMember.id,
      type: OverwriteType.Member,
      allow: [
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.ManageChannels,
        PermissionFlagsBits.ManageMessages,
        PermissionFlagsBits.ReadMessageHistory,
        PermissionFlagsBits.AttachFiles,
        PermissionFlagsBits.EmbedLinks,
      ],
    },
    ...validStaffRoleIds.map((roleId) => ({
      id: roleId,
      type: OverwriteType.Role,
      allow: [
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.ReadMessageHistory,
        PermissionFlagsBits.AttachFiles,
        PermissionFlagsBits.EmbedLinks,
        PermissionFlagsBits.ManageMessages,
      ],
    })),
  ];

  let ticketChannel: TextChannel;
  try {
    ticketChannel = await guild.channels.create({
      name: channelName,
      type: ChannelType.GuildText,
      parent: parentId,
      topic: `SANU Ticket #${formatTicketNumber(createdTicket.ticketNumber)} | User: ${user.id} | Category: ${category}`,
      permissionOverwrites,
      reason: `SANU Ticket #${formatTicketNumber(createdTicket.ticketNumber)} opened by ${user.username}`,
    });
  } catch (error) {
    await client.ticketService.deleteTicketRecord(guild.id, createdTicket.id).catch(() => undefined);
    throw error;
  }

  const savedTicket = await client.ticketService.updateChannelId(
    guild.id,
    createdTicket.id,
    ticketChannel.id,
  );

  const staffPing = validStaffRoleIds.map((id) => `<@&${id}>`).join(' ');
  const mentionLine = staffPing ? `<@${user.id}> ${staffPing}` : `<@${user.id}>`;
  const controlCard = buildTicketControlCard(
    savedTicket,
    guild.name,
    mentionLine,
    guildConfig?.globalAccentColor,
  );

  const postedControl = await ticketChannel.send({
    ...controlCard,
    allowedMentions: {
      users: [user.id],
      roles: validStaffRoleIds,
    },
  });
  await postedControl.pin().catch(() => undefined);

  return {
    ok: true,
    ticket: savedTicket,
    channelId: ticketChannel.id,
  };
}

/**
 * Collect up to 200 recent messages from a ticket channel into a plain-text transcript.
 */
export async function collectChannelTranscript(
  channel: GuildTextBasedChannel,
  guild: Guild,
  ticket: TicketRow,
  closedByTag?: string,
  closeReason?: string,
): Promise<{ transcriptText: string; messageCount: number; fileName: string }> {
  const entries: TranscriptMessageEntry[] = [];
  let beforeId: string | undefined;

  for (let page = 0; page < 2; page += 1) {
    const batch = await channel.messages.fetch({
      limit: 100,
      ...(beforeId ? { before: beforeId } : {}),
    });
    if (batch.size === 0) {
      break;
    }

    for (const msg of batch.values()) {
      entries.push({
        createdAtMs: msg.createdTimestamp,
        authorTag: msg.author?.tag ?? 'Unknown',
        authorId: msg.author?.id ?? '0',
        isBot: Boolean(msg.author?.bot),
        content: msg.content ?? '',
        attachmentUrls: Array.from(msg.attachments.values()).map((a) => a.url),
      });
    }

    beforeId = batch.last()?.id;
    if (batch.size < 100 || !beforeId) {
      break;
    }
  }

  const transcriptText = buildTranscriptText(entries, {
    guildName: guild.name,
    ticketNumber: ticket.ticketNumber,
    category: ticket.category,
    userId: ticket.userId,
    closedByTag,
    closeReason,
  });

  return {
    transcriptText,
    messageCount: entries.length,
    fileName: `transcript-ticket-${formatTicketNumber(ticket.ticketNumber)}.txt`,
  };
}

/**
 * Post a ticket transcript to the mapped #transcript channel (if configured).
 */
export async function archiveTranscriptToLogChannel(input: {
  guild: Guild;
  client: BotClient;
  ticket: TicketRow;
  transcriptText: string;
  messageCount: number;
  fileName: string;
  closedByTag: string;
  closeReason?: string;
}): Promise<string | null> {
  const guildConfig = await input.client.guildConfigService?.getConfig(input.guild.id);
  const transcriptChannelId = guildConfig?.transcriptChannelId;
  if (!transcriptChannelId) {
    return null;
  }

  const logChannel = await input.guild.channels.fetch(transcriptChannelId).catch(() => null);
  if (!logChannel || !logChannel.isTextBased() || !('send' in logChannel)) {
    return null;
  }

  const card = buildTicketTranscriptLogCard(input.ticket, {
    guildName: input.guild.name,
    closedByTag: input.closedByTag,
    closeReason: input.closeReason,
    messageCount: input.messageCount,
    fileName: input.fileName,
    accentColor: guildConfig?.globalAccentColor,
  });

  await logChannel.send({
    ...card,
    files: [
      {
        attachment: Buffer.from(input.transcriptText, 'utf8'),
        name: input.fileName,
      },
    ],
  });

  return transcriptChannelId;
}

export async function claimPrivateTicket(input: {
  guild: Guild;
  client: BotClient;
  channel: GuildTextBasedChannel;
  ticket: TicketRow;
  staffUserId: string;
}): Promise<TicketRow> {
  const updated = await input.client.ticketService!.claimTicket(
    input.guild.id,
    input.ticket.id,
    input.staffUserId,
  );
  await syncTicketControlCardInChannel(input.channel, input.guild, input.client, updated);
  return updated;
}

export async function closePrivateTicket(input: {
  guild: Guild;
  client: BotClient;
  channel: GuildTextBasedChannel;
  ticket: TicketRow;
  closedByTag: string;
  closeReason?: string;
}): Promise<{
  ticket: TicketRow;
  archivedChannelId: string | null;
  fileName: string;
  messageCount: number;
}> {
  const { guild, client, channel, ticket, closedByTag, closeReason } = input;
  const collected = await collectChannelTranscript(
    channel,
    guild,
    ticket,
    closedByTag,
    closeReason,
  );

  const updated = await client.ticketService!.closeTicket(
    guild.id,
    ticket.id,
    collected.transcriptText,
  );

  if (client.giveawayService) {
    const { releaseGiveawayClaimAndRefreshCard } = await import('./giveawayWorkflow.js');
    await releaseGiveawayClaimAndRefreshCard(client, guild, ticket.id).catch(() => undefined);
  }

  if ('permissionOverwrites' in channel && typeof channel.permissionOverwrites.edit === 'function') {
    await channel.permissionOverwrites
      .edit(ticket.userId, {
        ViewChannel: true,
        SendMessages: false,
        ReadMessageHistory: true,
      })
      .catch(() => undefined);
  }

  const archivedChannelId = await archiveTranscriptToLogChannel({
    guild,
    client,
    ticket: updated,
    transcriptText: collected.transcriptText,
    messageCount: collected.messageCount,
    fileName: collected.fileName,
    closedByTag,
    closeReason,
  });

  await syncTicketControlCardInChannel(channel, guild, client, updated);

  const summaryCard = buildComponentsV2Message({
    containers: [
      {
        accentColor: INDRA_COLORS.RED,
        blocks: [
          {
            type: 'text',
            content: [
              `### 🔒 Ticket #${formatTicketNumber(updated.ticketNumber)} Closed`,
              `• **Closed By:** ${closedByTag}`,
              closeReason ? `• **Reason:** ${closeReason}` : null,
              archivedChannelId
                ? `• **Transcript Archived:** <#${archivedChannelId}>`
                : '• **Transcript:** Saved in PostgreSQL (map `transcript` slot with `/setup channel` for auto channel logs)',
            ]
              .filter(Boolean)
              .join('\n'),
          },
        ],
      },
    ],
  });

  await channel.send(summaryCard);

  return {
    ticket: updated,
    archivedChannelId,
    fileName: collected.fileName,
    messageCount: collected.messageCount,
  };
}

export async function reopenPrivateTicket(input: {
  guild: Guild;
  client: BotClient;
  channel: GuildTextBasedChannel;
  ticket: TicketRow;
  reopenedByTag: string;
}): Promise<TicketRow> {
  const updated = await input.client.ticketService!.reopenTicket(input.guild.id, input.ticket.id);

  if ('permissionOverwrites' in input.channel && typeof input.channel.permissionOverwrites.edit === 'function') {
    await input.channel.permissionOverwrites
      .edit(input.ticket.userId, {
        ViewChannel: true,
        SendMessages: true,
        ReadMessageHistory: true,
      })
      .catch(() => undefined);
  }

  await syncTicketControlCardInChannel(input.channel, input.guild, input.client, updated);
  await input.channel.send({
    content: `🔓 Ticket reopened by **${input.reopenedByTag}**. <@${input.ticket.userId}> can send messages again.`,
    allowedMentions: { users: [input.ticket.userId] },
  });

  return updated;
}
