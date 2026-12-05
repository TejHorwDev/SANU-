import type { BotCommand } from '../types/bot.js';
import { announceCommand } from './admin/announce.js';
import { clientCommand } from './admin/client.js';
import { giveawayCommand } from './admin/giveaway.js';
import { guideCommand } from './admin/guide.js';
import { linksCommand } from './admin/links.js';
import { migrateCommand } from './admin/migrate.js';
import { proofCommand } from './admin/proof.js';
import { rulesCommand } from './admin/rules.js';
import { setupCommand } from './admin/setup.js';
import { shopCommand } from './admin/shop.js';
import { ticketCommand } from './admin/ticket.js';
import { welcomeCommand } from './admin/welcome.js';
import { helpCommand } from './general/help.js';
import { pingCommand } from './general/ping.js';
import { reviewCommand } from './general/review.js';
import { musicCommands } from './music/commands.js';

/**
 * Central command registry. Add new commands here as modules grow.
 */
export const commands: readonly BotCommand[] = [
  pingCommand,
  helpCommand,
  setupCommand,
  welcomeCommand,
  rulesCommand,
  linksCommand,
  announceCommand,
  guideCommand,
  shopCommand,
  giveawayCommand,
  ticketCommand,
  proofCommand,
  clientCommand,
  reviewCommand,
  migrateCommand,
  ...musicCommands,
];
