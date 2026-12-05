import { ChannelType, type Guild, type MessageCreateOptions } from 'discord.js';
import {
  dispatchWelcomeMessage,
  loadWelcomeConfig,
  WELCOME_PANEL_KEY,
} from '../events/guildMemberAdd.js';
import {
  loadTicketPanelConfig,
  TICKET_PANEL_KEY,
} from '../commands/admin/ticket.js';
import { ensureDedicatedMusicChannel } from '../commands/music/channelManager.js';
import { ensureReviewSubmitChannel } from '../commands/general/review.js';
import { syncNowPlayingMessage } from '../commands/music/handlers.js';
import type { BotClient } from '../types/bot.js';
import { INDRA_COLORS } from '../utils/cardBuilder.js';
import {
  deliverProductToMember,
  type ProductDeliveryOutcome,
} from './deliveryService.js';
import {
  buildAnnouncementCard,
  buildGuideCard,
  buildLinksCard,
  buildRulesCard,
  DEFAULT_LINKS_CONFIG,
  DEFAULT_RULES_CONFIG,
  type LinkDirectoryItem,
  type LinksPanelConfig,
  type RulesPanelConfig,
} from '../utils/landingCards.js';
import { clearRenderedCardCache } from '../utils/musicCardRenderer.js';
import {
  approveGiveawayClaimByStaff,
  ensureGiveawayChannel,
  rejectGiveawayClaimByStaff,
  syncGiveawayDiscordMessage,
} from './giveawayWorkflow.js';
import { buildPanelSyncAttachments } from '../utils/mediaHelper.js';
import { isValidFilterKey, normalizeMusicCardStyle } from './musicService.js';
import { buildProductCard } from '../utils/shopCards.js';
import { buildTicketPanelCard } from '../utils/ticketCards.js';
import { toSlug } from '../utils/validation.js';
import {
  assignClientRoleSafely,
  grantClientOrderAndProof,
  loadReviewPanelConfig,
  postPaymentProofMessage,
  removeClientRoleSafely,
  REVIEW_PANEL_KEY,
  runOrderExpirySweep,
  syncReviewPanelInPlace,
} from './orderWorkflow.js';

async function loadStoredRulesConfig(client: BotClient, guildId: string): Promise<RulesPanelConfig> {
  const guildConfig = await client.guildConfigService?.getConfig(guildId);
  const panel = await client.panelService?.getPanel(guildId, 'rules');
  const raw = panel?.payloadJson as Partial<RulesPanelConfig> | undefined;
  return {
    title: typeof raw?.title === 'string' && raw.title.trim() ? raw.title : DEFAULT_RULES_CONFIG.title,
    subtitle:
      typeof raw?.subtitle === 'string' && raw.subtitle.trim()
        ? raw.subtitle
        : DEFAULT_RULES_CONFIG.subtitle,
    eyebrow: typeof raw?.eyebrow === 'string' ? raw.eyebrow : null,
    sectionHeading: typeof raw?.sectionHeading === 'string' ? raw.sectionHeading : null,
    rulesText:
      typeof raw?.rulesText === 'string' && raw.rulesText.trim()
        ? raw.rulesText
        : DEFAULT_RULES_CONFIG.rulesText,
    footerText: typeof raw?.footerText === 'string' ? raw.footerText : null,
    thumbnailUrl: raw?.thumbnailUrl ?? DEFAULT_RULES_CONFIG.thumbnailUrl,
    bannerUrl: raw?.bannerUrl ?? DEFAULT_RULES_CONFIG.bannerUrl,
    accentColor:
      typeof raw?.accentColor === 'number'
        ? raw.accentColor
        : guildConfig?.globalAccentColor ?? DEFAULT_RULES_CONFIG.accentColor,
    pingMode: raw?.pingMode ?? 'none',
    buttons: Array.isArray(raw?.buttons) ? raw.buttons : [],
  };
}

async function loadStoredLinksConfig(client: BotClient, guildId: string): Promise<LinksPanelConfig> {
  const guildConfig = await client.guildConfigService?.getConfig(guildId);
  const panel = await client.panelService?.getPanel(guildId, 'links');
  const raw = panel?.payloadJson as Partial<LinksPanelConfig> | undefined;
  return {
    title: typeof raw?.title === 'string' && raw.title.trim() ? raw.title : DEFAULT_LINKS_CONFIG.title,
    eyebrow: typeof raw?.eyebrow === 'string' ? raw.eyebrow : null,
    description:
      typeof raw?.description === 'string' && raw.description.trim()
        ? raw.description
        : DEFAULT_LINKS_CONFIG.description,
    footerText: typeof raw?.footerText === 'string' ? raw.footerText : null,
    pingMembers:
      typeof raw?.pingMembers === 'boolean' ? raw.pingMembers : DEFAULT_LINKS_CONFIG.pingMembers,
    thumbnailUrl: raw?.thumbnailUrl ?? DEFAULT_LINKS_CONFIG.thumbnailUrl,
    bannerUrl: raw?.bannerUrl ?? DEFAULT_LINKS_CONFIG.bannerUrl,
    accentColor:
      typeof raw?.accentColor === 'number'
        ? raw.accentColor
        : guildConfig?.globalAccentColor ?? DEFAULT_LINKS_CONFIG.accentColor,
    items: Array.isArray(raw?.items) ? (raw.items as LinkDirectoryItem[]) : [],
  };
}

