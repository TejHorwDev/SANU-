import { NextResponse, type NextRequest } from 'next/server';
import { callBotBridge } from '@/lib/botBridge';
import { ensureDashboardDb } from '@/lib/db';
import { requireApiSession } from '@/lib/routeAuth';
import { hexToIntColor, toSlugClient } from '@/lib/shared';

export async function POST(req: NextRequest) {
  const auth = await requireApiSession();
  if (!auth.ok) return auth.response;

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const title = String(body.title ?? '').trim();
  const slug = toSlugClient(String(body.slug ?? title));

  if (!slug || !title) {
    return NextResponse.json({ error: 'Guide title and slug are required' }, { status: 400 });
  }

  const sections = Array.isArray(body.sections)
    ? body.sections
        .filter(
          (
            s,
          ): s is {
            heading: string;
            body: string;
            linkLabel?: string | null;
            linkUrl?: string | null;
            linkEmoji?: string | null;
          } => Boolean(s && typeof s === 'object'),
        )
        .map((s) => ({
          heading: String(s.heading ?? '').trim(),
          body: String(s.body ?? '').trim(),
          linkLabel:
            typeof s.linkLabel === 'string' && s.linkLabel.trim() ? s.linkLabel.trim() : null,
          linkUrl: typeof s.linkUrl === 'string' && s.linkUrl.trim() ? s.linkUrl.trim() : null,
          linkEmoji:
            typeof s.linkEmoji === 'string' && s.linkEmoji.trim() ? s.linkEmoji.trim() : null,
        }))
        .filter((s) => s.heading && s.body)
    : [];

  const buttons = Array.isArray(body.buttons)
    ? body.buttons
        .filter(
          (
            b,
          ): b is {
            id?: string;
            label: string;
            url: string;
            emoji?: string | null;
            note?: string | null;
          } => Boolean(b && typeof b === 'object'),
        )
        .map((b, idx) => ({
          id: String(b.id ?? `btn-${idx + 1}`).trim(),
          label: String(b.label ?? '').trim(),
          url: String(b.url ?? '').trim(),
          emoji: typeof b.emoji === 'string' && b.emoji.trim() ? b.emoji.trim() : null,
          note: typeof b.note === 'string' && b.note.trim() ? b.note.trim() : null,
        }))
        .filter((b) => b.label && b.url)
        .slice(0, 15)
    : [];

  const faqItems = Array.isArray(body.faqItems)
    ? body.faqItems
        .filter(
          (f): f is { id?: string; label: string; answer: string } =>
            Boolean(f && typeof f === 'object'),
        )
        .map((f, idx) => ({
          id: String(f.id ?? `faq-${idx + 1}`).trim(),
          label: String(f.label ?? '').trim(),
          answer: String(f.answer ?? '').trim(),
        }))
        .filter((f) => f.label && f.answer)
    : [];

  const rawLayout =
    body.layoutConfig && typeof body.layoutConfig === 'object'
      ? (body.layoutConfig as Record<string, unknown>)
      : {};
  const layoutConfig = {
    showHeader: typeof rawLayout.showHeader === 'boolean' ? rawLayout.showHeader : true,
    showFooter: typeof rawLayout.showFooter === 'boolean' ? rawLayout.showFooter : true,
    showFaq: typeof rawLayout.showFaq === 'boolean' ? rawLayout.showFaq : true,
    showDownloadList:
      typeof rawLayout.showDownloadList === 'boolean' ? rawLayout.showDownloadList : true,
    faqPlaceholder:
      typeof rawLayout.faqPlaceholder === 'string' && rawLayout.faqPlaceholder.trim()
        ? rawLayout.faqPlaceholder.trim()
        : null,
    pingTarget:
      typeof rawLayout.pingTarget === 'string' && rawLayout.pingTarget.trim()
        ? rawLayout.pingTarget.trim()
        : null,
  };

  const accentColor =
    typeof body.accentColor === 'number'
      ? body.accentColor
      : hexToIntColor(typeof body.accentHex === 'string' ? body.accentHex : '#ef4444');

  const channelId =
    typeof body.channelId === 'string' && /^\d{17,20}$/.test(body.channelId.trim())
      ? body.channelId.trim()
      : null;

  const pool = await ensureDashboardDb();
  await pool.query(
    `INSERT INTO guides (
      guild_id, slug, title, subtitle, eyebrow, footer_text,
      sections_json, buttons_json, faq_items_json, layout_config_json,
      thumbnail_url, banner_url, accent_color, channel_id, updated_at
    ) VALUES (
      $1, $2, $3, $4, $5, $6,
      $7::jsonb, $8::jsonb, $9::jsonb, $10::jsonb,
      $11, $12, $13, $14, NOW()
    )
    ON CONFLICT (guild_id, slug) DO UPDATE SET
      title = EXCLUDED.title,
      subtitle = EXCLUDED.subtitle,
      eyebrow = EXCLUDED.eyebrow,
      footer_text = EXCLUDED.footer_text,
      sections_json = EXCLUDED.sections_json,
      buttons_json = EXCLUDED.buttons_json,
      faq_items_json = EXCLUDED.faq_items_json,
      layout_config_json = EXCLUDED.layout_config_json,
      thumbnail_url = EXCLUDED.thumbnail_url,
      banner_url = EXCLUDED.banner_url,
      accent_color = EXCLUDED.accent_color,
      channel_id = COALESCE(EXCLUDED.channel_id, guides.channel_id),
      updated_at = NOW()`,
    [
      auth.guildId,
      slug,
      title,
      typeof body.subtitle === 'string' && body.subtitle.trim() ? body.subtitle.trim() : null,
      typeof body.eyebrow === 'string' && body.eyebrow.trim() ? body.eyebrow.trim() : null,
      typeof body.footerText === 'string' && body.footerText.trim()
        ? body.footerText.trim()
        : null,
      JSON.stringify(sections),
      JSON.stringify(buttons),
      JSON.stringify(faqItems),
      JSON.stringify(layoutConfig),
      typeof body.thumbnailUrl === 'string' && body.thumbnailUrl.trim()
        ? body.thumbnailUrl.trim()
        : null,
      typeof body.bannerUrl === 'string' && body.bannerUrl.trim() ? body.bannerUrl.trim() : null,
      accentColor,
      channelId,
    ],
  );

  let botSynced = false;
  let syncData: Record<string, unknown> | null = null;
  let warning: string | null = null;

  if (body.syncToDiscord === true) {
    const bridge = await callBotBridge('/internal/sync/guide', 'POST', {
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

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const slug = toSlugClient(String(req.nextUrl.searchParams.get('slug') ?? body.slug ?? ''));
  const deleteDb = req.nextUrl.searchParams.get('deleteDb') === 'true' || body.deleteDb === true;

  if (!slug) {
    return NextResponse.json({ error: 'Guide slug is required' }, { status: 400 });
  }

  const bridge = await callBotBridge('/internal/delete/guide', 'POST', {
    guildId: auth.guildId,
    slug,
    deleteDb,
  });

  if (!bridge.ok) {
    const pool = await ensureDashboardDb();
    await pool.query(`DELETE FROM managed_panels WHERE guild_id = $1 AND panel_key = $2`, [
      auth.guildId,
      `guide:${slug}`,
    ]);
    if (deleteDb) {
      await pool.query(`DELETE FROM guides WHERE guild_id = $1 AND slug = $2`, [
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

  return NextResponse.json({ ok: true, slug, botSynced: true });
}
