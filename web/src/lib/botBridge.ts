import { getDashboardEnv } from './env';

export interface BridgeResult<T = Record<string, unknown>> {
  readonly ok: boolean;
  readonly botOnline: boolean;
  readonly data?: T;
  readonly error?: string;
}

export interface BotGuildSummary {
  readonly id: string;
  readonly name: string;
  readonly memberCount: number;
  readonly iconUrl: string | null;
}

export async function fetchBotGuilds(): Promise<BotGuildSummary[]> {
  const res = await callBotBridge<{ guilds?: BotGuildSummary[] }>('/internal/guilds', 'GET', undefined, 5_000);
  if (!res.ok || !Array.isArray(res.data?.guilds)) {
    return [];
  }
  return res.data.guilds;
}

export async function getBotHealthSnapshot(): Promise<{
  botOnline: boolean;
  uptimeSeconds: number;
  discordReady: boolean;
  databaseConnected: boolean;
}> {
  const env = getDashboardEnv();
  try {
    const res = await fetch(`${env.botControlUrl}/health`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(4_500),
    });
    if (!res.ok) {
      return {
        botOnline: false,
        uptimeSeconds: 0,
        discordReady: false,
        databaseConnected: false,
      };
    }
    const json = (await res.json()) as {
      ok?: boolean;
      uptimeSeconds?: number;
      discordReady?: boolean;
      databaseConnected?: boolean;
    };
    return {
      botOnline: Boolean(json.discordReady),
      uptimeSeconds: Number(json.uptimeSeconds ?? 0),
      discordReady: Boolean(json.discordReady),
      databaseConnected: Boolean(json.databaseConnected),
    };
  } catch {
    return {
      botOnline: false,
      uptimeSeconds: 0,
      discordReady: false,
      databaseConnected: false,
    };
  }
}

export async function callBotBridge<T = Record<string, unknown>>(
  path: string,
  method: 'GET' | 'POST',
  body?: Record<string, unknown>,
  timeoutMs = 12_000,
): Promise<BridgeResult<T>> {
  const env = getDashboardEnv();
  try {
    const res = await fetch(`${env.botControlUrl}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${env.bridgeSecret}`,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      cache: 'no-store',
      signal: AbortSignal.timeout(timeoutMs),
    });

    const data = (await res.json().catch(() => ({}))) as T & { error?: string };
    if (!res.ok) {
      return {
        ok: false,
        botOnline: res.status !== 503,
        error: data.error || `Bot bridge returned HTTP ${res.status}`,
      };
    }
    return { ok: true, botOnline: true, data };
  } catch {
    return {
      ok: false,
      botOnline: false,
      error: 'SANU bot process is offline; changes saved in Neon DB and will sync when bot runs.',
    };
  }
}
