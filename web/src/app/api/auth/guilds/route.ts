import { NextResponse } from 'next/server';
import { getServerSession, resolveActiveGuildId } from '@/lib/auth';
import { fetchBotGuilds } from '@/lib/botBridge';

export async function GET() {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }

  const [guilds, activeGuildId] = await Promise.all([
    fetchBotGuilds(),
    resolveActiveGuildId(session),
  ]);

  return NextResponse.json({ activeGuildId, guilds });
}
