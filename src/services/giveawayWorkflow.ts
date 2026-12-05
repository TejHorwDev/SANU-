import { createHash } from 'node:crypto';
import {
  ChannelType,
  MessageFlags,
  OverwriteType,
  PermissionFlagsBits,
  type Guild,
  type GuildTextBasedChannel,
  type MessageCreateOptions,
  type OverwriteResolvable,
  type TextChannel,
  type User,
} from 'discord.js';
import type { GiveawayClaimRow, GiveawayRow, GuildConfigRow } from '../db/schema.js';
import type { BotClient } from '../types/bot.js';
import { INDRA_COLORS, buildComponentsV2Message } from '../utils/cardBuilder.js';
import { buildSignedDownloadUrl } from '../utils/downloadToken.js';
import {
  buildGiveawayClaimTicketCard,
  buildGiveawayPrizeDeliveryCard,
  buildPublicGiveawayCard,
  buildStaffReviewNoticeCard,
  resolveYouTubeTarget,
} from '../utils/giveawayCards.js';
import { logger } from '../utils/logger.js';
import { isValidHttpUrl, truncateText } from '../utils/validation.js';
import { normalizeDiscordName } from './guildConfigService.js';
import { MAX_DISCORD_ATTACHMENT_BYTES, parseDbMediaUri } from './mediaService.js';
import { assignClientRoleSafely } from './orderWorkflow.js';
import type { ProductRow } from './productService.js';
import { closePrivateTicket } from './ticketWorkflow.js';
import {
  analyzeScreenshotWithGemini,
  downloadAndHashScreenshot,
  type ScreenshotAttachmentInput,
} from './youtubeVerifyService.js';

const GIVEAWAY_CHANNEL_ALIASES = new Set(['giveaways', 'giveaway', 'free keys', 'drops']);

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

/**
 * Find or automatically create the dedicated read-only #🎉ɢɪᴠᴇᴀᴡᴀʏꜱ channel.
 */
export async function ensureGiveawayChannel(
  guild: Guild,
  client: BotClient,
  guildConfig?: GuildConfigRow | null,
): Promise<
  | { readonly ok: true; readonly channelId: string; readonly autoCreated: boolean }
  | { readonly ok: false; readonly reason: string }
> {
  if (!client.guildConfigService) {
    return { ok: false, reason: 'Guild config service is unavailable.' };
  }

  const config = guildConfig ?? (await client.guildConfigService.getConfig(guild.id));
  if (config?.giveawayChannelId) {
    const existing = await guild.channels.fetch(config.giveawayChannelId).catch(() => null);
    if (existing && existing.isTextBased()) {
      return { ok: true, channelId: existing.id, autoCreated: false };
    }
  }

  const allChannels = await guild.channels.fetch().catch(() => null);
  const matched = allChannels?.find(
    (ch) =>
      Boolean(ch) &&
      ch!.isTextBased() &&
      (ch!.type === ChannelType.GuildText || ch!.type === ChannelType.GuildAnnouncement) &&
      (GIVEAWAY_CHANNEL_ALIASES.has(normalizeDiscordName(ch!.name)) ||
        ch!.name.toLowerCase().includes('giveaway') ||
        ch!.name.includes('ɢɪᴠᴇᴀᴡᴀʏ')),
  );

  if (matched) {
    await client.guildConfigService.setChannelSlot(guild.id, 'giveaway', matched.id);
    return { ok: true, channelId: matched.id, autoCreated: false };
  }

  const botMember = guild.members.me ?? (await guild.members.fetchMe());
  if (!botMember.permissions.has(PermissionFlagsBits.ManageChannels)) {
    return {
      ok: false,
      reason:
        'No Giveaway channel exists yet and SANU needs `Manage Channels` permission to create `#🎉ɢɪᴠᴇᴀᴡᴀʏꜱ` automatically.',
    };
  }

  const validStaffRoleIds = await resolveValidStaffRoleIds(guild, config?.staffRoleIds ?? []);
  const everyoneId = guild.roles.everyone?.id ?? guild.id;

  const overwrites: OverwriteResolvable[] = [
    {
      id: everyoneId,
      type: OverwriteType.Role,
      allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory],
      deny: [PermissionFlagsBits.SendMessages, PermissionFlagsBits.CreatePublicThreads, PermissionFlagsBits.CreatePrivateThreads],
    },
    {
      id: botMember.id,
      type: OverwriteType.Member,
      allow: [
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.ReadMessageHistory,
        PermissionFlagsBits.ManageMessages,
        PermissionFlagsBits.EmbedLinks,
        PermissionFlagsBits.AttachFiles,
      ],
    },
    ...validStaffRoleIds.map((roleId) => ({
      id: roleId,
      type: OverwriteType.Role,
      allow: [
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.ReadMessageHistory,
        PermissionFlagsBits.ManageMessages,
      ],
    })),
  ];

  // Try matching category of announcement/shop/welcome if present
  let parentId: string | undefined;
  const refChannelId = config?.announcementChannelId || config?.welcomeChannelId || config?.ticketChannelId;
  if (refChannelId) {
    const refCh = await guild.channels.fetch(refChannelId).catch(() => null);
    if (refCh?.parentId) {
      parentId = refCh.parentId;
    }
  }

  const created = await guild.channels.create({
    name: '🎉ɢɪᴠᴇᴀᴡᴀʏꜱ',
    type: ChannelType.GuildText,
    ...(parentId ? { parent: parentId } : {}),
    topic: 'Free Key, Account & Panel Giveaways — Click Claim Giveaway to verify & unlock!',
    permissionOverwrites: overwrites,
    reason: 'Auto-created SANU Giveaways drop channel',
  });

  await client.guildConfigService.setChannelSlot(guild.id, 'giveaway', created.id);
  return { ok: true, channelId: created.id, autoCreated: true };
}

