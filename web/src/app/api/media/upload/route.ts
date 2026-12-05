import { randomUUID } from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { ensureDashboardDb } from '@/lib/db';
import { requireApiSession } from '@/lib/routeAuth';

const MAX_MEDIA_BYTES = 10 * 1024 * 1024; // 10 MB visual media
const MAX_PACKAGE_BYTES = 20 * 1024 * 1024; // 20 MB product builds / archives

const ALLOWED_VISUAL_MIMES: Record<string, string> = {
  'image/gif': '.gif',
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/webp': '.webp',
  'video/mp4': '.mp4',
  'video/webm': '.webm',
  'video/quicktime': '.mov',
};

const EXT_TO_VISUAL_MIME: Record<string, string> = {
  '.gif': 'image/gif',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
};

const PACKAGE_EXT_TO_MIME: Record<string, string> = {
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

function sanitizeFilename(rawName: string, fallbackExt: string): string {
  const base = rawName.split(/[\\/]/).pop() || `asset${fallbackExt}`;
  const cleaned = base
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 72);
  if (!cleaned) return `asset${fallbackExt}`;
  if (!cleaned.includes('.')) return `${cleaned}${fallbackExt}`;
  return cleaned;
}

export async function POST(req: NextRequest) {
  const auth = await requireApiSession();
  if (!auth.ok) return auth.response;

  let formData: FormData;
  try {
    formData = await req.formData();
  } catch {
    return NextResponse.json({ error: 'Expected multipart form-data upload' }, { status: 400 });
  }

  const fileEntry = formData.get('file');
  if (!(fileEntry instanceof File)) {
    return NextResponse.json({ error: 'No file provided in form field "file"' }, { status: 400 });
  }

  if (fileEntry.size <= 0) {
    return NextResponse.json({ error: 'Uploaded file is empty' }, { status: 400 });
  }

  const rawTag = String(formData.get('tag') ?? 'general').trim().toLowerCase();
  const requestedTag = /^[a-z0-9_-]{1,32}$/.test(rawTag) ? rawTag : 'general';
  const lowerName = fileEntry.name.toLowerCase();
  const extMatch = /\.([a-z0-9]+)$/.exec(lowerName);
  const extWithDot = extMatch ? `.${extMatch[1]}` : '';
  const isPackageExt = Boolean(extWithDot && PACKAGE_EXT_TO_MIME[extWithDot]);
  const allowPackage = requestedTag === 'package' || isPackageExt;

  const maxBytes = allowPackage ? MAX_PACKAGE_BYTES : MAX_MEDIA_BYTES;
  if (fileEntry.size > maxBytes) {
    return NextResponse.json(
      {
        error: allowPackage
          ? 'Package exceeds the 20 MB Neon limit. Host larger builds externally and paste the download URL.'
          : 'File exceeds the 10 MB limit for permanent Neon + Discord storage',
      },
      { status: 413 },
    );
  }

  let detectedMime: string | null = null;
  let fallbackExt = '.png';

  if (isPackageExt) {
    detectedMime = PACKAGE_EXT_TO_MIME[extWithDot]!;
    fallbackExt = extWithDot;
  } else {
    detectedMime =
      (fileEntry.type && ALLOWED_VISUAL_MIMES[fileEntry.type.toLowerCase()]
        ? fileEntry.type.toLowerCase()
        : null) ||
      (extWithDot && EXT_TO_VISUAL_MIME[extWithDot]) ||
      null;
    fallbackExt = detectedMime ? ALLOWED_VISUAL_MIMES[detectedMime] ?? '.png' : '.png';
  }

  if (!detectedMime) {
    return NextResponse.json(
      {
        error: allowPackage
          ? 'Unsupported format. Allowed packages: EXE, ZIP, RAR, 7Z, MSI, DLL, JAR, APK, scripts, or visual media.'
          : 'Unsupported format. Allowed: GIF, PNG, JPG, WEBP, MP4, MOV, WEBM.',
      },
      { status: 400 },
    );
  }

  const finalTag = isPackageExt ? 'package' : requestedTag;
  const buffer = Buffer.from(await fileEntry.arrayBuffer());
  const dataBase64 = buffer.toString('base64');
  const id = randomUUID().replace(/-/g, '').slice(0, 16);
  const safeFilename = sanitizeFilename(fileEntry.name, fallbackExt);

  const pool = await ensureDashboardDb();
  const res = await pool.query(
    `INSERT INTO media_assets (id, guild_id, filename, mime_type, byte_size, data_base64, tag)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING id, guild_id, filename, mime_type, byte_size, tag, created_at`,
    [id, auth.guildId, safeFilename, detectedMime, buffer.byteLength, dataBase64, finalTag],
  );

  const row = res.rows[0];
  return NextResponse.json({
    ok: true,
    asset: {
      id: String(row.id),
      guildId: String(row.guild_id),
      filename: String(row.filename),
      mimeType: String(row.mime_type),
      byteSize: Number(row.byte_size),
      tag: String(row.tag),
      createdAt: new Date(row.created_at).toISOString(),
      dbUri: `dbmedia://${row.id}/${row.filename}`,
      url: `/api/media/${row.id}`,
    },
  });
}
