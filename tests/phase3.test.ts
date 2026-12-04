import { PGlite } from '@electric-sql/pglite';
import {
  ChannelType,
  Collection,
  ComponentType,
  GatewayIntentBits,
  MessageFlags,
  OverwriteType,
  PermissionFlagsBits,
  PermissionsBitField,
  type AutocompleteInteraction,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type ModalSubmitInteraction,
  type StringSelectMenuInteraction,
} from 'discord.js';
import { drizzle } from 'drizzle-orm/pglite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  formatShopDetailsForModal,
  handleShopButton,
  handleShopModal,
  handleShopSelectMenu,
  parseShopDetailsFromModal,
  shopCommand,
} from '../src/commands/admin/shop.js';
import {
  handleTicketButton,
  handleTicketModal,
  handleTicketSelectMenu,
  ticketCommand,
} from '../src/commands/admin/ticket.js';
import type { BotDatabase } from '../src/db/client.js';
import { ensureSchema } from '../src/db/migrate.js';
import * as schema from '../src/db/schema.js';
import { GuildConfigService } from '../src/services/guildConfigService.js';
import { PanelService } from '../src/services/panelService.js';
import {
  formatFeaturesText,
  formatPlansText,
  parseFeaturesText,
  parsePlansText,
  ProductService,
} from '../src/services/productService.js';
import {
  buildTranscriptText,
  formatTicketNumber,
  MAX_OPEN_TICKETS_PER_USER,
  sanitizeTicketChannelName,
  TicketService,
} from '../src/services/ticketService.js';
import { openPrivateTicket } from '../src/services/ticketWorkflow.js';
import { BotClient } from '../src/types/bot.js';
import { buildPlanSelectionCard, buildProductCard } from '../src/utils/shopCards.js';
import {
  buildTicketControlCard,
  buildTicketPanelCard,
  buildTicketTranscriptLogCard,
  DEFAULT_TICKET_PANEL_CONFIG,
} from '../src/utils/ticketCards.js';