/**
 * Post or update the live Giveaway drop card in Discord using PanelService (supports in-place edits & Neon media).
 */
export async function syncGiveawayDiscordMessage(
  client: BotClient,
  guild: Guild,
  giveaway: GiveawayRow,
): Promise<{ ok: true; channelId: string; messageId: string; action: string } | { ok: false; reason: string }> {
  if (!client.panelService || !client.giveawayService || !client.guildConfigService) {
    return { ok: false, reason: 'Required bot services are not initialized.' };
  }

  const guildConfig = await client.guildConfigService.getConfig(guild.id);
  let targetChannelId = giveaway.channelId || guildConfig?.giveawayChannelId || null;

  if (!targetChannelId) {
    const ensured = await ensureGiveawayChannel(guild, client, guildConfig);
    if (!ensured.ok) {
      return ensured;
    }
    targetChannelId = ensured.channelId;
  }

  const linkedProduct: ProductRow | null =
    giveaway.productSlug && client.productService
      ? await client.productService.getProduct(guild.id, giveaway.productSlug)
      : null;

  const claims = await client.giveawayService.listClaimsForGuild(guild.id, 300);
  const activePendingCount = claims.filter(
    (c) => c.giveawayId === giveaway.id && c.status !== 'delivered',
  ).length;

  const payload = buildPublicGiveawayCard({
    giveaway,
    linkedProduct,
    guildConfig,
    activePendingCount,
  });

  const panelKey = `giveaway:${giveaway.slug}`;
  const syncRes = await client.panelService.syncDiscordPanel({
    guild,
    panelKey,
    channelId: targetChannelId,
    payload,
    metadata: {
      giveawayId: giveaway.id,
      slug: giveaway.slug,
      title: giveaway.title,
    },
    clearAttachments: true,
  });

  await client.giveawayService.setMessageRef(
    guild.id,
    giveaway.id,
    syncRes.channelId,
    syncRes.messageId,
  );

  return {
    ok: true,
    channelId: syncRes.channelId,
    messageId: syncRes.messageId,
    action: syncRes.action,
  };
}

export async function refreshGiveawayCardSafely(
  client: BotClient,
  guild: Guild,
  giveawayId: number,
): Promise<void> {
  if (!client.giveawayService) return;
  const fresh = await client.giveawayService.getById(guild.id, giveawayId);
  if (!fresh || !fresh.channelId || !fresh.messageId) return;
  await syncGiveawayDiscordMessage(client, guild, fresh).catch((err) => {
    logger.warn('Giveaways', `Could not refresh giveaway card #${giveawayId}`, err);
  });
}

function sanitizeClaimChannelName(ticketNumber: number, username: string): string {
  const padded = String(Math.max(1, ticketNumber)).padStart(4, '0');
  const slug = username
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 18);
  return `claim-${padded}-${slug || 'user'}`;
}

/**
 * Create a private verification ticket channel for a reserved giveaway claim.
 * Automatically delivers immediately if `requireYoutubeVerify` is disabled.
 */
export async function openGiveawayClaimTicketAndStart(input: {
  readonly client: BotClient;
  readonly guild: Guild;
  readonly user: Pick<User, 'id' | 'username' | 'tag'>;
  readonly memberRoleIds: readonly string[];
  readonly giveaway: GiveawayRow;
}): Promise<
  | { readonly ok: true; readonly channelId: string; readonly claim: GiveawayClaimRow; readonly autoDelivered: boolean }
  | { readonly ok: false; readonly message: string }
