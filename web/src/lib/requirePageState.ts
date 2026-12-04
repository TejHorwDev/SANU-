import { redirect } from 'next/navigation';
import { getServerSession, resolveActiveGuildId, type DashboardSession } from './auth';
import { fetchDashboardState, type DashboardState } from './dashboardData';

export async function requirePageState(): Promise<{
  session: DashboardSession;
  state: DashboardState;
}> {
  const session = await getServerSession();
  if (!session) {
    redirect('/login');
  }
  const guildId = await resolveActiveGuildId(session);
  if (!guildId) {
    redirect('/login');
  }
  const state = await fetchDashboardState(guildId);
  return { session, state };
}
