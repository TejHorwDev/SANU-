import PanelsClient from '@/components/PanelsClient';
import { requirePageState } from '@/lib/requirePageState';

export const dynamic = 'force-dynamic';

export default async function PanelsPage() {
  const { session, state } = await requirePageState();
  return <PanelsClient initialState={state} username={session.username} />;
}
