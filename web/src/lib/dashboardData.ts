import { callBotBridge, getBotHealthSnapshot } from './botBridge';
import { ensureDashboardDb, ensureGuildConfigRow } from './db';
import { intToHexColor, normalizeButtonConfigClient } from './shared';

export interface GuildEntityChannel {
  id: string;
  name: string;
  type: number;
  kind: 'category' | 'text' | 'voice' | 'other';
  parentId: string | null;
  parentName: string | null;
  position: number;
}

export interface GuildEntityRole {
  id: string;
  name: string;
  hexColor: string;
  position: number;
}

export interface GuildEntitiesPayload {
  guild: {
    id: string;
    name: string;
    memberCount: number;
    iconUrl: string | null;
  } | null;
  channels: GuildEntityChannel[];
  roles: GuildEntityRole[];
}

export function mapGiveawayRow(
  row: Record<string, unknown>,
  fallbackAccentColor = 0xef4444,
) {
  const accentColor = Number(row.accent_color ?? fallbackAccentColor);
  const rawVerifyMode = String(row.verify_mode ?? '');
  const requireYoutubeVerify =
    typeof row.require_youtube_verify === 'boolean' ? row.require_youtube_verify : true;
  const verifyMode = (
    rawVerifyMode === 'ai_with_fallback' ||
    rawVerifyMode === 'staff_only' ||
    rawVerifyMode === 'none'
      ? rawVerifyMode
      : requireYoutubeVerify
        ? 'ai_with_fallback'
        : 'none'
  ) as 'ai_with_fallback' | 'staff_only' | 'none';

  const rawDelivery = String(row.delivery_target ?? '');
  const deliveryTarget = (
    rawDelivery === 'dm_only' || rawDelivery === 'ticket_and_dm' ? rawDelivery : 'ticket_only'
  ) as 'ticket_only' | 'dm_only' | 'ticket_and_dm';

  return {
    id: Number(row.id),
    slug: String(row.slug),
    title: String(row.title),
    description: String(row.description ?? ''),
    productSlug: (row.product_slug as string | null) ?? null,
    prizeMode: String(row.prize_mode ?? 'license_key') as
      | 'license_key'
      | 'account_pass'
      | 'both'
      | 'package_only',
    shareMode: String(row.share_mode ?? 'unique_pool') as 'unique_pool' | 'shared_single',
    prizePool: Array.isArray(row.prize_pool)
      ? (row.prize_pool as Array<{
          id: string;
          licenseKey?: string | null;
          username?: string | null;
          password?: string | null;
          note?: string | null;
          claimedByUserId?: string | null;
          claimedByUsername?: string | null;
          claimedAt?: string | null;
        }>)
      : [],
    maxClaims: Number(row.max_claims ?? 10),
    claimedCount: Number(row.claimed_count ?? 0),
    packageFilename: (row.package_filename as string | null) ?? null,
    packageUrl: (row.package_url as string | null) ?? null,
    packageNotes: (row.package_notes as string | null) ?? null,
    requirementsText: (row.requirements_text as string | null) ?? null,
    youtubeChannelName: (row.youtube_channel_name as string | null) ?? null,
    youtubeChannelHandle: (row.youtube_channel_handle as string | null) ?? null,
    youtubeChannelUrl: (row.youtube_channel_url as string | null) ?? null,
    requireYoutubeVerify: verifyMode !== 'none',
    verifyMode,
    deliveryTarget,
    requiredRoleId: (row.required_role_id as string | null) ?? null,
    grantRoleId: (row.grant_role_id as string | null) ?? null,
    channelId: (row.channel_id as string | null) ?? null,
    messageId: (row.message_id as string | null) ?? null,
    thumbnailUrl: (row.thumbnail_url as string | null) ?? null,
    bannerUrl: (row.banner_url as string | null) ?? null,
    accentColor,
    accentHex: intToHexColor(accentColor),
    buttonLabel: String(row.button_label ?? '🎁 Claim Giveaway'),
    status: String(row.status ?? 'active') as 'draft' | 'active' | 'ended',
    createdAt: new Date(String(row.created_at)).toISOString(),
    updatedAt: new Date(String(row.updated_at)).toISOString(),
  };
}

