'use client';

import { useRef, useState } from 'react';
import { Link2, Plus, Trash2, UploadCloud } from 'lucide-react';
import type { MediaAssetItem } from './MediaPickerModal';

export interface EditableButtonItem {
  id: string;
  label: string;
  url: string;
  emoji?: string | null;
  note?: string | null;
}

interface LinkButtonsEditorProps {
  title: string;
  helperText?: string;
  items: EditableButtonItem[];
  onChange: (next: EditableButtonItem[]) => void;
  maxItems?: number;
  showNote?: boolean;
  allowVaultUpload?: boolean;
  onMediaUploaded?: (asset: MediaAssetItem) => void;
  defaultNewLabel?: string;
}

export default function LinkButtonsEditor({
  title,
  helperText,
  items,
  onChange,
  maxItems = 15,
  showNote = false,
  allowVaultUpload = false,
  onMediaUploaded,
  defaultNewLabel = 'Download Link',
}: LinkButtonsEditorProps) {
  const [uploadingIdx, setUploadingIdx] = useState<number | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const fileRefs = useRef<Record<number, HTMLInputElement | null>>({});

  async function uploadToRow(idx: number, file: File | undefined | null) {
    if (!file) return;
    setUploadingIdx(idx);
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
        return;
      }
      onMediaUploaded?.(json.asset);
      onChange(
        items.map((item, i) =>
          i === idx
            ? {
                ...item,
                url: json.asset!.dbUri,
                label:
                  item.label && item.label !== defaultNewLabel
                    ? item.label
                    : json.asset!.filename,
              }
            : item,
        ),
      );
    } catch {
      setUploadError('Network error uploading build file');
    } finally {
      setUploadingIdx(null);
      const ref = fileRefs.current[idx];
      if (ref) ref.value = '';
    }
  }

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <label className="text-xs font-medium text-zinc-300">
            {title} ({items.length}/{maxItems})
          </label>
          {helperText && <p className="text-[11px] text-zinc-500">{helperText}</p>}
        </div>
        {items.length < maxItems && (
          <button
            type="button"
            onClick={() =>
              onChange([
                ...items,
                {
                  id: `btn-${Date.now()}-${items.length + 1}`,
                  label: defaultNewLabel,
                  url: 'https://www.mediafire.com/',
                  emoji: '⬇️',
                  note: '',
                },
              ])
            }
            className="btn-secondary px-2.5 py-1 text-xs"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Add Button</span>
          </button>
        )}
      </div>

      {uploadError && <p className="text-xs text-rose-400">{uploadError}</p>}

      {items.length === 0 ? (
        <div className="rounded-lg border border-dashed border-white/10 bg-[#0e1015] px-3 py-3 text-center text-[11px] text-zinc-500">
          No buttons added yet. Click &ldquo;Add Button&rdquo; to attach MediaFire / external URLs
          {allowVaultUpload ? ' or upload .APK / .ZIP / .EXE builds.' : '.'}
        </div>
      ) : (
        <div className="space-y-2">
          {items.map((item, idx) => (
            <div
              key={item.id || idx}
              className="space-y-2 rounded-lg border border-white/8 bg-[#0e1015] p-3"
            >
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  placeholder="Emoji"
                  value={item.emoji ?? ''}
                  onChange={(e) =>
                    onChange(
                      items.map((x, i) => (i === idx ? { ...x, emoji: e.target.value } : x)),
                    )
                  }
                  className="input-obsidian w-16 py-1.5 text-center text-xs"
                />
                <input
                  type="text"
                  placeholder="Button Label (e.g. Free Fire Global APK)"
                  value={item.label}
                  onChange={(e) =>
                    onChange(
                      items.map((x, i) => (i === idx ? { ...x, label: e.target.value } : x)),
                    )
                  }
                  className="input-obsidian min-w-[160px] flex-1 py-1.5 text-xs"
                />
                <button
                  type="button"
                  onClick={() => onChange(items.filter((_, i) => i !== idx))}
                  className="btn-danger px-2.5 py-1.5"
                  title="Remove button"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 min-w-[200px]">
                  <Link2 className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-zinc-500" />
                  <input
                    type="text"
                    placeholder="https://www.mediafire.com/... or https://..."
                    value={item.url}
                    onChange={(e) =>
                      onChange(
                        items.map((x, i) => (i === idx ? { ...x, url: e.target.value } : x)),
                      )
                    }
                    className="input-obsidian pl-8 py-1.5 font-mono text-xs"
                  />
                </div>
                {allowVaultUpload && (
                  <>
                    <input
                      ref={(el) => {
                        fileRefs.current[idx] = el;
                      }}
                      type="file"
                      accept=".exe,.zip,.rar,.7z,.msi,.dll,.jar,.apk,.bat,.cmd,.ps1,.sh,.txt,.cfg,.json,.reg"
                      onChange={(e) => void uploadToRow(idx, e.target.files?.[0])}
                      className="hidden"
                    />
                    <button
                      type="button"
                      disabled={uploadingIdx === idx}
                      onClick={() => fileRefs.current[idx]?.click()}
                      className="btn-secondary shrink-0 px-2.5 py-1.5 text-[11px]"
                      title="Upload file directly to Neon Vault (up to 20 MB)"
                    >
                      <UploadCloud className="h-3.5 w-3.5" />
                      <span>{uploadingIdx === idx ? 'Uploading...' : 'Upload File'}</span>
                    </button>
                  </>
                )}
              </div>

              {showNote && (
                <input
                  type="text"
                  placeholder="Optional note / version / password shown in summary"
                  value={item.note ?? ''}
                  onChange={(e) =>
                    onChange(
                      items.map((x, i) => (i === idx ? { ...x, note: e.target.value } : x)),
                    )
                  }
                  className="input-obsidian py-1.5 text-xs"
                />
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
