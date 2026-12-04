import { PGlite } from '@electric-sql/pglite';
import {
  ChannelType,
  Collection,
  ComponentType,
  GatewayIntentBits,
  MessageFlags,
  PermissionsBitField,
  type ChatInputCommandInteraction,
} from 'discord.js';
import { drizzle } from 'drizzle-orm/pglite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleSetupButton, setupCommand } from '../src/commands/admin/setup.js';
import type { BotDatabase } from '../src/db/client.js';
import { ensureSchema } from '../src/db/migrate.js';
import * as schema from '../src/db/schema.js';
import { startHealthServer } from '../src/server/health.js';
import { CHANNEL_SLOT_CATALOG, GuildConfigService } from '../src/services/guildConfigService.js';
import { BotClient } from '../src/types/bot.js';
import { buildComponentsV2Message, INDRA_COLORS } from '../src/utils/cardBuilder.js';
import { evaluateAdminAccess } from '../src/utils/permissions.js';
import { buildSampleV2PreviewCard } from '../src/utils/setupCard.js';

describe('Components V2 builder, permissions, /setup command, and health server', () => {
  let pgClient: PGlite;
  let db: BotDatabase;

  beforeEach(async () => {
    pgClient = new PGlite();
    db = drizzle(pgClient, { schema }) as unknown as BotDatabase;
    await ensureSchema(db);
  });

  afterEach(async () => {
    await pgClient.close();
  });

  it('keeps channel slot choices within Discord 25-choice command limit', () => {
    expect(CHANNEL_SLOT_CATALOG.length).toBeLessThanOrEqual(25);
  });

  it('builds valid Discord Components V2 JSON payloads with stacked containers, media, sections, and buttons', () => {
    const payload = buildComponentsV2Message({
      pingText: '<@&123456789012345678> UPDATE',
      containers: [
        {
          accentColor: INDRA_COLORS.RED,
          blocks: [
            {
              type: 'gallery',
              items: [{ url: 'https://example.com/banner.png', description: 'Hero' }],
            },
            { type: 'divider', spacing: 'small', visible: true },
            {
              type: 'section',
              texts: ['### Feature Overview', 'Clean modular design'],
              thumbnailUrl: 'https://example.com/thumb.png',
            },
            {
              type: 'buttons',
              buttons: [
                { label: 'Open Ticket', style: 'primary', customId: 'ticket:open:test', emoji: '🎫' },
                { label: 'Website', style: 'link', url: 'https://example.com' },
              ],
            },
            {
              type: 'select',
              customId: 'faq:menu',
              placeholder: 'Pick an option',
              options: [{ label: 'Fix 1', value: 'fix1', description: 'Install VC++' }],
            },
          ],
        },
      ],
    });

    expect(payload.flags).toBe(MessageFlags.IsComponentsV2);
    const json = payload.components.map((c) => c.toJSON());
    expect(json[0]?.type).toBe(ComponentType.TextDisplay);
    expect(json[1]?.type).toBe(ComponentType.Container);

    const sampleJson = buildSampleV2PreviewCard().components.map((c) => c.toJSON());
    expect(sampleJson).toHaveLength(2);
    expect(() => buildComponentsV2Message({ containers: [] })).toThrow(/at least one/);
  });

  it('enforces admin/staff/owner access rules accurately', () => {
    expect(
      evaluateAdminAccess({
        userId: '1',
        guildOwnerId: '9',
        hasAdministratorPermission: false,
        memberRoleIds: [],
        staffRoleIds: [],
        botOwnerIds: ['1'],
      }).allowed,
    ).toBe(true);

    expect(
      evaluateAdminAccess({
        userId: '9',
        guildOwnerId: '9',
        hasAdministratorPermission: false,
        memberRoleIds: [],
        staffRoleIds: [],
        botOwnerIds: [],
      }).allowed,
    ).toBe(true);

    expect(
      evaluateAdminAccess({
        userId: '5',
        guildOwnerId: '9',
        hasAdministratorPermission: false,
        memberRoleIds: ['50'],
        staffRoleIds: ['50'],
        botOwnerIds: [],
      }).allowed,
    ).toBe(true);

    expect(
      evaluateAdminAccess({
        userId: '5',
        guildOwnerId: '9',
        hasAdministratorPermission: false,
        memberRoleIds: ['10'],
        staffRoleIds: ['50'],
        botOwnerIds: [],
      }).allowed,
    ).toBe(false);
  });

  it('executes /setup subcommands (view, auto-detect, channel, role, preview-card) against real PGlite DB', async () => {
    const client = new BotClient({ intents: [GatewayIntentBits.Guilds] });
    client.guildConfigService = new GuildConfigService(db);

    const channelsCache = new Collection<string, unknown>([
      ['ch-rules', { id: 'ch-rules', name: '📜RULES', type: ChannelType.GuildText }],
      ['ch-support-cat', { id: 'ch-support-cat', name: '👁️SUPPORT', type: ChannelType.GuildCategory }],
      ['ch-public-vc', { id: 'ch-public-vc', name: 'PUBLIC VOICE', type: ChannelType.GuildVoice }],
    ]);
    const rolesCache = new Collection<string, unknown>([
      ['guild-1', { id: 'guild-1', name: '@everyone', managed: false }],
      ['role-mem', { id: 'role-mem', name: '</> MEMBERS', managed: false }],
      ['role-cli', { id: 'role-cli', name: 'Client', managed: false }],
    ]);

    const createSetupInteraction = (
      subcommand: string,
      opts: {
        slot?: string;
        channel?: { id: string; type: ChannelType };
        roleAction?: string;
        role?: { id: string };
        isAdmin?: boolean;
      } = {},
    ) => {
      const reply = vi.fn().mockResolvedValue(undefined);
      const editReply = vi.fn().mockResolvedValue(undefined);
      const deferReply = vi.fn().mockImplementation(async () => {
        interaction.deferred = true;
      });
      const interaction = {
        inGuild: () => true,
        deferred: false,
        replied: false,
        user: { id: opts.isAdmin === false ? 'non-admin' : 'owner-1' },
        memberPermissions: new PermissionsBitField(
          opts.isAdmin === false ? [] : [PermissionsBitField.Flags.Administrator],
        ),
        member: { roles: [] },
        guild: {
          id: 'guild-1',
          name: 'INDRA TEST',
          ownerId: 'owner-1',
          channels: { cache: channelsCache, fetch: vi.fn().mockResolvedValue(channelsCache) },
          roles: { cache: rolesCache, fetch: vi.fn().mockResolvedValue(rolesCache) },
        },
        options: {
          getSubcommand: () => subcommand,
          getString: (name: string) => (name === 'slot' ? opts.slot : opts.roleAction),
          getChannel: () => opts.channel,
          getRole: () => opts.role,
        },
        reply,
        deferReply,
        editReply,
      } as unknown as ChatInputCommandInteraction & { deferred: boolean };

      return { interaction, reply, deferReply, editReply };
    };

    // Non-admin blocked
    const denied = createSetupInteraction('view', { isAdmin: false });
    await setupCommand.execute(denied.interaction, client);
    expect(denied.reply).toHaveBeenCalledWith(
      expect.objectContaining({ flags: MessageFlags.Ephemeral }),
    );

    // Auto-detect
    const auto = createSetupInteraction('auto-detect');
    await setupCommand.execute(auto.interaction, client);
    expect(auto.deferReply).toHaveBeenCalledWith({ flags: MessageFlags.Ephemeral });
    expect(auto.editReply).toHaveBeenCalledWith(
      expect.objectContaining({
        flags: MessageFlags.IsComponentsV2,
      }),
    );

    // Manual channel slot rejects wrong channel type
    const badChan = createSetupInteraction('channel', {
      slot: 'ticket_category',
      channel: { id: 'ch-rules', type: ChannelType.GuildText },
    });
    await setupCommand.execute(badChan.interaction, client);
    expect(badChan.editReply.mock.calls[0]?.[0]?.content).toContain('expects a **category** channel');

    // Manual channel slot accepts valid channel
    const goodChan = createSetupInteraction('channel', {
      slot: 'announcement',
      channel: { id: 'ch-ann', type: ChannelType.GuildAnnouncement },
    });
    await setupCommand.execute(goodChan.interaction, client);
    expect(goodChan.editReply.mock.calls[0]?.[0]?.content).toContain('<#ch-ann>');

    // Role mapping
    const roleSet = createSetupInteraction('role', {
      roleAction: 'set_client',
      role: { id: 'role-cli' },
    });
    await setupCommand.execute(roleSet.interaction, client);
    expect(roleSet.editReply.mock.calls[0]?.[0]?.content).toContain('<@&role-cli>');

    // View & preview-card
    const view = createSetupInteraction('view');
    await setupCommand.execute(view.interaction, client);
    expect(view.editReply).toHaveBeenCalledTimes(1);

    const preview = createSetupInteraction('preview-card');
    await setupCommand.execute(preview.interaction, client);
    expect(preview.reply).toHaveBeenCalledTimes(1);

    // Verify persisted state in real PostgreSQL
    const saved = await client.guildConfigService.getConfig('guild-1');
    expect(saved?.rulesChannelId).toBe('ch-rules');
    expect(saved?.ticketCategoryId).toBe('ch-support-cat');
    expect(saved?.musicVoiceChannelId).toBe('ch-public-vc');
    expect(saved?.announcementChannelId).toBe('ch-ann');
    expect(saved?.memberRoleId).toBe('role-mem');
    expect(saved?.clientRoleId).toBe('role-cli');

    // Preview button handler
    const btnReply = vi.fn().mockResolvedValue(undefined);
    await handleSetupButton({
      customId: 'setup:preview:ack',
      reply: btnReply,
    } as never);
    expect(btnReply).toHaveBeenCalledWith({
      content: 'Components V2 interactive button verified!',
      flags: MessageFlags.Ephemeral,
    });

    // Without DB configured: view and preview-card work; auto-detect gives friendly message
    const noDbClient = new BotClient({ intents: [GatewayIntentBits.Guilds] });
    const noDbAuto = createSetupInteraction('auto-detect');
    await setupCommand.execute(noDbAuto.interaction, noDbClient);
    expect(noDbAuto.reply.mock.calls[0]?.[0]?.content).toContain('Database is not connected');

    const noDbView = createSetupInteraction('view');
    await setupCommand.execute(noDbView.interaction, noDbClient);
    expect(noDbView.editReply).toHaveBeenCalledWith(
      expect.objectContaining({
        flags: MessageFlags.IsComponentsV2,
      }),
    );
  });

  it('serves GET /health with accurate readiness HTTP codes and shuts down cleanly', async () => {
    let ready = false;
    const server = await startHealthServer(0, () => ({
      discordReady: ready,
      databaseConnected: true,
    }));

    try {
      const notReadyRes = await fetch(`http://127.0.0.1:${server.port}/health`);
      expect(notReadyRes.status).toBe(503);
      expect(await notReadyRes.json()).toMatchObject({
        ok: false,
        discordReady: false,
        databaseConnected: true,
      });

      ready = true;
      const readyRes = await fetch(`http://127.0.0.1:${server.port}/health`);
      expect(readyRes.status).toBe(200);
      expect(await readyRes.json()).toMatchObject({
        ok: true,
        service: 'sanu-bot',
        discordReady: true,
        databaseConnected: true,
      });

      const missingRes = await fetch(`http://127.0.0.1:${server.port}/missing`);
      expect(missingRes.status).toBe(404);
    } finally {
      await server.close();
    }
  });
});
