import {
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  type Guild,
  type ModalSubmitInteraction,
} from 'discord.js';
import type { BotClient, BotCommand } from '../../types/bot.js';
import { ensureAdminCommand } from '../../utils/adminGuard.js';
import {
  ACCENT_CHOICES,
  ACCENT_COLOR_MAP,
  buildRulesCard,
  DEFAULT_RULES_CONFIG,
  DEFAULT_RULES_TEXT,
  type AccentTheme,
  type RulesPanelConfig,
} from '../../utils/landingCards.js';
import { buildPanelSyncAttachments, resolveMediaSource } from '../../utils/mediaHelper.js';
import { buildTextModal } from '../../utils/modalBuilder.js';

export const RULES_PANEL_KEY = 'rules';

async function loadRulesConfig(client: BotClient, guildId: string): Promise<RulesPanelConfig> {
  if (!client.panelService) {
    return { ...DEFAULT_RULES_CONFIG };
  }
  const panel = await client.panelService.getPanel(guildId, RULES_PANEL_KEY);
  const raw = panel?.payloadJson as Partial<RulesPanelConfig> | undefined;
  return {
    title: typeof raw?.title === 'string' && raw.title.trim() ? raw.title : DEFAULT_RULES_CONFIG.title,
    subtitle:
      typeof raw?.subtitle === 'string' && raw.subtitle.trim()
        ? raw.subtitle
        : DEFAULT_RULES_CONFIG.subtitle,
    eyebrow: typeof raw?.eyebrow === 'string' ? raw.eyebrow : null,
    sectionHeading: typeof raw?.sectionHeading === 'string' ? raw.sectionHeading : null,
    rulesText:
      typeof raw?.rulesText === 'string' && raw.rulesText.trim()
        ? raw.rulesText
        : DEFAULT_RULES_CONFIG.rulesText,
    footerText: typeof raw?.footerText === 'string' ? raw.footerText : null,
    thumbnailUrl: raw?.thumbnailUrl ?? DEFAULT_RULES_CONFIG.thumbnailUrl,
    bannerUrl: raw?.bannerUrl ?? DEFAULT_RULES_CONFIG.bannerUrl,
    accentColor:
      typeof raw?.accentColor === 'number' ? raw.accentColor : DEFAULT_RULES_CONFIG.accentColor,
    pingMode: raw?.pingMode ?? 'none',
    buttons: Array.isArray(raw?.buttons) ? raw.buttons : [],
  };
}

async function syncRulesPanel(
  guild: Guild,
  client: BotClient,
  channelId: string,
  config: RulesPanelConfig,
  mediaChanged = false,
) {
  const payload = buildRulesCard(config, new Date());
  const attachments = buildPanelSyncAttachments(
    [config.thumbnailUrl, config.bannerUrl],
    mediaChanged,
  );
  return client.panelService!.syncDiscordPanel({
    guild,
    panelKey: RULES_PANEL_KEY,
    channelId,
    payload: attachments.files ? { ...payload, files: attachments.files } : payload,
    fallbackFiles: attachments.fallbackFiles,
    clearAttachments: attachments.clearAttachments,
    metadata: config as unknown as Record<string, unknown>,
  });
}

/**
 * Handle submission of the `/rules edit` modal and update the live #RULES card in place.
 */
