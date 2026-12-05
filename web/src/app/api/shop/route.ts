import { NextResponse, type NextRequest } from 'next/server';
import { callBotBridge } from '@/lib/botBridge';
import { ensureDashboardDb } from '@/lib/db';
import { requireApiSession } from '@/lib/routeAuth';
import { hexToIntColor, normalizeButtonConfigClient, toSlugClient } from '@/lib/shared';

export async function POST(req: NextRequest) {
  const auth = await requireApiSession();
  if (!auth.ok) return auth.response;

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const title = String(body.title ?? '').trim();
  const rawSlug = String(body.slug ?? title);
  const slug = toSlugClient(rawSlug);

  if (!slug || !title) {
    return NextResponse.json({ error: 'Product title and slug are required' }, { status: 400 });
  }

  const distributionMode =
    String(body.distributionMode ?? 'paid').trim().toLowerCase() === 'free' ? 'free' : 'paid';

  let plans = Array.isArray(body.plans)
    ? body.plans
        .filter((p): p is { label: string; price: string } => Boolean(p && typeof p === 'object'))
        .map((p) => ({
          label: String(p.label ?? '').trim(),
          price: String(p.price ?? '').trim(),
        }))
        .filter((p) => p.label && p.price)
    : [];

  if (plans.length === 0) {
    if (distributionMode === 'free') {
      plans = [{ label: 'Instant Download', price: 'Free' }];
    } else {
      return NextResponse.json({ error: 'Add at least one pricing plan' }, { status: 400 });
    }
  }

  const features = Array.isArray(body.features)
    ? body.features.map((f) => String(f).trim()).filter(Boolean)
    : typeof body.featuresText === 'string'
      ? body.featuresText
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean)
      : [];

  const accentColor =
    typeof body.accentColor === 'number'
      ? body.accentColor
      : hexToIntColor(typeof body.accentHex === 'string' ? body.accentHex : '#ef4444');

  const channelId =
    typeof body.channelId === 'string' && /^\d{17,20}$/.test(body.channelId.trim())
      ? body.channelId.trim()
      : null;

  const grantRoleId =
    typeof body.grantRoleId === 'string' && /^\d{17,20}$/.test(body.grantRoleId.trim())
      ? body.grantRoleId.trim()
      : null;

  const requiredRoleId =
    typeof body.requiredRoleId === 'string' && /^\d{17,20}$/.test(body.requiredRoleId.trim())
      ? body.requiredRoleId.trim()
      : null;

  const rawDeliveryTarget = String(body.deliveryTarget ?? 'auto').trim().toLowerCase();
  const deliveryTarget = [
    'auto',
    'ticket_and_dm',
    'ticket_only',
    'dm_only',
    'ephemeral',
    'ephemeral_and_dm',
  ].includes(rawDeliveryTarget)
    ? rawDeliveryTarget
    : 'auto';

  const packageUrl =
    typeof body.packageUrl === 'string' && body.packageUrl.trim() ? body.packageUrl.trim() : null;
  const packageNotes =
    typeof body.packageNotes === 'string' && body.packageNotes.trim()
      ? body.packageNotes.trim()
      : null;

  const normalizedBtn = normalizeButtonConfigClient(body.buttonConfig);
  const buttonConfigJson = {
    showPrimary: normalizedBtn.showPrimary,
    primaryLabel: normalizedBtn.primaryLabel.trim() || null,
    primaryEmoji: normalizedBtn.primaryEmoji.trim() || null,
    primaryStyle: normalizedBtn.primaryStyle,
    showAsk: normalizedBtn.showAsk,
    askLabel: normalizedBtn.askLabel.trim() || null,
    askEmoji: normalizedBtn.askEmoji.trim() || null,
    askStyle: normalizedBtn.askStyle,
    linkMode: normalizedBtn.linkMode,
    linkLabel: normalizedBtn.linkLabel.trim() || null,
    linkEmoji: normalizedBtn.linkEmoji.trim() || null,
    linkTarget: normalizedBtn.linkTarget.trim() || null,
  };

  const pool = await ensureDashboardDb();
  await pool.query(
    `INSERT INTO products (
      guild_id, slug, title, category, license, status, distribution_mode, promo_text, plans_json, delivery,
      package_url, package_notes, delivery_target, grant_role_id, required_role_id, button_config_json,
      features_json, included, requirements, refund_policy, thumbnail_url, banner_url,
      accent_color, footer_text, channel_id, updated_at
    ) VALUES (
      $1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10,
      $11, $12, $13, $14, $15, $16::jsonb,
      $17::jsonb, $18, $19, $20, $21, $22,
      $23, $24, COALESCE($25, NULL), NOW()
    )
    ON CONFLICT (guild_id, slug) DO UPDATE SET
      title = EXCLUDED.title,
      category = EXCLUDED.category,
      license = EXCLUDED.license,
      status = EXCLUDED.status,
      distribution_mode = EXCLUDED.distribution_mode,
      promo_text = EXCLUDED.promo_text,
      plans_json = EXCLUDED.plans_json,
      delivery = EXCLUDED.delivery,
      package_url = EXCLUDED.package_url,
      package_notes = EXCLUDED.package_notes,
      delivery_target = EXCLUDED.delivery_target,
      grant_role_id = EXCLUDED.grant_role_id,
      required_role_id = EXCLUDED.required_role_id,
      button_config_json = EXCLUDED.button_config_json,
      features_json = EXCLUDED.features_json,
      included = EXCLUDED.included,
      requirements = EXCLUDED.requirements,
      refund_policy = EXCLUDED.refund_policy,
      thumbnail_url = EXCLUDED.thumbnail_url,
      banner_url = EXCLUDED.banner_url,
      accent_color = EXCLUDED.accent_color,
      footer_text = EXCLUDED.footer_text,
      channel_id = COALESCE(EXCLUDED.channel_id, products.channel_id),
      updated_at = NOW()`,
    [
      auth.guildId,
      slug,
      title,
      String(body.category ?? 'GENERAL').trim() || 'GENERAL',
      String(body.license ?? 'STANDARD').trim() || 'STANDARD',
      String(body.status ?? 'available').trim() || 'available',
      distributionMode,
      typeof body.promoText === 'string' && body.promoText.trim() ? body.promoText.trim() : null,
      JSON.stringify(plans),
      String(body.delivery ?? (distributionMode === 'free' ? 'Instant Download' : 'Within 1 hour')).trim() ||
        'Within 1 hour',
      packageUrl,
      packageNotes,
      deliveryTarget,
      grantRoleId,
      requiredRoleId,
      JSON.stringify(buttonConfigJson),
      JSON.stringify(features),
      typeof body.included === 'string' && body.included.trim() ? body.included.trim() : null,
      typeof body.requirements === 'string' && body.requirements.trim()
        ? body.requirements.trim()
        : null,
      typeof body.refundPolicy === 'string' && body.refundPolicy.trim()
        ? body.refundPolicy.trim()
        : null,
      typeof body.thumbnailUrl === 'string' && body.thumbnailUrl.trim()
        ? body.thumbnailUrl.trim()
        : null,
      typeof body.bannerUrl === 'string' && body.bannerUrl.trim() ? body.bannerUrl.trim() : null,
      accentColor,
      typeof body.footerText === 'string' && body.footerText.trim()
        ? body.footerText.trim()
        : 'INDRA BOT SYSTEM',
      channelId,
    ],
  );

  let botSynced = false;
  let syncData: Record<string, unknown> | null = null;
  let warning: string | null = null;

  if (body.syncToDiscord === true) {
    const bridge = await callBotBridge('/internal/sync/shop', 'POST', {
      guildId: auth.guildId,
      slug,
      channelId,
      newChannelName:
        typeof body.newChannelName === 'string' && body.newChannelName.trim()
          ? body.newChannelName.trim()
          : null,
      newChannelParentId:
        typeof body.newChannelParentId === 'string' && /^\d{17,20}$/.test(body.newChannelParentId)
          ? body.newChannelParentId
          : null,
    });
    botSynced = bridge.ok;
    syncData = bridge.data ?? null;
    if (!bridge.ok) warning = bridge.error ?? 'Saved to Neon DB, Discord sync failed';
  } else {
    await callBotBridge('/internal/cache/invalidate', 'POST', { guildId: auth.guildId });
  }

  return NextResponse.json({
    ok: true,
    slug,
    botSynced,
    syncData,
    warning,
  });
}

