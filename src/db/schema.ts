import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

export interface ProductPlanItem {
  label: string;
  price: string;
}

export type ProductDistributionMode = 'paid' | 'free';

export type ProductDeliveryTarget =
  | 'auto'
  | 'ticket_and_dm'
  | 'ticket_only'
  | 'dm_only'
  | 'ephemeral'
  | 'ephemeral_and_dm';

export type ProductButtonStyle = 'success' | 'primary' | 'secondary' | 'danger';

export type ProductLinkMode = 'auto_requirements' | 'channel' | 'url' | 'hidden';

export interface ProductButtonConfig {
  showPrimary?: boolean;
  primaryLabel?: string | null;
  primaryEmoji?: string | null;
  primaryStyle?: ProductButtonStyle;
  showAsk?: boolean;
  askLabel?: string | null;
  askEmoji?: string | null;
  askStyle?: ProductButtonStyle;
  linkMode?: ProductLinkMode;
  linkLabel?: string | null;
  linkEmoji?: string | null;
  linkTarget?: string | null;
}

export interface GuideSectionItem {
  heading: string;
  body: string;
  linkLabel?: string | null;
  linkUrl?: string | null;
  linkEmoji?: string | null;
}

export interface GuideButtonItem {
  id: string;
  label: string;
  url: string;
  emoji?: string | null;
  note?: string | null;
}

export interface GuideLayoutConfig {
  showHeader?: boolean;
  showFooter?: boolean;
  showFaq?: boolean;
  showDownloadList?: boolean;
  faqPlaceholder?: string | null;
  pingTarget?: string | null;
}

export interface GuideFaqItem {
  id: string;
  label: string;
  answer: string;
}

