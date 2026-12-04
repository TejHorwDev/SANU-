import OverviewClient from '@/components/OverviewClient';
import { requirePageState } from '@/lib/requirePageState';

export const dynamic = 'force-dynamic';

export default async function HomePage() {
  const { session, state } = await requirePageState();
  return <OverviewClient initialState={state} username={session.username} />;
}