> {
  const { client, guild, user, giveaway } = input;

  if (!client.giveawayService || !client.ticketService || !client.guildConfigService) {
    return { ok: false, message: 'Database services are not connected.' };
  }

  if (giveaway.requiredRoleId && !input.memberRoleIds.includes(giveaway.requiredRoleId)) {
    return {
      ok: false,
      message: `You need the <@&${giveaway.requiredRoleId}> role to claim this giveaway.`,
    };
  }

  const botMember = guild.members.me ?? (await guild.members.fetchMe());
  if (!botMember.permissions.has(PermissionFlagsBits.ManageChannels)) {
    return {
      ok: false,
      message: 'SANU needs `Manage Channels` permission to create private claim verification tickets.',
    };
  }

  const reservation = await client.giveawayService.reserveClaimSlot({
    guildId: guild.id,
    giveawayId: giveaway.id,
    userId: user.id,
    username: user.username,
  });

  if (!reservation.ok) {
    return { ok: false, message: reservation.message };
  }

  const claim = reservation.claim;
  const guildConfig = await client.guildConfigService.getConfig(guild.id);
  const validStaffRoleIds = await resolveValidStaffRoleIds(guild, guildConfig?.staffRoleIds ?? []);

  let parentId: string | undefined;
  if (guildConfig?.ticketCategoryId) {
    const parent = await guild.channels.fetch(guildConfig.ticketCategoryId).catch(() => null);
    if (parent && parent.type === ChannelType.GuildCategory) {
      parentId = parent.id;
    }
  }

  const createdTicket = await client.ticketService.createTicket({
    guildId: guild.id,
    channelId: 'pending',
    userId: user.id,
    category: 'giveaway_claim',
    productSlug: giveaway.productSlug ?? `giveaway:${giveaway.slug}`,
    planLabel: giveaway.title.slice(0, 90),
    notes: `Giveaway #${giveaway.id} (${giveaway.slug}) • Claim #${claim.id}`,
  });

  const channelName = sanitizeClaimChannelName(createdTicket.ticketNumber, user.username);
  const everyoneId = guild.roles.everyone?.id ?? guild.id;

  const permissionOverwrites: OverwriteResolvable[] = [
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
      topic: `SANU Giveaway Claim #${claim.id} | Ticket #${createdTicket.ticketNumber} | User: ${user.id}`,
      permissionOverwrites,
      reason: `Giveaway claim #${claim.id} for ${giveaway.slug} by ${user.username}`,
    });
  } catch (error) {
    await client.ticketService.deleteTicketRecord(guild.id, createdTicket.id).catch(() => undefined);
    await client.giveawayService.releaseUnverifiedClaim(guild.id, claim.id).catch(() => false);
    throw error;
  }

  await client.ticketService.updateChannelId(guild.id, createdTicket.id, ticketChannel.id);
  const attachedClaim =
    (await client.giveawayService.attachTicketToClaim(
      guild.id,
      claim.id,
      createdTicket.id,
      ticketChannel.id,
    )) ?? claim;

  const welcomeCard = buildGiveawayClaimTicketCard({
    guildName: guild.name,
    giveaway: reservation.giveaway,
    claim: attachedClaim,
    guildConfig,
    mentionLine: `<@${user.id}>`,
  });

  await ticketChannel.send({
    ...welcomeCard,
    allowedMentions: { users: [user.id] },
  });

  let autoDelivered = false;
  const shouldBypassVerify =
    reservation.giveaway.verifyMode === 'none' || !reservation.giveaway.requireYoutubeVerify;
  if (shouldBypassVerify) {
    const delivered = await deliverVerifiedGiveawayPrize({
      client,
      guild,
      channel: ticketChannel,
      claim: attachedClaim,
      giveaway: reservation.giveaway,
      reviewedBy: 'AUTO (No Verification Required)',
      aiVerdict: 'auto_no_verify',
      aiConfidence: 100,
      aiReason: 'Verification disabled for this giveaway.',
    });
    autoDelivered = delivered.ok;
  }

  await refreshGiveawayCardSafely(client, guild, giveaway.id);

  return {
    ok: true,
    channelId: ticketChannel.id,
    claim: attachedClaim,
    autoDelivered,
  };
}

/**
 * Deliver the claimed Key / Username+Password / Panel .EXE/.ZIP into the ticket channel (+ backup DM).
 */