async function resolveTargetGuild(client: BotClient, guildId: string): Promise<Guild> {
  const guild = client.guilds.cache.get(guildId) ?? (await client.guilds.fetch(guildId));
  if (!guild) {
    throw new Error(`Discord guild ${guildId} not found or bot is not in this server.`);
  }
  return guild;
}

export async function listGuildEntitiesForDashboard(client: BotClient, guildId: string) {
  const guild = await resolveTargetGuild(client, guildId);
  await guild.channels.fetch();
  await guild.roles.fetch();

  const channels = [...guild.channels.cache.values()]
    .map((ch) => ({
      id: ch.id,
      name: ch.name,
      type: ch.type,
      kind:
        ch.type === ChannelType.GuildCategory
          ? 'category'
          : ch.type === ChannelType.GuildVoice || ch.type === ChannelType.GuildStageVoice
            ? 'voice'
            : ch.isTextBased()
              ? 'text'
              : 'other',
      parentId: ch.parentId ?? null,
      parentName: ch.parent?.name ?? null,
      position: 'position' in ch && typeof ch.position === 'number' ? ch.position : 0,
    }))
    .sort((a, b) => a.position - b.position);

  const roles = [...guild.roles.cache.values()]
    .filter((r) => r.id !== guild.id && !r.managed)
    .map((r) => ({
      id: r.id,
      name: r.name,
      hexColor: r.hexColor,
      position: r.position,
    }))
    .sort((a, b) => b.position - a.position);

  const iconUrl = guild.iconURL({ extension: 'png', size: 128 });
  return {
    guild: {
      id: guild.id,
      name: guild.name,
      memberCount: guild.memberCount,
      iconUrl,
    },
    channels,
    roles,
  };
}

export async function createDashboardChannel(
  client: BotClient,
  input: {
    guildId: string;
    name: string;
    parentId?: string | null;
    topic?: string | null;
  },
) {
  const guild = await resolveTargetGuild(client, input.guildId);
  const cleanName = toSlug(input.name) || 'showcase';
  const created = await guild.channels.create({
    name: cleanName,
    type: ChannelType.GuildText,
    parent: input.parentId ?? undefined,
    topic: input.topic ?? undefined,
    reason: 'Created from SANU Web Dashboard',
  });
  return {
    id: created.id,
    name: created.name,
    parentId: created.parentId ?? null,
  };
}

