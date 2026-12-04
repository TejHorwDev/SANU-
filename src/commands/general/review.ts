import {
  ChannelType,
  MessageFlags,
  OverwriteType,
  PermissionFlagsBits,
  SlashCommandBuilder,
  type ButtonInteraction,
  type Guild,
  type ModalSubmitInteraction,
  type OverwriteResolvable,
  type StringSelectMenuInteraction,
} from 'discord.js';
import type { GuildConfigRow } from '../../db/schema.js';
import { normalizeDiscordName } from '../../services/guildConfigService.js';
import {
  loadReviewPanelConfig,
  REVIEW_PANEL_KEY,
  submitAndPublishReview,
  syncReviewPanelInPlace,
} from '../../services/orderWorkflow.js';
import type { BotClient, BotCommand } from '../../types/bot.js';
import { ensureAdminCommand } from '../../utils/adminGuard.js';
import { buildComponentsV2Message, INDRA_COLORS } from '../../utils/cardBuilder.js';
import {
  ACCENT_CHOICES,
  ACCENT_COLOR_MAP,
  type AccentTheme,
} from '../../utils/landingCards.js';
import { resolveMediaSource } from '../../utils/mediaHelper.js';
import {
  dismissPendingPickerInteraction,
  trackPendingPickerInteraction,
} from '../../utils/ephemeralCleanup.js';
import { buildTextModal } from '../../utils/modalBuilder.js';
import type { ReviewPanelConfig } from '../../utils/phase4Cards.js';
import { toSlug, truncateText } from '../../utils/validation.js';

const RATING_CHOICES = [
  { name: '⭐⭐⭐⭐⭐ (5 - Excellent)', value: 5 },
  { name: '⭐⭐⭐⭐ (4 - Good)', value: 4 },
  { name: '⭐⭐⭐ (3 - Okay)', value: 3 },
  { name: '⭐⭐ (2 - Poor)', value: 2 },
  { name: '⭐ (1 - Bad)', value: 1 },
] as const;

const REVIEW_SUBMIT_ALIASES = new Set([
  'leave a review',
  'leave review',
  'submit review',
  'write review',
  'give review',
  'review form',
  'add review',
]);

export async function ensureReviewSubmitChannel(
  guild: Guild,
  client: BotClient,
  guildConfig: GuildConfigRow | null,
): Promise<
  | { readonly ok: true; readonly channelId: string; readonly autoCreated: boolean }
  | { readonly ok: false; readonly reason: string }
