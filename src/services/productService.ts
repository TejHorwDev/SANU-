import { and, asc, eq } from 'drizzle-orm';
import type { BotDatabase } from '../db/client.js';
import { products, type ProductPlanItem } from '../db/schema.js';
import { TtlCache } from '../utils/cache.js';
import { INDRA_COLORS } from '../utils/cardBuilder.js';
import { toSlug, truncateText } from '../utils/validation.js';

export type ProductRow = typeof products.$inferSelect;

export type ProductStatus = 'available' | 'updating' | 'out_of_stock' | 'discontinued';

export const PRODUCT_STATUS_CHOICES = [
  { name: '🟢 Available', value: 'available' },
  { name: '🟡 Updating', value: 'updating' },
  { name: '🔴 Out of Stock', value: 'out_of_stock' },
  { name: '⚫ Discontinued', value: 'discontinued' },
] as const;

export interface DefaultProductTemplate {
  readonly slug: string;
  readonly shopSlot: string;
  readonly title: string;
  readonly category: string;
  readonly license: string;
  readonly status: ProductStatus;
  readonly promoText?: string;
  readonly delivery: string;
  readonly plans: readonly ProductPlanItem[];
  readonly features: readonly string[];
  readonly included: string;
  readonly requirements: string;
  readonly refundPolicy: string;
  readonly accentColor: number;
}

export const DEFAULT_PRODUCT_TEMPLATES: readonly DefaultProductTemplate[] = [
  {
    slug: 'external-max',
    shopSlot: 'external-max',
    title: 'INDRA EXTERNAL MAX',
    category: 'EXTERNAL PANEL',
    license: 'Hardware-Locked Key',
    status: 'available',
    promoText: 'Most Popular • Full Windows 10 & 11 Support',
    delivery: 'Instant / Within 30 mins in Ticket',
    accentColor: INDRA_COLORS.RED,
    plans: [
      { label: '7 Days Access', price: '$12' },
      { label: '30 Days Access', price: '$25' },
      { label: 'Lifetime License', price: '$55' },
    ],
    features: [
      'Clean external overlay with zero game file modification',
      'Precision aim & visual customization profiles',
      'Stream-safe capture bypass & hotkey toggle',
      'Automatic config cloud save & regular OB updates',
    ],
    included: 'Loader Key, Setup Guide Access, Client Role (@</> CLIENTS), Priority Ticket Support',
    requirements: 'Windows 10/11 (64-bit) + C++ All-in-One Runtimes (see #REQUIREMENTS)',
    refundPolicy: 'All digital keys are final once activated; full help guaranteed during setup.',
  },
  {
    slug: 'internal-max',
    shopSlot: 'internal-max',
    title: 'INDRA INTERNAL MAX',
    category: 'INTERNAL SUITE',
    license: 'Single-PC Key',
    status: 'available',
    promoText: 'Ultra Low Latency Injection',
    delivery: 'Within 1 hour via Private Ticket',
    accentColor: INDRA_COLORS.RED,
    plans: [
      { label: '7 Days Access', price: '$15' },
      { label: '30 Days Access', price: '$32' },
      { label: 'Lifetime License', price: '$65' },
    ],
    features: [
      'Native high-FPS rendering with minimal CPU overhead',
      'Advanced custom preset profiles per mode',
      'Quick injector launch & automatic runtime check',
      'Dedicated troubleshooting & update channel access',
    ],
    included: 'Internal Key, Step-by-Step Emulator Setup, Client Support Voice Priority',
    requirements: 'Supported Emulator Build + .NET 8 Runtime (see #EMULATOR & #REQUIREMENTS)',
    refundPolicy: 'Replacements issued for technical incompatibility verified by Staff before activation.',
  },
  {
    slug: 'streamer-max',
    shopSlot: 'streamer-max',
    title: 'INDRA STREAMER MAX',
    category: 'CREATOR EDITION',
    license: 'Creator Hardware Key',
    status: 'available',
    promoText: 'OBS & Discord Screen-Share Invisible',
    delivery: 'Within 1 hour via Private Ticket',
    accentColor: INDRA_COLORS.GOLD,
    plans: [
      { label: '30 Days Creator Pass', price: '$35' },
      { label: 'Lifetime Creator Pass', price: '$75' },
    ],
    features: [
      'True OBS Studio / Streamlabs / Discord screen-share proof overlay',
      'Custom panic hide key + silent profile switching',
      'Fine-tuned smooth visual clarity optimized for livestreams',
      '1-on-1 private staff calibration inside ticket if requested',
    ],
    included: 'Creator Key, Streamer OBS Preset Tips, @</> CLIENTS Role',
    requirements: 'OBS Studio 29+ or Discord Desktop, Windows 10/11',
    refundPolicy: 'Verified setup check performed live in ticket before key finalization.',
  },
  {
    slug: 'fps-booster',
    shopSlot: 'fps-booster',
    title: 'INDRA FPS BOOSTER PRO',
    category: 'OPTIMIZATION TOOL',
    license: 'Permanent Tool License',
    status: 'available',
    promoText: '1-Click Windows & Emulator Optimization',
    delivery: 'Instant Digital Package in Ticket',
    accentColor: INDRA_COLORS.CYAN,
    plans: [
      { label: 'Standard Optimization Pack', price: '$10' },
      { label: 'Pro + Custom PC Tune Session', price: '$22' },
    ],
    features: [
      'Safe registry, power plan & timer resolution latency optimization',
      'Network TCP/UDP packet stability & DNS latency tuning',
      'Bloatware & background telemetry cleanup with system restore point',
      'Dedicated emulator & Free Fire frame-pacing presets',
    ],
    included: 'Optimization Utility, Restore Backup Script, Full Setup Walkthrough',
    requirements: 'Windows 10 or Windows 11 with Administrator permissions',
    refundPolicy: 'Restore point always created before applying tweaks.',
  },
  {
    slug: 'projects',
    shopSlot: 'projects',
    title: 'CUSTOM BOT & SOFTWARE PROJECTS',
    category: 'DEVELOPMENT',
    license: 'Private Custom Source / Build',
    status: 'available',
    promoText: 'Custom Discord Bots, Panels & Web Dashboards',
    delivery: 'Milestone-Based Quote & Delivery',
    accentColor: INDRA_COLORS.BLURPLE,
    plans: [
      { label: 'Starter Discord Bot / Script', price: '$25+' },
      { label: 'Full Bot + Database + Web Panel', price: '$60+' },
      { label: 'Enterprise Custom Request', price: 'Custom Quote' },
    ],
    features: [
      'Custom TypeScript / Node.js Discord Bots (Components V2 + Postgres)',
      'Custom Desktop Tools, Panels, UI Overlays & Auth Systems',
      'Clean web dashboards tailored to your brand theme',
      'Post-delivery support, hosting setup & bug-fix warranty',
    ],
    included: 'Full Working Build, Deployment Setup Help, Documentation',
    requirements: 'Clear feature checklist inside your private project ticket',
    refundPolicy: 'Milestone approval before final handover.',
  },
];

