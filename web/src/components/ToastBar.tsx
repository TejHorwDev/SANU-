'use client';

import { CheckCircle2, AlertTriangle, X } from 'lucide-react';

export interface ToastNotice {
  type: 'success' | 'error';
  message: string;
}

export default function ToastBar({
  notice,
  onDismiss,
}: {
  notice: ToastNotice | null;
  onDismiss: () => void;
}) {
  if (!notice) return null;

  const isError = notice.type === 'error';
  return (
    <div
      role="status"
      className={`flex items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5 text-xs ${
        isError
          ? 'border-rose-500/30 bg-rose-500/10 text-rose-200'
          : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
      }`}
    >
      <div className="flex items-center gap-2">
        {isError ? (
          <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400" />
        ) : (
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
        )}
        <span>{notice.message}</span>
      </div>
      <button
        type="button"
        onClick={onDismiss}
        className="rounded p-1 text-zinc-400 hover:bg-white/5 hover:text-zinc-200"
        aria-label="Dismiss notification"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
