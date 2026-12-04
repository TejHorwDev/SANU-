import { PGlite } from '@electric-sql/pglite';
import {
  Collection,
  GatewayIntentBits,
  MessageFlags,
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
import { clientCommand } from '../src/commands/admin/client.js';
import { proofCommand } from '../src/commands/admin/proof.js';
import { handleTicketButton, handleTicketModal } from '../src/commands/admin/ticket.js';
import {
  handleReviewButton,
  handleReviewModal,
  handleReviewSelectMenu,
  reviewCommand,
} from '../src/commands/general/review.js';
import type { BotDatabase } from '../src/db/client.js';
import { ensureSchema } from '../src/db/migrate.js';
import * as schema from '../src/db/schema.js';
import { GuildConfigService } from '../src/services/guildConfigService.js';
import { OrderService, parseOrderDuration } from '../src/services/orderService.js';
import { runOrderExpirySweep } from '../src/services/orderWorkflow.js';
import { PanelService } from '../src/services/panelService.js';
import { ProductService } from '../src/services/productService.js';
import { ReviewService } from '../src/services/reviewService.js';
import { TicketService } from '../src/services/ticketService.js';
import { BotClient } from '../src/types/bot.js';
import {
  buildClientOrdersCard,
  buildClientReviewCard,
  buildOrderCompletedNoticeCard,
  buildPaymentProofCard,
  buildReviewPanelCard,
  DEFAULT_REVIEW_PANEL_CONFIG,
} from '../src/utils/phase4Cards.js';

describe('Phase 4: Payment Proof, Client Orders, Expiry Role Sync & Reviews', () => {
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
    client.orderService = new OrderService(db);
    client.reviewService = new ReviewService(db);

    await client.guildConfigService.setChannelSlot('g1', 'payment_proof', 'ch-proof');
    await client.guildConfigService.setChannelSlot('g1', 'review', 'ch-review');
    await client.guildConfigService.setChannelSlot('g1', 'review_submit', 'ch-leave-review');
    await client.guildConfigService.setClientRole('g1', 'role-clients');
    await client.guildConfigService.addStaffRole('g1', 'role-staff');
    await client.productService.seedDefaultProducts('g1');
  });

  afterEach(async () => {
    await pgClient.close();
  });

  it('parses license durations safely and renders all Phase 4 Components V2 cards', async () => {
    const base = new Date('2026-01-01T00:00:00Z');
    const d30 = parseOrderDuration('30d', base);
    expect(d30.ok).toBe(true);
    if (d30.ok) {
      expect(d30.expiresAt?.toISOString()).toBe('2026-01-31T00:00:00.000Z');
    }

    const life = parseOrderDuration('lifetime', base);
    expect(life).toEqual({ ok: true, expiresAt: null, label: 'Lifetime / No Expiry' });

    expect(parseOrderDuration('-5d', base).ok).toBe(false);
    expect(parseOrderDuration('99999d', base).ok).toBe(false);
    expect(parseOrderDuration('invalid', base).ok).toBe(false);

    const proofCard = buildPaymentProofCard({
      guildName: 'TEST',
      buyerUserId: 'u-1',
      productTitle: 'INDRA EXTERNAL MAX',
      productSlug: 'external-max',
      planLabel: 'Lifetime License',
      amountText: '$55',
      paymentMethod: 'UPI',
      proofUrl: 'https://example.com/receipt.png',
      anonymous: true,
      verifiedByTag: 'Admin#0001',
    });
    const proofJson = JSON.stringify(proofCard.components.map((c) => c.toJSON()));
    expect(proofJson).toContain('Anonymous Verified Customer');
    expect(proofJson).not.toContain('u-1');
    expect(proofJson).toContain('https://example.com/receipt.png');

    const panelCard = buildReviewPanelCard(
      DEFAULT_REVIEW_PANEL_CONFIG,
      { total: 2, verifiedCount: 1, average: 4.5, counts: { 1: 0, 2: 0, 3: 0, 4: 1, 5: 1 } },
      'TEST',
    );
    expect(JSON.stringify(panelCard.components.map((c) => c.toJSON()))).toContain('4.50 / 5.0');

    const reviewCard = buildClientReviewCard({
      review: {
        id: 1,
        guildId: 'g1',
        userId: 'u-1',
        productSlug: 'external-max',
        rating: 5,
        comment: 'Smooth setup and fast support!',
        verifiedBuyer: true,
        messageId: null,
        createdAt: new Date(),
      },
      productTitle: 'INDRA EXTERNAL MAX',
      authorName: 'Buyer',
      authorAvatarUrl: 'https://cdn.discordapp.com/embed/avatars/0.png',
      guildName: 'TEST',
    });
    expect(JSON.stringify(reviewCard.components.map((c) => c.toJSON()))).toContain('Verified Client');

    const ordersCard = buildClientOrdersCard({
      title: 'Licenses',
      subtitle: 'ID: u-1',
      orders: [],
      guildName: 'TEST',
    });
    expect(ordersCard.flags).toBe(MessageFlags.IsComponentsV2);

    const completeNotice = buildOrderCompletedNoticeCard({
      userId: 'u-1',
      order: {
        id: 1,
        guildId: 'g1',
        userId: 'u-1',
        productSlug: 'external-max',
        planLabel: '30 Days',
        amountText: '$25',
        paymentMethod: 'UPI',
        ticketId: 10,
        proofMessageId: null,
        status: 'active',
        expiresAt: null,
        createdAt: new Date(),
      },
      roleGranted: true,
      guildName: 'TEST',
    });
    expect(JSON.stringify(completeNotice.components.map((c) => c.toJSON()))).toContain(
      'review:for:external-max',
    );
  });

  it('handles /proof post, /client grant, renew, multi-order revoke safety, /client info & expiry sweep', async () => {
    const memberRoles = new Map<string, Set<string>>();
    const proofSends: unknown[] = [];
    let botHighestPosition = 10;

    const getRoleSet = (uid: string) => {
      let s = memberRoles.get(uid);
      if (!s) {
        s = new Set<string>();
        memberRoles.set(uid, s);
      }
      return s;
    };

    const fakeGuild = {
      id: 'g1',
      name: 'TEST',
      ownerId: 'owner-1',
      roles: {
        cache: new Collection([['role-clients', { id: 'role-clients', name: 'CLIENTS', position: 5 }]]),
        fetch: vi.fn(async (rid: string) =>
          rid === 'role-clients' ? { id: 'role-clients', name: 'CLIENTS', position: 5 } : null,
        ),
      },
      members: {
        me: {
          id: 'bot-1',
          permissions: new PermissionsBitField([PermissionFlagsBits.ManageRoles]),
          roles: {
            highest: {
              get position() {
                return botHighestPosition;
              },
            },
          },
        },
        fetchMe: vi.fn(async () => fakeGuild.members.me),
        fetch: vi.fn(async (uid: string) => {
          const rolesSet = getRoleSet(uid);
          return {
            id: uid,
            roles: {
              cache: { has: (r: string) => rolesSet.has(r) },
              add: vi.fn(async (role: { id: string }) => {
                rolesSet.add(role.id);
              }),
              remove: vi.fn(async (role: { id: string }) => {
                rolesSet.delete(role.id);
              }),
            },
          };
        }),
      },
      channels: {
        fetch: vi.fn(async (cid: string) => ({
          id: cid,
          isTextBased: () => true,
          send: vi.fn(async (payload: unknown) => {
            if (cid === 'ch-proof') proofSends.push(payload);
            return { id: `proof-msg-${proofSends.length}` };
          }),
        })),
      },
    };

    Object.defineProperty(client, 'guilds', {
      value: {
        fetch: vi.fn(async (gid: string) => (gid === 'g1' ? fakeGuild : null)),
      },
    });

    // 1. /proof post with autocomplete
    const proofAc = vi.fn().mockResolvedValue(undefined);
    await proofCommand.autocomplete!(
      {
        guildId: 'g1',
        options: { getFocused: () => 'ext' },
        respond: proofAc,
      } as unknown as AutocompleteInteraction,
      client,
    );
    expect((proofAc.mock.calls[0]?.[0] as Array<{ value: string }>).some((c) => c.value === 'external-max')).toBe(
      true,
    );

    const proofReply = vi.fn().mockResolvedValue(undefined);
    await proofCommand.execute(
      {
        inGuild: () => true,
        guild: fakeGuild,
        user: { id: 'u-staff', tag: 'Staff#1' },
        memberPermissions: new PermissionsBitField([]),
        member: { roles: ['role-staff'] },
        deferred: false,
        replied: false,
        deferReply: vi.fn().mockResolvedValue(undefined),
        editReply: proofReply,
        reply: vi.fn(),
        options: {
          getSubcommand: () => 'post',
          getString: (k: string) =>
            k === 'product'
              ? 'external-max'
              : k === 'plan'
                ? '30 Days'
                : k === 'amount'
                  ? '$25'
                  : null,
          getUser: () => ({ id: 'u-buyer' }),
          getAttachment: () => null,
          getBoolean: () => false,
        },
      } as unknown as ChatInputCommandInteraction,
      client,
    );
    expect(proofSends).toHaveLength(1);
    expect(proofReply.mock.calls[0]?.[0]?.content).toContain('<#ch-proof>');

    const runClient = async (
      sub: string,
      opts: {
        str?: Record<string, string | null>;
        bool?: Record<string, boolean | null>;
        int?: Record<string, number | null>;
        targetUser?: { id: string; username?: string; displayAvatarURL?: () => string };
        callerId?: string;
        callerRoles?: string[];
      } = {},
    ) => {
      const editReply = vi.fn().mockResolvedValue(undefined);
      await clientCommand.execute(
        {
          inGuild: () => true,
          guild: fakeGuild,
          user: {
            id: opts.callerId ?? 'u-staff',
            username: 'Caller',
            tag: 'Caller#0001',
            displayAvatarURL: () => 'https://cdn.discordapp.com/embed/avatars/0.png',
          },
          memberPermissions: new PermissionsBitField([]),
          member: { roles: opts.callerRoles ?? ['role-staff'] },
          deferred: false,
          replied: false,
          deferReply: vi.fn().mockResolvedValue(undefined),
          editReply,
          reply: vi.fn(),
          options: {
            getSubcommand: () => sub,
            getUser: () => opts.targetUser ?? null,
            getString: (k: string) => opts.str?.[k] ?? null,
            getInteger: (k: string) => opts.int?.[k] ?? null,
            getBoolean: (k: string) => opts.bool?.[k] ?? null,
            getAttachment: () => null,
          },
        } as unknown as ChatInputCommandInteraction,
        client,
      );
      return editReply.mock.calls[0]?.[0];
    };

    // 2. Grant Order #1 (with post_proof: true) -> assigns role & logs proof
    const grant1 = await runClient('grant', {
      targetUser: { id: 'u-buyer' },
      str: { product: 'external-max', plan: '30 Days', duration: '30d', amount: '$25', payment_method: 'UPI' },
      bool: { post_proof: true },
    });
    expect(grant1.content).toContain('Order **#1**');
    expect(grant1.content).toContain('<#ch-proof>');
    expect(getRoleSet('u-buyer').has('role-clients')).toBe(true);
    expect(proofSends).toHaveLength(2);

    // 3. Grant Order #2 (Lifetime) to same user; verify hierarchy warning cleanly degrades without failing order
    botHighestPosition = 2;
    const grant2 = await runClient('grant', {
      targetUser: { id: 'u-buyer' },
      str: { product: 'fps-booster', plan: 'Lifetime', duration: 'lifetime' },
      bool: { post_proof: false },
    });
    expect(grant2.content).toContain('Order **#2**');
    expect(grant2.content).toContain('Role warning');
    botHighestPosition = 10;

    // 4. Renew Order #1 -> extends expiration by +7d
    const beforeRenew = (await client.orderService!.getOrderById('g1', 1))!.expiresAt!;
    const renewOut = await runClient('renew', {
      targetUser: { id: 'u-buyer' },
      int: { order_id: 1 },
      str: { duration: '7d' },
    });
    expect(renewOut.content).toContain('Renewed Order **#1**');
    const afterRenew = (await client.orderService!.getOrderById('g1', 1))!.expiresAt!;
    expect(afterRenew.getTime() - beforeRenew.getTime()).toBeCloseTo(7 * 86_400_000, -2);

    // 5. Revoke Order #1 -> user still has Order #2 active so role stays!
    const revoke1 = await runClient('revoke', {
      targetUser: { id: 'u-buyer' },
      int: { order_id: 1 },
      str: { reason: 'Upgraded' },
    });
    expect(revoke1.content).toContain('kept Client role');
    expect(getRoleSet('u-buyer').has('role-clients')).toBe(true);

    // Revoke Order #2 -> now 0 active orders left -> role removed!
    const revoke2 = await runClient('revoke', {
      targetUser: { id: 'u-buyer' },
      int: { order_id: 2 },
    });
    expect(revoke2.content).toContain('Removed Client role');
    expect(getRoleSet('u-buyer').has('role-clients')).toBe(false);

    // 6. Regular member can check self /client info, blocked from checking others
    const selfInfo = await runClient('info', {
      callerId: 'u-buyer',
      callerRoles: [],
    });
    expect(selfInfo.flags).toBe(MessageFlags.IsComponentsV2);
    const otherBlocked = await runClient('info', {
      targetUser: { id: 'u-other' },
      callerId: 'u-buyer',
      callerRoles: [],
    });
    expect(otherBlocked.content).toContain('Only Staff/Admins');

    // 7. Auto-expiry sweep marks past-due order expired and cleans Client role
    await client.orderService!.createOrder({
      guildId: 'g1',
      userId: 'u-exp',
      productSlug: 'internal-max',
      planLabel: '7 Days',
      expiresAt: new Date(Date.now() - 60_000),
    });
    getRoleSet('u-exp').add('role-clients');

    const sweepRes = await runOrderExpirySweep(client);
    expect(sweepRes).toEqual({ expiredCount: 1, rolesRemoved: 1 });
    expect(getRoleSet('u-exp').has('role-clients')).toBe(false);
    expect(await client.orderService!.getOrderById('g1', 3)).toMatchObject({ status: 'expired' });
  });

  it('connects Ticket Order Completion -> Verified Buyer Badge -> #CLIENT-REVIEW Panel Sync & Moderation', async () => {
    const ticketChanSends: unknown[] = [];
    const leaveReviewSends: unknown[] = [];
    const reviewChanSends: unknown[] = [];
    const reviewPanelEdits: unknown[] = [];
    const reviewDeletedMsgs: string[] = [];
    const proofSends: unknown[] = [];
    const memberRoles = new Set<string>();

    const ticketChanObj = {
      id: 'ch-ticket-1',
      isTextBased: () => true,
      send: vi.fn(async (p: unknown) => {
        ticketChanSends.push(p);
        return { id: 'ticket-msg-1' };
      }),
    };

    const fakeGuild = {
      id: 'g1',
      name: 'TEST',
      ownerId: 'owner-1',
      roles: {
        cache: new Collection([['role-clients', { id: 'role-clients', name: 'CLIENTS', position: 5 }]]),
        fetch: vi.fn(async (rid: string) =>
          rid === 'role-clients' ? { id: 'role-clients', name: 'CLIENTS', position: 5 } : null,
        ),
      },
      members: {
        me: {
          id: 'bot-1',
          permissions: new PermissionsBitField([PermissionFlagsBits.ManageRoles]),
          roles: { highest: { position: 10 } },
        },
        fetchMe: vi.fn(async () => fakeGuild.members.me),
        fetch: vi.fn(async (uid: string) => ({
          id: uid,
          roles: {
            cache: { has: (r: string) => memberRoles.has(r) },
            add: vi.fn(async (r: { id: string }) => {
              memberRoles.add(r.id);
            }),
          },
        })),
      },
      channels: {
        fetch: vi.fn(async (cid: string) => ({
          id: cid,
          isTextBased: () => true,
          send: vi.fn(async (p: unknown) => {
            if (cid === 'ch-leave-review') {
              leaveReviewSends.push(p);
              return { id: `panel-msg-${leaveReviewSends.length}` };
            }
            if (cid === 'ch-review') {
              reviewChanSends.push(p);
              return { id: `rev-msg-${reviewChanSends.length}` };
            }
            if (cid === 'ch-proof') {
              proofSends.push(p);
              return { id: `proof-msg-${proofSends.length}` };
            }
            return { id: `msg-${cid}` };
          }),
          messages: {
            fetch: vi.fn(async (msgId: string) => ({
              id: msgId,
              edit: vi.fn(async (p: unknown) => {
                reviewPanelEdits.push(p);
              }),
              delete: vi.fn(async () => {
                reviewDeletedMsgs.push(msgId);
              }),
            })),
          },
        })),
      },
    };

    // 1. Seed a purchase ticket
    const ticket = await client.ticketService!.createTicket({
      guildId: 'g1',
      channelId: 'ch-ticket-1',
      userId: 'u-buyer',
      category: 'purchase',
      productSlug: 'streamer-max',
      planLabel: '30 Days Creator Pass — $35',
      paymentMethod: 'PayPal',
    });

    // Non-staff blocked from clicking Complete Order button
    const nonStaffComplete = vi.fn().mockResolvedValue(undefined);
    await handleTicketButton(
      {
        customId: `ticket:complete:${ticket.id}`,
        inGuild: () => true,
        guild: fakeGuild,
        guildId: 'g1',
        user: { id: 'u-buyer' },
        memberPermissions: new PermissionsBitField([]),
        member: { roles: [] },
        reply: nonStaffComplete,
      } as unknown as ButtonInteraction,
      client,
    );
    expect(nonStaffComplete.mock.calls[0]?.[0]?.content).toContain('Only Staff/Admins');

    // Staff clicks Complete Order -> modal launches
    const showCompleteModal = vi.fn().mockResolvedValue(undefined);
    await handleTicketButton(
      {
        customId: `ticket:complete:${ticket.id}`,
        inGuild: () => true,
        guild: fakeGuild,
        guildId: 'g1',
        user: { id: 'u-staff' },
        memberPermissions: new PermissionsBitField([]),
        member: { roles: ['role-staff'] },
        showModal: showCompleteModal,
        reply: vi.fn(),
      } as unknown as ButtonInteraction,
      client,
    );
    expect(showCompleteModal).toHaveBeenCalledTimes(1);

    // Staff submits Complete Order modal -> creates order, assigns role, posts #PAYMENT-PROOF + notice in ticket
    const modalCompleteReply = vi.fn().mockResolvedValue(undefined);
    await handleTicketModal(
      {
        customId: `ticket:complete:modal:${ticket.id}`,
        inGuild: () => true,
        guildId: 'g1',
        guild: fakeGuild,
        channel: ticketChanObj,
        user: { id: 'u-staff', tag: 'Staff#0001' },
        memberPermissions: new PermissionsBitField([]),
        member: { roles: ['role-staff'] },
        deferReply: vi.fn().mockResolvedValue(undefined),
        editReply: modalCompleteReply,
        fields: {
          getTextInputValue: (k: string) =>
            k === 'complete_product'
              ? 'streamer-max'
              : k === 'complete_plan'
                ? '30 Days Creator Pass'
                : k === 'complete_amount'
                  ? '$35'
                  : k === 'complete_duration'
                    ? '30d'
                    : 'yes',
        },
      } as unknown as ModalSubmitInteraction,
      client,
    );
    expect(modalCompleteReply.mock.calls[0]?.[0]?.content).toContain('Completed Order **#1**');
    expect(memberRoles.has('role-clients')).toBe(true);
    expect(proofSends).toHaveLength(1);
    expect(ticketChanSends).toHaveLength(1);

    // 2. Post Leave-a-Review panel into dedicated #leave-a-review channel (keeps #CLIENT-REVIEW clean!)
    const panelReply = vi.fn().mockResolvedValue(undefined);
    await reviewCommand.execute(
      {
        inGuild: () => true,
        guild: fakeGuild,
        user: { id: 'u-staff' },
        memberPermissions: new PermissionsBitField([]),
        member: { roles: ['role-staff'] },
        deferred: false,
        replied: false,
        deferReply: vi.fn().mockResolvedValue(undefined),
        editReply: panelReply,
        reply: vi.fn(),
        options: {
          getSubcommand: () => 'panel',
          getChannel: () => null,
          getString: () => null,
          getAttachment: () => null,
        },
      } as unknown as ChatInputCommandInteraction,
      client,
    );
    expect(panelReply.mock.calls[0]?.[0]?.content).toContain('**created**');
    expect(panelReply.mock.calls[0]?.[0]?.content).toContain('<#ch-leave-review>');
    expect(leaveReviewSends).toHaveLength(1);
    expect(reviewChanSends).toHaveLength(0);

    // 3. Buyer clicks "Leave a Review" button -> opens product picker -> picks streamer-max -> opens modal
    const pickReply = vi.fn().mockResolvedValue(undefined);
    await handleReviewButton(
      {
        customId: 'review:open:modal',
        inGuild: () => true,
        guildId: 'g1',
        reply: pickReply,
        showModal: vi.fn(),
      } as unknown as ButtonInteraction,
      client,
    );
    expect(pickReply).toHaveBeenCalledWith(
      expect.objectContaining({ flags: [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral] }),
    );

    const reviewModalShow = vi.fn().mockResolvedValue(undefined);
    await handleReviewSelectMenu({
      customId: 'review:pickproduct',
      values: ['streamer-max'],
      showModal: reviewModalShow,
    } as unknown as StringSelectMenuInteraction);
    expect(reviewModalShow.mock.calls[0]?.[0]?.data?.custom_id).toBe('review:submit:modal:streamer-max');

    // Invalid rating blocked
    const badRatingReply = vi.fn().mockResolvedValue(undefined);
    await handleReviewModal(
      {
        customId: 'review:submit:modal:streamer-max',
        inGuild: () => true,
        guild: fakeGuild,
        user: { id: 'u-buyer', username: 'Buyer', displayAvatarURL: () => '' },
        reply: badRatingReply,
        fields: {
          getTextInputValue: (k: string) => (k === 'review_rating' ? '9' : 'Great!'),
        },
      } as unknown as ModalSubmitInteraction,
      client,
    );
    expect(badRatingReply.mock.calls[0]?.[0]?.content).toContain('**1** to **5**');

    // Valid buyer review -> marked Verified Client AND auto-updates review summary panel!
    const validRevReply = vi.fn().mockResolvedValue(undefined);
    await handleReviewModal(
      {
        customId: 'review:submit:modal:streamer-max',
        inGuild: () => true,
        guild: fakeGuild,
        user: {
          id: 'u-buyer',
          username: 'Buyer',
          displayAvatarURL: () => 'https://cdn.discordapp.com/embed/avatars/1.png',
        },
        deferReply: vi.fn().mockResolvedValue(undefined),
        editReply: validRevReply,
        fields: {
          getTextInputValue: (k: string) =>
            k === 'review_rating' ? '5' : 'OBS invisible mode works flawlessly!',
        },
      } as unknown as ModalSubmitInteraction,
      client,
    );
    expect(validRevReply.mock.calls[0]?.[0]?.content).toContain('**Verified Client**');
    expect(reviewPanelEdits.length).toBeGreaterThanOrEqual(1);

    // Unpurchased member review -> marked Community Review (verifiedBuyer = false)
    const commRevReply = vi.fn().mockResolvedValue(undefined);
    await reviewCommand.execute(
      {
        inGuild: () => true,
        guild: fakeGuild,
        guildId: 'g1',
        user: {
          id: 'u-guest',
          username: 'Guest',
          displayAvatarURL: () => 'https://cdn.discordapp.com/embed/avatars/2.png',
        },
        deferred: false,
        replied: false,
        deferReply: vi.fn().mockResolvedValue(undefined),
        editReply: commRevReply,
        reply: vi.fn(),
        options: {
          getSubcommand: () => 'submit',
          getString: (k: string) => (k === 'product' ? 'external-max' : 'Fast ticket reply!'),
          getInteger: () => 4,
        },
      } as unknown as ChatInputCommandInteraction,
      client,
    );
    const guestReview = await client.reviewService!.getReviewById('g1', 2);
    expect(guestReview?.verifiedBuyer).toBe(false);

    // /review stats reflects 4.50 avg across 2 reviews
    const statsReply = vi.fn().mockResolvedValue(undefined);
    await reviewCommand.execute(
      {
        inGuild: () => true,
        guild: fakeGuild,
        user: { id: 'u-guest' },
        deferred: false,
        replied: false,
        deferReply: vi.fn().mockResolvedValue(undefined),
        editReply: statsReply,
        reply: vi.fn(),
        options: {
          getSubcommand: () => 'stats',
          getString: () => null,
        },
      } as unknown as ChatInputCommandInteraction,
      client,
    );
    expect(
      JSON.stringify(statsReply.mock.calls[0]?.[0]?.components.map((c: { toJSON: () => unknown }) => c.toJSON())),
    ).toContain('4.50 / 5.0');

    // /review delete removes DB row + deletes Discord message
    const delRevReply = vi.fn().mockResolvedValue(undefined);
    await reviewCommand.execute(
      {
        inGuild: () => true,
        guild: fakeGuild,
        user: { id: 'u-staff' },
        memberPermissions: new PermissionsBitField([]),
        member: { roles: ['role-staff'] },
        deferred: false,
        replied: false,
        deferReply: vi.fn().mockResolvedValue(undefined),
        editReply: delRevReply,
        reply: vi.fn(),
        options: {
          getSubcommand: () => 'delete',
          getInteger: () => 2,
        },
      } as unknown as ChatInputCommandInteraction,
      client,
    );
    expect(delRevReply.mock.calls[0]?.[0]?.content).toContain('Deleted Review #2');
    expect(reviewDeletedMsgs).toContain('rev-msg-2');
  });

  it('auto-creates read-only #leave-a-review channel beside #CLIENT-REVIEW when unmapped', async () => {
    const guildId = 'g-autocreate';
    await client.guildConfigService!.setChannelSlot(guildId, 'review', 'ch-review-feed');
    await client.guildConfigService!.addStaffRole(guildId, 'role-staff');

    const createdChannelSends: unknown[] = [];
    const createChannelSpy = vi.fn(async (opts: Record<string, unknown>) => ({
      id: 'ch-auto-leave-review',
      name: opts.name,
      isTextBased: () => true,
      send: vi.fn(async (p: unknown) => {
        createdChannelSends.push(p);
        return { id: 'auto-panel-msg-1' };
      }),
    }));

    const feedChannelObj = {
      id: 'ch-review-feed',
      name: '💬ᴄʟɪᴇɴᴛ-ʀᴇᴠɪᴇᴡ',
      parentId: 'cat-community',
      isTextBased: () => true,
      permissionOverwrites: {
        cache: new Collection([
          [
            'role-everyone',
            {
              id: 'role-everyone',
              type: 0,
              allow: new PermissionsBitField([]),
              deny: new PermissionsBitField([PermissionFlagsBits.ViewChannel]),
            },
          ],
          [
            'role-members',
            {
              id: 'role-members',
              type: 0,
              allow: new PermissionsBitField([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages]),
              deny: new PermissionsBitField([]),
            },
          ],
        ]),
      },
    };

    const autoGuild = {
      id: guildId,
      name: 'TEST',
      ownerId: 'owner-1',
      roles: { everyone: { id: 'role-everyone' } },
      members: {
        me: {
          id: 'bot-1',
          permissions: new PermissionsBitField([PermissionFlagsBits.ManageChannels]),
        },
        fetchMe: vi.fn(async () => autoGuild.members.me),
      },
      channels: {
        create: createChannelSpy,
        fetch: vi.fn(async (id?: string) => {
          if (!id) {
            return new Collection([['ch-review-feed', feedChannelObj]]);
          }
          if (id === 'ch-review-feed') return feedChannelObj;
          if (id === 'ch-auto-leave-review') {
            return {
              id: 'ch-auto-leave-review',
              isTextBased: () => true,
              send: vi.fn(async (p: unknown) => {
                createdChannelSends.push(p);
                return { id: 'auto-panel-msg-1' };
              }),
            };
          }
          return null;
        }),
      },
    };

    const panelReply = vi.fn().mockResolvedValue(undefined);
    await reviewCommand.execute(
      {
        inGuild: () => true,
        guild: autoGuild,
        user: { id: 'u-staff' },
        memberPermissions: new PermissionsBitField([]),
        member: { roles: ['role-staff'] },
        deferred: false,
        replied: false,
        deferReply: vi.fn().mockResolvedValue(undefined),
        editReply: panelReply,
        reply: vi.fn(),
        options: {
          getSubcommand: () => 'panel',
          getChannel: () => null,
          getString: () => null,
          getAttachment: () => null,
        },
      } as unknown as ChatInputCommandInteraction,
      client,
    );

    expect(createChannelSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        name: '⭐ʟᴇᴀᴠᴇ-ᴀ-ʀᴇᴠɪᴇᴡ',
        parent: 'cat-community',
      }),
    );
    const overwrites = (
      createChannelSpy.mock.calls[0]?.[0] as { permissionOverwrites: Array<{ id: string; allow?: bigint; deny?: bigint }> }
    ).permissionOverwrites;
    const everyoneOw = overwrites.find((o) => o.id === 'role-everyone')!;
    expect(BigInt(everyoneOw.deny ?? 0n) & PermissionFlagsBits.ViewChannel).toBe(
      PermissionFlagsBits.ViewChannel,
    );
    expect(BigInt(everyoneOw.deny ?? 0n) & PermissionFlagsBits.SendMessages).toBe(
      PermissionFlagsBits.SendMessages,
    );
    const membersOw = overwrites.find((o) => o.id === 'role-members')!;
    expect(BigInt(membersOw.allow ?? 0n) & PermissionFlagsBits.SendMessages).toBe(0n);

    expect(createdChannelSends).toHaveLength(1);
    expect(panelReply.mock.calls[0]?.[0]?.content).toContain('Created dedicated read-only channel');

    const savedCfg = await client.guildConfigService!.getConfig(guildId);
    expect(savedCfg?.reviewSubmitChannelId).toBe('ch-auto-leave-review');
  });
});
