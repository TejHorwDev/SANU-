import {
  PermissionFlagsBits,
  SlashCommandBuilder,
  type Guild,
} from 'discord.js';
import type { BotClient, BotCommand } from '../../types/bot.js';
import { ensureAdminCommand } from '../../utils/adminGuard.js';
import {
  ACCENT_CHOICES,
  ACCENT_COLOR_MAP,
  buildLinksCard,
  DEFAULT_LINKS_CONFIG,
  type AccentTheme,
  type LinkDirectoryItem,
  type LinksPanelConfig,
} from '../../utils/landingCards.js';
import { buildPanelSyncAttachments, resolveMediaSource } from '../../utils/mediaHelper.js';
import { isValidHttpUrl, toSlug } from '../../utils/validation.js';

export const LINKS_PANEL_KEY = 'links';

async function loadLinksConfig(client: BotClient, guildId: string): Promise<LinksPanelConfig> {
  if (!client.panelService) {
    return { ...DEFAULT_LINKS_CONFIG, items: [] };
  }
  const panel = await client.panelService.getPanel(guildId, LINKS_PANEL_KEY);
  const raw = panel?.payloadJson as Partial<LinksPanelConfig> | undefined;
  return {
    title: typeof raw?.title === 'string' && raw.title.trim() ? raw.title : DEFAULT_LINKS_CONFIG.title,
    eyebrow: typeof raw?.eyebrow === 'string' ? raw.eyebrow : null,
    description:
      typeof raw?.description === 'string' && raw.description.trim()
        ? raw.description
        : DEFAULT_LINKS_CONFIG.description,
    footerText: typeof raw?.footerText === 'string' ? raw.footerText : null,
    pingMembers:
      typeof raw?.pingMembers === 'boolean' ? raw.pingMembers : DEFAULT_LINKS_CONFIG.pingMembers,
    thumbnailUrl: raw?.thumbnailUrl ?? DEFAULT_LINKS_CONFIG.thumbnailUrl,
    bannerUrl: raw?.bannerUrl ?? DEFAULT_LINKS_CONFIG.bannerUrl,
    accentColor:
      typeof raw?.accentColor === 'number' ? raw.accentColor : DEFAULT_LINKS_CONFIG.accentColor,
    items: Array.isArray(raw?.items) ? (raw.items as LinkDirectoryItem[]) : [],
  };
}

async function syncLinksPanel(
  guild: Guild,
  client: BotClient,
  channelId: string,
  memberRoleId: string | null | undefined,
  config: LinksPanelConfig,
  mediaChanged = false,
) {
  const payload = buildLinksCard(config, memberRoleId, new Date());
  const attachments = buildPanelSyncAttachments(
    [config.thumbnailUrl, config.bannerUrl],
    mediaChanged,
  );
  return client.panelService!.syncDiscordPanel({
    guild,
    panelKey: LINKS_PANEL_KEY,
    channelId,
    payload: attachments.files ? { ...payload, files: attachments.files } : payload,
    fallbackFiles: attachments.fallbackFiles,
    clearAttachments: attachments.clearAttachments,
    metadata: config as unknown as Record<string, unknown>,
  });
}

