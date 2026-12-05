import { PermissionFlagsBits, type Guild, type MessageCreateOptions } from 'discord.js';
import type { OrderRow, ReviewRow } from '../db/schema.js';
import type { BotClient } from '../types/bot.js';
import { logger } from '../utils/logger.js';
import {
  buildClientReviewCard,
  buildPaymentProofCard,
  buildReviewPanelCard,
  DEFAULT_REVIEW_PANEL_CONFIG,
  type ReviewPanelConfig,
} from '../utils/phase4Cards.js';
import { buildPanelSyncAttachments } from '../utils/mediaHelper.js';
import { parseOrderDuration } from './orderService.js';

export const REVIEW_PANEL_KEY = 'review-panel';

export type RoleSyncResult =
  | { readonly ok: true; readonly status: 'granted' | 'already_has' | 'removed' | 'not_present' }
  | {
      readonly ok: false;
      readonly status: 'missing_perm' | 'missing_role' | 'hierarchy_blocked' | 'member_not_found';
      readonly message: string;
    };

export async function assignClientRoleSafely(
  guild: Guild,
  userId: string,
  roleId: string,
  reason: string,
): Promise<RoleSyncResult> {
  const botMember = guild.members.me ?? (await guild.members.fetchMe());
  if (!botMember.permissions.has(PermissionFlagsBits.ManageRoles)) {
    return {
      ok: false,
      status: 'missing_perm',
      message: 'SANU is missing `Manage Roles` permission.',
    };
  }

  const role = guild.roles.cache.get(roleId) ?? (await guild.roles.fetch(roleId).catch(() => null));
  if (!role) {
    return {
      ok: false,
      status: 'missing_role',
      message: 'Configured Client role no longer exists.',
    };
  }

  if (botMember.roles.highest.position <= role.position) {
    return {
      ok: false,
      status: 'hierarchy_blocked',
      message: `Move SANU's role above <@&${role.id}> in Server Settings -> Roles.`,
    };
  }

  const member = await guild.members.fetch(userId).catch(() => null);
  if (!member) {
    return {
      ok: false,
      status: 'member_not_found',
      message: 'Member is not currently in this server.',
    };
  }

  if (member.roles.cache.has(role.id)) {
    return { ok: true, status: 'already_has' };
  }

  await member.roles.add(role, reason);
  return { ok: true, status: 'granted' };
}

export async function removeClientRoleSafely(
  guild: Guild,
  userId: string,
  roleId: string,
  reason: string,
): Promise<RoleSyncResult> {
  const botMember = guild.members.me ?? (await guild.members.fetchMe());
  if (!botMember.permissions.has(PermissionFlagsBits.ManageRoles)) {
    return { ok: false, status: 'missing_perm', message: 'Missing Manage Roles permission.' };
  }

  const role = guild.roles.cache.get(roleId) ?? (await guild.roles.fetch(roleId).catch(() => null));
  if (!role) {
    return { ok: false, status: 'missing_role', message: 'Client role missing.' };
  }

  if (botMember.roles.highest.position <= role.position) {
    return {
      ok: false,
      status: 'hierarchy_blocked',
      message: `Bot role sits below <@&${role.id}>.`,
    };
  }

  const member = await guild.members.fetch(userId).catch(() => null);
  if (!member) {
    return { ok: false, status: 'member_not_found', message: 'Member left server.' };
  }

  if (!member.roles.cache.has(role.id)) {
    return { ok: true, status: 'not_present' };
  }

  await member.roles.remove(role, reason);
  return { ok: true, status: 'removed' };
}

