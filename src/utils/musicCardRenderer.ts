import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createCanvas, loadImage, type Canvas, type Image, type SKRSContext2D } from '@napi-rs/canvas';
import type gifencType from 'gifenc';

const require = createRequire(import.meta.url);
const { GIFEncoder, applyPalette, quantize } = require('gifenc') as typeof gifencType;
import { AUDIO_FILTERS, formatDurationSeconds } from '../services/musicSearch.js';
import { parseDbMediaUri } from '../services/mediaService.js';
import type { GuildMusicPlayer } from '../services/musicService.js';
import { TtlCache } from './cache.js';
import { resolvePersistentMediaPath } from './mediaHelper.js';
import { truncateText } from './validation.js';

export const CARD_WIDTH = 840;
export const CARD_HEIGHT = 350;
export const DEFAULT_CARD_ACCENT_HEX = '#8b5cf6';

export interface NowPlayingRenderInput {
  readonly title: string;
  readonly author: string;
  readonly requesterTag: string;
  readonly elapsedSeconds: number;
  readonly durationSeconds: number;
  readonly thumbnailUrl: string | null;
  readonly isPaused: boolean;
  readonly volumePercent: number;
  readonly filterKey: string;
  readonly loopMode: string;
  readonly autoplay: boolean;
  readonly is247: boolean;
  readonly backgroundUrl: string | null;
  readonly accentColor: string;
  readonly animated: boolean;
}

export interface RenderedCardAsset {
  readonly buffer: Buffer;
  readonly filename: 'nowplaying.gif' | 'nowplaying.png';
  readonly attachmentUrl: 'attachment://nowplaying.gif' | 'attachment://nowplaying.png';
  readonly accentHex: string;
}

const imageBufferCache = new TtlCache<string, Buffer>(180_000);
const renderedCardCache = new TtlCache<string, RenderedCardAsset>(10_000);

const FONT_STACK = '"Segoe UI", "Inter", "DejaVu Sans", system-ui, sans-serif';

interface RgbColor {
  r: number;
  g: number;
  b: number;
}

export function normalizeHexColor(raw: string | null | undefined, fallback = DEFAULT_CARD_ACCENT_HEX): string {
  const cleaned = (raw ?? '').trim().toLowerCase();
  if (cleaned === 'auto') return 'auto';
  const withHash = cleaned.startsWith('#') ? cleaned : `#${cleaned}`;
  return /^#[0-9a-f]{6}$/.test(withHash) ? withHash : fallback;
}

function hexToRgb(hex: string): RgbColor {
  const clean = hex.replace('#', '');
  const n = Number.parseInt(clean, 16);
  if (!Number.isFinite(n)) {
    return { r: 139, g: 92, b: 246 };
  }
  return {
    r: (n >> 16) & 255,
    g: (n >> 8) & 255,
    b: n & 255,
  };
}

function rgba(rgb: RgbColor, alpha: number): string {
  return `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${alpha})`;
}

function mixRgb(a: RgbColor, b: RgbColor, factor: number): RgbColor {
  const t = Math.max(0, Math.min(1, factor));
  return {
    r: Math.round(a.r + (b.r - a.r) * t),
    g: Math.round(a.g + (b.g - a.g) * t),
    b: Math.round(a.b + (b.b - a.b) * t),
  };
}

function rgbToHex(rgb: RgbColor): string {
  const toHex = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return `#${toHex(rgb.r)}${toHex(rgb.g)}${toHex(rgb.b)}`;
}

let dbMediaBinaryLoader: ((id: string) => Promise<Buffer | null>) | null = null;

export function setDbMediaBinaryLoader(
  loader: ((id: string) => Promise<Buffer | null>) | null,
): void {
  dbMediaBinaryLoader = loader;
}

