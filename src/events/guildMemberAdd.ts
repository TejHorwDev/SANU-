import { existsSync } from 'node:fs';
import { Events, type GuildMember } from 'discord.js';
import { defineEvent, type BotClient } from '../types/bot.js';
import {
  buildWelcomeCard,
  DEFAULT_WELCOME_CONFIG,
  type WelcomePanelConfig,
} from '../utils/landingCards.js';
import { logger } from '../utils/logger.js';

export const WELCOME_PANEL_KEY = 'welcome-config';

export interface StoredWelcomePanelConfig extends WelcomePanelConfig {
  bannerLocalPath?: string | null;
  bannerFileName?: string | null;
}

export async function loadWelcomeConfig(
  client: BotClient,
  guildId: string,
): Promise<StoredWelcomePanelConfig> {
  if (!client.panelService) {
    return { ...DEFAULT_WELCOME_CONFIG, bannerLocalPath: null, bannerFileName: null };
  }
  const guildConfig = await client.guildConfigService?.getConfig(guildId);
  const panel = await client.panelService.getPanel(guildId, WELCOME_PANEL_KEY);
  const raw = panel?.payloadJson as Partial<StoredWelcomePanelConfig> | undefined;
  return {
    title: typeof raw?.title === 'string' && raw.title.trim() ? raw.title : DEFAULT_WELCOME_CONFIG.title,
    subtitle:
      typeof raw?.subtitle === 'string' && raw.subtitle.trim()
        ? raw.subtitle
        : DEFAULT_WELCOME_CONFIG.subtitle,
    eyebrow: typeof raw?.eyebrow === 'string' ? raw.eyebrow : null,
    greetingHeading: typeof raw?.greetingHeading === 'string' ? raw.greetingHeading : null,
    pingText: typeof raw?.pingText === 'string' ? raw.pingText : null,
    footerText: typeof raw?.footerText === 'string' ? raw.footerText : null,
    thumbnailUrl: raw?.thumbnailUrl ?? null,
    bannerUrl: raw?.bannerUrl ?? DEFAULT_WELCOME_CONFIG.bannerUrl,
    bannerLocalPath:
      typeof raw?.bannerLocalPath === 'string' && raw.bannerLocalPath.trim()
        ? raw.bannerLocalPath
        : null,
    bannerFileName:
      typeof raw?.bannerFileName === 'string' && raw.bannerFileName.trim()
        ? raw.bannerFileName
        : null,
    accentColor:
      typeof raw?.accentColor === 'number'
        ? raw.accentColor
        : guildConfig?.globalAccentColor ?? DEFAULT_WELCOME_CONFIG.accentColor,
    pingUser: typeof raw?.pingUser === 'boolean' ? raw.pingUser : DEFAULT_WELCOME_CONFIG.pingUser,
    showQuickStart: typeof raw?.showQuickStart === 'boolean' ? raw.showQuickStart : true,
    quickStartTitle: typeof raw?.quickStartTitle === 'string' ? raw.quickStartTitle : null,
    customButtons: Array.isArray(raw?.customButtons) ? raw.customButtons : [],
  };
}

export async function resolveWelcomeMediaForDispatch(
  guildId: string,
  welcomeConfig: StoredWelcomePanelConfig,
  client: BotClient,
): Promise<{
  files: Array<{ attachment: string | Buffer; name: string }>;
  bannerUrl: string | null | undefined;
  thumbnailUrl: string | null | undefined;
}> {
  const files: Array<{ attachment: string | Buffer; name: string }> = [];
  let resolvedBannerUrl = welcomeConfig.bannerUrl;
  let resolvedThumbnailUrl = welcomeConfig.thumbnailUrl;

  if (welcomeConfig.thumbnailUrl?.startsWith('dbmedia://') && client.mediaService) {
    const thumbFiles = await client.mediaService.resolveDiscordAttachments([
      welcomeConfig.thumbnailUrl,
    ]);
    if (thumbFiles.length > 0) {
      files.push(...thumbFiles);
    } else {
      resolvedThumbnailUrl = null;
    }
  }

  if (welcomeConfig.bannerUrl?.startsWith('dbmedia://') && client.mediaService) {
    const dbFiles = await client.mediaService.resolveDiscordAttachments([welcomeConfig.bannerUrl]);
    if (dbFiles.length > 0) {
      files.push(...dbFiles);
    } else {
      resolvedBannerUrl = null;
    }
  } else if (welcomeConfig.bannerUrl?.startsWith('attachment://')) {
    if (
      welcomeConfig.bannerLocalPath &&
      welcomeConfig.bannerFileName &&
      existsSync(welcomeConfig.bannerLocalPath)
    ) {
      files.push({
        attachment: welcomeConfig.bannerLocalPath,
        name: welcomeConfig.bannerFileName,
      });
    } else {
      logger.warn(
        'Welcome',
        `Saved local welcome media missing for guild ${guildId}; omitting banner attachment.`,
      );
      resolvedBannerUrl = null;
    }
  }

  return { files, bannerUrl: resolvedBannerUrl, thumbnailUrl: resolvedThumbnailUrl };
}

/**
 * Send the #WELCOME card for a guild member (used by GuildMemberAdd and /welcome test).
 */
export async function dispatchWelcomeMessage(
  member: GuildMember,
  client: BotClient,
): Promise<boolean> {
  if (!client.guildConfigService) {
    return false;
  }

  const guildConfig = await client.guildConfigService.getConfig(member.guild.id);
  const welcomeChannelId = guildConfig?.welcomeChannelId;
  if (!welcomeChannelId) {
    return false;
  }

  const channel = await member.guild.channels.fetch(welcomeChannelId);
  if (!channel || !channel.isTextBased() || !('send' in channel)) {
    logger.warn('Welcome', `Configured welcome channel ${welcomeChannelId} is not sendable.`);
    return false;
  }

  const welcomeConfig = await loadWelcomeConfig(client, member.guild.id);
  const media = await resolveWelcomeMediaForDispatch(member.guild.id, welcomeConfig, client);
  const effectiveConfig: WelcomePanelConfig = {
    ...welcomeConfig,
    bannerUrl: media.bannerUrl,
    thumbnailUrl: media.thumbnailUrl,
    accentColor: welcomeConfig.accentColor ?? guildConfig?.globalAccentColor,
  };

  const payload = buildWelcomeCard({
    guildId: member.guild.id,
    guildName: member.guild.name,
    userId: member.id,
    username: member.user.username,
    avatarUrl: member.user.displayAvatarURL({ extension: 'png', size: 256 }),
    accountCreatedAtMs: member.user.createdTimestamp,
    joinedAtMs: member.joinedTimestamp ?? Date.now(),
    memberCount: member.guild.memberCount,
    welcomeConfig: effectiveConfig,
    guildConfig,
  });

  await channel.send(media.files.length > 0 ? { ...payload, files: media.files } : payload);
  return true;
}

export const guildMemberAddEvent = defineEvent({
  name: Events.GuildMemberAdd,
  async execute(client, member) {
    if (member.user.bot) {
      return;
    }

    try {
      await dispatchWelcomeMessage(member, client);
    } catch (error) {
      logger.error(
        'Welcome',
        `Failed sending welcome card for ${member.user.tag} in ${member.guild.id}`,
        error,
      );
    }
  },
});