export async function loadReviewPanelConfig(
  client: BotClient,
  guildId: string,
): Promise<ReviewPanelConfig> {
  if (!client.panelService) {
    return { ...DEFAULT_REVIEW_PANEL_CONFIG };
  }
  const guildConfig = await client.guildConfigService?.getConfig(guildId);
  const panel = await client.panelService.getPanel(guildId, REVIEW_PANEL_KEY);
  const raw = panel?.payloadJson as Partial<ReviewPanelConfig> | undefined;
  return {
    title:
      typeof raw?.title === 'string' && raw.title.trim()
        ? raw.title
        : DEFAULT_REVIEW_PANEL_CONFIG.title,
    description:
      typeof raw?.description === 'string' && raw.description.trim()
        ? raw.description
        : DEFAULT_REVIEW_PANEL_CONFIG.description,
    footerText:
      typeof raw?.footerText === 'string' && raw.footerText.trim()
        ? raw.footerText
        : DEFAULT_REVIEW_PANEL_CONFIG.footerText,
    buttonLabel: typeof raw?.buttonLabel === 'string' ? raw.buttonLabel : null,
    viewButtonLabel: typeof raw?.viewButtonLabel === 'string' ? raw.viewButtonLabel : null,
    showRatingBreakdown:
      typeof raw?.showRatingBreakdown === 'boolean' ? raw.showRatingBreakdown : true,
    thumbnailUrl: raw?.thumbnailUrl ?? DEFAULT_REVIEW_PANEL_CONFIG.thumbnailUrl,
    bannerUrl: raw?.bannerUrl ?? DEFAULT_REVIEW_PANEL_CONFIG.bannerUrl,
    accentColor:
      typeof raw?.accentColor === 'number'
        ? raw.accentColor
        : guildConfig?.globalAccentColor ?? DEFAULT_REVIEW_PANEL_CONFIG.accentColor,
  };
}

export async function syncReviewPanelInPlace(
  guild: Guild,
  client: BotClient,
  channelId: string,
  config: ReviewPanelConfig,
  mediaChanged = false,
) {
  const summary = client.reviewService
    ? await client.reviewService.getRatingSummary(guild.id)
    : { total: 0, verifiedCount: 0, average: 0, counts: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 } };
  const guildConfig = await client.guildConfigService?.getConfig(guild.id);

  const payload = buildReviewPanelCard(config, summary, guild.name, {
    guildId: guild.id,
    reviewOutputChannelId: guildConfig?.reviewChannelId,
  });
  const attachments = buildPanelSyncAttachments(
    [config.thumbnailUrl, config.bannerUrl],
    mediaChanged,
  );

  return client.panelService!.syncDiscordPanel({
    guild,
    panelKey: REVIEW_PANEL_KEY,
    channelId,
    payload: attachments.files ? { ...payload, files: attachments.files } : payload,
    fallbackFiles: attachments.fallbackFiles,
    clearAttachments: attachments.clearAttachments,
    metadata: config as unknown as Record<string, unknown>,
  });
}

export async function postPaymentProofMessage(input: {
  guild: Guild;
  client: BotClient;
  buyerUserId?: string | null;
  productTitle: string;
  productSlug: string;
  planLabel: string;
  amountText?: string | null;
  paymentMethod?: string | null;
  proofUrl?: string | null;
  files?: MessageCreateOptions['files'];
  notes?: string | null;
  anonymous?: boolean;
  verifiedByTag: string;
  confirmedAt?: Date;
  channelIdOverride?: string;
}): Promise<{ ok: true; channelId: string; messageId: string } | { ok: false; reason: string }> {
  const guildConfig = await input.client.guildConfigService?.getConfig(input.guild.id);
  const proofChannelId = input.channelIdOverride ?? guildConfig?.paymentProofChannelId;
  if (!proofChannelId) {
    return {
      ok: false,
      reason: 'No `payment_proof` channel is mapped yet. Run `/setup auto-detect` or `/setup channel`.',
    };
  }

  const channel = await input.guild.channels.fetch(proofChannelId).catch(() => null);
  if (!channel || !channel.isTextBased() || !('send' in channel)) {
    return {
      ok: false,
      reason: `Mapped payment proof channel <#${proofChannelId}> is not sendable.`,
    };
  }

  const resolvedFiles =
    input.files && input.files.length > 0
      ? input.files
      : input.client.mediaService && input.proofUrl
        ? await input.client.mediaService.resolveDiscordAttachments([input.proofUrl])
        : undefined;

  const card = buildPaymentProofCard({
    guildName: input.guild.name,
    buyerUserId: input.buyerUserId,
    productTitle: input.productTitle,
    productSlug: input.productSlug,
    planLabel: input.planLabel,
    amountText: input.amountText,
    paymentMethod: input.paymentMethod,
    proofUrl: input.proofUrl,
    notes: input.notes,
    anonymous: input.anonymous,
    verifiedByTag: input.verifiedByTag,
    accentColor: guildConfig?.globalAccentColor,
    confirmedAt: input.confirmedAt,
  });

  const sent = await channel.send({
    ...card,
    allowedMentions: { parse: [] },
    ...(resolvedFiles && resolvedFiles.length > 0 ? { files: resolvedFiles } : {}),
  });

  return { ok: true, channelId: proofChannelId, messageId: sent.id };
}