export async function deliverVerifiedGiveawayPrize(input: {
  readonly client: BotClient;
  readonly guild: Guild;
  readonly channel: GuildTextBasedChannel | null;
  readonly claim: GiveawayClaimRow;
  readonly giveaway: GiveawayRow;
  readonly reviewedBy: string;
  readonly aiVerdict?: string | null;
  readonly aiConfidence?: number | null;
  readonly aiReason?: string | null;
  readonly screenshotUrl?: string | null;
  readonly screenshotHash?: string | null;
}): Promise<{ ok: true; claim: GiveawayClaimRow } | { ok: false; reason: string }> {
  const { client, guild, giveaway } = input;
  if (!client.giveawayService) {
    return { ok: false, reason: 'Giveaway service unavailable.' };
  }

  const guildConfig = await client.guildConfigService?.getConfig(guild.id);
  const linkedProduct: ProductRow | null =
    giveaway.productSlug && client.productService
      ? await client.productService.getProduct(guild.id, giveaway.productSlug)
      : null;

  const rawPackageUrl = giveaway.packageUrl?.trim() || linkedProduct?.packageUrl?.trim() || null;
  const parsedVault = parseDbMediaUri(rawPackageUrl);
  const externalDownloadUrl =
    !parsedVault && rawPackageUrl && isValidHttpUrl(rawPackageUrl) ? rawPackageUrl : null;

  let loadedBinary: { buffer: Buffer; mimeType: string; filename: string } | null = null;
  let sha256: string | null = null;
  let signedUrl: string | null = null;

  if (parsedVault && client.mediaService) {
    loadedBinary = await client.mediaService.getMediaBinary(parsedVault.id);
    if (loadedBinary) {
      sha256 = createHash('sha256').update(loadedBinary.buffer).digest('hex');
      signedUrl = buildSignedDownloadUrl(
        {
          assetId: parsedVault.id,
          guildId: guild.id,
          productSlug: linkedProduct?.slug || `giveaway-${giveaway.slug}`,
          userId: input.claim.userId,
          ttlSeconds: 7 * 24 * 3600,
        },
        { discordToken: client.env?.DISCORD_TOKEN },
      );
    }
  }

  const fulfillment = await client.giveawayService.fulfillClaimWithPrize({
    guildId: guild.id,
    claimId: input.claim.id,
    reviewedBy: input.reviewedBy,
    aiVerdict: input.aiVerdict,
    aiConfidence: input.aiConfidence,
    aiReason: input.aiReason,
    screenshotUrl: input.screenshotUrl,
    screenshotHash: input.screenshotHash,
    deliveredPackageFilename:
      loadedBinary?.filename ?? giveaway.packageFilename ?? (externalDownloadUrl ? 'External Link' : null),
  });

  if (!fulfillment.ok) {
    return { ok: false, reason: fulfillment.reason };
  }

  if (fulfillment.alreadyDelivered) {
    return { ok: true, claim: fulfillment.claim };
  }

  const roleToGrant = fulfillment.giveaway.grantRoleId || linkedProduct?.grantRoleId || null;
  let grantedRoleId: string | null = null;
  if (roleToGrant) {
    const roleRes = await assignClientRoleSafely(
      guild,
      fulfillment.claim.userId,
      roleToGrant,
      `SANU Giveaway Prize (${fulfillment.giveaway.slug})`,
    );
    if (roleRes.ok) {
      grantedRoleId = roleToGrant;
    }
  }

  const reqChannelId = guildConfig?.guideChannels['requirements'];
  const guideChannelUrl = reqChannelId
    ? `https://discord.com/channels/${guild.id}/${reqChannelId}`
    : null;

  const canAttach = Boolean(
    loadedBinary && loadedBinary.buffer.byteLength <= MAX_DISCORD_ATTACHMENT_BYTES,
  );
  const effectiveDownloadUrl = externalDownloadUrl ?? signedUrl;
  const filename =
    loadedBinary?.filename ??
    fulfillment.giveaway.packageFilename ??
    (externalDownloadUrl ? 'Panel Package' : null);

  const buildDeliveryPayload = (withAttachment: boolean): MessageCreateOptions => {
    const card = buildGiveawayPrizeDeliveryCard({
      guildName: guild.name,
      giveaway: fulfillment.giveaway,
      claim: fulfillment.claim,
      linkedProduct,
      guildConfig,
      filename,
      byteSize: loadedBinary?.buffer.byteLength ?? null,
      sha256,
      attachInDiscord: withAttachment && canAttach,
      attachmentName: loadedBinary?.filename ?? null,
      downloadUrl: effectiveDownloadUrl,
      isExternalDownloadUrl: Boolean(externalDownloadUrl),
      grantedRoleId,
      guideChannelUrl,
      pingUser: true,
    });

    const files =
      withAttachment && canAttach && loadedBinary
        ? [{ attachment: loadedBinary.buffer, name: loadedBinary.filename }]
        : undefined;

    return {
      ...card,
      ...(files ? { files } : {}),
      allowedMentions: { users: [fulfillment.claim.userId] },
    };
  };

  let targetChannel = input.channel;
  if (!targetChannel && fulfillment.claim.ticketChannelId) {
    const fetched = await guild.channels.fetch(fulfillment.claim.ticketChannelId).catch(() => null);
    if (fetched && fetched.isTextBased() && 'send' in fetched) {
      targetChannel = fetched;
    }
  }

  const deliveryMode = fulfillment.giveaway.deliveryTarget ?? 'ticket_only';
  let dmDelivered = false;
  let channelDelivered = false;

  if (deliveryMode === 'dm_only' || deliveryMode === 'ticket_and_dm') {
    try {
      const member =
        guild.members.cache.get(fulfillment.claim.userId) ??
        (await guild.members.fetch(fulfillment.claim.userId));
      const dmPayload = buildDeliveryPayload(canAttach);
      try {
        await member.send(dmPayload);
        dmDelivered = true;
      } catch {
        if (effectiveDownloadUrl) {
          await member.send(buildDeliveryPayload(false));
          dmDelivered = true;
        }
      }
    } catch {
      // User has DMs locked; fallback safely to ticket channel below.
    }
  }

  if (targetChannel && 'send' in targetChannel) {
    if (deliveryMode === 'dm_only' && dmDelivered) {
      const dmNoticeCard = buildComponentsV2Message({
        pingText: `<@${fulfillment.claim.userId}>`,
        containers: [
          {
            accentColor: INDRA_COLORS.GREEN,
            blocks: [
              {
                type: 'text',
                content: [
                  '### ✅ Verified! Prize Sent to Your DMs',
                  `Your giveaway credentials & package for **${truncateText(fulfillment.giveaway.title, 100)}** have been sent privately to your Discord DM.`,
                  '',
                  'Check your DMs now, save your login/key & download, then click **Done — Close Ticket** below to close this ticket automatically.',
                ].join('\n'),
              },
              { type: 'divider' },
              {
                type: 'buttons',
                buttons: [
                  {
                    label: 'Done — Close Ticket',
                    emoji: '✅',
                    style: 'success',
                    customId: `giveaway:done:${fulfillment.claim.id}:${guild.id}`,
                  },
                ],
              },
            ],
          },
        ],
      });
      await targetChannel
        .send({ ...dmNoticeCard, allowedMentions: { users: [fulfillment.claim.userId] } })
        .catch(() => undefined);
    } else {
      try {
        await targetChannel.send(buildDeliveryPayload(canAttach));
        channelDelivered = true;
      } catch {
        if (effectiveDownloadUrl) {
          await targetChannel.send(buildDeliveryPayload(false));
          channelDelivered = true;
        }
      }
    }
  }

  if (client.deliveryService) {
    const tokenSummary = [
      fulfillment.claim.deliveredKey,
      fulfillment.claim.deliveredUsername
        ? `${fulfillment.claim.deliveredUsername}:${fulfillment.claim.deliveredPassword ?? ''}`
        : null,
    ]
      .filter(Boolean)
      .join(' | ');

    await client.deliveryService
      .recordDelivery({
        guildId: guild.id,
        productSlug: linkedProduct?.slug || `giveaway:${fulfillment.giveaway.slug}`,
        userId: fulfillment.claim.userId,
        deliveryType: 'free_claim',
        ticketId: fulfillment.claim.ticketId,
        packageFilename: filename,
        licenseKey: tokenSummary || null,
        channelDelivered,
        dmDelivered,
        deliveredBy: input.reviewedBy,
      })
      .catch(() => undefined);
  }

  await refreshGiveawayCardSafely(client, guild, fulfillment.giveaway.id);
  return { ok: true, claim: fulfillment.claim };
}

