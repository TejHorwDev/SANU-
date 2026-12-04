import { NextResponse } from 'next/server';
import { getActiveGuildId, getServerSession, type DashboardSession } from './auth';

export type ApiAuthContext =
  | { readonly ok: true; readonly session: DashboardSession; readonly guildId: string }
  | { readonly ok: false; readonly response: NextResponse };

export async function requireApiSession(): Promise<ApiAuthContext> {
  const session = await getServerSession();
  if (!session) {
    return {
      ok: false,
      response: NextResponse.json({ error: 'Authentication required' }, { status: 401 }),
    };
  }
  const guildId = getActiveGuildId(session);
  if (!guildId) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'No Discord server ID configured. Set DISCORD_GUILD_ID in .env or sign in with Discord.' },
        { status: 400 },
      ),
    };
  }
  return { ok: true, session, guildId };
}