> {
  if (guildConfig?.reviewSubmitChannelId) {
    const existingMapped = await guild.channels
      .fetch(guildConfig.reviewSubmitChannelId)
      .catch(() => null);
    if (existingMapped && existingMapped.isTextBased()) {
      return { ok: true, channelId: existingMapped.id, autoCreated: false };
    }
  }

  const allChannels = await guild.channels.fetch().catch(() => null);
  const matchedExisting = allChannels?.find(
    (ch) =>
      Boolean(ch) &&
      ch!.isTextBased() &&
      (ch!.type === ChannelType.GuildText || ch!.type === ChannelType.GuildAnnouncement) &&
      REVIEW_SUBMIT_ALIASES.has(normalizeDiscordName(ch!.name)),
  );

  if (matchedExisting) {
    await client.guildConfigService!.setChannelSlot(
      guild.id,
      'review_submit',
      matchedExisting.id,
    );
    return { ok: true, channelId: matchedExisting.id, autoCreated: false };
  }

  const botMember = guild.members.me ?? (await guild.members.fetchMe());
  if (!botMember.permissions.has(PermissionFlagsBits.ManageChannels)) {
    return {
      ok: false,
      reason:
        'No Leave-Review channel exists yet and SANU is missing `Manage Channels` permission to create one automatically. Create a channel (e.g. `#leave-a-review`) and run `/review panel channel:#...`.',
    };
  }

  const reviewFeedChannel = guildConfig?.reviewChannelId
    ? await guild.channels.fetch(guildConfig.reviewChannelId).catch(() => null)
    : null;

  const everyoneId = guild.roles.everyone?.id ?? guild.id;
  const overwrites: OverwriteResolvable[] = [];
  let sawEveryone = false;
  let sawBot = false;

  if (
    reviewFeedChannel &&
    'permissionOverwrites' in reviewFeedChannel &&
    reviewFeedChannel.permissionOverwrites?.cache
  ) {
    for (const ow of reviewFeedChannel.permissionOverwrites.cache.values()) {
      const nextDeny = ow.deny.bitfield;
      const nextAllow = ow.allow.bitfield & ~PermissionFlagsBits.SendMessages;

      if (ow.id === everyoneId) {
        sawEveryone = true;
        overwrites.push({
          id: ow.id,
          type: ow.type,
          allow: nextAllow,
          deny: nextDeny | PermissionFlagsBits.SendMessages,
        });
      } else if (ow.id === botMember.id) {
        sawBot = true;
        overwrites.push({
          id: ow.id,
          type: ow.type,
          allow:
            ow.allow.bitfield |
            PermissionFlagsBits.ViewChannel |
            PermissionFlagsBits.SendMessages |
            PermissionFlagsBits.ReadMessageHistory |
            PermissionFlagsBits.ManageMessages |
            PermissionFlagsBits.EmbedLinks |
            PermissionFlagsBits.AttachFiles,
          deny: nextDeny,
        });
      } else {
        overwrites.push({
          id: ow.id,
          type: ow.type,
          allow: nextAllow,
          deny: nextDeny,
        });
      }
    }
  }

  if (!sawEveryone) {
    overwrites.push({
      id: everyoneId,
      type: OverwriteType.Role,
      deny: [PermissionFlagsBits.SendMessages],
    });
  }

  if (!sawBot) {
    overwrites.push({
      id: botMember.id,
      type: OverwriteType.Member,
      allow: [
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.ReadMessageHistory,
        PermissionFlagsBits.ManageMessages,
        PermissionFlagsBits.EmbedLinks,
        PermissionFlagsBits.AttachFiles,
      ],
    });
  }

  const created = await guild.channels.create({
    name: '⭐ʟᴇᴀᴠᴇ-ᴀ-ʀᴇᴠɪᴇᴡ',
    type: ChannelType.GuildText,
    parent: reviewFeedChannel?.parentId ?? undefined,
    topic:
      'Click ⭐ Leave a Review below to submit your rating — reviews publish live to Client Reviews!',
    permissionOverwrites: overwrites,
    reason: 'Auto-created dedicated Leave-a-Review channel for /review panel',
  });

  await client.guildConfigService!.setChannelSlot(guild.id, 'review_submit', created.id);
  return { ok: true, channelId: created.id, autoCreated: true };
}

function buildReviewSubmitModal(productSlug: string) {
  const safeSlug = toSlug(productSlug) || 'general';
  return buildTextModal({
    customId: `review:submit:modal:${safeSlug}`,
    title: truncateText(`Review — ${safeSlug}`, 45),
    fields: [
      {
        customId: 'review_rating',
        label: 'Star Rating (1 to 5)',
        style: 'short',
        value: '5',
        placeholder: 'Enter a number from 1 to 5',
        required: true,
        maxLength: 2,
      },
      {
        customId: 'review_comment',
        label: 'Your Feedback / Experience',
        style: 'paragraph',
        placeholder: 'Share how the product, delivery, and support worked for you...',
        required: true,
        maxLength: 800,
      },
    ],
  });
}

/**
 * Handle interactive "Leave a Review" buttons inside #CLIENT-REVIEW or ticket completion cards.
 */
