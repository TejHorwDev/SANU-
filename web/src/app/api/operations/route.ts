import { NextResponse, type NextRequest } from 'next/server';
import { callBotBridge } from '@/lib/botBridge';
import { ensureDashboardDb } from '@/lib/db';
import { requireApiSession } from '@/lib/routeAuth';

export async function POST(req: NextRequest) {
  const auth = await requireApiSession();
  if (!auth.ok) return auth.response;

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const action = String(body.action ?? '');
  const pool = await ensureDashboardDb();

  if (action === 'update_ticket_status') {
    const ticketId = Number(body.ticketId);
    const status = String(body.status ?? '');
    if (!Number.isFinite(ticketId) || !['open', 'claimed', 'closed'].includes(status)) {
      return NextResponse.json({ error: 'Valid ticketId and status required' }, { status: 400 });
    }
    await pool.query(
      `UPDATE tickets
       SET status = $3,
           closed_at = CASE WHEN $3 = 'closed' THEN COALESCE(closed_at, NOW()) ELSE NULL END
       WHERE id = $1 AND guild_id = $2`,
      [ticketId, auth.guildId, status],
    );
    return NextResponse.json({ ok: true, ticketId, status });
  }

  if (action === 'delete_review') {
    const reviewId = Number(body.reviewId);
    if (!Number.isFinite(reviewId)) {
      return NextResponse.json({ error: 'Valid reviewId required' }, { status: 400 });
    }
    const bridge = await callBotBridge('/internal/reviews/delete', 'POST', {
      guildId: auth.guildId,
      reviewId,
    });
    if (!bridge.ok) {
      await pool.query(`DELETE FROM reviews WHERE id = $1 AND guild_id = $2`, [
        reviewId,
        auth.guildId,
      ]);
      return NextResponse.json({
        ok: true,
        reviewId,
        botSynced: false,
        warning: bridge.error ?? 'Deleted review from Neon DB (bot offline)',
      });
    }
    return NextResponse.json({ ok: true, reviewId, botSynced: true, ...(bridge.data ?? {}) });
  }

  if (action === 'post_proof') {
    const bridge = await callBotBridge('/internal/post/proof', 'POST', {
      guildId: auth.guildId,
      buyerUserId: typeof body.buyerUserId === 'string' && body.buyerUserId.trim() ? body.buyerUserId.trim() : null,
      productSlug: String(body.productSlug ?? ''),
      planLabel: String(body.planLabel ?? ''),
      amountText: typeof body.amountText === 'string' && body.amountText.trim() ? body.amountText.trim() : null,
      paymentMethod:
        typeof body.paymentMethod === 'string' && body.paymentMethod.trim()
          ? body.paymentMethod.trim()
          : null,
      proofUrl: typeof body.proofUrl === 'string' && body.proofUrl.trim() ? body.proofUrl.trim() : null,
      notes: typeof body.notes === 'string' && body.notes.trim() ? body.notes.trim() : null,
      anonymous: Boolean(body.anonymous),
      verifiedByTag: auth.session.username,
    });
    if (!bridge.ok) {
      return NextResponse.json({ error: bridge.error || 'Could not post payment proof' }, { status: 400 });
    }
    return NextResponse.json({ ok: true, ...(bridge.data ?? {}) });
  }

  const orderActionMap: Record<string, 'grant' | 'renew' | 'revoke' | 'sweep'> = {
    order_grant: 'grant',
    order_renew: 'renew',
    order_revoke: 'revoke',
    order_sweep: 'sweep',
  };

  const mapped = orderActionMap[action];
  if (!mapped) {
    return NextResponse.json({ error: `Unknown operations action: ${action}` }, { status: 400 });
  }

  const bridge = await callBotBridge('/internal/orders/action', 'POST', {
    guildId: auth.guildId,
    action: mapped,
    orderId: typeof body.orderId === 'number' ? body.orderId : Number(body.orderId) || undefined,
    userId: typeof body.userId === 'string' ? body.userId.trim() : undefined,
    productSlug: typeof body.productSlug === 'string' ? body.productSlug.trim() : undefined,
    planLabel: typeof body.planLabel === 'string' ? body.planLabel.trim() : undefined,
    durationRaw: typeof body.durationRaw === 'string' ? body.durationRaw.trim() : undefined,
    amountText: typeof body.amountText === 'string' ? body.amountText.trim() : null,
    paymentMethod: typeof body.paymentMethod === 'string' ? body.paymentMethod.trim() : null,
    postProof: Boolean(body.postProof),
    proofUrl: typeof body.proofUrl === 'string' ? body.proofUrl.trim() : null,
  });

  if (!bridge.ok) {
    return NextResponse.json({ error: bridge.error || 'Order action failed' }, { status: 400 });
  }
  return NextResponse.json({ ok: true, ...(bridge.data ?? {}) });
}