async function fetchImageBuffer(source: string | null | undefined): Promise<Buffer | null> {
  if (!source) return null;
  const trimmed = source.trim();
  if (!trimmed) return null;

  const cached = imageBufferCache.get(trimmed);
  if (cached) return cached;

  try {
    if (trimmed.startsWith('dbmedia://') && dbMediaBinaryLoader) {
      const parsed = parseDbMediaUri(trimmed);
      if (parsed) {
        const buf = await dbMediaBinaryLoader(parsed.id);
        if (buf) {
          imageBufferCache.set(trimmed, buf);
          return buf;
        }
      }
      return null;
    }

    if (trimmed.startsWith('attachment://')) {
      const localPath = resolvePersistentMediaPath(trimmed);
      if (!localPath) return null;
      const buf = await readFile(localPath);
      imageBufferCache.set(trimmed, buf);
      return buf;
    }

    if (trimmed.startsWith('data:image/')) {
      const commaIdx = trimmed.indexOf(',');
      if (commaIdx === -1) return null;
      const buf = Buffer.from(trimmed.slice(commaIdx + 1), 'base64');
      imageBufferCache.set(trimmed, buf);
      return buf;
    }

    if (trimmed.startsWith('https://') || trimmed.startsWith('http://')) {
      const res = await fetch(trimmed, {
        headers: { 'User-Agent': 'SANU/2.0 (DiscordMusicCard)' },
        signal: AbortSignal.timeout(2_500),
      });
      if (!res.ok) return null;
      const arr = await res.arrayBuffer();
      const buf = Buffer.from(arr);
      if (buf.byteLength > 0 && buf.byteLength <= 15 * 1024 * 1024) {
        imageBufferCache.set(trimmed, buf);
        return buf;
      }
    }
  } catch {
    return null;
  }
  return null;
}

async function loadImageSafe(source: string | null | undefined): Promise<Image | null> {
  const buf = await fetchImageBuffer(source);
  if (!buf) return null;
  try {
    return await loadImage(buf);
  } catch {
    return null;
  }
}

function extractDominantColorFromImage(img: Image): string {
  const sampleSize = 18;
  const c = createCanvas(sampleSize, sampleSize);
  const ctx = c.getContext('2d');
  ctx.drawImage(img, 0, 0, sampleSize, sampleSize);
  const data = ctx.getImageData(0, 0, sampleSize, sampleSize).data;

  let bestScore = -1;
  let bestRgb: RgbColor = { r: 139, g: 92, b: 246 };

  for (let i = 0; i < data.length; i += 4) {
    const r = data[i]!;
    const g = data[i + 1]!;
    const b = data[i + 2]!;
    const a = data[i + 3]!;
    if (a < 120) continue;

    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const saturation = max === 0 ? 0 : (max - min) / max;
    const brightness = max / 255;
    if (brightness < 0.22 || brightness > 0.94) continue;

    const score = saturation * 2 + brightness * 0.6;
    if (score > bestScore) {
      bestScore = score;
      bestRgb = { r, g, b };
    }
  }

  return rgbToHex(mixRgb(bestRgb, { r: 190, g: 145, b: 255 }, 0.18));
}

function roundRectPath(
  ctx: SKRSContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function drawCoverImage(
  ctx: SKRSContext2D,
  img: Image,
  dx: number,
  dy: number,
  dw: number,
  dh: number,
  trimYtLetterbox = false,
): void {
  let baseSx = 0;
  let baseSy = 0;
  let baseSw = img.width;
  let baseSh = img.height;

  // Strip classic 4:3 YouTube hqdefault black letterbox bars before square cropping
  if (
    trimYtLetterbox &&
    img.width > 0 &&
    img.height > 0 &&
    Math.abs(img.width / img.height - 4 / 3) < 0.03
  ) {
    const trim = Math.round(img.height * 0.125);
    baseSy = trim;
    baseSh = img.height - trim * 2;
  }

  const imgRatio = baseSw / Math.max(1, baseSh);
  const targetRatio = dw / dh;
  let sx = baseSx;
  let sy = baseSy;
  let sw = baseSw;
  let sh = baseSh;

  if (imgRatio > targetRatio) {
    sw = baseSh * targetRatio;
    sx = baseSx + (baseSw - sw) / 2;
  } else {
    sh = baseSw / targetRatio;
    sy = baseSy + (baseSh - sh) / 2;
  }
  ctx.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh);
}

function wrapTextLines(
  ctx: SKRSContext2D,
  text: string,
  maxWidth: number,
  maxLines: number,
): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return ['Unknown Track'];

  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      if (current) {
        lines.push(current);
        if (lines.length >= maxLines) break;
        current = word;
      } else {
        // Long unbroken word: hard-truncate cleanly
        let cut = word;
        while (cut.length > 1 && ctx.measureText(`${cut}...`).width > maxWidth) {
          cut = cut.slice(0, -1);
        }
        lines.push(`${cut}...`);
        if (lines.length >= maxLines) {
          current = '';
          break;
        }
        current = '';
      }
    }
  }

  if (current && lines.length < maxLines) {
    lines.push(current);
  }

  if (lines.length === maxLines) {
    const lastIdx = maxLines - 1;
    let last = lines[lastIdx]!;
    if (words.join(' ').length > lines.join(' ').length) {
      while (last.length > 1 && ctx.measureText(`${last}...`).width > maxWidth) {
        last = last.slice(0, -1);
      }
      lines[lastIdx] = `${last.replace(/[.,;:\s]+$/, '')}...`;
    }
  }

  return lines;
}

