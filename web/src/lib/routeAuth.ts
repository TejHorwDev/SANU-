import { NextResponse } from 'next/server';
import { getServerSession, resolveActiveGuildId, type DashboardSession } from './auth';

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
  const guildId = await resolveActiveGuildId(session);
  if (!guildId) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'No Discord server ID configured. Invite SANU to a server or set DISCORD_GUILD_ID.' },
        { status: 400 },
      ),
    };
  }
  return { ok: true, session, guildId };
}
