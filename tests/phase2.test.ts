import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import {
  ComponentType,
  GatewayIntentBits,
  MessageFlags,
  PermissionsBitField,
  type Attachment,
  type AutocompleteInteraction,
  type ChatInputCommandInteraction,
  type GuildMember,
  type ModalSubmitInteraction,
  type StringSelectMenuInteraction,
} from 'discord.js';
import { drizzle } from 'drizzle-orm/pglite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { announceCommand, handleAnnounceModal } from '../src/commands/admin/announce.js';
import {
  formatGuideSectionsForModal,
  guideCommand,
  handleGuideModal,
  handleGuideSelectMenu,
  parseGuideSectionsFromText,
} from '../src/commands/admin/guide.js';
import { linksCommand } from '../src/commands/admin/links.js';
import { handleRulesModal, rulesCommand } from '../src/commands/admin/rules.js';
import { welcomeCommand } from '../src/commands/admin/welcome.js';
import { buildHelpCard, helpCommand } from '../src/commands/general/help.js';
import type { BotDatabase } from '../src/db/client.js';
import { ensureSchema } from '../src/db/migrate.js';
import * as schema from '../src/db/schema.js';
import { guildMemberAddEvent } from '../src/events/guildMemberAdd.js';
import { GuideService } from '../src/services/guideService.js';
import { GuildConfigService } from '../src/services/guildConfigService.js';
import { PanelService } from '../src/services/panelService.js';
import { BotClient } from '../src/types/bot.js';
import { TtlCache } from '../src/utils/cache.js';
import {
  ACCENT_COLOR_MAP,
  buildAnnouncementCard,
  buildLinksCard,
  buildRulesCard,
  buildWelcomeCard,
  DEFAULT_RULES_CONFIG,
  DEFAULT_WELCOME_CONFIG,
  resolvePrimaryShopChannelId,
} from '../src/utils/landingCards.js';
import {
  buildPanelSyncAttachments,
  deletePersistentMediaFile,
  isSupportedMediaAttachment,
  resolveMediaSource,
  sanitizeAttachmentFilename,
  savePersistentMediaFile,
} from '../src/utils/mediaHelper.js';
import { isValidHttpUrl, resolveOptionalUrl, toSlug, truncateText } from '../src/utils/validation.js';