export async function grantClientOrderAndProof(input: {
  guild: Guild;
  client: BotClient;
  userId: string;
  productSlug: string;
  planLabel: string;
  durationRaw?: string | null;
  amountText?: string | null;
  paymentMethod?: string | null;
  ticketId?: number | null;
  licenseKey?: string | null;
  postProof?: boolean;
  proofUrl?: string | null;
  proofFiles?: MessageCreateOptions['files'];
  proofNotes?: string | null;
  anonymousProof?: boolean;
  verifiedByTag: string;
}): Promise<
  | {
      readonly ok: true;
      readonly order: OrderRow;
      readonly roleResult: RoleSyncResult | null;
      readonly proofChannelId: string | null;
      readonly proofMessageId: string | null;
    }
  | { readonly ok: false; readonly error: string }
> {
  if (!input.client.orderService || !input.client.guildConfigService) {
    return { ok: false, error: 'Database services are not available.' };
  }

  const duration = parseOrderDuration(input.durationRaw);
  if (!duration.ok) {
    return { ok: false, error: duration.error };
  }

  const guildConfig = await input.client.guildConfigService.getConfig(input.guild.id);
  const product = input.client.productService
    ? await input.client.productService.getProduct(input.guild.id, input.productSlug)
    : null;

  const order = await input.client.orderService.createOrder({
    guildId: input.guild.id,
    userId: input.userId,
    productSlug: input.productSlug,
    planLabel: input.planLabel,
    amountText: input.amountText,
    paymentMethod: input.paymentMethod,
    ticketId: input.ticketId,
    licenseKey: input.licenseKey,
    expiresAt: duration.expiresAt,
  });

  let roleResult: RoleSyncResult | null = null;
  if (guildConfig?.clientRoleId) {
    roleResult = await assignClientRoleSafely(
      input.guild,
      input.userId,
      guildConfig.clientRoleId,
      `SANU Client Order #${order.id} (${order.productSlug})`,
    );
  }

  let proofChannelId: string | null = null;
  let proofMessageId: string | null = null;

  if (input.postProof) {
    const proofRes = await postPaymentProofMessage({
      guild: input.guild,
      client: input.client,
      buyerUserId: input.userId,
      productTitle: product?.title ?? order.productSlug.toUpperCase(),
      productSlug: order.productSlug,
      planLabel: order.planLabel,
      amountText: order.amountText,
      paymentMethod: order.paymentMethod,
      proofUrl: input.proofUrl,
      files: input.proofFiles,
      notes: input.proofNotes,
      anonymous: input.anonymousProof,
      verifiedByTag: input.verifiedByTag,
    });

    if (proofRes.ok) {
      proofChannelId = proofRes.channelId;
      proofMessageId = proofRes.messageId;
      await input.client.orderService.updateProofMessageId(input.guild.id, order.id, proofRes.messageId);
    }
  }

  return {
    ok: true,
    order,
    roleResult,
    proofChannelId,
    proofMessageId,
  };
}

export async function submitAndPublishReview(input: {
  guild: Guild;
  client: BotClient;
  userId: string;
  username: string;
  avatarUrl: string;
  productSlug: string;
  rating: number;
  comment: string;
}): Promise<
  | { readonly ok: true; readonly review: ReviewRow; readonly reviewChannelId: string }
  | { readonly ok: false; readonly reason: string }
