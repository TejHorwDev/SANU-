import { NextResponse, type NextRequest } from 'next/server';
import {
  isDirectLoopbackHeaders,
  SESSION_COOKIE_NAME,
  signDashboardSession,
} from '@/lib/auth';
import { getDashboardEnv } from '@/lib/env';

export async function POST(req: NextRequest) {
  const env = getDashboardEnv();

  if (env.discordClientSecret) {
    return NextResponse.json(
      { error: 'Discord OAuth2 is enabled; sign in using Discord.' },
      { status: 403 },
    );
  }
  if (!isDirectLoopbackHeaders(req.headers)) {
    return NextResponse.json(
      {
        error:
          'Local Admin unlock is restricted to direct localhost / 127.0.0.1 access. Configure DISCORD_CLIENT_SECRET for remote logins.',
      },
      { status: 403 },
    );
  }

  let requestedGuildId = env.defaultGuildId ?? '';
  try {
    const body = (await req.json()) as { guildId?: string };
    if (typeof body.guildId === 'string' && /^\d{17,20}$/.test(body.guildId.trim())) {
      requestedGuildId = body.guildId.trim();
    }
  } catch {
    // Optional JSON body
  }

  if (!requestedGuildId) {
    return NextResponse.json(
      { error: 'No DISCORD_GUILD_ID found in .env. Please add your server ID first.' },
      { status: 400 },
    );
  }

  const jwt = await signDashboardSession({
    userId: env.botOwnerIds[0] || 'local-admin',
    username: 'Server Admin',
    avatarUrl: null,
    guildId: requestedGuildId,
    authMode: 'local',
  });

  const isHttps =
    req.nextUrl.protocol === 'https:' || req.headers.get('x-forwarded-proto') === 'https';

  const response = NextResponse.json({ ok: true, guildId: requestedGuildId });
  response.cookies.set(SESSION_COOKIE_NAME, jwt, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isHttps,
    maxAge: 60 * 60 * 24 * 7,
    path: '/',
  });
  return response;
}
