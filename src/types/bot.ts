import {
  Client,
  Collection,
  type AutocompleteInteraction,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type ClientEvents,
  type ClientOptions,
  type ModalSubmitInteraction,
  type RESTPostAPIApplicationCommandsJSONBody,
  type StringSelectMenuInteraction,
} from 'discord.js';
import type { EnvConfig } from '../config/env.js';
import type { BotDatabase, DatabaseHandle } from '../db/client.js';
import type { DeliveryService } from '../services/deliveryService.js';
import type { GiveawayService } from '../services/giveawayService.js';
import type { GuideService } from '../services/guideService.js';
import type { GuildConfigService } from '../services/guildConfigService.js';
import type { MediaService } from '../services/mediaService.js';
import type { MusicService } from '../services/musicService.js';
import type { OrderService } from '../services/orderService.js';
import type { PanelService } from '../services/panelService.js';
import type { ProductService } from '../services/productService.js';
import type { ReviewService } from '../services/reviewService.js';
import type { TicketService } from '../services/ticketService.js';

export interface SlashCommandData {
  readonly name: string;
  toJSON(): RESTPostAPIApplicationCommandsJSONBody;
}

export interface BotCommand {
  readonly data: SlashCommandData;
  readonly category?: string;
  readonly cooldownSeconds?: number;
  execute(interaction: ChatInputCommandInteraction, client: BotClient): Promise<void>;
  autocomplete?(interaction: AutocompleteInteraction, client: BotClient): Promise<void>;
}

export type ButtonHandler = (
  interaction: ButtonInteraction,
  client: BotClient,
) => Promise<void>;

export type SelectMenuHandler = (
  interaction: StringSelectMenuInteraction,
  client: BotClient,
) => Promise<void>;

export type ModalHandler = (
  interaction: ModalSubmitInteraction,
  client: BotClient,
) => Promise<void>;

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
 * Typed Discord client holding registries, config, and database services.
 */
export class BotClient extends Client {
  readonly commands = new Collection<string, BotCommand>();
  readonly cooldowns = new Collection<string, Collection<string, number>>();
  readonly buttons = new Collection<string, ButtonHandler>();
  readonly selectMenus = new Collection<string, SelectMenuHandler>();
  readonly modals = new Collection<string, ModalHandler>();

  env: EnvConfig | null = null;
  dbHandle: DatabaseHandle | null = null;
  db: BotDatabase | null = null;
  guildConfigService: GuildConfigService | null = null;
  mediaService: MediaService | null = null;
  panelService: PanelService | null = null;
  guideService: GuideService | null = null;
  productService: ProductService | null = null;
  ticketService: TicketService | null = null;
  orderService: OrderService | null = null;
  deliveryService: DeliveryService | null = null;
  giveawayService: GiveawayService | null = null;
  reviewService: ReviewService | null = null;
  musicService: MusicService | null = null;

  constructor(options: ClientOptions) {
    super(options);
  }
}