export async function syncPanelFromDashboard(
  client: BotClient,
  guildId: string,
  panelKey: 'rules' | 'links' | 'ticket-panel' | 'review-panel' | 'welcome-test',
  mediaChanged = true,
) {
  if (!client.guildConfigService || !client.panelService) {
    throw new Error('GuildConfig/Panel services are unavailable.');
  }
  client.guildConfigService.invalidateCache(guildId);
  const guild = await resolveTargetGuild(client, guildId);
  const guildConfig = await client.guildConfigService.getConfig(guildId);

  if (panelKey === 'welcome-test') {
    const meOwner = client.env?.BOT_OWNER_IDS?.[0] ?? guild.ownerId;
    const member =
      (await guild.members.fetch(meOwner).catch(() => null)) ??
      (await guild.members.fetch(guild.ownerId));
    const ok = await dispatchWelcomeMessage(member, client);
    if (!ok) {
      throw new Error('Welcome channel is missing or not sendable.');
    }
    return { ok: true, panelKey, channelId: guildConfig?.welcomeChannelId ?? null };
  }

  if (panelKey === 'rules') {
    const channelId = guildConfig?.rulesChannelId;
    if (!channelId) throw new Error('Map the Rules channel first.');
    const config = await loadStoredRulesConfig(client, guildId);
    let pingText: string | undefined;
    let allowedMentions: MessageCreateOptions['allowedMentions'] | undefined;
    if (config.pingMode === 'everyone') {
      pingText = '@everyone';
      allowedMentions = { parse: ['everyone'] };
    } else if (config.pingMode === 'members' && guildConfig?.memberRoleId) {
      pingText = `<@&${guildConfig.memberRoleId}>`;
      allowedMentions = { roles: [guildConfig.memberRoleId] };
    } else if (config.pingMode === 'clients' && guildConfig?.clientRoleId) {
      pingText = `<@&${guildConfig.clientRoleId}>`;
      allowedMentions = { roles: [guildConfig.clientRoleId] };
    }
    const payload = buildRulesCard(config, new Date(), pingText);
    const attachments = buildPanelSyncAttachments(
      [config.thumbnailUrl, config.bannerUrl],
      mediaChanged,
    );
    return client.panelService.syncDiscordPanel({
      guild,
      panelKey: 'rules',
      channelId,
      payload: {
        ...payload,
        ...(allowedMentions ? { allowedMentions } : {}),
        ...(attachments.files ? { files: attachments.files } : {}),
      },
      fallbackFiles: attachments.fallbackFiles,
      clearAttachments: attachments.clearAttachments,
      metadata: config as unknown as Record<string, unknown>,
    });
  }

  if (panelKey === 'links') {
    const channelId = guildConfig?.linksChannelId;
    if (!channelId) throw new Error('Map the Websites & Links channel first.');
    const config = await loadStoredLinksConfig(client, guildId);
    const payload = buildLinksCard(config, guildConfig?.memberRoleId, new Date());
    const attachments = buildPanelSyncAttachments(
      [config.thumbnailUrl, config.bannerUrl],
      mediaChanged,
    );
    return client.panelService.syncDiscordPanel({
      guild,
      panelKey: 'links',
      channelId,
      payload: attachments.files ? { ...payload, files: attachments.files } : payload,
      fallbackFiles: attachments.fallbackFiles,
      clearAttachments: attachments.clearAttachments,
      metadata: config as unknown as Record<string, unknown>,
    });
  }

  if (panelKey === 'ticket-panel') {
    const channelId = guildConfig?.ticketChannelId;
    if (!channelId) throw new Error('Map the Ticket Support channel first.');
    const config = await loadTicketPanelConfig(client, guildId);
    const payload = buildTicketPanelCard(config, guildConfig?.staffRoleIds ?? []);
    const attachments = buildPanelSyncAttachments(
      [config.thumbnailUrl, config.bannerUrl],
      mediaChanged,
    );
    return client.panelService.syncDiscordPanel({
      guild,
      panelKey: TICKET_PANEL_KEY,
      channelId,
      payload: attachments.files ? { ...payload, files: attachments.files } : payload,
      fallbackFiles: attachments.fallbackFiles,
      clearAttachments: attachments.clearAttachments,
      metadata: config as unknown as Record<string, unknown>,
    });
  }

  // review-panel: auto-create #⭐ʟᴇᴀᴠᴇ-ᴀ-ʀᴇᴠɪᴇᴡ beside #💬ᴄʟɪᴇɴᴛ-ʀᴇᴠɪᴇᴡ when unmapped
  let channelId = guildConfig?.reviewSubmitChannelId ?? null;
  if (!channelId) {
    const ensured = await ensureReviewSubmitChannel(guild, client, guildConfig ?? null);
    if (ensured.ok) {
      channelId = ensured.channelId;
    } else {
      channelId = guildConfig?.reviewChannelId ?? null;
    }
  }
  if (!channelId) {
    throw new Error('Map either the Leave-Review or Client-Review channel first.');
  }
  const config = await loadReviewPanelConfig(client, guildId);
  return syncReviewPanelInPlace(guild, client, channelId, config, mediaChanged);
}

export async function syncShopFromDashboard(
  client: BotClient,
  input: {
    guildId: string;
    slug: string;
    channelId?: string | null;
    newChannelName?: string | null;
    newChannelParentId?: string | null;
  },
) {
  if (!client.productService || !client.panelService || !client.guildConfigService) {
    throw new Error('Shop/Panel services unavailable.');
  }
  client.guildConfigService.invalidateCache(input.guildId);
  client.productService.clearCache();
  const guild = await resolveTargetGuild(client, input.guildId);
  const product = await client.productService.getProduct(input.guildId, input.slug);
  if (!product) {
    throw new Error(`Product "${input.slug}" does not exist.`);
  }

  let guildConfig = await client.guildConfigService.getConfig(input.guildId);
  let targetChannelId =
    input.channelId ??
    guildConfig?.shopChannels[product.slug] ??
    product.channelId ??
    null;

  if (input.newChannelName?.trim()) {
    // Infer Shop category from existing shop channel if parent not specified
    let fallbackParent = input.newChannelParentId ?? null;
    if (!fallbackParent && guildConfig) {
      const anyShopId = Object.values(guildConfig.shopChannels)[0];
      if (anyShopId) {
        const ref = await guild.channels.fetch(anyShopId).catch(() => null);
        fallbackParent = ref?.parentId ?? null;
      }
    }
    const created = await createDashboardChannel(client, {
      guildId: input.guildId,
      name: input.newChannelName.trim(),
      parentId: fallbackParent,
      topic: `🛒 Showcase & checkout for ${product.title}`,
    });
    targetChannelId = created.id;
  }

  if (!targetChannelId) {
    throw new Error('Choose a target Discord channel or provide a new channel name to post.');
  }

  await client.guildConfigService.setChannelSlot(
    input.guildId,
    `shop:${product.slug}` as `shop:external-max`,
    targetChannelId,
  );
  guildConfig = await client.guildConfigService.getConfig(input.guildId);

  const payload = buildProductCard(product, guild.id, guildConfig);
  const attachments = buildPanelSyncAttachments(
    [product.thumbnailUrl, product.bannerUrl],
    true,
  );
  const res = await client.panelService.syncDiscordPanel({
    guild,
    panelKey: `shop:${product.slug}`,
    channelId: targetChannelId,
    payload: attachments.files ? { ...payload, files: attachments.files } : payload,
    fallbackFiles: attachments.fallbackFiles,
    clearAttachments: attachments.clearAttachments,
    metadata: { slug: product.slug },
  });

  await client.productService.updateMessageRef(
    input.guildId,
    product.slug,
    res.channelId,
    res.messageId,
  );
  return res;
}