export async function DELETE(req: NextRequest) {
  const auth = await requireApiSession();
  if (!auth.ok) return auth.response;

  const slugQuery = req.nextUrl.searchParams.get('slug');
  const deleteDbQuery = req.nextUrl.searchParams.get('deleteDb');
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const slug = toSlugClient(String(slugQuery ?? body.slug ?? ''));
  const deleteDb = deleteDbQuery === 'true' || body.deleteDb === true;

  if (!slug) {
    return NextResponse.json({ error: 'Product slug is required' }, { status: 400 });
  }

  const bridge = await callBotBridge('/internal/delete/shop', 'POST', {
    guildId: auth.guildId,
    slug,
    deleteDb,
  });

  if (!bridge.ok) {
    const pool = await ensureDashboardDb();
    await pool.query(`DELETE FROM managed_panels WHERE guild_id = $1 AND panel_key = $2`, [
      auth.guildId,
      `shop:${slug}`,
    ]);
    if (deleteDb) {
      await pool.query(`DELETE FROM products WHERE guild_id = $1 AND slug = $2`, [
        auth.guildId,
        slug,
      ]);
    }
    return NextResponse.json({
      ok: true,
      slug,
      botSynced: false,
      warning: bridge.error ?? 'Deleted from Neon DB (bot offline)',
    });
  }

  return NextResponse.json({ ok: true, slug, botSynced: true, ...(bridge.data ?? {}) });
}
