import { Events } from 'discord.js';
import { defineEvent } from '../types/bot.js';
import { logger } from '../utils/logger.js';

export const voiceStateUpdateEvent = defineEvent({
  name: Events.VoiceStateUpdate,
  async execute(client, oldState, newState) {
    if (!client.musicService) return;

    const guild = newState.guild ?? oldState.guild;
    const player = client.musicService.getPlayer(guild.id);
    if (!player) return;

    const botUserId = client.user?.id;
    const memberId = newState.id ?? oldState.id;

    // Bot itself was disconnected or moved channels externally.
    if (botUserId && memberId === botUserId) {
      if (oldState.channelId && !newState.channelId) {
        if (player.isSwitchingVoice) {
          return;
        }
        logger.info('MusicVoice', `Bot externally disconnected from voice in guild ${guild.id}`);
        client.musicService.destroyGuildPlayer(guild.id);
        return;
      }

      if (newState.channelId && newState.channelId !== oldState.channelId) {
        player.voiceChannelId = newState.channelId;
      }
    }

    const activeVcId = player.activeVoiceChannelId;
    if (!activeVcId) return;

    const voiceChannel = guild.channels.cache.get(activeVcId);
    if (!voiceChannel || !voiceChannel.isVoiceBased()) return;

    const humanCount = voiceChannel.members.filter((member) => !member.user.bot).size;
    if (humanCount === 0) {
      player.startEmptyChannelTimer();
    } else {
      player.cancelEmptyChannelTimer();
    }
  },
});
