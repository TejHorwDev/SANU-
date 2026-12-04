import {
  Client,
  Collection,
  type ChatInputCommandInteraction,
  type ClientEvents,
  type ClientOptions,
  type RESTPostAPIApplicationCommandsJSONBody,
} from 'discord.js';

export interface SlashCommandData {
  readonly name: string;
  toJSON(): RESTPostAPIApplicationCommandsJSONBody;
}

export interface BotCommand {
  readonly data: SlashCommandData;
  readonly category?: string;
  readonly cooldownSeconds?: number;
  execute(interaction: ChatInputCommandInteraction, client: BotClient): Promise<void>;
}

export interface BotEvent<K extends keyof ClientEvents = keyof ClientEvents> {
  readonly name: K;
  readonly once?: boolean;
  execute(client: BotClient, ...args: ClientEvents[K]): Promise<void> | void;
}

/**
 * Type-erased event handle created via `defineEvent` for heterogeneous registration.
 */
export interface RegisteredEvent {
  readonly name: keyof ClientEvents;
  readonly once?: boolean;
  execute(client: BotClient, ...args: unknown[]): Promise<void> | void;
}

/**
 * Define a strictly typed Discord event handler for registration.
 */
export function defineEvent<K extends keyof ClientEvents>(event: BotEvent<K>): RegisteredEvent {
  return event as unknown as RegisteredEvent;
}

/**
 * Typed Discord client holding the command and cooldown registries.
 */
export class BotClient extends Client {
  readonly commands = new Collection<string, BotCommand>();
  readonly cooldowns = new Collection<string, Collection<string, number>>();

  constructor(options: ClientOptions) {
    super(options);
  }
}
