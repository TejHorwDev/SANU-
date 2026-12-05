import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Guild } from 'discord.js';
import type { BotDatabase } from '../src/db/client.js';
import { ensureSchema } from '../src/db/migrate.js';
import * as schema from '../src/db/schema.js';
import { handleGiveawayButton } from '../src/commands/admin/giveaway.js';
import { createBotClient } from '../src/client.js';
import { TicketService } from '../src/services/ticketService.js';
import {
  computeEffectiveCapacity,
  GiveawayService,
  parsePrizePoolLines,
} from '../src/services/giveawayService.js';
import { GuildConfigService } from '../src/services/guildConfigService.js';
import {
  analyzeScreenshotWithGemini,
  downloadAndHashScreenshot,
} from '../src/services/youtubeVerifyService.js';
import {
  buildGiveawayClaimTicketCard,
  buildGiveawayPrizeDeliveryCard,
  buildPublicGiveawayCard,
} from '../src/utils/giveawayCards.js';

describe('Giveaway & YouTube AI Verification System', () => {
  let pgClient: PGlite;
  let db: BotDatabase;
  let giveawayService: GiveawayService;
  let guildConfigService: GuildConfigService;
  const guildId = '11111111111111111';

  beforeEach(async () => {
    pgClient = new PGlite();
    db = drizzle(pgClient, { schema }) as unknown as BotDatabase;
    await ensureSchema(db);
    giveawayService = new GiveawayService(db);
    guildConfigService = new GuildConfigService(db);
  });

  afterEach(async () => {
    await pgClient.close();
  });

  it('parses keys, username:password, and both formats while preserving claimed items', () => {
    const keysPool = parsePrizePoolLines('KEY-111\nKEY-222 | vip note\n# comment\n', 'license_key');
    expect(keysPool).toHaveLength(2);
    expect(keysPool[0]?.licenseKey).toBe('KEY-111');
    expect(keysPool[1]?.note).toBe('vip note');

    const accPool = parsePrizePoolLines('userA:passA\nuserB | passB', 'account_pass');
    expect(accPool).toHaveLength(2);
    expect(accPool[0]).toMatchObject({ username: 'userA', password: 'passA' });
    expect(accPool[1]).toMatchObject({ username: 'userB', password: 'passB' });

    const claimed = { ...accPool[0]!, claimedByUserId: 'user-999', claimedAt: '2026-01-01T00:00:00Z' };
    const restocked = parsePrizePoolLines('userA:passA\nuserC:passC', 'account_pass', [claimed]);
    expect(restocked).toHaveLength(2);
    expect(restocked[0]?.claimedByUserId).toBe('user-999');
    expect(restocked[1]?.username).toBe('userC');

    const bothPool = parsePrizePoolLines('LIC-1 | alpha | beta\nLIC-2 | gamma:delta', 'both');
    expect(bothPool).toHaveLength(2);
    expect(bothPool[0]).toMatchObject({ licenseKey: 'LIC-1', username: 'alpha', password: 'beta' });
    expect(bothPool[1]).toMatchObject({ licenseKey: 'LIC-2', username: 'gamma', password: 'delta' });
  });

  it('enforces strictly 1 claim per user per giveaway, allows claiming future giveaways, and releases cancelled slots', async () => {
    const g1 = await giveawayService.upsertGiveaway({
      guildId,
      slug: 'indra-v1',
      title: 'INDRA LOADER DROP #1',
      prizeMode: 'both',
      shareMode: 'unique_pool',
      prizePoolText: 'KEY-1 | u1 | p1\nKEY-2 | u2 | p2',
      packageUrl: 'https://www.mediafire.com/file/test123/indra.zip/file',
      packageFilename: 'indra.zip',
    });

    expect(computeEffectiveCapacity(g1)).toBe(2);

    // User A reserves slot 1
    const rA1 = await giveawayService.reserveClaimSlot({
      guildId,
      giveawayId: g1.id,
      userId: 'user-a',
      username: 'alice',
    });
    expect(rA1.ok).toBe(true);
    if (!rA1.ok) throw new Error('expected ok');

    // User A cannot double-open while pending
    const rA1Dup = await giveawayService.reserveClaimSlot({
      guildId,
      giveawayId: g1.id,
      userId: 'user-a',
      username: 'alice',
    });
    expect(rA1Dup.ok).toBe(false);
    if (!rA1Dup.ok) expect(rA1Dup.code).toBe('ALREADY_OPEN');

    // User B reserves slot 2 -> now both slots are held
    const rB1 = await giveawayService.reserveClaimSlot({
      guildId,
      giveawayId: g1.id,
      userId: 'user-b',
      username: 'bob',
    });
    expect(rB1.ok).toBe(true);

    // User C gets SOLD_OUT while A and B hold the 2 slots
    const rC1 = await giveawayService.reserveClaimSlot({
      guildId,
      giveawayId: g1.id,
      userId: 'user-c',
      username: 'charlie',
    });
    expect(rC1.ok).toBe(false);
    if (!rC1.ok) expect(rC1.code).toBe('SOLD_OUT');

    // User B cancels unverified ticket -> slot 2 is freed!
    if (rB1.ok) {
      const released = await giveawayService.releaseUnverifiedClaim(guildId, rB1.claim.id);
      expect(released).toBe(true);
    }

    // Now User C CAN claim slot 2!
    const rC2 = await giveawayService.reserveClaimSlot({
      guildId,
      giveawayId: g1.id,
      userId: 'user-c',
      username: 'charlie',
    });
    expect(rC2.ok).toBe(true);

    // Fulfill User A
    const fA = await giveawayService.fulfillClaimWithPrize({
      guildId,
      claimId: rA1.claim.id,
      reviewedBy: 'SANU',
      aiVerdict: 'verified',
      aiConfidence: 97,
      screenshotHash: 'hash-alice-1',
    });
    expect(fA.ok).toBe(true);
    if (fA.ok) {
      expect(fA.claim.deliveredKey).toBe('KEY-1');
      expect(fA.claim.deliveredUsername).toBe('u1');
      expect(fA.claim.deliveredPassword).toBe('p1');
      expect(fA.giveaway.claimedCount).toBe(1);
    }

    // Releasing an ALREADY-DELIVERED claim must refuse to delete it!
    const releaseDelivered = await giveawayService.releaseUnverifiedClaim(guildId, rA1.claim.id);
    expect(releaseDelivered).toBe(false);

    // User A CANNOT claim Giveaway #1 again even after delivery
    const rA1Again = await giveawayService.reserveClaimSlot({
      guildId,
      giveawayId: g1.id,
      userId: 'user-a',
      username: 'alice',
    });
    expect(rA1Again.ok).toBe(false);
    if (!rA1Again.ok) expect(rA1Again.code).toBe('ALREADY_CLAIMED');

    // Duplicate hash guard blocks User C from reusing User A's screenshot hash
    expect(
      await giveawayService.isScreenshotHashUsedByOtherUser(guildId, 'hash-alice-1', 'user-c'),
    ).toBe(true);
    expect(
      await giveawayService.isScreenshotHashUsedByOtherUser(guildId, 'hash-alice-1', 'user-a'),
    ).toBe(false);

    // Host a NEW Giveaway #2 -> User A CAN claim Giveaway #2!
    const g2 = await giveawayService.upsertGiveaway({
      guildId,
      slug: 'indra-v2',
      title: 'INDRA LOADER DROP #2',
      prizeMode: 'license_key',
      shareMode: 'unique_pool',
      prizePoolText: 'V2-KEY-AAA',
    });
    const rA2 = await giveawayService.reserveClaimSlot({
      guildId,
      giveawayId: g2.id,
      userId: 'user-a',
      username: 'alice',
    });
    expect(rA2.ok).toBe(true);
  });

  it('verifies YouTube screenshots with Gemini mock and falls back cleanly on missing key or 429', async () => {
    const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01]);
    const dlRes = await downloadAndHashScreenshot(
      { url: 'https://cdn.discordapp.com/attachments/1/2/proof.png', filename: 'proof.png', size: pngBytes.byteLength },
      async () => new Response(pngBytes, { status: 200, headers: { 'content-type': 'image/png' } }),
    );
    expect(dlRes.ok).toBe(true);
    if (!dlRes.ok) throw new Error('expected download ok');
    expect(dlRes.data.mimeType).toBe('image/png');
    expect(dlRes.data.sha256).toHaveLength(64);

    // Missing API key falls back cleanly to needs_staff
    const noKey = await analyzeScreenshotWithGemini({
      apiKey: '',
      image: dlRes.data,
      target: { channelName: 'DEV INDRA', channelHandle: '@devindra_oo' },
    });
    expect(noKey.verdict).toBe('needs_staff');

    // Valid Subscribed screenshot verified
    const verifiedRes = await analyzeScreenshotWithGemini({
      apiKey: 'fake-key',
      image: dlRes.data,
      target: { channelName: 'DEV INDRA', channelHandle: '@devindra_oo' },
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        verdict: 'verified',
                        confidence: 96,
                        is_youtube_ui: true,
                        matches_target_channel: true,
                        shows_subscribed: true,
                        detected_channel: 'DEV INDRA (@devindra_oo)',
                        reason: 'Shows DEV INDRA channel with Subscribed button active.',
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200 },
        ),
    });
    expect(verifiedRes.verdict).toBe('verified');
    expect(verifiedRes.confidence).toBe(96);

    // Unsubscribed screenshot rejected cleanly
    const rejectedRes = await analyzeScreenshotWithGemini({
      apiKey: 'fake-key',
      image: dlRes.data,
      target: { channelName: 'DEV INDRA', channelHandle: '@devindra_oo' },
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        verdict: 'rejected',
                        confidence: 92,
                        is_youtube_ui: true,
                        matches_target_channel: true,
                        shows_subscribed: false,
                        detected_channel: 'DEV INDRA',
                        reason: 'Button still says Subscribe instead of Subscribed.',
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200 },
        ),
    });
    expect(rejectedRes.verdict).toBe('rejected');

    // Rate limit 429 falls back cleanly to needs_staff
    const busyRes = await analyzeScreenshotWithGemini({
      apiKey: 'fake-key',
      image: dlRes.data,
      target: { channelName: 'DEV INDRA', channelHandle: '@devindra_oo' },
      fetchImpl: async () => new Response('rate limit', { status: 429 }),
    });
    expect(busyRes.verdict).toBe('needs_staff');
  });

  it('stores Gemini & YouTube config safely and builds valid giveaway Components V2 cards', async () => {
    const cfg = await guildConfigService.updateYouTubeAiSettings(guildId, {
      geminiApiKey: 'AIzaTestSecret1234',
      youtubeChannelName: 'DEV INDRA',
      youtubeChannelHandle: '@devindra_oo',
      youtubeChannelUrl: 'https://www.youtube.com/@devindra_oo',
      giveawayChannelId: '99999999999999999',
    });
    expect(cfg.geminiApiKey).toBe('AIzaTestSecret1234');
    expect(cfg.youtubeChannelHandle).toBe('@devindra_oo');

    const g = await giveawayService.upsertGiveaway({
      guildId,
      slug: 'loader-drop',
      title: 'INDRA LOADER FREE KEY DROP',
      prizeMode: 'both',
      prizePoolText: 'FREE-KEY-1 | user1 | pass1',
      packageUrl: 'https://www.mediafire.com/file/test/loader.zip/file',
      packageFilename: 'loader.zip',
    });

    const publicCard = buildPublicGiveawayCard({ giveaway: g, guildConfig: cfg });
    expect(publicCard.components.length).toBeGreaterThan(0);

    const res = await giveawayService.reserveClaimSlot({
      guildId,
      giveawayId: g.id,
      userId: '22222222222222222',
      username: 'tester',
    });
    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error('expected claim');

    const ticketCard = buildGiveawayClaimTicketCard({
      guildName: 'DEV INDRA',
      giveaway: g,
      claim: res.claim,
      guildConfig: cfg,
    });
    const ticketJson = JSON.stringify(ticketCard);
    expect(ticketJson).not.toContain('SANU AI');

    const fulfilled = await giveawayService.fulfillClaimWithPrize({
      guildId,
      claimId: res.claim.id,
      reviewedBy: 'SANU',
    });
    expect(fulfilled.ok).toBe(true);
    if (!fulfilled.ok) throw new Error('expected fulfilled');

    const deliveryCard = buildGiveawayPrizeDeliveryCard({
      guildName: 'DEV INDRA',
      giveaway: g,
      claim: fulfilled.claim,
      guildConfig: cfg,
      filename: 'loader.zip',
      attachInDiscord: false,
      downloadUrl: 'https://www.mediafire.com/file/test/loader.zip/file',
      pingUser: true,
    });
    const deliveryJson = JSON.stringify(deliveryCard);
    expect(deliveryJson).toContain('FREE-KEY-1');
    expect(deliveryJson).toContain('user1');
    expect(deliveryJson).toContain('pass1');
    expect(deliveryJson).not.toContain('Username: user1');
    expect(deliveryJson).not.toContain('SANU AI');
    expect(deliveryJson).toContain(`giveaway:done:${fulfilled.claim.id}:${guildId}`);
  });

  it('requires screenshot prompt in staff_only & ai_with_fallback, handles Done close from DM, and never re-sends distributed logins', async () => {
    const g = await giveawayService.upsertGiveaway({
      guildId,
      slug: 'multi-account-drop',
      title: 'MULTI USER DROP',
      prizeMode: 'account_pass',
      shareMode: 'unique_pool',
      verifyMode: 'staff_only',
      deliveryTarget: 'dm_only',
      prizePoolText: 'alpha:111\nbeta:222',
    });
    expect(g.verifyMode).toBe('staff_only');
    expect(g.requireYoutubeVerify).toBe(true);
    expect(g.deliveryTarget).toBe('dm_only');

    const r1 = await giveawayService.reserveClaimSlot({
      guildId,
      giveawayId: g.id,
      userId: 'user-1',
      username: 'firstguy',
    });
    const r2 = await giveawayService.reserveClaimSlot({
      guildId,
      giveawayId: g.id,
      userId: 'user-2',
      username: 'secondguy',
    });
    if (!r1.ok || !r2.ok) throw new Error('expected reservations');

    const staffCard = buildGiveawayClaimTicketCard({
      guildName: 'DEV INDRA',
      giveaway: g,
      claim: r1.claim,
    });
    const cardJson = JSON.stringify(staffCard);
    expect(cardJson).toContain('Complete these 2 steps to unlock your prize');
    expect(cardJson).not.toContain('Processing your instant giveaway claim now');

    const f1 = await giveawayService.fulfillClaimWithPrize({
      guildId,
      claimId: r1.claim.id,
      reviewedBy: 'Staff',
    });
    const f2 = await giveawayService.fulfillClaimWithPrize({
      guildId,
      claimId: r2.claim.id,
      reviewedBy: 'Staff',
    });
    expect(f1.ok && f2.ok).toBe(true);
    if (!f1.ok || !f2.ok) throw new Error('expected fulfillments');
    expect(f1.claim.deliveredUsername).toBe('alpha');
    expect(f2.claim.deliveredUsername).toBe('beta');
    expect(f2.giveaway.prizePool[0]?.claimedByUsername).toBe('firstguy');
    expect(f2.giveaway.prizePool[1]?.claimedByUsername).toBe('secondguy');

    // Simulate clicking Done button inside user DM (inGuild: false)
    const ticketService = new TicketService(db);
    const ticket = await ticketService.createTicket({
      guildId,
      channelId: 'ch-ticket-1',
      userId: 'user-1',
      category: 'giveaway_claim',
    });
    await giveawayService.attachTicketToClaim(guildId, r1.claim.id, ticket.id, 'ch-ticket-1');

    const mockChannel = {
      id: 'ch-ticket-1',
      isTextBased: () => true,
      send: vi.fn().mockResolvedValue(undefined),
      delete: vi.fn().mockResolvedValue(undefined),
      messages: {
        fetch: vi.fn().mockResolvedValue(new Map()),
        fetchPinned: vi.fn().mockResolvedValue({ find: () => undefined }),
      },
      permissionOverwrites: { edit: vi.fn().mockResolvedValue(undefined) },
    };
    const mockGuild = {
      id: guildId,
      name: 'DEV INDRA',
      channels: { fetch: vi.fn().mockResolvedValue(mockChannel) },
    } as unknown as Guild;

    const client = createBotClient();
    client.giveawayService = giveawayService;
    client.ticketService = ticketService;
    client.guildConfigService = guildConfigService;
    vi.spyOn(client.guilds, 'fetch').mockResolvedValue(mockGuild as never);

    const editReply = vi.fn().mockResolvedValue(undefined);
    await handleGiveawayButton(
      {
        customId: `giveaway:done:${r1.claim.id}:${guildId}`,
        inGuild: () => false,
        guild: null,
        guildId: null,
        user: { id: 'user-1', username: 'firstguy', tag: 'firstguy#0001' },
        deferReply: vi.fn().mockResolvedValue(undefined),
        editReply,
        reply: vi.fn().mockResolvedValue(undefined),
      } as never,
      client,
    );

    expect(editReply).toHaveBeenCalledWith(
      expect.objectContaining({ content: expect.stringContaining('All done!') }),
    );
    // Delivered claim row still prevents user-1 from claiming twice in this giveaway!
    const retryClaim = await giveawayService.reserveClaimSlot({
      guildId,
      giveawayId: g.id,
      userId: 'user-1',
      username: 'firstguy',
    });
    expect(retryClaim.ok).toBe(false);
    if (!retryClaim.ok) expect(retryClaim.code).toBe('ALREADY_CLAIMED');
  });
});
