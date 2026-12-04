import { NextResponse, type NextRequest } from 'next/server';
import {
  getServerSession,
  SESSION_COOKIE_NAME,
  signDashboardSession,
} from '@/lib/auth';
import { fetchBotGuilds } from '@/lib/botBridge';
import { getDashboardEnv } from '@/lib/env';

export async function POST(req: NextRequest) {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }

  const body = (await req.json().catch(() => ({}))) as { guildId?: string };
  const targetGuildId = typeof body.guildId === 'string' ? body.guildId.trim() : '';
  if (!/^\d{17,20}$/.test(targetGuildId)) {
    return NextResponse.json({ error: 'Valid guildId is required' }, { status: 400 });
  }

  const env = getDashboardEnv();
  const isPrivileged =
    session.authMode === 'local' ||
    env.botOwnerIds.includes(session.userId) ||
    targetGuildId === env.defaultGuildId;

  if (!isPrivileged) {
    return NextResponse.json(
      { error: 'Only bot owners or local admins can switch to another guild' },
      { status: 403 },
    );
  }

  const guilds = await fetchBotGuilds();
  if (guilds.length > 0 && !guilds.some((g) => g.id === targetGuildId)) {
    return NextResponse.json(
      { error: 'SANU bot is not currently in that Discord server' },
      { status: 404 },
    );
  }

  const jwt = await signDashboardSession({
    ...session,
    guildId: targetGuildId,
  });

  const isHttps =
    req.nextUrl.protocol === 'https:' || req.headers.get('x-forwarded-proto') === 'https';

  const response = NextResponse.json({ ok: true, guildId: targetGuildId });
  response.cookies.set(SESSION_COOKIE_NAME, jwt, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isHttps,
    maxAge: 60 * 60 * 24 * 7,
    path: '/',
  });
  return response;
}
