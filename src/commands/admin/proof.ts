import { PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';
import { postPaymentProofMessage } from '../../services/orderWorkflow.js';
import type { BotCommand } from '../../types/bot.js';
import { ensureAdminCommand } from '../../utils/adminGuard.js';
import { resolveMediaSource } from '../../utils/mediaHelper.js';
import { toSlug } from '../../utils/validation.js';

export const proofCommand: BotCommand = {
  category: 'clients',
  cooldownSeconds: 2,
  data: new SlashCommandBuilder()
    .setName('proof')
    .setDescription('Publish styled verified payment proof cards into #PAYMENT-PROOF.')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addSubcommand((sub) =>
      sub
        .setName('post')
        .setDescription('Post a payment proof card (supports uploaded screenshot/GIF/video or URL).')
        .addStringOption((opt) =>
          opt
            .setName('product')
            .setDescription('Product purchased')
            .setRequired(true)
            .setAutocomplete(true),
        )
        .addStringOption((opt) =>
          opt.setName('plan').setDescription('Plan / duration label (e.g. 30 Days)').setRequired(true).setMaxLength(100),
        )
        .addStringOption((opt) =>
          opt.setName('amount').setDescription('Amount paid (e.g. $25)').setRequired(true).setMaxLength(60),
        )
        .addUserOption((opt) =>
          opt.setName('buyer').setDescription('Optional customer Discord user'),
        )
        .addStringOption((opt) =>
          opt.setName('payment_method').setDescription('Payment method (e.g. UPI / PayPal / Binance)').setMaxLength(80),
        )
        .addAttachmentOption((opt) =>
          opt.setName('proof_file').setDescription('Upload receipt screenshot, GIF, or video'),
        )
        .addStringOption((opt) =>
          opt.setName('proof_url').setDescription('Or pass an https:// proof image/GIF/video URL'),
        )
        .addStringOption((opt) =>
          opt.setName('notes').setDescription('Optional verification note').setMaxLength(500),
        )
        .addBooleanOption((opt) =>
          opt.setName('anonymous').setDescription('Hide buyer @mention as Anonymous Verified Customer'),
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
    const ctx = await ensureAdminCommand(interaction, client, {
      requireDb: true,
      deferEphemeral: true,
    });
    if (!ctx) {
      return;
    }

    const rawProduct = interaction.options.getString('product', true);
    const productSlug = toSlug(rawProduct) || 'general';
    const planLabel = interaction.options.getString('plan', true).trim();
    const amountText = interaction.options.getString('amount', true).trim();
    const buyer = interaction.options.getUser('buyer');
    const paymentMethod = interaction.options.getString('payment_method')?.trim() ?? null;
    const notes = interaction.options.getString('notes')?.trim() ?? null;
    const anonymous = interaction.options.getBoolean('anonymous') ?? false;

    const media = await resolveMediaSource({
      fileAttachment: interaction.options.getAttachment('proof_file'),
      rawUrl: interaction.options.getString('proof_url'),
      filePrefix: `proof-${Date.now()}`,
    });
    if (!media.ok) {
      await interaction.editReply({ content: `Invalid proof media: ${media.error}` });
      return;
    }

    const product = client.productService
      ? await client.productService.getProduct(ctx.guild.id, productSlug)
      : null;

    const res = await postPaymentProofMessage({
      guild: ctx.guild,
      client,
      buyerUserId: buyer?.id ?? null,
      productTitle: product?.title ?? (productSlug === 'general' ? 'INDRA Order' : productSlug.toUpperCase()),
      productSlug,
      planLabel,
      amountText,
      paymentMethod,
      proofUrl: media.url,
      files: media.file ? [media.file] : undefined,
      notes,
      anonymous,
      verifiedByTag: interaction.user.tag,
    });

    await interaction.editReply({
      content: res.ok
        ? `Posted payment proof card in <#${res.channelId}>.`
        : res.reason,
    });
  },
};
