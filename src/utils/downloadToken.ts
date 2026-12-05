import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

export interface DownloadTokenClaims {
  readonly a: string; // assetId
  readonly g: string; // guildId
  readonly p: string; // productSlug
  readonly u: string; // userId
  readonly exp: number; // unix seconds
}

/**
 * Derive the shared HMAC secret used across SANU bot and Web Dashboard.
 */
export function resolveSharedDownloadSecret(discordToken?: string, overrideSecret?: string): string {
  const explicit = overrideSecret?.trim() || process.env.INTERNAL_API_SECRET?.trim();
  if (explicit && explicit.length >= 16) {
    return explicit;
  }
  const token = discordToken?.trim() || process.env.DISCORD_TOKEN?.trim() || 'dev';
  return createHash('sha256').update(`sanu-bridge:${token}`).digest('hex');
}

export function resolvePublicDashboardUrl(): string {
  const candidates = [
    process.env.PUBLIC_URL,
    process.env.NEXT_PUBLIC_APP_URL,
    process.env.RENDER_EXTERNAL_URL,
  ];
  for (const raw of candidates) {
    const trimmed = raw?.trim().replace(/\/+$/, '');
    if (trimmed && /^https?:\/\//i.test(trimmed)) {
      return trimmed;
    }
  }
  return '';
}

export function createSignedDownloadToken(
  input: {
    readonly assetId: string;
    readonly guildId: string;
    readonly productSlug: string;
    readonly userId: string;
    readonly ttlSeconds?: number;
  },
  secret: string,
): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const claims: DownloadTokenClaims = {
    a: input.assetId,
    g: input.guildId,
    p: input.productSlug,
    u: input.userId,
    exp: nowSec + Math.max(60, input.ttlSeconds ?? 7 * 24 * 3600),
  };
  const payloadB64 = Buffer.from(JSON.stringify(claims), 'utf8').toString('base64url');
  const sig = createHmac('sha256', secret)
    .update(payloadB64)
    .digest('base64url');
  return `${payloadB64}.${sig}`;
}

export function verifySignedDownloadToken(
  token: string,
  secret: string,
  nowMs = Date.now(),
): DownloadTokenClaims | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, providedSig] = parts;
  if (!payloadB64 || !providedSig) return null;

  const expectedSig = createHmac('sha256', secret)
    .update(payloadB64)
    .digest('base64url');

  if (providedSig.length !== expectedSig.length) return null;
  if (!timingSafeEqual(Buffer.from(providedSig), Buffer.from(expectedSig))) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as Partial<DownloadTokenClaims>;
    if (
      typeof parsed.a !== 'string' ||
      typeof parsed.g !== 'string' ||
      typeof parsed.p !== 'string' ||
      typeof parsed.u !== 'string' ||
      typeof parsed.exp !== 'number'
    ) {
      return null;
    }
    if (Math.floor(nowMs / 1000) > parsed.exp) {
      return null;
    }
    return parsed as DownloadTokenClaims;
  } catch {
    return null;
  }
}

export function buildSignedDownloadUrl(
  input: {
    readonly assetId: string;
    readonly guildId: string;
    readonly productSlug: string;
    readonly userId: string;
    readonly ttlSeconds?: number;
  },
  options?: { baseUrl?: string; discordToken?: string; overrideSecret?: string },
): string | null {
  const baseUrl = (options?.baseUrl ?? resolvePublicDashboardUrl()).replace(/\/+$/, '');
  if (!baseUrl) return null;
  const secret = resolveSharedDownloadSecret(options?.discordToken, options?.overrideSecret);
  const token = createSignedDownloadToken(input, secret);
  return `${baseUrl}/api/deliver/${token}`;
}
