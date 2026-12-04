import {
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  type Guild,
  type MessageCreateOptions,
  type ModalSubmitInteraction,
} from 'discord.js';
import type { BotClient, BotCommand } from '../../types/bot.js';
import { ensureAdminCommand } from '../../utils/adminGuard.js';
import {
  ACCENT_CHOICES,
  ACCENT_COLOR_MAP,
  buildAnnouncementCard,
  type AccentTheme,
} from '../../utils/landingCards.js';
import { resolveMediaSource } from '../../utils/mediaHelper.js';
import { buildTextModal } from '../../utils/modalBuilder.js';
import { isValidHttpUrl } from '../../utils/validation.js';

type PingOption = 'none' | 'members' | 'clients' | 'everyone';

const PING_CHOICES = [
  { name: 'No Ping', value: 'none' },
  { name: 'Members Role (@</> MEMBERS)', value: 'members' },
  { name: 'Client Role (@</> CLIENTS)', value: 'clients' },
  { name: '@everyone', value: 'everyone' },
] as const;

function resolvePingAndMentions(
  ping: PingOption,
  memberRoleId?: string | null,
  clientRoleId?: string | null,
): { pingText?: string; allowedMentions: MessageCreateOptions['allowedMentions'] } {
  if (ping === 'everyone') {
    return { pingText: '@everyone', allowedMentions: { parse: ['everyone'] } };
  }
  if (ping === 'members' && memberRoleId) {
    return { pingText: `<@&${memberRoleId}>`, allowedMentions: { roles: [memberRoleId] } };
  }
  if (ping === 'clients' && clientRoleId) {
    return { pingText: `<@&${clientRoleId}>`, allowedMentions: { roles: [clientRoleId] } };
  }
  return { pingText: undefined, allowedMentions: { parse: [] } };
}

async function postAnnouncement(input: {
  guild: Guild;
  client: BotClient;
  authorTag: string;
  title: string;
  message: string;
  ping: PingOption;
  accent: AccentTheme;
  tag?: string;
  imageUrl?: string | null;
  files?: MessageCreateOptions['files'];
}): Promise<{ ok: true; channelId: string; messageId: string } | { ok: false; reason: string }> {
  if (!input.client.guildConfigService) {
    return { ok: false, reason: 'Database is not connected.' };
  }

  const guildConfig = await input.client.guildConfigService.getConfig(input.guild.id);
  const announcementChannelId = guildConfig?.announcementChannelId;
  if (!announcementChannelId) {
    return {
      ok: false,
      reason: 'No `announcement` channel is mapped yet. Run `/setup auto-detect` or `/setup channel`.',
    };
  }

  if (
    input.imageUrl &&
    !isValidHttpUrl(input.imageUrl) &&
    !input.imageUrl.startsWith('attachment://')
  ) {
    return {
      ok: false,
      reason: 'Invalid `image_url`. Provide a valid `https://` or `http://` URL.',
    };
  }

  const targetChannel = await input.guild.channels.fetch(announcementChannelId);
  if (!targetChannel || !targetChannel.isTextBased() || !('send' in targetChannel)) {
    return {
      ok: false,
      reason: `Mapped announcement channel <#${announcementChannelId}> is not sendable.`,
    };
  }

  const { pingText, allowedMentions } = resolvePingAndMentions(
    input.ping,
    guildConfig.memberRoleId,
    guildConfig.clientRoleId,
  );

  const card = buildAnnouncementCard({
    title: input.title,
    message: input.message,
    tag: input.tag,
    pingText,
    imageUrl: input.imageUrl ?? undefined,
    accentColor: ACCENT_COLOR_MAP[input.accent] ?? ACCENT_COLOR_MAP.red,
    authorTag: input.authorTag,
  });

  const sent = await targetChannel.send({
    ...card,
    allowedMentions,
    ...(input.files ? { files: input.files } : {}),
  });

  return { ok: true, channelId: announcementChannelId, messageId: sent.id };
}

