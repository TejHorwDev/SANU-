import { NextResponse } from 'next/server';
import { getDashboardEnv } from '@/lib/env';

export const dynamic = 'force-dynamic';

export async function GET() {
  const env = getDashboardEnv();
  try {
    const res = await fetch(`${env.botControlUrl}/health`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(3_500),
    });
    const botData = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      service?: string;
      uptimeSeconds?: number;
      discordReady?: boolean;
      databaseConnected?: boolean;
    };

    const ready = Boolean(res.ok && botData.discordReady);
    return NextResponse.json(
      {
        ok: ready,
        service: 'sanu-combined',
        dashboardReady: true,
        botReady: Boolean(botData.discordReady),
        discordReady: Boolean(botData.discordReady),
        databaseConnected: Boolean(botData.databaseConnected),
        uptimeSeconds: botData.uptimeSeconds ?? Math.floor(process.uptime()),
      },
      { status: ready ? 200 : 503 },
    );
  } catch {
    return NextResponse.json(
      {
        ok: false,
        service: 'sanu-combined',
        dashboardReady: true,
        botReady: false,
        discordReady: false,
        databaseConnected: false,
      },
      { status: 503 },
    );
  }
}
