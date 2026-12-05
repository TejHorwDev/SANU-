import { createHash } from 'node:crypto';
import {
  ChannelType,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  type ButtonInteraction,
  type Guild,
  type ModalSubmitInteraction,
  type StringSelectMenuInteraction,
} from 'discord.js';
import type { GuideSectionItem } from '../../db/schema.js';
import type { GuideRow } from '../../services/guideService.js';
import { MAX_DISCORD_ATTACHMENT_BYTES, parseDbMediaUri } from '../../services/mediaService.js';
import type { BotClient, BotCommand } from '../../types/bot.js';
import { ensureAdminCommand } from '../../utils/adminGuard.js';
import { buildComponentsV2Message, INDRA_COLORS, type CardButtonSpec } from '../../utils/cardBuilder.js';
import { buildSignedDownloadUrl } from '../../utils/downloadToken.js';
import {
  ACCENT_CHOICES,
  ACCENT_COLOR_MAP,
  buildFaqAnswerCard,
  buildGuideCard,
  type AccentTheme,
} from '../../utils/landingCards.js';
import {
  buildPanelSyncAttachments,
  deletePersistentMediaFile,
  resolveMediaSource,
} from '../../utils/mediaHelper.js';
import { buildTextModal } from '../../utils/modalBuilder.js';
import { toSlug, truncateText } from '../../utils/validation.js';

export function formatGuideSectionsForModal(sections: readonly GuideSectionItem[]): string {
  if (sections.length === 0) {
    return '## Overview\nAdd your guide instructions here.';
  }
  return sections
    .map((sec) => `## ${sec.heading}\n${sec.body}`)
    .join('\n\n')
    .slice(0, 3500);
}

/**
 * Parse `## Heading` blocks from the `/guide edit` modal into structured sections.
 */
