import { randomBytes } from 'node:crypto';
import { cookies } from 'next/headers';
import { NextResponse, type NextRequest } from 'next/server';
import { getExternalOrigin, OAUTH_STATE_COOKIE } from '@/lib/auth';
import { getDashboardEnv } from '@/lib/env';

export async function GET(req: NextRequest) {
  const env = getDashboardEnv();
  const origin = getExternalOrigin(req);

  if (!env.discordClientId || !env.discordClientSecret) {
    return NextResponse.redirect(`${origin}/login?error=oauth_not_configured`);
  }

  const state = randomBytes(16).toString('hex');
  const isHttps =
    req.nextUrl.protocol === 'https:' || req.headers.get('x-forwarded-proto') === 'https';
  const cookieStore = await cookies();
  cookieStore.set(OAUTH_STATE_COOKIE, state, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isHttps,
    maxAge: 600,
    path: '/',
  });

  const redirectUri = `${origin}/api/auth/callback`;
  const params = new URLSearchParams({
    client_id: env.discordClientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'identify guilds',
    state,
    prompt: 'consent',
  });

  return NextResponse.redirect(`https://discord.com/oauth2/authorize?${params.toString()}`);
}
