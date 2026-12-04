import { NextResponse, type NextRequest } from 'next/server';
import { callBotBridge } from '@/lib/botBridge';
import { requireApiSession } from '@/lib/routeAuth';

export async function POST(req: NextRequest) {
  const auth = await requireApiSession();
  if (!auth.ok) return auth.response;

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const action = String(body.action ?? '');

  if (action === 'preview') {
    const bridge = await callBotBridge(
      '/internal/migrate/preview',
      'POST',
      {
        guildId: auth.guildId,
        mode: body.mode ?? 'proofs',
        sourceChannelId:
          typeof body.sourceChannelId === 'string' && body.sourceChannelId.trim()
            ? body.sourceChannelId.trim()
            : null,
        limit: Number(body.limit ?? 100),
        defaultProductSlug:
          typeof body.defaultProductSlug === 'string' ? body.defaultProductSlug.trim() : undefined,
        includeAlreadyStyled: Boolean(body.includeAlreadyStyled),
      },
      45_000,
    );
    if (!bridge.ok) {
      return NextResponse.json(
        { error: bridge.error || 'Could not scan channel messages' },
        { status: 400 },
      );
    }
    return NextResponse.json({ ok: true, ...(bridge.data ?? {}) });
  }

  if (action === 'execute') {
    const bridge = await callBotBridge(
      '/internal/migrate/execute',
      'POST',
      {
        guildId: auth.guildId,
        mode: body.mode ?? 'proofs',
        sourceChannelId:
          typeof body.sourceChannelId === 'string' && body.sourceChannelId.trim()
            ? body.sourceChannelId.trim()
            : null,
        targetChannelId:
          typeof body.targetChannelId === 'string' && body.targetChannelId.trim()
            ? body.targetChannelId.trim()
            : null,
        limit: Number(body.limit ?? 100),
        defaultProductSlug:
          typeof body.defaultProductSlug === 'string' ? body.defaultProductSlug.trim() : undefined,
        deleteOriginals: body.deleteOriginals !== false,
        saveMediaToNeon: body.saveMediaToNeon !== false,
        createOrdersFromProofs: Boolean(body.createOrdersFromProofs),
        includeAlreadyStyled: Boolean(body.includeAlreadyStyled),
      },
      120_000,
    );
    if (!bridge.ok) {
      return NextResponse.json(
        { error: bridge.error || 'Channel migration failed' },
        { status: 400 },
      );
    }
    return NextResponse.json({ ok: true, ...(bridge.data ?? {}) });
  }

  if (action === 'roles') {
    const bridge = await callBotBridge(
      '/internal/migrate/roles',
      'POST',
      {
        guildId: auth.guildId,
        sourceRoleIds: Array.isArray(body.sourceRoleIds) ? body.sourceRoleIds : [],
        productSlug: typeof body.productSlug === 'string' ? body.productSlug.trim() : undefined,
        planLabel: typeof body.planLabel === 'string' ? body.planLabel.trim() : undefined,
        durationRaw: typeof body.durationRaw === 'string' ? body.durationRaw.trim() : 'lifetime',
        grantUnifiedClientRole: body.grantUnifiedClientRole !== false,
        dryRun: Boolean(body.dryRun),
      },
      60_000,
    );
    if (!bridge.ok) {
      return NextResponse.json(
        { error: bridge.error || 'Role sync failed' },
        { status: 400 },
      );
    }
    return NextResponse.json({ ok: true, ...(bridge.data ?? {}) });
  }

  if (action === 'sync_all') {
    const bridge = await callBotBridge(
      '/internal/migrate/sync-all',
      'POST',
      { guildId: auth.guildId },
      60_000,
    );
    if (!bridge.ok) {
      return NextResponse.json(
        { error: bridge.error || 'Full server sync failed' },
        { status: 400 },
      );
    }
    return NextResponse.json({ ok: true, ...(bridge.data ?? {}) });
  }

  return NextResponse.json({ error: `Unknown migrate action: ${action}` }, { status: 400 });
}
