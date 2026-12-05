import { and, eq } from 'drizzle-orm';
import type { BotDatabase } from '../db/client.js';
import {
  guides,
  type GuideButtonItem,
  type GuideFaqItem,
  type GuideLayoutConfig,
  type GuideSectionItem,
} from '../db/schema.js';
import { TtlCache } from '../utils/cache.js';
import { INDRA_COLORS } from '../utils/cardBuilder.js';
import { toSlug, truncateText } from '../utils/validation.js';

export type GuideRow = typeof guides.$inferSelect;

export interface DefaultGuideTemplate {
  readonly slug: string;
  readonly title: string;
  readonly subtitle: string;
  readonly sections: readonly GuideSectionItem[];
  readonly faqItems: readonly GuideFaqItem[];
  readonly accentColor: number;
}

export const DEFAULT_GUIDE_TEMPLATES: readonly DefaultGuideTemplate[] = [
  {
    slug: 'requirements',
    title: 'System Requirements & Prerequisites',
    subtitle: 'Install these runtime packages before running any desktop tool or loader',
    accentColor: INDRA_COLORS.RED,
    sections: [
      {
        heading: '1️⃣ Supported Operating Systems',
        body: '• Windows 10 (64-bit, 21H2+) or Windows 11 (64-bit)\n• Administrator access required for driver/runtime checks',
      },
      {
        heading: '2️⃣ Essential Runtimes',
        body: '• Microsoft Visual C++ Redistributable All-in-One (x86 + x64)\n• .NET Desktop Runtime 8.0+ (x64)\n• Latest GPU & Chipset Drivers',
      },
      {
        heading: '3️⃣ Quick Checklist',
        body: '• Ensure system clock is synced automatically\n• Extract ZIP packages fully to a dedicated folder before launching',
      },
    ],
    faqItems: [
      {
        id: 'missing-dll',
        label: 'Missing VCRUNTIME140.dll / MSVCP140.dll error',
        answer:
          'Install the **Microsoft Visual C++ Redistributable (2015–2022, both x86 and x64)**, then restart your PC and relaunch.',
      },
      {
        id: 'dotnet-error',
        label: '.NET Runtime not found popup',
        answer:
          'Download and install **.NET Desktop Runtime 8.0 (x64)** from Microsoft’s official website, then run the app again.',
      },
      {
        id: 'extract-zip',
        label: 'Tool closes immediately or fails inside ZIP',
        answer:
          'Never launch executables directly from inside WinRAR/ZIP preview. Extract the entire archive to a normal folder first.',
      },
    ],
  },
  {
    slug: 'emulator',
    title: 'Recommended Emulator Setup Guide',
    subtitle: 'Optimal engine, display, and compatibility configuration',
    accentColor: INDRA_COLORS.RED,
    sections: [
      {
        heading: '1️⃣ Graphics & Engine Settings',
        body: '• Engine Mode: Performance (OpenGL or DirectX matching your GPU)\n• Enable Dedicated GPU & High Frame Rate (90–240 FPS)',
      },
      {
        heading: '2️⃣ CPU, RAM & Resolution',
        body: '• Allocate 4 Cores / 4 GB RAM (or half of total system specs)\n• Set Display to 1920x1080 or 1600x900 with 240 DPI',
      },
    ],
    faqItems: [
      {
        id: 'fps-drops',
        label: 'Low FPS or stuttering inside emulator',
        answer:
          'Enable **Hardware Virtualization (VT-x / SVM)** in BIOS, set Windows Power Plan to **High Performance**, and assign 4+ CPU cores.',
      },
      {
        id: 'black-screen',
        label: 'Black screen after changing graphics renderer',
        answer:
          'Switch Graphics Renderer between **OpenGL** and **DirectX** in Emulator Settings, then restart the emulator instance.',
      },
    ],
  },
  {
    slug: 'free-fire',
    title: 'Free Fire Game Setup & Compatibility',
    subtitle: 'Supported versions, display notes, and troubleshooting tips',
    accentColor: INDRA_COLORS.RED,
    sections: [
      {
        heading: '1️⃣ Supported Builds',
        body: '• Free Fire (Standard / v7a) & Free Fire MAX\n• Always keep game assets updated to the latest OB patch',
      },
      {
        heading: '2️⃣ Best Display & Sensitivity Tips',
        body: '• Match in-game FPS setting to **High**\n• Keep emulator resolution and Windows scaling consistent (100%)',
      },
    ],
    faqItems: [
      {
        id: 'stuck-loading',
        label: 'Game stuck on loading screen after update',
        answer:
          'Clear the game cache in Android Apps Settings inside your emulator and verify your internet/DNS connection before relaunching.',
      },
      {
        id: 'mouse-bug',
        label: 'Mouse sensitivity feels inconsistent',
        answer:
          'Set Windows Display Scale to **100%**, disable **Enhance pointer precision** in Windows Mouse Settings, and use raw input.',
      },
    ],
  },
];

