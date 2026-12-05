import {
  MessageFlags,
  SlashCommandBuilder,
  type ButtonInteraction,
  type Guild,
  type GuildTextBasedChannel,
  type Interaction,
  type ModalSubmitInteraction,
  type StringSelectMenuInteraction,
} from 'discord.js';
import {
  formatTicketNumber,
  getTicketCategoryMeta,
} from '../../services/ticketService.js';
import { deliverProductToMember } from '../../services/deliveryService.js';
import { grantClientOrderAndProof } from '../../services/orderWorkflow.js';
import {
  claimPrivateTicket,
  closePrivateTicket,
  collectChannelTranscript,
  openPrivateTicket,
  reopenPrivateTicket,
} from '../../services/ticketWorkflow.js';
import { buildOrderCompletedNoticeCard } from '../../utils/phase4Cards.js';
import type { BotClient, BotCommand } from '../../types/bot.js';
import { ensureAdminCommand } from '../../utils/adminGuard.js';
import { buildComponentsV2Message, INDRA_COLORS } from '../../utils/cardBuilder.js';
import {
  ACCENT_CHOICES,
  ACCENT_COLOR_MAP,
  type AccentTheme,
} from '../../utils/landingCards.js';
import { buildPanelSyncAttachments, resolveMediaSource } from '../../utils/mediaHelper.js';
import { buildTextModal } from '../../utils/modalBuilder.js';
import { dismissPendingPickerInteraction } from '../../utils/ephemeralCleanup.js';
import { checkInteractionAdminAccess } from '../../utils/permissions.js';
import {
  buildTicketPanelCard,
  DEFAULT_TICKET_PANEL_CONFIG,
  type TicketPanelConfig,
} from '../../utils/ticketCards.js';
import { toSlug, truncateText } from '../../utils/validation.js';

export const TICKET_PANEL_KEY = 'ticket-panel';

export async function loadTicketPanelConfig(
  client: BotClient,
  guildId: string,
): Promise<TicketPanelConfig> {
  if (!client.panelService) {
    return { ...DEFAULT_TICKET_PANEL_CONFIG };
  }
  const guildConfig = await client.guildConfigService?.getConfig(guildId);
  const panel = await client.panelService.getPanel(guildId, TICKET_PANEL_KEY);
  const raw = panel?.payloadJson as Partial<TicketPanelConfig> | undefined;
  return {
    title:
      typeof raw?.title === 'string' && raw.title.trim()
        ? raw.title
        : DEFAULT_TICKET_PANEL_CONFIG.title,
    eyebrow: typeof raw?.eyebrow === 'string' ? raw.eyebrow : null,
    description:
      typeof raw?.description === 'string' && raw.description.trim()
        ? raw.description
        : DEFAULT_TICKET_PANEL_CONFIG.description,
    footerText:
      typeof raw?.footerText === 'string' && raw.footerText.trim()
        ? raw.footerText
        : DEFAULT_TICKET_PANEL_CONFIG.footerText,
    selectPlaceholder: typeof raw?.selectPlaceholder === 'string' ? raw.selectPlaceholder : null,
    showCategorySelect:
      typeof raw?.showCategorySelect === 'boolean' ? raw.showCategorySelect : true,
    showQuickButtons: typeof raw?.showQuickButtons === 'boolean' ? raw.showQuickButtons : true,
    thumbnailUrl: raw?.thumbnailUrl ?? DEFAULT_TICKET_PANEL_CONFIG.thumbnailUrl,
    bannerUrl: raw?.bannerUrl ?? DEFAULT_TICKET_PANEL_CONFIG.bannerUrl,
    accentColor:
      typeof raw?.accentColor === 'number'
        ? raw.accentColor
        : guildConfig?.globalAccentColor ?? DEFAULT_TICKET_PANEL_CONFIG.accentColor,
  };
}

async function syncTicketPanel(
  guild: Guild,
  client: BotClient,
  channelId: string,
  staffRoleIds: readonly string[],
  config: TicketPanelConfig,
  mediaChanged = false,
) {
  const payload = buildTicketPanelCard(config, staffRoleIds);
  const attachments = buildPanelSyncAttachments(
    [config.thumbnailUrl, config.bannerUrl],
    mediaChanged,
  );
  return client.panelService!.syncDiscordPanel({
    guild,
    panelKey: TICKET_PANEL_KEY,
    channelId,
    payload: attachments.files ? { ...payload, files: attachments.files } : payload,
    fallbackFiles: attachments.fallbackFiles,
    clearAttachments: attachments.clearAttachments,
    metadata: config as unknown as Record<string, unknown>,
  });
}