function drawWaveformMiniIcon(ctx: SKRSContext2D, x: number, y: number, rgb: RgbColor): void {
  const heights = [8, 15, 11, 18, 12];
  const barW = 3;
  const gap = 2.5;
  ctx.save();
  ctx.fillStyle = rgbToHex(mixRgb(rgb, { r: 235, g: 225, b: 255 }, 0.35));
  ctx.shadowColor = rgba(rgb, 0.9);
  ctx.shadowBlur = 8;
  heights.forEach((h, i) => {
    const bx = x + i * (barW + gap);
    const by = y - h / 2;
    roundRectPath(ctx, bx, by, barW, h, 1.5);
    ctx.fill();
  });
  ctx.restore();
}

function drawUserIcon(ctx: SKRSContext2D, cx: number, cy: number, color: string): void {
  ctx.save();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(cx, cy - 3.5, 3.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(cx, cy + 5.5, 5.5, Math.PI, 0);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawHeadphonesIcon(ctx: SKRSContext2D, cx: number, cy: number, color: string): void {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 1.7;
  ctx.beginPath();
  ctx.arc(cx, cy + 1, 5.2, Math.PI, 0);
  ctx.stroke();
  roundRectPath(ctx, cx - 6.5, cy + 0.5, 2.5, 5, 1.2);
  ctx.fill();
  roundRectPath(ctx, cx + 4, cy + 0.5, 2.5, 5, 1.2);
  ctx.fill();
  ctx.restore();
}

function drawPillIcon(
  ctx: SKRSContext2D,
  kind: 'volume' | 'filter' | 'autoplay' | 'tfs',
  cx: number,
  cy: number,
  color: string,
): void {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 1.6;

  if (kind === 'volume') {
    ctx.beginPath();
    ctx.moveTo(cx - 5, cy - 2);
    ctx.lineTo(cx - 2.5, cy - 2);
    ctx.lineTo(cx + 1, cy - 5);
    ctx.lineTo(cx + 1, cy + 5);
    ctx.lineTo(cx - 2.5, cy + 2);
    ctx.lineTo(cx - 5, cy + 2);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.arc(cx + 1.5, cy, 4, -0.7, 0.7);
    ctx.stroke();
  } else if (kind === 'filter') {
    for (let i = -1; i <= 1; i += 1) {
      const lx = cx + i * 4;
      ctx.beginPath();
      ctx.moveTo(lx, cy - 5);
      ctx.lineTo(lx, cy + 5);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(lx, cy + (i === 0 ? -2 : 2), 1.8, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (kind === 'autoplay') {
    ctx.beginPath();
    ctx.arc(cx - 3, cy, 3, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx + 3, cy, 3, 0, Math.PI * 2);
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.arc(cx - 2.5, cy + 3, 2.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(cx + 3.5, cy + 2, 2.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(cx - 0.5, cy + 3);
    ctx.lineTo(cx - 0.5, cy - 4.5);
    ctx.lineTo(cx + 5.5, cy - 5.5);
    ctx.lineTo(cx + 5.5, cy + 2);
    ctx.stroke();
  }

  ctx.restore();
}

function createVinylDiscCanvas(
  size: number,
  accentRgb: RgbColor,
  albumImg: Image | null,
): Canvas {
  const disc = createCanvas(size, size);
  const ctx = disc.getContext('2d');
  const half = size / 2;
  const r = half - 4;

  // Base dark acrylic circle
  ctx.beginPath();
  ctx.arc(half, half, r, 0, Math.PI * 2);
  const baseGrad = ctx.createRadialGradient(half, half, 8, half, half, r);
  baseGrad.addColorStop(0, '#1e1c2b');
  baseGrad.addColorStop(0.65, '#0b0b12');
  baseGrad.addColorStop(1, '#181822');
  ctx.fillStyle = baseGrad;
  ctx.fill();

  // Conical metallic vinyl specular highlights (make rotation super visible!)
  ctx.save();
  ctx.beginPath();
  ctx.arc(half, half, r - 1, 0, Math.PI * 2);
  ctx.clip();

  const drawSpecularWedge = (startDeg: number, spanDeg: number, alpha: number) => {
    ctx.beginPath();
    ctx.moveTo(half, half);
    ctx.arc(
      half,
      half,
      r,
      (startDeg * Math.PI) / 180,
      ((startDeg + spanDeg) * Math.PI) / 180,
    );
    ctx.closePath();
    const g = ctx.createRadialGradient(half, half, r * 0.25, half, half, r);
    g.addColorStop(0, 'rgba(255,255,255,0)');
    g.addColorStop(0.55, `rgba(210,195,255,${alpha})`);
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fill();
  };

  drawSpecularWedge(-35, 36, 0.22);
  drawSpecularWedge(145, 36, 0.22);
  drawSpecularWedge(22, 18, 0.11);
  drawSpecularWedge(202, 18, 0.11);
  ctx.restore();

  // Micro-grooves + bright notch marker dots for crystal clear spin cue
  for (let gr = 28; gr < r - 4; gr += 4.2) {
    ctx.beginPath();
    ctx.arc(half, half, gr, 0, Math.PI * 2);
    ctx.strokeStyle = gr % 8 < 4 ? 'rgba(255,255,255,0.08)' : 'rgba(255,255,255,0.03)';
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  // Outer vinyl edge rim
  ctx.beginPath();
  ctx.arc(half, half, r - 0.5, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(255,255,255,0.22)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Center record label (album center or tinted glow gradient)
  const labelR = 26;
  ctx.save();
  ctx.beginPath();
  ctx.arc(half, half, labelR, 0, Math.PI * 2);
  ctx.clip();
  if (albumImg) {
    drawCoverImage(ctx, albumImg, half - labelR, half - labelR, labelR * 2, labelR * 2, true);
    ctx.fillStyle = rgba(accentRgb, 0.28);
    ctx.fillRect(half - labelR, half - labelR, labelR * 2, labelR * 2);
  } else {
    const lblGrad = ctx.createLinearGradient(half - labelR, half - labelR, half + labelR, half + labelR);
    lblGrad.addColorStop(0, rgbToHex(mixRgb(accentRgb, { r: 255, g: 255, b: 255 }, 0.2)));
    lblGrad.addColorStop(1, rgbToHex(mixRgb(accentRgb, { r: 20, g: 15, b: 40 }, 0.5)));
    ctx.fillStyle = lblGrad;
    ctx.fillRect(half - labelR, half - labelR, labelR * 2, labelR * 2);
  }
  ctx.restore();

  // Asymmetric label notch ring so spin rotation pops cleanly
  ctx.beginPath();
  ctx.arc(half, half, labelR, -0.4, 1.3);
  ctx.strokeStyle = 'rgba(255,255,255,0.65)';
  ctx.lineWidth = 2;
  ctx.stroke();

  // Center spindle hole
  ctx.beginPath();
  ctx.arc(half, half, 5.5, 0, Math.PI * 2);
  ctx.fillStyle = '#090910';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.35)';
  ctx.lineWidth = 1;
  ctx.stroke();

  return disc;
}

function paintEqualizerBars(
  ctx: SKRSContext2D,
  x: number,
  bottomY: number,
  accentRgb: RgbColor,
  brightRgb: RgbColor,
  phase: number,
  isPaused: boolean,
): void {
  const barCount = 18;
  const barW = 4.5;
  const gap = 3.5;

  const grad = ctx.createLinearGradient(x, bottomY - 34, x + barCount * (barW + gap), bottomY);
  grad.addColorStop(0, rgbToHex(accentRgb));
  grad.addColorStop(0.5, rgbToHex(brightRgb));
  grad.addColorStop(1, rgbToHex(accentRgb));

  ctx.save();
  ctx.fillStyle = grad;
  ctx.shadowColor = rgba(accentRgb, 0.75);
  ctx.shadowBlur = 9;

  for (let i = 0; i < barCount; i += 1) {
    const height = isPaused
      ? 5 + ((i * 3) % 5)
      : Math.round(
          7 +
            13 * (0.5 + 0.5 * Math.sin(phase * Math.PI * 2 + i * 0.72)) +
            9 * (0.5 + 0.5 * Math.cos(phase * Math.PI * 4 - i * 1.15)),
        );
    const bx = x + i * (barW + gap);
    const by = bottomY - height;
    roundRectPath(ctx, bx, by, barW, height, 2.2);
    ctx.fill();
  }
  ctx.restore();
}

export async function renderNowPlayingGraphic(
  input: NowPlayingRenderInput,
): Promise<RenderedCardAsset> {
  const elapsedBucket = Math.floor(input.elapsedSeconds / 3);
  const cacheKey = JSON.stringify([
    input.title,
    input.author,
    input.requesterTag,
    elapsedBucket,
    input.durationSeconds,
    input.thumbnailUrl,
    input.isPaused,
    input.volumePercent,
    input.filterKey,
    input.loopMode,
    input.autoplay,
    input.is247,
    input.backgroundUrl,
    input.accentColor,
    input.animated,
  ]);
  const cached = renderedCardCache.get(cacheKey);
  if (cached) {
    return cached;
  }

  const [bgImg, albumImg] = await Promise.all([
    loadImageSafe(input.backgroundUrl),
    loadImageSafe(input.thumbnailUrl),
  ]);

  const rawAccent = normalizeHexColor(input.accentColor);
  const resolvedHex =
    rawAccent === 'auto'
      ? albumImg
        ? extractDominantColorFromImage(albumImg)
        : DEFAULT_CARD_ACCENT_HEX
      : rawAccent;
  const accentRgb = hexToRgb(resolvedHex);
  const brightRgb = mixRgb(accentRgb, { r: 255, g: 245, b: 255 }, 0.42);
  const deepRgb = mixRgb(accentRgb, { r: 16, g: 10, b: 36 }, 0.72);

  // Build static background + frosted card + typography ONCE
  const baseCanvas = createCanvas(CARD_WIDTH, CARD_HEIGHT);
  const ctx = baseCanvas.getContext('2d');

  // 1. Outer ambient backdrop
  ctx.fillStyle = '#07060d';
  ctx.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT);

  if (bgImg) {
    ctx.save();
    ctx.filter = 'blur(4px)';
    drawCoverImage(ctx, bgImg, -10, -10, CARD_WIDTH + 20, CARD_HEIGHT + 20);
    ctx.restore();
    ctx.fillStyle = 'rgba(7, 6, 14, 0.42)';
    ctx.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT);
  } else {
    const outerGlow = ctx.createRadialGradient(CARD_WIDTH * 0.68, CARD_HEIGHT * 0.48, 25, CARD_WIDTH * 0.68, CARD_HEIGHT * 0.48, 520);
    outerGlow.addColorStop(0, rgba(accentRgb, 0.36));
    outerGlow.addColorStop(0.45, rgba(deepRgb, 0.48));
    outerGlow.addColorStop(1, '#07060d');
    ctx.fillStyle = outerGlow;
    ctx.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT);
  }

  // Outer card frame glow
  const cardX = 20;
  const cardY = 18;
  const cardW = CARD_WIDTH - 40;
  const cardH = CARD_HEIGHT - 36;
  const cardR = 24;

  // Frosted Glass interior fill
  ctx.save();
  roundRectPath(ctx, cardX, cardY, cardW, cardH, cardR);
  ctx.clip();

  if (bgImg) {
    ctx.save();
    ctx.filter = 'blur(22px)';
    drawCoverImage(ctx, bgImg, -20, -20, CARD_WIDTH + 40, CARD_HEIGHT + 40);
    ctx.restore();
    ctx.fillStyle = 'rgba(13, 11, 24, 0.56)';
    ctx.fillRect(cardX, cardY, cardW, cardH);
  } else {
    const panelGrad = ctx.createLinearGradient(cardX, cardY, cardX + cardW, cardY + cardH);
    panelGrad.addColorStop(0, 'rgba(26, 20, 48, 0.86)');
    panelGrad.addColorStop(0.6, 'rgba(17, 13, 33, 0.84)');
    panelGrad.addColorStop(1, 'rgba(12, 10, 22, 0.90)');
    ctx.fillStyle = panelGrad;
    ctx.fillRect(cardX, cardY, cardW, cardH);
  }

  // Soft internal ambient glow matching album/theme behind artwork
  const innerGlow = ctx.createRadialGradient(cardX + cardW - 150, cardY + 115, 10, cardX + cardW - 150, cardY + 115, 310);
  innerGlow.addColorStop(0, rgba(accentRgb, 0.34));
  innerGlow.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = innerGlow;
  ctx.fillRect(cardX, cardY, cardW, cardH);

  // Subtle top specular glass sheen
  const sheen = ctx.createLinearGradient(cardX, cardY, cardX, cardY + cardH);
  sheen.addColorStop(0, 'rgba(255, 255, 255, 0.11)');
  sheen.addColorStop(0.28, 'rgba(255, 255, 255, 0.02)');
  sheen.addColorStop(1, 'rgba(0, 0, 0, 0.24)');
  ctx.fillStyle = sheen;
  ctx.fillRect(cardX, cardY, cardW, cardH);
  ctx.restore();

  // Neon outer border highlight
  ctx.save();
  roundRectPath(ctx, cardX, cardY, cardW, cardH, cardR);
  const strokeGrad = ctx.createLinearGradient(cardX, cardY, cardX + cardW, cardY + cardH);
  strokeGrad.addColorStop(0, rgba(brightRgb, 0.72));
  strokeGrad.addColorStop(0.5, rgba(accentRgb, 0.35));
  strokeGrad.addColorStop(1, rgba(brightRgb, 0.65));
  ctx.shadowColor = rgba(accentRgb, 0.75);
  ctx.shadowBlur = 16;
  ctx.strokeStyle = strokeGrad;
  ctx.lineWidth = 1.8;
  ctx.stroke();
  ctx.restore();

  // 2. Left Header & Track Info
  const leftX = 52;
  const maxTextW = 475;

  drawWaveformMiniIcon(ctx, leftX, 53, accentRgb);
  ctx.font = `600 17px ${FONT_STACK}`;
  ctx.fillStyle = input.isPaused ? '#fbbf24' : '#e9e4ff';
  ctx.fillText(input.isPaused ? 'Paused' : 'Now Playing', leftX + 36, 59);

  // Track title (clean bold multi-line)
  ctx.font = `700 28px ${FONT_STACK}`;
  const titleLines = wrapTextLines(ctx, input.title || 'Unknown Track', maxTextW, 2);
  ctx.fillStyle = '#ffffff';
  const titleStartY = titleLines.length === 1 ? 102 : 95;
  titleLines.forEach((line, idx) => {
    ctx.fillText(line, leftX, titleStartY + idx * 33);
  });

  const metaStartY = titleLines.length === 1 ? 137 : 156;
  drawUserIcon(ctx, leftX + 8, metaStartY - 4, '#a59ec2');
  ctx.font = `500 15px ${FONT_STACK}`;
  ctx.fillStyle = '#a59ec2';
  const artistPrefix = 'Artist / Channel: ';
  ctx.fillText(artistPrefix, leftX + 24, metaStartY);
  const artistNameX = leftX + 24 + ctx.measureText(artistPrefix).width;
  ctx.fillStyle = '#ece9fa';
  ctx.fillText(truncateText(input.author || 'Unknown Artist', 36), artistNameX, metaStartY);

  const reqY = metaStartY + 28;
  drawHeadphonesIcon(ctx, leftX + 8, reqY - 5, '#a59ec2');
  ctx.fillStyle = '#a59ec2';
  const reqPrefix = 'Requested By: ';
  ctx.fillText(reqPrefix, leftX + 24, reqY);
  const chipX = leftX + 24 + ctx.measureText(reqPrefix).width + 2;
  const reqTag = truncateText(input.requesterTag || 'Member', 24);
  const chipW = Math.min(200, ctx.measureText(reqTag).width + 18);
  roundRectPath(ctx, chipX, reqY - 16, chipW, 22, 7);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.09)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = '#f3f0ff';
  ctx.fillText(reqTag, chipX + 9, reqY - 1);

  // 3. Progress Bar Row
  const barRowY = 232;
  const isLive = input.durationSeconds <= 0;
  const elapsedLabel = isLive
    ? 'LIVE'
    : formatDurationSeconds(input.elapsedSeconds, { allowZero: true });
  const totalLabel = isLive ? 'STREAM' : formatDurationSeconds(input.durationSeconds);

  ctx.font = `600 13.5px ${FONT_STACK}`;
  ctx.fillStyle = isLive ? '#f87171' : '#cbc5e2';
  ctx.fillText(elapsedLabel, leftX, barRowY + 4);
  const elapsedW = ctx.measureText(elapsedLabel).width;
  const totalW = ctx.measureText(totalLabel).width;

  const trackX = leftX + elapsedW + 14;
  const trackEndX = leftX + maxTextW - totalW - 14;
  const trackW = Math.max(120, trackEndX - trackX);
  const barY = barRowY - 3;

  ctx.fillStyle = isLive ? '#f87171' : '#cbc5e2';
  ctx.fillText(totalLabel, trackEndX + 14, barRowY + 4);

  roundRectPath(ctx, trackX, barY, trackW, 6, 3);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.15)';
  ctx.fill();

  const ratio = isLive
    ? 1
    : Math.max(0.02, Math.min(1, input.elapsedSeconds / Math.max(1, input.durationSeconds)));
  const fillW = Math.max(10, Math.round(trackW * ratio));

  ctx.save();
  const barGrad = ctx.createLinearGradient(trackX, barY, trackX + fillW, barY);
  barGrad.addColorStop(0, rgbToHex(accentRgb));
  barGrad.addColorStop(1, rgbToHex(brightRgb));
  ctx.fillStyle = barGrad;
  ctx.shadowColor = rgba(accentRgb, 0.9);
  ctx.shadowBlur = 10;
  roundRectPath(ctx, trackX, barY, fillW, 6, 3);
  ctx.fill();
  ctx.restore();

  // Glowing knob orb
  const knobX = Math.min(trackX + trackW, trackX + fillW);
  const knobY = barY + 3;
  ctx.save();
  ctx.beginPath();
  ctx.arc(knobX, knobY, 10, 0, Math.PI * 2);
  ctx.fillStyle = rgba(brightRgb, 0.32);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(knobX, knobY, 6, 0, Math.PI * 2);
  ctx.fillStyle = '#ffffff';
  ctx.shadowColor = rgbToHex(brightRgb);
  ctx.shadowBlur = 12;
  ctx.fill();
  ctx.restore();

  // 4. Bottom Frosted Feature Pills
  const filterMeta = (AUDIO_FILTERS as Record<string, { name: string }>)[input.filterKey] ?? AUDIO_FILTERS.clear;
  const shortFilter = filterMeta.name.replace(' (Off)', '');
  const pills: Array<{ kind: 'volume' | 'filter' | 'autoplay' | 'tfs'; text: string; active?: boolean }> = [
    { kind: 'volume', text: `${input.volumePercent}%`, active: true },
    { kind: 'filter', text: truncateText(shortFilter, 12), active: input.filterKey !== 'clear' },
    { kind: 'autoplay', text: `Autoplay: ${input.autoplay ? 'On' : 'Off'}`, active: input.autoplay },
    { kind: 'tfs', text: `24/7: ${input.is247 ? 'On' : 'Off'}`, active: input.is247 },
  ];

  let pillCursorX = leftX;
  const pillY = 266;
  const pillH = 34;
  ctx.font = `600 13px ${FONT_STACK}`;

  for (const pill of pills) {
    const tw = ctx.measureText(pill.text).width;
    const pw = Math.round(tw + 42);
    roundRectPath(ctx, pillCursorX, pillY, pw, pillH, 17);
    ctx.fillStyle = pill.active ? rgba(accentRgb, 0.22) : 'rgba(255, 255, 255, 0.07)';
    ctx.fill();
    ctx.strokeStyle = pill.active ? rgba(brightRgb, 0.55) : 'rgba(255, 255, 255, 0.14)';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    drawPillIcon(
      ctx,
      pill.kind,
      pillCursorX + 18,
      pillY + pillH / 2,
      pill.active ? rgbToHex(brightRgb) : '#c9c2df',
    );
    ctx.fillStyle = '#f2effe';
    ctx.fillText(pill.text, pillCursorX + 31, pillY + 21.5);
    pillCursorX += pw + 10;
  }

  // 5. Right Showcase Setup: Vinyl + Cover Art
  const vinylSize = 152;
  const discCanvas = createVinylDiscCanvas(vinylSize, accentRgb, albumImg);
  const discCenterX = 710;
  const discCenterY = 128;

  const coverX = 552;
  const coverY = 54;
  const coverSize = 148;

  const paintDynamicOverlay = (
    targetCtx: SKRSContext2D,
    angleRad: number,
    phase: number,
  ): void => {
    // Rotating vinyl disc peeking out on the right side
    targetCtx.save();
    targetCtx.translate(discCenterX, discCenterY);
    targetCtx.rotate(angleRad);
    targetCtx.drawImage(discCanvas, -vinylSize / 2, -vinylSize / 2);
    targetCtx.restore();

    // Album art sleeve cast over the left portion of the vinyl disc
    targetCtx.save();
    targetCtx.shadowColor = 'rgba(0, 0, 0, 0.68)';
    targetCtx.shadowBlur = 20;
    targetCtx.shadowOffsetX = -4;
    targetCtx.shadowOffsetY = 6;
    roundRectPath(targetCtx, coverX, coverY, coverSize, coverSize, 16);
    targetCtx.fillStyle = '#151226';
    targetCtx.fill();
    targetCtx.restore();

    targetCtx.save();
    roundRectPath(targetCtx, coverX, coverY, coverSize, coverSize, 16);
    targetCtx.clip();
    if (albumImg) {
      drawCoverImage(targetCtx, albumImg, coverX, coverY, coverSize, coverSize, true);
    } else {
      const phGrad = targetCtx.createLinearGradient(coverX, coverY, coverX + coverSize, coverY + coverSize);
      phGrad.addColorStop(0, rgbToHex(accentRgb));
      phGrad.addColorStop(1, '#120f24');
      targetCtx.fillStyle = phGrad;
      targetCtx.fillRect(coverX, coverY, coverSize, coverSize);
    }
    targetCtx.restore();

    // Crisp rim on album cover
    targetCtx.save();
    roundRectPath(targetCtx, coverX, coverY, coverSize, coverSize, 16);
    targetCtx.strokeStyle = 'rgba(255, 255, 255, 0.24)';
    targetCtx.lineWidth = 1.5;
    targetCtx.stroke();
    targetCtx.restore();

    // Mini equalizer bars underneath cover/disc
    paintEqualizerBars(targetCtx, 586, 294, accentRgb, brightRgb, phase, input.isPaused);
  };

  // Static PNG when paused OR when guild disables animations
  if (!input.animated || input.isPaused) {
    const outCanvas = createCanvas(CARD_WIDTH, CARD_HEIGHT);
    const outCtx = outCanvas.getContext('2d');
    outCtx.drawImage(baseCanvas, 0, 0);
    paintDynamicOverlay(outCtx, 0.28, 0.15);
    const buffer = outCanvas.toBuffer('image/png');
    const result: RenderedCardAsset = {
      buffer,
      filename: 'nowplaying.png',
      attachmentUrl: 'attachment://nowplaying.png',
      accentHex: resolvedHex,
    };
    renderedCardCache.set(cacheKey, result);
    return result;
  }

  // Animated Spinning Vinyl GIF (16 frames, seamless 360deg rotation)
  const frameCount = 16;
  const delayMs = 75;
  const gif = GIFEncoder();
  const frameCanvas = createCanvas(CARD_WIDTH, CARD_HEIGHT);
  const frameCtx = frameCanvas.getContext('2d');

  let sharedPalette: number[][] | null = null;

  for (let f = 0; f < frameCount; f += 1) {
    const progress = f / frameCount;
    const angle = progress * Math.PI * 2;
    frameCtx.clearRect(0, 0, CARD_WIDTH, CARD_HEIGHT);
    frameCtx.drawImage(baseCanvas, 0, 0);
    paintDynamicOverlay(frameCtx, angle, progress);

    const imgData = frameCtx.getImageData(0, 0, CARD_WIDTH, CARD_HEIGHT);
    if (!sharedPalette) {
      sharedPalette = quantize(imgData.data, 256, { format: 'rgb565' });
    }
    const indexed = applyPalette(imgData.data, sharedPalette, 'rgb565');
    gif.writeFrame(indexed, CARD_WIDTH, CARD_HEIGHT, {
      palette: f === 0 ? sharedPalette : undefined,
      delay: delayMs,
      repeat: 0,
    });
  }

  gif.finish();
  const buffer = Buffer.from(gif.bytesView());
  const result: RenderedCardAsset = {
    buffer,
    filename: 'nowplaying.gif',
    attachmentUrl: 'attachment://nowplaying.gif',
    accentHex: resolvedHex,
  };
  renderedCardCache.set(cacheKey, result);
  return result;
}

export async function renderPlayerNowPlayingCard(
  player: GuildMusicPlayer,
): Promise<RenderedCardAsset | null> {
  const track = player.current;
  if (!track) return null;

  return renderNowPlayingGraphic({
    title: track.title,
    author: track.author,
    requesterTag: track.requesterTag,
    elapsedSeconds: track.getElapsed(),
    durationSeconds: track.duration,
    thumbnailUrl: track.thumbnail,
    isPaused: player.isPaused,
    volumePercent: player.volumePercent,
    filterKey: player.currentFilter,
    loopMode: player.loopMode,
    autoplay: player.autoplay,
    is247: player.is247,
    backgroundUrl: player.cardBackgroundUrl,
    accentColor: player.cardAccentColor,
    animated: player.cardStyle === 'canvas_gif' || player.cardAnimated,
  });
}

export function clearRenderedCardCache(): void {
  renderedCardCache.clear();
  imageBufferCache.clear();
}