export async function handleRulesModal(
  interaction: ModalSubmitInteraction,
  client: BotClient,
): Promise<void> {
  if (interaction.customId !== 'rules:edit:modal') {
    return;
  }
  if (!interaction.inGuild() || !interaction.guild || !client.guildConfigService || !client.panelService) {
    await interaction.reply({
      content: 'Database or guild context unavailable.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const guildConfig = await client.guildConfigService.getConfig(interaction.guild.id);
  if (!guildConfig?.rulesChannelId) {
    await interaction.editReply({
      content: 'No `rules` channel is mapped yet. Run `/setup auto-detect` or `/setup channel`.',
    });
    return;
  }

  const current = await loadRulesConfig(client, interaction.guild.id);
  const title = interaction.fields.getTextInputValue('rules_title').trim() || current.title;
  const subtitle =
    interaction.fields.getTextInputValue('rules_subtitle').trim() || current.subtitle;
  const rulesText = interaction.fields.getTextInputValue('rules_body').trim() || current.rulesText;

  const updatedConfig: RulesPanelConfig = {
    ...current,
    title,
    subtitle,
    rulesText,
  };

  const result = await syncRulesPanel(
    interaction.guild,
    client,
    guildConfig.rulesChannelId,
    updatedConfig,
  );

  await interaction.editReply({
    content: `Rules card **${result.action}** in <#${result.channelId}>.`,
  });
}

export const rulesCommand: BotCommand = {
  category: 'landing',
  cooldownSeconds: 2,
  data: new SlashCommandBuilder()
    .setName('rules')
    .setDescription('Manage and customize the visual #RULES card.')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addSubcommand((sub) =>
      sub
        .setName('post')
        .setDescription('Post or update the #RULES card in place.')
        .addStringOption((opt) =>
          opt.setName('title').setDescription('Rules header title').setMaxLength(150),
        )
        .addStringOption((opt) =>
          opt.setName('subtitle').setDescription('Short sub-header tagline').setMaxLength(250),
        )
        .addAttachmentOption((opt) =>
          opt
            .setName('thumbnail_file')
            .setDescription('Upload top-right thumbnail image/GIF directly'),
        )
        .addStringOption((opt) =>
          opt
            .setName('thumbnail_url')
            .setDescription('Or pass top-right thumbnail URL (type "clear" to remove)'),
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
    )
    .addSubcommand((sub) =>
      sub.setName('edit').setDescription('Open a modal editor to modify the server rules text.'),
    )
    .addSubcommand((sub) =>
      sub
        .setName('reset-default')
        .setDescription('Restore the default 15-rule set and update #RULES in place.'),
    ),

  async execute(interaction, client) {
    const subcommand = interaction.options.getSubcommand(true);

    if (subcommand === 'edit') {
      const ctx = await ensureAdminCommand(interaction, client, {
        requireDb: true,
        deferEphemeral: false,
      });
      if (!ctx) {
        return;
      }

      const current = await loadRulesConfig(client, ctx.guild.id);
      const modal = buildTextModal({
        customId: 'rules:edit:modal',
        title: 'Edit Server Rules Card',
        fields: [
          {
            customId: 'rules_title',
            label: 'Card Title',
            style: 'short',
            value: current.title.slice(0, 150),
            required: true,
            maxLength: 150,
          },
          {
            customId: 'rules_subtitle',
            label: 'Subtitle Tagline',
            style: 'short',
            value: (current.subtitle ?? DEFAULT_RULES_CONFIG.subtitle ?? '').slice(0, 250),
            required: false,
            maxLength: 250,
          },
          {
            customId: 'rules_body',
            label: 'Rules Text (Markdown / Numbered List)',
            style: 'paragraph',
            value: current.rulesText.slice(0, 3200),
            required: true,
            maxLength: 3200,
          },
        ],
      });

      await interaction.showModal(modal);
      return;
    }

    const ctx = await ensureAdminCommand(interaction, client, {
      requireDb: true,
      deferEphemeral: true,
    });
    if (!ctx || !client.guildConfigService || !client.panelService) {
      return;
    }

    const guildConfig = await client.guildConfigService.getConfig(ctx.guild.id);
    if (!guildConfig?.rulesChannelId) {
      await interaction.editReply({
        content: 'No `rules` channel is mapped yet. Run `/setup auto-detect` or `/setup channel`.',
      });
      return;
    }

    if (subcommand === 'reset-default') {
      const current = await loadRulesConfig(client, ctx.guild.id);
      const nextConfig: RulesPanelConfig = {
        ...current,
        title: DEFAULT_RULES_CONFIG.title,
        subtitle: DEFAULT_RULES_CONFIG.subtitle,
        rulesText: DEFAULT_RULES_TEXT,
      };
      const result = await syncRulesPanel(
        ctx.guild,
        client,
        guildConfig.rulesChannelId,
        nextConfig,
      );
      await interaction.editReply({
        content: `Restored default 15 rules (**${result.action}** in <#${result.channelId}>).`,
      });
      return;
    }

    if (subcommand === 'post') {
      const current = await loadRulesConfig(client, ctx.guild.id);
      const titleInput = interaction.options.getString('title');
      const subtitleInput = interaction.options.getString('subtitle');
      const accentTheme = interaction.options.getString('accent') as AccentTheme | null;

      const thumb = await resolveMediaSource({
        fileAttachment: interaction.options.getAttachment('thumbnail_file'),
        rawUrl: interaction.options.getString('thumbnail_url'),
        previousUrl: current.thumbnailUrl,
        filePrefix: `${ctx.guild.id}-rules-thumb`,
        persist: { guildId: ctx.guild.id, slot: 'rules-thumb' },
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
        filePrefix: `${ctx.guild.id}-rules-banner`,
        persist: { guildId: ctx.guild.id, slot: 'rules-banner' },
      });
      if (!banner.ok) {
        await interaction.editReply({
          content: `Invalid banner media: ${banner.error}`,
        });
        return;
      }

      const nextConfig: RulesPanelConfig = {
        ...current,
        title: titleInput?.trim() ? titleInput.trim() : current.title,
        subtitle: subtitleInput?.trim() ? subtitleInput.trim() : current.subtitle,
        thumbnailUrl: thumb.url,
        bannerUrl: banner.url,
        accentColor: accentTheme ? ACCENT_COLOR_MAP[accentTheme] : current.accentColor,
      };

      const result = await syncRulesPanel(
        ctx.guild,
        client,
        guildConfig.rulesChannelId,
        nextConfig,
        thumb.mediaChanged || banner.mediaChanged,
      );

      await interaction.editReply({
        content: `Rules card **${result.action}** in <#${result.channelId}>.`,
      });
    }
  },
};