> {
  if (!input.client.reviewService || !input.client.guildConfigService) {
    return { ok: false, reason: 'Database services are not available.' };
  }

  const guildConfig = await input.client.guildConfigService.getConfig(input.guild.id);
  const reviewChannelId = guildConfig?.reviewChannelId;
  if (!reviewChannelId) {
    return {
      ok: false,
      reason: 'No `review` channel is mapped yet. Ask staff to run `/setup auto-detect` or `/setup channel`.',
    };
  }

  const channel = await input.guild.channels.fetch(reviewChannelId).catch(() => null);
  if (!channel || !channel.isTextBased() || !('send' in channel)) {
    return {
      ok: false,
      reason: `Mapped review channel <#${reviewChannelId}> is not sendable.`,
    };
  }

  const verifiedBuyer = input.client.orderService
    ? await input.client.orderService.hasVerifiedPurchase(
        input.guild.id,
        input.userId,
        input.productSlug,
      )
    : false;

  const product = input.client.productService
    ? await input.client.productService.getProduct(input.guild.id, input.productSlug)
    : null;

  const created = await input.client.reviewService.createReview({
    guildId: input.guild.id,
    userId: input.userId,
    productSlug: input.productSlug,
    rating: input.rating,
    comment: input.comment,
    verifiedBuyer,
  });

  const card = buildClientReviewCard({
    review: created,
    productTitle: product?.title ?? (created.productSlug === 'general' ? 'INDRA Store & Service' : created.productSlug.toUpperCase()),
    authorName: input.username,
    authorAvatarUrl: input.avatarUrl,
    guildName: input.guild.name,
    accentColor: guildConfig?.globalAccentColor,
  });

  const sent = await channel.send({
    ...card,
    allowedMentions: { parse: [] },
  });

  const updated =
    (await input.client.reviewService.updateMessageId(input.guild.id, created.id, sent.id)) ??
    created;

  // Refresh the Leave-a-Review panel wherever it is posted (#leave-a-review or configured channel)
  try {
    const existingPanel = await input.client.panelService?.getPanel(input.guild.id, REVIEW_PANEL_KEY);
    if (existingPanel && existingPanel.channelId && existingPanel.channelId !== 'pending' && existingPanel.messageId) {
      const panelConfig = await loadReviewPanelConfig(input.client, input.guild.id);
      await syncReviewPanelInPlace(input.guild, input.client, existingPanel.channelId, panelConfig, false);
    }
  } catch (error) {
    logger.warn('Reviews', `Could not refresh review summary panel for guild ${input.guild.id}`, error);
  }

  return {
    ok: true,
    review: updated,
    reviewChannelId,
  };
}

/**
 * Sweep due expired orders across all guilds and remove Client Role only if the user has no other active orders.
 */
export async function runOrderExpirySweep(
  client: BotClient,
  now = new Date(),
): Promise<{ expiredCount: number; rolesRemoved: number }> {
  if (!client.orderService || !client.guildConfigService) {
    return { expiredCount: 0, rolesRemoved: 0 };
  }

  const due = await client.orderService.findDueExpiredActiveOrders(now);
  if (due.length === 0) {
    return { expiredCount: 0, rolesRemoved: 0 };
  }

  await client.orderService.markOrdersExpired(due.map((o) => o.id));

  const seenUsers = new Set<string>();
  let rolesRemoved = 0;

  for (const order of due) {
    const key = `${order.guildId}:${order.userId}`;
    if (seenUsers.has(key)) {
      continue;
    }
    seenUsers.add(key);

    try {
      const stillActive = await client.orderService.hasAnyActiveOrder(order.guildId, order.userId, now);
      if (stillActive) {
        continue;
      }

      const guildConfig = await client.guildConfigService.getConfig(order.guildId);
      if (!guildConfig?.clientRoleId) {
        continue;
      }

      const guild = await client.guilds.fetch(order.guildId).catch(() => null);
      if (!guild) {
        continue;
      }

      const res = await removeClientRoleSafely(
        guild,
        order.userId,
        guildConfig.clientRoleId,
        'SANU License Expired (no active orders remaining)',
      );
      if (res.ok && res.status === 'removed') {
        rolesRemoved += 1;
      }
    } catch (error) {
      logger.warn('Orders', `Expiry role cleanup failed for ${key}`, error);
    }
  }

  return { expiredCount: due.length, rolesRemoved };
}

export function startOrderExpiryScheduler(
  client: BotClient,
  intervalMs = 5 * 60 * 1000,
): { stop(): void } {
  let running = false;

  const tick = async (): Promise<void> => {
    if (running) {
      return;
    }
    running = true;
    try {
      const res = await runOrderExpirySweep(client);
      if (res.expiredCount > 0) {
        logger.info(
          'Orders',
          `Expiry sweep processed ${res.expiredCount} expired order(s); removed ${res.rolesRemoved} Client role(s).`,
        );
      }
    } catch (error) {
      logger.error('Orders', 'Expiry sweep tick failed', error);
    } finally {
      running = false;
    }
  };

  const startupTimer = setTimeout(() => {
    void tick();
  }, 15_000);
  startupTimer.unref();

  const timer = setInterval(() => {
    void tick();
  }, intervalMs);
  timer.unref();

  return {
    stop() {
      clearTimeout(startupTimer);
      clearInterval(timer);
    },
  };
}
