import MigrationClient from '@/components/MigrationClient';
import { requirePageState } from '@/lib/requirePageState';

export const dynamic = 'force-dynamic';

export default async function MigrationPage() {
  const { session, state } = await requirePageState();
  return <MigrationClient initialState={state} username={session.username} />;
}
