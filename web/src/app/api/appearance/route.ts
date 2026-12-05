import { NextResponse, type NextRequest } from 'next/server';
import { callBotBridge } from '@/lib/botBridge';
import { ensureDashboardDb, ensureGuildConfigRow } from '@/lib/db';
import { requireApiSession } from '@/lib/routeAuth';
import { hexToIntColor, intToHexColor } from '@/lib/shared';

function nullableSnowflake(val: unknown): string | null {
  if (typeof val !== 'string') return null;
  const clean = val.trim();
  return /^\d{17,20}$/.test(clean) ? clean : null;
}

export async function POST(req: NextRequest) {
  const auth = await requireApiSession();
  if (!auth.ok) return auth.response;

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const action = String(body.action ?? 'save_config');
  const pool = await ensureDashboardDb();
  await ensureGuildConfigRow(auth.guildId);

  if (action === 'create_channel') {
    const name = String(body.name ?? '').trim();
    if (!name) {
      return NextResponse.json({ error: 'Channel name is required' }, { status: 400 });
    }
    const bridge = await callBotBridge('/internal/guild/create-channel', 'POST', {
      guildId: auth.guildId,
      name,
      parentId: nullableSnowflake(body.parentId),
      topic: typeof body.topic === 'string' ? body.topic.trim() : null,
    });
    if (!bridge.ok) {
      return NextResponse.json({ error: bridge.error || 'Could not create channel' }, { status: 400 });
    }
    return NextResponse.json({ ok: true, ...(bridge.data ?? {}) });
  }

  if (action === 'apply_global_color') {
    const colorInt =
      typeof body.colorInt === 'number'
        ? Math.max(0, Math.min(0xffffff, Math.floor(body.colorInt)))
        : hexToIntColor(typeof body.colorHex === 'string' ? body.colorHex : '#ef4444');
    const colorHex = intToHexColor(colorInt);

    await pool.query(
      `UPDATE guild_configs SET global_accent_color = $2, updated_at = NOW() WHERE guild_id = $1`,
      [auth.guildId, colorInt],
    );
    await pool.query(
      `UPDATE products SET accent_color = $2, updated_at = NOW() WHERE guild_id = $1`,
      [auth.guildId, colorInt],
    );
    await pool.query(
      `UPDATE guides SET accent_color = $2, updated_at = NOW() WHERE guild_id = $1`,
      [auth.guildId, colorInt],
    );
    await pool.query(
      `UPDATE music_settings SET card_accent_color = $2, updated_at = NOW() WHERE guild_id = $1`,
      [auth.guildId, colorHex],
    );
    await pool.query(
      `UPDATE managed_panels
       SET payload_json = jsonb_set(COALESCE(payload_json, '{}'::jsonb), '{accentColor}', to_jsonb($2::int), true),
           updated_at = NOW()
       WHERE guild_id = $1 AND panel_key IN ('welcome-config', 'rules', 'links', 'ticket-panel', 'review-panel')`,
      [auth.guildId, colorInt],
    );

    const bridge = await callBotBridge('/internal/sync/global-accent', 'POST', {
      guildId: auth.guildId,
      colorInt,
    });

    return NextResponse.json({
      ok: true,
      colorInt,
      colorHex,
      botSynced: bridge.ok,
      syncData: bridge.data ?? null,
      warning: bridge.ok ? null : bridge.error,
    });
  }

  // Default: save_config
  const brandName =
    typeof body.brandName === 'string' && body.brandName.trim()
      ? body.brandName.trim().slice(0, 64)
      : 'INDRA BOT SYSTEM';

  const globalAccentColor =
    typeof body.globalAccentColor === 'number'
      ? Math.max(0, Math.min(0xffffff, Math.floor(body.globalAccentColor)))
      : hexToIntColor(typeof body.globalAccentHex === 'string' ? body.globalAccentHex : '#ef4444');

  const staffRoleIds = Array.isArray(body.staffRoleIds)
    ? body.staffRoleIds.filter((id): id is string => typeof id === 'string' && /^\d{17,20}$/.test(id))
    : [];

  await pool.query(
    `UPDATE guild_configs SET
      brand_name = $2,
      global_accent_color = $3,
      staff_role_ids = $4::jsonb,
      member_role_id = $5,
      client_role_id = $6,
      admin_channel_id = $7,
      registration_channel_id = $8,
      welcome_channel_id = $9,
      rules_channel_id = $10,
      links_channel_id = $11,
      announcement_channel_id = $12,
      payment_proof_channel_id = $13,
      review_channel_id = $14,
      review_submit_channel_id = $15,
      ticket_channel_id = $16,
      ticket_category_id = $17,
      transcript_channel_id = $18,
      client_chat_channel_id = $19,
      support_voice_channel_id = $20,
      music_voice_channel_id = $21,
      music_text_channel_id = $22,
      giveaway_channel_id = $23,
      updated_at = NOW()
     WHERE guild_id = $1`,
    [
      auth.guildId,
      brandName,
      globalAccentColor,
      JSON.stringify(staffRoleIds),
      nullableSnowflake(body.memberRoleId),
      nullableSnowflake(body.clientRoleId),
      nullableSnowflake(body.adminChannelId),
      nullableSnowflake(body.registrationChannelId),
      nullableSnowflake(body.welcomeChannelId),
      nullableSnowflake(body.rulesChannelId),
      nullableSnowflake(body.linksChannelId),
      nullableSnowflake(body.announcementChannelId),
      nullableSnowflake(body.paymentProofChannelId),
      nullableSnowflake(body.reviewChannelId),
      nullableSnowflake(body.reviewSubmitChannelId),
      nullableSnowflake(body.ticketChannelId),
      nullableSnowflake(body.ticketCategoryId),
      nullableSnowflake(body.transcriptChannelId),
      nullableSnowflake(body.clientChatChannelId),
      nullableSnowflake(body.supportVoiceChannelId),
      nullableSnowflake(body.musicVoiceChannelId),
      nullableSnowflake(body.musicTextChannelId),
      nullableSnowflake(body.giveawayChannelId),
    ],
  );

  // Also mirror music channels in music_settings if supplied
  if (body.musicVoiceChannelId !== undefined || body.musicTextChannelId !== undefined) {
    await pool.query(
      `INSERT INTO music_settings (guild_id, voice_channel_id, text_channel_id)
       VALUES ($1, $2, $3)
       ON CONFLICT (guild_id) DO UPDATE SET
         voice_channel_id = COALESCE($2, music_settings.voice_channel_id),
         text_channel_id = COALESCE($3, music_settings.text_channel_id),
         updated_at = NOW()`,
      [
        auth.guildId,
        nullableSnowflake(body.musicVoiceChannelId),
        nullableSnowflake(body.musicTextChannelId),
      ],
    );
  }

  let syncResult = null;
  let warning: string | null = null;
  if (body.applyEverywhere === true) {
    await pool.query(`UPDATE products SET accent_color = $2 WHERE guild_id = $1`, [
      auth.guildId,
      globalAccentColor,
    ]);
    await pool.query(`UPDATE guides SET accent_color = $2 WHERE guild_id = $1`, [
      auth.guildId,
      globalAccentColor,
    ]);
    await pool.query(`UPDATE music_settings SET card_accent_color = $2 WHERE guild_id = $1`, [
      auth.guildId,
      intToHexColor(globalAccentColor),
    ]);
    await pool.query(
      `UPDATE managed_panels
       SET payload_json = jsonb_set(COALESCE(payload_json, '{}'::jsonb), '{accentColor}', to_jsonb($2::int), true)
       WHERE guild_id = $1 AND panel_key IN ('welcome-config', 'rules', 'links', 'ticket-panel', 'review-panel')`,
      [auth.guildId, globalAccentColor],
    );
    const bridge = await callBotBridge('/internal/sync/global-accent', 'POST', {
      guildId: auth.guildId,
      colorInt: globalAccentColor,
    });
    syncResult = bridge.data ?? null;
    if (!bridge.ok) warning = bridge.error ?? null;
  } else {
    const bridge = await callBotBridge('/internal/cache/invalidate', 'POST', {
      guildId: auth.guildId,
    });
    if (!bridge.ok) warning = bridge.error ?? null;
  }

  return NextResponse.json({
    ok: true,
    globalAccentColor,
    globalAccentHex: intToHexColor(globalAccentColor),
    syncResult,
    warning,
  });
}
