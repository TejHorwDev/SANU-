import { NextResponse } from 'next/server';
import { fetchDashboardState } from '@/lib/dashboardData';
import { requireApiSession } from '@/lib/routeAuth';

export async function GET() {
  const auth = await requireApiSession();
  if (!auth.ok) return auth.response;

  const state = await fetchDashboardState(auth.guildId);
  return NextResponse.json(state);
}