/**
 * Format ProductPlanItem array into editable lines: `Label | Price`.
 */
export function formatPlansText(plans: readonly ProductPlanItem[]): string {
  return plans.map((p) => `${p.label} | ${p.price}`).join('\n');
}

/**
 * Parse lines or `;`-separated entries like `7 Days | $12` into ProductPlanItem entries.
 */
export function parsePlansText(rawText: string): ProductPlanItem[] {
  const lines = rawText
    .replace(/\r\n/g, '\n')
    .split(/\n|\s*;\s*/)
    .map((line) => line.trim())
    .filter(Boolean);

  const items: ProductPlanItem[] = [];
  for (const line of lines.slice(0, 12)) {
    const splitMatch = line.match(/^(.+?)\s*(?:\||—|–|:|=|-)\s*(.+)$/);
    if (splitMatch) {
      const label = truncateText(splitMatch[1]!.trim(), 80);
      const price = truncateText(splitMatch[2]!.trim(), 40);
      if (label && price) {
        items.push({ label, price });
      }
    } else if (line) {
      items.push({ label: truncateText(line, 80), price: 'Contact Staff' });
    }
  }
  return items;
}

export function formatFeaturesText(features: readonly string[]): string {
  return features.join('\n');
}

export function parseFeaturesText(rawText: string): string[] {
  return rawText
    .replace(/\r\n/g, '\n')
    .split(/\n|\s*;\s*/)
    .map((line) => line.replace(/^[\s•\-*]+/, '').trim())
    .filter(Boolean)
    .slice(0, 20)
    .map((line) => truncateText(line, 200));
}