export async function deleteShopFromDashboard(
  client: BotClient,
  guildId: string,
  slug: string,
  deleteDb = false,
) {
  if (!client.productService || !client.panelService) {
    throw new Error('Shop/Panel services unavailable.');
  }
  const guild = await resolveTargetGuild(client, guildId);
  const product = await client.productService.getProduct(guildId, slug);
  const panel = await client.panelService.getPanel(guildId, `shop:${slug}`);

  const channelId = panel?.channelId ?? product?.channelId;
  const messageId = panel?.messageId ?? product?.messageId;

  if (channelId && messageId) {
    const ch = await guild.channels.fetch(channelId).catch(() => null);
    if (ch && ch.isTextBased() && 'messages' in ch) {
      await ch.messages.fetch(messageId).then((m) => m.delete()).catch(() => undefined);
    }
  }
  await client.panelService.deletePanel(guildId, `shop:${slug}`);
  if (deleteDb) {
    await client.productService.deleteProduct(guildId, slug);
  } else if (product) {
    await client.productService.updateMessageRef(guildId, slug, '', '');
  }
  return { ok: true, slug };
}

export async function syncGuideFromDashboard(
  client: BotClient,
  input: {
    guildId: string;
    slug: string;
    channelId?: string | null;
    newChannelName?: string | null;
    newChannelParentId?: string | null;
  },
) {
  if (!client.guideService || !client.panelService || !client.guildConfigService) {
    throw new Error('Guide/Panel services unavailable.');
  }
  client.guildConfigService.invalidateCache(input.guildId);
  client.guideService.clearCache();
  const guild = await resolveTargetGuild(client, input.guildId);
  const guide = await client.guideService.getGuide(input.guildId, input.slug);
  if (!guide) {
    throw new Error(`Guide "${input.slug}" does not exist.`);
  }

  let guildConfig = await client.guildConfigService.getConfig(input.guildId);
  let targetChannelId =
    input.channelId ??
    guildConfig?.guideChannels[guide.slug] ??
    guide.channelId ??
    null;

  if (input.newChannelName?.trim()) {
    let fallbackParent = input.newChannelParentId ?? null;
    if (!fallbackParent && guildConfig) {
      const anyGuideId = Object.values(guildConfig.guideChannels)[0];
      if (anyGuideId) {
        const ref = await guild.channels.fetch(anyGuideId).catch(() => null);
        fallbackParent = ref?.parentId ?? null;
      }
    }
    const created = await createDashboardChannel(client, {
      guildId: input.guildId,
      name: input.newChannelName.trim(),
      parentId: fallbackParent,
      topic: `📘 ${guide.title}`,
    });
    targetChannelId = created.id;
  }

  if (!targetChannelId) {
    throw new Error('Choose a target Discord channel or provide a new channel name for this guide.');
  }

  await client.guildConfigService.setChannelSlot(
    input.guildId,
    `guide:${guide.slug}` as `guide:requirements`,
    targetChannelId,
  );
  guildConfig = await client.guildConfigService.getConfig(input.guildId);

  const pingSetting = guide.layoutConfigJson?.pingTarget?.trim() ?? '';
  let pingText: string | undefined;
  let allowedMentions: MessageCreateOptions['allowedMentions'] | undefined;
  if (pingSetting === 'everyone') {
    pingText = '@everyone';
    allowedMentions = { parse: ['everyone'] };
  } else if (pingSetting === 'members' && guildConfig?.memberRoleId) {
    pingText = `<@&${guildConfig.memberRoleId}>`;
    allowedMentions = { roles: [guildConfig.memberRoleId] };
  } else if (pingSetting === 'clients' && guildConfig?.clientRoleId) {
    pingText = `<@&${guildConfig.clientRoleId}>`;
    allowedMentions = { roles: [guildConfig.clientRoleId] };
  } else if (/^\d{17,20}$/.test(pingSetting)) {
    pingText = `<@&${pingSetting}>`;
    allowedMentions = { roles: [pingSetting] };
  }

  const payload = buildGuideCard(guide, pingText);
  const attachments = buildPanelSyncAttachments([guide.thumbnailUrl, guide.bannerUrl], true);
  const res = await client.panelService.syncDiscordPanel({
    guild,
    panelKey: `guide:${guide.slug}`,
    channelId: targetChannelId,
    payload: {
      ...payload,
      ...(allowedMentions ? { allowedMentions } : {}),
      ...(attachments.files ? { files: attachments.files } : {}),
    },
    fallbackFiles: attachments.fallbackFiles,
    clearAttachments: attachments.clearAttachments,
    metadata: { slug: guide.slug },
  });

  await client.guideService.updateMessageRef(
    input.guildId,
    guide.slug,
    res.channelId,
    res.messageId,
  );
  return res;
}

