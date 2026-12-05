import { Events } from 'discord.js';
import { createBotClient } from './client.js';
import { handleAnnounceModal } from './commands/admin/announce.js';
import { handleGiveawayButton } from './commands/admin/giveaway.js';
import { handleGuideButton, handleGuideModal, handleGuideSelectMenu } from './commands/admin/guide.js';
import { handleRulesModal } from './commands/admin/rules.js';
import { handleSetupButton } from './commands/admin/setup.js';
import {
  handleShopButton,
  handleShopModal,
  handleShopSelectMenu,
} from './commands/admin/shop.js';
import {
  handleTicketButton,
  handleTicketModal,
  handleTicketSelectMenu,
} from './commands/admin/ticket.js';
import {
  handleReviewButton,
  handleReviewModal,
  handleReviewSelectMenu,
} from './commands/general/review.js';
import {
  attachMusicServiceHooks,
  handleMusicButton,
  handleMusicSelectMenu,
} from './commands/music/handlers.js';
import { commands } from './commands/index.js';
import { loadEnv } from './config/env.js';
import { createPostgresDatabase } from './db/client.js';
import { events } from './events/index.js';
import { registerCommands } from './loaders/commandLoader.js';
import { registerEvents } from './loaders/eventLoader.js';
import { startBotControlServer } from './server/botControlServer.js';
import type { HealthServerHandle } from './server/health.js';
import { DeliveryService } from './services/deliveryService.js';
import { GiveawayService } from './services/giveawayService.js';
import { GuideService } from './services/guideService.js';
import { GuildConfigService } from './services/guildConfigService.js';
import { MediaService } from './services/mediaService.js';
import { MusicService } from './services/musicService.js';
import { OrderService } from './services/orderService.js';
import { startOrderExpiryScheduler } from './services/orderWorkflow.js';
import { PanelService } from './services/panelService.js';
import { ProductService } from './services/productService.js';
import { ReviewService } from './services/reviewService.js';
import { TicketService } from './services/ticketService.js';
import { clearAllEphemeralTimers } from './utils/ephemeralCleanup.js';
import { logger } from './utils/logger.js';
import { setDbMediaBinaryLoader } from './utils/musicCardRenderer.js';
import { setMusicCardMediaService } from './utils/musicCards.js';

