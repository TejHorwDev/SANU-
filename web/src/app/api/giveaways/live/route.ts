import { NextResponse } from 'next/server';
import { mapGiveawayClaimRow, mapGiveawayRow } from '@/lib/dashboardData';
import { ensureDashboardDb, ensureGuildConfigRow } from '@/lib/db';
import { requireApiSession } from '@/lib/routeAuth';

export const dynamic = 'force-dynamic';

export async function GET() {
  const auth = await requireApiSession();
  if (!auth.ok) return auth.response;

  const pool = await ensureDashboardDb();
  const [rawConfig, giveawaysRes, claimsRes] = await Promise.all([
    ensureGuildConfigRow(auth.guildId),
    pool.query(
      `SELECT * FROM giveaways WHERE guild_id = $1 ORDER BY created_at DESC, id DESC`,
      [auth.guildId],
    ),
    pool.query(
      `SELECT * FROM giveaway_claims WHERE guild_id = $1 ORDER BY updated_at DESC, id DESC LIMIT 250`,
      [auth.guildId],
    ),
  ]);

  const globalAccentColor = Number(rawConfig.global_accent_color ?? 0xef4444);
  const giveaways = giveawaysRes.rows.map((r) =>
    mapGiveawayRow(r as Record<string, unknown>, globalAccentColor),
  );
  const giveawayClaims = claimsRes.rows.map((r) =>
    mapGiveawayClaimRow(r as Record<string, unknown>),
  );

  const storedKey = (rawConfig.gemini_api_key as string | null)?.trim() || '';
  const envKey = process.env.GEMINI_API_KEY?.trim() || '';

  return NextResponse.json({
    ok: true,
    serverTime: new Date().toISOString(),
    giveaways,
    giveawayClaims,
    aiConfig: {
      giveawayChannelId: (rawConfig.giveaway_channel_id as string | null) ?? null,
      hasGeminiApiKey: Boolean(storedKey || envKey),
      geminiKeySource: storedKey ? 'dashboard' : envKey ? 'env' : 'none',
      geminiKeyLast4: storedKey ? storedKey.slice(-4) : null,
      youtubeChannelName: String(rawConfig.youtube_channel_name ?? 'DEV INDRA'),
      youtubeChannelHandle: String(rawConfig.youtube_channel_handle ?? '@devindra_oo'),
      youtubeChannelUrl: String(
        rawConfig.youtube_channel_url ?? 'https://www.youtube.com/@devindra_oo',
      ),
    },
    stats: {
      giveawayCount: giveaways.length,
      activeGiveaways: giveaways.filter((g) => g.status === 'active').length,
      pendingGiveawayClaims: giveawayClaims.filter((c) => c.status !== 'delivered').length,
    },
  });
}
