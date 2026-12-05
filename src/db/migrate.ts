import { sql } from 'drizzle-orm';
import type { BotDatabase } from './client.js';

export const SCHEMA_DDL_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS guild_configs (
    guild_id TEXT PRIMARY KEY,
    staff_role_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
    member_role_id TEXT,
    client_role_id TEXT,
    admin_channel_id TEXT,
    registration_channel_id TEXT,
    welcome_channel_id TEXT,
    rules_channel_id TEXT,
    links_channel_id TEXT,
    announcement_channel_id TEXT,
    payment_proof_channel_id TEXT,
    review_channel_id TEXT,
    review_submit_channel_id TEXT,
    ticket_channel_id TEXT,
    ticket_category_id TEXT,
    transcript_channel_id TEXT,
    client_chat_channel_id TEXT,
    support_voice_channel_id TEXT,
    music_voice_channel_id TEXT,
    music_text_channel_id TEXT,
    giveaway_channel_id TEXT,
    gemini_api_key TEXT,
    youtube_channel_name TEXT NOT NULL DEFAULT 'DEV INDRA',
    youtube_channel_handle TEXT NOT NULL DEFAULT '@devindra_oo',
    youtube_channel_url TEXT NOT NULL DEFAULT 'https://www.youtube.com/@devindra_oo',
    shop_channels JSONB NOT NULL DEFAULT '{}'::jsonb,
    guide_channels JSONB NOT NULL DEFAULT '{}'::jsonb,
    global_accent_color INTEGER NOT NULL DEFAULT 15680580,
    brand_name TEXT NOT NULL DEFAULT 'INDRA BOT SYSTEM',
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );`,
  `ALTER TABLE guild_configs ADD COLUMN IF NOT EXISTS review_submit_channel_id TEXT;`,
  `ALTER TABLE guild_configs ADD COLUMN IF NOT EXISTS global_accent_color INTEGER NOT NULL DEFAULT 15680580;`,
  `ALTER TABLE guild_configs ADD COLUMN IF NOT EXISTS brand_name TEXT NOT NULL DEFAULT 'INDRA BOT SYSTEM';`,
  `ALTER TABLE guild_configs ADD COLUMN IF NOT EXISTS giveaway_channel_id TEXT;`,
  `ALTER TABLE guild_configs ADD COLUMN IF NOT EXISTS gemini_api_key TEXT;`,
  `ALTER TABLE guild_configs ADD COLUMN IF NOT EXISTS youtube_channel_name TEXT NOT NULL DEFAULT 'DEV INDRA';`,
  `ALTER TABLE guild_configs ADD COLUMN IF NOT EXISTS youtube_channel_handle TEXT NOT NULL DEFAULT '@devindra_oo';`,
  `ALTER TABLE guild_configs ADD COLUMN IF NOT EXISTS youtube_channel_url TEXT NOT NULL DEFAULT 'https://www.youtube.com/@devindra_oo';`,

  `CREATE TABLE IF NOT EXISTS managed_panels (
    id SERIAL PRIMARY KEY,
    guild_id TEXT NOT NULL,
    panel_key TEXT NOT NULL,
    channel_id TEXT NOT NULL,
    message_id TEXT NOT NULL,
    payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );`,
  `CREATE UNIQUE INDEX IF NOT EXISTS managed_panels_guild_key_idx
    ON managed_panels (guild_id, panel_key);`,

  `CREATE TABLE IF NOT EXISTS products (
    id SERIAL PRIMARY KEY,
    guild_id TEXT NOT NULL,
    slug TEXT NOT NULL,
    title TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'GENERAL',
    license TEXT NOT NULL DEFAULT 'STANDARD',
    status TEXT NOT NULL DEFAULT 'available',
    distribution_mode TEXT NOT NULL DEFAULT 'paid',
    promo_text TEXT,
    plans_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    delivery TEXT NOT NULL DEFAULT 'Within 1 hour',
    package_url TEXT,
    package_notes TEXT,
    delivery_target TEXT NOT NULL DEFAULT 'auto',
    grant_role_id TEXT,
    required_role_id TEXT,
    button_config_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    features_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    included TEXT,
    requirements TEXT,
    refund_policy TEXT,
    thumbnail_url TEXT,
    banner_url TEXT,
    accent_color INTEGER NOT NULL DEFAULT 15680580,
    footer_text TEXT NOT NULL DEFAULT 'INDRA BOT SYSTEM',
    channel_id TEXT,
    message_id TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );`,
  `CREATE UNIQUE INDEX IF NOT EXISTS products_guild_slug_idx
    ON products (guild_id, slug);`,
  `ALTER TABLE products ADD COLUMN IF NOT EXISTS distribution_mode TEXT NOT NULL DEFAULT 'paid';`,
  `ALTER TABLE products ADD COLUMN IF NOT EXISTS package_url TEXT;`,
  `ALTER TABLE products ADD COLUMN IF NOT EXISTS package_notes TEXT;`,
  `ALTER TABLE products ADD COLUMN IF NOT EXISTS delivery_target TEXT NOT NULL DEFAULT 'auto';`,
  `ALTER TABLE products ADD COLUMN IF NOT EXISTS grant_role_id TEXT;`,
  `ALTER TABLE products ADD COLUMN IF NOT EXISTS required_role_id TEXT;`,
  `ALTER TABLE products ADD COLUMN IF NOT EXISTS button_config_json JSONB NOT NULL DEFAULT '{}'::jsonb;`,

  `CREATE TABLE IF NOT EXISTS guides (
    id SERIAL PRIMARY KEY,
    guild_id TEXT NOT NULL,
    slug TEXT NOT NULL,
    title TEXT NOT NULL,
    subtitle TEXT,
    eyebrow TEXT,
    footer_text TEXT,
    sections_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    buttons_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    faq_items_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    layout_config_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    thumbnail_url TEXT,
    banner_url TEXT,
    accent_color INTEGER NOT NULL DEFAULT 15680580,
    channel_id TEXT,
    message_id TEXT,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );`,
  `CREATE UNIQUE INDEX IF NOT EXISTS guides_guild_slug_idx
    ON guides (guild_id, slug);`,
  `ALTER TABLE guides ADD COLUMN IF NOT EXISTS eyebrow TEXT;`,
  `ALTER TABLE guides ADD COLUMN IF NOT EXISTS footer_text TEXT;`,
  `ALTER TABLE guides ADD COLUMN IF NOT EXISTS buttons_json JSONB NOT NULL DEFAULT '[]'::jsonb;`,
  `ALTER TABLE guides ADD COLUMN IF NOT EXISTS layout_config_json JSONB NOT NULL DEFAULT '{}'::jsonb;`,
  `ALTER TABLE guides ADD COLUMN IF NOT EXISTS thumbnail_url TEXT;`,

  `CREATE TABLE IF NOT EXISTS tickets (
    id SERIAL PRIMARY KEY,
    guild_id TEXT NOT NULL,
    ticket_number INTEGER NOT NULL,
    channel_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    category TEXT NOT NULL,
    product_slug TEXT,
    plan_label TEXT,
    payment_method TEXT,
    notes TEXT,
    status TEXT NOT NULL DEFAULT 'open',
    claimed_by TEXT,
    transcript_text TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    closed_at TIMESTAMPTZ
  );`,
  `CREATE UNIQUE INDEX IF NOT EXISTS tickets_guild_number_idx
    ON tickets (guild_id, ticket_number);`,

  `CREATE TABLE IF NOT EXISTS client_orders (
    id SERIAL PRIMARY KEY,
    guild_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    product_slug TEXT NOT NULL,
    plan_label TEXT NOT NULL,
    amount_text TEXT,
    payment_method TEXT,
    ticket_id INTEGER,
    proof_message_id TEXT,
    license_key TEXT,
    status TEXT NOT NULL DEFAULT 'active',
    expires_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );`,
  `ALTER TABLE client_orders ADD COLUMN IF NOT EXISTS license_key TEXT;`,
  `CREATE INDEX IF NOT EXISTS client_orders_guild_user_idx
    ON client_orders (guild_id, user_id);`,
  `CREATE INDEX IF NOT EXISTS client_orders_status_expires_idx
    ON client_orders (status, expires_at);`,

  `CREATE TABLE IF NOT EXISTS product_deliveries (
    id SERIAL PRIMARY KEY,
    guild_id TEXT NOT NULL,
    product_slug TEXT NOT NULL,
    user_id TEXT NOT NULL,
    delivery_type TEXT NOT NULL DEFAULT 'free_claim',
    order_id INTEGER,
    ticket_id INTEGER,
    package_filename TEXT,
    license_key TEXT,
    channel_delivered BOOLEAN NOT NULL DEFAULT FALSE,
    dm_delivered BOOLEAN NOT NULL DEFAULT FALSE,
    delivered_by TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );`,
  `CREATE INDEX IF NOT EXISTS product_deliveries_guild_created_idx
    ON product_deliveries (guild_id, created_at DESC);`,
  `CREATE INDEX IF NOT EXISTS product_deliveries_guild_slug_idx
    ON product_deliveries (guild_id, product_slug);`,

  `CREATE TABLE IF NOT EXISTS reviews (
    id SERIAL PRIMARY KEY,
    guild_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    product_slug TEXT NOT NULL,
    rating INTEGER NOT NULL,
    comment TEXT NOT NULL,
    verified_buyer BOOLEAN NOT NULL DEFAULT FALSE,
    message_id TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );`,
  `CREATE INDEX IF NOT EXISTS reviews_guild_product_idx
    ON reviews (guild_id, product_slug);`,

  `CREATE TABLE IF NOT EXISTS music_settings (
    guild_id TEXT PRIMARY KEY,
    default_volume INTEGER NOT NULL DEFAULT 85,
    twenty_four_seven BOOLEAN NOT NULL DEFAULT FALSE,
    autoplay BOOLEAN NOT NULL DEFAULT FALSE,
    default_filter TEXT NOT NULL DEFAULT 'clear',
    voice_channel_id TEXT,
    text_channel_id TEXT,
    card_background_url TEXT,
    card_accent_color TEXT NOT NULL DEFAULT '#8b5cf6',
    card_animated BOOLEAN NOT NULL DEFAULT FALSE,
    card_style TEXT NOT NULL DEFAULT 'native',
    enforce_music_channel BOOLEAN NOT NULL DEFAULT TRUE,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );`,
  `ALTER TABLE music_settings ADD COLUMN IF NOT EXISTS card_background_url TEXT;`,
  `ALTER TABLE music_settings ADD COLUMN IF NOT EXISTS card_accent_color TEXT NOT NULL DEFAULT '#8b5cf6';`,
  `ALTER TABLE music_settings ADD COLUMN IF NOT EXISTS card_animated BOOLEAN NOT NULL DEFAULT FALSE;`,
  `ALTER TABLE music_settings ADD COLUMN IF NOT EXISTS card_style TEXT NOT NULL DEFAULT 'native';`,
  `ALTER TABLE music_settings ALTER COLUMN card_animated SET DEFAULT FALSE;`,
  `ALTER TABLE music_settings ADD COLUMN IF NOT EXISTS enforce_music_channel BOOLEAN NOT NULL DEFAULT TRUE;`,

  `CREATE TABLE IF NOT EXISTS media_assets (
    id TEXT PRIMARY KEY,
    guild_id TEXT NOT NULL,
    filename TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    byte_size INTEGER NOT NULL,
    data_base64 TEXT NOT NULL,
    tag TEXT NOT NULL DEFAULT 'general',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );`,
  `CREATE INDEX IF NOT EXISTS media_assets_guild_created_idx
    ON media_assets (guild_id, created_at DESC);`,

  `CREATE TABLE IF NOT EXISTS giveaways (
    id SERIAL PRIMARY KEY,
    guild_id TEXT NOT NULL,
    slug TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    product_slug TEXT,
    prize_mode TEXT NOT NULL DEFAULT 'license_key',
    share_mode TEXT NOT NULL DEFAULT 'unique_pool',
    prize_pool JSONB NOT NULL DEFAULT '[]'::jsonb,
    max_claims INTEGER NOT NULL DEFAULT 10,
    claimed_count INTEGER NOT NULL DEFAULT 0,
    package_filename TEXT,
    package_url TEXT,
    package_notes TEXT,
    requirements_text TEXT,
    youtube_channel_name TEXT,
    youtube_channel_handle TEXT,
    youtube_channel_url TEXT,
    require_youtube_verify BOOLEAN NOT NULL DEFAULT TRUE,
    verify_mode TEXT NOT NULL DEFAULT 'ai_with_fallback',
    delivery_target TEXT NOT NULL DEFAULT 'ticket_only',
    required_role_id TEXT,
    grant_role_id TEXT,
    channel_id TEXT,
    message_id TEXT,
    thumbnail_url TEXT,
    banner_url TEXT,
    accent_color INTEGER NOT NULL DEFAULT 15680580,
    button_label TEXT NOT NULL DEFAULT '🎁 Claim Giveaway',
    status TEXT NOT NULL DEFAULT 'active',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );`,
  `ALTER TABLE giveaways ADD COLUMN IF NOT EXISTS verify_mode TEXT NOT NULL DEFAULT 'ai_with_fallback';`,
  `ALTER TABLE giveaways ADD COLUMN IF NOT EXISTS delivery_target TEXT NOT NULL DEFAULT 'ticket_only';`,
  `CREATE UNIQUE INDEX IF NOT EXISTS giveaways_guild_slug_idx
    ON giveaways (guild_id, slug);`,

  `CREATE TABLE IF NOT EXISTS giveaway_claims (
    id SERIAL PRIMARY KEY,
    giveaway_id INTEGER NOT NULL,
    guild_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    username TEXT,
    ticket_id INTEGER,
    ticket_channel_id TEXT,
    status TEXT NOT NULL DEFAULT 'pending_screenshot',
    screenshot_url TEXT,
    screenshot_hash TEXT,
    ai_verdict TEXT,
    ai_confidence INTEGER,
    ai_reason TEXT,
    prize_item_id TEXT,
    delivered_key TEXT,
    delivered_username TEXT,
    delivered_password TEXT,
    delivered_package_filename TEXT,
    reviewed_by TEXT,
    delivered_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );`,
  `CREATE UNIQUE INDEX IF NOT EXISTS giveaway_claims_giveaway_user_idx
    ON giveaway_claims (giveaway_id, user_id);`,
  `CREATE INDEX IF NOT EXISTS giveaway_claims_guild_status_idx
    ON giveaway_claims (guild_id, status);`,
  `CREATE INDEX IF NOT EXISTS giveaway_claims_guild_hash_idx
    ON giveaway_claims (guild_id, screenshot_hash);`,
];

/**
 * Create all bot tables and unique indexes if they do not already exist.
 */
export async function ensureSchema(db: BotDatabase): Promise<void> {
  for (const statement of SCHEMA_DDL_STATEMENTS) {
    await db.execute(sql.raw(statement));
  }
}
