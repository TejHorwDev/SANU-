import { cookies } from 'next/headers';
import { SignJWT, jwtVerify } from 'jose';
import { fetchBotGuilds } from './botBridge';
import { getDashboardEnv } from './env';

export const SESSION_COOKIE_NAME = 'sanu_session';
export const OAUTH_STATE_COOKIE = 'sanu_oauth_state';

export interface DashboardSession {
  readonly userId: string;
  readonly username: string;
  readonly avatarUrl: string | null;
  readonly guildId: string;
  readonly authMode: 'oauth' | 'local';
}

export async function signDashboardSession(session: DashboardSession): Promise<string> {
  const env = getDashboardEnv();
  return new SignJWT({
    userId: session.userId,
    username: session.username,
    avatarUrl: session.avatarUrl,
    guildId: session.guildId,
    authMode: session.authMode,
  })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime('7d')
    .sign(env.sessionSecretBytes);
}

export async function verifyDashboardSessionToken(
  token: string | undefined,
): Promise<DashboardSession | null> {
  if (!token) return null;
  const env = getDashboardEnv();
  try {
    const { payload } = await jwtVerify(token, env.sessionSecretBytes);
    if (typeof payload.userId !== 'string' || typeof payload.guildId !== 'string') {
      return null;
    }
    return {
      userId: payload.userId,
      username: typeof payload.username === 'string' ? payload.username : 'Admin',
      avatarUrl: typeof payload.avatarUrl === 'string' ? payload.avatarUrl : null,
      guildId: payload.guildId,
      authMode: payload.authMode === 'oauth' ? 'oauth' : 'local',
    };
  } catch {
    return null;
  }
}

export async function getServerSession(): Promise<DashboardSession | null> {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE_NAME)?.value;
  return verifyDashboardSessionToken(token);
}

export function getActiveGuildId(session: DashboardSession): string {
  const env = getDashboardEnv();
  return session.guildId || env.defaultGuildId || '';
}

export async function resolveActiveGuildId(session: DashboardSession): Promise<string> {
  const env = getDashboardEnv();
  const guilds = await fetchBotGuilds();
  if (guilds.length > 0) {
    if (session.guildId && guilds.some((g) => g.id === session.guildId)) {
      return session.guildId;
    }
    if (env.defaultGuildId && guilds.some((g) => g.id === env.defaultGuildId)) {
      return env.defaultGuildId;
    }
    return guilds[0]!.id;
  }
  return env.defaultGuildId || session.guildId || '';
}

function isLoopbackHostValue(raw: string | null): boolean {
  if (!raw) return false;
  const trimmed = raw.trim().toLowerCase();
  const host = trimmed.startsWith('[')
    ? trimmed.slice(0, trimmed.indexOf(']') + 1)
    : (trimmed.split(':')[0] ?? '');
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1';
}

function isLoopbackIpValue(ip: string): boolean {
  const normalized = ip.trim().toLowerCase();
  return normalized === '127.0.0.1' || normalized === '::1' || normalized === '::ffff:127.0.0.1';
}

export function isDirectLoopbackHeaders(headerSource: { get(name: string): string | null }): boolean {
  if (headerSource.get('forwarded')) {
    return false;
  }
  const forwardedHost = headerSource.get('x-forwarded-host');
  if (forwardedHost && !isLoopbackHostValue(forwardedHost)) {
    return false;
  }
  const forwardedFor = headerSource.get('x-forwarded-for');
  if (forwardedFor) {
    const ips = forwardedFor.split(',').map((part) => part.trim()).filter(Boolean);
    if (ips.length === 0 || ips.some((ip) => !isLoopbackIpValue(ip))) {
      return false;
    }
  }
  const realIp = headerSource.get('x-real-ip');
  if (realIp && !isLoopbackIpValue(realIp)) {
    return false;
  }
  return isLoopbackHostValue(headerSource.get('host'));
}

export function getExternalOrigin(req: {
  nextUrl: URL;
  headers: { get(name: string): string | null };
}): string {
  const configured =
    process.env.DASHBOARD_PUBLIC_URL?.trim().replace(/\/+$/, '') ||
    process.env.RENDER_EXTERNAL_URL?.trim().replace(/\/+$/, '');
  if (configured) return configured;

  const proto =
    req.headers.get('x-forwarded-proto')?.split(',')[0]?.trim() ||
    req.nextUrl.protocol.replace(':', '') ||
    'http';
  const host =
    req.headers.get('x-forwarded-host')?.split(',')[0]?.trim() ||
    req.headers.get('host')?.trim() ||
    req.nextUrl.host;
  return `${proto}://${host}`;
}