export function mapGiveawayClaimRow(row: Record<string, unknown>) {
  return {
    id: Number(row.id),
    giveawayId: Number(row.giveaway_id),
    guildId: String(row.guild_id),
    userId: String(row.user_id),
    username: (row.username as string | null) ?? null,
    ticketId: row.ticket_id ? Number(row.ticket_id) : null,
    ticketChannelId: (row.ticket_channel_id as string | null) ?? null,
    status: String(row.status ?? 'pending_screenshot') as
      | 'pending_screenshot'
      | 'needs_staff'
      | 'delivered',
    screenshotUrl: (row.screenshot_url as string | null) ?? null,
    screenshotHash: (row.screenshot_hash as string | null) ?? null,
    aiVerdict: (row.ai_verdict as string | null) ?? null,
    aiConfidence:
      row.ai_confidence !== null && row.ai_confidence !== undefined
        ? Number(row.ai_confidence)
        : null,
    aiReason: (row.ai_reason as string | null) ?? null,
    prizeItemId: (row.prize_item_id as string | null) ?? null,
    deliveredKey: (row.delivered_key as string | null) ?? null,
    deliveredUsername: (row.delivered_username as string | null) ?? null,
    deliveredPassword: (row.delivered_password as string | null) ?? null,
    deliveredPackageFilename: (row.delivered_package_filename as string | null) ?? null,
    reviewedBy: (row.reviewed_by as string | null) ?? null,
    deliveredAt: row.delivered_at ? new Date(String(row.delivered_at)).toISOString() : null,
    createdAt: new Date(String(row.created_at)).toISOString(),
    updatedAt: new Date(String(row.updated_at)).toISOString(),
  };
}