export class ProductService {
  private readonly cache = new TtlCache<string, ProductRow>(30_000);

  constructor(private readonly db: BotDatabase) {}

  clearCache(): void {
    this.cache.clear();
  }

  private cacheKey(guildId: string, slug: string): string {
    return `${guildId}:${slug}`;
  }

  async getProduct(guildId: string, rawSlug: string): Promise<ProductRow | null> {
    const slug = toSlug(rawSlug);
    if (!slug) {
      return null;
    }

    const key = this.cacheKey(guildId, slug);
    const cached = this.cache.get(key);
    if (cached) {
      return cached;
    }

    const rows = await this.db
      .select()
      .from(products)
      .where(and(eq(products.guildId, guildId), eq(products.slug, slug)))
      .limit(1);

    const row = rows[0] ?? null;
    if (row) {
      this.cache.set(key, row);
    }
    return row;
  }

  async listProducts(guildId: string): Promise<ProductRow[]> {
    return this.db
      .select()
      .from(products)
      .where(eq(products.guildId, guildId))
      .orderBy(asc(products.id));
  }

  async upsertProduct(
    guildId: string,
    input: {
      slug: string;
      title: string;
      category?: string;
      license?: string;
      status?: ProductStatus;
      promoText?: string | null;
      plans?: ProductPlanItem[];
      delivery?: string;
      features?: string[];
      included?: string | null;
      requirements?: string | null;
      refundPolicy?: string | null;
      thumbnailUrl?: string | null;
      bannerUrl?: string | null;
      accentColor?: number;
      footerText?: string;
      channelId?: string | null;
      messageId?: string | null;
    },
  ): Promise<ProductRow> {
    const slug = toSlug(input.slug);
    if (!slug) {
      throw new Error('Product slug must contain alphanumeric characters.');
    }

    const existing = await this.getProduct(guildId, slug);
    const now = new Date();

    const [row] = await this.db
      .insert(products)
      .values({
        guildId,
        slug,
        title: input.title,
        category: input.category ?? existing?.category ?? 'GENERAL',
        license: input.license ?? existing?.license ?? 'STANDARD',
        status: input.status ?? existing?.status ?? 'available',
        promoText: input.promoText !== undefined ? input.promoText : (existing?.promoText ?? null),
        plansJson: input.plans ?? existing?.plansJson ?? [],
        delivery: input.delivery ?? existing?.delivery ?? 'Within 1 hour',
        featuresJson: input.features ?? existing?.featuresJson ?? [],
        included: input.included !== undefined ? input.included : (existing?.included ?? null),
        requirements:
          input.requirements !== undefined ? input.requirements : (existing?.requirements ?? null),
        refundPolicy:
          input.refundPolicy !== undefined ? input.refundPolicy : (existing?.refundPolicy ?? null),
        thumbnailUrl:
          input.thumbnailUrl !== undefined ? input.thumbnailUrl : (existing?.thumbnailUrl ?? null),
        bannerUrl: input.bannerUrl !== undefined ? input.bannerUrl : (existing?.bannerUrl ?? null),
        accentColor: input.accentColor ?? existing?.accentColor ?? INDRA_COLORS.RED,
        footerText: input.footerText ?? existing?.footerText ?? 'INDRA BOT SYSTEM',
        channelId: input.channelId !== undefined ? input.channelId : (existing?.channelId ?? null),
        messageId: input.messageId !== undefined ? input.messageId : (existing?.messageId ?? null),
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [products.guildId, products.slug],
        set: {
          title: input.title,
          category: input.category ?? existing?.category ?? 'GENERAL',
          license: input.license ?? existing?.license ?? 'STANDARD',
          status: input.status ?? existing?.status ?? 'available',
          promoText: input.promoText !== undefined ? input.promoText : (existing?.promoText ?? null),
          plansJson: input.plans ?? existing?.plansJson ?? [],
          delivery: input.delivery ?? existing?.delivery ?? 'Within 1 hour',
          featuresJson: input.features ?? existing?.featuresJson ?? [],
          included: input.included !== undefined ? input.included : (existing?.included ?? null),
          requirements:
            input.requirements !== undefined ? input.requirements : (existing?.requirements ?? null),
          refundPolicy:
            input.refundPolicy !== undefined ? input.refundPolicy : (existing?.refundPolicy ?? null),
          thumbnailUrl:
            input.thumbnailUrl !== undefined ? input.thumbnailUrl : (existing?.thumbnailUrl ?? null),
          bannerUrl: input.bannerUrl !== undefined ? input.bannerUrl : (existing?.bannerUrl ?? null),
          accentColor: input.accentColor ?? existing?.accentColor ?? INDRA_COLORS.RED,
          footerText: input.footerText ?? existing?.footerText ?? 'INDRA BOT SYSTEM',
          channelId: input.channelId !== undefined ? input.channelId : (existing?.channelId ?? null),
          messageId: input.messageId !== undefined ? input.messageId : (existing?.messageId ?? null),
          updatedAt: now,
        },
      })
      .returning();

    this.cache.set(this.cacheKey(guildId, slug), row!);
    return row!;
  }

