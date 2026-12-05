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
import {
  deliverProductToMember,
} from '../../services/deliveryService.js';
import {
  formatFeaturesText,
  formatPlansText,
  isFreeDistributionProduct,
  normalizeDistributionMode,
  parseFeaturesText,
  parsePlansText,
  PRODUCT_STATUS_CHOICES,
  type ProductRow,
  type ProductStatus,
} from '../../services/productService.js';
import type { BotClient, BotCommand } from '../../types/bot.js';
import { ensureAdminCommand } from '../../utils/adminGuard.js';
import {
  ACCENT_CHOICES,
  ACCENT_COLOR_MAP,
  type AccentTheme,
} from '../../utils/landingCards.js';
import { buildPanelSyncAttachments, deletePersistentMediaFile, resolveMediaSource } from '../../utils/mediaHelper.js';
import { trackPendingPickerInteraction } from '../../utils/ephemeralCleanup.js';
import { buildTextModal } from '../../utils/modalBuilder.js';
import { buildPlanSelectionCard, buildProductCard } from '../../utils/shopCards.js';
import { toSlug, truncateText } from '../../utils/validation.js';

export function formatShopDetailsForModal(product: ProductRow): string {
  return [
    `Included: ${product.included ?? ''}`,
    `Requirements: ${product.requirements ?? ''}`,
    `Policy: ${product.refundPolicy ?? ''}`,
  ].join('\n');
}

export function parseShopDetailsFromModal(rawText: string): {
  included: string | null;
  requirements: string | null;
  refundPolicy: string | null;
} {
  let included: string | null = null;
  let requirements: string | null = null;
  let refundPolicy: string | null = null;

  for (const rawLine of rawText.replace(/\r\n/g, '\n').split('\n')) {
    const line = rawLine.trim();
    if (!line) {
      continue;
    }
    const lower = line.toLowerCase();
    if (lower.startsWith('included:')) {
      included = line.slice('included:'.length).trim() || null;
    } else if (lower.startsWith('requirements:')) {
      requirements = line.slice('requirements:'.length).trim() || null;
    } else if (lower.startsWith('policy:') || lower.startsWith('refund:')) {
      const idx = line.indexOf(':');
      refundPolicy = line.slice(idx + 1).trim() || null;
    }
  }

  return { included, requirements, refundPolicy };
}

function buildCheckoutModal(product: ProductRow, planIndex: number) {
  const safeIndex = Number.isFinite(planIndex) && planIndex >= 0 ? planIndex : 0;
  const plan = product.plansJson[safeIndex];
  const planHeader = plan ? `${plan.label} (${plan.price})` : 'Standard / Direct Order';

  return buildTextModal({
    customId: `ticket:order:modal:${product.slug}:${safeIndex}`,
    title: truncateText(`Buy: ${product.title}`, 45),
    fields: [
      {
        customId: 'order_payment',
        label: `Payment Method for ${truncateText(planHeader, 30)}`,
        style: 'short',
        placeholder: 'e.g. UPI / PayPal / Binance / Crypto / Card',
        required: true,
        maxLength: 100,
      },
      {
        customId: 'order_notes',
        label: 'Notes or PC / Setup Questions (Optional)',
        style: 'paragraph',
        placeholder: 'Share any questions, email, or preferred delivery notes...',
        required: false,
        maxLength: 800,
      },
    ],
  });
}

function buildQuestionModal(product: ProductRow) {
  return buildTextModal({
    customId: `ticket:ask:modal:${product.slug}`,
    title: truncateText(`Ask: ${product.title}`, 45),
    fields: [
      {
        customId: 'ask_subject',
        label: 'Question Topic',
        style: 'short',
        value: truncateText(`Question about ${product.title}`, 120),
        required: true,
        maxLength: 120,
      },
      {
        customId: 'ask_details',
        label: 'What would you like to ask Staff?',
        style: 'paragraph',
        placeholder: 'Ask about features, PC compatibility, pricing, or payment...',
        required: true,
        maxLength: 800,
      },
    ],
  });
}