describe('Phase 3: Interactive Shop Showcase & Private Ticket Support System', () => {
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
    client.guildConfigService = new GuildConfigService(db);
    client.panelService = new PanelService(db);
    client.productService = new ProductService(db);
    client.ticketService = new TicketService(db);

    await client.guildConfigService.setChannelSlot('g1', 'ticket', 'ch-ticket-panel');
    await client.guildConfigService.setChannelSlot('g1', 'ticket_category', 'cat-support');
    await client.guildConfigService.setChannelSlot('g1', 'transcript', 'ch-transcript');
    await client.guildConfigService.setChannelSlot('g1', 'guide:requirements', 'ch-req');
    await client.guildConfigService.setChannelSlot('g1', 'shop:external-max', 'ch-shop-ext');
    await client.guildConfigService.setChannelSlot('g1', 'shop:internal-max', 'ch-shop-int');
    await client.guildConfigService.setChannelSlot('g1', 'shop:streamer-max', 'ch-shop-str');
    await client.guildConfigService.setChannelSlot('g1', 'shop:fps-booster', 'ch-shop-fps');
    await client.guildConfigService.setChannelSlot('g1', 'shop:projects', 'ch-shop-prj');
    await client.guildConfigService.addStaffRole('g1', 'role-staff');
    await client.guildConfigService.addStaffRole('g1', 'role-deleted-stale');
    await client.guildConfigService.setClientRole('g1', 'role-client');
  });

  afterEach(async () => {
    await pgClient.close();
  });

  it('parses shop plans/features and validates ProductService seeding, status updates & Shop/Ticket Components V2 cards', async () => {
    const parsedPlans = parsePlansText('7 Days | $12 ; 30 Days — $25\nLifetime : $55');
    expect(parsedPlans).toEqual([
      { label: '7 Days', price: '$12' },
      { label: '30 Days', price: '$25' },
      { label: 'Lifetime', price: '$55' },
    ]);
    expect(formatPlansText(parsedPlans)).toContain('7 Days | $12');

    const parsedFeatures = parseFeaturesText('• Feature A ; - Feature B\n* Feature C');
    expect(parsedFeatures).toEqual(['Feature A', 'Feature B', 'Feature C']);
    expect(formatFeaturesText(parsedFeatures)).toBe('Feature A\nFeature B\nFeature C');

    const seeded = await client.productService!.seedDefaultProducts('g1');
    expect(seeded).toHaveLength(5);

    const ext = (await client.productService!.getProduct('g1', 'external-max'))!;
    expect(ext.plansJson).toHaveLength(3);

    const detailsRoundTrip = parseShopDetailsFromModal(formatShopDetailsForModal(ext));
    expect(detailsRoundTrip.included).toBe(ext.included);
    expect(detailsRoundTrip.requirements).toBe(ext.requirements);
    expect(detailsRoundTrip.refundPolicy).toBe(ext.refundPolicy);

    const guildCfg = await client.guildConfigService!.getConfig('g1');
    const availableCard = buildProductCard(
      { ...ext, bannerUrl: 'https://example.com/demo.gif', thumbnailUrl: 'https://example.com/icon.png' },
      'g1',
      guildCfg,
    );
    expect(availableCard.flags).toBe(MessageFlags.IsComponentsV2);
    const availableJson = JSON.stringify(availableCard.components.map((c) => c.toJSON()));
    expect(availableJson).toContain('shop:buy:external-max');
    expect(availableJson).toContain('shop:ask:external-max');
    expect(availableJson).toContain('ch-req');
    expect(availableJson).toContain('https://example.com/demo.gif');

    const updatedOos = await client.productService!.setStatus('g1', 'external-max', 'out_of_stock', 'Restocking soon');
    const oosCard = buildProductCard(updatedOos, 'g1', guildCfg);
    const oosJson = JSON.stringify(oosCard.components.map((c) => c.toJSON()));
    expect(oosJson).toContain('OUT OF STOCK');
    expect(oosJson).toContain('"disabled":true');

    const selectorCard = buildPlanSelectionCard(ext);
    const selectorJson = JSON.stringify(selectorCard.components.map((c) => c.toJSON()));
    expect(selectorJson).toContain('shop:selectplan:external-max');

    const panelCard = buildTicketPanelCard(DEFAULT_TICKET_PANEL_CONFIG, ['role-staff']);
    const panelJson = JSON.stringify(panelCard.components.map((c) => c.toJSON()));
    expect(panelJson).toContain('ticket:panel:select');
    expect(panelJson).toContain('ticket:open:purchase');

    const transcriptCard = buildTicketTranscriptLogCard(
      {
        id: 1,
        guildId: 'g1',
        ticketNumber: 7,
        channelId: 'ch-t-7',
        userId: 'u1',
        category: 'purchase',
        productSlug: 'external-max',
        planLabel: 'Lifetime — $55',
        paymentMethod: 'UPI',
        notes: 'Ready to pay',
        status: 'closed',
        claimedBy: 'staff-1',
        transcriptText: 'hello',
        createdAt: new Date(),
        closedAt: new Date(),
      },
      {
        guildName: 'TEST',
        closedByTag: 'staff#0001',
        closeReason: 'Delivered',
        messageCount: 4,
        fileName: 'transcript-ticket-0007.txt',
      },
    );
    const transcriptJson = JSON.stringify(transcriptCard.components.map((c) => c.toJSON()));
    expect(transcriptJson).toContain(`"type":${ComponentType.File}`);
    expect(transcriptJson).toContain('attachment://transcript-ticket-0007.txt');

    const ctrlCard = buildTicketControlCard(
      {
        id: 1,
        guildId: 'g1',
        ticketNumber: 7,
        channelId: 'ch-t-7',
        userId: 'u1',
        category: 'purchase',
        productSlug: 'external-max',
        planLabel: 'Lifetime — $55',
        paymentMethod: 'UPI',
        notes: 'Ready to pay',
        status: 'open',
        claimedBy: null,
        transcriptText: null,
        createdAt: new Date(),
        closedAt: null,
      },
      'TEST',
    );
    const ctrlJson = JSON.stringify(ctrlCard.components.map((c) => c.toJSON()));
    expect(ctrlJson).toContain('ticket:claim:1');
    expect(ctrlJson).toContain('ticket:close:1');
  });

  it('handles /shop CRUD, autocomplete, modal edits, Buy Now flow & checkout modal launch', async () => {
    const channelSends = new Map<string, number>();
    const channelEdits = new Map<string, number>();
    const channelDeletes = new Map<string, number>();

    const fakeGuild = {
      id: 'g1',
      name: 'TEST',
      ownerId: 'owner-1',
      channels: {
        fetch: vi.fn(async (id: string) => ({
          isTextBased: () => true,
          send: vi.fn(async () => {
            channelSends.set(id, (channelSends.get(id) ?? 0) + 1);
            return { id: `msg-${id}-${channelSends.get(id)}` };
          }),
          messages: {
            fetch: vi.fn(async (msgId: string) => ({
              id: msgId,
              edit: vi.fn(async () => {
                channelEdits.set(id, (channelEdits.get(id) ?? 0) + 1);
              }),
              delete: vi.fn(async () => {
                channelDeletes.set(id, (channelDeletes.get(id) ?? 0) + 1);
              }),
            })),
          },
        })),
      },
    };

    const runShop = async (sub: string, opts: Record<string, unknown> = {}) => {
      const editReply = vi.fn().mockResolvedValue(undefined);
      const showModal = vi.fn().mockResolvedValue(undefined);
      const reply = vi.fn().mockResolvedValue(undefined);
      await shopCommand.execute(
        {
          inGuild: () => true,
          guild: fakeGuild,
          user: { id: 'owner-1' },
          memberPermissions: new PermissionsBitField([PermissionsBitField.Flags.Administrator]),
          member: { roles: [] },
          deferred: false,
          replied: false,
          deferReply: vi.fn().mockResolvedValue(undefined),
          editReply,
          showModal,
          reply,
          options: {
            getSubcommand: () => sub,
            getString: (k: string) => (opts[k] as string | undefined) ?? null,
            getAttachment: () => null,
            getChannel: () => (opts.channel as unknown) ?? null,
          },
        } as unknown as ChatInputCommandInteraction,
        client,
      );
      return {
        content: editReply.mock.calls[0]?.[0]?.content as string | undefined,
        showModal,
      };
    };

    const initOut = await runShop('init-defaults');
    expect(initOut.content).toContain('Initialized 5 default shop product(s)');
    expect(channelSends.get('ch-shop-ext')).toBe(1);
    expect(channelSends.get('ch-shop-prj')).toBe(1);

    // Custom create + invalid plans check
    const customCreate = await runShop('create', {
      slug: 'vip-pass',
      title: 'VIP PASS',
      plans: 'Lifetime | $99',
      channel: { id: 'ch-shop-vip' },
      features: 'Instant setup ; Priority queue',
    });
    expect(customCreate.content).toContain('**created**');
    expect(channelSends.get('ch-shop-vip')).toBe(1);

    // Status update edits existing card live
    const statusRes = await runShop('status', {
      slug: 'external-max',
      status: 'updating',
      promo: 'OB56 Update in progress',
    });
    expect(statusRes.content).toContain('**UPDATING**');
    expect(channelEdits.get('ch-shop-ext')).toBe(1);

    // Edit modal triggers & updates card live
    const editTrigger = await runShop('edit', { slug: 'external-max' });
    expect(editTrigger.showModal).toHaveBeenCalledTimes(1);

    const modalEditReply = vi.fn().mockResolvedValue(undefined);
    await handleShopModal(
      {
        customId: 'shop:edit:modal:external-max',
        inGuild: () => true,
        guild: fakeGuild,
        deferReply: vi.fn().mockResolvedValue(undefined),
        editReply: modalEditReply,
        fields: {
          getTextInputValue: (k: string) =>
            k === 'shop_title'
              ? 'INDRA EXTERNAL MAX V2'
              : k === 'shop_plans'
                ? '7 Days | $14\nLifetime | $60'
                : k === 'shop_features'
                  ? 'Aimbot\nESP'
                  : k === 'shop_delivery'
                    ? 'Instant'
                    : 'Included: Loader\nRequirements: Win 11\nPolicy: No refunds after key use',
        },
      } as unknown as ModalSubmitInteraction,
      client,
    );
    expect(modalEditReply.mock.calls[0]?.[0]?.content).toContain('**edited**');
    expect(channelEdits.get('ch-shop-ext')).toBe(2);

    // Restoring external-max to available allows Buy Now flow
    await runShop('status', { slug: 'external-max', status: 'available' });

    // Buy Now on multi-plan product shows ephemeral plan selector
    const buyReply = vi.fn().mockResolvedValue(undefined);
    await handleShopButton(
      {
        customId: 'shop:buy:external-max',
        inGuild: () => true,
        guildId: 'g1',
        reply: buyReply,
        showModal: vi.fn(),
      } as unknown as ButtonInteraction,
      client,
    );
    expect(buyReply).toHaveBeenCalledWith(
      expect.objectContaining({
        flags: [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral],
      }),
    );

    // Picking a plan opens Checkout Modal
    const planModalSpy = vi.fn().mockResolvedValue(undefined);
    await handleShopSelectMenu(
      {
        customId: 'shop:selectplan:external-max',
        inGuild: () => true,
        guildId: 'g1',
        values: ['1'],
        showModal: planModalSpy,
        reply: vi.fn(),
      } as unknown as StringSelectMenuInteraction,
      client,
    );
    expect(planModalSpy).toHaveBeenCalledTimes(1);
    expect(planModalSpy.mock.calls[0]?.[0]?.data?.custom_id).toBe('ticket:order:modal:external-max:1');

    // Buy Now on single-plan product (vip-pass) opens Checkout Modal directly
    const singlePlanModalSpy = vi.fn().mockResolvedValue(undefined);
    await handleShopButton(
      {
        customId: 'shop:buy:vip-pass',
        inGuild: () => true,
        guildId: 'g1',
        showModal: singlePlanModalSpy,
        reply: vi.fn(),
      } as unknown as ButtonInteraction,
      client,
    );
    expect(singlePlanModalSpy).toHaveBeenCalledTimes(1);

    // Autocomplete lists created products
    const acRespond = vi.fn().mockResolvedValue(undefined);
    await shopCommand.autocomplete!(
      {
        guildId: 'g1',
        options: { getFocused: () => 'vip' },
        respond: acRespond,
      } as unknown as AutocompleteInteraction,
      client,
    );
    expect(acRespond.mock.calls[0]?.[0]?.[0]?.value).toBe('vip-pass');

    // Delete product cleans DB + message
    const delOut = await runShop('delete', { slug: 'vip-pass' });
    expect(delOut.content).toContain('Deleted product `vip-pass`');
    expect(channelDeletes.get('ch-shop-vip')).toBe(1);
    expect(await client.productService!.getProduct('g1', 'vip-pass')).toBeNull();
  });

  it('handles full private ticket lifecycle (panel, buy checkout, overwrites, claim, close + transcript, reopen, delete & limits)', async () => {
    expect(formatTicketNumber(12)).toBe('0012');
    expect(sanitizeTicketChannelName(5, 'TeJ † (Root)!')).toBe('ticket-0005-tej-root');
    const transcriptSample = buildTranscriptText(
      [
        {
          createdAtMs: 1_700_000_000_000,
          authorTag: 'buyer#1234',
          authorId: 'u-buyer',
          isBot: false,
          content: 'Hi, paid via UPI',
          attachmentUrls: [],
        },
      ],
      { guildName: 'TEST', ticketNumber: 1, category: 'purchase', userId: 'u-buyer' },
    );
    expect(transcriptSample).toContain('TICKET #0001 TRANSCRIPT');
    expect(transcriptSample).toContain('Hi, paid via UPI');

    await client.productService!.seedDefaultProducts('g1');

    const createdChannels = new Map<string, Record<string, unknown>>();
    const transcriptSends: unknown[] = [];
    const panelSends: unknown[] = [];
    let channelSeq = 0;

    const makeChannelObj = (id: string, name: string, isLogOrPanel = false) => {
      const pinnedControlMsg = {
        id: `ctrl-${id}`,
        author: { id: 'bot-1' },
        flags: new Set([MessageFlags.IsComponentsV2]),
        edit: vi.fn().mockResolvedValue(undefined),
      };
      const overwritesEdit = vi.fn().mockResolvedValue(undefined);
      const overwritesDelete = vi.fn().mockResolvedValue(undefined);
      const setName = vi.fn().mockResolvedValue(undefined);
      const deleteFn = vi.fn().mockResolvedValue(undefined);
      const sendFn = vi.fn(async (payload: unknown) => {
        if (id === 'ch-transcript') {
          transcriptSends.push(payload);
        } else if (id === 'ch-ticket-panel') {
          panelSends.push(payload);
        }
        return {
          id: `msg-${id}`,
          pin: vi.fn().mockResolvedValue(undefined),
        };
      });

      const obj = {
        id,
        name,
        type: ChannelType.GuildText,
        isTextBased: () => true,
        send: sendFn,
        setName,
        delete: deleteFn,
        permissionOverwrites: {
          edit: overwritesEdit,
          delete: overwritesDelete,
        },
        messages: {
          fetchPinned: vi.fn(async () => new Collection([['ctrl', pinnedControlMsg]])),
          fetch: vi.fn(async () =>
            isLogOrPanel
              ? { id: 'panel-msg-1', edit: vi.fn().mockResolvedValue(undefined) }
              : new Collection([
                  [
                    'm1',
                    {
                      id: 'm1',
                      createdTimestamp: Date.now(),
                      author: { id: 'u-buyer', tag: 'buyer#1', bot: false },
                      content: 'Hello support!',
                      attachments: new Collection(),
                    },
                  ],
                ]),
          ),
        },
        _pinnedEdit: pinnedControlMsg.edit,
        _overwritesEdit: overwritesEdit,
        _overwritesDelete: overwritesDelete,
      };
      return obj;
    };

    const panelChan = makeChannelObj('ch-ticket-panel', 'ticket', true);
    const transcriptChan = makeChannelObj('ch-transcript', 'transcripts', true);

    const channelsCreateSpy = vi.fn(async (opts: Record<string, unknown>) => {
      channelSeq += 1;
      const cid = `ch-ticket-${channelSeq}`;
      const ch = makeChannelObj(cid, opts.name as string);
      createdChannels.set(cid, { opts, ch });
      return ch;
    });

    const fakeGuild = {
      id: 'g1',
      name: 'TEST',
      ownerId: 'owner-1',
      roles: {
        everyone: { id: 'role-everyone' },
        cache: new Collection([['role-staff', { id: 'role-staff', name: 'Staff' }]]),
        fetch: vi.fn(async (rid: string) =>
          rid === 'role-staff' ? { id: 'role-staff', name: 'Staff' } : null,
        ),
      },
      members: {
        me: {
          id: 'bot-1',
          permissions: new PermissionsBitField([
            PermissionFlagsBits.ManageChannels,
            PermissionFlagsBits.ManageMessages,
          ]),
        },
        fetchMe: vi.fn(async () => fakeGuild.members.me),
      },
      channels: {
        create: channelsCreateSpy,
        fetch: vi.fn(async (id: string) => {
          if (id === 'ch-ticket-panel') return panelChan;
          if (id === 'ch-transcript') return transcriptChan;
          if (id === 'cat-support') return { id: 'cat-support', type: ChannelType.GuildCategory };
          return createdChannels.get(id)?.ch ?? null;
        }),
      },
    };

    Object.defineProperty(client, 'user', { value: { id: 'bot-1', tag: 'SANU#0618' } });

    // 1. /ticket panel posts panel in #TICKET
    const panelReply = vi.fn().mockResolvedValue(undefined);
    await ticketCommand.execute(
      {
        inGuild: () => true,
        guild: fakeGuild,
        guildId: 'g1',
        user: { id: 'owner-1', tag: 'owner#1' },
        memberPermissions: new PermissionsBitField([PermissionsBitField.Flags.Administrator]),
        member: { roles: [] },
        deferred: false,
        replied: false,
        deferReply: vi.fn().mockResolvedValue(undefined),
        editReply: panelReply,
        reply: vi.fn(),
        options: {
          getSubcommand: () => 'panel',
          getString: (k: string) => (k === 'accent' ? 'cyan' : null),
          getAttachment: () => null,
        },
      } as unknown as ChatInputCommandInteraction,
      client,
    );
    expect(panelSends).toHaveLength(1);
    expect(panelReply.mock.calls[0]?.[0]?.content).toContain('**created**');

    // 2. Selecting ticket panel dropdown shows Create Ticket modal
    const showCreateModal = vi.fn().mockResolvedValue(undefined);
    await handleTicketSelectMenu({
      customId: 'ticket:panel:select',
      values: ['support'],
      showModal: showCreateModal,
    } as unknown as StringSelectMenuInteraction);
    expect(showCreateModal).toHaveBeenCalledTimes(1);

    // 3. Submit shop checkout modal (ticket:order:modal:external-max:1) -> creates private ticket #0001
    const checkoutReply = vi.fn().mockResolvedValue(undefined);
    await handleTicketModal(
      {
        customId: 'ticket:order:modal:external-max:1',
        inGuild: () => true,
        guild: fakeGuild,
        user: { id: 'u-buyer', username: 'BuyerOne', tag: 'BuyerOne#0001' },
        deferReply: vi.fn().mockResolvedValue(undefined),
        editReply: checkoutReply,
        fields: {
          getTextInputValue: (k: string) => (k === 'order_payment' ? 'UPI' : 'Need Win 11 build'),
        },
      } as unknown as ModalSubmitInteraction,
      client,
    );
    expect(checkoutReply.mock.calls[0]?.[0]?.content).toContain('#0001');
    const ticket1Record = createdChannels.get('ch-ticket-1')!;
    const overwrites = (ticket1Record.opts as { permissionOverwrites: Array<{ id: string; type: number }> })
      .permissionOverwrites;
    expect(overwrites.some((o) => o.id === 'role-everyone')).toBe(true);
    expect(overwrites.some((o) => o.id === 'u-buyer' && o.type === OverwriteType.Member)).toBe(true);
    expect(overwrites.some((o) => o.id === 'role-staff')).toBe(true);
    expect(overwrites.some((o) => o.id === 'role-deleted-stale')).toBe(false);

    // Duplicate open product ticket blocked cleanly
    const dupOrder = await openPrivateTicket({
      guild: fakeGuild as never,
      client,
      user: { id: 'u-buyer', username: 'BuyerOne' },
      category: 'purchase',
      productSlug: 'external-max',
    });
    expect(dupOrder.ok).toBe(false);

    // 4. Non-staff member cannot Claim ticket
    const nonStaffClaimReply = vi.fn().mockResolvedValue(undefined);
    await handleTicketButton(
      {
        customId: 'ticket:claim:1',
        inGuild: () => true,
        guild: fakeGuild,
        guildId: 'g1',
        channelId: 'ch-ticket-1',
        channel: ticket1Record.ch,
        user: { id: 'u-buyer', tag: 'BuyerOne#0001' },
        memberPermissions: new PermissionsBitField([]),
        member: { roles: [] },
        deferReply: vi.fn().mockResolvedValue(undefined),
        editReply: nonStaffClaimReply,
        reply: vi.fn(),
      } as unknown as ButtonInteraction,
      client,
    );
    expect(nonStaffClaimReply.mock.calls[0]?.[0]?.content).toContain('Only Staff/Admins');

    // 5. Staff role claims ticket & edits pinned control card
    const staffClaimReply = vi.fn().mockResolvedValue(undefined);
    await handleTicketButton(
      {
        customId: 'ticket:claim:1',
        inGuild: () => true,
        guild: fakeGuild,
        guildId: 'g1',
        channelId: 'ch-ticket-1',
        channel: ticket1Record.ch,
        user: { id: 'u-staff', tag: 'StaffOne#0001' },
        memberPermissions: new PermissionsBitField([]),
        member: { roles: ['role-staff'] },
        deferReply: vi.fn().mockResolvedValue(undefined),
        editReply: staffClaimReply,
        reply: vi.fn(),
      } as unknown as ButtonInteraction,
      client,
    );
    expect(staffClaimReply.mock.calls[0]?.[0]?.content).toContain('Claimed Ticket #0001');
    const claimedRow = await client.ticketService!.getTicketById('g1', 1);
    expect(claimedRow?.status).toBe('claimed');
    expect(claimedRow?.claimedBy).toBe('u-staff');
    expect((ticket1Record.ch as { _pinnedEdit: ReturnType<typeof vi.fn> })._pinnedEdit).toHaveBeenCalledTimes(1);

    // 6. Staff adds & removes user + tries removing owner (blocked) + renames channel
    const runStaffCmd = async (sub: string, opts: Record<string, unknown> = {}) => {
      const editReply = vi.fn().mockResolvedValue(undefined);
      await ticketCommand.execute(
        {
          inGuild: () => true,
          guild: fakeGuild,
          guildId: 'g1',
          channelId: 'ch-ticket-1',
          channel: ticket1Record.ch,
          user: { id: 'u-staff', tag: 'StaffOne#0001' },
          memberPermissions: new PermissionsBitField([]),
          member: { roles: ['role-staff'] },
          deferred: false,
          replied: false,
          deferReply: vi.fn().mockResolvedValue(undefined),
          editReply,
          reply: vi.fn(),
          options: {
            getSubcommand: () => sub,
            getUser: () => opts.user,
            getString: () => (opts.str as string | undefined) ?? null,
            getAttachment: () => null,
          },
        } as unknown as ChatInputCommandInteraction,
        client,
      );
      return editReply.mock.calls[0]?.[0];
    };

    await runStaffCmd('add', { user: { id: 'u-helper' } });
    expect((ticket1Record.ch as { _overwritesEdit: ReturnType<typeof vi.fn> })._overwritesEdit).toHaveBeenCalled();

    const removeOwnerRes = await runStaffCmd('remove', { user: { id: 'u-buyer' } });
    expect(removeOwnerRes.content).toContain('cannot remove the ticket owner');

    await runStaffCmd('rename', { str: 'priority vip' });
    expect((ticket1Record.ch as { setName: ReturnType<typeof vi.fn> }).setName).toHaveBeenCalledWith(
      'ticket-0001-priority-vip',
      expect.any(String),
    );

    // 7. Close ticket modal -> saves transcript to DB, uploads to #transcript, locks buyer
    const closeReply = vi.fn().mockResolvedValue(undefined);
    await handleTicketModal(
      {
        customId: 'ticket:close:modal:1',
        inGuild: () => true,
        guild: fakeGuild,
        channelId: 'ch-ticket-1',
        channel: ticket1Record.ch,
        user: { id: 'u-buyer', tag: 'BuyerOne#0001' },
        memberPermissions: new PermissionsBitField([]),
        member: { roles: [] },
        deferReply: vi.fn().mockResolvedValue(undefined),
        editReply: closeReply,
        fields: { getTextInputValue: () => 'Order delivered!' },
      } as unknown as ModalSubmitInteraction,
      client,
    );
    expect(closeReply.mock.calls[0]?.[0]?.content).toContain('archived to <#ch-transcript>');
    expect(transcriptSends).toHaveLength(1);
    const closedRow = await client.ticketService!.getTicketById('g1', 1);
    expect(closedRow?.status).toBe('closed');
    expect(closedRow?.transcriptText).toContain('Hello support!');

    // 8. Reopen ticket -> restores access & claimed status
    const reopenReply = vi.fn().mockResolvedValue(undefined);
    await handleTicketButton(
      {
        customId: 'ticket:reopen:1',
        inGuild: () => true,
        guild: fakeGuild,
        guildId: 'g1',
        channelId: 'ch-ticket-1',
        channel: ticket1Record.ch,
        user: { id: 'u-staff', tag: 'StaffOne#0001' },
        memberPermissions: new PermissionsBitField([]),
        member: { roles: ['role-staff'] },
        deferReply: vi.fn().mockResolvedValue(undefined),
        editReply: reopenReply,
        reply: vi.fn(),
      } as unknown as ButtonInteraction,
      client,
    );
    expect((await client.ticketService!.getTicketById('g1', 1))?.status).toBe('claimed');

    // 9. Open ticket limit enforcement (MAX_OPEN_TICKETS_PER_USER = 3)
    for (let i = 2; i <= MAX_OPEN_TICKETS_PER_USER; i += 1) {
      const res = await openPrivateTicket({
        guild: fakeGuild as never,
        client,
        user: { id: 'u-buyer', username: 'BuyerOne' },
        category: 'support',
      });
      expect(res.ok).toBe(true);
    }
    const overLimit = await openPrivateTicket({
      guild: fakeGuild as never,
      client,
      user: { id: 'u-buyer', username: 'BuyerOne' },
      category: 'billing',
    });
    expect(overLimit.ok).toBe(false);
    if (!overLimit.ok) {
      expect(overLimit.reason).toContain('3 open tickets');
    }

    // 10. Stats command & channel deletion cleanup
    const statsCard = await runStaffCmd('stats');
    expect(JSON.stringify(statsCard.components.map((c: { toJSON: () => unknown }) => c.toJSON()))).toContain(
      'All-Time Total:',
    );

    const deleteBtnReply = vi.fn().mockResolvedValue(undefined);
    await handleTicketButton(
      {
        customId: 'ticket:delete:1',
        inGuild: () => true,
        guild: fakeGuild,
        guildId: 'g1',
        channelId: 'ch-ticket-1',
        channel: ticket1Record.ch,
        user: { id: 'u-staff', tag: 'StaffOne#0001' },
        memberPermissions: new PermissionsBitField([]),
        member: { roles: ['role-staff'] },
        deferReply: vi.fn().mockResolvedValue(undefined),
        editReply: deleteBtnReply,
        reply: vi.fn(),
      } as unknown as ButtonInteraction,
      client,
    );
    expect(await client.ticketService!.getTicketById('g1', 1)).toBeNull();
    expect((ticket1Record.ch as { delete: ReturnType<typeof vi.fn> }).delete).toHaveBeenCalledTimes(1);

    // 11. Failure cleanup: if guild.channels.create throws, DB ticket row is rolled back cleanly
    channelsCreateSpy.mockRejectedValueOnce(new Error('Discord API outage'));
    await expect(
      openPrivateTicket({
        guild: fakeGuild as never,
        client,
        user: { id: 'u-buyer2', username: 'BuyerTwo' },
        category: 'support',
      }),
    ).rejects.toThrow('Discord API outage');
    expect(await client.ticketService!.listOpenTicketsForUser('g1', 'u-buyer2')).toHaveLength(0);
  });
});
