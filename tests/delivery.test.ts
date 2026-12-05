import { PGlite } from '@electric-sql/pglite';
import {
  Collection,
  GatewayIntentBits,
  MessageFlags,
  type ButtonInteraction,
} from 'discord.js';
import { drizzle } from 'drizzle-orm/pglite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleShopButton } from '../src/commands/admin/shop.js';
import type { BotDatabase } from '../src/db/client.js';
import { ensureSchema } from '../src/db/migrate.js';
import * as schema from '../src/db/schema.js';
import {
  DeliveryService,
  deliverProductToMember,
} from '../src/services/deliveryService.js';
import { manageOrderFromDashboard } from '../src/services/discordSyncService.js';
import { GuildConfigService } from '../src/services/guildConfigService.js';
import {
  MAX_DISCORD_ATTACHMENT_BYTES,
  MediaService,
} from '../src/services/mediaService.js';
import { OrderService } from '../src/services/orderService.js';
import { PanelService } from '../src/services/panelService.js';
import { ProductService } from '../src/services/productService.js';
import { TicketService } from '../src/services/ticketService.js';
import { BotClient } from '../src/types/bot.js';
import {
  createSignedDownloadToken,
  verifySignedDownloadToken,
} from '../src/utils/downloadToken.js';
import {
  buildProductCard,
  resolveProductCardButtons,
} from '../src/utils/shopCards.js';

