import { Pool } from 'pg';
import { getDashboardEnv } from './env';

function resolveSsl(databaseUrl: string): {
  connectionString: string;
  ssl: false | { rejectUnauthorized: false };
} {
  try {
    const parsed = new URL(databaseUrl);
    const sslMode = parsed.searchParams.get('sslmode')?.toLowerCase();
    if (sslMode === 'disable') {
      return { connectionString: databaseUrl, ssl: false };
    }
    const host = parsed.hostname.toLowerCase();
    const isLocal = host === 'localhost' || host === '127.0.0.1' || host === '::1';
    if (isLocal && sslMode !== 'require' && sslMode !== 'verify-full') {
      return { connectionString: databaseUrl, ssl: false };
    }
    if (
      (sslMode === 'prefer' || sslMode === 'require' || sslMode === 'verify-ca') &&
      !parsed.searchParams.has('uselibpqcompat')
    ) {
      parsed.searchParams.set('uselibpqcompat', 'true');
    }
    return {
      connectionString: parsed.toString(),
      ssl: { rejectUnauthorized: false },
    };
  } catch {
    return { connectionString: databaseUrl, ssl: false };
  }
}

declare global {
  var __sanuPgPool: Pool | undefined;
  var __sanuSchemaEnsured: boolean | undefined;
}

export function getPool(): Pool {
  if (!globalThis.__sanuPgPool) {
    const { databaseUrl } = getDashboardEnv();
    if (!databaseUrl) {
      throw new Error('DATABASE_URL is missing in .env');
    }
    const { connectionString, ssl } = resolveSsl(databaseUrl);
    globalThis.__sanuPgPool = new Pool({
      connectionString,
      ssl,
      max: 8,
    });
  }
  return globalThis.__sanuPgPool;
}

export async function ensureDashboardDb(): Promise<Pool> {
  const pool = getPool();
  if (!globalThis.__sanuSchemaEnsured) {
    globalThis.__sanuSchemaEnsured = true;
    await pool.query(`
      ALTER TABLE guild_configs ADD COLUMN IF NOT EXISTS global_accent_color INTEGER NOT NULL DEFAULT 15680580;
      ALTER TABLE guild_configs ADD COLUMN IF NOT EXISTS brand_name TEXT NOT NULL DEFAULT 'INDRA BOT SYSTEM';
      ALTER TABLE guild_configs ADD COLUMN IF NOT EXISTS review_submit_channel_id TEXT;
      ALTER TABLE guild_configs ADD COLUMN IF NOT EXISTS giveaway_channel_id TEXT;
      ALTER TABLE guild_configs ADD COLUMN IF NOT EXISTS gemini_api_key TEXT;
      ALTER TABLE guild_configs ADD COLUMN IF NOT EXISTS youtube_channel_name TEXT NOT NULL DEFAULT 'DEV INDRA';
      ALTER TABLE guild_configs ADD COLUMN IF NOT EXISTS youtube_channel_handle TEXT NOT NULL DEFAULT '@devindra_oo';
      ALTER TABLE guild_configs ADD COLUMN IF NOT EXISTS youtube_channel_url TEXT NOT NULL DEFAULT 'https://www.youtube.com/@devindra_oo';
      ALTER TABLE guides ADD COLUMN IF NOT EXISTS eyebrow TEXT;
      ALTER TABLE guides ADD COLUMN IF NOT EXISTS footer_text TEXT;
      ALTER TABLE guides ADD COLUMN IF NOT EXISTS buttons_json JSONB NOT NULL DEFAULT '[]'::jsonb;
      ALTER TABLE guides ADD COLUMN IF NOT EXISTS layout_config_json JSONB NOT NULL DEFAULT '{}'::jsonb;
      ALTER TABLE guides ADD COLUMN IF NOT EXISTS thumbnail_url TEXT;
      ALTER TABLE products ADD COLUMN IF NOT EXISTS distribution_mode TEXT NOT NULL DEFAULT 'paid';
      ALTER TABLE products ADD COLUMN IF NOT EXISTS package_url TEXT;
      ALTER TABLE products ADD COLUMN IF NOT EXISTS package_notes TEXT;
      ALTER TABLE products ADD COLUMN IF NOT EXISTS delivery_target TEXT NOT NULL DEFAULT 'auto';
      ALTER TABLE products ADD COLUMN IF NOT EXISTS grant_role_id TEXT;
      ALTER TABLE products ADD COLUMN IF NOT EXISTS required_role_id TEXT;
      ALTER TABLE products ADD COLUMN IF NOT EXISTS button_config_json JSONB NOT NULL DEFAULT '{}'::jsonb;
      ALTER TABLE client_orders ADD COLUMN IF NOT EXISTS license_key TEXT;
      ALTER TABLE music_settings ADD COLUMN IF NOT EXISTS card_background_url TEXT;
      ALTER TABLE music_settings ADD COLUMN IF NOT EXISTS card_accent_color TEXT NOT NULL DEFAULT '#8b5cf6';
      ALTER TABLE music_settings ADD COLUMN IF NOT EXISTS card_animated BOOLEAN NOT NULL DEFAULT FALSE;
      ALTER TABLE music_settings ADD COLUMN IF NOT EXISTS card_style TEXT NOT NULL DEFAULT 'native';
      ALTER TABLE music_settings ADD COLUMN IF NOT EXISTS enforce_music_channel BOOLEAN NOT NULL DEFAULT TRUE;
      CREATE TABLE IF NOT EXISTS media_assets (
        id TEXT PRIMARY KEY,
        guild_id TEXT NOT NULL,
        filename TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        byte_size INTEGER NOT NULL,
        data_base64 TEXT NOT NULL,
        tag TEXT NOT NULL DEFAULT 'general',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS media_assets_guild_created_idx ON media_assets (guild_id, created_at DESC);
      CREATE TABLE IF NOT EXISTS product_deliveries (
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
      );
      CREATE INDEX IF NOT EXISTS product_deliveries_guild_created_idx ON product_deliveries (guild_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS product_deliveries_guild_slug_idx ON product_deliveries (guild_id, product_slug);
      CREATE TABLE IF NOT EXISTS giveaways (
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
      );
      CREATE UNIQUE INDEX IF NOT EXISTS giveaways_guild_slug_idx ON giveaways (guild_id, slug);
      ALTER TABLE giveaways ADD COLUMN IF NOT EXISTS verify_mode TEXT NOT NULL DEFAULT 'ai_with_fallback';
      ALTER TABLE giveaways ADD COLUMN IF NOT EXISTS delivery_target TEXT NOT NULL DEFAULT 'ticket_only';
      CREATE TABLE IF NOT EXISTS giveaway_claims (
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
      );
      CREATE UNIQUE INDEX IF NOT EXISTS giveaway_claims_giveaway_user_idx ON giveaway_claims (giveaway_id, user_id);
      CREATE INDEX IF NOT EXISTS giveaway_claims_guild_status_idx ON giveaway_claims (guild_id, status);
      CREATE INDEX IF NOT EXISTS giveaway_claims_guild_hash_idx ON giveaway_claims (guild_id, screenshot_hash);
    `);
  }
  return pool;
}

export async function ensureGuildConfigRow(guildId: string) {
  const pool = await ensureDashboardDb();
  await pool.query(
    `INSERT INTO guild_configs (guild_id) VALUES ($1) ON CONFLICT (guild_id) DO NOTHING`,
    [guildId],
  );
  const res = await pool.query(`SELECT * FROM guild_configs WHERE guild_id = $1 LIMIT 1`, [guildId]);
  return res.rows[0];
}