export async function postAnnouncementFromDashboard(
  client: BotClient,
  input: {
    guildId: string;
    channelId?: string | null;
    title: string;
    message: string;
    tag?: string;
    thumbnailUrl?: string | null;
    bannerUrl?: string | null;
    footerText?: string | null;
    buttons?: LinkDirectoryItem[];
    pingMode?: 'none' | 'members' | 'clients' | 'everyone';
    accentColor?: number;
    authorTag?: string;
  },
) {
  if (!client.guildConfigService) {
    throw new Error('GuildConfig service unavailable.');
  }
  const guild = await resolveTargetGuild(client, input.guildId);
  const guildConfig = await client.guildConfigService.getConfig(input.guildId);
  const targetChannelId = input.channelId ?? guildConfig?.announcementChannelId;
  if (!targetChannelId) {
    throw new Error('No announcement channel selected or mapped.');
  }

  const ch = await guild.channels.fetch(targetChannelId).catch(() => null);
  if (!ch || !ch.isTextBased() || !('send' in ch)) {
    throw new Error(`Channel <#${targetChannelId}> is not sendable.`);
  }

  let pingText: string | undefined;
  let allowedMentions: MessageCreateOptions['allowedMentions'] = { parse: [] };
  if (input.pingMode === 'everyone') {
    pingText = '@everyone';
    allowedMentions = { parse: ['everyone'] };
  } else if (input.pingMode === 'members' && guildConfig?.memberRoleId) {
    pingText = `<@&${guildConfig.memberRoleId}>`;
    allowedMentions = { roles: [guildConfig.memberRoleId] };
  } else if (input.pingMode === 'clients' && guildConfig?.clientRoleId) {
    pingText = `<@&${guildConfig.clientRoleId}>`;
    allowedMentions = { roles: [guildConfig.clientRoleId] };
  }

  const card = buildAnnouncementCard({
    title: input.title,
    message: input.message,
    tag: input.tag || 'ANNOUNCEMENT',
    thumbnailUrl: input.thumbnailUrl ?? null,
    imageUrl: input.bannerUrl ?? undefined,
    footerText: input.footerText ?? null,
    buttons: Array.isArray(input.buttons) ? input.buttons : [],
    accentColor: input.accentColor ?? guildConfig?.globalAccentColor ?? INDRA_COLORS.RED,
    pingText,
    authorTag: input.authorTag || 'SANU Dashboard',
  });

  const dbFiles = client.mediaService
    ? await client.mediaService.resolveDiscordAttachments([input.thumbnailUrl, input.bannerUrl])
    : [];

  const sent = await ch.send({
    ...card,
    allowedMentions,
    ...(dbFiles.length > 0 ? { files: dbFiles } : {}),
  });

  return { ok: true, channelId: targetChannelId, messageId: sent.id };
}

export async function postProofFromDashboard(
  client: BotClient,
  input: {
    guildId: string;
    buyerUserId?: string | null;
    productSlug: string;
    planLabel: string;
    amountText?: string | null;
    paymentMethod?: string | null;
    proofUrl?: string | null;
    notes?: string | null;
    anonymous?: boolean;
    verifiedByTag?: string;
  },
) {
  const guild = await resolveTargetGuild(client, input.guildId);
  const product = client.productService
    ? await client.productService.getProduct(input.guildId, input.productSlug)
    : null;
  const dbFiles = client.mediaService
    ? await client.mediaService.resolveDiscordAttachments([input.proofUrl])
    : [];

  const res = await postPaymentProofMessage({
    guild,
    client,
    buyerUserId: input.buyerUserId ?? null,
    productTitle: product?.title ?? input.productSlug.toUpperCase(),
    productSlug: input.productSlug,
    planLabel: input.planLabel,
    amountText: input.amountText ?? null,
    paymentMethod: input.paymentMethod ?? null,
    proofUrl: input.proofUrl ?? null,
    files: dbFiles.length > 0 ? dbFiles : undefined,
    notes: input.notes ?? null,
    anonymous: input.anonymous ?? false,
    verifiedByTag: input.verifiedByTag || 'Dashboard Staff',
  });

  if (!res.ok) {
    throw new Error(res.reason);
  }
  return res;
}

