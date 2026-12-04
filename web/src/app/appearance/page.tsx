import AppearanceClient from '@/components/AppearanceClient';
import { requirePageState } from '@/lib/requirePageState';

export const dynamic = 'force-dynamic';

export default async function AppearancePage() {
  const { session, state } = await requirePageState();
  return <AppearanceClient initialState={state} username={session.username} />;
}
