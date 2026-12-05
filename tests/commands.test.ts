import {
  GatewayIntentBits,
  MessageFlags,
  SlashCommandBuilder,
  type AutocompleteInteraction,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type ModalSubmitInteraction,
  type StringSelectMenuInteraction,
} from 'discord.js';
import { describe, expect, it, vi } from 'vitest';
import { pingCommand } from '../src/commands/general/ping.js';
import { commands } from '../src/commands/index.js';
import { interactionCreateEvent } from '../src/events/interactionCreate.js';
import { registerCommands, serializeCommands } from '../src/loaders/commandLoader.js';
import { BotClient, type BotCommand } from '../src/types/bot.js';
import {
  clearAllEphemeralTimers,
  dismissPendingPickerInteraction,
  EPHEMERAL_MAX_TTL_MS,
  getActiveEphemeralTimerCount,
  scheduleEphemeralAutoDelete,
  trackPendingPickerInteraction,
} from '../src/utils/ephemeralCleanup.js';

function createTestClient(): BotClient {
  return new BotClient({ intents: [GatewayIntentBits.Guilds] });
}

function createMockChatInteraction(
  commandName: string,
  userId = '111111111111111111',
): {
  interaction: ChatInputCommandInteraction;
  reply: ReturnType<typeof vi.fn>;
  followUp: ReturnType<typeof vi.fn>;
} {
  const reply = vi.fn().mockResolvedValue(undefined);
  const followUp = vi.fn().mockResolvedValue(undefined);
  const interaction = {
    commandName,
    user: { id: userId },
    createdTimestamp: Date.now() - 12,
    replied: false,
    deferred: false,
    isChatInputCommand: () => true,
    isAutocomplete: () => false,
    isButton: () => false,
    isStringSelectMenu: () => false,
    isModalSubmit: () => false,
    reply,
    followUp,
  } as unknown as ChatInputCommandInteraction;

  return { interaction, reply, followUp };
}

