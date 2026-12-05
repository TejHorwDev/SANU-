export function intToHexColor(val: number | null | undefined, fallback = '#ef4444'): string {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
  const clamped = Math.max(0, Math.min(0xffffff, Math.floor(val)));
  return `#${clamped.toString(16).padStart(6, '0')}`;
}

export function hexToIntColor(hex: string | null | undefined, fallback = 0xef4444): number {
  if (!hex) return fallback;
  const clean = hex.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return fallback;
  return Number.parseInt(clean, 16);
}

export function resolveWebMediaSrc(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith('dbmedia://')) {
    const rest = trimmed.slice('dbmedia://'.length);
    const id = rest.split('/')[0];
    return id ? `/api/media/${id}` : null;
  }
  if (trimmed.startsWith('https://') || trimmed.startsWith('http://') || trimmed.startsWith('/api/')) {
    return trimmed;
  }
  return null;
}

export function isVideoSource(url: string | null | undefined, mimeType?: string): boolean {
  if (mimeType?.startsWith('video/')) return true;
  if (!url) return false;
  const lower = url.toLowerCase().split('?')[0] ?? '';
  return lower.endsWith('.mp4') || lower.endsWith('.mov') || lower.endsWith('.webm');
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function toSlugClient(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

export const ACCENT_SWATCHES = [
  { name: 'INDRA Red', hex: '#ef4444' },
  { name: 'Violet', hex: '#8b5cf6' },
  { name: 'Discord Blurple', hex: '#5865f2' },
  { name: 'Emerald', hex: '#22c55e' },
  { name: 'Sky Blue', hex: '#38bdf8' },
  { name: 'Amber Gold', hex: '#f59e0b' },
  { name: 'Rose', hex: '#f43f5e' },
  { name: 'Slate', hex: '#71717a' },
] as const;

export const MUSIC_FILTER_CHOICES = [
  { value: 'clear', label: 'Normal (Off)', desc: 'Original studio audio' },
  { value: 'bassboost', label: 'Bass Boost', desc: '+12dB low-end enhancement' },
  { value: 'bassboost_high', label: 'Extreme Bass', desc: '+20dB heavy bass' },
  { value: 'nightcore', label: 'Nightcore', desc: 'High pitch & accelerated tempo' },
  { value: 'vaporwave', label: 'Vaporwave', desc: 'Slowed dreamy reverb' },
  { value: '8d', label: '8D Audio', desc: '360-degree binaural panning' },
  { value: 'karaoke', label: 'Karaoke', desc: 'Center vocal suppression' },
  { value: 'echo', label: 'Echo & Reverb', desc: 'Concert hall acoustic' },
  { value: 'surround', label: 'Surround 3D', desc: 'Multi-channel surround field' },
  { value: 'tremolo', label: 'Tremolo', desc: 'Rhythmic volume modulation' },
  { value: 'pop', label: 'Pop Booster', desc: 'Crisp vocal presence' },
  { value: 'soft', label: 'Soft / Lo-Fi', desc: 'Warm low-pass filter' },
  { value: 'treble', label: 'Treble Boost', desc: 'Bright high clarity' },
  { value: 'earrape', label: 'Earrape', desc: 'Extreme overload' },
] as const;

export const PRODUCT_STATUS_OPTIONS = [
  { value: 'available', label: 'Available', dot: '🟢', colorClass: 'text-emerald-400 bg-emerald-500/10 border-emerald-500/20' },
  { value: 'updating', label: 'Updating', dot: '🟡', colorClass: 'text-amber-400 bg-amber-500/10 border-amber-500/20' },
  { value: 'out_of_stock', label: 'Out of Stock', dot: '🔴', colorClass: 'text-rose-400 bg-rose-500/10 border-rose-500/20' },
  { value: 'discontinued', label: 'Discontinued', dot: '⚫', colorClass: 'text-zinc-400 bg-zinc-500/10 border-zinc-500/20' },
] as const;

export type ProductButtonTone = 'success' | 'primary' | 'secondary' | 'danger';
export type ProductLinkMode = 'auto_requirements' | 'channel' | 'url' | 'hidden';

export interface ProductButtonConfigClient {
  showPrimary: boolean;
  primaryLabel: string;
  primaryEmoji: string;
  primaryStyle: ProductButtonTone;
  showAsk: boolean;
  askLabel: string;
  askEmoji: string;
  askStyle: ProductButtonTone;
  linkMode: ProductLinkMode;
  linkLabel: string;
  linkEmoji: string;
  linkTarget: string;
}

export function normalizeButtonConfigClient(raw: unknown): ProductButtonConfigClient {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const tone = (v: unknown, fb: ProductButtonTone): ProductButtonTone =>
    v === 'success' || v === 'primary' || v === 'secondary' || v === 'danger' ? v : fb;
  const lm = (v: unknown): ProductLinkMode =>
    v === 'channel' || v === 'url' || v === 'hidden' ? v : 'auto_requirements';

  return {
    showPrimary: obj.showPrimary !== false,
    primaryLabel: typeof obj.primaryLabel === 'string' ? obj.primaryLabel : '',
    primaryEmoji: typeof obj.primaryEmoji === 'string' ? obj.primaryEmoji : '',
    primaryStyle: tone(obj.primaryStyle, 'success'),
    showAsk: obj.showAsk !== false,
    askLabel: typeof obj.askLabel === 'string' ? obj.askLabel : '',
    askEmoji: typeof obj.askEmoji === 'string' ? obj.askEmoji : '',
    askStyle: tone(obj.askStyle, 'primary'),
    linkMode: lm(obj.linkMode),
    linkLabel: typeof obj.linkLabel === 'string' ? obj.linkLabel : '',
    linkEmoji: typeof obj.linkEmoji === 'string' ? obj.linkEmoji : '',
    linkTarget: typeof obj.linkTarget === 'string' ? obj.linkTarget : '',
  };
}

export function isVisualMediaAsset(asset: { mimeType: string; tag?: string }): boolean {
  if (asset.tag === 'package') return false;
  return asset.mimeType.startsWith('image/') || asset.mimeType.startsWith('video/');
}

export function isFreePlanPrice(price: string | null | undefined): boolean {
  const p = String(price ?? '').trim().toLowerCase();
  return p === 'free' || p === '$0' || p === '0' || p === '₹0' || p === 'free!';
}

export function inferDurationFromPlanLabel(label: string | null | undefined): string {
  const lower = String(label ?? '').toLowerCase();
  if (!lower) return '30d';
  if (lower.includes('life') || lower.includes('perm') || lower.includes('free')) return 'lifetime';
  const dayMatch = lower.match(/(\d+)\s*d(ay|ays)?/);
  if (dayMatch) return `${dayMatch[1]}d`;
  const weekMatch = lower.match(/(\d+)\s*w(eek|k|eeks)?/);
  if (weekMatch) return `${Number(weekMatch[1]) * 7}d`;
  const monthMatch = lower.match(/(\d+)\s*m(o|onth|onths)?/);
  if (monthMatch) return `${monthMatch[1]}m`;
  const yearMatch = lower.match(/(\d+)\s*y(r|ear|ears)?/);
  if (yearMatch) return `${yearMatch[1]}y`;
  return '30d';
}

export const PANEL_DEFAULTS = {
  welcome: {
    title: 'WELCOME TO THE SERVER',
    subtitle:
      'Welcome aboard! Explore our product showcase, setup guides, and support desk anytime using the links below.',
    bannerUrl: null as string | null,
    pingUser: true,
  },
  rules: {
    title: 'SERVER RULES & GUIDELINES',
    subtitle: 'Read carefully before participating in the community',
    rulesText:
      '1. Be respectful to everyone.\n2. No spam, no advertising, and no DM advertising.\n3. Keep conversations in the right channels.',
    thumbnailUrl: null as string | null,
    bannerUrl: null as string | null,
  },
  links: {
    title: 'INDRA OFFICIAL DIRECTORY',
    description:
      'Welcome to our official directory! Use only the verified links below to access our website, docs, and portals.',
    pingMembers: true,
    thumbnailUrl: null as string | null,
    bannerUrl: null as string | null,
    items: [] as Array<{ id: string; label: string; url: string; description?: string; emoji?: string }>,
  },
  ticket: {
    title: 'SUPPORT & PURCHASE DESK',
    description:
      'Need to buy a product, ask technical questions, or request a custom bot/panel? Pick a category below to open a private 1-on-1 channel with our team.',
    footerText: 'INDRA BOT SYSTEM • Private Encrypted Support Channels',
    thumbnailUrl: null as string | null,
    bannerUrl: null as string | null,
  },
  review: {
    title: 'LEAVE A CLIENT REVIEW',
    description:
      'Enjoying our products or support? Click Leave a Review below, pick what you purchased, choose 1–5 stars, and share your feedback!',
    footerText: 'INDRA BOT SYSTEM • Submitted reviews appear live in Client Reviews',
    thumbnailUrl: null as string | null,
    bannerUrl: null as string | null,
  },
};
