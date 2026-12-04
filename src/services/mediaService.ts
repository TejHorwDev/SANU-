import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { and, desc, eq } from 'drizzle-orm';
import type { BotDatabase } from '../db/client.js';
import { mediaAssets, type MediaAssetRow } from '../db/schema.js';
import { TtlCache } from '../utils/cache.js';

export const MAX_NEON_MEDIA_BYTES = 10 * 1024 * 1024; // 10 MB Discord-safe file ceiling

export interface ParsedDbMediaUri {
  readonly id: string;
  readonly filename: string;
}

export interface MediaAssetSummary {
  readonly id: string;
  readonly guildId: string;
  readonly filename: string;
  readonly mimeType: string;
  readonly byteSize: number;
  readonly tag: string;
  readonly uri: string;
  readonly discordAttachmentName: string;
  readonly createdAt: Date;
}

const MIME_BY_EXT: Record<string, string> = {
  '.gif': 'image/gif',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
};

const EXT_BY_MIME: Record<string, string> = {
  'image/gif': '.gif',
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
  'video/mp4': '.mp4',
  'video/quicktime': '.mov',
  'video/webm': '.webm',
};

export function sanitizeMediaFilename(rawName: string, mimeType = 'image/png'): string {
  const parsed = path.parse(rawName || 'upload');
  const safeBase =
    parsed.name
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 42) || 'media';
  const rawExt = parsed.ext.toLowerCase();
  const safeExt = MIME_BY_EXT[rawExt] ? rawExt : EXT_BY_MIME[mimeType.toLowerCase()] ?? '.png';
  return `${safeBase}${safeExt}`;
}

export function inferMimeType(filename: string, providedMime?: string | null): string {
  const cleanProvided = providedMime?.split(';')[0]?.trim().toLowerCase() ?? '';
  if (cleanProvided && Object.values(MIME_BY_EXT).includes(cleanProvided)) {
    return cleanProvided;
  }
  const ext = path.extname(filename).toLowerCase();
  return MIME_BY_EXT[ext] ?? 'application/octet-stream';
}

export function isSupportedUploadMimeOrExt(filename: string, mimeType?: string | null): boolean {
  const cleanMime = mimeType?.split(';')[0]?.trim().toLowerCase() ?? '';
  if (cleanMime && Object.values(MIME_BY_EXT).includes(cleanMime)) {
    return true;
  }
  const ext = path.extname(filename).toLowerCase();
  return Boolean(MIME_BY_EXT[ext]);
}

/**
 * Parse a permanent Neon DB media URI: `dbmedia://<id>/<filename>` or `dbmedia://<id>`.
 */
export function parseDbMediaUri(raw: string | null | undefined): ParsedDbMediaUri | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith('dbmedia://')) return null;

  const rest = trimmed.slice('dbmedia://'.length);
  const slashIdx = rest.indexOf('/');
  const idPart = slashIdx === -1 ? rest : rest.slice(0, slashIdx);
  const namePart = slashIdx === -1 ? 'media.png' : rest.slice(slashIdx + 1);

  if (!/^[a-zA-Z0-9_-]{6,32}$/.test(idPart)) {
    return null;
  }
  const safeFile = path.basename(namePart).replace(/[^a-zA-Z0-9._-]/g, '-') || 'media.png';
  return { id: idPart, filename: safeFile };
}

/**
 * Translate `dbmedia://<id>/<filename>` into Discord's `attachment://<id>-<filename>`, passing HTTP(S)/attachment URLs through.
 */
export function toDiscordMediaUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const parsed = parseDbMediaUri(raw);
  if (parsed) {
    return `attachment://${parsed.id}-${parsed.filename}`;
  }
  return raw;
}

export function toDbMediaUri(id: string, filename: string): string {
  return `dbmedia://${id}/${filename}`;
}

export function getDiscordAttachmentNameForAsset(id: string, filename: string): string {
  return `${id}-${filename}`;
}

const cachedMediaBuffers = new TtlCache<string, { buffer: Buffer; mimeType: string; filename: string }>(
  600_000,
);

export class MediaService {
  constructor(private readonly db: BotDatabase) {}

