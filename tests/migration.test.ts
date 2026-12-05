import { PGlite } from '@electric-sql/pglite';
import { Collection, GatewayIntentBits, MessageType } from 'discord.js';
import { drizzle } from 'drizzle-orm/pglite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BotDatabase } from '../src/db/client.js';
import { ensureSchema } from '../src/db/migrate.js';
import * as schema from '../src/db/schema.js';
import { GuildConfigService } from '../src/services/guildConfigService.js';
import {
  executeLegacyChannelMigration,
  parseLegacyGeneralMessage,
  parseLegacyProofMessage,
  parseLegacyReviewMessage,
  parseLegacyWelcomeMessage,
  syncLegacyRoleMembers,
  type LegacyMessageSnapshot,
} from '../src/services/legacyMigrationService.js';
import { WELCOME_PANEL_KEY } from '../src/events/guildMemberAdd.js';
import { MediaService } from '../src/services/mediaService.js';
import { OrderService } from '../src/services/orderService.js';
import { PanelService } from '../src/services/panelService.js';
import { ProductService } from '../src/services/productService.js';
import { ReviewService } from '../src/services/reviewService.js';
import { BotClient } from '../src/types/bot.js';

const MOCK_CATALOG: schema.ProductRow[] = [
  {
    id: 1,
    guildId: '100',
    slug: 'indra-external-pro',
    title: 'INDRA External Pro',
    category: 'PC',
    license: 'HWID',
    status: 'available',
    promoText: null,
    plansJson: [{ label: '30 Days', price: '$25' }],
    delivery: 'Instant',
    featuresJson: [],
    included: null,
    requirements: null,
    refundPolicy: null,
    thumbnailUrl: null,
    bannerUrl: null,
    accentColor: 0xef4444,
    footerText: 'INDRA BOT',
    channelId: null,
    messageId: null,
    createdAt: new Date('2025-06-01T00:00:00Z'),
    updatedAt: new Date('2025-06-01T00:00:00Z'),
  },
];

