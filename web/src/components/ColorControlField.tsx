'use client';

import { RotateCcw } from 'lucide-react';
import { ACCENT_SWATCHES } from '@/lib/shared';

interface ColorControlFieldProps {
  label: string;
  value: string;
  onChange: (hex: string) => void;
  globalHex?: string;
  helperText?: string;
}

export default function ColorControlField({
  label,
  value,
  onChange,
  globalHex,
  helperText,
}: ColorControlFieldProps) {
  const normalized = /^#[0-9a-fA-F]{6}$/.test(value) ? value.toLowerCase() : '#ef4444';

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <label className="text-xs font-medium text-zinc-300">{label}</label>
        {globalHex && globalHex.toLowerCase() !== normalized && (
          <button
            type="button"
            onClick={() => onChange(globalHex.toLowerCase())}
            className="inline-flex items-center gap-1 rounded border border-white/10 bg-white/5 px-2 py-0.5 text-[11px] text-zinc-300 hover:bg-white/10"
          >
            <RotateCcw className="h-3 w-3" />
            <span>Match Global ({globalHex})</span>
          </button>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <label className="relative flex h-9 w-11 cursor-pointer items-center justify-center overflow-hidden rounded-lg border border-white/15 bg-[#0e1015]">
          <span className="h-5 w-6 rounded-sm" style={{ backgroundColor: normalized }} />
          <input
            type="color"
            value={normalized}
            onChange={(e) => onChange(e.target.value)}
            className="absolute inset-0 cursor-pointer opacity-0"
            aria-label={label}
          />
        </label>

        <input
          type="text"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="#ef4444"
          className="input-obsidian w-28 font-mono text-xs uppercase"
          maxLength={7}
        />

        <div className="flex flex-wrap items-center gap-1.5">
          {ACCENT_SWATCHES.map((swatch) => {
            const active = swatch.hex.toLowerCase() === normalized;
            return (
              <button
                key={swatch.hex}
                type="button"
                title={swatch.name}
                onClick={() => onChange(swatch.hex)}
                className={`h-6 w-6 rounded-md border transition-transform ${
                  active ? 'scale-110 border-white' : 'border-white/15 hover:scale-105'
                }`}
                style={{ backgroundColor: swatch.hex }}
              />
            );
          })}
        </div>
      </div>

      {helperText && <p className="text-[11px] text-zinc-500">{helperText}</p>}
    </div>
  );
}