/**
 * Inspect an uploaded screenshot attachment inside a giveaway claim ticket.
 */
export async function processGiveawayScreenshotAttachment(input: {
  readonly client: BotClient;
  readonly guild: Guild;
  readonly channel: GuildTextBasedChannel;
  readonly claim: GiveawayClaimRow;
  readonly giveaway: GiveawayRow;
  readonly attachment: ScreenshotAttachmentInput;
  readonly authorId: string;
}): Promise<void> {
  const { client, guild, channel, claim, giveaway, attachment, authorId } = input;
  if (!client.giveawayService) return;

  if (claim.status === 'delivered') {
    return;
  }

  // Only inspect screenshots uploaded by the claim owner or staff testing
  if (authorId !== claim.userId) {
    return;
  }

  const downloaded = await downloadAndHashScreenshot(attachment);
  if (!downloaded.ok) {
    await channel.send({
      content: `⚠️ <@${claim.userId}> ${downloaded.reason}`,
      allowedMentions: { users: [claim.userId] },
    });
    return;
  }

  // Anti-fraud check before calling Gemini AI
  const usedByOther = await client.giveawayService.isScreenshotHashUsedByOtherUser(
    guild.id,
    downloaded.data.sha256,
    claim.userId,
  );

  if (usedByOther) {
    await client.giveawayService.recordVerificationAttempt({
      guildId: guild.id,
      claimId: claim.id,
      status: 'needs_staff',
      screenshotUrl: attachment.url,
      screenshotHash: downloaded.data.sha256,
      aiVerdict: 'duplicate_hash',
      aiConfidence: 100,
      aiReason: 'Duplicate screenshot already submitted by another Discord account.',
    });

    const guildConfig = await client.guildConfigService?.getConfig(guild.id);
    const validStaff = await resolveValidStaffRoleIds(guild, guildConfig?.staffRoleIds ?? []);
    const staffPing = validStaff.map((r) => `<@&${r}>`).join(' ');

    await channel.send({
      ...buildStaffReviewNoticeCard({
        claim,
        giveaway,
        reason: 'Duplicate screenshot detected — this exact image file was already used by another account!',
        confidence: 100,
        staffPing: staffPing || undefined,
        accentColor: INDRA_COLORS.RED,
      }),
      allowedMentions: { roles: validStaff },
    });
    return;
  }

  const guildConfig = await client.guildConfigService?.getConfig(guild.id);
  const ytTarget = resolveYouTubeTarget(giveaway, guildConfig);

  // Staff-only screenshot approval mode: store screenshot immediately & ping staff without calling AI.
  if (giveaway.verifyMode === 'staff_only') {
    const updatedClaim =
      (await client.giveawayService.recordVerificationAttempt({
        guildId: guild.id,
        claimId: claim.id,
        status: 'needs_staff',
        screenshotUrl: attachment.url,
        screenshotHash: downloaded.data.sha256,
        aiVerdict: 'staff_only',
        aiConfidence: 100,
        aiReason: 'Screenshot uploaded — waiting for Staff approval (Staff-Only mode).',
      })) ?? claim;

    const validStaff = await resolveValidStaffRoleIds(guild, guildConfig?.staffRoleIds ?? []);
    const staffPing = validStaff.map((r) => `<@&${r}>`).join(' ');

    await channel.send({
      ...buildStaffReviewNoticeCard({
        claim: updatedClaim,
        giveaway,
        reason: `Screenshot received! Staff approval required for ${ytTarget.channelName} (${ytTarget.channelHandle}).`,
        confidence: 100,
        staffPing: staffPing || undefined,
      }),
      allowedMentions: { roles: validStaff },
    });
    return;
  }

  const apiKey = guildConfig?.geminiApiKey?.trim() || process.env.GEMINI_API_KEY?.trim() || null;

  const verify = await analyzeScreenshotWithGemini({
    apiKey,
    image: downloaded.data,
    target: ytTarget,
  });

  if (verify.verdict === 'verified') {
    const delivered = await deliverVerifiedGiveawayPrize({
      client,
      guild,
      channel,
      claim,
      giveaway,
      reviewedBy: `SANU (${verify.modelUsed ?? 'Auto-Verify'})`,
      aiVerdict: 'verified',
      aiConfidence: verify.confidence,
      aiReason: verify.reason,
      screenshotUrl: attachment.url,
      screenshotHash: verify.screenshotHash,
    });

    if (!delivered.ok) {
      await channel.send({
        content: `⚠️ Verification passed, but prize allocation encountered an issue: ${delivered.reason}. Staff has been alerted.`,
      });
    }
    return;
  }

  if (verify.verdict === 'rejected') {
    await client.giveawayService.recordVerificationAttempt({
      guildId: guild.id,
      claimId: claim.id,
      status: 'pending_screenshot',
      screenshotUrl: attachment.url,
      screenshotHash: verify.screenshotHash,
      aiVerdict: 'rejected',
      aiConfidence: verify.confidence,
      aiReason: verify.reason,
    });

    const rejectCard = buildComponentsV2Message({
      pingText: `<@${claim.userId}>`,
      containers: [
        {
          accentColor: INDRA_COLORS.RED,
          blocks: [
            {
              type: 'text',
              content: [
                '### ❌ Screenshot Verification Failed',
                `• **Reason:** ${truncateText(verify.reason, 260)}`,
                `• **Required:** Subscribe to **${ytTarget.channelName}** (\`${ytTarget.channelHandle}\`) and send a clear screenshot showing **Subscribed**.`,
              ].join('\n'),
            },
            { type: 'divider' },
            {
              type: 'buttons',
              buttons: [
                ...(isValidHttpUrl(ytTarget.channelUrl)
                  ? [
                      {
                        label: truncateText(`Open ${ytTarget.channelName}`, 75),
                        emoji: '📺',
                        style: 'link' as const,
                        url: ytTarget.channelUrl,
                      },
                    ]
                  : []),
                {
                  label: 'Cancel Claim',
                  emoji: '🚫',
                  style: 'danger',
                  customId: `giveaway:cancel:${claim.id}`,
                },
              ],
            },
          ],
        },
      ],
    });

    await channel.send({
      ...rejectCard,
      allowedMentions: { users: [claim.userId] },
    });
    return;
  }

  // Fallback: needs_staff
  const updatedClaim =
    (await client.giveawayService.recordVerificationAttempt({
      guildId: guild.id,
      claimId: claim.id,
      status: 'needs_staff',
      screenshotUrl: attachment.url,
      screenshotHash: verify.screenshotHash,
      aiVerdict: 'needs_staff',
      aiConfidence: verify.confidence,
      aiReason: verify.reason,
    })) ?? claim;

  const validStaff = await resolveValidStaffRoleIds(guild, guildConfig?.staffRoleIds ?? []);
  const staffPing = validStaff.map((r) => `<@&${r}>`).join(' ');

  await channel.send({
    ...buildStaffReviewNoticeCard({
      claim: updatedClaim,
      giveaway,
      reason: verify.reason,
      confidence: verify.confidence,
      staffPing: staffPing || undefined,
    }),
    allowedMentions: { roles: validStaff },
  });
}

