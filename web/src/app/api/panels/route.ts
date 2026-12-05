import { NextResponse, type NextRequest } from 'next/server';
import { callBotBridge } from '@/lib/botBridge';
import { ensureDashboardDb } from '@/lib/db';
import { requireApiSession } from '@/lib/routeAuth';
import { hexToIntColor } from '@/lib/shared';

const EDITABLE_PANEL_KEYS = new Set([
  'welcome-config',
  'rules',
  'links',
  'ticket-panel',
  'review-panel',
]);

export async function POST(req: NextRequest) {
  const auth = await requireApiSession();
  if (!auth.ok) return auth.response;

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const action = String(body.action ?? 'save_panel');

  if (action === 'announcement') {
    const title = String(body.title ?? '').trim();
    const message = String(body.message ?? '').trim();
    if (!title || !message) {
      return NextResponse.json(
        { error: 'Announcement title and message are required' },
        { status: 400 },
      );
    }

    const accentColor =
      typeof body.accentColor === 'number'
        ? body.accentColor
        : typeof body.accentHex === 'string'
          ? hexToIntColor(body.accentHex)
          : undefined;

    const buttons = Array.isArray(body.buttons)
      ? body.buttons
          .filter(
            (b): b is { id?: string; label: string; url: string; emoji?: string } =>
              Boolean(b && typeof b === 'object'),
          )
          .map((b, idx) => ({
            id: String(b.id ?? `ann-${idx + 1}`).trim(),
            label: String(b.label ?? '').trim(),
            url: String(b.url ?? '').trim(),
            ...(typeof b.emoji === 'string' && b.emoji.trim() ? { emoji: b.emoji.trim() } : {}),
          }))
          .filter((b) => b.label && b.url)
      : [];

    const bridge = await callBotBridge('/internal/post/announcement', 'POST', {
      guildId: auth.guildId,
      channelId: typeof body.channelId === 'string' && body.channelId ? body.channelId : null,
      title,
      message,
      tag: typeof body.tag === 'string' && body.tag.trim() ? body.tag.trim() : undefined,
      thumbnailUrl:
        typeof body.thumbnailUrl === 'string' && body.thumbnailUrl.trim()
          ? body.thumbnailUrl.trim()
          : null,
      bannerUrl: typeof body.bannerUrl === 'string' && body.bannerUrl.trim() ? body.bannerUrl.trim() : null,
      footerText:
        typeof body.footerText === 'string' && body.footerText.trim()
          ? body.footerText.trim()
          : null,
      buttons,
      pingMode: body.pingMode ?? 'none',
      accentColor,
      authorTag: auth.session.username,
    });

    if (!bridge.ok) {
      return NextResponse.json({ error: bridge.error || 'Failed to publish announcement' }, { status: 400 });
    }
    return NextResponse.json({ ok: true, ...(bridge.data ?? {}) });
  }

  if (action === 'welcome_test') {
    const bridge = await callBotBridge('/internal/sync/panel', 'POST', {
      guildId: auth.guildId,
      panelKey: 'welcome-test',
      mediaChanged: true,
    });
    if (!bridge.ok) {
      return NextResponse.json({ error: bridge.error || 'Failed to dispatch welcome preview' }, { status: 400 });
    }
    return NextResponse.json({ ok: true, ...(bridge.data ?? {}) });
  }

  const panelKey = String(body.panelKey ?? '');
  if (!EDITABLE_PANEL_KEYS.has(panelKey)) {
    return NextResponse.json({ error: `Unsupported panelKey: ${panelKey}` }, { status: 400 });
  }

  const rawPayload =
    body.payload && typeof body.payload === 'object' ? (body.payload as Record<string, unknown>) : {};

  // Normalize accentColor if hex was provided
  const payload: Record<string, unknown> = { ...rawPayload };
  if (typeof payload.accentHex === 'string') {
    payload.accentColor = hexToIntColor(payload.accentHex);
    delete payload.accentHex;
  }

  const pool = await ensureDashboardDb();
  const existingRes = await pool.query(
    `SELECT channel_id, message_id FROM managed_panels WHERE guild_id = $1 AND panel_key = $2 LIMIT 1`,
    [auth.guildId, panelKey],
  );
  const existingChannelId = (existingRes.rows[0]?.channel_id as string | undefined) ?? '0';
  const existingMessageId = (existingRes.rows[0]?.message_id as string | undefined) ?? '0';

  await pool.query(
    `INSERT INTO managed_panels (guild_id, panel_key, channel_id, message_id, payload_json, updated_at)
     VALUES ($1, $2, $3, $4, $5::jsonb, NOW())
     ON CONFLICT (guild_id, panel_key) DO UPDATE SET
       payload_json = EXCLUDED.payload_json,
       updated_at = NOW()`,
    [auth.guildId, panelKey, existingChannelId, existingMessageId, JSON.stringify(payload)],
  );

  let botSynced = false;
  let syncData: Record<string, unknown> | null = null;
  let warning: string | null = null;

  if (body.syncToDiscord !== false && panelKey !== 'welcome-config') {
    const bridge = await callBotBridge('/internal/sync/panel', 'POST', {
      guildId: auth.guildId,
      panelKey,
      mediaChanged: body.mediaChanged !== false,
    });
    botSynced = bridge.ok;
    syncData = bridge.data ?? null;
    if (!bridge.ok) {
      warning = bridge.error ?? 'Could not sync to Discord';
    }
  } else {
    const inv = await callBotBridge('/internal/cache/invalidate', 'POST', { guildId: auth.guildId });
    botSynced = inv.ok;
  }

  return NextResponse.json({
    ok: true,
    panelKey,
    botSynced,
    syncData,
    warning,
  });
}
