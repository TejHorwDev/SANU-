import type { RegisteredEvent } from '../types/bot.js';
import { clientReadyEvent } from './clientReady.js';
import { interactionCreateEvent } from './interactionCreate.js';

/**
 * Central event registry. Add new gateway events here.
 */
export const events: readonly RegisteredEvent[] = [
  clientReadyEvent,
  interactionCreateEvent,
];
