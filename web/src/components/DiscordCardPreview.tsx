'use client';

import { ChevronDown, Shield } from 'lucide-react';
import { isVideoSource, resolveWebMediaSrc } from '@/lib/shared';

export interface PreviewButtonSpec {
  label: string;
  tone?: 'primary' | 'secondary' | 'success' | 'danger';
}

export interface PreviewSectionSpec {
  heading?: string;
  body: string;
  buttonLabel?: string | null;
}

interface DiscordCardPreviewProps {
  brandName?: string;
  accentHex: string;
  eyebrow?: string;
  title: string;
  subtitle?: string | null;
  sections?: PreviewSectionSpec[];
  thumbnailUrl?: string | null;
  bannerUrl?: string | null;
  selectPlaceholder?: string;
  buttons?: PreviewButtonSpec[];
  footerText?: string;
  musicTrack?: {
    trackTitle: string;
    author: string;
    volume: number;
    filterLabel: string;
    cardStyle: 'native' | 'canvas_png' | 'canvas_gif';
    twentyFourSeven: boolean;
    autoplay: boolean;
  };
}

const BUTTON_CLASSES: Record<NonNullable<PreviewButtonSpec['tone']>, string> = {
  primary: 'bg-[#5865f2] text-white',
  secondary: 'bg-[#4e5058] text-zinc-100',
  success: 'bg-[#248046] text-white',
  danger: 'bg-[#da373c] text-white',
};

export default function DiscordCardPreview({
  brandName = 'INDRA BOT SYSTEM',
  accentHex,
  eyebrow,
  title,
  subtitle,
  sections = [],
  thumbnailUrl,
  bannerUrl,
  selectPlaceholder,
  buttons = [],
  footerText,
  musicTrack,
}: DiscordCardPreviewProps) {
  const safeHex = /^#[0-9a-fA-F]{6}$/.test(accentHex) ? accentHex : '#ef4444';
  const thumbSrc = resolveWebMediaSrc(thumbnailUrl);
  const bannerSrc = resolveWebMediaSrc(bannerUrl);
  const bannerIsVideo = isVideoSource(bannerUrl);

  return (
    <div className="rounded-xl border border-white/10 bg-[#313338] p-4 text-[#dbdee1] shadow-inner">
      {/* Discord Message Author Header */}
      <div className="mb-2.5 flex items-center gap-2.5">
        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#1e1f22] text-xs font-bold text-zinc-200 ring-1 ring-white/10">
          S
        </div>
        <div className="flex items-center gap-1.5">
          <span className="text-sm font-semibold text-white">SANU 𐙚</span>
          <span className="inline-flex items-center gap-0.5 rounded bg-[#5865f2] px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white">
            <Shield className="h-2.5 w-2.5" />
            APP
          </span>
          <span className="text-[11px] text-[#949ba4]">Live Preview</span>
        </div>
      </div>

      {/* Components V2 Container with the signature Vertical Left Accent Bar */}
      <div
        className="ml-10 overflow-hidden rounded-lg border border-[#3f4147] bg-[#2b2d31]"
        style={{ borderLeftWidth: '4px', borderLeftColor: safeHex }}
      >
        <div className="space-y-3 p-3.5">
          {/* Header Section + Optional Right Thumbnail */}
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1 space-y-1">
              {eyebrow && (
                <p className="text-[11px] font-semibold uppercase tracking-wider text-[#b5bac1]">
                  {eyebrow}
                </p>
              )}
              <h4 className="break-words text-[15px] font-bold leading-snug text-white">
                {title || 'Untitled Panel'}
              </h4>
              {subtitle && (
                <p className="whitespace-pre-line text-xs leading-relaxed text-[#dbdee1]">
                  {subtitle}
                </p>
              )}
            </div>

            {thumbSrc && (
              <div className="h-16 w-16 shrink-0 overflow-hidden rounded-lg border border-white/10 bg-[#1e1f22]">
                <img
                  src={thumbSrc}
                  alt="Thumbnail"
                  className="h-full w-full object-cover"
                />
              </div>
            )}
          </div>

          {/* Music Track Progress Mock when in Music Mode */}
          {musicTrack && (
            <div className="space-y-2 rounded-md border border-white/5 bg-[#232428] p-2.5 text-xs">
              <div className="flex items-center justify-between text-[#f2f3f5]">
                <span className="font-medium">🎵 {musicTrack.trackTitle}</span>
                <span className="font-mono text-[11px] text-[#949ba4]">01:42 / 04:33</span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#3f4147]">
                <div
                  className="h-full w-2/5 rounded-full"
                  style={{ backgroundColor: safeHex }}
                />
              </div>
              <div className="flex flex-wrap gap-3 text-[11px] text-[#b5bac1]">
                <span>🔊 Vol: {musicTrack.volume}%</span>
                <span>🎛️ Filter: {musicTrack.filterLabel}</span>
                <span>🎧 24/7: {musicTrack.twentyFourSeven ? 'ON' : 'OFF'}</span>
                <span>♾️ Autoplay: {musicTrack.autoplay ? 'ON' : 'OFF'}</span>
              </div>
            </div>
          )}

          {/* Sections */}
          {sections.length > 0 && (
            <div className="space-y-2.5 border-t border-[#3f4147] pt-2.5">
              {sections.map((sec, idx) => (
                <div key={idx} className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1 space-y-0.5">
                    {sec.heading && (
                      <p className="text-xs font-semibold text-white">{sec.heading}</p>
                    )}
                    <p className="whitespace-pre-line text-xs leading-relaxed text-[#dbdee1]">
                      {sec.body}
                    </p>
                  </div>
                  {sec.buttonLabel && (
                    <span className="shrink-0 rounded bg-[#4e5058] px-2.5 py-1 text-[11px] font-medium text-zinc-100">
                      {sec.buttonLabel}
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* Banner / Media Gallery */}
          {bannerSrc && (
            <div className="overflow-hidden rounded-lg border border-white/10 bg-[#1e1f22]">
              {bannerIsVideo ? (
                <video
                  src={bannerSrc}
                  controls
                  muted
                  loop
                  playsInline
                  className="max-h-56 w-full object-cover"
                />
              ) : (
                <img
                  src={bannerSrc}
                  alt="Card Media"
                  className="max-h-56 w-full object-cover"
                />
              )}
            </div>
          )}

          {/* Optional Select Menu Preview */}
          {selectPlaceholder && (
            <div className="flex items-center justify-between rounded-md border border-[#1e1f22] bg-[#1e1f22] px-3 py-2 text-xs text-[#b5bac1]">
              <span>{selectPlaceholder}</span>
              <ChevronDown className="h-4 w-4 text-[#949ba4]" />
            </div>
          )}

          {/* Action Buttons */}
          {buttons.length > 0 && (
            <div className="flex flex-wrap gap-2 pt-0.5">
              {buttons.map((btn, idx) => (
                <span
                  key={idx}
                  className={`inline-flex items-center rounded px-3 py-1.5 text-xs font-medium ${
                    BUTTON_CLASSES[btn.tone ?? 'secondary']
                  }`}
                >
                  {btn.label}
                </span>
              ))}
            </div>
          )}

          {/* Footer */}
          <div className="border-t border-[#3f4147] pt-2 text-[11px] text-[#949ba4]">
            {footerText || `${brandName} • Accent ${safeHex.toUpperCase()}`}
          </div>
        </div>
      </div>
    </div>
  );
}