export async function handleReviewButton(
  interaction: ButtonInteraction,
  client: BotClient,
): Promise<void> {
  if (!interaction.inGuild() || !interaction.guildId) {
    await interaction.reply({
      content: 'Reviews can only be submitted inside a server.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  if (interaction.customId.startsWith('review:for:')) {
    const slug = interaction.customId.slice('review:for:'.length);
    await interaction.showModal(buildReviewSubmitModal(slug));
    return;
  }

  if (interaction.customId === 'review:open:modal') {
    const products = client.productService
      ? await client.productService.listProducts(interaction.guildId)
      : [];

    if (products.length === 0) {
      await interaction.showModal(buildReviewSubmitModal('general'));
      return;
    }

    const options = [
      {
        label: 'Overall Store & Support',
        value: 'general',
        description: 'Review general experience, ticket speed & service',
        emoji: '⭐',
      },
      ...products.slice(0, 24).map((p) => ({
        label: truncateText(p.title, 100),
        value: p.slug,
        description: truncateText(`Review ${p.category} (${p.slug})`, 100),
        emoji: '🛒',
      })),
    ];

    const pickerCard = buildComponentsV2Message({
      containers: [
        {
          accentColor: INDRA_COLORS.GOLD,
          blocks: [
            {
              type: 'text',
              content:
                '### ⭐ Select What to Review\n> Choose the product or service below — your review form will open right away.',
            },
            { type: 'divider' },
            {
              type: 'select',
              customId: 'review:pickproduct',
              placeholder: 'Select a product or overall store...',
              options,
            },
          ],
        },
      ],
    });

    await interaction.reply({
      ...pickerCard,
      flags: [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral],
    });
    if (interaction.user?.id) {
      trackPendingPickerInteraction(`review:${interaction.user.id}`, interaction);
    }
  }
}

export async function handleReviewSelectMenu(
  interaction: StringSelectMenuInteraction,
): Promise<void> {
  if (interaction.customId !== 'review:pickproduct') {
    return;
  }
  const slug = interaction.values[0] ?? 'general';
  await interaction.showModal(buildReviewSubmitModal(slug));
}

export async function handleReviewModal(
  interaction: ModalSubmitInteraction,
  client: BotClient,
): Promise<void> {
  if (!interaction.customId.startsWith('review:submit:modal:')) {
    return;
  }
  if (!interaction.inGuild() || !interaction.guild) {
    await interaction.reply({
      content: 'This form can only be used inside a server.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const slug = interaction.customId.slice('review:submit:modal:'.length) || 'general';
  const rawRating = interaction.fields.getTextInputValue('review_rating').trim();
  const parsedRating = Number.parseInt(rawRating, 10);

  if (!Number.isInteger(parsedRating) || parsedRating < 1 || parsedRating > 5) {
    await interaction.reply({
      content: 'Rating must be a whole number from **1** to **5**.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const comment = interaction.fields.getTextInputValue('review_comment').trim();
  if (!comment) {
    await interaction.reply({
      content: 'Please write a short review comment before submitting.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const res = await submitAndPublishReview({
    guild: interaction.guild,
    client,
    userId: interaction.user.id,
    username: interaction.user.username,
    avatarUrl: interaction.user.displayAvatarURL({ extension: 'png', size: 256 }),
    productSlug: slug,
    rating: parsedRating,
    comment,
  });

  await interaction.editReply({
    content: res.ok
      ? `Thank you! Your ${res.review.verifiedBuyer ? '**Verified Client** ' : ''}review (**#${res.review.id}**) was published in <#${res.reviewChannelId}>.`
      : res.reason,
  });
  if (interaction.user?.id) {
    await dismissPendingPickerInteraction(`review:${interaction.user.id}`);
  }
}

export const reviewCommand: BotCommand = {
  category: 'clients',
  cooldownSeconds: 10,
  data: new SlashCommandBuilder()
    .setName('review')
    .setDescription('Submit client reviews, view server ratings, and manage #CLIENT-REVIEW.')
    .addSubcommand((sub) =>
      sub
        .setName('submit')
        .setDescription('Submit a 1-5 star review to #CLIENT-REVIEW.')
        .addStringOption((opt) =>
          opt
            .setName('product')
            .setDescription('Product or "general"')
            .setRequired(true)
            .setAutocomplete(true),
        )
        .addIntegerOption((opt) =>
          opt
            .setName('rating')
            .setDescription('Star rating (1 to 5)')
            .setRequired(true)
            .addChoices(...RATING_CHOICES),
        )
        .addStringOption((opt) =>
          opt
            .setName('comment')
            .setDescription('Your honest feedback')
            .setRequired(true)
            .setMaxLength(800),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('stats')
        .setDescription('View live average star ratings and verified buyer breakdown.')
        .addStringOption((opt) =>
          opt
            .setName('product')
            .setDescription('Optional product filter')
            .setAutocomplete(true),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('panel')
        .setDescription('Staff: Post or customize the Leave-a-Review button card in your submit channel.')
        .addChannelOption((opt) =>
          opt
            .setName('channel')
            .setDescription('Channel where members click Leave a Review (recommended: separate from #CLIENT-REVIEW)')
            .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement),
        )
        .addStringOption((opt) =>
          opt.setName('title').setDescription('Header card title').setMaxLength(120),
        )
        .addStringOption((opt) =>
          opt.setName('description').setDescription('Header intro text').setMaxLength(800),
        )
        .addAttachmentOption((opt) =>
          opt.setName('thumbnail_file').setDescription('Upload top-right thumbnail image/GIF'),
        )
        .addStringOption((opt) =>
          opt.setName('thumbnail_url').setDescription('Or thumbnail URL ("clear" to remove)'),
        )
        .addAttachmentOption((opt) =>
          opt.setName('banner_file').setDescription('Upload GIF, video, or image banner'),
        )
        .addStringOption((opt) =>
          opt.setName('banner_url').setDescription('Or banner URL ("clear" to remove)'),
        )
        .addStringOption((opt) =>
          opt
            .setName('accent')
            .setDescription('Accent stripe color theme')
            .addChoices(...ACCENT_CHOICES),
        )
        .addStringOption((opt) =>
          opt.setName('footer').setDescription('Footer text').setMaxLength(120),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('delete')
        .setDescription('Staff: Delete a review by ID from the database and #CLIENT-REVIEW.')
        .addIntegerOption((opt) =>
          opt.setName('review_id').setDescription('Review ID (#)').setRequired(true).setMinValue(1),
        ),
    ),

  async autocomplete(interaction, client) {
    if (!interaction.guildId || !client.productService) {
      await interaction.respond([]);
      return;
    }
    const choices = await client.productService.getAutocompleteChoices(
      interaction.guildId,
      interaction.options.getFocused(),
      true,
    );
    await interaction.respond(choices);
  },

  async execute(interaction, client) {
    const subcommand = interaction.options.getSubcommand(true);

    if (subcommand === 'submit') {
      if (!interaction.inGuild() || !interaction.guild || !client.reviewService) {
        await interaction.reply({
          content: 'Reviews require database connection.',
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      await interaction.deferReply({ flags: MessageFlags.Ephemeral });

      const productSlug = toSlug(interaction.options.getString('product', true)) || 'general';
      const rating = interaction.options.getInteger('rating', true);
      const comment = interaction.options.getString('comment', true).trim();

      const res = await submitAndPublishReview({
        guild: interaction.guild,
        client,
        userId: interaction.user.id,
        username: interaction.user.username,
        avatarUrl: interaction.user.displayAvatarURL({ extension: 'png', size: 256 }),
        productSlug,
        rating,
        comment,
      });

      await interaction.editReply({
        content: res.ok
          ? `Thank you! Published review **#${res.review.id}**${res.review.verifiedBuyer ? ' (**Verified Buyer ✅**)' : ''} in <#${res.reviewChannelId}>.`
          : res.reason,
      });
      return;
    }

    if (subcommand === 'stats') {
      if (!interaction.inGuild() || !interaction.guild || !client.reviewService) {
        await interaction.reply({
          content: 'Reviews require database connection.',
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      await interaction.deferReply({ flags: MessageFlags.Ephemeral });

      const rawProduct = interaction.options.getString('product');
      const slug = rawProduct ? toSlug(rawProduct) : undefined;
      const summary = await client.reviewService.getRatingSummary(interaction.guild.id, slug);

      const card = buildComponentsV2Message({
        containers: [
          {
            accentColor: INDRA_COLORS.GOLD,
            blocks: [
              {
                type: 'text',
                content: [
                  `### ⭐ Rating Summary${slug ? ` — \`${slug}\`` : ` — ${interaction.guild.name}`}`,
                  `• **Average Score:** **${summary.total > 0 ? `${summary.average.toFixed(2)} / 5.0` : 'No reviews yet'}**`,
                  `• **Total Reviews:** ${summary.total} (${summary.verifiedCount} Verified Buyers ✅)`,
                  '',
                  `5⭐: ${summary.counts[5]} • 4⭐: ${summary.counts[4]} • 3⭐: ${summary.counts[3]} • 2⭐: ${summary.counts[2]} • 1⭐: ${summary.counts[1]}`,
                ].join('\n'),
              },
            ],
          },
        ],
      });

      await interaction.editReply(card);
      return;
    }

    const ctx = await ensureAdminCommand(interaction, client, {
      requireDb: true,
      deferEphemeral: true,
    });
    if (!ctx || !client.guildConfigService || !client.reviewService || !client.panelService) {
      return;
    }

    const guildConfig = await client.guildConfigService.getConfig(ctx.guild.id);

    if (subcommand === 'panel') {
      const overrideChannel = interaction.options.getChannel('channel');
      let targetChannelId: string;
      let autoCreatedChannel = false;

      if (overrideChannel) {
        await client.guildConfigService.setChannelSlot(
          ctx.guild.id,
          'review_submit',
          overrideChannel.id,
        );
        targetChannelId = overrideChannel.id;
      } else {
        const ensured = await ensureReviewSubmitChannel(ctx.guild, client, guildConfig);
        if (!ensured.ok) {
          await interaction.editReply({ content: ensured.reason });
          return;
        }
        targetChannelId = ensured.channelId;
        autoCreatedChannel = ensured.autoCreated;
      }

      const current = await loadReviewPanelConfig(client, ctx.guild.id);
      const accentTheme = interaction.options.getString('accent') as AccentTheme | null;

      const thumb = await resolveMediaSource({
        fileAttachment: interaction.options.getAttachment('thumbnail_file'),
        rawUrl: interaction.options.getString('thumbnail_url'),
        previousUrl: current.thumbnailUrl,
        filePrefix: `${ctx.guild.id}-review-thumb`,
        persist: { guildId: ctx.guild.id, slot: 'review-thumb' },
      });
      if (!thumb.ok) {
        await interaction.editReply({ content: `Invalid thumbnail media: ${thumb.error}` });
        return;
      }

      const banner = await resolveMediaSource({
        fileAttachment: interaction.options.getAttachment('banner_file'),
        rawUrl: interaction.options.getString('banner_url'),
        previousUrl: current.bannerUrl,
        filePrefix: `${ctx.guild.id}-review-banner`,
        persist: { guildId: ctx.guild.id, slot: 'review-banner' },
      });
      if (!banner.ok) {
        await interaction.editReply({ content: `Invalid banner media: ${banner.error}` });
        return;
      }

      const nextConfig: ReviewPanelConfig = {
        ...current,
        title: interaction.options.getString('title')?.trim() || current.title,
        description: interaction.options.getString('description')?.trim() || current.description,
        footerText: interaction.options.getString('footer')?.trim() || current.footerText,
        thumbnailUrl: thumb.url,
        bannerUrl: banner.url,
        accentColor: accentTheme ? ACCENT_COLOR_MAP[accentTheme] : current.accentColor,
      };

      const res = await syncReviewPanelInPlace(
        ctx.guild,
        client,
        targetChannelId,
        nextConfig,
        thumb.mediaChanged || banner.mediaChanged,
      );

      await interaction.editReply({
        content: [
          autoCreatedChannel
            ? `Created dedicated read-only channel <#${res.channelId}> and posted the **Leave a Review** panel there!`
            : `Leave-a-Review panel **${res.action}** in <#${res.channelId}>.`,
          guildConfig?.reviewChannelId
            ? `Submitted reviews will be published live to <#${guildConfig.reviewChannelId}>.`
            : '⚠️ Reminder: map `CLIENT-REVIEW (Feed)` with `/setup channel` so submitted reviews have a target channel.',
        ].join('\n'),
      });
      return;
    }

    if (subcommand === 'delete') {
      const reviewId = interaction.options.getInteger('review_id', true);
      const removed = await client.reviewService.deleteReview(ctx.guild.id, reviewId);
      if (!removed) {
        await interaction.editReply({ content: `Review #${reviewId} was not found.` });
        return;
      }

      let messageDeleted = false;
      if (guildConfig?.reviewChannelId && removed.messageId) {
        try {
          const ch = await ctx.guild.channels.fetch(guildConfig.reviewChannelId);
          if (ch && ch.isTextBased() && 'messages' in ch) {
            const msg = await ch.messages.fetch(removed.messageId);
            await msg.delete();
            messageDeleted = true;
          }
        } catch {
          // Message may already be deleted.
        }
      }

      const existingPanel = await client.panelService.getPanel(ctx.guild.id, REVIEW_PANEL_KEY);
      if (existingPanel && existingPanel.channelId && existingPanel.channelId !== 'pending') {
        const panelCfg = await loadReviewPanelConfig(client, ctx.guild.id);
        await syncReviewPanelInPlace(ctx.guild, client, existingPanel.channelId, panelCfg, false).catch(
          () => undefined,
        );
      }

      await interaction.editReply({
        content: messageDeleted
          ? `Deleted Review #${reviewId} and removed its card from <#${guildConfig?.reviewChannelId}>.`
          : `Deleted Review #${reviewId} from the database.`,
      });
    }
  },
};
