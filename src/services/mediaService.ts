import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { and, desc, eq } from 'drizzle-orm';
import type { BotDatabase } from '../db/client.js';
import { mediaAssets, type MediaAssetRow } from '../db/schema.js';
import { TtlCache } from '../utils/cache.js';

export const MAX_NEON_MEDIA_BYTES = 10 * 1024 * 1024; // 10 MB visual media ceiling
export const MAX_NEON_PACKAGE_BYTES = 20 * 1024 * 1024; // 20 MB product binary/archive ceiling
export const MAX_DISCORD_ATTACHMENT_BYTES = Math.floor(9.5 * 1024 * 1024); // Safe margin below 10 MB Discord cap
const RAM_CACHE_MAX_BYTES = 2 * 1024 * 1024; // Keep large executables out of 224 MB Render heap cache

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

export const PACKAGE_MIME_BY_EXT: Record<string, string> = {
  '.exe': 'application/vnd.microsoft.portable-executable',
  '.zip': 'application/zip',
  '.rar': 'application/vnd.rar',
  '.7z': 'application/x-7z-compressed',
  '.msi': 'application/x-msi',
  '.dll': 'application/octet-stream',
  '.jar': 'application/java-archive',
  '.apk': 'application/vnd.android.package-archive',
  '.bat': 'text/plain',
  '.cmd': 'text/plain',
  '.ps1': 'text/plain',
  '.sh': 'text/plain',
  '.txt': 'text/plain',
  '.cfg': 'text/plain',
  '.json': 'application/json',
  '.reg': 'text/plain',
};

const EXT_BY_MIME: Record<string, string> = {
  'image/gif': '.gif',
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
  'video/mp4': '.mp4',
  'video/quicktime': '.mov',
  'video/webm': '.webm',
  'application/zip': '.zip',
  'application/x-zip-compressed': '.zip',
  'application/vnd.microsoft.portable-executable': '.exe',
  'application/x-msdownload': '.exe',
  'application/vnd.rar': '.rar',
  'application/x-rar-compressed': '.rar',
  'application/x-7z-compressed': '.7z',
  'application/x-msi': '.msi',
  'application/java-archive': '.jar',
  'application/vnd.android.package-archive': '.apk',
};

export function isPackageFilename(filename: string | null | undefined): boolean {
  if (!filename) return false;
  const ext = path.extname(filename).toLowerCase();
  return Boolean(PACKAGE_MIME_BY_EXT[ext]);
}

export function sanitizeMediaFilename(
  rawName: string,
  mimeType = 'image/png',
  allowPackages = false,
): string {
  const parsed = path.parse(rawName || 'upload');
  const safeBase =
    parsed.name
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'asset';
  const rawExt = parsed.ext.toLowerCase();
  if (MIME_BY_EXT[rawExt]) {
    return `${safeBase}${rawExt}`;
  }
  if (allowPackages && PACKAGE_MIME_BY_EXT[rawExt]) {
    return `${safeBase}${rawExt}`;
  }
  const safeExt = EXT_BY_MIME[mimeType.toLowerCase()] ?? (allowPackages ? '.zip' : '.png');
  return `${safeBase}${safeExt}`;
}

export function inferMimeType(
  filename: string,
  providedMime?: string | null,
  allowPackages = false,
): string {
  const ext = path.extname(filename).toLowerCase();
  if (allowPackages && PACKAGE_MIME_BY_EXT[ext]) {
    return PACKAGE_MIME_BY_EXT[ext]!;
  }
  const cleanProvided = providedMime?.split(';')[0]?.trim().toLowerCase() ?? '';
  if (cleanProvided && Object.values(MIME_BY_EXT).includes(cleanProvided)) {
    return cleanProvided;
  }
  if (MIME_BY_EXT[ext]) {
    return MIME_BY_EXT[ext]!;
  }
  return 'application/octet-stream';
}

export function isSupportedUploadMimeOrExt(
  filename: string,
  mimeType?: string | null,
  allowPackages = false,
): boolean {
  const ext = path.extname(filename).toLowerCase();
  if (MIME_BY_EXT[ext]) {
    return true;
  }
  if (allowPackages && PACKAGE_MIME_BY_EXT[ext]) {
    return true;
  }
  const cleanMime = mimeType?.split(';')[0]?.trim().toLowerCase() ?? '';
  return Boolean(cleanMime && Object.values(MIME_BY_EXT).includes(cleanMime));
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
    readonly allowPackages?: boolean;
  }): Promise<MediaAssetSummary> {
    const tag = (input.tag || 'general').trim().slice(0, 32) || 'general';
    const allowPackages = Boolean(input.allowPackages || tag === 'package' || isPackageFilename(input.filename));
    const maxBytes = allowPackages ? MAX_NEON_PACKAGE_BYTES : MAX_NEON_MEDIA_BYTES;

    if (input.buffer.byteLength === 0) {
      throw new Error('Uploaded file is empty.');
    }
    if (input.buffer.byteLength > maxBytes) {
      throw new Error(
        allowPackages
          ? 'Product package exceeds the 20 MB Neon upload limit. Host larger builds externally and paste the download URL.'
          : 'File exceeds 10 MB maximum upload limit for reliable Discord sync.',
      );
    }
    if (!isSupportedUploadMimeOrExt(input.filename, input.mimeType, allowPackages)) {
      throw new Error(
        allowPackages
          ? 'Unsupported file type. Allowed: EXE, ZIP, RAR, 7Z, MSI, DLL, JAR, APK, scripts, or visual media.'
          : 'Unsupported file type. Upload a GIF, PNG, JPG, WEBP, MP4, MOV, or WEBM file.',
      );
    }

    const mimeType = inferMimeType(input.filename, input.mimeType, allowPackages);
    const filename = sanitizeMediaFilename(input.filename, mimeType, allowPackages);
    const id = randomBytes(6).toString('hex');
    const dataBase64 = input.buffer.toString('base64');
    const finalTag = isPackageFilename(filename) ? 'package' : tag;
    const now = new Date();

    await this.db.insert(mediaAssets).values({
      id,
      guildId: input.guildId,
      filename,
      mimeType,
      byteSize: input.buffer.byteLength,
      dataBase64,
      tag: finalTag,
      createdAt: now,
    });

    if (input.buffer.byteLength <= RAM_CACHE_MAX_BYTES) {
      cachedMediaBuffers.set(id, { buffer: input.buffer, mimeType, filename });
    }

    return {
      id,
      guildId: input.guildId,
      filename,
      mimeType,
      byteSize: input.buffer.byteLength,
      tag: finalTag,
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
    if (entry.buffer.byteLength <= RAM_CACHE_MAX_BYTES) {
      cachedMediaBuffers.set(id, entry);
    }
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
