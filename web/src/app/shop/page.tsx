import ShopClient from '@/components/ShopClient';
import { requirePageState } from '@/lib/requirePageState';

export const dynamic = 'force-dynamic';

export default async function ShopPage() {
  const { session, state } = await requirePageState();
  return <ShopClient initialState={state} username={session.username} />;
}
