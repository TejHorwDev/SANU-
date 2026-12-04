import OperationsClient from '@/components/OperationsClient';
import { requirePageState } from '@/lib/requirePageState';

export const dynamic = 'force-dynamic';

export default async function OperationsPage() {
  const { session, state } = await requirePageState();
  return <OperationsClient initialState={state} username={session.username} />;
}
