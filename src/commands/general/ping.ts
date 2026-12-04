import { SlashCommandBuilder } from 'discord.js';
import type { BotCommand } from '../../types/bot.js';

export const pingCommand: BotCommand = {
  category: 'general',
  cooldownSeconds: 3,
  data: new SlashCommandBuilder()
    .setName('ping')
    .setDescription('Check if SANU is online and measure response latency.'),
  async execute(interaction, client) {
    const wsPing = Math.round(client.ws.ping);
    const wsDisplay = wsPing >= 0 ? `${wsPing}ms` : 'measuring...';
    const roundTripMs = Math.max(0, Date.now() - interaction.createdTimestamp);

    await interaction.reply(
      `Pong! WebSocket: **${wsDisplay}** | Round-trip: **${roundTripMs}ms**`,
    );
  },
};