export async function fetchDashboardState(guildId: string) {
  const pool = await ensureDashboardDb();
  const rawConfig = await ensureGuildConfigRow(guildId);

  const [
    panelsRes,
    productsRes,
    guidesRes,
    ticketsRes,
    ordersRes,
    deliveriesRes,
    reviewsRes,
    musicRes,
    mediaRes,
    giveawaysRes,
    giveawayClaimsRes,
    health,
    entitiesBridge,
  ] = await Promise.all([
    pool.query(`SELECT * FROM managed_panels WHERE guild_id = $1`, [guildId]),
    pool.query(`SELECT * FROM products WHERE guild_id = $1 ORDER BY created_at DESC`, [guildId]),
    pool.query(`SELECT * FROM guides WHERE guild_id = $1 ORDER BY updated_at DESC`, [guildId]),
    pool.query(`SELECT * FROM tickets WHERE guild_id = $1 ORDER BY created_at DESC LIMIT 100`, [
      guildId,
    ]),
    pool.query(`SELECT * FROM client_orders WHERE guild_id = $1 ORDER BY created_at DESC LIMIT 100`, [
      guildId,
    ]),
    pool.query(`SELECT * FROM product_deliveries WHERE guild_id = $1 ORDER BY created_at DESC LIMIT 100`, [
      guildId,
    ]),
    pool.query(`SELECT * FROM reviews WHERE guild_id = $1 ORDER BY created_at DESC LIMIT 100`, [
      guildId,
    ]),
    pool.query(
      `INSERT INTO music_settings (guild_id) VALUES ($1)
       ON CONFLICT (guild_id) DO UPDATE SET guild_id = EXCLUDED.guild_id
       RETURNING *`,
      [guildId],
    ),
    pool.query(
      `SELECT id, guild_id, filename, mime_type, byte_size, tag, created_at
       FROM media_assets WHERE guild_id = $1 ORDER BY created_at DESC`,
      [guildId],
    ),
    pool.query(`SELECT * FROM giveaways WHERE guild_id = $1 ORDER BY created_at DESC, id DESC`, [
      guildId,
    ]),
    pool.query(
      `SELECT * FROM giveaway_claims WHERE guild_id = $1 ORDER BY updated_at DESC, id DESC LIMIT 250`,
      [guildId],
    ),
    getBotHealthSnapshot(),
    callBotBridge<GuildEntitiesPayload>(
      `/internal/guild-entities?guildId=${encodeURIComponent(guildId)}`,
      'GET',
    ),
  ]);

  const panels: Record<
    string,
    {
      panelKey: string;
      channelId: string;
      messageId: string;
      payloadJson: Record<string, unknown>;
      updatedAt: string;
    }
  > = {};

  for (const row of panelsRes.rows) {
    panels[String(row.panel_key)] = {
      panelKey: String(row.panel_key),
      channelId: String(row.channel_id),
      messageId: String(row.message_id),
      payloadJson: (row.payload_json ?? {}) as Record<string, unknown>,
      updatedAt: new Date(row.updated_at).toISOString(),
    };
  }

  const globalAccentColor = Number(rawConfig.global_accent_color ?? 0xef4444);

  const config = {
    guildId: String(rawConfig.guild_id),
    brandName: String(rawConfig.brand_name ?? 'INDRA BOT SYSTEM'),
    globalAccentColor,
    globalAccentHex: intToHexColor(globalAccentColor),
    staffRoleIds: Array.isArray(rawConfig.staff_role_ids)
      ? (rawConfig.staff_role_ids as string[])
      : [],
    memberRoleId: (rawConfig.member_role_id as string | null) ?? null,
    clientRoleId: (rawConfig.client_role_id as string | null) ?? null,
    adminChannelId: (rawConfig.admin_channel_id as string | null) ?? null,
    registrationChannelId: (rawConfig.registration_channel_id as string | null) ?? null,
    welcomeChannelId: (rawConfig.welcome_channel_id as string | null) ?? null,
    rulesChannelId: (rawConfig.rules_channel_id as string | null) ?? null,
    linksChannelId: (rawConfig.links_channel_id as string | null) ?? null,
    announcementChannelId: (rawConfig.announcement_channel_id as string | null) ?? null,
    paymentProofChannelId: (rawConfig.payment_proof_channel_id as string | null) ?? null,
    reviewChannelId: (rawConfig.review_channel_id as string | null) ?? null,
    reviewSubmitChannelId: (rawConfig.review_submit_channel_id as string | null) ?? null,
    ticketChannelId: (rawConfig.ticket_channel_id as string | null) ?? null,
    ticketCategoryId: (rawConfig.ticket_category_id as string | null) ?? null,
    transcriptChannelId: (rawConfig.transcript_channel_id as string | null) ?? null,
    clientChatChannelId: (rawConfig.client_chat_channel_id as string | null) ?? null,
    supportVoiceChannelId: (rawConfig.support_voice_channel_id as string | null) ?? null,
    musicVoiceChannelId: (rawConfig.music_voice_channel_id as string | null) ?? null,
    musicTextChannelId: (rawConfig.music_text_channel_id as string | null) ?? null,
    giveawayChannelId: (rawConfig.giveaway_channel_id as string | null) ?? null,
    hasGeminiApiKey: Boolean(
      (rawConfig.gemini_api_key as string | null)?.trim() || process.env.GEMINI_API_KEY?.trim(),
    ),
    geminiKeySource: (rawConfig.gemini_api_key as string | null)?.trim()
      ? ('dashboard' as const)
      : process.env.GEMINI_API_KEY?.trim()
        ? ('env' as const)
        : ('none' as const),
    geminiKeyLast4: (rawConfig.gemini_api_key as string | null)?.trim()
      ? String(rawConfig.gemini_api_key).trim().slice(-4)
      : null,
    youtubeChannelName: String(rawConfig.youtube_channel_name ?? 'DEV INDRA'),
    youtubeChannelHandle: String(rawConfig.youtube_channel_handle ?? '@devindra_oo'),
    youtubeChannelUrl: String(
      rawConfig.youtube_channel_url ?? 'https://www.youtube.com/@devindra_oo',
    ),
    shopChannels: (rawConfig.shop_channels ?? {}) as Record<string, string>,
    guideChannels: (rawConfig.guide_channels ?? {}) as Record<string, string>,
    updatedAt: new Date(rawConfig.updated_at).toISOString(),
  };

  const products = productsRes.rows.map((row) => ({
    id: Number(row.id),
    slug: String(row.slug),
    title: String(row.title),
    category: String(row.category),
    license: String(row.license),
    status: String(row.status),
    distributionMode: (String(row.distribution_mode ?? 'paid') === 'free' ? 'free' : 'paid') as
      | 'paid'
      | 'free',
    promoText: (row.promo_text as string | null) ?? null,
    plans: Array.isArray(row.plans_json)
      ? (row.plans_json as Array<{ label: string; price: string }>)
      : [],
    delivery: String(row.delivery),
    packageUrl: (row.package_url as string | null) ?? null,
    packageNotes: (row.package_notes as string | null) ?? null,
    deliveryTarget: String(row.delivery_target ?? 'auto'),
    grantRoleId: (row.grant_role_id as string | null) ?? null,
    requiredRoleId: (row.required_role_id as string | null) ?? null,
    buttonConfig: normalizeButtonConfigClient(row.button_config_json),
    features: Array.isArray(row.features_json) ? (row.features_json as string[]) : [],
    included: (row.included as string | null) ?? null,
    requirements: (row.requirements as string | null) ?? null,
    refundPolicy: (row.refund_policy as string | null) ?? null,
    thumbnailUrl: (row.thumbnail_url as string | null) ?? null,
    bannerUrl: (row.banner_url as string | null) ?? null,
    accentColor: Number(row.accent_color ?? globalAccentColor),
    accentHex: intToHexColor(Number(row.accent_color ?? globalAccentColor)),
    footerText: String(row.footer_text ?? config.brandName),
    channelId: (row.channel_id as string | null) ?? null,
    messageId: (row.message_id as string | null) ?? null,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  }));

  const guides = guidesRes.rows.map((row) => {
    const rawLayout = (row.layout_config_json ?? {}) as Record<string, unknown>;
    return {
      id: Number(row.id),
      slug: String(row.slug),
      title: String(row.title),
      subtitle: (row.subtitle as string | null) ?? null,
      eyebrow: (row.eyebrow as string | null) ?? null,
      footerText: (row.footer_text as string | null) ?? null,
      sections: Array.isArray(row.sections_json)
        ? (row.sections_json as Array<{
            heading: string;
            body: string;
            linkLabel?: string | null;
            linkUrl?: string | null;
            linkEmoji?: string | null;
          }>)
        : [],
      buttons: Array.isArray(row.buttons_json)
        ? (row.buttons_json as Array<{
            id: string;
            label: string;
            url: string;
            emoji?: string | null;
            note?: string | null;
          }>)
        : [],
      faqItems: Array.isArray(row.faq_items_json)
        ? (row.faq_items_json as Array<{ id: string; label: string; answer: string }>)
        : [],
      layoutConfig: {
        showHeader: typeof rawLayout.showHeader === 'boolean' ? rawLayout.showHeader : true,
        showFooter: typeof rawLayout.showFooter === 'boolean' ? rawLayout.showFooter : true,
        showFaq: typeof rawLayout.showFaq === 'boolean' ? rawLayout.showFaq : true,
        showDownloadList:
          typeof rawLayout.showDownloadList === 'boolean' ? rawLayout.showDownloadList : true,
        faqPlaceholder:
          typeof rawLayout.faqPlaceholder === 'string' ? rawLayout.faqPlaceholder : '',
        pingTarget: typeof rawLayout.pingTarget === 'string' ? rawLayout.pingTarget : '',
      },
      thumbnailUrl: (row.thumbnail_url as string | null) ?? null,
      bannerUrl: (row.banner_url as string | null) ?? null,
      accentColor: Number(row.accent_color ?? globalAccentColor),
      accentHex: intToHexColor(Number(row.accent_color ?? globalAccentColor)),
      channelId: (row.channel_id as string | null) ?? null,
      messageId: (row.message_id as string | null) ?? null,
      updatedAt: new Date(row.updated_at).toISOString(),
    };
  });

  const tickets = ticketsRes.rows.map((row) => ({
    id: Number(row.id),
    ticketNumber: Number(row.ticket_number),
    channelId: String(row.channel_id),
    userId: String(row.user_id),
    category: String(row.category),
    productSlug: (row.product_slug as string | null) ?? null,
    planLabel: (row.plan_label as string | null) ?? null,
    paymentMethod: (row.payment_method as string | null) ?? null,
    notes: (row.notes as string | null) ?? null,
    status: String(row.status),
    claimedBy: (row.claimed_by as string | null) ?? null,
    transcriptText: (row.transcript_text as string | null) ?? null,
    createdAt: new Date(row.created_at).toISOString(),
    closedAt: row.closed_at ? new Date(row.closed_at).toISOString() : null,
  }));

  const orders = ordersRes.rows.map((row) => ({
    id: Number(row.id),
    userId: String(row.user_id),
    productSlug: String(row.product_slug),
    planLabel: String(row.plan_label),
    amountText: (row.amount_text as string | null) ?? null,
    paymentMethod: (row.payment_method as string | null) ?? null,
    ticketId: row.ticket_id ? Number(row.ticket_id) : null,
    proofMessageId: (row.proof_message_id as string | null) ?? null,
    licenseKey: (row.license_key as string | null) ?? null,
    status: String(row.status),
    expiresAt: row.expires_at ? new Date(row.expires_at).toISOString() : null,
    createdAt: new Date(row.created_at).toISOString(),
  }));

  const deliveries = deliveriesRes.rows.map((row) => ({
    id: Number(row.id),
    productSlug: String(row.product_slug),
    userId: String(row.user_id),
    deliveryType: String(row.delivery_type),
    orderId: row.order_id ? Number(row.order_id) : null,
    ticketId: row.ticket_id ? Number(row.ticket_id) : null,
    packageFilename: (row.package_filename as string | null) ?? null,
    licenseKey: (row.license_key as string | null) ?? null,
    channelDelivered: Boolean(row.channel_delivered),
    dmDelivered: Boolean(row.dm_delivered),
    deliveredBy: (row.delivered_by as string | null) ?? null,
    createdAt: new Date(row.created_at).toISOString(),
  }));

  const reviews = reviewsRes.rows.map((row) => ({
    id: Number(row.id),
    userId: String(row.user_id),
    productSlug: String(row.product_slug),
    rating: Number(row.rating),
    comment: String(row.comment),
    verifiedBuyer: Boolean(row.verified_buyer),
    messageId: (row.message_id as string | null) ?? null,
    createdAt: new Date(row.created_at).toISOString(),
  }));

  const mRow = musicRes.rows[0];
  const music = {
    guildId: String(mRow.guild_id),
    defaultVolume: Number(mRow.default_volume ?? 85),
    twentyFourSeven: Boolean(mRow.twenty_four_seven),
    autoplay: Boolean(mRow.autoplay),
    defaultFilter: String(mRow.default_filter ?? 'clear'),
    voiceChannelId: (mRow.voice_channel_id as string | null) ?? null,
    textChannelId: (mRow.text_channel_id as string | null) ?? null,
    cardBackgroundUrl: (mRow.card_background_url as string | null) ?? null,
    cardAccentColor: String(mRow.card_accent_color ?? intToHexColor(globalAccentColor)),
    cardAnimated: Boolean(mRow.card_animated),
    cardStyle: (mRow.card_style === 'canvas_png' || mRow.card_style === 'static'
      ? 'canvas_png'
      : mRow.card_style === 'canvas_gif' || mRow.card_style === 'gif'
        ? 'canvas_gif'
        : 'native') as 'native' | 'canvas_png' | 'canvas_gif',
    enforceMusicChannel:
      typeof mRow.enforce_music_channel === 'boolean' ? mRow.enforce_music_channel : true,
    updatedAt: new Date(mRow.updated_at).toISOString(),
  };

  const media = mediaRes.rows.map((row) => ({
    id: String(row.id),
    guildId: String(row.guild_id),
    filename: String(row.filename),
    mimeType: String(row.mime_type),
    byteSize: Number(row.byte_size),
    tag: String(row.tag),
    createdAt: new Date(row.created_at).toISOString(),
    dbUri: `dbmedia://${row.id}/${row.filename}`,
    url: `/api/media/${row.id}`,
  }));

  const giveaways = giveawaysRes.rows.map((row) =>
    mapGiveawayRow(row as Record<string, unknown>, globalAccentColor),
  );

  const giveawayClaims = giveawayClaimsRes.rows.map((row) =>
    mapGiveawayClaimRow(row as Record<string, unknown>),
  );

  const activeOrders = orders.filter((o) => o.status === 'active').length;
  const openTickets = tickets.filter((t) => t.status !== 'closed').length;
  const activeGiveaways = giveaways.filter((g) => g.status === 'active').length;
  const pendingGiveawayClaims = giveawayClaims.filter((c) => c.status !== 'delivered').length;
  const reviewCount = reviews.length;
  const avgRating =
    reviewCount > 0
      ? Number((reviews.reduce((sum, r) => sum + r.rating, 0) / reviewCount).toFixed(2))
      : 0;
  const totalMediaBytes = media.reduce((sum, m) => sum + m.byteSize, 0);

  return {
    guildId,
    health,
    entities: entitiesBridge.data ?? { guild: null, channels: [], roles: [] },
    config,
    panels,
    products,
    guides,
    tickets,
    orders,
    deliveries,
    reviews,
    music,
    media,
    giveaways,
    giveawayClaims,
    stats: {
      activeOrders,
      totalOrders: orders.length,
      openTickets,
      totalTickets: tickets.length,
      totalDeliveries: deliveries.length,
      reviewCount,
      avgRating,
      productCount: products.length,
      guideCount: guides.length,
      mediaCount: media.length,
      totalMediaBytes,
      giveawayCount: giveaways.length,
      activeGiveaways,
      pendingGiveawayClaims,
    },
  };
}

export type DashboardState = Awaited<ReturnType<typeof fetchDashboardState>>;
