import MediaVaultClient from '@/components/MediaVaultClient';
import { requirePageState } from '@/lib/requirePageState';

export const dynamic = 'force-dynamic';

export default async function MediaPage() {
  const { session, state } = await requirePageState();
  return <MediaVaultClient initialState={state} username={session.username} />;
}