export async function handleAnnounceModal(
  interaction: ModalSubmitInteraction,
  client: BotClient,
): Promise<void> {
  if (!interaction.customId.startsWith('announce:modal:')) {
    return;
  }
  if (!interaction.inGuild() || !interaction.guild) {
    await interaction.reply({
      content: 'This modal can only be used inside a server.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const [, , rawPing, rawAccent] = interaction.customId.split(':');
  const ping = (rawPing as PingOption) ?? 'none';
  const accent = (rawAccent as AccentTheme) ?? 'red';

  const title = interaction.fields.getTextInputValue('ann_title').trim();
  const message = interaction.fields.getTextInputValue('ann_body').trim();
  const tag = interaction.fields.getTextInputValue('ann_tag').trim() || undefined;
  const imageUrl = interaction.fields.getTextInputValue('ann_image').trim() || undefined;

  const result = await postAnnouncement({
    guild: interaction.guild,
    client,
    authorTag: interaction.user.tag,
    title,
    message,
    ping,
    accent,
    tag,
    imageUrl,
  });

  await interaction.editReply({
    content: result.ok ? `Announcement posted in <#${result.channelId}>.` : result.reason,
  });
}

export const announceCommand: BotCommand = {
  category: 'landing',
  cooldownSeconds: 2,
  data: new SlashCommandBuilder()
    .setName('announce')
    .setDescription('Publish styled Components V2 announcements into #ANNOUNCEMENT.')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addSubcommand((sub) =>
      sub
        .setName('quick')
        .setDescription('Send an announcement immediately via slash command options.')
        .addStringOption((opt) =>
          opt.setName('title').setDescription('Announcement title').setRequired(true).setMaxLength(180),
        )
        .addStringOption((opt) =>
          opt.setName('message').setDescription('Announcement body text').setRequired(true).setMaxLength(3200),
        )
        .addStringOption((opt) =>
          opt
            .setName('ping')
            .setDescription('Who to notify above the card')
            .addChoices(...PING_CHOICES),
        )
        .addStringOption((opt) =>
          opt
            .setName('accent')
            .setDescription('Accent stripe color theme')
            .addChoices(...ACCENT_CHOICES),
        )
        .addStringOption((opt) =>
          opt.setName('tag').setDescription('Optional top pill header (e.g. OB55 UPDATE)').setMaxLength(120),
        )
        .addAttachmentOption((opt) =>
          opt
            .setName('image_file')
            .setDescription('Upload a GIF, image, or video banner directly'),
        )
        .addStringOption((opt) =>
          opt.setName('image_url').setDescription('Or pass a banner GIF/image/video https:// URL'),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('modal')
        .setDescription('Open a multi-line popup form to compose a detailed announcement.')
        .addStringOption((opt) =>
          opt
            .setName('ping')
            .setDescription('Who to notify above the card')
            .addChoices(...PING_CHOICES),
        )
        .addStringOption((opt) =>
          opt
            .setName('accent')
            .setDescription('Accent stripe color theme')
            .addChoices(...ACCENT_CHOICES),
        ),
    ),

  async execute(interaction, client) {
    const subcommand = interaction.options.getSubcommand(true);

    if (subcommand === 'modal') {
      const ctx = await ensureAdminCommand(interaction, client, {
        requireDb: true,
        deferEphemeral: false,
      });
      if (!ctx) {
        return;
      }

      const ping = (interaction.options.getString('ping') as PingOption | null) ?? 'none';
      const accent = (interaction.options.getString('accent') as AccentTheme | null) ?? 'red';

      const modal = buildTextModal({
        customId: `announce:modal:${ping}:${accent}`,
        title: 'Compose Announcement',
        fields: [
          {
            customId: 'ann_title',
            label: 'Announcement Title',
            style: 'short',
            placeholder: 'e.g. Store Update & New Release',
            required: true,
            maxLength: 180,
          },
          {
            customId: 'ann_body',
            label: 'Announcement Message (Markdown supported)',
            style: 'paragraph',
            placeholder: 'Write bullet points, changelog details, or offers...',
            required: true,
            maxLength: 3200,
          },
          {
            customId: 'ann_tag',
            label: 'Optional Top Tag Strip',
            style: 'short',
            placeholder: 'e.g. LATEST UPDATE • FLASH SALE',
            required: false,
            maxLength: 120,
          },
          {
            customId: 'ann_image',
            label: 'Optional Banner GIF/Image/Video URL',
            style: 'short',
            placeholder: 'https://...',
            required: false,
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
    if (!ctx) {
      return;
    }

    const media = await resolveMediaSource({
      fileAttachment: interaction.options.getAttachment('image_file'),
      rawUrl: interaction.options.getString('image_url'),
      filePrefix: `announce-${Date.now()}`,
    });
    if (!media.ok) {
      await interaction.editReply({
        content: `Invalid banner media: ${media.error}`,
      });
      return;
    }

    const result = await postAnnouncement({
      guild: ctx.guild,
      client,
      authorTag: interaction.user.tag,
      title: interaction.options.getString('title', true),
      message: interaction.options.getString('message', true),
      ping: (interaction.options.getString('ping') as PingOption | null) ?? 'none',
      accent: (interaction.options.getString('accent') as AccentTheme | null) ?? 'red',
      tag: interaction.options.getString('tag') ?? undefined,
      imageUrl: media.url,
      files: media.file ? [media.file] : undefined,
    });

    await interaction.editReply({
      content: result.ok ? `Announcement posted in <#${result.channelId}>.` : result.reason,
    });
  },
};
