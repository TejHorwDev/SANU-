import type { BotCommand } from '../types/bot.js';
import { pingCommand } from './general/ping.js';

/**
 * Central command registry. Add new commands here as modules grow.
 */
export const commands: readonly BotCommand[] = [pingCommand];