describe('command registration and interaction routing', () => {
  it('registers all Phase 1-5 commands and serializes valid Discord payloads', () => {
    const client = createTestClient();
    registerCommands(client, commands);

    const names = commands.map((c) => c.data.name);
    expect(names).toEqual([
      'ping',
      'help',
      'setup',
      'welcome',
      'rules',
      'links',
      'announce',
      'guide',
      'shop',
      'giveaway',
      'ticket',
      'proof',
      'client',
      'review',
      'migrate',
      'play',
      'random',
      'search',
      'preview',
      'join',
      'unmute',
      'pause',
      'resume',
      'skip',
      'previous',
      'stop',
      'leave',
      'queue',
      'nowplaying',
      'filter',
      'seek',
      'jump',
      'remove',
      'clearqueue',
      'volume',
      'loop',
      'shuffle',
      '247',
      'autoplay',
      'lyrics',
      'music-theme',
    ]);
    for (const name of names) {
      expect(client.commands.has(name)).toBe(true);
    }
    const serialized = serializeCommands(commands);
    expect(serialized).toHaveLength(commands.length);
  });

  it('rejects duplicate command names', () => {
    const client = createTestClient();
    const duplicate: BotCommand = {
      data: new SlashCommandBuilder().setName('dup').setDescription('duplicate'),
      execute: async () => undefined,
    };

    expect(() => registerCommands(client, [duplicate, duplicate])).toThrow(
      /Duplicate command name/,
    );
  });

  it('executes /ping and enforces cooldown on rapid repeat calls', async () => {
    const client = createTestClient();
    Object.defineProperty(client, 'ws', { value: { ping: 42 } });
    registerCommands(client, [pingCommand]);

    const first = createMockChatInteraction('ping', '222222222222222222');
    await interactionCreateEvent.execute(client, first.interaction);

    expect(first.reply).toHaveBeenCalledTimes(1);
    expect(first.reply.mock.calls[0]?.[0]).toContain('42ms');

    const second = createMockChatInteraction('ping', '222222222222222222');
    await interactionCreateEvent.execute(client, second.interaction);

    expect(second.reply).toHaveBeenCalledWith(
      expect.objectContaining({
        flags: MessageFlags.Ephemeral,
      }),
    );
  });

  it('replies ephemerally when an unknown command or throwing handler runs', async () => {
    const client = createTestClient();
    const failingCommand: BotCommand = {
      data: new SlashCommandBuilder().setName('boom').setDescription('throws'),
      execute: async () => {
        throw new Error('simulated failure');
      },
    };
    registerCommands(client, [failingCommand]);

    const unknown = createMockChatInteraction('missing');
    await interactionCreateEvent.execute(client, unknown.interaction);
    expect(unknown.reply).toHaveBeenCalledWith({
      content: 'This command is not currently loaded on the bot.',
      flags: MessageFlags.Ephemeral,
    });

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const boom = createMockChatInteraction('boom');
      await interactionCreateEvent.execute(client, boom.interaction);
      expect(boom.reply).toHaveBeenCalledWith({
        content: 'Something went wrong while running this command.',
        flags: MessageFlags.Ephemeral,
      });
    } finally {
      errorSpy.mockRestore();
    }
  });

  it('routes button, select menu, and modal interactions by customId prefix', async () => {
    const client = createTestClient();
    const btnHandler = vi.fn().mockResolvedValue(undefined);
    const selectHandler = vi.fn().mockResolvedValue(undefined);
    const modalHandler = vi.fn().mockResolvedValue(undefined);

    client.buttons.set('ticket', btnHandler);
    client.selectMenus.set('faq', selectHandler);
    client.modals.set('review', modalHandler);

    const buttonInt = {
      customId: 'ticket:open:external-max',
      replied: false,
      deferred: false,
      isChatInputCommand: () => false,
      isAutocomplete: () => false,
      isButton: () => true,
      isStringSelectMenu: () => false,
      isModalSubmit: () => false,
      reply: vi.fn(),
      followUp: vi.fn(),
    } as unknown as ButtonInteraction;
    await interactionCreateEvent.execute(client, buttonInt);
    expect(btnHandler).toHaveBeenCalledTimes(1);

    const selectInt = {
      customId: 'faq:requirements',
      replied: false,
      deferred: false,
      isChatInputCommand: () => false,
      isAutocomplete: () => false,
      isButton: () => false,
      isStringSelectMenu: () => true,
      isModalSubmit: () => false,
      reply: vi.fn(),
      followUp: vi.fn(),
    } as unknown as StringSelectMenuInteraction;
    await interactionCreateEvent.execute(client, selectInt);
    expect(selectHandler).toHaveBeenCalledTimes(1);

    const modalInt = {
      customId: 'review:submit',
      replied: false,
      deferred: false,
      isChatInputCommand: () => false,
      isAutocomplete: () => false,
      isButton: () => false,
      isStringSelectMenu: () => false,
      isModalSubmit: () => true,
      reply: vi.fn(),
      followUp: vi.fn(),
    } as unknown as ModalSubmitInteraction;
    await interactionCreateEvent.execute(client, modalInt);
    expect(modalHandler).toHaveBeenCalledTimes(1);

    const unknownBtnReply = vi.fn().mockResolvedValue(undefined);
    const unknownBtn = {
      customId: 'stale:action',
      replied: false,
      deferred: false,
      isChatInputCommand: () => false,
      isAutocomplete: () => false,
      isButton: () => true,
      isStringSelectMenu: () => false,
      isModalSubmit: () => false,
      reply: unknownBtnReply,
      followUp: vi.fn(),
    } as unknown as ButtonInteraction;
    await interactionCreateEvent.execute(client, unknownBtn);
    expect(unknownBtnReply).toHaveBeenCalledWith({
      content: 'This button action is not currently active.',
      flags: MessageFlags.Ephemeral,
    });

    const autoSpy = vi.fn().mockResolvedValue(undefined);
    const autoCmd: BotCommand = {
      data: new SlashCommandBuilder().setName('auto').setDescription('auto'),
      execute: async () => undefined,
      autocomplete: autoSpy,
    };
    registerCommands(client, [autoCmd]);
    const autoInt = {
      commandName: 'auto',
      isAutocomplete: () => true,
      isChatInputCommand: () => false,
      respond: vi.fn().mockResolvedValue(undefined),
    } as unknown as AutocompleteInteraction;
    await interactionCreateEvent.execute(client, autoInt);
    expect(autoSpy).toHaveBeenCalledTimes(1);
  });

  it('auto-deletes ephemeral replies after 5 minutes and dismisses used pickers immediately', async () => {
    vi.useFakeTimers();
    clearAllEphemeralTimers();

    try {
      expect(EPHEMERAL_MAX_TTL_MS).toBe(300_000);

      // 1. Public replies are not auto-deleted; ephemeral replies auto-delete at 5 minutes
      const publicDelete = vi.fn().mockResolvedValue(undefined);
      expect(
        scheduleEphemeralAutoDelete({ id: 'pub-1', ephemeral: false, deleteReply: publicDelete }),
      ).toBe(false);

      const ephDelete = vi.fn().mockResolvedValue(undefined);
      const client = createTestClient();
      const ephemeralCmd: BotCommand = {
        data: new SlashCommandBuilder().setName('eph').setDescription('ephemeral test'),
        execute: async (i) => {
          await i.reply({ content: 'secret', flags: MessageFlags.Ephemeral });
        },
      };
      registerCommands(client, [ephemeralCmd]);

      const ephInt = {
        id: 'eph-1',
        commandName: 'eph',
        user: { id: 'u1' },
        createdTimestamp: Date.now(),
        ephemeral: true,
        replied: true,
        deferred: false,
        isChatInputCommand: () => true,
        isAutocomplete: () => false,
        isButton: () => false,
        isStringSelectMenu: () => false,
        isModalSubmit: () => false,
        reply: vi.fn().mockResolvedValue(undefined),
        followUp: vi.fn(),
        deleteReply: ephDelete,
      } as unknown as ChatInputCommandInteraction;

      await interactionCreateEvent.execute(client, ephInt);
      expect(getActiveEphemeralTimerCount()).toBe(1);

      await vi.advanceTimersByTimeAsync(EPHEMERAL_MAX_TTL_MS - 1000);
      expect(ephDelete).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(1000);
      expect(ephDelete).toHaveBeenCalledTimes(1);
      expect(getActiveEphemeralTimerCount()).toBe(0);

      // 2. Unused picker auto-deletes after 5m; used picker dismisses immediately via dismissPendingPickerInteraction
      const unusedDelete = vi.fn().mockResolvedValue(undefined);
      trackPendingPickerInteraction('review:u2', { id: 'pick-u2', ephemeral: true, deleteReply: unusedDelete });
      await vi.advanceTimersByTimeAsync(EPHEMERAL_MAX_TTL_MS);
      expect(unusedDelete).toHaveBeenCalledTimes(1);

      const usedDelete = vi.fn().mockResolvedValue(undefined);
      trackPendingPickerInteraction('shop:u3', { id: 'pick-u3', ephemeral: true, deleteReply: usedDelete });
      await dismissPendingPickerInteraction('shop:u3');
      expect(usedDelete).toHaveBeenCalledTimes(1);
      expect(getActiveEphemeralTimerCount()).toBe(0);
    } finally {
      clearAllEphemeralTimers();
      vi.useRealTimers();
    }
  });
});
