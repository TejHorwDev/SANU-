import { PGlite } from '@electric-sql/pglite';
import { GatewayIntentBits } from 'discord.js';
import { drizzle } from 'drizzle-orm/pglite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BotDatabase } from '../src/db/client.js';
import { ensureSchema } from '../src/db/migrate.js';
import * as schema from '../src/db/schema.js';
import {
  deriveInternalBridgeSecret,
  startBotControlServer,
} from '../src/server/botControlServer.js';
import { GuideService } from '../src/services/guideService.js';
import { GuildConfigService } from '../src/services/guildConfigService.js';
import {
  MediaService,
  parseDbMediaUri,
  toDiscordMediaUrl,
} from '../src/services/mediaService.js';
import { MusicService, MusicTrack, normalizeMusicCardStyle } from '../src/services/musicService.js';
import { PanelService } from '../src/services/panelService.js';
import { ProductService } from '../src/services/productService.js';
import { BotClient } from '../src/types/bot.js';
import { buildRulesCard, DEFAULT_RULES_CONFIG } from '../src/utils/landingCards.js';
import { buildRenderedNowPlayingPayload } from '../src/utils/musicCards.js';
import { buildClientReviewCard, buildPaymentProofCard } from '../src/utils/phase4Cards.js';
import { buildTicketControlCard } from '../src/utils/ticketCards.js';