export const linksCommand: BotCommand = {
  category: 'landing',
  cooldownSeconds: 2,
  data: new SlashCommandBuilder()
    .setName('links')
    .setDescription('Manage the #WEBSITES-LINKS directory card and clickable URL buttons.')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addSubcommand((sub) =>
      sub.setName('post').setDescription('Post or refresh the #WEBSITES-LINKS card in place.'),
    )
    .addSubcommand((sub) =>
      sub
        .setName('add')
        .setDescription('Add or update a link in #WEBSITES-LINKS and sync the card live.')
        .addStringOption((opt) =>
          opt.setName('label').setDescription('Button & link title').setRequired(true).setMaxLength(80),
        )
        .addStringOption((opt) =>
          opt.setName('url').setDescription('Target https:// URL').setRequired(true),
        )
        .addStringOption((opt) =>
          opt.setName('description').setDescription('Short description line').setMaxLength(200),
        )
        .addStringOption((opt) =>
          opt.setName('emoji').setDescription('Optional emoji prefix').setMaxLength(32),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('remove')
        .setDescription('Remove a link from #WEBSITES-LINKS and update the card live.')
        .addStringOption((opt) =>
          opt
            .setName('link')
            .setDescription('Link label or ID to remove')
            .setRequired(true)
            .setAutocomplete(true),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('configure')
        .setDescription('Update directory title, text, ping, GIF/video/image media, or accent.')
        .addStringOption((opt) =>
          opt.setName('title').setDescription('Directory card title').setMaxLength(150),
        )
        .addStringOption((opt) =>
          opt.setName('description').setDescription('Intro text').setMaxLength(500),
        )
        .addBooleanOption((opt) =>
          opt.setName('ping_members').setDescription('Ping @</> MEMBERS above the card'),
        )
        .addAttachmentOption((opt) =>
          opt
            .setName('thumbnail_file')
            .setDescription('Upload top-right thumbnail image/GIF directly'),
        )
        .addStringOption((opt) =>
          opt
            .setName('thumbnail_url')
            .setDescription('Or pass thumbnail URL (type "clear" to remove)'),
        )
        .addAttachmentOption((opt) =>
          opt
            .setName('banner_file')
            .setDescription('Upload a hero GIF, image, or video banner directly'),
        )
        .addStringOption((opt) =>
          opt
            .setName('banner_url')
            .setDescription('Or pass a hero GIF/image/video URL (type "clear" to remove)'),
        )
        .addStringOption((opt) =>
          opt
            .setName('accent')
            .setDescription('Accent stripe color theme')
            .addChoices(...ACCENT_CHOICES),
        ),
    ),

  async autocomplete(interaction, client) {
    if (!interaction.guildId || !client.panelService) {
      await interaction.respond([]);
      return;
    }
    const config = await loadLinksConfig(client, interaction.guildId);
    const query = interaction.options.getFocused().toLowerCase();
    const matches = config.items
      .filter(
        (item) =>
          item.label.toLowerCase().includes(query) || item.id.toLowerCase().includes(query),
      )
      .slice(0, 25)
      .map((item) => ({ name: item.label, value: item.id }));
    await interaction.respond(matches);
  },

  async execute(interaction, client) {
    const ctx = await ensureAdminCommand(interaction, client, {
      requireDb: true,
      deferEphemeral: true,
    });
    if (!ctx || !client.guildConfigService || !client.panelService) {
      return;
    }

    const guildConfig = await client.guildConfigService.getConfig(ctx.guild.id);
    if (!guildConfig?.linksChannelId) {
      await interaction.editReply({
        content: 'No `links` channel is mapped yet. Run `/setup auto-detect` or `/setup channel`.',
      });
      return;
    }

    const subcommand = interaction.options.getSubcommand(true);
    const current = await loadLinksConfig(client, ctx.guild.id);

    if (subcommand === 'post') {
      const result = await syncLinksPanel(
        ctx.guild,
        client,
        guildConfig.linksChannelId,
        guildConfig.memberRoleId,
        current,
      );
      await interaction.editReply({
        content: `Links directory **${result.action}** in <#${result.channelId}> (${current.items.length} link(s)).`,
      });
      return;
    }

    if (subcommand === 'add') {
      const label = interaction.options.getString('label', true).trim();
      const url = interaction.options.getString('url', true).trim();
      const description = interaction.options.getString('description')?.trim();
      const emoji = interaction.options.getString('emoji')?.trim();

      if (!isValidHttpUrl(url)) {
        await interaction.editReply({
          content: 'Invalid `url`. Provide a full `https://` or `http://` URL.',
        });
        return;
      }

      const id = toSlug(label) || `link-${Date.now()}`;
      const existingIdx = current.items.findIndex((item) => item.id === id);
      if (existingIdx < 0 && current.items.length >= 10) {
        await interaction.editReply({
          content: 'Maximum of 10 directory links reached (2 Discord button rows). Remove one first.',
        });
        return;
      }

      const nextItem: LinkDirectoryItem = {
        id,
        label,
        url,
        description: description || undefined,
        emoji: emoji || undefined,
      };

      const nextItems = [...current.items];
      if (existingIdx >= 0) {
        nextItems[existingIdx] = nextItem;
      } else {
        nextItems.push(nextItem);
      }

      const nextConfig: LinksPanelConfig = { ...current, items: nextItems };
      const result = await syncLinksPanel(
        ctx.guild,
        client,
        guildConfig.linksChannelId,
        guildConfig.memberRoleId,
        nextConfig,
      );
      await interaction.editReply({
        content: `Saved **${label}** and **${result.action}** <#${result.channelId}>.`,
      });
      return;
    }

    if (subcommand === 'remove') {
      const target = interaction.options.getString('link', true).trim().toLowerCase();
      const filtered = current.items.filter(
        (item) => item.id.toLowerCase() !== target && item.label.toLowerCase() !== target,
      );
      if (filtered.length === current.items.length) {
        await interaction.editReply({
          content: `Could not find link matching \`${target}\`.`,
        });
        return;
      }

      const nextConfig: LinksPanelConfig = { ...current, items: filtered };
      const result = await syncLinksPanel(
        ctx.guild,
        client,
        guildConfig.linksChannelId,
        guildConfig.memberRoleId,
        nextConfig,
      );
      await interaction.editReply({
        content: `Removed link and **${result.action}** <#${result.channelId}>.`,
      });
      return;
    }

    if (subcommand === 'configure') {
      const title = interaction.options.getString('title');
      const description = interaction.options.getString('description');
      const pingMembers = interaction.options.getBoolean('ping_members');
      const accentTheme = interaction.options.getString('accent') as AccentTheme | null;

      const thumb = await resolveMediaSource({
        fileAttachment: interaction.options.getAttachment('thumbnail_file'),
        rawUrl: interaction.options.getString('thumbnail_url'),
        previousUrl: current.thumbnailUrl,
        filePrefix: `${ctx.guild.id}-links-thumb`,
        persist: { guildId: ctx.guild.id, slot: 'links-thumb' },
      });
      if (!thumb.ok) {
        await interaction.editReply({
          content: `Invalid thumbnail media: ${thumb.error}`,
        });
        return;
      }

      const banner = await resolveMediaSource({
        fileAttachment: interaction.options.getAttachment('banner_file'),
        rawUrl: interaction.options.getString('banner_url'),
        previousUrl: current.bannerUrl,
        filePrefix: `${ctx.guild.id}-links-banner`,
        persist: { guildId: ctx.guild.id, slot: 'links-banner' },
      });
      if (!banner.ok) {
        await interaction.editReply({
          content: `Invalid banner media: ${banner.error}`,
        });
        return;
      }

      const nextConfig: LinksPanelConfig = {
        ...current,
        title: title?.trim() ? title.trim() : current.title,
        description: description?.trim() ? description.trim() : current.description,
        pingMembers: pingMembers ?? current.pingMembers,
        thumbnailUrl: thumb.url,
        bannerUrl: banner.url,
        accentColor: accentTheme ? ACCENT_COLOR_MAP[accentTheme] : current.accentColor,
      };

      const result = await syncLinksPanel(
        ctx.guild,
        client,
        guildConfig.linksChannelId,
        guildConfig.memberRoleId,
        nextConfig,
        thumb.mediaChanged || banner.mediaChanged,
      );
      await interaction.editReply({
        content: `Updated directory config and **${result.action}** <#${result.channelId}>.`,
      });
    }
  },
};
