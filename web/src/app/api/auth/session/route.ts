import { NextResponse, type NextRequest } from 'next/server';
import { getServerSession, isDirectLoopbackHeaders } from '@/lib/auth';
import { getDashboardEnv } from '@/lib/env';

export async function GET(req: NextRequest) {
  const env = getDashboardEnv();
  const session = await getServerSession();
  return NextResponse.json({
    authenticated: Boolean(session),
    session,
    oauthConfigured: Boolean(env.discordClientId && env.discordClientSecret),
    localUnlockAvailable: !env.discordClientSecret && isDirectLoopbackHeaders(req.headers),
    defaultGuildId: env.defaultGuildId,
  });
}