describe('Phase 6 Bot Backend: Permanent Neon Media Vault, Global Line Color & Control Bridge', () => {
  let pgLite: PGlite;
  let db: BotDatabase;
  let client: BotClient;
  let mediaService: MediaService;
  let configService: GuildConfigService;
  let panelService: PanelService;
  let productService: ProductService;
  let guideService: GuideService;
  let musicService: MusicService;

  beforeEach(async () => {
    pgLite = new PGlite();
    db = drizzle(pgLite, { schema }) as unknown as BotDatabase;
    await ensureSchema(db);

    client = new BotClient({ intents: [GatewayIntentBits.Guilds] });
    mediaService = new MediaService(db);
    configService = new GuildConfigService(db);
    panelService = new PanelService(db, mediaService);
    productService = new ProductService(db);
    guideService = new GuideService(db);
    musicService = new MusicService(db, client);

    client.db = db;
    client.mediaService = mediaService;
    client.guildConfigService = configService;
    client.panelService = panelService;
    client.productService = productService;
    client.guideService = guideService;
    client.musicService = musicService;
  });

  afterEach(async () => {
    musicService.destroyAllPlayers();
    await pgLite.close();
  });

  it('stores GIF/photo/video permanently in Neon media_assets and resolves dbmedia:// URIs into Discord attachments', async () => {
    const guildId = '111222333444555666';
    const fakeGif = Buffer.from('GIF89a\x01\x00\x01\x00\x80\x00\x00\xff\xff\xff\x00\x00\x00!', 'binary');

    const saved = await mediaService.saveMedia({
      guildId,
      filename: 'Anime Showcase Banner!.gif',
      mimeType: 'image/gif',
      buffer: fakeGif,
      tag: 'music',
    });

    expect(saved.uri).toMatch(/^dbmedia:\/\/[a-f0-9]{12}\/anime-showcase-banner\.gif$/);
    expect(parseDbMediaUri(saved.uri)).toEqual({
      id: saved.id,
      filename: 'anime-showcase-banner.gif',
    });
    expect(toDiscordMediaUrl(saved.uri)).toBe(
      `attachment://${saved.id}-anime-showcase-banner.gif`,
    );

    const listed = await mediaService.listGuildMedia(guildId);
    expect(listed).toHaveLength(1);
    expect(listed[0]!.id).toBe(saved.id);
    expect(listed[0]!.mimeType).toBe('image/gif');

    // Now Playing payload in zero-CPU native mode resolves the stored Neon GIF buffer cleanly!
    const player = await musicService.getOrCreatePlayer(guildId);
    player.current = new MusicTrack({
      title: 'Test Track',
      url: 'https://www.youtube.com/watch?v=60ItHLz5WEA',
      streamUrl: 'https://cdn.example.com/a',
      duration: 212,
      thumbnail: null,
      author: 'Artist',
      requesterId: '1',
      requesterTag: 'sanu',
      httpHeaders: null,
    });
    player.cardBackgroundUrl = saved.uri;

    const np = await buildRenderedNowPlayingPayload(player, 'INDRA TEST', {
      replaceAttachments: true,
      mediaService,
    });
    expect(np.files).toHaveLength(1);
    expect(np.files![0]!.name).toBe(`${saved.id}-anime-showcase-banner.gif`);
    expect(JSON.stringify(np)).toContain(
      `attachment://${saved.id}-anime-showcase-banner.gif`,
    );

    // PanelService auto-attaches dbmedia:// referenced in card components on sync!
    const sendMock = vi.fn().mockResolvedValue({ id: 'msg-901' });
    const mockGuild = {
      id: guildId,
      channels: {
        fetch: vi.fn().mockResolvedValue({
          id: 'ch-rules',
          isTextBased: () => true,
          send: sendMock,
        }),
      },
    } as unknown as import('discord.js').Guild;

    const rulesPayload = buildRulesCard({
      ...DEFAULT_RULES_CONFIG,
      bannerUrl: saved.uri,
    });
    await panelService.syncDiscordPanel({
      guild: mockGuild,
      panelKey: 'rules',
      channelId: 'ch-rules',
      payload: rulesPayload as unknown as import('discord.js').MessageCreateOptions,
    });
    expect(sendMock.mock.calls[0]?.[0]?.files).toHaveLength(1);
    expect(sendMock.mock.calls[0]?.[0]?.files[0]?.name).toBe(
      `${saved.id}-anime-showcase-banner.gif`,
    );

    // Regression: 16-char Web Vault uploads + editing existing message with clearAttachments=true MUST still attach Neon DB files!
    const webId = 'a10596562fcb47e4';
    await db.insert(schema.mediaAssets).values({
      id: webId,
      guildId,
      filename: 'sanu.jpg',
      mimeType: 'image/jpeg',
      byteSize: fakeGif.byteLength,
      dataBase64: fakeGif.toString('base64'),
      tag: 'rules',
    });

    const editMock = vi.fn().mockResolvedValue({ id: 'msg-901' });
    const mockGuildEdit = {
      id: guildId,
      channels: {
        fetch: vi.fn().mockResolvedValue({
          id: 'ch-rules',
          isTextBased: () => true,
          send: sendMock,
          messages: {
            fetch: vi.fn().mockResolvedValue({
              id: 'msg-901',
              attachments: new Map(),
              edit: editMock,
            }),
          },
        }),
      },
    } as unknown as import('discord.js').Guild;

    const rulesWebMediaPayload = buildRulesCard({
      ...DEFAULT_RULES_CONFIG,
      thumbnailUrl: `dbmedia://${webId}/sanu.jpg`,
    });
    const editRes = await panelService.syncDiscordPanel({
      guild: mockGuildEdit,
      panelKey: 'rules',
      channelId: 'ch-rules',
      payload: rulesWebMediaPayload as unknown as import('discord.js').MessageCreateOptions,
      clearAttachments: true,
    });
    expect(editRes.action).toBe('edited');
    expect(editMock).toHaveBeenCalledTimes(1);
    expect(editMock.mock.calls[0]?.[0]?.files).toHaveLength(1);
    expect(editMock.mock.calls[0]?.[0]?.files[0]?.name).toBe(`${webId}-sanu.jpg`);

    // Persists until explicit delete
    const deleted = await mediaService.deleteMedia(guildId, saved.id);
    expect(deleted).toBe(true);
    expect(await mediaService.listGuildMedia(guildId)).toHaveLength(1);
    expect(await mediaService.deleteMedia(guildId, webId)).toBe(true);
    expect(await mediaService.listGuildMedia(guildId)).toHaveLength(0);
  });

  it('applies a single accent line color uniformly across GuildConfig, Panels, Shop, Guides, and Music', async () => {
    const guildId = '222333444555666777';
    await configService.ensureConfig(guildId);
    await panelService.upsertPanel(guildId, 'rules', 'ch1', 'm1', {
      title: 'Rules',
      accentColor: 0xef4444,
    });
    await productService.upsertProduct(guildId, {
      slug: 'external-max',
      title: 'INDRA EXTERNAL MAX',
      accentColor: 0xef4444,
    });
    await guideService.upsertGuide(guildId, {
      slug: 'free-fire',
      title: 'Free Fire Guide',
      accentColor: 0xef4444,
    });

    const newColor = 0x22c55e;
    const updatedCfg = await configService.applyGlobalAccentColor(guildId, newColor);
    productService.clearCache();
    guideService.clearCache();
    expect(updatedCfg.globalAccentColor).toBe(newColor);

    const rulesPanel = await panelService.getPanel(guildId, 'rules');
    expect((rulesPanel?.payloadJson as { accentColor?: number }).accentColor).toBe(newColor);

    const product = await productService.getProduct(guildId, 'external-max');
    expect(product?.accentColor).toBe(newColor);

    const guide = await guideService.getGuide(guildId, 'free-fire');
    expect(guide?.accentColor).toBe(newColor);

    const musicRow = await musicService.getSettings(guildId);
    expect(musicRow?.cardAccentColor).toBe('#22c55e');

    expect(normalizeMusicCardStyle('static')).toBe('canvas_png');
    expect(normalizeMusicCardStyle('gif')).toBe('canvas_gif');
    expect(normalizeMusicCardStyle('canvas_gif')).toBe('canvas_gif');

    const proofCard = buildPaymentProofCard({
      guildName: 'TEST',
      productTitle: 'INDRA PRO',
      productSlug: 'indra-pro',
      planLabel: '30 Days',
      verifiedByTag: 'Admin',
      accentColor: newColor,
    });
    expect(JSON.stringify(proofCard)).toContain(`"accent_color":${newColor}`);

    const reviewCard = buildClientReviewCard({
      review: {
        id: 1,
        guildId,
        userId: '123',
        productSlug: 'indra-pro',
        rating: 5,
        comment: 'Awesome!',
        verifiedBuyer: true,
        messageId: null,
        createdAt: new Date(),
      },
      productTitle: 'INDRA PRO',
      authorName: 'Buyer',
      guildName: 'TEST',
      accentColor: newColor,
    });
    expect(JSON.stringify(reviewCard)).toContain(`"accent_color":${newColor}`);

    const ticketCard = buildTicketControlCard(
      {
        id: 1,
        guildId,
        ticketNumber: 1,
        channelId: '999',
        userId: '123',
        category: 'purchase',
        productSlug: 'indra-pro',
        planLabel: null,
        paymentMethod: null,
        notes: null,
        status: 'open',
        claimedBy: null,
        transcriptText: null,
        createdAt: new Date(),
        closedAt: null,
      },
      'TEST',
      undefined,
      newColor,
    );
    expect(JSON.stringify(ticketCard)).toContain(`"accent_color":${newColor}`);
  });

  it('serves /health publicly and secures /internal/* routes with Bearer bridge token', async () => {
    client.env = {
      DISCORD_TOKEN: 'test-token-value',
      DISCORD_CLIENT_ID: '123456789012345678',
      BOT_OWNER_IDS: [],
      PORT: 0,
      ENABLE_HEALTH_SERVER: true,
      NODE_ENV: 'test',
      LOG_LEVEL: 'error',
    };

    const handle = await startBotControlServer(
      0,
      () => ({ discordReady: true, databaseConnected: true }),
      client,
    );
    try {
      const healthRes = await fetch(`http://127.0.0.1:${handle.port}/health`);
      expect(healthRes.status).toBe(200);
      const healthJson = (await healthRes.json()) as { ok: boolean; service: string };
      expect(healthJson).toMatchObject({ ok: true, service: 'sanu-bot' });

      const unauth = await fetch(
        `http://127.0.0.1:${handle.port}/internal/cache/invalidate`,
        { method: 'POST', body: JSON.stringify({ guildId: '1' }) },
      );
      expect(unauth.status).toBe(401);

      const secret = deriveInternalBridgeSecret('test-token-value');
      // Client is not gateway-ready in unit test, so valid auth hits 503 readiness check rather than 401
      const authed = await fetch(
        `http://127.0.0.1:${handle.port}/internal/cache/invalidate`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${secret}` },
          body: JSON.stringify({ guildId: '1' }),
        },
      );
      expect(authed.status).toBe(503);
    } finally {
      await handle.close();
    }
  });
});
