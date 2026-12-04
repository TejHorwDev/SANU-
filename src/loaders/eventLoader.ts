import type { ClientEvents } from 'discord.js';
import type { BotClient, RegisteredEvent } from '../types/bot.js';
import { logger } from '../utils/logger.js';

function bindEvent(client: BotClient, event: RegisteredEvent): void {
  const listener = (...args: ClientEvents[typeof event.name]): void => {
    Promise.resolve(event.execute(client, ...args)).catch((error: unknown) => {
      logger.error('Events', `Unhandled error in event "${String(event.name)}"`, error);
    });
  };

  if (event.once) {
    client.once(event.name, listener);
  } else {
    client.on(event.name, listener);
  }
}

/**
 * Bind all configured Discord lifecycle and interaction events to the client.
 */
export function registerEvents(client: BotClient, events: readonly RegisteredEvent[]): void {
  for (const event of events) {
    bindEvent(client, event);
  }
  logger.info('Events', `Registered ${events.length} event handler(s).`);
}