async function bootstrap(): Promise<void> {
  const env = loadEnv();
  logger.setLevel(env.LOG_LEVEL);

  const client = createBotClient();
  client.env = env;

  if (env.DATABASE_URL) {
    const dbHandle = await createPostgresDatabase(env.DATABASE_URL);
    client.dbHandle = dbHandle;
    client.db = dbHandle.db;
    client.guildConfigService = new GuildConfigService(dbHandle.db);
    client.mediaService = new MediaService(dbHandle.db);
    client.panelService = new PanelService(dbHandle.db, client.mediaService);
    client.guideService = new GuideService(dbHandle.db);
    client.productService = new ProductService(dbHandle.db);
    client.ticketService = new TicketService(dbHandle.db);
    client.orderService = new OrderService(dbHandle.db);
    client.deliveryService = new DeliveryService(dbHandle.db);
    client.giveawayService = new GiveawayService(dbHandle.db);
    client.reviewService = new ReviewService(dbHandle.db);
    setMusicCardMediaService(client.mediaService);
    setDbMediaBinaryLoader(async (id) => {
      const bin = await client.mediaService?.getMediaBinary(id);
      return bin?.buffer ?? null;
    });
  } else {
    logger.warn(
      'Database',
      'DATABASE_URL is not set; running in non-persistent dev mode (database commands disabled).',
    );
  }

  client.musicService = new MusicService(client.db, client);
  client.musicService.initLavalink();
  attachMusicServiceHooks(client, client.musicService);

  client.on(Events.Error, (error) => {
    logger.error('Gateway', 'Discord client error', error);
  });

  registerCommands(client, commands);
  registerEvents(client, events);

  client.buttons.set('setup', async (interaction) => {
    await handleSetupButton(interaction);
  });
  client.buttons.set('guide', async (interaction, botClient) => {
    await handleGuideButton(interaction, botClient);
  });
  client.buttons.set('shop', async (interaction, botClient) => {
    await handleShopButton(interaction, botClient);
  });
  client.buttons.set('ticket', async (interaction, botClient) => {
    await handleTicketButton(interaction, botClient);
  });
  client.buttons.set('giveaway', async (interaction, botClient) => {
    await handleGiveawayButton(interaction, botClient);
  });
  client.buttons.set('review', async (interaction, botClient) => {
    await handleReviewButton(interaction, botClient);
  });
  client.buttons.set('music', async (interaction, botClient) => {
    await handleMusicButton(interaction, botClient);
  });

  client.selectMenus.set('guide', async (interaction, botClient) => {
    await handleGuideSelectMenu(interaction, botClient);
  });
  client.selectMenus.set('shop', async (interaction, botClient) => {
    await handleShopSelectMenu(interaction, botClient);
  });
  client.selectMenus.set('ticket', async (interaction) => {
    await handleTicketSelectMenu(interaction);
  });
  client.selectMenus.set('review', async (interaction) => {
    await handleReviewSelectMenu(interaction);
  });
  client.selectMenus.set('music', async (interaction, botClient) => {
    await handleMusicSelectMenu(interaction, botClient);
  });

  client.modals.set('rules', async (interaction, botClient) => {
    await handleRulesModal(interaction, botClient);
  });
  client.modals.set('announce', async (interaction, botClient) => {
    await handleAnnounceModal(interaction, botClient);
  });
  client.modals.set('guide', async (interaction, botClient) => {
    await handleGuideModal(interaction, botClient);
  });
  client.modals.set('shop', async (interaction, botClient) => {
    await handleShopModal(interaction, botClient);
  });
  client.modals.set('ticket', async (interaction, botClient) => {
    await handleTicketModal(interaction, botClient);
  });
  client.modals.set('review', async (interaction, botClient) => {
    await handleReviewModal(interaction, botClient);
  });

  let healthServer: HealthServerHandle | null = null;
  let expiryScheduler: { stop(): void } | null = null;
  if (env.ENABLE_HEALTH_SERVER) {
    healthServer = await startBotControlServer(
      env.PORT,
      async () => ({
        discordReady: client.isReady(),
        databaseConnected: client.dbHandle ? await client.dbHandle.ping() : false,
      }),
      client,
    );
  }

  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    logger.info('Lifecycle', `Received ${signal}; shutting down SANU gracefully...`);

    if (expiryScheduler) {
      expiryScheduler.stop();
    }
    client.musicService?.destroyAllPlayers();
    clearAllEphemeralTimers();
    if (healthServer) {
      await healthServer.close().catch((err) => logger.warn('Health', 'Failed closing health server', err));
    }
    if (client.dbHandle) {
      await client.dbHandle.close().catch((err) => logger.warn('Database', 'Failed closing DB pool', err));
    }
    client.destroy();
    process.exit(0);
  };

  process.once('SIGINT', () => void shutdown('SIGINT'));
  process.once('SIGTERM', () => void shutdown('SIGTERM'));

  process.on('unhandledRejection', (reason) => {
    logger.error('Process', 'Unhandled promise rejection', reason);
  });

  process.on('uncaughtException', (error) => {
    const code = (error as { code?: string })?.code;
    if (code === 'ERR_STREAM_PREMATURE_CLOSE') {
      logger.warn('MusicVoice', 'Suppressed transient voice stream premature close error', error.message);
      return;
    }
    logger.error('Process', 'Uncaught exception', error);
    void (async () => {
      if (expiryScheduler) {
        expiryScheduler.stop();
      }
      clearAllEphemeralTimers();
      if (healthServer) {
        await healthServer.close().catch(() => undefined);
      }
      if (client.dbHandle) {
        await client.dbHandle.close().catch(() => undefined);
      }
      client.destroy();
      process.exit(1);
    })();
  });

  await client.login(env.DISCORD_TOKEN);
  if (client.orderService) {
    expiryScheduler = startOrderExpiryScheduler(client);
  }
}

bootstrap().catch((error: unknown) => {
  logger.error('Bootstrap', 'Failed to start SANU', error);
  process.exit(1);
});