export async function approveGiveawayClaimByStaff(input: {
  readonly client: BotClient;
  readonly guild: Guild;
  readonly claimId: number;
  readonly reviewedBy: string;
}): Promise<{ ok: true; claim: GiveawayClaimRow } | { ok: false; reason: string }> {
  const { client, guild, claimId, reviewedBy } = input;
  if (!client.giveawayService) {
    return { ok: false, reason: 'Giveaway service is not initialized.' };
  }
  const claim = await client.giveawayService.getClaimById(guild.id, claimId);
  if (!claim) {
    return { ok: false, reason: `Claim #${claimId} was not found.` };
  }
  if (claim.status === 'delivered') {
    return { ok: true, claim };
  }
  const giveaway = await client.giveawayService.getById(guild.id, claim.giveawayId);
  if (!giveaway) {
    return { ok: false, reason: 'Parent giveaway no longer exists.' };
  }

  let channel: GuildTextBasedChannel | null = null;
  if (claim.ticketChannelId) {
    const ch = await guild.channels.fetch(claim.ticketChannelId).catch(() => null);
    if (ch && ch.isTextBased()) {
      channel = ch;
    }
  }

  return deliverVerifiedGiveawayPrize({
    client,
    guild,
    channel,
    claim,
    giveaway,
    reviewedBy,
    aiVerdict: 'manual_override',
    aiConfidence: 100,
    aiReason: `Approved by ${reviewedBy}`,
  });
}