export function parseGuideSectionsFromText(rawText: string): GuideSectionItem[] {
  const normalized = rawText.replace(/\r\n/g, '\n').trim();
  if (!normalized) {
    return [];
  }

  const lines = normalized.split('\n');
  const parsed: GuideSectionItem[] = [];
  let currentHeading: string | null = null;
  let bodyLines: string[] = [];

  const flush = (): void => {
    const body = bodyLines.join('\n').trim();
    if (currentHeading !== null && (currentHeading.trim() || body)) {
      parsed.push({
        heading: truncateText(currentHeading.trim() || 'Section', 120),
        body: truncateText(body || '—', 1200),
      });
    }
    bodyLines = [];
  };

  for (const line of lines) {
    const headingMatch = line.match(/^#{2,3}\s+(.+)$/);
    if (headingMatch) {
      flush();
      currentHeading = headingMatch[1]!.trim();
    } else if (currentHeading === null) {
      currentHeading = 'Overview';
      bodyLines.push(line);
    } else {
      bodyLines.push(line);
    }
  }
  flush();

  return parsed.slice(0, 10);
}

async function syncGuideCard(
  guild: Guild,
  client: BotClient,
  guide: GuideRow,
  targetChannelId: string,
  mediaChanged = false,
) {
  const payload = buildGuideCard(guide);
  const attachments = buildPanelSyncAttachments([guide.thumbnailUrl, guide.bannerUrl], mediaChanged);
  const result = await client.panelService!.syncDiscordPanel({
    guild,
    panelKey: `guide:${guide.slug}`,
    channelId: targetChannelId,
    payload: attachments.files ? { ...payload, files: attachments.files } : payload,
    fallbackFiles: attachments.fallbackFiles,
    clearAttachments: attachments.clearAttachments,
    metadata: { slug: guide.slug },
  });
  await client.guideService!.updateMessageRef(
    guild.id,
    guide.slug,
    result.channelId,
    result.messageId,
  );
  return result;
}

/**
 * Handle Vault-hosted resource download buttons embedded on #STUFFS guide cards (`guide:dl:<slug>:sec:<idx>` / `:btn:<idx>`).
 */
export async function handleGuideButton(
  interaction: ButtonInteraction,
  client: BotClient,
): Promise<void> {
  if (!interaction.customId.startsWith('guide:dl:')) {
    return;
  }
  if (!interaction.inGuild() || !interaction.guild || !client.guideService) {
    await interaction.reply({
      content: 'Guide download service is temporarily unavailable.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const tail = interaction.customId.slice('guide:dl:'.length);
  const parts = tail.split(':');
  const slug = parts[0];
  const kind = parts[1];
  const index = Number.parseInt(parts[2] ?? '', 10);

  if (!slug || !['sec', 'btn'].includes(kind ?? '') || !Number.isFinite(index) || index < 0) {
    await interaction.reply({
      content: 'Invalid resource button.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const guide = await client.guideService.getGuide(interaction.guild.id, slug);
  if (!guide) {
    await interaction.reply({
      content: `Resource card \`${slug}\` no longer exists.`,
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const rawUrl =
    kind === 'sec'
      ? guide.sectionsJson[index]?.linkUrl
      : guide.buttonsJson?.[index]?.url;
  const label =
    kind === 'sec'
      ? guide.sectionsJson[index]?.linkLabel || guide.sectionsJson[index]?.heading || guide.title
      : guide.buttonsJson?.[index]?.label || guide.title;

  const parsedVault = parseDbMediaUri(rawUrl);
  if (!parsedVault || !client.mediaService) {
    await interaction.reply({
      content: 'This download asset is no longer attached in the vault.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const binary = await client.mediaService.getMediaBinary(parsedVault.id);
  if (!binary) {
    await interaction.editReply({
      content: `File \`${parsedVault.filename}\` was not found in Neon Vault.`,
    });
    return;
  }

  const sha256 = createHash('sha256').update(binary.buffer).digest('hex');
  const signedUrl = buildSignedDownloadUrl(
    {
      assetId: parsedVault.id,
      guildId: interaction.guild.id,
      productSlug: guide.slug,
      userId: interaction.user.id,
      ttlSeconds: 24 * 3600,
    },
    { discordToken: client.env?.DISCORD_TOKEN },
  );

  const canAttach = binary.buffer.byteLength <= MAX_DISCORD_ATTACHMENT_BYTES;
  if (!canAttach && !signedUrl) {
    await interaction.editReply({
      content: `"${binary.filename}" exceeds Discord's 9.5 MB upload limit and signed web downloads are unavailable.`,
    });
    return;
  }

  const buildReplyCard = (attachInDiscord: boolean) => {
    const buttons: CardButtonSpec[] = [];
    if (signedUrl) {
      buttons.push({
        label: attachInDiscord
          ? 'Mirror Download Link'
          : truncateText(`Download ${binary.filename}`, 80),
        emoji: '⬇️',
        style: 'link',
        url: signedUrl,
      });
    }

    return buildComponentsV2Message({
      containers: [
        {
          accentColor: guide.accentColor ?? INDRA_COLORS.CYAN,
          blocks: [
            {
              type: 'text',
              content: [
                `### 📦 ${truncateText(label, 120)}`,
                `• **From Guide:** ${truncateText(guide.title, 100)}`,
                `• **File:** \`${binary.filename}\` (${(binary.buffer.byteLength / 1024).toFixed(1)} KB)`,
                `• **SHA-256:** \`${sha256.slice(0, 16)}...\``,
              ].join('\n'),
            },
            ...(attachInDiscord
              ? ([
                  { type: 'divider' },
                  { type: 'file', url: `attachment://${binary.filename}` },
                ] as const)
              : []),
            ...(buttons.length > 0
              ? ([
                  { type: 'divider' },
                  { type: 'buttons', buttons },
                ] as const)
              : []),
            { type: 'divider' },
            {
              type: 'text',
              content: `-# ${interaction.guild!.name} • Requested by ${interaction.user.username}`,
            },
          ],
        },
      ],
    });
  };

  try {
    const payload = buildReplyCard(canAttach);
    await interaction.editReply({
      ...payload,
      ...(canAttach ? { files: [{ attachment: binary.buffer, name: binary.filename }] } : {}),
      flags: MessageFlags.IsComponentsV2,
    });
  } catch (err) {
    if (signedUrl) {
      await interaction.editReply({
        ...buildReplyCard(false),
        flags: MessageFlags.IsComponentsV2,
      });
    } else {
      throw err;
    }
  }
}

/**
 * Handle member selections on #STUFFS interactive FAQ dropdown menus.
 */
export async function handleGuideSelectMenu(
  interaction: StringSelectMenuInteraction,
  client: BotClient,
): Promise<void> {
  if (!interaction.customId.startsWith('guide:faq:')) {
    return;
  }

  if (!interaction.inGuild() || !interaction.guildId || !client.guideService) {
    await interaction.reply({
      content: 'Guide FAQ service is currently unavailable.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const slug = interaction.customId.slice('guide:faq:'.length);
  const selectedId = interaction.values[0];
  const guide = await client.guideService.getGuide(interaction.guildId, slug);

  if (!guide) {
    await interaction.reply({
      content: `Guide \`${slug}\` is no longer configured.`,
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const item = guide.faqItemsJson.find((entry) => entry.id === selectedId);
  if (!item) {
    await interaction.reply({
      content: 'That FAQ item was recently removed or updated.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const answerCard = buildFaqAnswerCard(guide.title, item);
  await interaction.reply({
    ...answerCard,
    flags: [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral],
  });
}

/**
 * Handle submission of `/guide edit` modals and sync the updated guide card live.
 */
export async function handleGuideModal(
  interaction: ModalSubmitInteraction,
  client: BotClient,
): Promise<void> {
  if (!interaction.customId.startsWith('guide:edit:modal:')) {
    return;
  }

  if (
    !interaction.inGuild() ||
    !interaction.guild ||
    !client.guildConfigService ||
    !client.guideService ||
    !client.panelService
  ) {
    await interaction.reply({
      content: 'Database or guild context unavailable.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const slug = interaction.customId.slice('guide:edit:modal:'.length);
  const existing = await client.guideService.getGuide(interaction.guild.id, slug);
  if (!existing) {
    await interaction.editReply({
      content: `Guide \`${slug}\` no longer exists.`,
    });
    return;
  }

  const title = interaction.fields.getTextInputValue('guide_title').trim() || existing.title;
  const rawSubtitle = interaction.fields.getTextInputValue('guide_subtitle').trim();
  const rawSections = interaction.fields.getTextInputValue('guide_sections');
  const parsedSections = parseGuideSectionsFromText(rawSections).map((sec, idx) => ({
    ...sec,
    linkLabel: existing.sectionsJson[idx]?.linkLabel ?? null,
    linkUrl: existing.sectionsJson[idx]?.linkUrl ?? null,
    linkEmoji: existing.sectionsJson[idx]?.linkEmoji ?? null,
  }));

  const updated = await client.guideService.upsertGuide(interaction.guild.id, {
    slug,
    title,
    subtitle: rawSubtitle || null,
    sections: parsedSections.length > 0 ? parsedSections : existing.sectionsJson,
  });

  const guildConfig = await client.guildConfigService.getConfig(interaction.guild.id);
  const channelId = guildConfig?.guideChannels[slug] ?? updated.channelId;

  if (channelId && (updated.messageId || guildConfig?.guideChannels[slug])) {
    const res = await syncGuideCard(interaction.guild, client, updated, channelId);
    await interaction.editReply({
      content: `Updated guide \`${slug}\` (${updated.sectionsJson.length} section(s)) and **${res.action}** <#${res.channelId}>.`,
    });
  } else {
    await interaction.editReply({
      content: `Saved guide \`${slug}\`. Run \`/guide post slug:${slug}\` to publish it.`,
    });
  }
}

export const guideCommand: BotCommand = {
  category: 'guides',
  cooldownSeconds: 2,
  data: new SlashCommandBuilder()
    .setName('guide')
    .setDescription('Manage #STUFFS setup guides (#FREE-FIRE, #EMULATOR, #REQUIREMENTS) and FAQs.')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addSubcommand((sub) =>
      sub
        .setName('init-defaults')
        .setDescription('Create & publish starter guide cards + FAQ menus into mapped #STUFFS channels.'),
    )
    .addSubcommand((sub) =>
      sub
        .setName('post')
        .setDescription('Post or refresh a guide card in its mapped channel (or a chosen channel).')
        .addStringOption((opt) =>
          opt
            .setName('slug')
            .setDescription('Guide slug (e.g. requirements, emulator, free-fire)')
            .setRequired(true)
            .setAutocomplete(true),
        )
        .addChannelOption((opt) =>
          opt
            .setName('channel')
            .setDescription('Optional channel override')
            .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement),
        )
        .addStringOption((opt) =>
          opt.setName('title').setDescription('Optional updated guide title').setMaxLength(150),
        )
        .addStringOption((opt) =>
          opt.setName('subtitle').setDescription('Optional updated subtitle').setMaxLength(200),
        )
        .addAttachmentOption((opt) =>
          opt
            .setName('banner_file')
            .setDescription('Upload a GIF, image, or video banner directly'),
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
      sub
        .setName('edit')
        .setDescription('Open a modal popup to edit guide title, subtitle, and sections.')
        .addStringOption((opt) =>
          opt
            .setName('slug')
            .setDescription('Guide slug to edit')
            .setRequired(true)
            .setAutocomplete(true),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('set-section')
        .setDescription('Add or replace a section in a guide and sync the Discord card live.')
        .addStringOption((opt) =>
          opt.setName('slug').setDescription('Guide slug').setRequired(true).setAutocomplete(true),
        )
        .addStringOption((opt) =>
          opt.setName('heading').setDescription('Section heading').setRequired(true).setMaxLength(120),
        )
        .addStringOption((opt) =>
          opt.setName('body').setDescription('Section content').setRequired(true).setMaxLength(1200),
        )
        .addIntegerOption((opt) =>
          opt
            .setName('replace_index')
            .setDescription('Optional 1-based section number to replace (leave empty to append)')
            .setMinValue(1)
            .setMaxValue(10),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('add-faq')
        .setDescription('Add an interactive FAQ dropdown option to a guide and sync live.')
        .addStringOption((opt) =>
          opt.setName('slug').setDescription('Guide slug').setRequired(true).setAutocomplete(true),
        )
        .addStringOption((opt) =>
          opt.setName('question').setDescription('Dropdown option label').setRequired(true).setMaxLength(100),
        )
        .addStringOption((opt) =>
          opt.setName('answer').setDescription('Ephemeral answer text').setRequired(true).setMaxLength(2000),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('remove-faq')
        .setDescription('Remove an FAQ option from a guide and sync live.')
        .addStringOption((opt) =>
          opt.setName('slug').setDescription('Guide slug').setRequired(true).setAutocomplete(true),
        )
        .addStringOption((opt) =>
          opt.setName('topic').setDescription('FAQ topic to remove').setRequired(true).setAutocomplete(true),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('delete')
        .setDescription('Delete a guide from the database and remove its Discord panel message.')
        .addStringOption((opt) =>
          opt.setName('slug').setDescription('Guide slug to delete').setRequired(true).setAutocomplete(true),
        ),
    ),

  async autocomplete(interaction, client) {
    if (!interaction.guildId || !client.guideService) {
      await interaction.respond([]);
      return;
    }

    const focused = interaction.options.getFocused(true);
    const guides = await client.guideService.listGuides(interaction.guildId);

    if (focused.name === 'slug') {
      const known = new Map<string, string>([
        ['requirements', 'requirements (System Requirements)'],
        ['emulator', 'emulator (Emulator Setup)'],
        ['free-fire', 'free-fire (Free Fire Setup)'],
      ]);
      for (const g of guides) {
        known.set(g.slug, `${g.slug} (${g.title})`);
      }
      const q = focused.value.toLowerCase();
      const choices = Array.from(known.entries())
        .filter(([slug, name]) => slug.includes(q) || name.toLowerCase().includes(q))
        .slice(0, 25)
        .map(([slug, name]) => ({ name: name.slice(0, 100), value: slug }));
      await interaction.respond(choices);
      return;
    }

    if (focused.name === 'topic') {
      const slug = interaction.options.getString('slug') ?? '';
      const guide = slug ? await client.guideService.getGuide(interaction.guildId, slug) : null;
      if (!guide) {
        await interaction.respond([]);
        return;
      }
      const q = focused.value.toLowerCase();
      const choices = guide.faqItemsJson
        .filter(
          (item) =>
            item.label.toLowerCase().includes(q) || item.id.toLowerCase().includes(q),
        )
        .slice(0, 25)
        .map((item) => ({ name: item.label.slice(0, 100), value: item.id }));
      await interaction.respond(choices);
    }
  },

  async execute(interaction, client) {
    const subcommand = interaction.options.getSubcommand(true);

    if (subcommand === 'edit') {
      const ctx = await ensureAdminCommand(interaction, client, {
        requireDb: true,
        deferEphemeral: false,
      });
      if (!ctx || !client.guideService) {
        return;
      }

      const slug = toSlug(interaction.options.getString('slug', true));
      if (!slug) {
        await interaction.reply({
          content: 'Guide slug must contain alphanumeric characters.',
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      const existing = await client.guideService.getGuide(ctx.guild.id, slug);
      if (!existing) {
        await interaction.reply({
          content: `Guide \`${slug}\` does not exist yet. Run \`/guide init-defaults\` or \`/guide post slug:${slug}\` first.`,
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      const modal = buildTextModal({
        customId: `guide:edit:modal:${slug}`,
        title: truncateText(`Edit Guide: ${slug}`, 45),
        fields: [
          {
            customId: 'guide_title',
            label: 'Guide Title',
            style: 'short',
            value: existing.title.slice(0, 150),
            required: true,
            maxLength: 150,
          },
          {
            customId: 'guide_subtitle',
            label: 'Subtitle (optional)',
            style: 'short',
            value: (existing.subtitle ?? '').slice(0, 200),
            required: false,
            maxLength: 200,
          },
          {
            customId: 'guide_sections',
            label: 'Sections (use "## Heading" above each body)',
            style: 'paragraph',
            value: formatGuideSectionsForModal(existing.sectionsJson),
            required: true,
            maxLength: 3500,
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
    if (!ctx || !client.guildConfigService || !client.guideService || !client.panelService) {
      return;
    }

    const guildConfig = await client.guildConfigService.getConfig(ctx.guild.id);

    if (subcommand === 'init-defaults') {
      const seeded = await client.guideService.seedDefaultGuides(ctx.guild.id);
      const posted: string[] = [];
      const skipped: string[] = [];

      for (const guide of seeded) {
        const channelId = guildConfig?.guideChannels[guide.slug] ?? guide.channelId;
        if (!channelId) {
          skipped.push(guide.slug);
          continue;
        }
        const res = await syncGuideCard(ctx.guild, client, guide, channelId);
        posted.push(`\`${guide.slug}\` -> <#${res.channelId}> (${res.action})`);
      }

      const summary = [
        `Initialized ${seeded.length} default guide(s).`,
        posted.length > 0 ? `Posted/synced:\n${posted.map((l) => `• ${l}`).join('\n')}` : null,
        skipped.length > 0
          ? `Unmapped guide channels (${skipped.join(', ')}): run \`/setup auto-detect\` or \`/guide post\`.`
          : null,
      ]
        .filter(Boolean)
        .join('\n\n');

      await interaction.editReply({ content: summary });
      return;
    }

    const slug = toSlug(interaction.options.getString('slug', true));
    if (!slug) {
      await interaction.editReply({ content: 'Guide slug must contain alphanumeric characters.' });
      return;
    }

    if (subcommand === 'post') {
      const existing = await client.guideService.getGuide(ctx.guild.id, slug);
      const titleInput = interaction.options.getString('title')?.trim();
      const subtitleInput = interaction.options.getString('subtitle')?.trim();
      const accentTheme = interaction.options.getString('accent') as AccentTheme | null;

      const banner = await resolveMediaSource({
        fileAttachment: interaction.options.getAttachment('banner_file'),
        rawUrl: interaction.options.getString('banner_url'),
        previousUrl: existing?.bannerUrl,
        filePrefix: `${ctx.guild.id}-guide-${slug}-banner`,
        persist: { guildId: ctx.guild.id, slot: `guide-${slug}-banner` },
      });
      if (!banner.ok) {
        await interaction.editReply({ content: `Invalid banner media: ${banner.error}` });
        return;
      }

      const overrideChannel = interaction.options.getChannel('channel');
      const targetChannelId =
        overrideChannel?.id ?? guildConfig?.guideChannels[slug] ?? existing?.channelId;

      if (!targetChannelId) {
        await interaction.editReply({
          content: `No target channel mapped for guide \`${slug}\`. Pass \`channel\` or map \`guide:${slug}\` via \`/setup channel\`.`,
        });
        return;
      }

      const guide = await client.guideService.upsertGuide(ctx.guild.id, {
        slug,
        title: titleInput ?? existing?.title ?? slug.toUpperCase(),
        subtitle: subtitleInput ?? existing?.subtitle ?? null,
        bannerUrl: banner.url,
        accentColor: accentTheme ? ACCENT_COLOR_MAP[accentTheme] : existing?.accentColor,
      });

      const res = await syncGuideCard(
        ctx.guild,
        client,
        guide,
        targetChannelId,
        banner.mediaChanged,
      );
      await interaction.editReply({
        content: `Guide \`${slug}\` **${res.action}** in <#${res.channelId}>.`,
      });
      return;
    }

    if (subcommand === 'set-section') {
      const heading = interaction.options.getString('heading', true).trim();
      const body = interaction.options.getString('body', true).trim();
      const replaceIndex = interaction.options.getInteger('replace_index') ?? undefined;

      const updated = await client.guideService.setSection(
        ctx.guild.id,
        slug,
        heading,
        body,
        replaceIndex,
      );

      const channelId = guildConfig?.guideChannels[slug] ?? updated.channelId;
      if (channelId && updated.messageId) {
        const res = await syncGuideCard(ctx.guild, client, updated, channelId);
        await interaction.editReply({
          content: `Updated section on \`${slug}\` and **${res.action}** card in <#${res.channelId}>.`,
        });
      } else {
        await interaction.editReply({
          content: `Saved section on \`${slug}\`. Run \`/guide post slug:${slug}\` to publish it.`,
        });
      }
      return;
    }

    if (subcommand === 'add-faq') {
      const question = interaction.options.getString('question', true).trim();
      const answer = interaction.options.getString('answer', true).trim();

      const updated = await client.guideService.addFaqItem(ctx.guild.id, slug, question, answer);
      const channelId = guildConfig?.guideChannels[slug] ?? updated.channelId;
      if (channelId && updated.messageId) {
        const res = await syncGuideCard(ctx.guild, client, updated, channelId);
        await interaction.editReply({
          content: `Added FAQ option to \`${slug}\` and **${res.action}** card in <#${res.channelId}>.`,
        });
      } else {
        await interaction.editReply({
          content: `Saved FAQ option to \`${slug}\`. Run \`/guide post slug:${slug}\` to publish it.`,
        });
      }
      return;
    }

    if (subcommand === 'remove-faq') {
      const topic = interaction.options.getString('topic', true).trim();
      const updated = await client.guideService.removeFaqItem(ctx.guild.id, slug, topic);
      const channelId = guildConfig?.guideChannels[slug] ?? updated.channelId;
      if (channelId && updated.messageId) {
        const res = await syncGuideCard(ctx.guild, client, updated, channelId);
        await interaction.editReply({
          content: `Removed FAQ option from \`${slug}\` and **${res.action}** card in <#${res.channelId}>.`,
        });
      } else {
        await interaction.editReply({
          content: `Removed FAQ option from \`${slug}\`.`,
        });
      }
      return;
    }

    if (subcommand === 'delete') {
      const removed = await client.guideService.deleteGuide(ctx.guild.id, slug);
      if (!removed) {
        await interaction.editReply({
          content: `Guide \`${slug}\` was not found.`,
        });
        return;
      }

      await deletePersistentMediaFile(removed.bannerUrl);
      await client.panelService.deletePanel(ctx.guild.id, `guide:${slug}`);

      let messageDeleted = false;
      if (removed.channelId && removed.messageId) {
        try {
          const ch = await ctx.guild.channels.fetch(removed.channelId);
          if (ch && ch.isTextBased() && 'messages' in ch) {
            const msg = await ch.messages.fetch(removed.messageId);
            await msg.delete();
            messageDeleted = true;
          }
        } catch {
          // Message or channel was already removed.
        }
      }

      await interaction.editReply({
        content: messageDeleted
          ? `Deleted guide \`${slug}\` and removed its Discord card.`
          : `Deleted guide \`${slug}\` from the database.`,
      });
    }
  },
};