export class GuideService {
  private readonly cache = new TtlCache<string, GuideRow | null>(30_000);

  constructor(private readonly db: BotDatabase) {}

  clearCache(): void {
    this.cache.clear();
  }

  private cacheKey(guildId: string, slug: string): string {
    return `${guildId}:${slug}`;
  }

  async getGuide(guildId: string, rawSlug: string): Promise<GuideRow | null> {
    const slug = toSlug(rawSlug);
    const key = this.cacheKey(guildId, slug);
    const cached = this.cache.get(key);
    if (cached !== undefined) {
      return cached;
    }

    const rows = await this.db
      .select()
      .from(guides)
      .where(and(eq(guides.guildId, guildId), eq(guides.slug, slug)))
      .limit(1);
    const result = rows[0] ?? null;
    this.cache.set(key, result);
    return result;
  }

  async listGuides(guildId: string): Promise<GuideRow[]> {
    return this.db.select().from(guides).where(eq(guides.guildId, guildId));
  }

  async upsertGuide(
    guildId: string,
    input: {
      slug: string;
      title: string;
      subtitle?: string | null;
      eyebrow?: string | null;
      footerText?: string | null;
      sections?: GuideSectionItem[];
      buttons?: GuideButtonItem[];
      faqItems?: GuideFaqItem[];
      layoutConfig?: GuideLayoutConfig;
      thumbnailUrl?: string | null;
      bannerUrl?: string | null;
      accentColor?: number;
      channelId?: string | null;
      messageId?: string | null;
    },
  ): Promise<GuideRow> {
    const slug = toSlug(input.slug);
    if (!slug) {
      throw new Error('Guide slug must contain alphanumeric characters.');
    }

    const existing = await this.getGuide(guildId, slug);
    const now = new Date();

    const [row] = await this.db
      .insert(guides)
      .values({
        guildId,
        slug,
        title: input.title,
        subtitle: input.subtitle !== undefined ? input.subtitle : (existing?.subtitle ?? null),
        eyebrow: input.eyebrow !== undefined ? input.eyebrow : (existing?.eyebrow ?? null),
        footerText:
          input.footerText !== undefined ? input.footerText : (existing?.footerText ?? null),
        sectionsJson: input.sections ?? existing?.sectionsJson ?? [],
        buttonsJson: input.buttons ?? existing?.buttonsJson ?? [],
        faqItemsJson: input.faqItems ?? existing?.faqItemsJson ?? [],
        layoutConfigJson:
          input.layoutConfig !== undefined
            ? input.layoutConfig
            : (existing?.layoutConfigJson ?? {}),
        thumbnailUrl:
          input.thumbnailUrl !== undefined ? input.thumbnailUrl : (existing?.thumbnailUrl ?? null),
        bannerUrl: input.bannerUrl !== undefined ? input.bannerUrl : (existing?.bannerUrl ?? null),
        accentColor: input.accentColor ?? existing?.accentColor ?? INDRA_COLORS.RED,
        channelId: input.channelId !== undefined ? input.channelId : (existing?.channelId ?? null),
        messageId: input.messageId !== undefined ? input.messageId : (existing?.messageId ?? null),
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [guides.guildId, guides.slug],
        set: {
          title: input.title,
          subtitle: input.subtitle !== undefined ? input.subtitle : (existing?.subtitle ?? null),
          eyebrow: input.eyebrow !== undefined ? input.eyebrow : (existing?.eyebrow ?? null),
          footerText:
            input.footerText !== undefined ? input.footerText : (existing?.footerText ?? null),
          sectionsJson: input.sections ?? existing?.sectionsJson ?? [],
          buttonsJson: input.buttons ?? existing?.buttonsJson ?? [],
          faqItemsJson: input.faqItems ?? existing?.faqItemsJson ?? [],
          layoutConfigJson:
            input.layoutConfig !== undefined
              ? input.layoutConfig
              : (existing?.layoutConfigJson ?? {}),
          thumbnailUrl:
            input.thumbnailUrl !== undefined
              ? input.thumbnailUrl
              : (existing?.thumbnailUrl ?? null),
          bannerUrl: input.bannerUrl !== undefined ? input.bannerUrl : (existing?.bannerUrl ?? null),
          accentColor: input.accentColor ?? existing?.accentColor ?? INDRA_COLORS.RED,
          channelId: input.channelId !== undefined ? input.channelId : (existing?.channelId ?? null),
          messageId: input.messageId !== undefined ? input.messageId : (existing?.messageId ?? null),
          updatedAt: now,
        },
      })
      .returning();

    this.cache.set(this.cacheKey(guildId, slug), row!);
    return row!;
  }

