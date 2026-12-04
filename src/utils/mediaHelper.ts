import { existsSync } from 'node:fs';
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Attachment } from 'discord.js';
import { isValidHttpUrl } from './validation.js';

export const DEFAULT_ASSETS_DIR = path.resolve(process.cwd(), 'data', 'assets');
const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024; // 25 MiB standard limit

const ALLOWED_MEDIA_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
  '.mp4',
  '.mov',
  '.webm',
]);

export interface PreparedMediaAttachment {
  readonly attachmentUrl: string;
  readonly file: { readonly attachment: Buffer; readonly name: string };
}

export function isSupportedMediaAttachment(attachment: Attachment): boolean {
  const ct = attachment.contentType?.toLowerCase() ?? '';
  if (ct.startsWith('image/') || ct.startsWith('video/')) {
    return true;
  }
  const ext = path.extname(attachment.name ?? '').toLowerCase();
  return ALLOWED_MEDIA_EXTENSIONS.has(ext);
}

export function sanitizeAttachmentFilename(rawName: string, fallback = 'media.gif'): string {
  const parsed = path.parse(rawName || fallback);
  const safeBase = parsed.name.replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'media';
  const ext = ALLOWED_MEDIA_EXTENSIONS.has(parsed.ext.toLowerCase())
    ? parsed.ext.toLowerCase()
    : '.png';
  return `${safeBase.slice(0, 48)}${ext}`;
}

/**
 * Download and validate an uploaded Discord media attachment (GIF, image, or video).
 */
export async function downloadDiscordMedia(
  attachment: Attachment,
  targetNamePrefix?: string,
): Promise<PreparedMediaAttachment> {
  if (!isSupportedMediaAttachment(attachment)) {
    throw new Error('Unsupported file type. Upload an image, GIF, or MP4/WEBM video.');
  }
  if (attachment.size > MAX_ATTACHMENT_BYTES) {
    throw new Error('File is larger than 25 MB. Please upload a smaller image, GIF, or video.');
  }

  const response = await fetch(attachment.url);
  if (!response.ok) {
    throw new Error(`Failed downloading uploaded attachment (HTTP ${response.status}).`);
  }

  const arrayBuffer = await response.arrayBuffer();
  const safeName = sanitizeAttachmentFilename(
    targetNamePrefix ? `${targetNamePrefix}${path.extname(attachment.name || '.png')}` : attachment.name,
  );

  return {
    attachmentUrl: `attachment://${safeName}`,
    file: {
      attachment: Buffer.from(arrayBuffer),
      name: safeName,
    },
  };
}

/**
 * Save a media file locally so #WELCOME and panel reposts can re-attach it without Discord CDN expiry.
 */
export async function savePersistentMediaFile(
  guildId: string,
  slot: string,
  attachment: Attachment,
  baseDir = DEFAULT_ASSETS_DIR,
): Promise<{
  localPath: string;
  fileName: string;
  attachmentUrl: string;
  file: { attachment: Buffer; name: string };
}> {
  const prepared = await downloadDiscordMedia(attachment, `${guildId}-${slot}`);
  await mkdir(baseDir, { recursive: true });
  const localPath = path.join(baseDir, prepared.file.name);
  await writeFile(localPath, prepared.file.attachment);
  return {
    localPath,
    fileName: prepared.file.name,
    attachmentUrl: prepared.attachmentUrl,
    file: prepared.file,
  };
}

export function resolvePersistentMediaPath(
  attachmentUrl: string | null | undefined,
  baseDir = DEFAULT_ASSETS_DIR,
): string | null {
  if (!attachmentUrl || !attachmentUrl.startsWith('attachment://')) {
    return null;
  }
  const rawName = attachmentUrl.slice('attachment://'.length);
  const safeName = path.basename(rawName);
  if (!safeName || safeName !== rawName || !/^[a-zA-Z0-9_.-]+$/.test(safeName)) {
    return null;
  }
  return path.join(baseDir, safeName);
}

export function getPersistentAttachmentFile(
  attachmentUrl: string | null | undefined,
  baseDir = DEFAULT_ASSETS_DIR,
): { attachment: string; name: string } | null {
  const localPath = resolvePersistentMediaPath(attachmentUrl, baseDir);
  if (!localPath || !existsSync(localPath)) {
    return null;
  }
  return { attachment: localPath, name: path.basename(localPath) };
}

