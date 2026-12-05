'use client';

import { useEffect, useRef, useState } from 'react';
import {
  Film,
  Image as ImageIcon,
  Link as LinkIcon,
  Plus,
  Search,
  Sparkles,
  Trash2,
  UploadCloud,
  X,
} from 'lucide-react';
import { formatBytes, isVideoSource, isVisualMediaAsset, resolveWebMediaSrc } from '@/lib/shared';

export interface MediaAssetItem {
  id: string;
  guildId: string;
  filename: string;
  mimeType: string;
  byteSize: number;
  tag: string;
  createdAt: string;
  dbUri: string;
  url: string;
}

interface MediaPickerFieldProps {
  label: string;
  value: string | null;
  onChange: (nextDbUri: string | null) => void;
  mediaList: MediaAssetItem[];
  onMediaUploaded?: (asset: MediaAssetItem) => void;
  defaultTag?: string;
  helperText?: string;
  allowVideo?: boolean;
}

export default function MediaPickerField({
  label,
  value,
  onChange,
  mediaList,
  onMediaUploaded,
  defaultTag = 'general',
  helperText,
  allowVideo = true,
}: MediaPickerFieldProps) {
  const [open, setOpen] = useState(false);
  const [filterKind, setFilterKind] = useState<'all' | 'gif' | 'image' | 'video'>('all');
  const [query, setQuery] = useState('');
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [externalUrl, setExternalUrl] = useState('');
  const [liveItems, setLiveItems] = useState<MediaAssetItem[]>(mediaList);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setLiveItems(mediaList);
  }, [mediaList]);

  const resolvedSrc = resolveWebMediaSrc(value);
  const matchedAsset = liveItems.find((m) => m.dbUri === value || m.url === value);
  const isVideo = isVideoSource(value, matchedAsset?.mimeType);

  async function handleFileUpload(file: File | undefined | null) {
    if (!file) return;
    setUploading(true);
    setUploadError(null);
    try {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('tag', defaultTag);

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
      setUploadError('Network error while uploading file to Neon Vault');
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }

  const filteredItems = liveItems.filter((item) => {
    if (!isVisualMediaAsset(item)) return false;
    if (!allowVideo && item.mimeType.startsWith('video/')) return false;
    if (filterKind === 'gif' && item.mimeType !== 'image/gif') return false;
    if (
      filterKind === 'image' &&
      (!item.mimeType.startsWith('image/') || item.mimeType === 'image/gif')
    ) {
      return false;
    }
    if (filterKind === 'video' && !item.mimeType.startsWith('video/')) return false;
    if (query.trim()) {
      const q = query.trim().toLowerCase();
      return (
        item.filename.toLowerCase().includes(q) || item.tag.toLowerCase().includes(q)
      );
    }
    return true;
  });

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <label className="text-xs font-medium text-zinc-300">{label}</label>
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

      <div className="flex items-center gap-3 rounded-lg border border-white/10 bg-[#0e1015] p-2.5">
        <div className="flex h-14 w-24 shrink-0 items-center justify-center overflow-hidden rounded-md border border-white/8 bg-[#151821]">
          {resolvedSrc ? (
            isVideo ? (
              <video
                src={resolvedSrc}
                muted
                loop
                autoPlay
                playsInline
                className="h-full w-full object-cover"
              />
            ) : (
              <img src={resolvedSrc} alt={label} className="h-full w-full object-cover" />
            )
          ) : (
            <ImageIcon className="h-5 w-5 text-zinc-600" />
          )}
        </div>

        <div className="min-w-0 flex-1">
          {value ? (
            <div className="space-y-0.5">
              <p className="truncate text-xs font-medium text-zinc-200">
                {matchedAsset ? matchedAsset.filename : value}
              </p>
              <p className="truncate font-mono text-[11px] text-zinc-500">
                {matchedAsset
                  ? `Neon Permanent • ${formatBytes(matchedAsset.byteSize)}`
                  : 'External URL'}
              </p>
            </div>
          ) : (
            <p className="text-xs text-zinc-500">No media attached</p>
          )}
        </div>

        <button
          type="button"
          onClick={() => setOpen(true)}
          className="btn-secondary shrink-0 px-3 py-1.5 text-xs"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>{value ? 'Change' : 'Choose / Upload'}</span>
        </button>
      </div>

      {helperText && <p className="text-[11px] text-zinc-500">{helperText}</p>}

      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-white/12 bg-[#111318] shadow-2xl">
            <div className="flex items-center justify-between border-b border-white/8 px-5 py-3.5">
              <div>
                <h3 className="text-sm font-semibold text-zinc-100">
                  Neon Permanent Media Vault
                </h3>
                <p className="text-xs text-zinc-400">
                  Uploads save permanently in PostgreSQL until you explicitly delete them.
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
              {/* Upload drop button */}
              <div
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  void handleFileUpload(e.dataTransfer.files[0]);
                }}
                className="flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-white/15 bg-[#0c0e12] px-4 py-5 text-center"
              >
                <UploadCloud className="h-6 w-6 text-zinc-400" />
                <div className="text-xs text-zinc-300">
                  {uploading
                    ? 'Uploading permanently into Neon PostgreSQL...'
                    : 'Drag & drop GIF, PNG, JPG, WEBP, MP4 or WEBM (max 10 MB)'}
                </div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept={
                    allowVideo
                      ? 'image/gif,image/png,image/jpeg,image/webp,video/mp4,video/webm,video/quicktime'
                      : 'image/gif,image/png,image/jpeg,image/webp'
                  }
                  onChange={(e) => void handleFileUpload(e.target.files?.[0])}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => fileInputRef.current?.click()}
                  className="btn-primary mt-1 px-3.5 py-1.5 text-xs"
                >
                  <UploadCloud className="h-3.5 w-3.5" />
                  <span>{uploading ? 'Saving...' : 'Upload New File'}</span>
                </button>
                {uploadError && <p className="text-xs text-rose-400">{uploadError}</p>}
              </div>

              {/* Filter + external URL */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-1 rounded-lg border border-white/10 bg-[#0e1015] p-1">
                  {(
                    [
                      { key: 'all', label: 'All' },
                      { key: 'gif', label: 'GIFs' },
                      { key: 'image', label: 'Images' },
                      ...(allowVideo ? [{ key: 'video', label: 'Videos' } as const] : []),
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.key}
                      type="button"
                      onClick={() => setFilterKind(tab.key)}
                      className={`rounded-md px-2.5 py-1 text-xs font-medium ${
                        filterKind === tab.key
                          ? 'bg-white/10 text-zinc-100'
                          : 'text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                <div className="relative flex-1 min-w-[180px]">
                  <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-zinc-500" />
                  <input
                    type="text"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Filter saved assets..."
                    className="input-obsidian pl-8 py-1.5 text-xs"
                  />
                </div>
              </div>

              {/* Asset grid */}
              {filteredItems.length === 0 ? (
                <div className="rounded-lg border border-white/8 bg-[#0e1015] py-10 text-center text-xs text-zinc-500">
                  No saved media matched your filter. Upload a GIF, image, or video above.
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                  {filteredItems.map((asset) => {
                    const selected = asset.dbUri === value;
                    const vid = asset.mimeType.startsWith('video/');
                    return (
                      <button
                        key={asset.id}
                        type="button"
                        onClick={() => {
                          onChange(asset.dbUri);
                          setOpen(false);
                        }}
                        className={`group overflow-hidden rounded-lg border text-left transition-colors ${
                          selected
                            ? 'border-white/50 bg-[#1a1d26]'
                            : 'border-white/8 bg-[#0e1015] hover:border-white/25'
                        }`}
                      >
                        <div className="relative aspect-video w-full overflow-hidden bg-[#14171f]">
                          {vid ? (
                            <video
                              src={asset.url}
                              muted
                              loop
                              autoPlay
                              playsInline
                              className="h-full w-full object-cover"
                            />
                          ) : (
                            <img
                              src={asset.url}
                              alt={asset.filename}
                              className="h-full w-full object-cover"
                            />
                          )}
                          <span className="absolute right-1.5 top-1.5 inline-flex items-center gap-1 rounded bg-black/75 px-1.5 py-0.5 font-mono text-[10px] uppercase text-zinc-200">
                            {vid ? (
                              <Film className="h-2.5 w-2.5" />
                            ) : asset.mimeType === 'image/gif' ? (
                              <Sparkles className="h-2.5 w-2.5" />
                            ) : (
                              <ImageIcon className="h-2.5 w-2.5" />
                            )}
                            {asset.mimeType === 'image/gif' ? 'GIF' : vid ? 'VID' : 'IMG'}
                          </span>
                        </div>
                        <div className="p-2">
                          <p className="truncate text-xs font-medium text-zinc-200">
                            {asset.filename}
                          </p>
                          <p className="font-mono text-[10px] text-zinc-500">
                            {formatBytes(asset.byteSize)} • #{asset.tag}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Direct HTTPS URL option */}
              <div className="border-t border-white/8 pt-3">
                <div className="flex items-center gap-2">
                  <LinkIcon className="h-3.5 w-3.5 text-zinc-500 shrink-0" />
                  <input
                    type="url"
                    value={externalUrl}
                    onChange={(e) => setExternalUrl(e.target.value)}
                    placeholder="Or paste an external https:// image/GIF URL..."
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