describe('Phase 2: Landing, Rules, Links, Announcements, Guides & FAQ', () => {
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
    client.guideService = new GuideService(db);

    await client.guildConfigService.setChannelSlot('g1', 'welcome', 'ch-welcome');
    await client.guildConfigService.setChannelSlot('g1', 'rules', 'ch-rules');
    await client.guildConfigService.setChannelSlot('g1', 'links', 'ch-links');
    await client.guildConfigService.setChannelSlot('g1', 'announcement', 'ch-announce');
    await client.guildConfigService.setChannelSlot('g1', 'ticket', 'ch-ticket');
    await client.guildConfigService.setChannelSlot('g1', 'shop:external-max', 'ch-shop');
    await client.guildConfigService.setChannelSlot('g1', 'guide:requirements', 'ch-req');
    await client.guildConfigService.setChannelSlot('g1', 'guide:emulator', 'ch-emu');
    await client.guildConfigService.setChannelSlot('g1', 'guide:free-fire', 'ch-ff');
    await client.guildConfigService.setMemberRole('g1', 'role-members');
    await client.guildConfigService.setClientRole('g1', 'role-clients');
  });

  afterEach(async () => {
    await pgClient.close();
  });

  it('validates URLs, slugs, truncation, and TTL cache expiration', async () => {
    expect(isValidHttpUrl('https://discord.com/invite/abc')).toBe(true);
    expect(isValidHttpUrl('http://localhost:3000/health')).toBe(true);
    expect(isValidHttpUrl('javascript:alert(1)')).toBe(false);
    expect(isValidHttpUrl('not-a-url')).toBe(false);

    expect(resolveOptionalUrl('clear', 'https://old.com')).toEqual({ ok: true, value: null });
    expect(resolveOptionalUrl('https://new.com', null)).toEqual({ ok: true, value: 'https://new.com' });
    expect(resolveOptionalUrl('bad-url', null).ok).toBe(false);

    expect(toSlug('  🎮FREE-FIRE  ')).toBe('free-fire');
    expect(truncateText('abcdef', 5)).toBe('ab...');

    const cache = new TtlCache<string, number>(20);
    cache.set('k', 42);
    expect(cache.get('k')).toBe(42);
    await new Promise((r) => setTimeout(r, 35));
    expect(cache.get('k')).toBeUndefined();
  });

  it('builds stacked Components V2 payloads (Welcome, Rules without verify, Links with 2 rows, Announcements) and resolves shop priority', async () => {
    const guildCfg = await client.guildConfigService!.getConfig('g1');
    const resolvedPrimary = resolvePrimaryShopChannelId({
      projects: 'ch-projects',
      'internal-max': 'ch-internal',
      'external-max': 'ch-ext-max',
    });
    expect(resolvedPrimary).toBe('ch-ext-max');

    const welcome = buildWelcomeCard({
      guildId: 'g1',
      guildName: 'SANU TEST',
      userId: 'u1',
      username: 'Tej',
      avatarUrl: 'https://cdn.discordapp.com/embed/avatars/0.png',
      accountCreatedAtMs: Date.now() - 86_400_000,
      memberCount: 150,
      welcomeConfig: {
        ...DEFAULT_WELCOME_CONFIG,
        bannerUrl: 'attachment://welcome.gif',
        accentColor: ACCENT_COLOR_MAP.cyan,
      },
      guildConfig: guildCfg,
    });
    expect(welcome.flags).toBe(MessageFlags.IsComponentsV2);
    const welcomeJson = JSON.stringify(welcome.components.map((c) => c.toJSON()));
    expect(welcomeJson).not.toContain('rules:verify');
    expect(welcomeJson).not.toContain('click verify');
    expect(welcomeJson).toContain('ch-shop');
    expect(welcomeJson).toContain('attachment://welcome.gif');

    const rules = buildRulesCard(DEFAULT_RULES_CONFIG);
    const rulesJson = rules.components.map((c) => c.toJSON());
    expect(rulesJson[0]?.type).toBe(ComponentType.Container);
    expect(JSON.stringify(rulesJson)).not.toContain('rules:verify');

    const manyLinks = Array.from({ length: 10 }, (_, idx) => ({
      id: `link-${idx}`,
      label: `Site ${idx + 1}`,
      url: `https://example.com/${idx + 1}`,
    }));
    const linksCard = buildLinksCard(
      {
        title: 'Directory',
        description: 'Official links',
        pingMembers: true,
        items: manyLinks,
      },
      'role-members',
    );
    const linksJson = linksCard.components.map((c) => c.toJSON());
    expect(linksJson[0]?.type).toBe(ComponentType.TextDisplay);
    const mainLinksContainer = linksJson[linksJson.length - 1] as {
      type: number;
      components: Array<{ type: number }>;
    };
    expect(mainLinksContainer.type).toBe(ComponentType.Container);
    const actionRows = mainLinksContainer.components.filter(
      (c) => c.type === ComponentType.ActionRow,
    );
    expect(actionRows).toHaveLength(2);

    const ann = buildAnnouncementCard({
      title: 'Patch Ready',
      message: 'All tools updated.',
      tag: 'OB55',
      pingText: '@everyone',
      imageUrl: 'https://example.com/banner.mp4',
      accentColor: ACCENT_COLOR_MAP.gold,
      authorTag: 'tEJ',
    });
    expect(ann.components).toHaveLength(4);
  });

  it('validates media attachments (GIF/video/image), persists files locally, and resolves URLs', async () => {
    expect(
      isSupportedMediaAttachment({ contentType: 'image/gif', name: 'banner.gif' } as Attachment),
    ).toBe(true);
    expect(
      isSupportedMediaAttachment({ contentType: 'video/mp4', name: 'promo.mp4' } as Attachment),
    ).toBe(true);
    expect(
      isSupportedMediaAttachment({
        contentType: 'application/x-msdownload',
        name: 'malware.exe',
      } as Attachment),
    ).toBe(false);
    expect(sanitizeAttachmentFilename('cool/../../banner!.gif')).toBe('banner.gif');

    const tempDir = await mkdtemp(path.join(tmpdir(), 'sanu-media-'));
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(Uint8Array.from([71, 73, 70, 56, 57, 97]), { status: 200 }),
    );
    try {
      const saved = await savePersistentMediaFile(
        'g1',
        'welcome-banner',
        {
          name: 'hero.gif',
          contentType: 'image/gif',
          size: 1024,
          url: 'https://cdn.example.com/hero.gif',
        } as Attachment,
        tempDir,
      );
      expect(saved.attachmentUrl).toBe('attachment://g1-welcome-banner.gif');

      const syncOpts = buildPanelSyncAttachments([saved.attachmentUrl], true, tempDir);
      expect(syncOpts.files).toHaveLength(1);
      expect(syncOpts.files?.[0]?.name).toBe('g1-welcome-banner.gif');

      const unchangedSync = buildPanelSyncAttachments([saved.attachmentUrl], false, tempDir);
      expect(unchangedSync.files).toBeUndefined();
      expect(unchangedSync.fallbackFiles).toHaveLength(1);

      const cleared = await resolveMediaSource({
        fileAttachment: null,
        rawUrl: 'clear',
        previousUrl: saved.attachmentUrl,
        filePrefix: 'g1-welcome-banner',
        persist: { guildId: 'g1', slot: 'welcome-banner', baseDir: tempDir },
      });
      expect(cleared).toMatchObject({ ok: true, url: null, mediaChanged: true });
      await deletePersistentMediaFile(saved.attachmentUrl, tempDir);
    } finally {
      fetchSpy.mockRestore();
      await rm(tempDir, { recursive: true, force: true });
    }
  });

  it('handles GuildMemberAdd welcome for humans, skips bots, and supports /welcome configure + test', async () => {
    const sentPayloads: unknown[] = [];
    const sendFn = vi.fn(async (p: unknown) => {
      sentPayloads.push(p);
      return { id: 'w-msg-1' };
    });

    const fakeGuild = {
      id: 'g1',
      name: 'TEST',
      ownerId: 'owner-1',
      memberCount: 42,
      channels: {
        fetch: vi.fn(async () => ({
          isTextBased: () => true,
          send: sendFn,
        })),
      },
      members: {
        fetch: vi.fn(async (uid: string) => ({
          id: uid,
          user: {
            id: uid,
            bot: false,
            username: 'Tej',
            displayAvatarURL: () => 'https://cdn.discordapp.com/embed/avatars/1.png',
          },
          guild: fakeGuild,
        })),
      },
    };

    // Bot join skipped
    await guildMemberAddEvent.execute(client, {
      id: 'bot-2',
      user: { id: 'bot-2', bot: true, username: 'OtherBot', displayAvatarURL: () => '' },
      guild: fakeGuild,
    } as unknown as GuildMember);
    expect(sendFn).not.toHaveBeenCalled();

    // Human join sends welcome card
    await guildMemberAddEvent.execute(client, {
      id: 'user-1',
      user: {
        id: 'user-1',
        bot: false,
        username: 'Player1',
        displayAvatarURL: () => 'https://cdn.discordapp.com/embed/avatars/1.png',
      },
      guild: fakeGuild,
    } as unknown as GuildMember);
    expect(sendFn).toHaveBeenCalledTimes(1);

    // /welcome configure + /welcome test
    const editReply = vi.fn().mockResolvedValue(undefined);
    await welcomeCommand.execute(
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
        reply: vi.fn(),
        options: {
          getSubcommand: () => 'configure',
          getString: (n: string) =>
            n === 'title' ? 'Welcome to INDRA!' : n === 'accent' ? 'gold' : null,
          getAttachment: () => null,
          getBoolean: () => false,
        },
      } as unknown as ChatInputCommandInteraction,
      client,
    );
    expect(editReply.mock.calls[0]?.[0]?.content).toContain('Updated `#WELCOME`');

    await welcomeCommand.execute(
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
        reply: vi.fn(),
        options: {
          getSubcommand: () => 'test',
        },
      } as unknown as ChatInputCommandInteraction,
      client,
    );
    expect(sendFn).toHaveBeenCalledTimes(2);
    expect(sentPayloads).toHaveLength(2);
  });

  it('handles /rules post, edit modal, and reset-default without any verify flow', async () => {
    const channelSend = vi.fn().mockResolvedValue({ id: 'rules-msg-1' });
    const messageEdit = vi.fn().mockResolvedValue(undefined);

    const fakeGuild = {
      id: 'g1',
      name: 'TEST',
      ownerId: 'owner-1',
      channels: {
        fetch: vi.fn(async () => ({
          isTextBased: () => true,
          send: channelSend,
          messages: {
            fetch: vi.fn(async () => ({ id: 'rules-msg-1', edit: messageEdit })),
          },
        })),
      },
    };

    // 1. /rules post creates message
    const editReply = vi.fn().mockResolvedValue(undefined);
    await rulesCommand.execute(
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
        reply: vi.fn(),
        options: {
          getSubcommand: () => 'post',
          getString: () => null,
          getAttachment: () => null,
        },
      } as unknown as ChatInputCommandInteraction,
      client,
    );
    expect(channelSend).toHaveBeenCalledTimes(1);

    // 2. /rules edit shows Modal
    const showModal = vi.fn().mockResolvedValue(undefined);
    await rulesCommand.execute(
      {
        inGuild: () => true,
        guild: fakeGuild,
        user: { id: 'owner-1' },
        memberPermissions: new PermissionsBitField([PermissionsBitField.Flags.Administrator]),
        member: { roles: [] },
        deferred: false,
        replied: false,
        showModal,
        reply: vi.fn(),
        options: { getSubcommand: () => 'edit' },
      } as unknown as ChatInputCommandInteraction,
      client,
    );
    expect(showModal).toHaveBeenCalledTimes(1);

    // 3. Modal submit edits live #RULES message in place
    const modalEditReply = vi.fn().mockResolvedValue(undefined);
    await handleRulesModal(
      {
        customId: 'rules:edit:modal',
        inGuild: () => true,
        guild: fakeGuild,
        deferReply: vi.fn().mockResolvedValue(undefined),
        editReply: modalEditReply,
        fields: {
          getTextInputValue: (id: string) =>
            id === 'rules_title'
              ? 'New Rules'
              : id === 'rules_subtitle'
                ? 'Follow strictly'
                : '1. Be kind.',
        },
      } as unknown as ModalSubmitInteraction,
      client,
    );
    expect(messageEdit).toHaveBeenCalledTimes(1);
    expect(modalEditReply.mock.calls[0]?.[0]?.content).toContain('**edited**');

    // 4. /rules reset-default edits live message back to 15 rules
    const resetEditReply = vi.fn().mockResolvedValue(undefined);
    await rulesCommand.execute(
      {
        inGuild: () => true,
        guild: fakeGuild,
        user: { id: 'owner-1' },
        memberPermissions: new PermissionsBitField([PermissionsBitField.Flags.Administrator]),
        member: { roles: [] },
        deferred: false,
        replied: false,
        deferReply: vi.fn().mockResolvedValue(undefined),
        editReply: resetEditReply,
        reply: vi.fn(),
        options: {
          getSubcommand: () => 'reset-default',
        },
      } as unknown as ChatInputCommandInteraction,
      client,
    );
    expect(messageEdit).toHaveBeenCalledTimes(2);
    expect(resetEditReply.mock.calls[0]?.[0]?.content).toContain('Restored default 15 rules');
  });

  it('handles /links CRUD + autocomplete and /announce quick + modal', async () => {
    const linksSend = vi.fn().mockResolvedValue({ id: 'links-msg-1' });
    const linksEdit = vi.fn().mockResolvedValue(undefined);
    const annSend = vi.fn().mockResolvedValue({ id: 'ann-msg-1' });

    const fakeGuild = {
      id: 'g1',
      name: 'TEST',
      ownerId: 'owner-1',
      channels: {
        fetch: vi.fn(async (id: string) => ({
          isTextBased: () => true,
          send: id === 'ch-announce' ? annSend : linksSend,
          messages: {
            fetch: vi.fn(async () => ({ id: 'links-msg-1', edit: linksEdit })),
          },
        })),
      },
    };

    const runLinks = async (sub: string, opts: Record<string, unknown> = {}) => {
      const editReply = vi.fn().mockResolvedValue(undefined);
      await linksCommand.execute(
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
          reply: vi.fn(),
          options: {
            getSubcommand: () => sub,
            getString: (k: string) => (opts[k] as string | undefined) ?? null,
            getAttachment: () => null,
            getBoolean: (k: string) => (opts[k] as boolean | undefined) ?? null,
          },
        } as unknown as ChatInputCommandInteraction,
        client,
      );
      return editReply.mock.calls[0]?.[0]?.content as string;
    };

    expect(await runLinks('add', { label: 'Website', url: 'bad-url' })).toContain('Invalid `url`');
    expect(
      await runLinks('add', { label: 'INDRA Store', url: 'https://indra.example.com', emoji: '🌐' }),
    ).toContain('**created**');
    expect(
      await runLinks('configure', { title: 'Official Directory', ping_members: true }),
    ).toContain('**edited**');

    const acRespond = vi.fn().mockResolvedValue(undefined);
    await linksCommand.autocomplete!(
      {
        guildId: 'g1',
        options: { getFocused: () => 'indra' },
        respond: acRespond,
      } as unknown as AutocompleteInteraction,
      client,
    );
    expect(acRespond.mock.calls[0]?.[0]).toEqual([{ name: 'INDRA Store', value: 'indra-store' }]);
    expect(await runLinks('remove', { link: 'indra-store' })).toContain('Removed link');

    // /announce quick + modal
    const annEditReply = vi.fn().mockResolvedValue(undefined);
    await announceCommand.execute(
      {
        inGuild: () => true,
        guild: fakeGuild,
        user: { id: 'owner-1', tag: 'tEJ' },
        memberPermissions: new PermissionsBitField([PermissionsBitField.Flags.Administrator]),
        member: { roles: [] },
        deferred: false,
        replied: false,
        deferReply: vi.fn().mockResolvedValue(undefined),
        editReply: annEditReply,
        reply: vi.fn(),
        options: {
          getSubcommand: () => 'quick',
          getAttachment: () => null,
          getString: (k: string) =>
            k === 'title'
              ? 'Update 1.0'
              : k === 'message'
                ? 'Everything is live.'
                : k === 'ping'
                  ? 'members'
                  : k === 'accent'
                    ? 'green'
                    : null,
        },
      } as unknown as ChatInputCommandInteraction,
      client,
    );
    expect(annSend).toHaveBeenCalledWith(
      expect.objectContaining({
        flags: MessageFlags.IsComponentsV2,
        allowedMentions: { roles: ['role-members'] },
      }),
    );

    const annModalReply = vi.fn().mockResolvedValue(undefined);
    await handleAnnounceModal(
      {
        customId: 'announce:modal:everyone:gold',
        inGuild: () => true,
        guild: fakeGuild,
        user: { tag: 'tEJ' },
        deferReply: vi.fn().mockResolvedValue(undefined),
        editReply: annModalReply,
        fields: {
          getTextInputValue: (k: string) =>
            k === 'ann_title' ? 'Sale' : k === 'ann_body' ? '50% off' : '',
        },
      } as unknown as ModalSubmitInteraction,
      client,
    );
    expect(annSend).toHaveBeenCalledTimes(2);
  });

  it('handles GuideService CRUD, /guide init-defaults + edit modal + delete + FAQ limit + /help', async () => {
    const sendsByChannel = new Map<string, number>();
    const editsByChannel = new Map<string, number>();
    const deletesByChannel = new Map<string, number>();

    const fakeGuild = {
      id: 'g1',
      name: 'TEST',
      ownerId: 'owner-1',
      channels: {
        fetch: vi.fn(async (id: string) => ({
          isTextBased: () => true,
          send: vi.fn(async () => {
            sendsByChannel.set(id, (sendsByChannel.get(id) ?? 0) + 1);
            return { id: `msg-${id}` };
          }),
          messages: {
            fetch: vi.fn(async (msgId: string) => ({
              id: msgId,
              edit: vi.fn(async () => {
                editsByChannel.set(id, (editsByChannel.get(id) ?? 0) + 1);
              }),
              delete: vi.fn(async () => {
                deletesByChannel.set(id, (deletesByChannel.get(id) ?? 0) + 1);
              }),
            })),
          },
        })),
      },
    };

    const runGuide = async (sub: string, opts: Record<string, unknown> = {}) => {
      const editReply = vi.fn().mockResolvedValue(undefined);
      const showModal = vi.fn().mockResolvedValue(undefined);
      const reply = vi.fn().mockResolvedValue(undefined);
      await guideCommand.execute(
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
            getInteger: (k: string) => (opts[k] as number | undefined) ?? null,
            getChannel: () => null,
          },
        } as unknown as ChatInputCommandInteraction,
        client,
      );
      return {
        content: editReply.mock.calls[0]?.[0]?.content as string | undefined,
        showModal,
      };
    };

    const initReply = await runGuide('init-defaults');
    expect(initReply.content).toContain('Initialized 3 default guide(s)');
    expect(sendsByChannel.get('ch-req')).toBe(1);
    expect(sendsByChannel.get('ch-emu')).toBe(1);
    expect(sendsByChannel.get('ch-ff')).toBe(1);

    // Markdown section formatter/parser round-trip & /guide edit modal
    const formatted = formatGuideSectionsForModal([
      { heading: 'Step 1', body: 'Download runtime' },
      { heading: 'Step 2', body: 'Reboot PC' },
    ]);
    const parsed = parseGuideSectionsFromText(formatted);
    expect(parsed).toEqual([
      { heading: 'Step 1', body: 'Download runtime' },
      { heading: 'Step 2', body: 'Reboot PC' },
    ]);

    const editTrigger = await runGuide('edit', { slug: 'requirements' });
    expect(editTrigger.showModal).toHaveBeenCalledTimes(1);

    const guideModalReply = vi.fn().mockResolvedValue(undefined);
    await handleGuideModal(
      {
        customId: 'guide:edit:modal:requirements',
        inGuild: () => true,
        guild: fakeGuild,
        deferReply: vi.fn().mockResolvedValue(undefined),
        editReply: guideModalReply,
        fields: {
          getTextInputValue: (k: string) =>
            k === 'guide_title'
              ? 'Updated Requirements'
              : k === 'guide_subtitle'
                ? 'Fresh tagline'
                : '## First\nBody A\n\n## Second\nBody B',
        },
      } as unknown as ModalSubmitInteraction,
      client,
    );
    expect(guideModalReply.mock.calls[0]?.[0]?.content).toContain('(2 section(s))');

    // Add FAQ updates live message in place
    const addFaqReply = await runGuide('add-faq', {
      slug: 'requirements',
      question: 'App fails to launch',
      answer: 'Run as Administrator.',
    });
    expect(addFaqReply.content).toContain('**edited**');
    expect(editsByChannel.get('ch-req')).toBe(2);

    // Replace section updates live message in place
    await runGuide('set-section', {
      slug: 'requirements',
      heading: '1️⃣ Updated OS List',
      body: 'Windows 11 recommended',
      replace_index: 1,
    });
    expect(editsByChannel.get('ch-req')).toBe(3);

    // Interactive FAQ select menu returns ephemeral Components V2 card
    const selectReply = vi.fn().mockResolvedValue(undefined);
    await handleGuideSelectMenu(
      {
        customId: 'guide:faq:requirements',
        inGuild: () => true,
        guildId: 'g1',
        values: ['app-fails-to-launch'],
        reply: selectReply,
      } as unknown as StringSelectMenuInteraction,
      client,
    );
    expect(selectReply).toHaveBeenCalledWith(
      expect.objectContaining({
        flags: [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral],
      }),
    );

    // Remove FAQ item
    await runGuide('remove-faq', { slug: 'requirements', topic: 'app-fails-to-launch' });
    const updatedGuide = await client.guideService!.getGuide('g1', 'requirements');
    expect(updatedGuide?.faqItemsJson.some((f) => f.id === 'app-fails-to-launch')).toBe(false);

    // Autocomplete topic returns remaining FAQ items
    const acRespond = vi.fn().mockResolvedValue(undefined);
    await guideCommand.autocomplete!(
      {
        guildId: 'g1',
        options: {
          getFocused: () => ({ name: 'topic', value: '' }),
          getString: () => 'requirements',
        },
        respond: acRespond,
      } as unknown as AutocompleteInteraction,
      client,
    );
    expect((acRespond.mock.calls[0]?.[0] as unknown[]).length).toBeGreaterThan(0);

    // Enforce 25-FAQ limit
    for (let i = 0; i < 22; i++) {
      await client.guideService!.addFaqItem('g1', 'requirements', `Topic ${i}`, 'Answer');
    }
    await expect(
      client.guideService!.addFaqItem('g1', 'requirements', 'Topic Overflow', 'Answer'),
    ).rejects.toThrow(/25 FAQ/);

    // /guide delete removes DB record and Discord message
    const delReply = await runGuide('delete', { slug: 'emulator' });
    expect(delReply.content).toContain('Deleted guide `emulator`');
    expect(deletesByChannel.get('ch-emu')).toBe(1);
    expect(await client.guideService!.getGuide('g1', 'emulator')).toBeNull();

    // /help renders member-only vs admin command sections
    const memberHelp = JSON.stringify(
      buildHelpCard({ guildName: 'TEST', guildId: 'g1', isAdmin: false }).components.map((c) =>
        c.toJSON(),
      ),
    );
    expect(memberHelp).not.toContain('/welcome configure');

    const adminHelpReply = vi.fn().mockResolvedValue(undefined);
    await helpCommand.execute(
      {
        inGuild: () => true,
        guildId: 'g1',
        guild: { name: 'TEST' },
        memberPermissions: new PermissionsBitField([PermissionsBitField.Flags.Administrator]),
        reply: adminHelpReply,
      } as unknown as ChatInputCommandInteraction,
      client,
    );
    expect(adminHelpReply).toHaveBeenCalledWith(
      expect.objectContaining({
        flags: [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral],
      }),
    );
    const helpPayload = JSON.stringify(adminHelpReply.mock.calls[0]?.[0]?.components.map((c: { toJSON: () => unknown }) => c.toJSON()));
    expect(helpPayload).toContain('/welcome configure');
    expect(helpPayload).toContain('ch-shop');
  });
});