async function isTicketStaffInteraction(
  interaction: Interaction,
  client: BotClient,
): Promise<boolean> {
  const guildId = interaction.guildId ?? interaction.guild?.id;
  if (!interaction.inGuild() || !guildId) {
    return false;
  }
  const guildConfig = client.guildConfigService
    ? await client.guildConfigService.getConfig(guildId)
    : null;
  const check = checkInteractionAdminAccess(
    interaction,
    guildConfig?.staffRoleIds ?? [],
    client.env?.BOT_OWNER_IDS ?? [],
  );
  return check.allowed;
}

function buildCreateTicketModal(category: string) {
  const meta = getTicketCategoryMeta(category);
  return buildTextModal({
    customId: `ticket:create:modal:${meta.id}`,
    title: truncateText(`${meta.emoji} Open ${meta.label}`, 45),
    fields: [
      {
        customId: 'ticket_subject',
        label: 'Subject / Product',
        style: 'short',
        placeholder: 'e.g. External Max setup help or Order request',
        required: true,
        maxLength: 120,
      },
      {
        customId: 'ticket_details',
        label: 'Describe How Staff Can Help',
        style: 'paragraph',
        placeholder: 'Share all relevant details, order/payment preference, or error messages...',
        required: true,
        maxLength: 900,
      },
    ],
  });
}

/**
 * Handle category dropdown selections on the #TICKET support panel.
 */
export async function handleTicketSelectMenu(
  interaction: StringSelectMenuInteraction,
): Promise<void> {
  if (interaction.customId !== 'ticket:panel:select') {
    return;
  }
  const category = interaction.values[0] ?? 'support';
  await interaction.showModal(buildCreateTicketModal(category));
}

/**
 * Handle buttons on #TICKET panel (`ticket:open:*`) and inside ticket channels (`claim`, `close`, `reopen`, `delete`, `transcript`).
 */
