import { NextResponse, type NextRequest } from 'next/server';
import { callBotBridge } from '@/lib/botBridge';
import { ensureDashboardDb } from '@/lib/db';
import { requireApiSession } from '@/lib/routeAuth';
import { MUSIC_FILTER_CHOICES } from '@/lib/shared';

const VALID_FILTERS = new Set<string>(MUSIC_FILTER_CHOICES.map((f) => f.value));

function normalizeCardStyle(raw: unknown): 'native' | 'canvas_png' | 'canvas_gif' {
  if (raw === 'canvas_png' || raw === 'static') return 'canvas_png';
  if (raw === 'canvas_gif' || raw === 'gif') return 'canvas_gif';
  return 'native';
}

export async function POST(req: NextRequest) {
  const auth = await requireApiSession();
  if (!auth.ok) return auth.response;

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const defaultVolume = Math.max(1, Math.min(150, Math.round(Number(body.defaultVolume ?? 85))));
  const twentyFourSeven = Boolean(body.twentyFourSeven);
  const autoplay = Boolean(body.autoplay);
  const defaultFilter = VALID_FILTERS.has(String(body.defaultFilter ?? 'clear'))
    ? String(body.defaultFilter)
    : 'clear';
  const cardStyle = normalizeCardStyle(body.cardStyle);
  const cardAnimated =
    cardStyle === 'canvas_gif' || Boolean(body.cardAnimated && cardStyle !== 'canvas_png');
  const rawColor = String(body.cardAccentColor ?? '#8b5cf6').trim();
  const cardAccentColor = /^#[0-9a-fA-F]{6}$/.test(rawColor) ? rawColor : '#8b5cf6';
  const cardBackgroundUrl =
    typeof body.cardBackgroundUrl === 'string' && body.cardBackgroundUrl.trim()
      ? body.cardBackgroundUrl.trim()
      : null;
  const voiceChannelId =
    typeof body.voiceChannelId === 'string' && /^\d{17,20}$/.test(body.voiceChannelId.trim())
      ? body.voiceChannelId.trim()
      : null;
  const textChannelId =
    typeof body.textChannelId === 'string' && /^\d{17,20}$/.test(body.textChannelId.trim())
      ? body.textChannelId.trim()
      : null;
  const enforceMusicChannel =
    typeof body.enforceMusicChannel === 'boolean' ? body.enforceMusicChannel : true;

  const pool = await ensureDashboardDb();
  await pool.query(
    `INSERT INTO music_settings (
      guild_id, default_volume, twenty_four_seven, autoplay, default_filter,
      voice_channel_id, text_channel_id, card_background_url, card_accent_color,
      card_animated, card_style, enforce_music_channel, updated_at
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, NOW())
    ON CONFLICT (guild_id) DO UPDATE SET
      default_volume = EXCLUDED.default_volume,
      twenty_four_seven = EXCLUDED.twenty_four_seven,
      autoplay = EXCLUDED.autoplay,
      default_filter = EXCLUDED.default_filter,
      voice_channel_id = EXCLUDED.voice_channel_id,
      text_channel_id = EXCLUDED.text_channel_id,
      card_background_url = EXCLUDED.card_background_url,
      card_accent_color = EXCLUDED.card_accent_color,
      card_animated = EXCLUDED.card_animated,
      card_style = EXCLUDED.card_style,
      enforce_music_channel = EXCLUDED.enforce_music_channel,
      updated_at = NOW()`,
    [
      auth.guildId,
      defaultVolume,
      twentyFourSeven,
      autoplay,
      defaultFilter,
      voiceChannelId,
      textChannelId,
      cardBackgroundUrl,
      cardAccentColor,
      cardAnimated,
      cardStyle,
      enforceMusicChannel,
    ],
  );

  await pool.query(
    `UPDATE guild_configs
     SET music_voice_channel_id = COALESCE($2, music_voice_channel_id),
         music_text_channel_id = COALESCE($3, music_text_channel_id),
         updated_at = NOW()
     WHERE guild_id = $1`,
    [auth.guildId, voiceChannelId, textChannelId],
  );

  const bridge = await callBotBridge('/internal/sync/music', 'POST', {
    guildId: auth.guildId,
  });

  return NextResponse.json({
    ok: true,
    botSynced: bridge.ok,
    syncData: bridge.data ?? null,
    warning: bridge.ok ? null : bridge.error,
  });
}