export async function manageOrderFromDashboard(
  client: BotClient,
  input: {
    guildId: string;
    action: 'grant' | 'renew' | 'revoke' | 'sweep' | 'deliver';
    orderId?: number;
    userId?: string;
    productSlug?: string;
    planLabel?: string;
    durationRaw?: string;
    amountText?: string | null;
    paymentMethod?: string | null;
    postProof?: boolean;
    proofUrl?: string | null;
    ticketId?: number | null;
    ticketChannelId?: string | null;
    licenseKey?: string | null;
    customMessage?: string | null;
    deliverProduct?: boolean;
    deliveryTarget?: string | null;
    deliveredByTag?: string | null;
  },
) {
  if (!client.orderService || !client.guildConfigService) {
    throw new Error('Order/Config services unavailable.');
  }
  const guild = await resolveTargetGuild(client, input.guildId);
  const guildConfig = await client.guildConfigService.getConfig(input.guildId);

  if (input.action === 'sweep') {
    return runOrderExpirySweep(client);
  }

  if (input.action === 'deliver') {
    const existingOrder = input.orderId
      ? await client.orderService.getOrderById(input.guildId, input.orderId)
      : null;
    const targetUserId = input.userId || existingOrder?.userId;
    const targetSlug = input.productSlug || existingOrder?.productSlug;
    if (!targetUserId || !targetSlug) {
      throw new Error('orderId (or userId + productSlug) is required to deliver a product.');
    }
    const product = client.productService
      ? await client.productService.getProduct(input.guildId, targetSlug)
      : null;
    if (!product) {
      throw new Error(`Product "${targetSlug}" was not found.`);
    }

    const delivered = await deliverProductToMember(client, {
      guild,
      product,
      userId: targetUserId,
      deliveryType: existingOrder ? 'paid_order' : 'manual_deliver',
      deliveredBy: input.deliveredByTag || 'Dashboard Admin',
      order: existingOrder,
      ticketId: input.ticketId ?? existingOrder?.ticketId ?? null,
      ticketChannelId: input.ticketChannelId ?? null,
      licenseKey: input.licenseKey ?? existingOrder?.licenseKey ?? null,
      customMessage: input.customMessage ?? null,
      overrideTarget: input.deliveryTarget ?? null,
    });
    if (!delivered.ok) {
      throw new Error(delivered.error || 'Could not deliver product package.');
    }
    return {
      ok: true,
      delivered,
    };
  }

  if (input.action === 'grant') {
    if (!input.userId || !input.productSlug || !input.planLabel) {
      throw new Error('userId, productSlug, and planLabel are required to grant an order.');
    }
    const dbFiles = client.mediaService
      ? await client.mediaService.resolveDiscordAttachments([input.proofUrl])
      : [];
    const res = await grantClientOrderAndProof({
      guild,
      client,
      userId: input.userId,
      productSlug: input.productSlug,
      planLabel: input.planLabel,
      durationRaw: input.durationRaw ?? '30d',
      amountText: input.amountText ?? null,
      paymentMethod: input.paymentMethod ?? null,
      ticketId: input.ticketId ?? null,
      licenseKey: input.licenseKey ?? null,
      postProof: Boolean(input.postProof),
      proofUrl: input.proofUrl ?? null,
      proofFiles: dbFiles.length > 0 ? dbFiles : undefined,
      verifiedByTag: input.deliveredByTag || 'Dashboard Admin',
    });
    if (!res.ok) {
      throw new Error(res.error);
    }

    let deliveryOutcome: ProductDeliveryOutcome | null = null;
    if (input.deliverProduct !== false && client.productService) {
      const product = await client.productService.getProduct(input.guildId, input.productSlug);
      const hasDeliverable = Boolean(
        product &&
          (product.packageUrl ||
            product.packageNotes?.trim() ||
            input.licenseKey?.trim() ||
            input.customMessage?.trim()),
      );
      if (product && hasDeliverable) {
        deliveryOutcome = await deliverProductToMember(client, {
          guild,
          product,
          userId: input.userId,
          deliveryType: 'paid_order',
          deliveredBy: input.deliveredByTag || 'Dashboard Admin',
          order: res.order,
          ticketId: input.ticketId ?? null,
          ticketChannelId: input.ticketChannelId ?? null,
          licenseKey: input.licenseKey ?? null,
          customMessage: input.customMessage ?? null,
          overrideTarget: input.deliveryTarget ?? null,
        });
      }
    }

    if (input.ticketId && client.ticketService) {
      const t = await client.ticketService.getTicketById(input.guildId, input.ticketId);
      if (t && t.status === 'open') {
        await client.ticketService
          .claimTicket(input.guildId, input.ticketId, input.deliveredByTag || 'Dashboard Admin')
          .catch(() => undefined);
      }
    }

    return {
      ...res,
      delivery: deliveryOutcome,
    };
  }

  if (input.action === 'renew') {
    if (!input.orderId) throw new Error('orderId is required for renew.');
    const updated = await client.orderService.renewOrder(
      input.guildId,
      input.orderId,
      input.durationRaw ?? '30d',
    );
    if (guildConfig?.clientRoleId) {
      await assignClientRoleSafely(
        guild,
        updated.userId,
        guildConfig.clientRoleId,
        `Renewed Order #${updated.id} via Dashboard`,
      );
    }
    return { ok: true, order: updated };
  }

  if (input.action === 'revoke') {
    if (!input.orderId) throw new Error('orderId is required for revoke.');
    const existing = await client.orderService.getOrderById(input.guildId, input.orderId);
    if (!existing) throw new Error(`Order #${input.orderId} not found.`);
    await client.orderService.revokeOrder(input.guildId, existing.id);
    const stillActive = await client.orderService.hasAnyActiveOrder(input.guildId, existing.userId);
    if (!stillActive && guildConfig?.clientRoleId) {
      await removeClientRoleSafely(
        guild,
        existing.userId,
        guildConfig.clientRoleId,
        `Revoked Order #${existing.id} via Dashboard`,
      );
    }
    return { ok: true, orderId: existing.id, removedRole: !stillActive };
  }

  throw new Error(`Unsupported order action: ${input.action}`);
}