export async function handleTicketButton(
  interaction: ButtonInteraction,
  client: BotClient,
): Promise<void> {
  if (interaction.customId.startsWith('ticket:open:')) {
    const category = interaction.customId.slice('ticket:open:'.length);
    await interaction.showModal(buildCreateTicketModal(category));
    return;
  }

  if (!interaction.inGuild() || !interaction.guild || !client.ticketService) {
    await interaction.reply({
      content: 'Ticket system is currently unavailable.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const parts = interaction.customId.split(':');
  const action = parts[1];
  const ticketId = Number.parseInt(parts[2] ?? '', 10);
  if (!action || !Number.isFinite(ticketId)) {
    return;
  }

  if (action === 'close') {
    const closeModal = buildTextModal({
      customId: `ticket:close:modal:${ticketId}`,
      title: 'Close Support Ticket',
      fields: [
        {
          customId: 'close_reason',
          label: 'Close Reason (Optional)',
          style: 'short',
          placeholder: 'e.g. Issue resolved / Order delivered',
          required: false,
          maxLength: 250,
        },
      ],
    });
    await interaction.showModal(closeModal);
    return;
  }

  if (action === 'complete') {
    const isStaff = await isTicketStaffInteraction(interaction, client);
    if (!isStaff) {
      await interaction.reply({
        content: 'Only Staff/Admins can complete orders inside tickets.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const ticket = await client.ticketService.getTicketById(interaction.guild.id, ticketId);
    if (!ticket) {
      await interaction.reply({
        content: 'This ticket record no longer exists.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const completeModal = buildTextModal({
      customId: `ticket:complete:modal:${ticket.id}`,
      title: `Complete Order — Ticket #${formatTicketNumber(ticket.ticketNumber)}`,
      fields: [
        {
          customId: 'complete_product',
          label: 'Product Slug',
          style: 'short',
          value: (ticket.productSlug ?? 'external-max').slice(0, 50),
          required: true,
          maxLength: 50,
        },
        {
          customId: 'complete_plan',
          label: 'Plan / Tier Label',
          style: 'short',
          value: (ticket.planLabel ?? '30 Days Access').slice(0, 100),
          required: true,
          maxLength: 100,
        },
        {
          customId: 'complete_amount',
          label: 'Amount Received (Optional)',
          style: 'short',
          placeholder: 'e.g. $25 or ₹1,500',
          required: false,
          maxLength: 50,
        },
        {
          customId: 'complete_duration',
          label: 'License Duration (7d / 30d / 1y / lifetime)',
          style: 'short',
          value: '30d',
          required: true,
          maxLength: 30,
        },
        {
          customId: 'complete_proof',
          label: 'Post to #PAYMENT-PROOF? (yes / anon / no)',
          style: 'short',
          value: 'yes',
          required: true,
          maxLength: 10,
        },
      ],
    });

    await interaction.showModal(completeModal);
    return;
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const ticket = await client.ticketService.getTicketById(interaction.guild.id, ticketId);
  if (!ticket) {
    await interaction.editReply({ content: 'This ticket record no longer exists.' });
    return;
  }

  const channel = interaction.channel as GuildTextBasedChannel | null;
  if (!channel || !channel.isTextBased()) {
    await interaction.editReply({ content: 'This action must be run inside the ticket channel.' });
    return;
  }

  const isStaff = await isTicketStaffInteraction(interaction, client);

  if (action === 'claim') {
    if (!isStaff) {
      await interaction.editReply({ content: 'Only Staff/Admins can claim tickets.' });
      return;
    }
    if (ticket.status === 'closed') {
      await interaction.editReply({ content: 'Cannot claim a closed ticket. Reopen it first.' });
      return;
    }
    if (ticket.claimedBy) {
      await interaction.editReply({
        content: `Ticket #${formatTicketNumber(ticket.ticketNumber)} is already claimed by <@${ticket.claimedBy}>.`,
      });
      return;
    }

    await claimPrivateTicket({
      guild: interaction.guild,
      client,
      channel,
      ticket,
      staffUserId: interaction.user.id,
    });
    await channel.send({
      content: `🙋 <@${interaction.user.id}> claimed this ticket and will assist you shortly.`,
      allowedMentions: { users: [interaction.user.id] },
    });
    await interaction.editReply({
      content: `Claimed Ticket #${formatTicketNumber(ticket.ticketNumber)}.`,
    });
    return;
  }

  if (action === 'reopen') {
    if (!isStaff) {
      await interaction.editReply({ content: 'Only Staff/Admins can reopen closed tickets.' });
      return;
    }
    if (ticket.status !== 'closed') {
      await interaction.editReply({ content: 'This ticket is already open.' });
      return;
    }
    await reopenPrivateTicket({
      guild: interaction.guild,
      client,
      channel,
      ticket,
      reopenedByTag: interaction.user.tag,
    });
    await interaction.editReply({
      content: `Reopened Ticket #${formatTicketNumber(ticket.ticketNumber)}.`,
    });
    return;
  }

  if (action === 'transcript') {
    if (!isStaff && ticket.userId !== interaction.user.id) {
      await interaction.editReply({ content: 'Only the ticket owner or Staff can export transcripts.' });
      return;
    }
    const collected = await collectChannelTranscript(
      channel,
      interaction.guild,
      ticket,
    );
    await interaction.editReply({
      content: `Generated transcript for **Ticket #${formatTicketNumber(ticket.ticketNumber)}** (${collected.messageCount} messages):`,
      files: [
        {
          attachment: Buffer.from(collected.transcriptText, 'utf8'),
          name: collected.fileName,
        },
      ],
    });
    return;
  }

  if (action === 'delete') {
    if (!isStaff) {
      await interaction.editReply({ content: 'Only Staff/Admins can permanently delete ticket channels.' });
      return;
    }
    if (client.giveawayService) {
      const { releaseGiveawayClaimAndRefreshCard } = await import('../../services/giveawayWorkflow.js');
      await releaseGiveawayClaimAndRefreshCard(client, interaction.guild, ticket.id).catch(() => undefined);
    }
    await client.ticketService.deleteTicketRecord(interaction.guild.id, ticket.id);
    await interaction.editReply({
      content: `Deleting Ticket #${formatTicketNumber(ticket.ticketNumber)} channel...`,
    });
    if ('delete' in channel && typeof channel.delete === 'function') {
      await channel.delete(`Ticket #${formatTicketNumber(ticket.ticketNumber)} deleted by ${interaction.user.tag}`);
    }
  }
}

/**
 * Handle modal submissions for creating tickets, shop checkouts, shop questions, and closing tickets.
 */
export async function handleTicketModal(
  interaction: ModalSubmitInteraction,
  client: BotClient,
): Promise<void> {
  if (!interaction.customId.startsWith('ticket:')) {
    return;
  }
  if (!interaction.inGuild() || !interaction.guild) {
    await interaction.reply({
      content: 'This form can only be used inside a server.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  // 1. General Ticket Creation from #TICKET panel
  if (interaction.customId.startsWith('ticket:create:modal:')) {
    const category = interaction.customId.slice('ticket:create:modal:'.length) || 'support';
    const subject = interaction.fields.getTextInputValue('ticket_subject').trim();
    const details = interaction.fields.getTextInputValue('ticket_details').trim();

    const outcome = await openPrivateTicket({
      guild: interaction.guild,
      client,
      user: interaction.user,
      category,
      notes: `Subject: ${subject}\n${details}`,
    });

    await interaction.editReply({
      content: outcome.ok
        ? `Ticket **#${formatTicketNumber(outcome.ticket.ticketNumber)}** created: <#${outcome.channelId}>`
        : outcome.reason,
    });
    return;
  }

  // 2. Shop Checkout Modal -> Auto-creates Purchase Ticket
  if (interaction.customId.startsWith('ticket:order:modal:')) {
    const tail = interaction.customId.slice('ticket:order:modal:'.length);
    const lastColon = tail.lastIndexOf(':');
    const slug = lastColon >= 0 ? tail.slice(0, lastColon) : tail;
    const planIdx = Number.parseInt(lastColon >= 0 ? tail.slice(lastColon + 1) : '0', 10);

    const product = client.productService
      ? await client.productService.getProduct(interaction.guild.id, slug)
      : null;

    const chosenPlan =
      product && Number.isFinite(planIdx) ? product.plansJson[planIdx] : undefined;
    const planLabel = chosenPlan
      ? `${chosenPlan.label} — ${chosenPlan.price}`
      : 'Standard / Direct Quote';

    const paymentMethod = interaction.fields.getTextInputValue('order_payment').trim();
    const notes = interaction.fields.getTextInputValue('order_notes').trim() || null;

    const outcome = await openPrivateTicket({
      guild: interaction.guild,
      client,
      user: interaction.user,
      category: 'purchase',
      productSlug: product?.slug ?? slug,
      planLabel,
      paymentMethod,
      notes,
    });

    await interaction.editReply({
      content: outcome.ok
        ? `Order Ticket **#${formatTicketNumber(outcome.ticket.ticketNumber)}** opened: <#${outcome.channelId}>`
        : outcome.reason,
    });
    if (interaction.user?.id) {
      await dismissPendingPickerInteraction(`shop:${interaction.user.id}`);
    }
    return;
  }

  // 3. Shop Question Modal -> Product-linked Support Ticket
  if (interaction.customId.startsWith('ticket:ask:modal:')) {
    const slug = interaction.customId.slice('ticket:ask:modal:'.length);
    const subject = interaction.fields.getTextInputValue('ask_subject').trim();
    const details = interaction.fields.getTextInputValue('ask_details').trim();

    const outcome = await openPrivateTicket({
      guild: interaction.guild,
      client,
      user: interaction.user,
      category: 'support',
      productSlug: slug,
      notes: `Topic: ${subject}\n${details}`,
    });

    await interaction.editReply({
      content: outcome.ok
        ? `Support Ticket **#${formatTicketNumber(outcome.ticket.ticketNumber)}** created: <#${outcome.channelId}>`
        : outcome.reason,
    });
    return;
  }

  // 4. Close Ticket Modal
  if (interaction.customId.startsWith('ticket:close:modal:')) {
    if (!client.ticketService) {
      await interaction.editReply({ content: 'Ticket service unavailable.' });
      return;
    }
    const ticketId = Number.parseInt(
      interaction.customId.slice('ticket:close:modal:'.length),
      10,
    );
    const ticket = Number.isFinite(ticketId)
      ? await client.ticketService.getTicketById(interaction.guild.id, ticketId)
      : null;
    if (!ticket) {
      await interaction.editReply({ content: 'Ticket record not found.' });
      return;
    }

    const isStaff = await isTicketStaffInteraction(interaction, client);
    if (!isStaff && ticket.userId !== interaction.user.id) {
      await interaction.editReply({ content: 'Only the ticket owner or Staff can close this ticket.' });
      return;
    }
    if (ticket.status === 'closed') {
      await interaction.editReply({ content: 'This ticket is already closed.' });
      return;
    }

    const channel = interaction.channel as GuildTextBasedChannel | null;
    if (!channel || !channel.isTextBased()) {
      await interaction.editReply({ content: 'Must close inside the ticket channel.' });
      return;
    }

    const closeReason = interaction.fields.getTextInputValue('close_reason').trim() || undefined;
    const closed = await closePrivateTicket({
      guild: interaction.guild,
      client,
      channel,
      ticket,
      closedByTag: interaction.user.tag,
      closeReason,
    });

    await interaction.editReply({
      content: closed.archivedChannelId
        ? `Ticket #${formatTicketNumber(ticket.ticketNumber)} closed and transcript archived to <#${closed.archivedChannelId}>.`
        : `Ticket #${formatTicketNumber(ticket.ticketNumber)} closed and transcript saved to database.`,
    });
    return;
  }

  // 5. Complete Order Modal (from inside Ticket Control Card)
  if (interaction.customId.startsWith('ticket:complete:modal:')) {
    const isStaff = await isTicketStaffInteraction(interaction, client);
    if (!isStaff) {
      await interaction.editReply({ content: 'Only Staff/Admins can complete orders.' });
      return;
    }

    if (!client.ticketService || !client.orderService) {
      await interaction.editReply({ content: 'Order/Ticket service unavailable.' });
      return;
    }

    const ticketId = Number.parseInt(
      interaction.customId.slice('ticket:complete:modal:'.length),
      10,
    );
    const ticket = Number.isFinite(ticketId)
      ? await client.ticketService.getTicketById(interaction.guild.id, ticketId)
      : null;

    if (!ticket) {
      await interaction.editReply({ content: 'Ticket record not found.' });
      return;
    }

    const productSlug = interaction.fields.getTextInputValue('complete_product').trim();
    const planLabel = interaction.fields.getTextInputValue('complete_plan').trim();
    const amountText = interaction.fields.getTextInputValue('complete_amount').trim() || null;
    const durationRaw = interaction.fields.getTextInputValue('complete_duration').trim();
    const proofChoice = interaction.fields.getTextInputValue('complete_proof').trim().toLowerCase();

    const shouldPostProof = proofChoice !== 'no' && proofChoice !== 'false' && proofChoice !== 'n';
    const anonymousProof = proofChoice.startsWith('anon');

    const granted = await grantClientOrderAndProof({
      guild: interaction.guild,
      client,
      userId: ticket.userId,
      productSlug,
      planLabel,
      durationRaw,
      amountText,
      paymentMethod: ticket.paymentMethod,
      ticketId: ticket.id,
      postProof: shouldPostProof,
      anonymousProof,
      verifiedByTag: interaction.user.tag,
    });

    if (!granted.ok) {
      await interaction.editReply({ content: granted.error });
      return;
    }

    const roleGranted = Boolean(
      granted.roleResult?.ok &&
        (granted.roleResult.status === 'granted' || granted.roleResult.status === 'already_has'),
    );
    const roleNote = granted.roleResult && !granted.roleResult.ok ? granted.roleResult.message : undefined;

    const channel = interaction.channel as GuildTextBasedChannel | null;
    if (channel && channel.isTextBased() && 'send' in channel) {
      const guildConfig = await client.guildConfigService?.getConfig(interaction.guild.id);
      const noticeCard = buildOrderCompletedNoticeCard({
        userId: ticket.userId,
        order: granted.order,
        roleGranted,
        roleNote,
        proofChannelId: granted.proofChannelId,
        guildName: interaction.guild.name,
        accentColor: guildConfig?.globalAccentColor,
      });
      await channel.send({
        ...noticeCard,
        allowedMentions: { users: [ticket.userId] },
      });
    }

    let deliveryNote = '';
    const product = client.productService
      ? await client.productService.getProduct(interaction.guild.id, granted.order.productSlug)
      : null;
    if (product && (product.packageUrl || product.packageNotes?.trim())) {
      const delivered = await deliverProductToMember(client, {
        guild: interaction.guild,
        product,
        userId: ticket.userId,
        deliveryType: 'paid_order',
        deliveredBy: interaction.user.tag,
        order: granted.order,
        ticketId: ticket.id,
        ticketChannelId: channel?.id ?? ticket.channelId,
      });
      if (delivered.ok) {
        const dests = [
          delivered.channelDelivered ? 'ticket channel' : null,
          delivered.dmDelivered ? 'DM' : null,
        ].filter(Boolean);
        deliveryNote = dests.length > 0 ? ` Delivered package to ${dests.join(' & ')}.` : '';
      }
    }

    await interaction.editReply({
      content: `Completed Order **#${granted.order.id}** for <@${ticket.userId}>.${
        granted.proofChannelId ? ` Logged proof in <#${granted.proofChannelId}>.` : ''
      }${deliveryNote}`,
    });
  }
}

export const ticketCommand: BotCommand = {
  category: 'tickets',
  cooldownSeconds: 2,
  data: new SlashCommandBuilder()
    .setName('ticket')
    .setDescription('Manage the #TICKET support panel and active private ticket channels.')
    .addSubcommand((sub) =>
      sub
        .setName('panel')
        .setDescription('Admin: Post or customize the #TICKET panel (supports GIF/video/image uploads & accents).')
        .addStringOption((opt) =>
          opt.setName('title').setDescription('Panel headline').setMaxLength(120),
        )
        .addStringOption((opt) =>
          opt.setName('description').setDescription('Intro instructions text').setMaxLength(800),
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
          opt.setName('footer').setDescription('Bottom footer text').setMaxLength(120),
        ),
    )
    .addSubcommand((sub) =>
      sub.setName('claim').setDescription('Staff: Claim the current ticket channel.'),
    )
    .addSubcommand((sub) =>
      sub
        .setName('close')
        .setDescription('Close the current ticket and save its transcript.')
        .addStringOption((opt) =>
          opt.setName('reason').setDescription('Optional close reason').setMaxLength(250),
        ),
    )
    .addSubcommand((sub) =>
      sub.setName('reopen').setDescription('Staff: Reopen a closed ticket channel.'),
    )
    .addSubcommand((sub) =>
      sub.setName('delete').setDescription('Staff: Delete the current ticket channel permanently.'),
    )
    .addSubcommand((sub) =>
      sub
        .setName('add')
        .setDescription('Staff: Add a member to the current private ticket channel.')
        .addUserOption((opt) =>
          opt.setName('user').setDescription('Member to grant channel access').setRequired(true),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('remove')
        .setDescription('Staff: Remove an added member from the current ticket channel.')
        .addUserOption((opt) =>
          opt.setName('user').setDescription('Member to remove').setRequired(true),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('rename')
        .setDescription('Staff: Rename the current ticket channel.')
        .addStringOption((opt) =>
          opt.setName('name').setDescription('New channel suffix/name').setRequired(true).setMaxLength(40),
        ),
    )
    .addSubcommand((sub) =>
      sub.setName('transcript').setDescription('Generate and download a .txt transcript of the current ticket.'),
    )
    .addSubcommand((sub) =>
      sub.setName('stats').setDescription('Staff: View server ticket totals and open/claimed counts.'),
    ),

  async execute(interaction, client) {
    const subcommand = interaction.options.getSubcommand(true);

    if (subcommand === 'panel') {
      const ctx = await ensureAdminCommand(interaction, client, {
        requireDb: true,
        deferEphemeral: true,
      });
      if (!ctx || !client.guildConfigService || !client.panelService) {
        return;
      }

      const guildConfig = await client.guildConfigService.getConfig(ctx.guild.id);
      if (!guildConfig?.ticketChannelId) {
        await interaction.editReply({
          content: 'No `ticket` channel is mapped yet. Run `/setup auto-detect` or `/setup channel`.',
        });
        return;
      }

      const current = await loadTicketPanelConfig(client, ctx.guild.id);
      const accentTheme = interaction.options.getString('accent') as AccentTheme | null;

      const thumb = await resolveMediaSource({
        fileAttachment: interaction.options.getAttachment('thumbnail_file'),
        rawUrl: interaction.options.getString('thumbnail_url'),
        previousUrl: current.thumbnailUrl,
        filePrefix: `${ctx.guild.id}-ticket-thumb`,
        persist: { guildId: ctx.guild.id, slot: 'ticket-thumb' },
      });
      if (!thumb.ok) {
        await interaction.editReply({ content: `Invalid thumbnail media: ${thumb.error}` });
        return;
      }

      const banner = await resolveMediaSource({
        fileAttachment: interaction.options.getAttachment('banner_file'),
        rawUrl: interaction.options.getString('banner_url'),
        previousUrl: current.bannerUrl,
        filePrefix: `${ctx.guild.id}-ticket-banner`,
        persist: { guildId: ctx.guild.id, slot: 'ticket-banner' },
      });
      if (!banner.ok) {
        await interaction.editReply({ content: `Invalid banner media: ${banner.error}` });
        return;
      }

      const nextConfig: TicketPanelConfig = {
        ...current,
        title: interaction.options.getString('title')?.trim() || current.title,
        description: interaction.options.getString('description')?.trim() || current.description,
        footerText: interaction.options.getString('footer')?.trim() || current.footerText,
        thumbnailUrl: thumb.url,
        bannerUrl: banner.url,
        accentColor: accentTheme ? ACCENT_COLOR_MAP[accentTheme] : current.accentColor,
      };

      const res = await syncTicketPanel(
        ctx.guild,
        client,
        guildConfig.ticketChannelId,
        guildConfig.staffRoleIds,
        nextConfig,
        thumb.mediaChanged || banner.mediaChanged,
      );

      await interaction.editReply({
        content: `Ticket panel **${res.action}** in <#${res.channelId}>.${
          guildConfig.ticketCategoryId
            ? ''
            : '\n⚠️ Reminder: Map `ticket_category` (`SUPPORT`) with `/setup auto-detect` so new tickets nest neatly under it.'
        }`,
      });
      return;
    }

    if (subcommand === 'stats') {
      const ctx = await ensureAdminCommand(interaction, client, {
        requireDb: true,
        deferEphemeral: true,
      });
      if (!ctx || !client.ticketService) {
        return;
      }

      const stats = await client.ticketService.getGuildTicketStats(ctx.guild.id);
      const card = buildComponentsV2Message({
        containers: [
          {
            accentColor: INDRA_COLORS.CYAN,
            blocks: [
              {
                type: 'text',
                content: [
                  `### 🎫 Ticket Metrics — ${ctx.guild.name}`,
                  `• **🟢 Open (Unclaimed):** ${stats.open}`,
                  `• **🔵 Claimed (Active):** ${stats.claimed}`,
                  `• **🔒 Closed (Archived):** ${stats.closed}`,
                  `• **📊 All-Time Total:** ${stats.total}`,
                ].join('\n'),
              },
            ],
          },
        ],
      });
      await interaction.editReply(card);
      return;
    }

    if (!interaction.inGuild() || !interaction.guild || !client.ticketService || !client.guildConfigService) {
      await interaction.reply({
        content: 'Database or server context unavailable.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const ticket = await client.ticketService.getTicketByChannel(interaction.channelId);
    if (!ticket || ticket.guildId !== interaction.guild.id) {
      await interaction.editReply({
        content: 'Run this command inside an active SANU ticket channel.',
      });
      return;
    }

    const channel = interaction.channel as GuildTextBasedChannel | null;
    if (!channel || !channel.isTextBased()) {
      await interaction.editReply({ content: 'Ticket channel is not accessible.' });
      return;
    }

    const isStaff = await isTicketStaffInteraction(interaction, client);

    if (subcommand === 'claim') {
      if (!isStaff) {
        await interaction.editReply({ content: 'Only Staff/Admins can claim tickets.' });
        return;
      }
      if (ticket.status === 'closed') {
        await interaction.editReply({ content: 'Cannot claim a closed ticket. Run `/ticket reopen` first.' });
        return;
      }
      await claimPrivateTicket({
        guild: interaction.guild,
        client,
        channel,
        ticket,
        staffUserId: interaction.user.id,
      });
      await channel.send({
        content: `🙋 <@${interaction.user.id}> claimed this ticket.`,
        allowedMentions: { users: [interaction.user.id] },
      });
      await interaction.editReply({
        content: `Claimed Ticket #${formatTicketNumber(ticket.ticketNumber)}.`,
      });
      return;
    }

    if (subcommand === 'close') {
      if (!isStaff && ticket.userId !== interaction.user.id) {
        await interaction.editReply({ content: 'Only the ticket owner or Staff can close this ticket.' });
        return;
      }
      if (ticket.status === 'closed') {
        await interaction.editReply({ content: 'This ticket is already closed.' });
        return;
      }

      const reason = interaction.options.getString('reason')?.trim() || undefined;
      const res = await closePrivateTicket({
        guild: interaction.guild,
        client,
        channel,
        ticket,
        closedByTag: interaction.user.tag,
        closeReason: reason,
      });
      await interaction.editReply({
        content: res.archivedChannelId
          ? `Closed Ticket #${formatTicketNumber(ticket.ticketNumber)} and archived transcript to <#${res.archivedChannelId}>.`
          : `Closed Ticket #${formatTicketNumber(ticket.ticketNumber)} and saved transcript in DB.`,
      });
      return;
    }

    if (subcommand === 'reopen') {
      if (!isStaff) {
        await interaction.editReply({ content: 'Only Staff/Admins can reopen tickets.' });
        return;
      }
      if (ticket.status !== 'closed') {
        await interaction.editReply({ content: 'This ticket is already open.' });
        return;
      }
      await reopenPrivateTicket({
        guild: interaction.guild,
        client,
        channel,
        ticket,
        reopenedByTag: interaction.user.tag,
      });
      await interaction.editReply({
        content: `Reopened Ticket #${formatTicketNumber(ticket.ticketNumber)}.`,
      });
      return;
    }

    if (subcommand === 'delete') {
      if (!isStaff) {
        await interaction.editReply({ content: 'Only Staff/Admins can delete ticket channels.' });
        return;
      }
      await client.ticketService.deleteTicketRecord(interaction.guild.id, ticket.id);
      await interaction.editReply({
        content: `Deleting Ticket #${formatTicketNumber(ticket.ticketNumber)}...`,
      });
      if ('delete' in channel && typeof channel.delete === 'function') {
        await channel.delete(`Ticket #${formatTicketNumber(ticket.ticketNumber)} deleted by ${interaction.user.tag}`);
      }
      return;
    }

    if (subcommand === 'transcript') {
      if (!isStaff && ticket.userId !== interaction.user.id) {
        await interaction.editReply({ content: 'Only the ticket owner or Staff can export transcripts.' });
        return;
      }
      const collected = await collectChannelTranscript(channel, interaction.guild, ticket);
      await interaction.editReply({
        content: `Generated transcript for **Ticket #${formatTicketNumber(ticket.ticketNumber)}** (${collected.messageCount} messages):`,
        files: [
          {
            attachment: Buffer.from(collected.transcriptText, 'utf8'),
            name: collected.fileName,
          },
        ],
      });
      return;
    }

    if (!isStaff) {
      await interaction.editReply({ content: 'Only Staff/Admins can run this ticket action.' });
      return;
    }

    if (subcommand === 'add') {
      const targetUser = interaction.options.getUser('user', true);
      if ('permissionOverwrites' in channel && typeof channel.permissionOverwrites.edit === 'function') {
        await channel.permissionOverwrites.edit(targetUser.id, {
          ViewChannel: true,
          SendMessages: true,
          ReadMessageHistory: true,
          AttachFiles: true,
        });
      }
      await channel.send({
        content: `➕ <@${targetUser.id}> was added to this ticket by <@${interaction.user.id}>.`,
        allowedMentions: { users: [targetUser.id] },
      });
      await interaction.editReply({ content: `Granted <@${targetUser.id}> access to this ticket.` });
      return;
    }

    if (subcommand === 'remove') {
      const targetUser = interaction.options.getUser('user', true);
      if (targetUser.id === ticket.userId) {
        await interaction.editReply({
          content: 'You cannot remove the ticket owner. Close the ticket instead.',
        });
        return;
      }
      if ('permissionOverwrites' in channel && typeof channel.permissionOverwrites.delete === 'function') {
        await channel.permissionOverwrites.delete(targetUser.id).catch(() => undefined);
      }
      await interaction.editReply({ content: `Removed <@${targetUser.id}> from this ticket.` });
      return;
    }

    if (subcommand === 'rename') {
      const rawName = interaction.options.getString('name', true);
      const clean = toSlug(rawName);
      if (!clean) {
        await interaction.editReply({ content: 'Channel name must contain alphanumeric characters.' });
        return;
      }
      const nextName = `ticket-${formatTicketNumber(ticket.ticketNumber)}-${clean}`.slice(0, 95);
      if ('setName' in channel && typeof channel.setName === 'function') {
        await channel.setName(nextName, `Ticket renamed by ${interaction.user.tag}`);
      }
      await interaction.editReply({ content: `Renamed ticket channel to **#${nextName}**.` });
    }
  },
};
