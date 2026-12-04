import {
  ChannelType,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
} from 'discord.js';
import {
  CHANNEL_SLOT_CATALOG,
  classifyDiscordChannelKind,
  detectServerMappings,
  extractGuildEntities,
  type AnyChannelSlot,
} from '../../services/guildConfigService.js';
import { ensureDedicatedMusicChannel } from '../music/channelManager.js';
import type { BotClient, BotCommand } from '../../types/bot.js';
import { ensureAdminCommand } from '../../utils/adminGuard.js';
import {
  buildAutoDetectCard,
  buildSampleV2PreviewCard,
  buildSetupSummaryCard,
} from '../../utils/setupCard.js';

const SLOT_CHOICES = CHANNEL_SLOT_CATALOG.map((meta) => ({
  name: meta.label,
  value: meta.slot,
}));

export async function handleSetupButton(interaction: ButtonInteraction): Promise<void> {
  if (interaction.customId === 'setup:preview:ack') {
    await interaction.reply({
      content: 'Components V2 interactive button verified!',
      flags: MessageFlags.Ephemeral,
    });
  }
}

export const setupCommand: BotCommand = {
  category: 'admin',
  cooldownSeconds: 2,
  data: new SlashCommandBuilder()
    .setName('setup')
    .setDescription('Sync SANU with your existing server channels, roles, and Components V2 UI.')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addSubcommand((sub) =>
      sub.setName('view').setDescription('Show current channel, role, and database sync status.'),
    )
    .addSubcommand((sub) =>
      sub
        .setName('auto-detect')
        .setDescription('Automatically match your existing channels and roles to SANU slots.'),
    )
    .addSubcommand((sub) =>
      sub
        .setName('channel')
        .setDescription('Map a specific SANU channel slot to an existing Discord channel.')
        .addStringOption((opt) =>
          opt
            .setName('slot')
            .setDescription('Which SANU feature slot to map')
            .setRequired(true)
            .addChoices(...SLOT_CHOICES),
        )
        .addChannelOption((opt) =>
          opt
            .setName('target')
            .setDescription('Existing Discord channel or category')
            .setRequired(true)
            .addChannelTypes(
              ChannelType.GuildText,
              ChannelType.GuildAnnouncement,
              ChannelType.GuildCategory,
              ChannelType.GuildVoice,
              ChannelType.GuildStageVoice,
            ),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('role')
        .setDescription('Map Member, Client, or Staff roles for SANU.')
        .addStringOption((opt) =>
          opt
            .setName('action')
            .setDescription('Which role action to perform')
            .setRequired(true)
            .addChoices(
              { name: 'Set Members Role (@</> MEMBERS)', value: 'set_member' },
              { name: 'Set Client Role', value: 'set_client' },
              { name: 'Add Staff Role', value: 'add_staff' },
              { name: 'Remove Staff Role', value: 'remove_staff' },
            ),
        )
        .addRoleOption((opt) =>
          opt.setName('role').setDescription('Target Discord role').setRequired(true),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('preview-card')
        .setDescription('Preview a live Discord Components V2 card layout ephemerally.'),
    )
    .addSubcommand((sub) =>
      sub
        .setName('music-channel')
        .setDescription('Create or bind a dedicated Music Commands channel cleanly below PUBLIC-CHAT.')
        .addChannelOption((opt) =>
          opt
            .setName('target')
            .setDescription('Optional existing channel (leave empty to auto-create #🎵ᴍᴜꜱɪᴄ-ᴄᴏᴍᴍᴀɴᴅꜱ below PUBLIC-CHAT)')
            .setRequired(false)
            .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement),
        ),
    ),

  async execute(interaction, client) {
    const subcommand = interaction.options.getSubcommand(true);

    if (subcommand === 'preview-card') {
      const ctx = await ensureAdminCommand(interaction, client, { requireDb: false });
      if (!ctx) {
        return;
      }
      const preview = buildSampleV2PreviewCard();
      await interaction.reply({
        ...preview,
        flags: [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral],
      });
      return;
    }

    if (subcommand === 'view') {
      const ctx = await ensureAdminCommand(interaction, client, {
        requireDb: false,
        deferEphemeral: true,
      });
      if (!ctx) {
        return;
      }
      const config = client.guildConfigService
        ? await client.guildConfigService.getConfig(ctx.guild.id)
        : null;
      const card = buildSetupSummaryCard(
        ctx.guild.name,
        config,
        Boolean(client.guildConfigService),
      );
      await interaction.editReply({
        ...card,
        flags: MessageFlags.IsComponentsV2,
      });
      return;
    }

    const ctx = await ensureAdminCommand(interaction, client, {
      requireDb: true,
      deferEphemeral: true,
    });
    if (!ctx || !client.guildConfigService) {
      return;
    }

    if (subcommand === 'auto-detect') {
      await ctx.guild.channels.fetch();
      await ctx.guild.roles.fetch();
      const { channels, roles } = extractGuildEntities(ctx.guild);
      const detected = detectServerMappings(channels, roles);
      const updated = await client.guildConfigService.applyAutoDetect(ctx.guild.id, detected);
      const card = buildAutoDetectCard(detected, updated);
      await interaction.editReply({
        ...card,
        flags: MessageFlags.IsComponentsV2,
      });
      return;
    }

    if (subcommand === 'channel') {
      const slot = interaction.options.getString('slot', true) as AnyChannelSlot;
      const target = interaction.options.getChannel('target', true);
      const meta = CHANNEL_SLOT_CATALOG.find((item) => item.slot === slot);
      if (!meta) {
        await interaction.editReply({
          content: `Unknown channel slot \`${slot}\`.`,
        });
        return;
      }

      const actualKind = classifyDiscordChannelKind(target.type);
      if (!meta.expectedKinds.includes(actualKind as 'text' | 'category' | 'voice')) {
        await interaction.editReply({
          content: `Slot **${meta.label}** expects a **${meta.expectedKinds.join('/')}** channel, not <#${target.id}>.`,
        });
        return;
      }

      await client.guildConfigService.setChannelSlot(ctx.guild.id, slot, target.id);
      await interaction.editReply({
        content: `Mapped **${meta.label}** (\`${slot}\`) to <#${target.id}>.`,
      });
      return;
    }

    if (subcommand === 'role') {
      const action = interaction.options.getString('action', true);
      const role = interaction.options.getRole('role', true);

      if (role.id === ctx.guild.id) {
        await interaction.editReply({
          content: 'Please choose a specific role rather than `@everyone`.',
        });
        return;
      }

      if (action === 'set_member') {
        await client.guildConfigService.setMemberRole(ctx.guild.id, role.id);
        await interaction.editReply({
          content: `Members role set to <@&${role.id}>.`,
        });
      } else if (action === 'set_client') {
        await client.guildConfigService.setClientRole(ctx.guild.id, role.id);
        await interaction.editReply({
          content: `Client role set to <@&${role.id}>.`,
        });
      } else if (action === 'add_staff') {
        await client.guildConfigService.addStaffRole(ctx.guild.id, role.id);
        await interaction.editReply({
          content: `Added <@&${role.id}> to Staff roles.`,
        });
      } else if (action === 'remove_staff') {
        await client.guildConfigService.removeStaffRole(ctx.guild.id, role.id);
        await interaction.editReply({
          content: `Removed <@&${role.id}> from Staff roles.`,
        });
      }
      return;
    }

    if (subcommand === 'music-channel') {
      const customTarget = interaction.options.getChannel('target');
      if (customTarget) {
        await client.guildConfigService.setChannelSlot(ctx.guild.id, 'music_text', customTarget.id);
        const player = await client.musicService?.getOrCreatePlayer(ctx.guild.id);
        if (player) {
          player.textChannelId = customTarget.id;
          await client.musicService?.saveSettings(ctx.guild.id, { textChannelId: customTarget.id });
        }
        await interaction.editReply({
          content: `Dedicated Music Commands channel set to <#${customTarget.id}>.`,
        });
        return;
      }

      const result = await ensureDedicatedMusicChannel(ctx.guild, client);
      if (!result.ok || !result.channelId) {
        await interaction.editReply({
          content: result.reason ?? 'Could not create or detect a dedicated music commands channel.',
        });
        return;
      }

      await interaction.editReply({
        content: result.autoCreated
          ? `Created <#${result.channelId}> directly below **#PUBLIC-CHAT** and mapped it for music commands!`
          : `Synced dedicated Music Commands channel: <#${result.channelId}>.`,
      });
    }
  },
};