export async function deleteReviewFromDashboard(
  client: BotClient,
  guildId: string,
  reviewId: number,
) {
  if (!client.reviewService || !client.guildConfigService) {
    throw new Error('Review/Config services unavailable.');
  }
  const guild = await resolveTargetGuild(client, guildId);
  const guildConfig = await client.guildConfigService.getConfig(guildId);
  const deleted = await client.reviewService.deleteReview(guildId, reviewId);
  if (!deleted) {
    throw new Error(`Review #${reviewId} not found.`);
  }

  if (deleted.messageId && guildConfig?.reviewChannelId) {
    const ch = await guild.channels.fetch(guildConfig.reviewChannelId).catch(() => null);
    if (ch && ch.isTextBased() && 'messages' in ch) {
      await ch.messages.fetch(deleted.messageId).then((m) => m.delete()).catch(() => undefined);
    }
  }

  const panel = await client.panelService?.getPanel(guildId, REVIEW_PANEL_KEY);
  if (panel?.channelId && panel.channelId !== 'pending') {
    const cfg = await loadReviewPanelConfig(client, guildId);
    await syncReviewPanelInPlace(guild, client, panel.channelId, cfg, false);
  }

  return { ok: true, reviewId };
}

export async function syncMusicSettingsLive(client: BotClient, guildId: string) {
  if (!client.musicService) {
    return { ok: true, syncedLivePlayer: false };
  }
  const saved = await client.musicService.getSettings(guildId);
  const player = client.musicService.getPlayer(guildId);
  if (player && saved) {
    player.volumePercent = saved.defaultVolume;
    player.is247 = saved.twentyFourSeven;
    player.autoplay = saved.autoplay;
    player.currentFilter = isValidFilterKey(saved.defaultFilter) ? saved.defaultFilter : 'clear';
    player.cardBackgroundUrl = saved.cardBackgroundUrl ?? null;
    player.cardAccentColor = saved.cardAccentColor || '#8b5cf6';
    player.cardAnimated = saved.cardAnimated ?? false;
    player.cardStyle = normalizeMusicCardStyle(saved.cardStyle);
    player.enforceMusicChannel = saved.enforceMusicChannel ?? true;
    if (saved.textChannelId) {
      player.textChannelId = saved.textChannelId;
    }
    clearRenderedCardCache();
    if (player.current) {
      await syncNowPlayingMessage(client, player, 'edit-or-send');
    }
  }

  const guild = client.guilds.cache.get(guildId);
  if (guild) {
    await ensureDedicatedMusicChannel(guild, client).catch(() => undefined);
  }

  return { ok: true, syncedLivePlayer: Boolean(player) };
}