  async setStatus(
    guildId: string,
    rawSlug: string,
    status: ProductStatus,
    promoText?: string | null,
  ): Promise<ProductRow> {
    const slug = toSlug(rawSlug);
    const existing = await this.getProduct(guildId, slug);
    if (!existing) {
      throw new Error(`Product "${slug}" was not found.`);
    }

    return this.upsertProduct(guildId, {
      slug,
      title: existing.title,
      status,
      ...(promoText !== undefined ? { promoText } : {}),
    });
  }

  async updateMessageRef(
    guildId: string,
    rawSlug: string,
    channelId: string,
    messageId: string,
  ): Promise<ProductRow> {
    const slug = toSlug(rawSlug);
    const now = new Date();
    const [row] = await this.db
      .update(products)
      .set({ channelId, messageId, updatedAt: now })
      .where(and(eq(products.guildId, guildId), eq(products.slug, slug)))
      .returning();

    if (!row) {
      throw new Error(`Product "${slug}" does not exist.`);
    }

    this.cache.set(this.cacheKey(guildId, slug), row);
    return row;
  }

  async deleteProduct(guildId: string, rawSlug: string): Promise<ProductRow | null> {
    const slug = toSlug(rawSlug);
    if (!slug) {
      return null;
    }

    const existing = await this.getProduct(guildId, slug);
    if (!existing) {
      return null;
    }

    await this.db
      .delete(products)
      .where(and(eq(products.guildId, guildId), eq(products.slug, slug)));
    this.cache.delete(this.cacheKey(guildId, slug));
    return existing;
  }

  async seedDefaultProducts(guildId: string): Promise<ProductRow[]> {
    const results: ProductRow[] = [];
    for (const template of DEFAULT_PRODUCT_TEMPLATES) {
      const existing = await this.getProduct(guildId, template.slug);
      if (existing) {
        results.push(existing);
        continue;
      }

      const created = await this.upsertProduct(guildId, {
        slug: template.slug,
        title: template.title,
        category: template.category,
        license: template.license,
        status: template.status,
        promoText: template.promoText ?? null,
        delivery: template.delivery,
        plans: [...template.plans],
        features: [...template.features],
        included: template.included,
        requirements: template.requirements,
        refundPolicy: template.refundPolicy,
        accentColor: template.accentColor,
      });
      results.push(created);
    }
    return results;
  }

  async getAutocompleteChoices(
    guildId: string,
    query: string,
    includeGeneral = false,
  ): Promise<Array<{ name: string; value: string }>> {
    const items = await this.listProducts(guildId);
    const known = new Map<string, string>();
    if (includeGeneral) {
      known.set('general', 'general (Overall Store & Support)');
    }
    for (const t of DEFAULT_PRODUCT_TEMPLATES) {
      known.set(t.slug, `${t.slug} (${t.title})`);
    }
    for (const p of items) {
      known.set(p.slug, `${p.slug} (${p.title})`);
    }

    const q = query.toLowerCase();
    return Array.from(known.entries())
      .filter(([slug, label]) => slug.includes(q) || label.toLowerCase().includes(q))
      .slice(0, 25)
      .map(([slug, label]) => ({ name: label.slice(0, 100), value: slug }));
  }
}
