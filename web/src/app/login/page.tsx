import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { getServerSession, isDirectLoopbackHeaders } from '@/lib/auth';
import { getDashboardEnv } from '@/lib/env';
import LoginClient from '@/components/LoginClient';

export const dynamic = 'force-dynamic';

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const session = await getServerSession();
  if (session) {
    redirect('/');
  }

  const env = getDashboardEnv();
  const params = await searchParams;
  const reqHeaders = await headers();

  return (
    <LoginClient
      oauthConfigured={Boolean(env.discordClientId && env.discordClientSecret)}
      localUnlockAvailable={!env.discordClientSecret && isDirectLoopbackHeaders(reqHeaders)}
      defaultGuildId={env.defaultGuildId}
      initialError={params.error ?? null}
    />
  );
}
