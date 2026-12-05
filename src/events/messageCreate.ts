import { Events, type GuildTextBasedChannel } from 'discord.js';
import { processGiveawayScreenshotAttachment } from '../services/giveawayWorkflow.js';
import { defineEvent } from '../types/bot.js';
import { logger } from '../utils/logger.js';

const activeClaimScans = new Set<number>();

function isImageAttachment(contentType: string | null, filename: string | null): boolean {
  if (contentType?.toLowerCase().startsWith('image/')) {
    return true;
  }
  const lower = (filename ?? '').toLowerCase();
  return (
    lower.endsWith('.png') ||
    lower.endsWith('.jpg') ||
    lower.endsWith('.jpeg') ||
    lower.endsWith('.webp') ||
    lower.endsWith('.gif')
  );
}

export const messageCreateEvent = defineEvent({
  name: Events.MessageCreate,
  async execute(client, message) {
    if (message.author.bot || !message.inGuild() || !message.guild) {
      return;
    }
    if (!client.giveawayService || message.attachments.size === 0) {
      return;
    }

    const imageAttachment = message.attachments.find((att) =>
      isImageAttachment(att.contentType, att.name),
    );
    if (!imageAttachment) {
      return;
    }

    const claim = await client.giveawayService
      .getActiveClaimByChannelId(message.guildId, message.channelId)
      .catch(() => null);

    if (!claim || claim.status === 'delivered' || claim.userId !== message.author.id) {
      return;
    }

    if (activeClaimScans.has(claim.id)) {
      await message
        .reply({
          content: '⏳ Still checking your previous screenshot — please wait a few seconds!',
        })
        .catch(() => undefined);
      return;
    }

    const giveaway = await client.giveawayService
      .getById(message.guildId, claim.giveawayId)
      .catch(() => null);
    if (!giveaway) {
      return;
    }

    activeClaimScans.add(claim.id);
    const statusMsg = await message
      .reply({
        content: '🔎 Inspecting your YouTube subscription screenshot with SANU AI...',
      })
      .catch(() => null);

    try {
      await processGiveawayScreenshotAttachment({
        client,
        guild: message.guild,
        channel: message.channel as GuildTextBasedChannel,
        claim,
        giveaway,
        attachment: {
          url: imageAttachment.url,
          contentType: imageAttachment.contentType,
          filename: imageAttachment.name,
          size: imageAttachment.size,
        },
        authorId: message.author.id,
      });
    } catch (error) {
      logger.error(
        'GiveawayVerify',
        `Failed checking screenshot in channel ${message.channelId}`,
        error,
      );
    } finally {
      activeClaimScans.delete(claim.id);
      if (statusMsg) {
        await statusMsg.delete().catch(() => undefined);
      }
    }
  },
});
