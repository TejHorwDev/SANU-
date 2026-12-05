'use client';

import { useRef, useState } from 'react';
import {
  Check,
  Copy,
  Database,
  ExternalLink,
  Film,
  Image as ImageIcon,
  Package,
  Search,
  Sparkles,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import type { DashboardState } from '@/lib/dashboardData';
import { formatBytes, isVisualMediaAsset } from '@/lib/shared';
import DashboardShell from './DashboardShell';
import type { MediaAssetItem } from './MediaPickerModal';
import ToastBar, { type ToastNotice } from './ToastBar';

export default function MediaVaultClient({
  initialState,
  username,
}: {
  initialState: DashboardState;
  username: string;
}) {
  const [items, setItems] = useState<MediaAssetItem[]>(initialState.media);
  const [kindFilter, setKindFilter] = useState<'all' | 'gif' | 'image' | 'video' | 'package'>('all');
  const [tag, setTag] = useState('general');
  const [search, setSearch] = useState('');
  const [uploading, setUploading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [notice, setNotice] = useState<ToastNotice | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  async function refreshVault() {
    setRefreshing(true);
    try {
      const res = await fetch('/api/media', { cache: 'no-store' });
      if (res.ok) {
        const json = (await res.json()) as { items: MediaAssetItem[] };
        setItems(json.items);
      }
    } finally {
      setRefreshing(false);
    }
  }

  async function handleFiles(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    setUploading(true);
    setNotice(null);
    let uploadedCount = 0;
    let lastErr: string | null = null;

    try {
      for (const file of Array.from(fileList)) {
        const formData = new FormData();
        formData.append('file', file);
        formData.append('tag', tag);

        const res = await fetch('/api/media/upload', {
          method: 'POST',
          body: formData,
        });
        const json = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          asset?: MediaAssetItem;
          error?: string;
        };
        if (res.ok && json.ok && json.asset) {
          setItems((prev) => [json.asset!, ...prev]);
          uploadedCount++;
        } else {
          lastErr = json.error || `Failed uploading ${file.name}`;
        }
      }
      if (uploadedCount > 0) {
        setNotice({
          type: 'success',
          message: `Uploaded ${uploadedCount} file${uploadedCount > 1 ? 's' : ''} permanently to Neon PostgreSQL.`,
        });
      } else if (lastErr) {
        setNotice({ type: 'error', message: lastErr });
      }
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }

  async function handleDelete(id: string) {
    setNotice(null);
    const res = await fetch(`/api/media/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
    if (!res.ok || !json.ok) {
      setNotice({ type: 'error', message: json.error || 'Could not delete asset' });
      return;
    }
    setItems((prev) => prev.filter((item) => item.id !== id));
    setConfirmDeleteId(null);
    setNotice({ type: 'success', message: 'Permanently deleted media asset from Neon.' });
  }

  function copyDbUri(asset: MediaAssetItem) {
    void navigator.clipboard.writeText(asset.dbUri);
    setCopiedId(asset.id);
    setTimeout(() => setCopiedId(null), 1600);
  }

  const filtered = items.filter((item) => {
    if (kindFilter === 'gif' && item.mimeType !== 'image/gif') return false;
    if (
      kindFilter === 'image' &&
      (!item.mimeType.startsWith('image/') || item.mimeType === 'image/gif')
    ) {
      return false;
    }
    if (kindFilter === 'video' && !item.mimeType.startsWith('video/')) return false;
    if (kindFilter === 'package' && isVisualMediaAsset(item)) return false;
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      return item.filename.toLowerCase().includes(q) || item.tag.toLowerCase().includes(q);
    }
    return true;
  });

  const totalBytes = items.reduce((sum, i) => sum + i.byteSize, 0);
  const gifCount = items.filter((i) => i.mimeType === 'image/gif').length;
  const videoCount = items.filter((i) => i.mimeType.startsWith('video/')).length;
  const packageCount = items.filter((i) => !isVisualMediaAsset(i)).length;
  const imageCount = items.length - gifCount - videoCount - packageCount;

  return (
    <DashboardShell
      title="Permanent Neon Media Vault"
      subtitle="Upload GIFs, images, and videos once — stored permanently in Neon PostgreSQL until deleted"
      guildName={initialState.entities.guild?.name || `Server ${initialState.guildId}`}
      brandName={initialState.config.brandName}
      globalAccentHex={initialState.config.globalAccentHex}
      botOnline={initialState.health.botOnline}
      uptimeSeconds={initialState.health.uptimeSeconds}
      username={username}
      onRefresh={refreshVault}
      refreshing={refreshing}
    >
      <ToastBar notice={notice} onDismiss={() => setNotice(null)} />

      {/* Vault Stats */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="card-obsidian p-3.5">
          <p className="text-xs text-zinc-400">Stored Files</p>
          <p className="mt-1 text-xl font-semibold text-zinc-100">{items.length}</p>
        </div>
        <div className="card-obsidian p-3.5">
          <p className="text-xs text-zinc-400">Animated GIFs</p>
          <p className="mt-1 text-xl font-semibold text-zinc-100">{gifCount}</p>
        </div>
        <div className="card-obsidian p-3.5">
          <p className="text-xs text-zinc-400">Media &amp; Builds</p>
          <p className="mt-1 text-xl font-semibold text-zinc-100">
            {imageCount} img • {videoCount} vid • {packageCount} pkg
          </p>
        </div>
        <div className="card-obsidian p-3.5">
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span>Neon Storage</span>
            <Database className="h-3.5 w-3.5 text-zinc-500" />
          </div>
          <p className="mt-1 text-xl font-semibold text-zinc-100">{formatBytes(totalBytes)}</p>
        </div>
      </div>

      {/* Upload Dropzone */}
      <div
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          void handleFiles(e.dataTransfer.files);
        }}
        className="card-obsidian border-dashed border-white/15 p-6 text-center space-y-3"
      >
        <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full border border-white/10 bg-[#171a22]">
          <UploadCloud className="h-5 w-5 text-zinc-300" />
        </div>
        <div className="space-y-1">
          <h2 className="text-sm font-semibold text-zinc-100">
            Upload GIF, Photo, or Video to Permanent Neon Vault
          </h2>
          <p className="text-xs text-zinc-400">
            Supports GIF, PNG, JPG, WEBP, MP4, MOV, and WEBM up to 10 MB per file.
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
          <select
            value={tag}
            onChange={(e) => setTag(e.target.value)}
            className="input-obsidian w-36 text-xs"
            aria-label="Asset tag"
          >
            <option value="general">Tag: General</option>
            <option value="package">Tag: Product Package (.exe/.zip)</option>
            <option value="music">Tag: Music Card</option>
            <option value="welcome">Tag: Welcome</option>
            <option value="shop">Tag: Shop Product</option>
            <option value="guide">Tag: Guide</option>
            <option value="announcement">Tag: Announcement</option>
            <option value="proof">Tag: Payment Proof</option>
          </select>

          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept="image/gif,image/png,image/jpeg,image/webp,video/mp4,video/webm,video/quicktime,.exe,.zip,.rar,.7z,.msi,.dll,.jar,.apk,.bat,.cmd,.ps1,.sh,.txt,.cfg,.json,.reg"
            onChange={(e) => void handleFiles(e.target.files)}
            className="hidden"
          />
          <button
            type="button"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
            className="btn-primary"
          >
            <UploadCloud className="h-4 w-4" />
            <span>{uploading ? 'Saving to Neon...' : 'Select Files to Upload'}</span>
          </button>
        </div>
      </div>

      {/* Filters & Search */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 rounded-lg border border-white/10 bg-[#111318] p-1">
          {(
            [
              { key: 'all', label: 'All' },
              { key: 'package', label: 'Packages (.exe/.zip)' },
              { key: 'gif', label: 'GIFs' },
              { key: 'image', label: 'Images' },
              { key: 'video', label: 'Videos' },
            ] as const
          ).map((tabItem) => (
            <button
              key={tabItem.key}
              type="button"
              onClick={() => setKindFilter(tabItem.key)}
              className={`rounded-md px-3 py-1 text-xs font-medium ${
                kindFilter === tabItem.key
                  ? 'bg-white/10 text-zinc-100'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {tabItem.label}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-zinc-500" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search filename or tag..."
            className="input-obsidian pl-8 py-1.5 text-xs"
          />
        </div>
      </div>

      {/* Media Grid */}
      {filtered.length === 0 ? (
        <div className="card-obsidian py-14 text-center text-xs text-zinc-500">
          No assets in this view yet. Upload a GIF, photo, or video above and it will preview right
          here permanently.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {filtered.map((asset) => {
            const isVideo = asset.mimeType.startsWith('video/');
            const isGif = asset.mimeType === 'image/gif';
            const isPkg = !isVisualMediaAsset(asset);
            const confirming = confirmDeleteId === asset.id;

            return (
              <div
                key={asset.id}
                className="card-obsidian flex flex-col overflow-hidden"
              >
                <div className="relative aspect-video w-full bg-[#090a0d]">
                  {isPkg ? (
                    <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-[#12151e] p-4 text-center">
                      <Package className="h-9 w-9 text-emerald-400" />
                      <span className="truncate max-w-full font-mono text-xs text-zinc-200">
                        {asset.filename}
                      </span>
                    </div>
                  ) : isVideo ? (
                    <video
                      src={asset.url}
                      controls
                      muted
                      loop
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
                  <span className="absolute left-2.5 top-2.5 inline-flex items-center gap-1 rounded bg-black/75 px-2 py-0.5 font-mono text-[10px] uppercase text-zinc-200">
                    {isPkg ? (
                      <Package className="h-3 w-3" />
                    ) : isVideo ? (
                      <Film className="h-3 w-3" />
                    ) : isGif ? (
                      <Sparkles className="h-3 w-3" />
                    ) : (
                      <ImageIcon className="h-3 w-3" />
                    )}
                    {isPkg ? 'PACKAGE' : isGif ? 'GIF' : isVideo ? 'VIDEO' : 'IMAGE'}
                  </span>
                </div>

                <div className="flex flex-1 flex-col justify-between space-y-3 p-4">
                  <div>
                    <p className="truncate text-xs font-semibold text-zinc-100">
                      {asset.filename}
                    </p>
                    <p className="mt-0.5 font-mono text-[11px] text-zinc-500">
                      {formatBytes(asset.byteSize)} • #{asset.tag} •{' '}
                      {new Date(asset.createdAt).toLocaleDateString()}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/8 pt-3">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => copyDbUri(asset)}
                        className="btn-secondary px-2.5 py-1 text-[11px]"
                        title="Copy permanent dbmedia:// reference"
                      >
                        {copiedId === asset.id ? (
                          <Check className="h-3 w-3 text-emerald-400" />
                        ) : (
                          <Copy className="h-3 w-3" />
                        )}
                        <span>{copiedId === asset.id ? 'Copied' : 'Copy URI'}</span>
                      </button>
                      <a
                        href={asset.url}
                        target="_blank"
                        rel="noreferrer"
                        className="btn-secondary px-2 py-1 text-[11px]"
                        title="Open raw media file"
                      >
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    </div>

                    {confirming ? (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleDelete(asset.id)}
                          className="btn-danger px-2.5 py-1 text-[11px]"
                        >
                          Confirm Delete
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="btn-secondary px-2 py-1 text-[11px]"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(asset.id)}
                        className="btn-danger px-2.5 py-1 text-[11px]"
                      >
                        <Trash2 className="h-3 w-3" />
                        <span>Delete</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </DashboardShell>
  );
}