export async function deletePersistentMediaFile(
  attachmentUrl: string | null | undefined,
  baseDir = DEFAULT_ASSETS_DIR,
): Promise<void> {
  const localPath = resolvePersistentMediaPath(attachmentUrl, baseDir);
  if (localPath) {
    await unlink(localPath).catch(() => {});
  }
}

/**
 * Collect local attachment files referenced by panel media URLs (for edits with replacement or reposts).
 */
export function collectPersistentAttachments(
  urls: ReadonlyArray<string | null | undefined>,
  baseDir = DEFAULT_ASSETS_DIR,
): Array<{ attachment: string; name: string }> {
  const seen = new Set<string>();
  const collected: Array<{ attachment: string; name: string }> = [];
  for (const url of urls) {
    const file = getPersistentAttachmentFile(url, baseDir);
    if (file && !seen.has(file.name)) {
      seen.add(file.name);
      collected.push(file);
    }
  }
  return collected;
}

/**
 * Prepare `files`, `fallbackFiles`, and `clearAttachments` for PanelService.syncDiscordPanel.
 */
export function buildPanelSyncAttachments(
  urls: ReadonlyArray<string | null | undefined>,
  mediaChanged: boolean,
  baseDir = DEFAULT_ASSETS_DIR,
): {
  files?: Array<{ attachment: string; name: string }>;
  fallbackFiles?: Array<{ attachment: string; name: string }>;
  clearAttachments: boolean;
} {
  const attached = collectPersistentAttachments(urls, baseDir);
  if (mediaChanged) {
    return attached.length > 0
      ? { files: attached, clearAttachments: false }
      : { clearAttachments: true };
  }
  return attached.length > 0
    ? { fallbackFiles: attached, clearAttachments: false }
    : { clearAttachments: false };
}

/**
 * Resolve either an uploaded attachment (persisted to disk when persistentSlot is given) or an explicit URL.
 */
export async function resolveMediaSource(options: {
  readonly fileAttachment: Attachment | null;
  readonly rawUrl: string | null;
  readonly previousUrl?: string | null;
  readonly filePrefix: string;
  readonly persist?: { readonly guildId: string; readonly slot: string; readonly baseDir?: string };
}): Promise<
  | {
      readonly ok: true;
      readonly url: string | null;
      readonly localPath?: string | null;
      readonly fileName?: string | null;
      readonly file?: { readonly attachment: Buffer; readonly name: string };
      readonly mediaChanged: boolean;
    }
  | { readonly ok: false; readonly error: string }
> {
  const baseDir = options.persist?.baseDir ?? DEFAULT_ASSETS_DIR;

  if (options.fileAttachment) {
    try {
      if (options.persist) {
        const saved = await savePersistentMediaFile(
          options.persist.guildId,
          options.persist.slot,
          options.fileAttachment,
          baseDir,
        );
        if (options.previousUrl && options.previousUrl !== saved.attachmentUrl) {
          await deletePersistentMediaFile(options.previousUrl, baseDir);
        }
        return {
          ok: true,
          url: saved.attachmentUrl,
          localPath: saved.localPath,
          fileName: saved.fileName,
          file: saved.file,
          mediaChanged: true,
        };
      }

      const prepared = await downloadDiscordMedia(options.fileAttachment, options.filePrefix);
      return { ok: true, url: prepared.attachmentUrl, file: prepared.file, mediaChanged: true };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : 'Could not process uploaded media file.',
      };
    }
  }

  if (options.rawUrl === null) {
    return {
      ok: true,
      url: options.previousUrl ?? null,
      mediaChanged: false,
    };
  }

  const trimmed = options.rawUrl.trim();
  if (trimmed === '' || trimmed.toLowerCase() === 'clear') {
    if (options.persist && options.previousUrl) {
      await deletePersistentMediaFile(options.previousUrl, baseDir);
    }
    return {
      ok: true,
      url: null,
      localPath: null,
      fileName: null,
      mediaChanged: Boolean(options.previousUrl),
    };
  }

  if (!isValidHttpUrl(trimmed)) {
    return {
      ok: false,
      error: 'Provide a valid `https://` or `http://` URL (or type `clear` to remove it).',
    };
  }

  if (options.persist && options.previousUrl) {
    await deletePersistentMediaFile(options.previousUrl, baseDir);
  }
  return {
    ok: true,
    url: trimmed,
    localPath: null,
    fileName: null,
    mediaChanged: options.previousUrl !== trimmed,
  };
}
