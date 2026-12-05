import { createHmac, timingSafeEqual } from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { ensureDashboardDb } from '@/lib/db';
import { getDashboardEnv } from '@/lib/env';

interface DeliveryTokenClaims {
  a: string;
  g: string;
  p: string;
  u: string;
  exp: number;
}

function verifyToken(token: string, secret: string): DeliveryTokenClaims | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, providedSig] = parts;
  if (!payloadB64 || !providedSig) return null;

  const expectedSig = createHmac('sha256', secret).update(payloadB64).digest('base64url');
  if (providedSig.length !== expectedSig.length) return null;
  if (!timingSafeEqual(Buffer.from(providedSig), Buffer.from(expectedSig))) {
    return null;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(payloadB64, 'base64url').toString('utf8'),
    ) as Partial<DeliveryTokenClaims>;
    if (
      typeof parsed.a !== 'string' ||
      typeof parsed.g !== 'string' ||
      typeof parsed.exp !== 'number'
    ) {
      return null;
    }
    if (Math.floor(Date.now() / 1000) > parsed.exp) {
      return null;
    }
    return parsed as DeliveryTokenClaims;
  } catch {
    return null;
  }
}

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ token: string }> },
) {
  const { token } = await context.params;
  if (!token || token.length > 600) {
    return NextResponse.json({ error: 'Invalid download link.' }, { status: 400 });
  }

  const env = getDashboardEnv();
  const claims = verifyToken(token, env.bridgeSecret);
  if (!claims) {
    return NextResponse.json(
      { error: 'Download link is invalid or has expired. Click Get Product / Deliver again in Discord.' },
      { status: 403 },
    );
  }

  const pool = await ensureDashboardDb();
  const res = await pool.query(
    `SELECT filename, mime_type, data_base64
     FROM media_assets
     WHERE id = $1 AND guild_id = $2
     LIMIT 1`,
    [claims.a, claims.g],
  );

  const row = res.rows[0];
  if (!row) {
    return NextResponse.json(
      { error: 'Product package is no longer available in the vault.' },
      { status: 404 },
    );
  }

  const filename = String(row.filename || 'product-package.zip').replace(/["\\\r\n]/g, '-');
  const buffer = Buffer.from(String(row.data_base64), 'base64');

  return new NextResponse(new Uint8Array(buffer), {
    status: 200,
    headers: {
      'Content-Type': String(row.mime_type || 'application/octet-stream'),
      'Content-Length': String(buffer.byteLength),
      'Content-Disposition': `attachment; filename="${filename}"`,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store',
    },
  });
}