async function syncShopProductCard(
  guild: Guild,
  client: BotClient,
  product: ProductRow,
  targetChannelId: string,
  mediaChanged = false,
) {
  const guildConfig = await client.guildConfigService!.getConfig(guild.id);
  const payload = buildProductCard(product, guild.id, guildConfig);
  const attachments = buildPanelSyncAttachments(
    [product.thumbnailUrl, product.bannerUrl],
    mediaChanged,
  );
  const result = await client.panelService!.syncDiscordPanel({
    guild,
    panelKey: `shop:${product.slug}`,
    channelId: targetChannelId,
    payload: attachments.files ? { ...payload, files: attachments.files } : payload,
    fallbackFiles: attachments.fallbackFiles,
    clearAttachments: attachments.clearAttachments,
    metadata: { slug: product.slug },
  });
  await client.productService!.updateMessageRef(
    guild.id,
    product.slug,
    result.channelId,
    result.messageId,
  );
  return result;
}

const freeClaimCooldowns = new Map<string, number>();
const FREE_CLAIM_COOLDOWN_MS = 10_000;

async function handleFreeProductClaim(
  interaction: ButtonInteraction,
  client: BotClient,
  product: ProductRow,
): Promise<void> {
  if (!interaction.inGuild() || !interaction.guild) return;

  if (product.status !== 'available') {
    await interaction.reply({
      content: `**${product.title}** is currently marked **${product.status.toUpperCase()}**.`,
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  if (product.requiredRoleId) {
    const member =
      interaction.guild.members.cache.get(interaction.user.id) ??
      (await interaction.guild.members.fetch(interaction.user.id).catch(() => null));
    if (!member || !member.roles.cache.has(product.requiredRoleId)) {
      await interaction.reply({
        content: `🔒 You need the <@&${product.requiredRoleId}> role before claiming **${product.title}**.`,
        flags: MessageFlags.Ephemeral,
        allowedMentions: { parse: [] },
      });
      return;
    }
  }

  const cooldownKey = `${interaction.guild.id}:${interaction.user.id}:${product.slug}`;
  const lastClaim = freeClaimCooldowns.get(cooldownKey) ?? 0;
  const remainingMs = lastClaim + FREE_CLAIM_COOLDOWN_MS - Date.now();
  if (remainingMs > 0) {
    await interaction.reply({
      content: `⏳ Please wait ${Math.ceil(remainingMs / 1000)}s before requesting **${product.title}** again.`,
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const delivered = await deliverProductToMember(client, {
    guild: interaction.guild,
    product,
    userId: interaction.user.id,
    deliveryType: 'free_claim',
    deliveredBy: 'self-claim',
    ephemeralInteraction: interaction,
  });

  if (!delivered.ok) {
    await interaction.editReply({
      content: delivered.error || `Could not deliver **${product.title}** right now.`,
    });
    return;
  }

  freeClaimCooldowns.set(cooldownKey, Date.now());
  if (freeClaimCooldowns.size > 500) {
    const cutoff = Date.now() - FREE_CLAIM_COOLDOWN_MS;
    for (const [k, ts] of freeClaimCooldowns.entries()) {
      if (ts < cutoff) freeClaimCooldowns.delete(k);
    }
  }
}

/**
 * Handle Buy Now, Get Product (Free Claim), and Ask Question buttons on #SHOP cards.
 */
export async function handleShopButton(
  interaction: ButtonInteraction,
  client: BotClient,
): Promise<void> {
  if (!interaction.inGuild() || !interaction.guildId || !client.productService) {
    await interaction.reply({
      content: 'Shop service is temporarily unavailable.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  if (interaction.customId.startsWith('shop:claim:')) {
    const slug = interaction.customId.slice('shop:claim:'.length);
    const product = await client.productService.getProduct(interaction.guildId, slug);
    if (!product) {
      await interaction.reply({
        content: 'This product is no longer listed.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    await handleFreeProductClaim(interaction, client, product);
    return;
  }

  if (interaction.customId.startsWith('shop:buy:')) {
    const slug = interaction.customId.slice('shop:buy:'.length);
    const product = await client.productService.getProduct(interaction.guildId, slug);
    if (!product) {
      await interaction.reply({
        content: 'This product is no longer listed.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (isFreeDistributionProduct(product)) {
      await handleFreeProductClaim(interaction, client, product);
      return;
    }

    if (product.status !== 'available') {
      await interaction.reply({
        content: `**${product.title}** is currently marked **${product.status.toUpperCase()}**.`,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (product.plansJson.length > 1) {
      const selectorCard = buildPlanSelectionCard(product);
      await interaction.reply({
        ...selectorCard,
        flags: [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral],
      });
      if (interaction.user?.id) {
        trackPendingPickerInteraction(`shop:${interaction.user.id}`, interaction);
      }
      return;
    }

    await interaction.showModal(buildCheckoutModal(product, 0));
    return;
  }

  if (interaction.customId.startsWith('shop:ask:')) {
    const slug = interaction.customId.slice('shop:ask:'.length);
    const product = await client.productService.getProduct(interaction.guildId, slug);
    if (!product) {
      await interaction.reply({
        content: 'This product is no longer listed.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    await interaction.showModal(buildQuestionModal(product));
  }
}

/**
 * Handle plan selection dropdowns from the ephemeral Buy Now selector card.
 */
export async function handleShopSelectMenu(
  interaction: StringSelectMenuInteraction,
  client: BotClient,
): Promise<void> {
  if (!interaction.customId.startsWith('shop:selectplan:')) {
    return;
  }
  if (!interaction.inGuild() || !interaction.guildId || !client.productService) {
    await interaction.reply({
      content: 'Shop service is temporarily unavailable.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const slug = interaction.customId.slice('shop:selectplan:'.length);
  const product = await client.productService.getProduct(interaction.guildId, slug);
  if (!product) {
    await interaction.reply({
      content: 'This product is no longer listed.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const planIndex = Number.parseInt(interaction.values[0] ?? '0', 10);
  await interaction.showModal(buildCheckoutModal(product, planIndex));
}

/**
 * Handle submission of `/shop edit` modals and refresh the live Discord card in place.
 */
export async function handleShopModal(
  interaction: ModalSubmitInteraction,
  client: BotClient,
): Promise<void> {
  if (!interaction.customId.startsWith('shop:edit:modal:')) {
    return;
  }

  if (
    !interaction.inGuild() ||
    !interaction.guild ||
    !client.guildConfigService ||
    !client.productService ||
    !client.panelService
  ) {
    await interaction.reply({
      content: 'Database or guild context unavailable.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const slug = interaction.customId.slice('shop:edit:modal:'.length);
  const existing = await client.productService.getProduct(interaction.guild.id, slug);
  if (!existing) {
    await interaction.editReply({ content: `Product \`${slug}\` no longer exists.` });
    return;
  }

  const title = interaction.fields.getTextInputValue('shop_title').trim() || existing.title;
  const plansRaw = interaction.fields.getTextInputValue('shop_plans');
  const featuresRaw = interaction.fields.getTextInputValue('shop_features');
  const delivery = interaction.fields.getTextInputValue('shop_delivery').trim() || existing.delivery;
  const detailsRaw = interaction.fields.getTextInputValue('shop_details');

  const plans = parsePlansText(plansRaw);
  const features = parseFeaturesText(featuresRaw);
  const parsedDetails = parseShopDetailsFromModal(detailsRaw);

  const updated = await client.productService.upsertProduct(interaction.guild.id, {
    slug,
    title,
    plans: plans.length > 0 ? plans : existing.plansJson,
    features,
    delivery,
    included: parsedDetails.included,
    requirements: parsedDetails.requirements,
    refundPolicy: parsedDetails.refundPolicy,
  });

  const guildConfig = await client.guildConfigService.getConfig(interaction.guild.id);
  const targetChannelId = guildConfig?.shopChannels[slug] ?? updated.channelId;

  if (targetChannelId && (updated.messageId || guildConfig?.shopChannels[slug])) {
    const res = await syncShopProductCard(interaction.guild, client, updated, targetChannelId);
    await interaction.editReply({
      content: `Updated product \`${slug}\` and **${res.action}** card in <#${res.channelId}>.`,
    });
  } else {
    await interaction.editReply({
      content: `Saved product \`${slug}\`. Run \`/shop post slug:${slug}\` to publish it.`,
    });
  }
}

export const shopCommand: BotCommand = {
  category: 'shop',
  cooldownSeconds: 2,
  data: new SlashCommandBuilder()
    .setName('shop')
    .setDescription('Manage #SHOP product cards, prices, stock status, GIFs/videos, and Buy buttons.')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addSubcommand((sub) =>
      sub
        .setName('init-defaults')
        .setDescription('Create & publish starter showcase cards into your mapped #SHOP channels.'),
    )
    .addSubcommand((sub) =>
      sub
        .setName('create')
        .setDescription('Create or update a shop product and publish its showcase card.')
        .addStringOption((opt) =>
          opt
            .setName('slug')
            .setDescription('Product ID / slot slug (e.g. external-max, internal-max, vip-pack)')
            .setRequired(true)
            .setMaxLength(50),
        )
        .addStringOption((opt) =>
          opt.setName('title').setDescription('Product display title').setRequired(true).setMaxLength(120),
        )
        .addStringOption((opt) =>
          opt
            .setName('plans')
            .setDescription('Plans separated by ";" e.g. "7 Days | $12 ; 30 Days | $25"')
            .setRequired(true)
            .setMaxLength(600),
        )
        .addChannelOption((opt) =>
          opt
            .setName('channel')
            .setDescription('Channel to post in (auto-uses mapped slot channel if matching slug)')
            .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement),
        )
        .addStringOption((opt) =>
          opt.setName('category').setDescription('Top badge category (e.g. EXTERNAL PANEL)').setMaxLength(40),
        )
        .addStringOption((opt) =>
          opt.setName('license').setDescription('License label (e.g. Hardware-Locked Key)').setMaxLength(60),
        )
        .addStringOption((opt) =>
          opt.setName('delivery').setDescription('Delivery speed (e.g. Within 30 mins)').setMaxLength(80),
        )
        .addStringOption((opt) =>
          opt
            .setName('status')
            .setDescription('Availability status')
            .addChoices(...PRODUCT_STATUS_CHOICES),
        )
        .addStringOption((opt) =>
          opt.setName('promo').setDescription('Optional promo banner line').setMaxLength(120),
        )
        .addStringOption((opt) =>
          opt
            .setName('features')
            .setDescription('Key features separated by ";" e.g. "Stream-proof ; High FPS"')
            .setMaxLength(800),
        )
        .addStringOption((opt) =>
          opt.setName('included').setDescription('What is included with purchase').setMaxLength(350),
        )
        .addStringOption((opt) =>
          opt.setName('requirements').setDescription('OS / runtime requirements').setMaxLength(350),
        )
        .addStringOption((opt) =>
          opt.setName('refund_policy').setDescription('Refund policy summary').setMaxLength(350),
        )
        .addAttachmentOption((opt) =>
          opt.setName('thumbnail_file').setDescription('Upload product thumbnail image/GIF'),
        )
        .addStringOption((opt) =>
          opt.setName('thumbnail_url').setDescription('Or pass https:// thumbnail URL'),
        )
        .addAttachmentOption((opt) =>
          opt.setName('banner_file').setDescription('Upload product showcase GIF, video, or image banner'),
        )
        .addStringOption((opt) =>
          opt.setName('banner_url').setDescription('Or pass https:// banner GIF/video/image URL'),
        )
        .addStringOption((opt) =>
          opt
            .setName('accent')
            .setDescription('Accent stripe color theme')
            .addChoices(...ACCENT_CHOICES),
        )
        .addStringOption((opt) =>
          opt
            .setName('mode')
            .setDescription('Distribution mode: Paid ticket checkout or Free instant Get Product')
            .addChoices(
              { name: '💳 Paid (Buy Now / Ticket)', value: 'paid' },
              { name: '🎁 Free (Instant Get Product)', value: 'free' },
            ),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('post')
        .setDescription('Post, refresh, or upload new GIF/video/image media for a product card.')
        .addStringOption((opt) =>
          opt.setName('slug').setDescription('Product slug').setRequired(true).setAutocomplete(true),
        )
        .addChannelOption((opt) =>
          opt
            .setName('channel')
            .setDescription('Optional channel override')
            .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement),
        )
        .addStringOption((opt) =>
          opt.setName('title').setDescription('Updated title').setMaxLength(120),
        )
        .addStringOption((opt) =>
          opt.setName('promo').setDescription('Promo text (type "clear" to remove)').setMaxLength(120),
        )
        .addAttachmentOption((opt) =>
          opt.setName('thumbnail_file').setDescription('Upload top-right thumbnail image/GIF'),
        )
        .addStringOption((opt) =>
          opt.setName('thumbnail_url').setDescription('Or thumbnail URL (type "clear" to remove)'),
        )
        .addAttachmentOption((opt) =>
          opt.setName('banner_file').setDescription('Upload GIF, video, or image banner'),
        )
        .addStringOption((opt) =>
          opt.setName('banner_url').setDescription('Or banner URL (type "clear" to remove)'),
        )
        .addStringOption((opt) =>
          opt
            .setName('accent')
            .setDescription('Accent stripe color theme')
            .addChoices(...ACCENT_CHOICES),
        )
        .addStringOption((opt) =>
          opt.setName('footer').setDescription('Footer signature text').setMaxLength(80),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('edit')
        .setDescription('Open a popup modal to edit product plans, features, delivery, and specs.')
        .addStringOption((opt) =>
          opt.setName('slug').setDescription('Product slug to edit').setRequired(true).setAutocomplete(true),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('status')
        .setDescription('Change a product stock status (Available / Updating / Out of Stock) live.')
        .addStringOption((opt) =>
          opt.setName('slug').setDescription('Product slug').setRequired(true).setAutocomplete(true),
        )
        .addStringOption((opt) =>
          opt
            .setName('status')
            .setDescription('New status')
            .setRequired(true)
            .addChoices(...PRODUCT_STATUS_CHOICES),
        )
        .addStringOption((opt) =>
          opt.setName('promo').setDescription('Optional updated promo notice (or "clear")').setMaxLength(120),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('delete')
        .setDescription('Delete a product from the database and remove its Discord card.')
        .addStringOption((opt) =>
          opt.setName('slug').setDescription('Product slug to delete').setRequired(true).setAutocomplete(true),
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
      false,
    );
    await interaction.respond(choices);
  },

  async execute(interaction, client) {
    const subcommand = interaction.options.getSubcommand(true);

    if (subcommand === 'edit') {
      const ctx = await ensureAdminCommand(interaction, client, {
        requireDb: true,
        deferEphemeral: false,
      });
      if (!ctx || !client.productService) {
        return;
      }

      const slug = toSlug(interaction.options.getString('slug', true));
      const existing = slug ? await client.productService.getProduct(ctx.guild.id, slug) : null;
      if (!existing) {
        await interaction.reply({
          content: `Product \`${slug || 'unknown'}\` not found. Run \`/shop init-defaults\` or \`/shop create\` first.`,
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      const modal = buildTextModal({
        customId: `shop:edit:modal:${existing.slug}`,
        title: truncateText(`Edit Product: ${existing.slug}`, 45),
        fields: [
          {
            customId: 'shop_title',
            label: 'Product Title',
            style: 'short',
            value: existing.title.slice(0, 120),
            required: true,
            maxLength: 120,
          },
          {
            customId: 'shop_plans',
            label: 'Plans (one per line: Label | Price)',
            style: 'paragraph',
            value: (formatPlansText(existing.plansJson) || '30 Days Access | $25').slice(0, 1000),
            required: true,
            maxLength: 1000,
          },
          {
            customId: 'shop_features',
            label: 'Key Features (one per line)',
            style: 'paragraph',
            value: (formatFeaturesText(existing.featuresJson) || 'Feature 1\nFeature 2').slice(0, 1500),
            required: false,
            maxLength: 1500,
          },
          {
            customId: 'shop_delivery',
            label: 'Delivery Time / Method',
            style: 'short',
            value: existing.delivery.slice(0, 80),
            required: true,
            maxLength: 80,
          },
          {
            customId: 'shop_details',
            label: 'Specs (Included: / Requirements: / Policy:)',
            style: 'paragraph',
            value: formatShopDetailsForModal(existing).slice(0, 1100),
            required: false,
            maxLength: 1100,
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
    if (!ctx || !client.guildConfigService || !client.productService || !client.panelService) {
      return;
    }

    const guildConfig = await client.guildConfigService.getConfig(ctx.guild.id);

    if (subcommand === 'init-defaults') {
      const seeded = await client.productService.seedDefaultProducts(ctx.guild.id);
      const posted: string[] = [];
      const skipped: string[] = [];

      for (const product of seeded) {
        const targetChannelId = guildConfig?.shopChannels[product.slug] ?? product.channelId;
        if (!targetChannelId) {
          skipped.push(product.slug);
          continue;
        }
        const res = await syncShopProductCard(ctx.guild, client, product, targetChannelId);
        posted.push(`\`${product.slug}\` -> <#${res.channelId}> (${res.action})`);
      }

      const summary = [
        `Initialized ${seeded.length} default shop product(s).`,
        posted.length > 0 ? `Posted/synced:\n${posted.map((l) => `• ${l}`).join('\n')}` : null,
        skipped.length > 0
          ? `Unmapped shop channels (${skipped.join(', ')}): run \`/setup auto-detect\` or \`/shop post\`.`
          : null,
      ]
        .filter(Boolean)
        .join('\n\n');

      await interaction.editReply({ content: summary });
      return;
    }

    const slug = toSlug(interaction.options.getString('slug', true));
    if (!slug) {
      await interaction.editReply({ content: 'Product slug must contain alphanumeric characters.' });
      return;
    }

    if (subcommand === 'create') {
      const existing = await client.productService.getProduct(ctx.guild.id, slug);
      const title = interaction.options.getString('title', true).trim();
      const plansRaw = interaction.options.getString('plans', true);
      const plans = parsePlansText(plansRaw);
      if (plans.length === 0) {
        await interaction.editReply({
          content: 'Provide at least one plan in `Label | Price` format (separated by `;`).',
        });
        return;
      }

      const featuresRaw = interaction.options.getString('features');
      const features = featuresRaw ? parseFeaturesText(featuresRaw) : existing?.featuresJson;
      const accentTheme = interaction.options.getString('accent') as AccentTheme | null;

      const thumb = await resolveMediaSource({
        fileAttachment: interaction.options.getAttachment('thumbnail_file'),
        rawUrl: interaction.options.getString('thumbnail_url'),
        previousUrl: existing?.thumbnailUrl,
        filePrefix: `${ctx.guild.id}-shop-${slug}-thumb`,
        persist: { guildId: ctx.guild.id, slot: `shop-${slug}-thumb` },
      });
      if (!thumb.ok) {
        await interaction.editReply({ content: `Invalid thumbnail media: ${thumb.error}` });
        return;
      }

      const banner = await resolveMediaSource({
        fileAttachment: interaction.options.getAttachment('banner_file'),
        rawUrl: interaction.options.getString('banner_url'),
        previousUrl: existing?.bannerUrl,
        filePrefix: `${ctx.guild.id}-shop-${slug}-banner`,
        persist: { guildId: ctx.guild.id, slot: `shop-${slug}-banner` },
      });
      if (!banner.ok) {
        await interaction.editReply({ content: `Invalid banner media: ${banner.error}` });
        return;
      }

      const overrideChannel = interaction.options.getChannel('channel');
      const targetChannelId =
        overrideChannel?.id ?? guildConfig?.shopChannels[slug] ?? existing?.channelId;

      const modeRaw = interaction.options.getString('mode');
      const product = await client.productService.upsertProduct(ctx.guild.id, {
        slug,
        title,
        plans,
        features,
        category: interaction.options.getString('category')?.trim() ?? existing?.category,
        license: interaction.options.getString('license')?.trim() ?? existing?.license,
        delivery: interaction.options.getString('delivery')?.trim() ?? existing?.delivery,
        status: (interaction.options.getString('status') as ProductStatus | null) ?? undefined,
        ...(modeRaw ? { distributionMode: normalizeDistributionMode(modeRaw) } : {}),
        promoText: interaction.options.getString('promo')?.trim() ?? existing?.promoText ?? null,
        included: interaction.options.getString('included')?.trim() ?? existing?.included ?? null,
        requirements:
          interaction.options.getString('requirements')?.trim() ?? existing?.requirements ?? null,
        refundPolicy:
          interaction.options.getString('refund_policy')?.trim() ?? existing?.refundPolicy ?? null,
        thumbnailUrl: thumb.url,
        bannerUrl: banner.url,
        accentColor: accentTheme ? ACCENT_COLOR_MAP[accentTheme] : existing?.accentColor,
      });

      if (targetChannelId) {
        const res = await syncShopProductCard(
          ctx.guild,
          client,
          product,
          targetChannelId,
          thumb.mediaChanged || banner.mediaChanged,
        );
        await interaction.editReply({
          content: `Saved product \`${slug}\` and **${res.action}** showcase card in <#${res.channelId}>.`,
        });
      } else {
        await interaction.editReply({
          content: `Saved product \`${slug}\` to database. Run \`/shop post slug:${slug} channel:#...\` to publish it.`,
        });
      }
      return;
    }

    if (subcommand === 'post') {
      const existing = await client.productService.getProduct(ctx.guild.id, slug);
      if (!existing) {
        await interaction.editReply({
          content: `Product \`${slug}\` was not found. Run \`/shop init-defaults\` or \`/shop create\` first.`,
        });
        return;
      }

      const overrideChannel = interaction.options.getChannel('channel');
      const targetChannelId =
        overrideChannel?.id ?? guildConfig?.shopChannels[slug] ?? existing.channelId;

      if (!targetChannelId) {
        await interaction.editReply({
          content: `No target channel mapped for \`${slug}\`. Pass \`channel\` or map \`shop:${slug}\` via \`/setup channel\`.`,
        });
        return;
      }

      const thumb = await resolveMediaSource({
        fileAttachment: interaction.options.getAttachment('thumbnail_file'),
        rawUrl: interaction.options.getString('thumbnail_url'),
        previousUrl: existing.thumbnailUrl,
        filePrefix: `${ctx.guild.id}-shop-${slug}-thumb`,
        persist: { guildId: ctx.guild.id, slot: `shop-${slug}-thumb` },
      });
      if (!thumb.ok) {
        await interaction.editReply({ content: `Invalid thumbnail media: ${thumb.error}` });
        return;
      }

      const banner = await resolveMediaSource({
        fileAttachment: interaction.options.getAttachment('banner_file'),
        rawUrl: interaction.options.getString('banner_url'),
        previousUrl: existing.bannerUrl,
        filePrefix: `${ctx.guild.id}-shop-${slug}-banner`,
        persist: { guildId: ctx.guild.id, slot: `shop-${slug}-banner` },
      });
      if (!banner.ok) {
        await interaction.editReply({ content: `Invalid banner media: ${banner.error}` });
        return;
      }

      const promoRaw = interaction.options.getString('promo');
      const nextPromo =
        promoRaw === null
          ? existing.promoText
          : promoRaw.trim().toLowerCase() === 'clear' || promoRaw.trim() === ''
            ? null
            : promoRaw.trim();

      const accentTheme = interaction.options.getString('accent') as AccentTheme | null;

      const updated = await client.productService.upsertProduct(ctx.guild.id, {
        slug,
        title: interaction.options.getString('title')?.trim() || existing.title,
        promoText: nextPromo,
        thumbnailUrl: thumb.url,
        bannerUrl: banner.url,
        accentColor: accentTheme ? ACCENT_COLOR_MAP[accentTheme] : existing.accentColor,
        footerText: interaction.options.getString('footer')?.trim() || existing.footerText,
      });

      const res = await syncShopProductCard(
        ctx.guild,
        client,
        updated,
        targetChannelId,
        thumb.mediaChanged || banner.mediaChanged,
      );
      await interaction.editReply({
        content: `Product \`${slug}\` **${res.action}** in <#${res.channelId}>.`,
      });
      return;
    }

    if (subcommand === 'status') {
      const existing = await client.productService.getProduct(ctx.guild.id, slug);
      if (!existing) {
        await interaction.editReply({ content: `Product \`${slug}\` was not found.` });
        return;
      }

      const nextStatus = interaction.options.getString('status', true) as ProductStatus;
      const promoRaw = interaction.options.getString('promo');
      const nextPromo =
        promoRaw === null
          ? undefined
          : promoRaw.trim().toLowerCase() === 'clear' || promoRaw.trim() === ''
            ? null
            : promoRaw.trim();

      const updated = await client.productService.setStatus(ctx.guild.id, slug, nextStatus, nextPromo);
      const targetChannelId = guildConfig?.shopChannels[slug] ?? updated.channelId;

      if (targetChannelId && (updated.messageId || guildConfig?.shopChannels[slug])) {
        const res = await syncShopProductCard(ctx.guild, client, updated, targetChannelId);
        await interaction.editReply({
          content: `Set \`${slug}\` status to **${nextStatus.toUpperCase()}** and **${res.action}** <#${res.channelId}>.`,
        });
      } else {
        await interaction.editReply({
          content: `Updated \`${slug}\` status to **${nextStatus.toUpperCase()}**.`,
        });
      }
      return;
    }

    if (subcommand === 'delete') {
      const removed = await client.productService.deleteProduct(ctx.guild.id, slug);
      if (!removed) {
        await interaction.editReply({ content: `Product \`${slug}\` was not found.` });
        return;
      }

      await deletePersistentMediaFile(removed.thumbnailUrl);
      await deletePersistentMediaFile(removed.bannerUrl);
      await client.panelService.deletePanel(ctx.guild.id, `shop:${slug}`);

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
          // Ignore missing Discord message/channel.
        }
      }

      await interaction.editReply({
        content: messageDeleted
          ? `Deleted product \`${slug}\` and removed its Discord card.`
          : `Deleted product \`${slug}\` from the database.`,
      });
    }
  },
};