  async setSection(
    guildId: string,
    rawSlug: string,
    heading: string,
    body: string,
    replaceIndex?: number,
  ): Promise<GuideRow> {
    const slug = toSlug(rawSlug);
    const current = await this.getGuide(guildId, slug);
    const sections = current ? [...current.sectionsJson] : [];
    const nextSection: GuideSectionItem = { heading, body };

    if (replaceIndex !== undefined && replaceIndex >= 1 && replaceIndex <= sections.length) {
      sections[replaceIndex - 1] = nextSection;
    } else {
      sections.push(nextSection);
    }

    return this.upsertGuide(guildId, {
      slug,
      title: current?.title ?? slug.toUpperCase(),
      sections,
    });
  }

  async addFaqItem(
    guildId: string,
    rawSlug: string,
    label: string,
    answer: string,
  ): Promise<GuideRow> {
    const slug = toSlug(rawSlug);
    const current = await this.getGuide(guildId, slug);
    const faqItems = current ? [...current.faqItemsJson] : [];
    const id = truncateText(toSlug(label) || `faq-${faqItems.length + 1}`, 80);

    const existingIdx = faqItems.findIndex((item) => item.id === id);
    const nextItem: GuideFaqItem = {
      id,
      label: truncateText(label, 100),
      answer,
    };

    if (existingIdx >= 0) {
      faqItems[existingIdx] = nextItem;
    } else {
      if (faqItems.length >= 25) {
        throw new Error('A guide can have at most 25 FAQ dropdown options (Discord limit).');
      }
      faqItems.push(nextItem);
    }

    return this.upsertGuide(guildId, {
      slug,
      title: current?.title ?? slug.toUpperCase(),
      faqItems,
    });
  }

  async removeFaqItem(guildId: string, rawSlug: string, itemId: string): Promise<GuideRow> {
    const slug = toSlug(rawSlug);
    const current = await this.getGuide(guildId, slug);
    if (!current) {
      throw new Error(`Guide "${slug}" was not found.`);
    }

    const filtered = current.faqItemsJson.filter((item) => item.id !== itemId);
    if (filtered.length === current.faqItemsJson.length) {
      throw new Error(`FAQ option "${itemId}" was not found in guide "${slug}".`);
    }

    return this.upsertGuide(guildId, {
      slug,
      title: current.title,
      faqItems: filtered,
    });
  }

  async updateMessageRef(
    guildId: string,
    rawSlug: string,
    channelId: string,
    messageId: string,
  ): Promise<GuideRow> {
    const slug = toSlug(rawSlug);
    const now = new Date();
    const [row] = await this.db
      .update(guides)
      .set({ channelId, messageId, updatedAt: now })
      .where(and(eq(guides.guildId, guildId), eq(guides.slug, slug)))
      .returning();

    if (!row) {
      throw new Error(`Guide "${slug}" does not exist.`);
    }
    this.cache.set(this.cacheKey(guildId, slug), row);
    return row;
  }

  async deleteGuide(guildId: string, rawSlug: string): Promise<GuideRow | null> {
    const slug = toSlug(rawSlug);
    if (!slug) {
      return null;
    }
    const existing = await this.getGuide(guildId, slug);
    if (!existing) {
      return null;
    }

    await this.db
      .delete(guides)
      .where(and(eq(guides.guildId, guildId), eq(guides.slug, slug)));
    this.cache.delete(this.cacheKey(guildId, slug));
    return existing;
  }

  async seedDefaultGuides(guildId: string): Promise<GuideRow[]> {
    const results: GuideRow[] = [];
    for (const template of DEFAULT_GUIDE_TEMPLATES) {
      const existing = await this.getGuide(guildId, template.slug);
      if (existing) {
        results.push(existing);
        continue;
      }
      const created = await this.upsertGuide(guildId, {
        slug: template.slug,
        title: template.title,
        subtitle: template.subtitle,
        sections: [...template.sections],
        faqItems: [...template.faqItems],
        accentColor: template.accentColor,
      });
      results.push(created);
    }
    return results;
  }
}
