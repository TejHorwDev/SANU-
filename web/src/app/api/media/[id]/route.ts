import { NextResponse, type NextRequest } from 'next/server';
import { ensureDashboardDb } from '@/lib/db';
import { requireApiSession } from '@/lib/routeAuth';

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  if (!id || !/^[a-zA-Z0-9_-]{6,64}$/.test(id)) {
    return NextResponse.json({ error: 'Invalid media ID' }, { status: 400 });
  }

  const pool = await ensureDashboardDb();
  const res = await pool.query(
    `SELECT filename, mime_type, data_base64 FROM media_assets WHERE id = $1 LIMIT 1`,
    [id],
  );

  const row = res.rows[0];
  if (!row) {
    return NextResponse.json({ error: 'Media asset not found' }, { status: 404 });
  }

  const buffer = Buffer.from(String(row.data_base64), 'base64');
  return new NextResponse(new Uint8Array(buffer), {
    status: 200,
    headers: {
      'Content-Type': String(row.mime_type || 'application/octet-stream'),
      'Content-Length': String(buffer.byteLength),
      'Content-Disposition': `inline; filename="${String(row.filename).replace(/"/g, '')}"`,
      'Cache-Control': 'public, max-age=31536000, immutable',
    },
  });
}

export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireApiSession();
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  if (!id || !/^[a-zA-Z0-9_-]{6,64}$/.test(id)) {
    return NextResponse.json({ error: 'Invalid media ID' }, { status: 400 });
  }

  const pool = await ensureDashboardDb();
  const res = await pool.query(
    `DELETE FROM media_assets WHERE id = $1 AND guild_id = $2 RETURNING id`,
    [id, auth.guildId],
  );

  if (res.rowCount === 0) {
    return NextResponse.json({ error: 'Media asset not found in this server' }, { status: 404 });
  }

  return NextResponse.json({ ok: true, deletedId: id });
}
