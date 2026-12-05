import { NextResponse, type NextRequest } from 'next/server';
import { ensureDashboardDb } from '@/lib/db';
import { requireApiSession } from '@/lib/routeAuth';

export async function GET(req: NextRequest) {
  const auth = await requireApiSession();
  if (!auth.ok) return auth.response;

  const tag = req.nextUrl.searchParams.get('tag')?.trim() || '';
  const kind = req.nextUrl.searchParams.get('kind')?.trim() || '';

  const pool = await ensureDashboardDb();
  const conditions: string[] = ['guild_id = $1'];
  const params: unknown[] = [auth.guildId];

  if (tag && tag !== 'all') {
    params.push(tag);
    conditions.push(`tag = $${params.length}`);
  }
  if (kind === 'gif') {
    conditions.push(`mime_type = 'image/gif'`);
  } else if (kind === 'image') {
    conditions.push(`mime_type LIKE 'image/%' AND mime_type <> 'image/gif'`);
  } else if (kind === 'video') {
    conditions.push(`mime_type LIKE 'video/%'`);
  } else if (kind === 'package') {
    conditions.push(`tag = 'package'`);
  }

  const res = await pool.query(
    `SELECT id, guild_id, filename, mime_type, byte_size, tag, created_at
     FROM media_assets
     WHERE ${conditions.join(' AND ')}
     ORDER BY created_at DESC`,
    params,
  );

  const items = res.rows.map((row) => ({
    id: String(row.id),
    guildId: String(row.guild_id),
    filename: String(row.filename),
    mimeType: String(row.mime_type),
    byteSize: Number(row.byte_size),
    tag: String(row.tag),
    createdAt: new Date(row.created_at).toISOString(),
    dbUri: `dbmedia://${row.id}/${row.filename}`,
    url: `/api/media/${row.id}`,
  }));

  return NextResponse.json({ items });
}
