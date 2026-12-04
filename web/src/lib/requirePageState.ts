import { redirect } from 'next/navigation';
import { getActiveGuildId, getServerSession, type DashboardSession } from './auth';
import { fetchDashboardState, type DashboardState } from './dashboardData';

export async function requirePageState(): Promise<{
  session: DashboardSession;
  state: DashboardState;
}> {
  const session = await getServerSession();
  if (!session) {
    redirect('/login');
  }
  const guildId = getActiveGuildId(session);
  if (!guildId) {
    redirect('/login');
  }
  const state = await fetchDashboardState(guildId);
  return { session, state };
}
