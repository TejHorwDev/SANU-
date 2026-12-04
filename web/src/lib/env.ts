import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';

let envLoaded = false;
let rootEnvParsed: Record<string, string> = {};

export interface DashboardEnv {
  readonly databaseUrl: string;
  readonly discordToken: string;
  readonly discordClientId: string;
  readonly discordClientSecret: string | null;
  readonly defaultGuildId: string | null;
  readonly botOwnerIds: readonly string[];
  readonly botControlUrl: string;
  readonly sessionSecretBytes: Uint8Array;
  readonly bridgeSecret: string;
  readonly isProduction: boolean;
}

function loadEnvOnce(): void {
  if (envLoaded) return;
  envLoaded = true;
  const rootEnvPath = path.resolve(process.cwd(), '..', '.env');
  const localEnvPath = path.resolve(process.cwd(), '.env');

  if (fs.existsSync(rootEnvPath)) {
    rootEnvParsed = dotenv.parse(fs.readFileSync(rootEnvPath));
    dotenv.config({ path: rootEnvPath, quiet: true });
  }
  if (fs.existsSync(localEnvPath)) {
    dotenv.config({ path: localEnvPath, quiet: true });
  }
}

export function getDashboardEnv(): DashboardEnv {
  loadEnvOnce();

  const discordToken = process.env.DISCORD_TOKEN?.trim() ?? rootEnvParsed.DISCORD_TOKEN?.trim() ?? '';
  // Read bot port from explicit BOT_PORT / root .env PORT, never from web server runtime process.env.PORT (which `next start -p 3001` may bind to 3001).
  const botPort =
    process.env.BOT_PORT?.trim() ||
    rootEnvParsed.BOT_PORT?.trim() ||
    rootEnvParsed.PORT?.trim() ||
    '3000';

  const internalOverride =
    process.env.INTERNAL_API_SECRET?.trim() || rootEnvParsed.INTERNAL_API_SECRET?.trim();
  const bridgeSecret =
    internalOverride && internalOverride.length >= 16
      ? internalOverride
      : createHash('sha256').update(`sanu-bridge:${discordToken || 'dev'}`).digest('hex');

  const rawSessionSecret =
    process.env.DASHBOARD_SESSION_SECRET?.trim() ||
    createHash('sha256').update(`sanu-session:${discordToken || 'dev'}`).digest('hex');

  const ownerIds = (process.env.BOT_OWNER_IDS ?? rootEnvParsed.BOT_OWNER_IDS ?? '')
    .split(',')
    .map((v) => v.trim())
    .filter((v) => /^\d{17,20}$/.test(v));

  return {
    databaseUrl: process.env.DATABASE_URL?.trim() || rootEnvParsed.DATABASE_URL?.trim() || '',
    discordToken,
    discordClientId:
      process.env.DISCORD_CLIENT_ID?.trim() || rootEnvParsed.DISCORD_CLIENT_ID?.trim() || '',
    discordClientSecret:
      process.env.DISCORD_CLIENT_SECRET?.trim() ||
      rootEnvParsed.DISCORD_CLIENT_SECRET?.trim() ||
      null,
    defaultGuildId:
      process.env.DISCORD_GUILD_ID?.trim() || rootEnvParsed.DISCORD_GUILD_ID?.trim() || null,
    botOwnerIds: ownerIds,
    botControlUrl:
      process.env.DASHBOARD_BOT_URL?.trim().replace(/\/+$/, '') ||
      rootEnvParsed.DASHBOARD_BOT_URL?.trim().replace(/\/+$/, '') ||
      `http://127.0.0.1:${botPort}`,
    sessionSecretBytes: new TextEncoder().encode(rawSessionSecret),
    bridgeSecret,
    isProduction: process.env.NODE_ENV === 'production',
  };
}
