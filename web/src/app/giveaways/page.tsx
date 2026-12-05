import GiveawaysClient from '@/components/GiveawaysClient';
import { requirePageState } from '@/lib/requirePageState';

export const dynamic = 'force-dynamic';

export default async function GiveawaysPage() {
  const { session, state } = await requirePageState();
  return <GiveawaysClient initialState={state} username={session.username} />;
}
