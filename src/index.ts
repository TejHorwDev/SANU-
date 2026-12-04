import { Events } from 'discord.js';
import { createBotClient } from './client.js';
import { commands } from './commands/index.js';
import { loadEnv } from './config/env.js';
import { events } from './events/index.js';
import { registerCommands } from './loaders/commandLoader.js';
import { registerEvents } from './loaders/eventLoader.js';
import { logger } from './utils/logger.js';

async function bootstrap(): Promise<void> {
  const env = loadEnv();
  logger.setLevel(env.LOG_LEVEL);

  const client = createBotClient();

  client.on(Events.Error, (error) => {
    logger.error('Gateway', 'Discord client error', error);
  });

  registerCommands(client, commands);
  registerEvents(client, events);

  let shuttingDown = false;
  const shutdown = (signal: string): void => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    logger.info('Lifecycle', `Received ${signal}; shutting down SANU gracefully...`);
    client.destroy();
    process.exit(0);
  };

  process.once('SIGINT', () => shutdown('SIGINT'));
  process.once('SIGTERM', () => shutdown('SIGTERM'));

  process.on('unhandledRejection', (reason) => {
    logger.error('Process', 'Unhandled promise rejection', reason);
  });

  process.on('uncaughtException', (error) => {
    logger.error('Process', 'Uncaught exception', error);
    client.destroy();
    process.exit(1);
  });

  await client.login(env.DISCORD_TOKEN);
}

bootstrap().catch((error: unknown) => {
  logger.error('Bootstrap', 'Failed to start SANU', error);
  process.exit(1);
});
