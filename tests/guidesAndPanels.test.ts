import { PGlite } from '@electric-sql/pglite';
import {
  Collection,
  GatewayIntentBits,
  MessageFlags,
  type ButtonInteraction,
} from 'discord.js';
import { drizzle } from 'drizzle-orm/pglite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleGuideButton } from '../src/commands/admin/guide.js';
import type { BotDatabase } from '../src/db/client.js';
import { ensureSchema } from '../src/db/migrate.js';
import * as schema from '../src/db/schema.js';
import { syncGuideFromDashboard } from '../src/services/discordSyncService.js';
import { GuideService } from '../src/services/guideService.js';
import { GuildConfigService } from '../src/services/guildConfigService.js';
import { MediaService } from '../src/services/mediaService.js';
import { PanelService } from '../src/services/panelService.js';
import { BotClient } from '../src/types/bot.js';
import {
  buildAnnouncementCard,
  buildGuideCard,
  buildLinksCard,
  buildRulesCard,
  buildWelcomeCard,
  DEFAULT_LINKS_CONFIG,
  DEFAULT_RULES_CONFIG,
  DEFAULT_WELCOME_CONFIG,
} from '../src/utils/landingCards.js';
import { buildReviewPanelCard, DEFAULT_REVIEW_PANEL_CONFIG } from '../src/utils/phase4Cards.js';
import { buildTicketPanelCard, DEFAULT_TICKET_PANEL_CONFIG } from '../src/utils/ticketCards.js';

function countJsonComponents(nodes: unknown[]): number {
  let count = 0;
  for (const node of nodes) {
    if (!node || typeof node !== 'object') continue;
    count += 1;
    const obj = node as Record<string, unknown>;
    if (Array.isArray(obj.components)) {
      count += countJsonComponents(obj.components);
    }
    if (Array.isArray(obj.items)) {
      count += obj.items.length;
    }
    if (obj.accessory && typeof obj.accessory === 'object') {
      count += 1;
    }
  }
  return count;
}