export async function rejectGiveawayClaimByStaff(input: {
  readonly client: BotClient;
  readonly guild: Guild;
  readonly claimId: number;
  readonly actorTag: string;
  readonly reason: string;
  readonly closeAndRelease: boolean;
}): Promise<{ ok: true; released: boolean } | { ok: false; reason: string }> {
  const { client, guild, claimId, actorTag, reason, closeAndRelease } = input;
  if (!client.giveawayService) {
    return { ok: false, reason: 'Giveaway service is not initialized.' };
  }
  const claim = await client.giveawayService.getClaimById(guild.id, claimId);
  if (!claim) {
    return { ok: false, reason: `Claim #${claimId} no longer exists.` };
  }
  if (claim.status === 'delivered') {
    return { ok: false, reason: 'This claim was already delivered and cannot be undone.' };
  }

  let channel: GuildTextBasedChannel | null = null;
  if (claim.ticketChannelId) {
    const ch = await guild.channels.fetch(claim.ticketChannelId).catch(() => null);
    if (ch && ch.isTextBased()) {
      channel = ch;
    }
  }

  if (!closeAndRelease) {
    await client.giveawayService.recordVerificationAttempt({
      guildId: guild.id,
      claimId: claim.id,
      status: 'pending_screenshot',
      aiVerdict: 'rejected',
      aiConfidence: 100,
      aiReason: reason,
    });
    if (channel && 'send' in channel) {
      await channel.send({
        content: `❌ <@${claim.userId}> Staff asked for a new screenshot: **${reason}**\nPlease upload a clear screenshot showing you are **Subscribed** to the channel.`,
        allowedMentions: { users: [claim.userId] },
      });
    }
    return { ok: true, released: false };
  }

  const released = await client.giveawayService.releaseUnverifiedClaim(guild.id, claim.id);
  if (claim.ticketId && client.ticketService && channel) {
    const ticket = await client.ticketService.getTicketById(guild.id, claim.ticketId);
    if (ticket && ticket.status !== 'closed') {
      await closePrivateTicket({
        guild,
        client,
        channel,
        ticket,
        closedByTag: actorTag,
        closeReason: reason,
      }).catch(() => undefined);
    }
  }
  await refreshGiveawayCardSafely(client, guild, claim.giveawayId);
  return { ok: true, released };
}