describe('Legacy Server Migration, Parsers, Role Sync & Neon Backup', () => {
  let pgLite: PGlite;
  let db: BotDatabase;
  let client: BotClient;

  beforeEach(async () => {
    pgLite = new PGlite();
    db = drizzle(pgLite, { schema }) as unknown as BotDatabase;
    await ensureSchema(db);

    client = new BotClient({ intents: [GatewayIntentBits.Guilds] });
    client.db = db;
    client.mediaService = new MediaService(db);
    client.guildConfigService = new GuildConfigService(db);
    client.panelService = new PanelService(db, client.mediaService);
    client.productService = new ProductService(db);
    client.orderService = new OrderService(db);
    client.reviewService = new ReviewService(db);
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    await pgLite.close();
  });

  it('parses legacy payment proofs from plain text and embed fields accurately', () => {
    const snap: LegacyMessageSnapshot = {
      id: '9001',
      authorId: 'bot-old',
      authorTag: 'OldTicketBot',
      authorAvatarUrl: null,
      authorBot: true,
      createdAt: new Date('2025-08-12T10:00:00Z'),
      content: '',
      embeds: [
        {
          title: 'Payment Verified',
          description: 'Completed purchase smoothly',
          imageUrl: 'https://cdn.example.com/receipt.png',
          fields: [
            { name: 'Buyer', value: '<@444555666777888999>' },
            { name: 'Product', value: 'INDRA External Pro' },
            { name: 'Plan', value: '30 Days' },
            { name: 'Amount', value: '$25 USD' },
            { name: 'Method', value: 'Binance' },
          ],
        },
      ],
      attachments: [],
      isAlreadySanuCard: false,
    };

    const parsed = parseLegacyProofMessage(snap, MOCK_CATALOG, 'sanu-id');
    expect(parsed).not.toBeNull();
    expect(parsed?.buyerUserId).toBe('444555666777888999');
    expect(parsed?.anonymous).toBe(false);
    expect(parsed?.productSlug).toBe('indra-external-pro');
    expect(parsed?.planLabel).toBe('30 Days');
    expect(parsed?.amountText).toBe('$25 USD');
    expect(parsed?.paymentMethod).toBe('Binance');
    expect(parsed?.media).toHaveLength(1);
    expect(parsed?.media[0]?.url).toBe('https://cdn.example.com/receipt.png');
  });

  it('parses legacy reviews (direct member posts & embed vouches) and general showcase posts', () => {
    const userReview: LegacyMessageSnapshot = {
      id: '9002',
      authorId: '777888999000111222',
      authorTag: 'happy_buyer',
      authorAvatarUrl: 'https://cdn.example.com/av.png',
      authorBot: false,
      createdAt: new Date('2025-07-04T15:30:00Z'),
      content: '⭐⭐⭐⭐ Very fast support for INDRA External Pro, works cleanly!',
      embeds: [],
      attachments: [],
      isAlreadySanuCard: false,
    };

    const rev = parseLegacyReviewMessage(userReview, MOCK_CATALOG, 'sanu-id');
    expect(rev).not.toBeNull();
    expect(rev?.userId).toBe('777888999000111222');
    expect(rev?.rating).toBe(4);
    expect(rev?.productSlug).toBe('indra-external-pro');
    expect(rev?.comment).toContain('Very fast support');

    const generalSnap: LegacyMessageSnapshot = {
      id: '9003',
      authorId: 'admin-1',
      authorTag: 'Admin',
      authorAvatarUrl: null,
      authorBot: false,
      createdAt: new Date('2025-09-01T12:00:00Z'),
      content: 'New Showcase GIF\nTesting smooth animations below',
      embeds: [],
      attachments: [
        { url: 'https://cdn.example.com/demo.gif', filename: 'demo.gif', mimeType: 'image/gif' },
      ],
      isAlreadySanuCard: false,
    };

    const gen = parseLegacyGeneralMessage(generalSnap);
    expect(gen?.title).toBe('New Showcase GIF');
    expect(gen?.body).toContain('Testing smooth animations');
    expect(gen?.media).toHaveLength(1);
  });

  it('migrates proofs + reviews end-to-end: downloads images to Neon, preserves dates, deletes old, and syncs roles', async () => {
    const guildId = '333444555666777888';
    await client.guildConfigService!.setChannelSlot(guildId, 'payment_proof', 'ch-proof');
    await client.guildConfigService!.setChannelSlot(guildId, 'review', 'ch-rev');
    await client.guildConfigService!.setClientRole(guildId, 'role-client');
    await client.guildConfigService!.setGlobalAppearance(guildId, { globalAccentColor: 0x8b5cf6 });
    await client.productService!.upsertProduct(guildId, {
      slug: 'indra-external-pro',
      title: 'INDRA External Pro',
    });

    const tinyGif = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(tinyGif, {
          status: 200,
          headers: { 'content-type': 'image/gif' },
        }),
      ),
    );

    const oldDateMs = new Date('2025-11-01T08:00:00Z').getTime();
    const proofMsgDelete = vi.fn().mockResolvedValue(undefined);
    const oldProofMsg = {
      id: 'old-proof-1',
      type: MessageType.Default,
      createdTimestamp: oldDateMs,
      createdAt: new Date(oldDateMs),
      content: '<@123123123123123123> bought INDRA External Pro Lifetime for ₹999 via UPI',
      author: {
        id: 'mod-1',
        tag: 'Mod',
        username: 'Mod',
        bot: false,
        displayAvatarURL: () => 'https://cdn.example.com/mod.png',
      },
      embeds: [],
      attachments: new Collection([
        ['att-1', { url: 'https://cdn.example.com/old-proof.gif', name: 'old-proof.gif', contentType: 'image/gif' }],
      ]),
      components: [],
      flags: { has: () => false },
      delete: proofMsgDelete,
    };

    const sendMock = vi.fn().mockResolvedValue({ id: 'new-msg-1' });
    const proofChannel = {
      id: 'ch-proof',
      name: 'payment-proof',
      isTextBased: () => true,
      send: sendMock,
      messages: {
        fetch: vi.fn().mockResolvedValue(new Collection([[oldProofMsg.id, oldProofMsg]])),
      },
    };

    const memberCache = new Collection([
      [
        '555555555555555555',
        {
          id: '555555555555555555',
          user: { bot: false, username: 'legacy_vip' },
          roles: { cache: new Collection([['role-vip', { id: 'role-vip' }]]), add: vi.fn().mockResolvedValue(undefined) },
        },
      ],
    ]);

    const mockGuild = {
      id: guildId,
      name: 'INDRA OFFICIAL',
      channels: { fetch: vi.fn().mockResolvedValue(proofChannel) },
      roles: { fetch: vi.fn().mockResolvedValue(new Collection([['role-client', { id: 'role-client', position: 1 }]])) },
      members: {
        fetch: vi.fn().mockResolvedValue(memberCache),
        fetchMe: vi.fn().mockResolvedValue({
          permissions: { has: () => true },
          roles: { highest: { position: 10 } },
        }),
        cache: memberCache,
      },
    };

    Object.defineProperty(client.guilds, 'cache', {
      value: new Collection([[guildId, mockGuild]]),
      configurable: true,
    });
    vi.spyOn(client.guilds, 'fetch').mockResolvedValue(
      mockGuild as unknown as import('discord.js').Guild,
    );

    const migRes = await executeLegacyChannelMigration(client, {
      guildId,
      mode: 'proofs',
      createOrdersFromProofs: true,
      deleteOriginals: true,
    });

    expect(migRes.migratedCount).toBe(1);
    expect(migRes.savedMediaCount).toBe(1);
    expect(migRes.ordersCreatedCount).toBe(1);
    expect(migRes.deletedCount).toBe(1);
    expect(proofMsgDelete).toHaveBeenCalledTimes(1);

    // Proof image saved permanently to Neon Media Vault & attached to new SANU card
    const savedVault = await client.mediaService!.listGuildMedia(guildId);
    expect(savedVault).toHaveLength(1);
    expect(sendMock.mock.calls[0]?.[0]?.files).toHaveLength(1);
    expect(JSON.stringify(sendMock.mock.calls[0]?.[0])).toContain(`"accent_color":${0x8b5cf6}`);

    // Role sync creates client order cleanly and deduplicates on repeat run
    const roleSync1 = await syncLegacyRoleMembers(client, {
      guildId,
      sourceRoleIds: ['role-vip'],
      productSlug: 'indra-external-pro',
      grantUnifiedClientRole: false,
    });
    expect(roleSync1.createdOrders).toBe(1);

    const roleSync2 = await syncLegacyRoleMembers(client, {
      guildId,
      sourceRoleIds: ['role-vip'],
      productSlug: 'indra-external-pro',
      grantUnifiedClientRole: false,
    });
    expect(roleSync2.createdOrders).toBe(0);
    expect(roleSync2.alreadyHadOrder).toBe(1);
  });

  it('parses old bot welcomes and UserJoin messages and migrates them into uniform SANU Welcome cards', async () => {
    const guildId = '444555666777888999';
    await client.guildConfigService!.setChannelSlot(guildId, 'welcome', 'ch-welcome');
    await client.guildConfigService!.setChannelSlot(guildId, 'rules', 'ch-rules');

    const banner = await client.mediaService!.saveMedia({
      guildId,
      filename: 'welcome.gif',
      mimeType: 'image/gif',
      buffer: Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64'),
      tag: 'welcome',
    });

    await client.panelService!.upsertPanel(guildId, WELCOME_PANEL_KEY, 'ch-welcome', 'config-only', {
      title: 'WELCOME TO {server}',
      subtitle: 'Glad you joined {user}! You are member #{memberCount}.',
      bannerUrl: banner.uri,
      accentColor: 0x38bdf8,
      pingUser: true,
    });

    // Parser checks: old bot embed + UserJoin
    const parsedBot = parseLegacyWelcomeMessage(
      {
        id: 'w-1',
        authorId: 'old-bot-id',
        authorTag: 'Mee6',
        authorAvatarUrl: null,
        authorBot: true,
        createdAt: new Date('2025-10-10T12:00:00Z'),
        content: 'Hey <@777888999000111222>, welcome to DEV INDRA!',
        embeds: [{ thumbnailUrl: 'https://cdn.example.com/u1.png', fields: [] }],
        attachments: [],
        isAlreadySanuCard: false,
        messageType: MessageType.Default,
      },
      'sanu-id',
    );
    expect(parsedBot?.userId).toBe('777888999000111222');

    const parsedJoin = parseLegacyWelcomeMessage(
      {
        id: 'w-2',
        authorId: '888999000111222333',
        authorTag: 'new_member',
        authorAvatarUrl: 'https://cdn.example.com/u2.png',
        authorBot: false,
        createdAt: new Date('2025-10-11T15:30:00Z'),
        content: '',
        embeds: [],
        attachments: [],
        isAlreadySanuCard: false,
        messageType: MessageType.UserJoin,
      },
      'sanu-id',
    );
    expect(parsedJoin?.userId).toBe('888999000111222333');

    const oldDateMs = new Date('2025-10-10T12:00:00Z').getTime();
    const msgDel = vi.fn().mockResolvedValue(undefined);
    const oldWelcomeMsg = {
      id: 'w-old-1',
      type: MessageType.Default,
      createdTimestamp: oldDateMs,
      createdAt: new Date(oldDateMs),
      content: 'Welcome <@777888999000111222> to our server!',
      author: {
        id: 'old-bot-id',
        tag: 'OldBot',
        username: 'OldBot',
        bot: true,
        displayAvatarURL: () => 'https://cdn.example.com/bot.png',
      },
      embeds: [],
      attachments: new Collection(),
      components: [],
      flags: { has: () => false },
      delete: msgDel,
    };

    const sendMock = vi.fn().mockResolvedValue({ id: 'sanu-welcome-1' });
    const welcomeChannel = {
      id: 'ch-welcome',
      name: 'welcome',
      isTextBased: () => true,
      send: sendMock,
      messages: {
        fetch: vi.fn().mockResolvedValue(new Collection([[oldWelcomeMsg.id, oldWelcomeMsg]])),
      },
    };

    const memberCache = new Collection([
      [
        '777888999000111222',
        {
          id: '777888999000111222',
          displayName: 'r00t',
          user: {
            username: 'r00t',
            createdTimestamp: new Date('2022-01-01T00:00:00Z').getTime(),
            displayAvatarURL: () => 'https://cdn.example.com/r00t.png',
          },
        },
      ],
    ]);

    const mockGuild = {
      id: guildId,
      name: 'DEV INDRA',
      memberCount: 42,
      channels: { fetch: vi.fn().mockResolvedValue(welcomeChannel) },
      members: {
        cache: memberCache,
        fetch: vi.fn().mockImplementation(async (id?: string) =>
          id ? memberCache.get(id) ?? null : memberCache,
        ),
      },
    };

    Object.defineProperty(client.guilds, 'cache', {
      value: new Collection([[guildId, mockGuild]]),
      configurable: true,
    });
    vi.spyOn(client.guilds, 'fetch').mockResolvedValue(
      mockGuild as unknown as import('discord.js').Guild,
    );

    const migRes = await executeLegacyChannelMigration(client, {
      guildId,
      mode: 'welcome',
      deleteOriginals: true,
    });

    expect(migRes.migratedCount).toBe(1);
    expect(migRes.deletedCount).toBe(1);
    expect(msgDel).toHaveBeenCalledTimes(1);
    expect(sendMock).toHaveBeenCalledTimes(1);

    const posted = sendMock.mock.calls[0]?.[0];
    expect(posted?.files).toHaveLength(1);
    expect(posted?.allowedMentions).toEqual({ parse: [] });
    const json = JSON.stringify(posted);
    expect(json).toContain('WELCOME TO DEV INDRA');
    expect(json).toContain('Glad you joined <@777888999000111222>! You are member #42.');
    expect(json).toContain(`Joined <t:${Math.floor(oldDateMs / 1000)}:R>`);
    expect(json).toContain(`"accent_color":${0x38bdf8}`);
  });
});