export const guildConfigs = pgTable('guild_configs', {
  guildId: text('guild_id').primaryKey(),
  staffRoleIds: jsonb('staff_role_ids').$type<string[]>().notNull().default([]),
  memberRoleId: text('member_role_id'),
  clientRoleId: text('client_role_id'),
  adminChannelId: text('admin_channel_id'),
  registrationChannelId: text('registration_channel_id'),
  welcomeChannelId: text('welcome_channel_id'),
  rulesChannelId: text('rules_channel_id'),
  linksChannelId: text('links_channel_id'),
  announcementChannelId: text('announcement_channel_id'),
  paymentProofChannelId: text('payment_proof_channel_id'),
  reviewChannelId: text('review_channel_id'),
  reviewSubmitChannelId: text('review_submit_channel_id'),
  ticketChannelId: text('ticket_channel_id'),
  ticketCategoryId: text('ticket_category_id'),
  transcriptChannelId: text('transcript_channel_id'),
  clientChatChannelId: text('client_chat_channel_id'),
  supportVoiceChannelId: text('support_voice_channel_id'),
  musicVoiceChannelId: text('music_voice_channel_id'),
  musicTextChannelId: text('music_text_channel_id'),
  shopChannels: jsonb('shop_channels').$type<Record<string, string>>().notNull().default({}),
  guideChannels: jsonb('guide_channels').$type<Record<string, string>>().notNull().default({}),
  globalAccentColor: integer('global_accent_color').notNull().default(0xef4444),
  brandName: text('brand_name').notNull().default('INDRA BOT SYSTEM'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const managedPanels = pgTable(
  'managed_panels',
  {
    id: serial('id').primaryKey(),
    guildId: text('guild_id').notNull(),
    panelKey: text('panel_key').notNull(),
    channelId: text('channel_id').notNull(),
    messageId: text('message_id').notNull(),
    payloadJson: jsonb('payload_json').$type<Record<string, unknown>>().notNull().default({}),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex('managed_panels_guild_key_idx').on(table.guildId, table.panelKey)],
);

export const products = pgTable(
  'products',
  {
    id: serial('id').primaryKey(),
    guildId: text('guild_id').notNull(),
    slug: text('slug').notNull(),
    title: text('title').notNull(),
    category: text('category').notNull().default('GENERAL'),
    license: text('license').notNull().default('STANDARD'),
    status: text('status').notNull().default('available'),
    distributionMode: text('distribution_mode').notNull().default('paid'),
    promoText: text('promo_text'),
    plansJson: jsonb('plans_json').$type<ProductPlanItem[]>().notNull().default([]),
    delivery: text('delivery').notNull().default('Within 1 hour'),
    packageUrl: text('package_url'),
    packageNotes: text('package_notes'),
    deliveryTarget: text('delivery_target').notNull().default('auto'),
    grantRoleId: text('grant_role_id'),
    requiredRoleId: text('required_role_id'),
    buttonConfigJson: jsonb('button_config_json').$type<ProductButtonConfig>().notNull().default({}),
    featuresJson: jsonb('features_json').$type<string[]>().notNull().default([]),
    included: text('included'),
    requirements: text('requirements'),
    refundPolicy: text('refund_policy'),
    thumbnailUrl: text('thumbnail_url'),
    bannerUrl: text('banner_url'),
    accentColor: integer('accent_color').notNull().default(0xef4444),
    footerText: text('footer_text').notNull().default('INDRA BOT SYSTEM'),
    channelId: text('channel_id'),
    messageId: text('message_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex('products_guild_slug_idx').on(table.guildId, table.slug)],
);

export const guides = pgTable(
  'guides',
  {
    id: serial('id').primaryKey(),
    guildId: text('guild_id').notNull(),
    slug: text('slug').notNull(),
    title: text('title').notNull(),
    subtitle: text('subtitle'),
    eyebrow: text('eyebrow'),
    footerText: text('footer_text'),
    sectionsJson: jsonb('sections_json').$type<GuideSectionItem[]>().notNull().default([]),
    buttonsJson: jsonb('buttons_json').$type<GuideButtonItem[]>().notNull().default([]),
    faqItemsJson: jsonb('faq_items_json').$type<GuideFaqItem[]>().notNull().default([]),
    layoutConfigJson: jsonb('layout_config_json').$type<GuideLayoutConfig>().notNull().default({}),
    thumbnailUrl: text('thumbnail_url'),
    bannerUrl: text('banner_url'),
    accentColor: integer('accent_color').notNull().default(0xef4444),
    channelId: text('channel_id'),
    messageId: text('message_id'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex('guides_guild_slug_idx').on(table.guildId, table.slug)],
);

export const tickets = pgTable(
  'tickets',
  {
    id: serial('id').primaryKey(),
    guildId: text('guild_id').notNull(),
    ticketNumber: integer('ticket_number').notNull(),
    channelId: text('channel_id').notNull(),
    userId: text('user_id').notNull(),
    category: text('category').notNull(),
    productSlug: text('product_slug'),
    planLabel: text('plan_label'),
    paymentMethod: text('payment_method'),
    notes: text('notes'),
    status: text('status').notNull().default('open'),
    claimedBy: text('claimed_by'),
    transcriptText: text('transcript_text'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    closedAt: timestamp('closed_at', { withTimezone: true }),
  },
  (table) => [uniqueIndex('tickets_guild_number_idx').on(table.guildId, table.ticketNumber)],
);

export const clientOrders = pgTable('client_orders', {
  id: serial('id').primaryKey(),
  guildId: text('guild_id').notNull(),
  userId: text('user_id').notNull(),
  productSlug: text('product_slug').notNull(),
  planLabel: text('plan_label').notNull(),
  amountText: text('amount_text'),
  paymentMethod: text('payment_method'),
  ticketId: integer('ticket_id'),
  proofMessageId: text('proof_message_id'),
  licenseKey: text('license_key'),
  status: text('status').notNull().default('active'),
  expiresAt: timestamp('expires_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const productDeliveries = pgTable(
  'product_deliveries',
  {
    id: serial('id').primaryKey(),
    guildId: text('guild_id').notNull(),
    productSlug: text('product_slug').notNull(),
    userId: text('user_id').notNull(),
    deliveryType: text('delivery_type').notNull().default('free_claim'),
    orderId: integer('order_id'),
    ticketId: integer('ticket_id'),
    packageFilename: text('package_filename'),
    licenseKey: text('license_key'),
    channelDelivered: boolean('channel_delivered').notNull().default(false),
    dmDelivered: boolean('dm_delivered').notNull().default(false),
    deliveredBy: text('delivered_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('product_deliveries_guild_created_idx').on(table.guildId, table.createdAt),
    index('product_deliveries_guild_slug_idx').on(table.guildId, table.productSlug),
  ],
);

export const reviews = pgTable('reviews', {
  id: serial('id').primaryKey(),
  guildId: text('guild_id').notNull(),
  userId: text('user_id').notNull(),
  productSlug: text('product_slug').notNull(),
  rating: integer('rating').notNull(),
  comment: text('comment').notNull(),
  verifiedBuyer: boolean('verified_buyer').notNull().default(false),
  messageId: text('message_id'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const musicSettings = pgTable('music_settings', {
  guildId: text('guild_id').primaryKey(),
  defaultVolume: integer('default_volume').notNull().default(85),
  twentyFourSeven: boolean('twenty_four_seven').notNull().default(false),
  autoplay: boolean('autoplay').notNull().default(false),
  defaultFilter: text('default_filter').notNull().default('clear'),
  voiceChannelId: text('voice_channel_id'),
  textChannelId: text('text_channel_id'),
  cardBackgroundUrl: text('card_background_url'),
  cardAccentColor: text('card_accent_color').notNull().default('#8b5cf6'),
  cardAnimated: boolean('card_animated').notNull().default(false),
  cardStyle: text('card_style').notNull().default('native'),
  enforceMusicChannel: boolean('enforce_music_channel').notNull().default(true),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const mediaAssets = pgTable('media_assets', {
  id: text('id').primaryKey(),
  guildId: text('guild_id').notNull(),
  filename: text('filename').notNull(),
  mimeType: text('mime_type').notNull(),
  byteSize: integer('byte_size').notNull(),
  dataBase64: text('data_base64').notNull(),
  tag: text('tag').notNull().default('general'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export type GuildConfigRow = typeof guildConfigs.$inferSelect;
export type ManagedPanelRow = typeof managedPanels.$inferSelect;
export type OrderRow = typeof clientOrders.$inferSelect;
export type DeliveryRow = typeof productDeliveries.$inferSelect;
export type ReviewRow = typeof reviews.$inferSelect;
export type MusicSettingsRow = typeof musicSettings.$inferSelect;
export type MediaAssetRow = typeof mediaAssets.$inferSelect;