export async function releaseGiveawayClaimAndRefreshCard(
  client: BotClient,
  guild: Guild,
  ticketId: number,
): Promise<void> {
  if (!client.giveawayService) return;
  const claims = await client.giveawayService.listClaimsForGuild(guild.id, 300);
  const target = claims.find((c) => c.ticketId === ticketId && c.status !== 'delivered');
  if (!target) return;

  const released = await client.giveawayService.releaseUnverifiedClaimByTicket(guild.id, ticketId);
  if (released) {
    await refreshGiveawayCardSafely(client, guild, target.giveawayId);
  }
}

/**
 * Called when the user clicks "Done — Close Ticket" in their Ticket chat OR in their DM.
 * Archives transcript cleanly while preserving the delivered claim record (1-per-account lock),
 * then removes the temporary #claim-XXXX channel after a short pause.
 */
export async function completeGiveawayClaimDone(input: {
  readonly client: BotClient;
  readonly guild: Guild;
  readonly claimId: number;
  readonly actorUserId: string;
  readonly actorTag: string;
  readonly isStaff: boolean;
}): Promise<{ ok: true; message: string } | { ok: false; reason: string }> {
  const { client, guild, claimId, actorUserId, actorTag, isStaff } = input;
  if (!client.giveawayService) {
    return { ok: false, reason: 'Giveaway service unavailable.' };
  }

  const claim = await client.giveawayService.getClaimById(guild.id, claimId);
  if (!claim) {
    return { ok: false, reason: `Claim #${claimId} could not be found.` };
  }

  if (!isStaff && claim.userId !== actorUserId) {
    return { ok: false, reason: 'Only the claim owner or Staff can complete and close this ticket.' };
  }

  if (claim.status !== 'delivered') {
    return {
      ok: false,
      reason: 'Finish verification first (or click Cancel Claim if you want to release your slot).',
    };
  }

  let channel: GuildTextBasedChannel | null = null;
  if (claim.ticketChannelId) {
    const ch = await guild.channels.fetch(claim.ticketChannelId).catch(() => null);
    if (ch && ch.isTextBased()) {
      channel = ch;
    }
  }

  let archivedId: string | null = null;
  if (claim.ticketId && client.ticketService && channel) {
    const ticket = await client.ticketService.getTicketById(guild.id, claim.ticketId);
    if (ticket && ticket.status !== 'closed') {
      const closed = await closePrivateTicket({
        guild,
        client,
        channel,
        ticket,
        closedByTag: actorTag,
        closeReason: 'Prize received — User clicked Done',
      }).catch(() => null);
      archivedId = closed?.archivedChannelId ?? null;
    }
  }

  if (channel && 'send' in channel) {
    await channel
      .send({
        content: `✅ Confirmed **Done** by <@${actorUserId}> — archiving transcript & closing this ticket in 3 seconds...`,
        allowedMentions: { users: [actorUserId] },
      })
      .catch(() => undefined);

    if ('delete' in channel && typeof channel.delete === 'function') {
      const deletable = channel;
      setTimeout(() => {
        void deletable
          .delete(`Giveaway Claim #${claim.id} completed cleanly by ${actorTag}`)
          .catch(() => undefined);
      }, 3000);
    }
  }

  return {
    ok: true,
    message: archivedId
      ? `✅ All done! Ticket #${claim.ticketId ?? claim.id} transcript archived to <#${archivedId}> and channel closed.`
      : `✅ All done! Claim #${claim.id} ticket closed cleanly. Enjoy your prize!`,
  };
}