export async function applyAndSyncGlobalAccentColor(
  client: BotClient,
  guildId: string,
  colorInt: number,
) {
  if (!client.guildConfigService || !client.panelService) {
    throw new Error('Services unavailable.');
  }
  const updated = await client.guildConfigService.applyGlobalAccentColor(guildId, colorInt);
  client.productService?.clearCache();
  client.guideService?.clearCache();
  const synced: string[] = [];
  const errors: string[] = [];

  for (const key of ['rules', 'links', 'ticket-panel', 'review-panel'] as const) {
    const existing = await client.panelService.getPanel(guildId, key);
    if (existing?.channelId && existing.channelId !== 'pending') {
      try {
        await syncPanelFromDashboard(client, guildId, key, false);
        synced.push(key);
      } catch (err) {
        errors.push(`${key}: ${err instanceof Error ? err.message : 'failed'}`);
      }
    }
  }

  const productsList = (await client.productService?.listProducts(guildId)) ?? [];
  for (const prod of productsList) {
    if (prod.channelId && prod.messageId) {
      try {
        await syncShopFromDashboard(client, {
          guildId,
          slug: prod.slug,
          channelId: prod.channelId,
        });
        synced.push(`shop:${prod.slug}`);
      } catch (err) {
        errors.push(`shop:${prod.slug}: ${err instanceof Error ? err.message : 'failed'}`);
      }
    }
  }

  const guidesList = (await client.guideService?.listGuides(guildId)) ?? [];
  for (const g of guidesList) {
    if (g.channelId && g.messageId) {
      try {
        await syncGuideFromDashboard(client, {
          guildId,
          slug: g.slug,
          channelId: g.channelId,
        });
        synced.push(`guide:${g.slug}`);
      } catch (err) {
        errors.push(`guide:${g.slug}: ${err instanceof Error ? err.message : 'failed'}`);
      }
    }
  }

  await syncMusicSettingsLive(client, guildId).catch(() => undefined);
  synced.push('music');

  return {
    ok: true,
    globalAccentColor: updated.globalAccentColor,
    synced,
    errors,
  };
}

export async function ensureGiveawayChannelFromDashboard(client: BotClient, guildId: string) {
  client.guildConfigService?.invalidateCache(guildId);
  const guild = await resolveTargetGuild(client, guildId);
  const res = await ensureGiveawayChannel(guild, client);
  if (!res.ok) {
    throw new Error(res.reason);
  }
  return res;
}

export async function syncGiveawayFromDashboard(
  client: BotClient,
  input: {
    readonly guildId: string;
    readonly giveawayId?: number | null;
    readonly slug?: string | null;
    readonly channelId?: string | null;
  },
) {
  if (!client.giveawayService) {
    throw new Error('Giveaway service unavailable.');
  }
  client.guildConfigService?.invalidateCache(input.guildId);
  const guild = await resolveTargetGuild(client, input.guildId);

  let giveaway = input.giveawayId
    ? await client.giveawayService.getById(input.guildId, input.giveawayId)
    : input.slug
      ? await client.giveawayService.getBySlug(input.guildId, input.slug)
      : null;

  if (!giveaway) {
    throw new Error('Giveaway not found.');
  }

  if (input.channelId && input.channelId !== giveaway.channelId) {
    giveaway = await client.giveawayService.upsertGiveaway({
      guildId: input.guildId,
      id: giveaway.id,
      slug: giveaway.slug,
      title: giveaway.title,
      channelId: input.channelId,
    });
  }

  const syncRes = await syncGiveawayDiscordMessage(client, guild, giveaway);
  if (!syncRes.ok) {
    throw new Error(syncRes.reason);
  }

  return syncRes;
}

export async function deleteGiveawayFromDashboard(
  client: BotClient,
  input: {
    readonly guildId: string;
    readonly giveawayId: number;
    readonly deleteDb?: boolean;
  },
) {
  if (!client.giveawayService) {
    throw new Error('Giveaway service unavailable.');
  }
  const giveaway = await client.giveawayService.getById(input.guildId, input.giveawayId);
  if (giveaway) {
    const guild = await client.guilds.fetch(input.guildId).catch(() => null);
    if (guild && giveaway.channelId && giveaway.messageId) {
      const ch = await guild.channels.fetch(giveaway.channelId).catch(() => null);
      if (ch && ch.isTextBased() && 'messages' in ch) {
        await ch.messages.fetch(giveaway.messageId).then((m) => m.delete()).catch(() => undefined);
      }
    }
    await client.panelService?.deletePanel(input.guildId, `giveaway:${giveaway.slug}`);
    if (input.deleteDb !== false) {
      await client.giveawayService.deleteGiveaway(input.guildId, giveaway.id);
    }
  }
  return { ok: true, giveawayId: input.giveawayId };
}

export async function manageGiveawayClaimFromDashboard(
  client: BotClient,
  input: {
    readonly guildId: string;
    readonly claimId: number;
    readonly action: 'approve' | 'reject_retry' | 'reject_close';
    readonly actorTag?: string;
    readonly reason?: string;
  },
) {
  const guild = await resolveTargetGuild(client, input.guildId);
  const actorTag = input.actorTag?.trim() || 'Dashboard Admin';

  if (input.action === 'approve') {
    const res = await approveGiveawayClaimByStaff({
      client,
      guild,
      claimId: input.claimId,
      reviewedBy: actorTag,
    });
    if (!res.ok) {
      throw new Error(res.reason);
    }
    return { ok: true, claim: res.claim };
  }

  const res = await rejectGiveawayClaimByStaff({
    client,
    guild,
    claimId: input.claimId,
    actorTag,
    reason:
      input.reason?.trim() ||
      'Screenshot could not be verified for YouTube subscription.',
    closeAndRelease: input.action === 'reject_close',
  });
  if (!res.ok) {
    throw new Error(res.reason);
  }
  return { ok: true, released: res.released };
}
