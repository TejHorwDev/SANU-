import { REST, Routes } from 'discord.js';
import { commands } from './commands/index.js';
import { loadEnv } from './config/env.js';
import { serializeCommands } from './loaders/commandLoader.js';
import { logger } from './utils/logger.js';

async function deployCommands(): Promise<void> {
  const env = loadEnv();
  logger.setLevel(env.LOG_LEVEL);

  const forceGlobal = process.argv.includes('--global');
  const body = serializeCommands(commands);

  const rest = new REST().setToken(env.DISCORD_TOKEN);
  const useGuildScope = Boolean(env.DISCORD_GUILD_ID) && !forceGlobal;
  const route =
    useGuildScope && env.DISCORD_GUILD_ID
      ? Routes.applicationGuildCommands(env.DISCORD_CLIENT_ID, env.DISCORD_GUILD_ID)
      : Routes.applicationCommands(env.DISCORD_CLIENT_ID);

  logger.info(
    'Deploy',
    `Deploying ${body.length} slash command(s) ${useGuildScope ? `to guild ${env.DISCORD_GUILD_ID}` : 'globally'}...`,
  );

  const deployed = (await rest.put(route, { body })) as unknown[];
  logger.info('Deploy', `Successfully registered ${deployed.length} slash command(s).`);
}

deployCommands().catch((error: unknown) => {
  logger.error('Deploy', 'Slash command deployment failed', error);
  process.exit(1);
});
