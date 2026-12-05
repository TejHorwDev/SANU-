import type { RegisteredEvent } from '../types/bot.js';
import { clientReadyEvent } from './clientReady.js';
import { guildMemberAddEvent } from './guildMemberAdd.js';
import { interactionCreateEvent } from './interactionCreate.js';
import { messageCreateEvent } from './messageCreate.js';
import { voiceStateUpdateEvent } from './voiceStateUpdate.js';

/**
 * Central event registry. Add new gateway events here.
 */
export const events: readonly RegisteredEvent[] = [
  clientReadyEvent,
  interactionCreateEvent,
  guildMemberAddEvent,
  voiceStateUpdateEvent,
  messageCreateEvent,
];
