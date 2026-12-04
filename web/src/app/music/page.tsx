import MusicClient from '@/components/MusicClient';
import { requirePageState } from '@/lib/requirePageState';

export const dynamic = 'force-dynamic';

export default async function MusicPage() {
  const { session, state } = await requirePageState();
  return <MusicClient initialState={state} username={session.username} />;
}
