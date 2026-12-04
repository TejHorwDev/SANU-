import { GatewayIntentBits, MessageFlags, SlashCommandBuilder, type ChatInputCommandInteraction } from 'discord.js';
import { describe, expect, it, vi } from 'vitest';
import { pingCommand } from '../src/commands/general/ping.js';
import { commands } from '../src/commands/index.js';
import { interactionCreateEvent } from '../src/events/interactionCreate.js';
import { registerCommands, serializeCommands } from '../src/loaders/commandLoader.js';
import { BotClient, type BotCommand } from '../src/types/bot.js';

function createTestClient(): BotClient {
  return new BotClient({ intents: [GatewayIntentBits.Guilds] });
}

function createMockInteraction(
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
    reply,
    followUp,
  } as unknown as ChatInputCommandInteraction;

  return { interaction, reply, followUp };
}

describe('command registration and dispatch', () => {
  it('registers built-in commands and serializes JSON definitions', () => {
    const client = createTestClient();
    registerCommands(client, commands);

    expect(client.commands.has('ping')).toBe(true);
    const serialized = serializeCommands(commands);
    expect(serialized).toHaveLength(commands.length);
    expect(serialized[0]?.name).toBe('ping');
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

    const first = createMockInteraction('ping', '222222222222222222');
    await interactionCreateEvent.execute(client, first.interaction);

    expect(first.reply).toHaveBeenCalledTimes(1);
    expect(first.reply.mock.calls[0]?.[0]).toContain('42ms');

    const second = createMockInteraction('ping', '222222222222222222');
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

    const unknown = createMockInteraction('missing');
    await interactionCreateEvent.execute(client, unknown.interaction);
    expect(unknown.reply).toHaveBeenCalledWith({
      content: 'This command is not currently loaded on the bot.',
      flags: MessageFlags.Ephemeral,
    });

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const boom = createMockInteraction('boom');
      await interactionCreateEvent.execute(client, boom.interaction);
      expect(boom.reply).toHaveBeenCalledWith({
        content: 'Something went wrong while running this command.',
        flags: MessageFlags.Ephemeral,
      });
    } finally {
      errorSpy.mockRestore();
    }
  });
});
