import { PGlite } from '@electric-sql/pglite';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import type { Guild } from 'discord.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resolvePostgresSsl, resolvePostgresSslConfig, type BotDatabase } from '../src/db/client.js';
import { ensureSchema } from '../src/db/migrate.js';
import * as schema from '../src/db/schema.js';
import { detectServerMappings, GuildConfigService } from '../src/services/guildConfigService.js';
import { PanelService } from '../src/services/panelService.js';

describe('PostgreSQL schema, GuildConfigService, and PanelService (PGlite)', () => {
  let pgClient: PGlite;
  let db: BotDatabase;
  let configService: GuildConfigService;
  let panelService: PanelService;

  beforeEach(async () => {
    pgClient = new PGlite();
    db = drizzle(pgClient, { schema }) as unknown as BotDatabase;
    await ensureSchema(db);
    configService = new GuildConfigService(db);
    panelService = new PanelService(db);
  });

  afterEach(async () => {
    await pgClient.close();
  });

  it('creates all 9 required tables idempotently', async () => {
    await ensureSchema(db);
    const res = await db.execute(
      sql.raw(
        `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY table_name`,
      ),
    );
    const tableNames = (res.rows as Array<{ table_name: string }>).map((r) => r.table_name);
    expect(tableNames).toEqual([
      'client_orders',
      'giveaway_claims',
      'giveaways',
      'guides',
      'guild_configs',
      'managed_panels',
      'media_assets',
      'music_settings',
      'product_deliveries',
      'products',
      'reviews',
      'tickets',
    ]);
  });

  it('resolves SSL safely for Supabase, Neon, and localhost connections', () => {
    expect(resolvePostgresSsl('postgresql://postgres:pw@localhost:5432/sanu')).toBe(false);
    expect(resolvePostgresSsl('postgresql://postgres:pw@127.0.0.1:5432/sanu')).toBe(false);
    expect(resolvePostgresSsl('postgresql://postgres:pw@db.xyz.supabase.co:5432/postgres?sslmode=disable')).toBe(false);
    expect(resolvePostgresSsl('postgresql://postgres:pw@aws-0-ap-south-1.pooler.supabase.com:6543/postgres')).toEqual({
      rejectUnauthorized: false,
    });
    expect(resolvePostgresSsl('postgresql://neondb_owner:pw@ep-wild-pine.neon.tech/neondb?sslmode=require')).toEqual({
      rejectUnauthorized: false,
    });
    expect(
      resolvePostgresSslConfig('postgresql://neondb_owner:pw@ep-wild-pine.neon.tech/neondb?sslmode=require')
        .connectionString,
    ).toContain('uselibpqcompat=true');
  });

  it('persists channel slots, shop/guide maps, and roles cleanly', async () => {
    const guildId = '100000000000000001';

    await configService.setChannelSlot(guildId, 'rules', '200000000000000001');
    await configService.setChannelSlot(guildId, 'shop:external-max', '200000000000000002');
    await configService.setChannelSlot(guildId, 'guide:requirements', '200000000000000003');
    await configService.setMemberRole(guildId, '300000000000000001');
    await configService.setClientRole(guildId, '300000000000000002');
    await configService.addStaffRole(guildId, '300000000000000003');
    await configService.addStaffRole(guildId, '300000000000000003'); // idempotent duplicate guard
    await configService.addStaffRole(guildId, '300000000000000004');
    await configService.removeStaffRole(guildId, '300000000000000004');

    const stored = await configService.getConfig(guildId);
    expect(stored).not.toBeNull();
    expect(stored?.rulesChannelId).toBe('200000000000000001');
    expect(stored?.shopChannels).toEqual({ 'external-max': '200000000000000002' });
    expect(stored?.guideChannels).toEqual({ requirements: '200000000000000003' });
    expect(stored?.memberRoleId).toBe('300000000000000001');
    expect(stored?.clientRoleId).toBe('300000000000000002');
    expect(stored?.staffRoleIds).toEqual(['300000000000000003']);
  });

  it('auto-detects and saves mappings from the user server channel layout', async () => {
    const guildId = '100000000000000002';
    const detected = detectServerMappings(
      [
        { id: '1', name: '🧑‍💻ADMIN-COMMANDS', kind: 'text' },
        { id: '2', name: 'INDRA-REGISTRATION', kind: 'text' },
        { id: '3', name: '🔔ANNOUNCEMENT', kind: 'text' },
        { id: '4', name: '🥳WELCOME', kind: 'text' },
        { id: '5', name: '📜RULES', kind: 'text' },
        { id: '6', name: '🔗WEBSITES-LINKS', kind: 'text' },
        { id: '7', name: '💸PAYMENT-PROOF', kind: 'text' },
        { id: '8', name: '💬CLIENT-REVIEW', kind: 'text' },
        { id: '9', name: 'EXTERNAL-MAX', kind: 'text' },
        { id: '10', name: 'INTERNAL-MAX', kind: 'text' },
        { id: '11', name: 'STREAMER-MAX', kind: 'text' },
        { id: '12', name: 'FPS-BOOSTER', kind: 'text' },
        { id: '13', name: 'PROJECTS', kind: 'text' },
        { id: '14', name: '🎮FREE-FIRE', kind: 'text' },
        { id: '15', name: '🎱EMULATOR', kind: 'text' },
        { id: '16', name: '🪄REQUIREMENTS', kind: 'text' },
        { id: '17', name: '👁️SUPPORT', kind: 'category' },
        { id: '18', name: '🎟️TICKET', kind: 'text' },
        { id: '19', name: '🗣️PUBLIC-CHAT', kind: 'text' },
        { id: '20', name: '🗣️CLIENT-CHAT', kind: 'text' },
        { id: '21', name: 'PUBLIC VOICE', kind: 'voice' },
        { id: '22', name: 'CLIENT SUPPORT', kind: 'voice' },
      ],
      [
        { id: '91', name: '</> MEMBERS' },
        { id: '92', name: 'Client' },
        { id: '93', name: 'Staff' },
      ],
    );

    expect(detected.unmatchedSlots).toEqual(['review_submit', 'transcript', 'giveaway']);

    const saved = await configService.applyAutoDetect(guildId, detected);
    expect(saved.adminChannelId).toBe('1');
    expect(saved.ticketCategoryId).toBe('17');
    expect(saved.ticketChannelId).toBe('18');
    expect(saved.musicTextChannelId).toBe('19');
    expect(saved.clientChatChannelId).toBe('20');
    expect(saved.musicVoiceChannelId).toBe('21');
    expect(saved.supportVoiceChannelId).toBe('22');
    expect(saved.shopChannels['external-max']).toBe('9');
    expect(saved.guideChannels['requirements']).toBe('16');
    expect(saved.memberRoleId).toBe('91');
    expect(saved.clientRoleId).toBe('92');
    expect(saved.staffRoleIds).toEqual(['93']);

    // Re-running auto-detect with fewer matches preserves earlier manual slots & staff roles
    await configService.setChannelSlot(guildId, 'transcript', '999');
    await configService.addStaffRole(guildId, '99');
    const partial = detectServerMappings([{ id: '1', name: 'ADMIN-COMMANDS', kind: 'text' }], []);
    const merged = await configService.applyAutoDetect(guildId, partial);
    expect(merged.transcriptChannelId).toBe('999');
    expect(merged.staffRoleIds).toEqual(['93', '99']);
  });

  it('auto-detects Unicode small-caps channel names from live TEST server layout', () => {
    const detected = detectServerMappings(
      [
        { id: '1', name: '👩‍💻ᴀᴅᴍɪɴ-ᴄᴏᴍᴍᴀɴᴅꜱ', kind: 'text' },
        { id: '2', name: 'ɪɴᴅʀᴀ-ʀᴇɢɪꜱᴛʀᴀᴛɪᴏɴ', kind: 'text' },
        { id: '3', name: '🔔ᴀɴɴᴏᴜɴᴄᴇᴍᴇɴᴛ', kind: 'text' },
        { id: '4', name: '😘ᴡᴇʟᴄᴏᴍᴇ', kind: 'text' },
        { id: '5', name: '📃ʀᴜʟᴇꜱ', kind: 'text' },
        { id: '6', name: '🔗ᴡᴇʙꜱɪᴛᴇꜱ-ʟɪɴᴋꜱ', kind: 'text' },
        { id: '7', name: '💸ᴘᴀʏᴍᴇɴᴛ-ᴘʀᴏᴏꜰ', kind: 'text' },
        { id: '8', name: '💬ᴄʟɪᴇɴᴛ-ʀᴇᴠɪᴇᴡ', kind: 'text' },
        { id: '9', name: 'ᴇxᴛᴇʀɴᴀʟ-ᴍᴀx', kind: 'text' },
        { id: '10', name: 'ɪɴᴛᴇʀɴᴀʟ-ᴍᴀx', kind: 'text' },
        { id: '11', name: 'ꜱᴛʀᴇᴀᴍᴇʀ-ᴍᴀx', kind: 'text' },
        { id: '12', name: 'ꜰᴘꜱ-ʙᴏᴏꜱᴛᴇʀ', kind: 'text' },
        { id: '13', name: 'ᴘʀᴏᴊᴇᴄᴛꜱ', kind: 'text' },
        { id: '14', name: '🎮ꜰʀᴇᴇ-ꜰɪʀᴇ', kind: 'text' },
        { id: '15', name: '🎱ᴇᴍᴜʟᴀᴛᴏʀ', kind: 'text' },
        { id: '16', name: '🪡ʀᴇqᴜɪʀᴇᴍᴇɴᴛꜱ', kind: 'text' },
        { id: '17', name: '👁️SUPPORT', kind: 'category' },
        { id: '18', name: '🎟️ᴛɪᴄᴋᴇᴛ', kind: 'text' },
        { id: '19', name: '🗣️ᴘᴜʙʟɪᴄ-ᴄʜᴀᴛ', kind: 'text' },
        { id: '20', name: '🗣️ᴄʟɪᴇɴᴛ-ᴄʜᴀᴛ', kind: 'text' },
        { id: '21', name: 'ᴘᴜʙʟɪᴄ ᴠᴏɪᴄᴇ', kind: 'voice' },
        { id: '22', name: 'ᴄʟɪᴇɴᴛ ꜱᴜᴘᴘᴏʀᴛ', kind: 'voice' },
      ],
      [
        { id: '90', name: '</> OWNER' },
        { id: '91', name: '</> ADMIN' },
        { id: '92', name: '</> CLIENTS' },
        { id: '93', name: '</> MEMBERS' },
      ],
    );

    expect(Object.keys(detected.matchedChannels)).toHaveLength(22);
    expect(detected.unmatchedSlots).toEqual(['review_submit', 'transcript', 'giveaway']);
    expect(detected.matchedMemberRole?.id).toBe('93');
    expect(detected.matchedClientRole?.id).toBe('92');
    expect(detected.matchedStaffRoles.map((r) => r.id)).toEqual(['90', '91']);
  });

  it('syncs panels in place, reposts if deleted, and deletes old message when moved', async () => {
    const guildId = '100000000000000003';
    const editMock = vi.fn().mockResolvedValue(undefined);
    const deleteOldMock = vi.fn().mockResolvedValue(undefined);
    const sendCh1Mock = vi
      .fn()
      .mockResolvedValueOnce({ id: 'msg-1' })
      .mockResolvedValueOnce({ id: 'msg-1b' });
    const sendCh2Mock = vi.fn().mockResolvedValue({ id: 'msg-2' });

    const fetchMsgCh1 = vi
      .fn()
      .mockResolvedValueOnce({ id: 'msg-1', edit: editMock, delete: deleteOldMock })
      .mockRejectedValueOnce(new Error('Unknown Message'))
      .mockResolvedValueOnce({ id: 'msg-1b', edit: editMock, delete: deleteOldMock });

    const fakeGuild = {
      id: guildId,
      channels: {
        fetch: vi.fn(async (id: string) => {
          if (id === 'ch-1') {
            return {
              isTextBased: () => true,
              send: sendCh1Mock,
              messages: { fetch: fetchMsgCh1 },
            };
          }
          if (id === 'ch-2') {
            return {
              isTextBased: () => true,
              send: sendCh2Mock,
              messages: { fetch: vi.fn() },
            };
          }
          return null;
        }),
      },
    } as unknown as Guild;

    // 1. Initial creation
    const first = await panelService.syncDiscordPanel({
      guild: fakeGuild,
      panelKey: 'rules',
      channelId: 'ch-1',
      payload: { content: 'v1' },
    });
    expect(first).toEqual({ action: 'created', channelId: 'ch-1', messageId: 'msg-1' });

    // 2. Edit in place in same channel
    const second = await panelService.syncDiscordPanel({
      guild: fakeGuild,
      panelKey: 'rules',
      channelId: 'ch-1',
      payload: { content: 'v2' },
    });
    expect(second).toEqual({ action: 'edited', channelId: 'ch-1', messageId: 'msg-1' });
    expect(editMock).toHaveBeenCalledWith({ content: 'v2' });

    // 3. Old message was manually deleted -> reposts fresh message and updates DB
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const reposted = await panelService.syncDiscordPanel({
        guild: fakeGuild,
        panelKey: 'rules',
        channelId: 'ch-1',
        payload: { content: 'v2-repost' },
      });
      expect(reposted).toEqual({ action: 'created', channelId: 'ch-1', messageId: 'msg-1b' });
    } finally {
      warnSpy.mockRestore();
    }

    // 4. Move to ch-2 deletes old msg-1b and sends msg-2
    const moved = await panelService.syncDiscordPanel({
      guild: fakeGuild,
      panelKey: 'rules',
      channelId: 'ch-2',
      payload: { content: 'v3' },
    });
    expect(moved).toEqual({ action: 'created', channelId: 'ch-2', messageId: 'msg-2' });
    expect(deleteOldMock).toHaveBeenCalledTimes(1);
  });
});
