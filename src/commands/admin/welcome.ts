import { PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';
import {
  dispatchWelcomeMessage,
  loadWelcomeConfig,
  type StoredWelcomePanelConfig,
  WELCOME_PANEL_KEY,
} from '../../events/guildMemberAdd.js';
import type { BotCommand } from '../../types/bot.js';
import { ensureAdminCommand } from '../../utils/adminGuard.js';
import {
  ACCENT_CHOICES,
  ACCENT_COLOR_MAP,
  type AccentTheme,
} from '../../utils/landingCards.js';
import { resolveMediaSource } from '../../utils/mediaHelper.js';

export const welcomeCommand: BotCommand = {
  category: 'landing',
  cooldownSeconds: 2,
  data: new SlashCommandBuilder()
    .setName('welcome')
    .setDescription('Configure and test the #WELCOME auto-greeting card.')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addSubcommand((sub) =>
      sub
        .setName('test')
        .setDescription('Send a live test welcome card for yourself into the mapped #WELCOME channel.'),
    )
    .addSubcommand((sub) =>
      sub
        .setName('configure')
        .setDescription('Customize the welcome title, message, GIF/video/image banner, accent, or ping.')
        .addStringOption((opt) =>
          opt.setName('title').setDescription('Card headline').setMaxLength(120),
        )
        .addStringOption((opt) =>
          opt.setName('subtitle').setDescription('Greeting body text').setMaxLength(800),
        )
        .addAttachmentOption((opt) =>
          opt
            .setName('banner_file')
            .setDescription('Upload a GIF, image, or video banner directly from your device'),
        )
        .addStringOption((opt) =>
          opt
            .setName('banner_url')
            .setDescription('Or pass an https:// GIF/image/video URL (type "clear" to remove)'),
        )
        .addStringOption((opt) =>
          opt
            .setName('accent')
            .setDescription('Accent stripe color theme')
            .addChoices(...ACCENT_CHOICES),
        )
        .addBooleanOption((opt) =>
          opt.setName('ping_user').setDescription('Mention the joining member above the card'),
        ),
    ),

  async execute(interaction, client) {
    const ctx = await ensureAdminCommand(interaction, client, {
      requireDb: true,
      deferEphemeral: true,
    });
    if (!ctx || !client.guildConfigService || !client.panelService) {
      return;
    }

    const subcommand = interaction.options.getSubcommand(true);

    if (subcommand === 'configure') {
      const current = await loadWelcomeConfig(client, ctx.guild.id);
      const title = interaction.options.getString('title');
      const subtitle = interaction.options.getString('subtitle');
      const bannerFile = interaction.options.getAttachment('banner_file');
      const bannerInput = interaction.options.getString('banner_url');
      const accentTheme = interaction.options.getString('accent') as AccentTheme | null;
      const pingUser = interaction.options.getBoolean('ping_user');

      const banner = await resolveMediaSource({
        fileAttachment: bannerFile,
        rawUrl: bannerInput,
        previousUrl: current.bannerUrl,
        filePrefix: `${ctx.guild.id}-welcome-banner`,
        persist: { guildId: ctx.guild.id, slot: 'welcome-banner' },
      });
      if (!banner.ok) {
        await interaction.editReply({
          content: `Invalid welcome banner media: ${banner.error}`,
        });
        return;
      }

      const nextConfig: StoredWelcomePanelConfig = {
        title: title?.trim() ? title.trim() : current.title,
        subtitle: subtitle?.trim() ? subtitle.trim() : current.subtitle,
        bannerUrl: banner.url,
        bannerLocalPath:
          banner.localPath !== undefined
            ? banner.localPath
            : banner.mediaChanged
              ? null
              : (current.bannerLocalPath ?? null),
        bannerFileName:
          banner.fileName !== undefined
            ? banner.fileName
            : banner.mediaChanged
              ? null
              : (current.bannerFileName ?? null),
        accentColor: accentTheme ? ACCENT_COLOR_MAP[accentTheme] : current.accentColor,
        pingUser: pingUser ?? current.pingUser,
      };

      const guildConfig = await client.guildConfigService.getConfig(ctx.guild.id);
      await client.panelService.upsertPanel(
        ctx.guild.id,
        WELCOME_PANEL_KEY,
        guildConfig?.welcomeChannelId ?? 'pending',
        'config-only',
        nextConfig as unknown as Record<string, unknown>,
      );

      await interaction.editReply({
        content: 'Updated `#WELCOME` configuration. Run `/welcome test` to preview it live!',
      });
      return;
    }

    if (subcommand === 'test') {
      const guildConfig = await client.guildConfigService.getConfig(ctx.guild.id);
      if (!guildConfig?.welcomeChannelId) {
        await interaction.editReply({
          content: 'No `welcome` channel is mapped yet. Run `/setup auto-detect` or `/setup channel`.',
        });
        return;
      }

      const member = await ctx.guild.members.fetch(interaction.user.id);
      const sent = await dispatchWelcomeMessage(member, client);
      await interaction.editReply({
        content: sent
          ? `Sent a test welcome card to <#${guildConfig.welcomeChannelId}>.`
          : `Could not send welcome card to <#${guildConfig.welcomeChannelId}>. Check SANU's permissions.`,
      });
    }
  },
};