  async saveMedia(input: {
    readonly guildId: string;
    readonly filename: string;
    readonly mimeType?: string | null;
    readonly buffer: Buffer;
    readonly tag?: string;
  }): Promise<MediaAssetSummary> {
    if (input.buffer.byteLength === 0) {
      throw new Error('Uploaded file is empty.');
    }
    if (input.buffer.byteLength > MAX_NEON_MEDIA_BYTES) {
      throw new Error('File exceeds 10 MB maximum upload limit for reliable Discord sync.');
    }
    if (!isSupportedUploadMimeOrExt(input.filename, input.mimeType)) {
      throw new Error('Unsupported file type. Upload a GIF, PNG, JPG, WEBP, MP4, MOV, or WEBM file.');
    }

    const mimeType = inferMimeType(input.filename, input.mimeType);
    const filename = sanitizeMediaFilename(input.filename, mimeType);
    const id = randomBytes(6).toString('hex');
    const dataBase64 = input.buffer.toString('base64');
    const tag = (input.tag || 'general').trim().slice(0, 32) || 'general';
    const now = new Date();

    await this.db.insert(mediaAssets).values({
      id,
      guildId: input.guildId,
      filename,
      mimeType,
      byteSize: input.buffer.byteLength,
      dataBase64,
      tag,
      createdAt: now,
    });

    cachedMediaBuffers.set(id, { buffer: input.buffer, mimeType, filename });

    return {
      id,
      guildId: input.guildId,
      filename,
      mimeType,
      byteSize: input.buffer.byteLength,
      tag,
      uri: toDbMediaUri(id, filename),
      discordAttachmentName: getDiscordAttachmentNameForAsset(id, filename),
      createdAt: now,
    };
  }

  async getMediaRow(id: string): Promise<MediaAssetRow | null> {
    const [row] = await this.db
      .select()
      .from(mediaAssets)
      .where(eq(mediaAssets.id, id))
      .limit(1);
    return row ?? null;
  }

  async getMediaBinary(
    id: string,
  ): Promise<{ buffer: Buffer; mimeType: string; filename: string } | null> {
    const cached = cachedMediaBuffers.get(id);
    if (cached) return cached;

    const row = await this.getMediaRow(id);
    if (!row) return null;

    const entry = {
      buffer: Buffer.from(row.dataBase64, 'base64'),
      mimeType: row.mimeType,
      filename: row.filename,
    };
    cachedMediaBuffers.set(id, entry);
    return entry;
  }

  async listGuildMedia(guildId: string, tag?: string): Promise<MediaAssetSummary[]> {
    const whereClause = tag
      ? and(eq(mediaAssets.guildId, guildId), eq(mediaAssets.tag, tag))
      : eq(mediaAssets.guildId, guildId);

    const rows = await this.db
      .select({
        id: mediaAssets.id,
        guildId: mediaAssets.guildId,
        filename: mediaAssets.filename,
        mimeType: mediaAssets.mimeType,
        byteSize: mediaAssets.byteSize,
        tag: mediaAssets.tag,
        createdAt: mediaAssets.createdAt,
      })
      .from(mediaAssets)
      .where(whereClause)
      .orderBy(desc(mediaAssets.createdAt));

    return rows.map((row) => ({
      ...row,
      uri: toDbMediaUri(row.id, row.filename),
      discordAttachmentName: getDiscordAttachmentNameForAsset(row.id, row.filename),
    }));
  }

  async deleteMedia(guildId: string, id: string): Promise<boolean> {
    const deleted = await this.db
      .delete(mediaAssets)
      .where(and(eq(mediaAssets.guildId, guildId), eq(mediaAssets.id, id)))
      .returning({ id: mediaAssets.id });
    if (deleted.length > 0) {
      cachedMediaBuffers.delete(id);
      return true;
    }
    return false;
  }

  async resolveDiscordAttachments(
    urls: ReadonlyArray<string | null | undefined>,
  ): Promise<Array<{ attachment: Buffer; name: string }>> {
    const seenIds = new Set<string>();
    const files: Array<{ attachment: Buffer; name: string }> = [];

    for (const rawUrl of urls) {
      const parsed = parseDbMediaUri(rawUrl);
      if (!parsed || seenIds.has(parsed.id)) continue;
      seenIds.add(parsed.id);

      const loaded = await this.getMediaBinary(parsed.id);
      if (!loaded) continue;

      files.push({
        attachment: loaded.buffer,
        name: getDiscordAttachmentNameForAsset(parsed.id, loaded.filename),
      });
    }

    return files;
  }
}