describe('Product Button Controls, Free EXE/ZIP Direct Delivery & Paid Dashboard Fulfillment', () => {
  let pgClient: PGlite;
  let db: BotDatabase;
  let client: BotClient;

  beforeEach(async () => {
    pgClient = new PGlite();
    db = drizzle(pgClient, { schema }) as unknown as BotDatabase;
    await ensureSchema(db);

    client = new BotClient({
      intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers],
    });
    client.env = {
      DISCORD_TOKEN: 'test-token-value-123456',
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
    client.productService = new ProductService(db);
    client.ticketService = new TicketService(db);
    client.orderService = new OrderService(db);
    client.deliveryService = new DeliveryService(db);

    await client.guildConfigService.setChannelSlot('g1', 'guide:requirements', '111111111111111111');
    await client.guildConfigService.setChannelSlot('g1', 'payment_proof', '222222222222222222');
    await client.guildConfigService.setClientRole('g1', 'role-clients');
  });

  afterEach(async () => {
    delete process.env.PUBLIC_URL;
    await pgClient.close();
  });

  it('renders Get Product on Free items, obeys full button visibility/labels, and handles 0 visible buttons safely', async () => {
    const guildCfg = await client.guildConfigService!.getConfig('g1');

    const freeProd = await client.productService!.upsertProduct('g1', {
      slug: 'indra-loader',
      title: 'INDRA LOADER',
      distributionMode: 'free',
      plans: [{ label: 'Lifetime', price: 'Free' }],
    });

    const freeCard = buildProductCard(freeProd, 'g1', guildCfg);
    const freeJson = JSON.stringify(freeCard.components.map((c) => c.toJSON()));
    expect(freeJson).toContain('Get Product');
    expect(freeJson).toContain('shop:claim:indra-loader');
    expect(freeJson).not.toContain('Buy Now');
    expect(freeJson).toContain('shop:ask:indra-loader');

    // Full button override: custom label/color, hide Ask Question, custom website URL button
    const customProd = await client.productService!.upsertProduct('g1', {
      slug: 'custom-ui',
      title: 'CUSTOM LOADER',
      distributionMode: 'free',
      buttonConfig: {
        showPrimary: true,
        primaryLabel: 'Download EXE',
        primaryEmoji: 'invalid-word-emoji',
        primaryStyle: 'primary',
        showAsk: false,
        linkMode: 'url',
        linkLabel: 'Video Tutorial',
        linkEmoji: '📘',
        linkTarget: 'https://example.com/setup',
      },
    });
    const customBtns = resolveProductCardButtons(customProd, 'g1', guildCfg);
    expect(customBtns).toHaveLength(2);
    expect(customBtns[0]).toMatchObject({
      label: 'Download EXE',
      style: 'primary',
      emoji: '🎁', // fell back from invalid ASCII word cleanly
      customId: 'shop:claim:custom-ui',
    });
    expect(customBtns[1]).toMatchObject({
      label: 'Video Tutorial',
      style: 'link',
      url: 'https://example.com/setup',
    });

    // Hiding all buttons must still produce a valid Components V2 card without throwing
    const noBtnsProd = await client.productService!.upsertProduct('g1', {
      slug: 'display-only',
      title: 'DISPLAY ONLY',
      buttonConfig: {
        showPrimary: false,
        showAsk: false,
        linkMode: 'hidden',
      },
    });
    const noBtnsCard = buildProductCard(noBtnsProd, 'g1', guildCfg);
    expect(noBtnsCard.flags).toBe(MessageFlags.IsComponentsV2);
    expect(resolveProductCardButtons(noBtnsProd, 'g1', guildCfg)).toHaveLength(0);
  });

  it('stores .exe and .zip product builds permanently without altering extensions and verifies signed download tokens', async () => {
    const exeBytes = Buffer.from('MZ\x90\x00\x03\x00\x00\x00INDRA_FAKE_LOADER_BINARY', 'binary');
    const savedExe = await client.mediaService!.saveMedia({
      guildId: 'g1',
      filename: 'INDRA-Loader_v2.exe',
      mimeType: 'application/octet-stream',
      buffer: exeBytes,
      tag: 'package',
    });

    expect(savedExe.filename).toBe('indra-loader_v2.exe');
    expect(savedExe.tag).toBe('package');
    expect(savedExe.uri).toMatch(/^dbmedia:\/\/[a-f0-9]{12}\/indra-loader_v2\.exe$/);

    const loaded = await client.mediaService!.getMediaBinary(savedExe.id);
    expect(loaded?.buffer.equals(exeBytes)).toBe(true);

    const secret = 'super-secret-bridge-key';
    const token = createSignedDownloadToken(
      {
        assetId: savedExe.id,
        guildId: 'g1',
        productSlug: 'indra-loader',
        userId: 'user-123',
        ttlSeconds: 3600,
      },
      secret,
    );
    const verified = verifySignedDownloadToken(token, secret);
    expect(verified?.a).toBe(savedExe.id);
    expect(verified?.g).toBe('g1');
    expect(verifySignedDownloadToken(`${token}x`, secret)).toBeNull();
    expect(verifySignedDownloadToken(token, secret, Date.now() + 7200 * 1000)).toBeNull();
  });

  it('delivers Free .exe package directly in ephemeral reply, enforces requiredRoleId, grants role & falls back to signed link for >9.5MB builds', async () => {
    const exeBytes = Buffer.from('MZ\x90\x00FREE_LOADER_PAYLOAD', 'binary');
    const savedPkg = await client.mediaService!.saveMedia({
      guildId: 'g1',
      filename: 'INDRA_Free.exe',
      buffer: exeBytes,
      tag: 'package',
    });

    const freeProd = await client.productService!.upsertProduct('g1', {
      slug: 'free-loader',
      title: 'INDRA FREE LOADER',
      distributionMode: 'free',
      packageUrl: savedPkg.uri,
      packageNotes: 'Run as Administrator',
      grantRoleId: 'role-free-user',
      requiredRoleId: 'role-verified',
    });

    const roleGrantRole = { id: 'role-free-user', position: 5 };
    const botMember = {
      permissions: { has: () => true },
      roles: { highest: { position: 20 } },
    };
    const memberRoles = new Collection<string, { id: string }>();
    const addRoleMock = vi.fn().mockImplementation(async (r: { id: string }) => {
      memberRoles.set(r.id, r);
    });

    const mockGuild = {
      id: 'g1',
      name: 'DEV INDRA',
      client: { users: { fetch: vi.fn() } },
      members: {
        me: botMember,
        cache: new Collection([
          [
            'u-claimer',
            {
              id: 'u-claimer',
              roles: { cache: memberRoles, add: addRoleMock },
              user: { createDM: vi.fn() },
            },
          ],
        ]),
        fetchMe: vi.fn().mockResolvedValue(botMember),
        fetch: vi.fn().mockImplementation(async (uid: string) => ({
          id: uid,
          roles: { cache: memberRoles, add: addRoleMock },
        })),
      },
      roles: {
        cache: new Collection([['role-free-user', roleGrantRole]]),
        fetch: vi.fn().mockResolvedValue(roleGrantRole),
      },
      channels: { fetch: vi.fn().mockResolvedValue(null) },
    };

    // 1. Missing requiredRoleId -> politely blocked
    const deniedReply = vi.fn().mockResolvedValue(undefined);
    await handleShopButton(
      {
        inGuild: () => true,
        guildId: 'g1',
        guild: mockGuild,
        customId: 'shop:claim:free-loader',
        user: { id: 'u-claimer', tag: 'Claimer#1' },
        reply: deniedReply,
      } as unknown as ButtonInteraction,
      client,
    );
    expect(deniedReply).toHaveBeenCalledWith(
      expect.objectContaining({
        content: expect.stringContaining('role-verified'),
      }),
    );

    // 2. Grant required role -> claim succeeds with .exe attachment + grants role-free-user + logs DB delivery!
    memberRoles.set('role-verified', { id: 'role-verified' });
    const deferReplyMock = vi.fn().mockResolvedValue(undefined);
    const editReplyMock = vi.fn().mockResolvedValue(undefined);
    await handleShopButton(
      {
        inGuild: () => true,
        guildId: 'g1',
        guild: mockGuild,
        customId: 'shop:claim:free-loader',
        user: { id: 'u-claimer', tag: 'Claimer#1' },
        deferReply: deferReplyMock,
        editReply: editReplyMock,
      } as unknown as ButtonInteraction,
      client,
    );

    expect(deferReplyMock).toHaveBeenCalledWith({ flags: MessageFlags.Ephemeral });
    expect(editReplyMock).toHaveBeenCalledTimes(1);
    const editPayload = editReplyMock.mock.calls[0]![0] as {
      files?: Array<{ name: string; attachment: Buffer }>;
      components: unknown[];
    };
    expect(editPayload.files).toHaveLength(1);
    expect(editPayload.files![0]!.name).toBe('indra_free.exe');
    expect(addRoleMock).toHaveBeenCalledWith(roleGrantRole, expect.any(String));

    const logs = await client.deliveryService!.listGuildDeliveries('g1');
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      productSlug: 'free-loader',
      userId: 'u-claimer',
      deliveryType: 'free_claim',
      packageFilename: 'indra_free.exe',
      channelDelivered: true,
    });

    // 3. Large >9.5 MB package -> falls back cleanly to signed web download button with zero Discord file attach!
    process.env.PUBLIC_URL = 'https://sanu-3gf4.onrender.com';
    const bigBuffer = Buffer.alloc(MAX_DISCORD_ATTACHMENT_BYTES + 1024, 0x41);
    const bigPkg = await client.mediaService!.saveMedia({
      guildId: 'g1',
      filename: 'BIG_SUITE.zip',
      buffer: bigBuffer,
      tag: 'package',
    });
    const bigProd = await client.productService!.upsertProduct('g1', {
      ...freeProd,
      slug: 'big-suite',
      title: 'BIG SUITE',
      packageUrl: bigPkg.uri,
    });
    const bigEditReply = vi.fn().mockResolvedValue(undefined);
    const bigOutcome = await deliverProductToMember(client, {
      guild: mockGuild as never,
      product: bigProd,
      userId: 'u-claimer',
      deliveryType: 'free_claim',
      deliveredBy: 'self-claim',
      ephemeralInteraction: {
        editReply: bigEditReply,
      } as unknown as ButtonInteraction,
    });
    expect(bigOutcome.ok).toBe(true);
    expect(bigOutcome.usedSignedLink).toBe(true);
    const bigPayload = bigEditReply.mock.calls[0]![0] as {
      files?: unknown[];
      components: Array<{ toJSON(): unknown }>;
    };
    expect(bigPayload.files).toBeUndefined();
    expect(JSON.stringify(bigPayload.components.map((c) => c.toJSON()))).toContain(
      'https://sanu-3gf4.onrender.com/api/deliver/',
    );
  });

  it('fulfills Paid order from Web Dashboard (Mark Paid & Deliver + Re-Deliver) into open Ticket & DM', async () => {
    const zipBytes = Buffer.from('PK\x03\x04PAID_VIP_BUILD', 'binary');
    const paidPkg = await client.mediaService!.saveMedia({
      guildId: 'g1',
      filename: 'INDRA-VIP-v3.zip',
      buffer: zipBytes,
      tag: 'package',
    });

    await client.productService!.upsertProduct('g1', {
      slug: 'vip-panel',
      title: 'INDRA VIP PANEL',
      distributionMode: 'paid',
      deliveryTarget: 'ticket_and_dm',
      packageUrl: paidPkg.uri,
      packageNotes: 'Use your license key below.',
      grantRoleId: 'role-vip',
    });

    const ticket = await client.ticketService!.createTicket({
      guildId: 'g1',
      channelId: 'ch-ticket-99',
      userId: 'buyer-777',
      category: 'purchase',
      productSlug: 'vip-panel',
      planLabel: '30 Days — $25',
      paymentMethod: 'UPI',
    });

    const sendTicketMock = vi.fn().mockResolvedValue({ id: 'msg-ticket-deliv' });
    const sendProofMock = vi.fn().mockResolvedValue({ id: 'msg-proof-99' });
    const sendDmMock = vi.fn().mockResolvedValue({ id: 'msg-dm-99' });
    const addRoleMock = vi.fn().mockResolvedValue(undefined);
    const roleClients = { id: 'role-clients', position: 5 };
    const roleVip = { id: 'role-vip', position: 6 };
    const botMember = {
      permissions: { has: () => true },
      roles: { highest: { position: 20 } },
    };

    const mockGuild = {
      id: 'g1',
      name: 'DEV INDRA',
      ownerId: 'owner-1',
      client: {
        users: {
          fetch: vi.fn().mockResolvedValue({
            id: 'buyer-777',
            createDM: vi.fn().mockResolvedValue({ send: sendDmMock }),
          }),
        },
      },
      members: {
        me: botMember,
        fetchMe: vi.fn().mockResolvedValue(botMember),
        fetch: vi.fn().mockResolvedValue({
          id: 'buyer-777',
          user: {
            id: 'buyer-777',
            createDM: vi.fn().mockResolvedValue({ send: sendDmMock }),
          },
          roles: { cache: new Collection(), add: addRoleMock },
        }),
      },
      roles: {
        cache: new Collection([
          ['role-clients', roleClients],
          ['role-vip', roleVip],
        ]),
        fetch: vi.fn().mockImplementation(async (rid: string) =>
          rid === 'role-vip' ? roleVip : roleClients,
        ),
      },
      channels: {
        fetch: vi.fn().mockImplementation(async (cid: string) => {
          if (cid === 'ch-ticket-99') {
            return {
              id: 'ch-ticket-99',
              isTextBased: () => true,
              send: sendTicketMock,
            };
          }
          if (cid === '222222222222222222') {
            return {
              id: '222222222222222222',
              isTextBased: () => true,
              send: sendProofMock,
            };
          }
          return null;
        }),
      },
    };

    client.guilds.cache.set('g1', mockGuild as never);
    client.guilds.fetch = vi.fn().mockResolvedValue(mockGuild) as never;

    const granted = (await manageOrderFromDashboard(client, {
      guildId: 'g1',
      action: 'grant',
      userId: 'buyer-777',
      productSlug: 'vip-panel',
      planLabel: '30 Days',
      durationRaw: '30d',
      amountText: '$25',
      paymentMethod: 'UPI',
      postProof: true,
      ticketId: ticket.id,
      ticketChannelId: 'ch-ticket-99',
      licenseKey: 'KEY-INDRA-9988',
      deliverProduct: true,
      deliveryTarget: 'ticket_and_dm',
      deliveredByTag: 'IndraOwner',
    })) as { ok: boolean; order: schema.OrderRow; delivery: { ok: boolean; channelDelivered: boolean; dmDelivered: boolean } };

    expect(granted.ok).toBe(true);
    expect(granted.order.licenseKey).toBe('KEY-INDRA-9988');
    expect(granted.delivery.channelDelivered).toBe(true);
    expect(granted.delivery.dmDelivered).toBe(true);
    expect(sendTicketMock).toHaveBeenCalledWith(
      expect.objectContaining({
        files: [expect.objectContaining({ name: 'indra-vip-v3.zip' })],
      }),
    );
    expect(sendDmMock).toHaveBeenCalledWith(
      expect.objectContaining({
        files: [expect.objectContaining({ name: 'indra-vip-v3.zip' })],
      }),
    );
    expect(sendProofMock).toHaveBeenCalled();

    const updatedTicket = await client.ticketService!.getTicketById('g1', ticket.id);
    expect(updatedTicket?.status).toBe('claimed');

    // Re-deliver existing order in 1 click
    const redelivered = await manageOrderFromDashboard(client, {
      guildId: 'g1',
      action: 'deliver',
      orderId: granted.order.id,
      deliveryTarget: 'dm_only',
      deliveredByTag: 'IndraOwner',
    });
    expect(redelivered.ok).toBe(true);
    expect(sendDmMock).toHaveBeenCalledTimes(2);
  });
});