describe('Customizable Guides & Download Hubs (#FREE-FIRE, #EMULATOR, #REQUIREMENTS) + All Website Panels', () => {
  let pgClient: PGlite;
  let db: BotDatabase;
  let client: BotClient;

  beforeEach(async () => {
    pgClient = new PGlite();
    db = drizzle(pgClient, { schema }) as unknown as BotDatabase;
    await ensureSchema(db);

    client = new BotClient({ intents: [GatewayIntentBits.Guilds] });
    client.env = {
      DISCORD_TOKEN: 'test-token-value-999999',
      DISCORD_CLIENT_ID: '100000000000000001',
      BOT_OWNER_IDS: [],
      PORT: 3000,
      ENABLE_HEALTH_SERVER: false,
      NODE_ENV: 'test',
      LOG_LEVEL: 'error',
    };
    client.guildConfigService = new GuildConfigService(db);
    client.mediaService = new MediaService(db);
    client.panelService = new PanelService(db, client.mediaService);
    client.guideService = new GuideService(db);

    await client.guildConfigService.setMemberRole('g1', 'role-members');
    await client.guildConfigService.setClientRole('g1', 'role-clients');
  });

  afterEach(async () => {
    await pgClient.close();
  });

  it('builds Free Fire guide with per-section MediaFire links, bottom download grid, Vault drops & stays under 40 V2 components', async () => {
    const apkBytes = Buffer.from('PK\x03\x04FF_OB_CONFIG_ZIP', 'binary');
    const savedVault = await client.mediaService!.saveMedia({
      guildId: 'g1',
      filename: 'ff-sensitivity-pack.zip',
      buffer: apkBytes,
      tag: 'package',
    });

    const guide = await client.guideService!.upsertGuide('g1', {
      slug: 'free-fire',
      title: 'FREE FIRE OFFICIAL DOWNLOADS',
      eyebrow: 'FREE FIRE • OB47 APKS',
      subtitle: 'Pick your preferred build below',
      footerText: 'DEV INDRA • Safe Verified Links',
      thumbnailUrl: 'https://example.com/ff-thumb.png',
      bannerUrl: 'https://example.com/ff-banner.gif',
      layoutConfig: {
        showHeader: true,
        showFooter: true,
        showFaq: true,
        showDownloadList: true,
        faqPlaceholder: 'Pick a Free Fire question or fix...',
      },
      sections: [
        {
          heading: '1️⃣ Free Fire Global (v7a)',
          body: 'Best compatibility for most emulators',
          linkLabel: 'MediaFire Global APK',
          linkUrl: 'https://www.mediafire.com/file/global-ff/file',
          linkEmoji: '⬇️',
        },
        {
          heading: '2️⃣ Free Fire MAX (Ultra HD)',
          body: 'High resolution textures & effects',
          linkLabel: 'MediaFire MAX APK',
          linkUrl: 'https://www.mediafire.com/file/max-ff/file',
          linkEmoji: '🔥',
        },
        {
          heading: '3️⃣ Free Fire x86 (Emulator Optimized)',
          body: 'Lowest frame drops & best sensitivity',
          linkLabel: 'Vault Pack',
          linkUrl: savedVault.uri,
          linkEmoji: '📦',
        },
      ],
      buttons: [
        {
          id: 'b1',
          label: 'BlueStacks 5',
          url: 'https://www.mediafire.com/file/bs5/file',
          emoji: '🎱',
          note: 'Recommended Pie 64',
        },
        {
          id: 'b2',
          label: 'Visual C++ AIO',
          url: 'https://www.mediafire.com/file/vcredist/file',
          emoji: '🛠️',
          note: 'Required runtime',
        },
        {
          id: 'b3',
          label: 'Vault Config',
          url: savedVault.uri,
          emoji: '📦',
        },
      ],
      faqItems: [
        {
          id: 'install-apk',
          label: 'How to install APK in emulator?',
          answer: 'Drag & drop the APK straight onto your BlueStacks / MSI home screen.',
        },
      ],
    });

    const card = buildGuideCard(guide, '<@&role-members>');
    expect(card.flags).toBe(MessageFlags.IsComponentsV2);
    const jsonArr = card.components.map((c) => c.toJSON());
    expect(countJsonComponents(jsonArr)).toBeLessThanOrEqual(40);

    const serialized = JSON.stringify(jsonArr);
    expect(serialized).toContain('FREE FIRE • OB47 APKS');
    expect(serialized).toContain('DEV INDRA • Safe Verified Links');
    expect(serialized).toContain('https://www.mediafire.com/file/global-ff/file');
    expect(serialized).toContain('https://www.mediafire.com/file/max-ff/file');
    expect(serialized).toContain('guide:dl:free-fire:sec:2');
    expect(serialized).toContain('guide:dl:free-fire:btn:2');
    expect(serialized).toContain('Pick a Free Fire question or fix...');
    expect(serialized).toContain('https://example.com/ff-thumb.png');

    // Clicking the Vault button drops ff-sensitivity-pack.zip privately in ephemeral reply
    const deferReplyMock = vi.fn().mockResolvedValue(undefined);
    const editReplyMock = vi.fn().mockResolvedValue(undefined);
    await handleGuideButton(
      {
        inGuild: () => true,
        guildId: 'g1',
        guild: { id: 'g1', name: 'DEV INDRA' },
        user: { id: 'u-1', username: 'Tej' },
        customId: 'guide:dl:free-fire:sec:2',
        deferReply: deferReplyMock,
        editReply: editReplyMock,
      } as unknown as ButtonInteraction,
      client,
    );
    expect(deferReplyMock).toHaveBeenCalledWith({ flags: MessageFlags.Ephemeral });
    const editPayload = editReplyMock.mock.calls[0]![0] as {
      files?: Array<{ name: string; attachment: Buffer }>;
    };
    expect(editPayload.files?.[0]?.name).toBe('ff-sensitivity-pack.zip');
    expect(editPayload.files?.[0]?.attachment.equals(apkBytes)).toBe(true);
  });

  it('stacks multiple separate Guide cards into the same Discord channel (#FREE-FIRE) cleanly', async () => {
    await client.guideService!.upsertGuide('g1', {
      slug: 'free-fire-v1',
      title: 'FREE FIRE GLOBAL',
      sections: [
        {
          heading: 'APK Link',
          body: 'Official Global v7a',
          linkLabel: 'Download Global',
          linkUrl: 'https://www.mediafire.com/file/v1/file',
        },
      ],
    });
    await client.guideService!.upsertGuide('g1', {
      slug: 'free-fire-v2',
      title: 'FREE FIRE MAX',
      sections: [
        {
          heading: 'MAX APK Link',
          body: 'MAX Edition',
          linkLabel: 'Download MAX',
          linkUrl: 'https://www.mediafire.com/file/v2/file',
        },
      ],
    });

    let msgSeq = 100;
    const sentMessages: Array<{ channelId: string; id: string }> = [];
    const mockChannel = {
      id: 'ch-free-fire',
      isTextBased: () => true,
      messages: { fetch: vi.fn().mockRejectedValue(new Error('not posted yet')) },
      send: vi.fn().mockImplementation(async () => {
        msgSeq += 1;
        const m = { id: `msg-${msgSeq}` };
        sentMessages.push({ channelId: 'ch-free-fire', id: m.id });
        return m;
      }),
    };
    const mockGuild = {
      id: 'g1',
      name: 'DEV INDRA',
      channels: {
        cache: new Collection([['ch-free-fire', mockChannel]]),
        fetch: vi.fn().mockResolvedValue(mockChannel),
      },
    };
    client.guilds.cache.set('g1', mockGuild as never);
    client.guilds.fetch = vi.fn().mockResolvedValue(mockGuild) as never;

    const r1 = await syncGuideFromDashboard(client, {
      guildId: 'g1',
      slug: 'free-fire-v1',
      channelId: 'ch-free-fire',
    });
    const r2 = await syncGuideFromDashboard(client, {
      guildId: 'g1',
      slug: 'free-fire-v2',
      channelId: 'ch-free-fire',
    });

    expect(r1.messageId).not.toBe(r2.messageId);
    expect(sentMessages).toHaveLength(2);
    expect((await client.guideService!.getGuide('g1', 'free-fire-v1'))?.messageId).toBe('msg-101');
    expect((await client.guideService!.getGuide('g1', 'free-fire-v2'))?.messageId).toBe('msg-102');
  });

  it('respects custom eyebrow, thumbnail, footer, and URL buttons across Welcome, Rules, Links, Announcement, Ticket, and Review panels', async () => {
    const guildCfg = await client.guildConfigService!.getConfig('g1');

    const welcomeCard = buildWelcomeCard({
      guildId: 'g1',
      guildName: 'DEV INDRA',
      userId: 'u-9',
      username: 'Sanu',
      avatarUrl: 'https://example.com/av.png',
      memberCount: 250,
      guildConfig: guildCfg,
      welcomeConfig: {
        ...DEFAULT_WELCOME_CONFIG,
        eyebrow: 'VIP ENTRANCE • #{memberCount}',
        greetingHeading: 'Welcome Home {username}!',
        pingText: 'Hey {user} — look here!',
        footerText: 'Custom Welcome Footer',
        showQuickStart: false,
        customButtons: [
          { id: 'w1', label: 'Get Free APK', url: 'https://www.mediafire.com/test', emoji: '🎁' },
        ],
      },
    });
    const wStr = JSON.stringify(welcomeCard.components.map((c) => c.toJSON()));
    expect(wStr).toContain('VIP ENTRANCE • #250');
    expect(wStr).toContain('Welcome Home Sanu!');
    expect(wStr).toContain('Hey <@u-9> — look here!');
    expect(wStr).toContain('Custom Welcome Footer');
    expect(wStr).toContain('https://www.mediafire.com/test');

    const rulesCard = buildRulesCard({
      ...DEFAULT_RULES_CONFIG,
      sectionHeading: 'Strict Terms',
      footerText: 'Custom Rules Footer',
      buttons: [{ id: 'r1', label: 'Support', url: 'https://example.com/support', emoji: '🎫' }],
    });
    const rStr = JSON.stringify(rulesCard.components.map((c) => c.toJSON()));
    expect(rStr).toContain('Strict Terms');
    expect(rStr).toContain('Custom Rules Footer');
    expect(rStr).toContain('https://example.com/support');

    const linksCard = buildLinksCard({
      ...DEFAULT_LINKS_CONFIG,
      eyebrow: 'Verified Hub',
      footerText: 'Custom Links Footer',
      items: [{ id: 'l1', label: 'MediaFire', url: 'https://www.mediafire.com/', emoji: '⬇️' }],
    });
    const lStr = JSON.stringify(linksCard.components.map((c) => c.toJSON()));
    expect(lStr).toContain('Verified Hub');
    expect(lStr).toContain('Custom Links Footer');

    const annCard = buildAnnouncementCard({
      title: 'New APK Drop',
      message: 'All links refreshed.',
      thumbnailUrl: 'https://example.com/ann-thumb.png',
      footerText: 'Custom Announcement Footer',
      buttons: [{ id: 'a1', label: 'Download', url: 'https://www.mediafire.com/drop', emoji: '📦' }],
      authorTag: 'Indra',
    });
    const aStr = JSON.stringify(annCard.components.map((c) => c.toJSON()));
    expect(aStr).toContain('Custom Announcement Footer');
    expect(aStr).toContain('https://example.com/ann-thumb.png');
    expect(aStr).toContain('https://www.mediafire.com/drop');

    const ticketCard = buildTicketPanelCard({
      ...DEFAULT_TICKET_PANEL_CONFIG,
      eyebrow: 'Instant Order Desk',
      selectPlaceholder: 'Pick ticket category...',
      showQuickButtons: false,
    });
    const tStr = JSON.stringify(ticketCard.components.map((c) => c.toJSON()));
    expect(tStr).toContain('Instant Order Desk');
    expect(tStr).toContain('Pick ticket category...');

    const reviewCard = buildReviewPanelCard(
      {
        ...DEFAULT_REVIEW_PANEL_CONFIG,
        buttonLabel: 'Drop Feedback',
        showRatingBreakdown: false,
      },
      { total: 5, verifiedCount: 5, average: 5, counts: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 5 } },
      'DEV INDRA',
    );
    const rvStr = JSON.stringify(reviewCard.components.map((c) => c.toJSON()));
    expect(rvStr).toContain('Drop Feedback');
    expect(rvStr).not.toContain('Live Rating Breakdown');
  });
});
