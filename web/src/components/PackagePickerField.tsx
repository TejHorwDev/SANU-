'use client';

import { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  Link as LinkIcon,
  Package,
  Search,
  Trash2,
  UploadCloud,
  X,
} from 'lucide-react';
import { formatBytes, isVisualMediaAsset } from '@/lib/shared';
import type { MediaAssetItem } from './MediaPickerModal';

const DISCORD_ATTACH_LIMIT_BYTES = Math.floor(9.5 * 1024 * 1024);

interface PackagePickerFieldProps {
  label?: string;
  value: string | null;
  onChange: (nextUri: string | null) => void;
  mediaList: MediaAssetItem[];
  onMediaUploaded?: (asset: MediaAssetItem) => void;
  helperText?: string;
}

export default function PackagePickerField({
  label = 'Product Build / Package (.exe, .zip, or Release URL)',
  value,
  onChange,
  mediaList,
  onMediaUploaded,
  helperText,
}: PackagePickerFieldProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [externalUrl, setExternalUrl] = useState('');
  const [liveItems, setLiveItems] = useState<MediaAssetItem[]>(mediaList);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setLiveItems(mediaList);
  }, [mediaList]);

  const matchedAsset = liveItems.find((m) => m.dbUri === value || m.url === value);
  const packageAssets = liveItems.filter(
    (item) =>
      item.tag === 'package' ||
      !isVisualMediaAsset(item),
  );

  const filtered = packageAssets.filter((item) => {
    if (!query.trim()) return true;
    return item.filename.toLowerCase().includes(query.trim().toLowerCase());
  });

  async function handlePackageUpload(file: File | undefined | null) {
    if (!file) return;
    setUploading(true);
    setUploadError(null);
    try {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('tag', 'package');

      const res = await fetch('/api/media/upload', {
        method: 'POST',
        body: formData,
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        asset?: MediaAssetItem;
        error?: string;
      };
      if (!res.ok || !json.ok || !json.asset) {
        setUploadError(json.error || 'Upload failed');
        setUploading(false);
        return;
      }
      setLiveItems((prev) => [json.asset!, ...prev]);
      onMediaUploaded?.(json.asset);
      onChange(json.asset.dbUri);
      setOpen(false);
    } catch {
      setUploadError('Network error while uploading package to Neon Vault');
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <label className="text-xs font-medium text-zinc-300">{label}</label>
        <div className="flex items-center gap-2">
          {matchedAsset && (
            <a
              href={matchedAsset.url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-[11px] text-emerald-400 hover:underline"
            >
              <Download className="h-3 w-3" />
              <span>Test Download</span>
            </a>
          )}
          {value && (
            <button
              type="button"
              onClick={() => onChange(null)}
              className="inline-flex items-center gap-1 text-[11px] text-zinc-400 hover:text-rose-300"
            >
              <Trash2 className="h-3 w-3" />
              <span>Remove</span>
            </button>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-white/10 bg-[#0e1015] p-3">
        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-[#151821]">
          <Package
            className={`h-5 w-5 ${value ? 'text-emerald-400' : 'text-zinc-600'}`}
          />
        </div>

        <div className="min-w-0 flex-1 space-y-0.5">
          {value ? (
            <>
              <p className="truncate font-mono text-xs font-medium text-zinc-100">
                {matchedAsset ? matchedAsset.filename : value}
              </p>
              <p className="text-[11px] text-zinc-400">
                {matchedAsset
                  ? matchedAsset.byteSize <= DISCORD_ATTACH_LIMIT_BYTES
                    ? `🟢 ${formatBytes(matchedAsset.byteSize)} • Direct Discord File Drop + Signed Link`
                    : `🔗 ${formatBytes(matchedAsset.byteSize)} • Signed Web Download (exceeds 9.5 MB Discord upload cap)`
                  : '🌐 External Download URL'}
              </p>
            </>
          ) : (
            <>
              <p className="text-xs text-zinc-400">No executable / archive attached yet</p>
              <p className="text-[11px] text-zinc-500">
                Upload .exe / .zip / .rar (up to 20 MB) or paste an external URL for auto-delivery
              </p>
            </>
          )}
        </div>

        <button
          type="button"
          onClick={() => setOpen(true)}
          className="btn-secondary shrink-0 px-3 py-1.5 text-xs"
        >
          <UploadCloud className="h-3.5 w-3.5" />
          <span>{value ? 'Replace Build' : 'Upload / Choose EXE'}</span>
        </button>
      </div>

      {helperText && <p className="text-[11px] text-zinc-500">{helperText}</p>}

      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-white/12 bg-[#111318] shadow-2xl">
            <div className="flex items-center justify-between border-b border-white/8 px-5 py-3.5">
              <div>
                <h3 className="text-sm font-semibold text-zinc-100">
                  Product Package &amp; Executable Vault
                </h3>
                <p className="text-xs text-zinc-400">
                  Stored permanently in Neon PostgreSQL and delivered automatically to Free claimers or Paid buyers.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/5 hover:text-zinc-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-4 overflow-y-auto p-5">
              <div
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  void handlePackageUpload(e.dataTransfer.files[0]);
                }}
                className="flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-white/15 bg-[#0c0e12] px-4 py-5 text-center"
              >
                <Package className="h-6 w-6 text-emerald-400" />
                <div className="text-xs text-zinc-300">
                  {uploading
                    ? 'Uploading package into Neon PostgreSQL...'
                    : 'Drag & drop .EXE, .ZIP, .RAR, .7Z, .MSI, .DLL or scripts (max 20 MB)'}
                </div>
                <p className="text-[11px] text-zinc-500">
                  Tip: Files &le; 9.5 MB drop straight inside Discord. Files 9.5–20 MB deliver via private expiring download button.
                </p>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".exe,.zip,.rar,.7z,.msi,.dll,.jar,.apk,.bat,.cmd,.ps1,.sh,.txt,.cfg,.json,.reg"
                  onChange={(e) => void handlePackageUpload(e.target.files?.[0])}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => fileInputRef.current?.click()}
                  className="btn-primary mt-1 px-3.5 py-1.5 text-xs"
                >
                  <UploadCloud className="h-3.5 w-3.5" />
                  <span>{uploading ? 'Saving Package...' : 'Select .EXE / .ZIP from PC'}</span>
                </button>
                {uploadError && <p className="text-xs text-rose-400">{uploadError}</p>}
              </div>

              <div className="space-y-2">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-zinc-500" />
                  <input
                    type="text"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Filter uploaded builds..."
                    className="input-obsidian pl-8 py-1.5 text-xs"
                  />
                </div>

                {filtered.length === 0 ? (
                  <div className="rounded-lg border border-white/8 bg-[#0e1015] py-8 text-center text-xs text-zinc-500">
                    No product builds uploaded yet. Drop an .exe or .zip above to store it in SANU.
                  </div>
                ) : (
                  <div className="max-h-56 space-y-1.5 overflow-y-auto pr-1">
                    {filtered.map((asset) => {
                      const selected = asset.dbUri === value;
                      return (
                        <button
                          key={asset.id}
                          type="button"
                          onClick={() => {
                            onChange(asset.dbUri);
                            setOpen(false);
                          }}
                          className={`flex w-full items-center justify-between gap-3 rounded-lg border px-3 py-2 text-left text-xs transition-colors ${
                            selected
                              ? 'border-emerald-400/50 bg-emerald-500/10'
                              : 'border-white/8 bg-[#0e1015] hover:border-white/25'
                          }`}
                        >
                          <div className="flex min-w-0 items-center gap-2.5">
                            <Package className="h-4 w-4 shrink-0 text-emerald-400" />
                            <div className="min-w-0">
                              <p className="truncate font-mono font-medium text-zinc-100">
                                {asset.filename}
                              </p>
                              <p className="font-mono text-[10px] text-zinc-500">
                                {formatBytes(asset.byteSize)} • Uploaded{' '}
                                {new Date(asset.createdAt).toLocaleDateString()}
                              </p>
                            </div>
                          </div>
                          {selected && <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="border-t border-white/8 pt-3">
                <p className="mb-1.5 text-[11px] font-medium text-zinc-400">
                  Or use External Download URL (for files &gt; 20 MB, GitHub Releases, CDN, etc.)
                </p>
                <div className="flex items-center gap-2">
                  <LinkIcon className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                  <input
                    type="url"
                    value={externalUrl}
                    onChange={(e) => setExternalUrl(e.target.value)}
                    placeholder="https://github.com/.../release.zip"
                    className="input-obsidian py-1.5 text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const trimmed = externalUrl.trim();
                      if (trimmed.startsWith('https://') || trimmed.startsWith('http://')) {
                        onChange(trimmed);
                        setExternalUrl('');
                        setOpen(false);
                      }
                    }}
                    className="btn-secondary shrink-0 px-3 py-1.5 text-xs"
                  >
                    Use URL
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
