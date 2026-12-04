import { MessageFlags, SlashCommandBuilder } from 'discord.js';
import { ORDER_STATUS_CHOICES, type OrderStatus } from '../../services/orderService.js';
import {
  assignClientRoleSafely,
  grantClientOrderAndProof,
  removeClientRoleSafely,
  runOrderExpirySweep,
} from '../../services/orderWorkflow.js';
import type { BotCommand } from '../../types/bot.js';
import { ensureAdminCommand } from '../../utils/adminGuard.js';
import { resolveMediaSource } from '../../utils/mediaHelper.js';
import { checkInteractionAdminAccess } from '../../utils/permissions.js';
import { buildClientOrdersCard } from '../../utils/phase4Cards.js';
import { toSlug } from '../../utils/validation.js';

export const clientCommand: BotCommand = {
  category: 'clients',
  cooldownSeconds: 2,
  data: new SlashCommandBuilder()
    .setName('client')
    .setDescription('Manage client licenses, @</> CLIENTS role grants, renewals, and expiry checks.')
    .addSubcommand((sub) =>
      sub
        .setName('grant')
        .setDescription('Staff: Record an order, grant @</> CLIENTS role, and optionally post #PAYMENT-PROOF.')
        .addUserOption((opt) =>
          opt.setName('user').setDescription('Customer Discord member').setRequired(true),
        )
        .addStringOption((opt) =>
          opt
            .setName('product')
            .setDescription('Product purchased')
            .setRequired(true)
            .setAutocomplete(true),
        )
        .addStringOption((opt) =>
          opt.setName('plan').setDescription('Plan label (e.g. 30 Days Access)').setRequired(true).setMaxLength(100),
        )
        .addStringOption((opt) =>
          opt
            .setName('duration')
            .setDescription('Duration (e.g. 7d, 30d, 1y, or lifetime; default lifetime)')
            .setMaxLength(30),
        )
        .addStringOption((opt) =>
          opt.setName('amount').setDescription('Amount paid (e.g. $25)').setMaxLength(60),
        )
        .addStringOption((opt) =>
          opt.setName('payment_method').setDescription('Payment method (e.g. UPI / PayPal)').setMaxLength(80),
        )
        .addBooleanOption((opt) =>
          opt.setName('post_proof').setDescription('Also post card in #PAYMENT-PROOF (default false)'),
        )
        .addAttachmentOption((opt) =>
          opt.setName('proof_file').setDescription('Optional proof screenshot/GIF/video if posting proof'),
        )
        .addStringOption((opt) =>
          opt.setName('proof_url').setDescription('Optional proof https:// URL'),
        )
        .addBooleanOption((opt) =>
          opt.setName('anonymous').setDescription('Hide buyer mention in #PAYMENT-PROOF'),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('renew')
        .setDescription('Staff: Extend a client order expiration and ensure active role access.')
        .addUserOption((opt) =>
          opt.setName('user').setDescription('Client user').setRequired(true),
        )
        .addIntegerOption((opt) =>
          opt.setName('order_id').setDescription('Order ID (#) from /client info').setRequired(true).setMinValue(1),
        )
        .addStringOption((opt) =>
          opt
            .setName('duration')
            .setDescription('Duration to add (e.g. 7d, 30d, 1y, or lifetime)')
            .setRequired(true)
            .setMaxLength(30),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('revoke')
        .setDescription('Staff: Revoke an order and remove @</> CLIENTS if no other active orders remain.')
        .addUserOption((opt) =>
          opt.setName('user').setDescription('Client user').setRequired(true),
        )
        .addIntegerOption((opt) =>
          opt.setName('order_id').setDescription('Order ID (#) to revoke').setRequired(true).setMinValue(1),
        )
        .addStringOption((opt) =>
          opt.setName('reason').setDescription('Optional revocation reason').setMaxLength(200),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('info')
        .setDescription('Check your active licenses & expiry dates (Staff can specify any user).')
        .addUserOption((opt) =>
          opt.setName('user').setDescription('Staff: view orders for a specific member'),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('list')
        .setDescription('Staff: List recent client orders filtered by status.')
        .addStringOption((opt) =>
          opt
            .setName('status')
            .setDescription('Optional status filter')
            .addChoices(...ORDER_STATUS_CHOICES),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('sweep-expired')
        .setDescription('Staff: Run an immediate expiration check & clean up expired client roles.'),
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

    if (subcommand === 'info') {
      if (!interaction.inGuild() || !interaction.guild || !client.orderService || !client.guildConfigService) {
        await interaction.reply({
          content: 'Database or server context unavailable.',
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      await interaction.deferReply({ flags: MessageFlags.Ephemeral });

      const guildConfig = await client.guildConfigService.getConfig(interaction.guild.id);
      const requestedUser = interaction.options.getUser('user');
      let targetUser = interaction.user;

      if (requestedUser && requestedUser.id !== interaction.user.id) {
        const access = checkInteractionAdminAccess(
          interaction,
          guildConfig?.staffRoleIds ?? [],
          client.env?.BOT_OWNER_IDS ?? [],
        );
        if (!access.allowed) {
          await interaction.editReply({
            content: 'Only Staff/Admins can inspect another member’s license orders.',
          });
          return;
        }
        targetUser = requestedUser;
      }

      const orders = await client.orderService.listOrdersForUser(interaction.guild.id, targetUser.id);
      const card = buildClientOrdersCard({
        title: `Licenses & Orders — ${targetUser.username}`,
        subtitle: `Discord ID: ${targetUser.id}`,
        orders,
        avatarUrl: targetUser.displayAvatarURL({ extension: 'png', size: 256 }),
        guildName: interaction.guild.name,
        accentColor: guildConfig?.globalAccentColor,
      });

      await interaction.editReply(card);
      return;
    }

    const ctx = await ensureAdminCommand(interaction, client, {
      requireDb: true,
      deferEphemeral: true,
    });
    if (!ctx || !client.guildConfigService || !client.orderService) {
      return;
    }

    const guildConfig = await client.guildConfigService.getConfig(ctx.guild.id);

    if (subcommand === 'grant') {
      const targetUser = interaction.options.getUser('user', true);
      const productSlug = toSlug(interaction.options.getString('product', true)) || 'general';
      const planLabel = interaction.options.getString('plan', true).trim();
      const durationRaw = interaction.options.getString('duration');
      const amountText = interaction.options.getString('amount')?.trim() ?? null;
      const paymentMethod = interaction.options.getString('payment_method')?.trim() ?? null;
      const postProof = interaction.options.getBoolean('post_proof') ?? false;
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

      const granted = await grantClientOrderAndProof({
        guild: ctx.guild,
        client,
        userId: targetUser.id,
        productSlug,
        planLabel,
        durationRaw,
        amountText,
        paymentMethod,
        postProof,
        proofUrl: media.url,
        proofFiles: media.file ? [media.file] : undefined,
        anonymousProof: anonymous,
        verifiedByTag: interaction.user.tag,
      });

      if (!granted.ok) {
        await interaction.editReply({ content: granted.error });
        return;
      }

      const expirySummary = granted.order.expiresAt
        ? `expires <t:${Math.floor(granted.order.expiresAt.getTime() / 1000)}:R>`
        : 'Lifetime';
      const roleNote =
        granted.roleResult === null
          ? 'Client role not mapped (`/setup role`)'
          : granted.roleResult.ok
            ? `Client role (${granted.roleResult.status})`
            : `Role warning: ${granted.roleResult.message}`;

      await interaction.editReply({
        content: [
          `Granted Order **#${granted.order.id}** (\`${granted.order.productSlug}\` — ${granted.order.planLabel}, ${expirySummary}) to <@${targetUser.id}>.`,
          `• ${roleNote}`,
          granted.proofChannelId ? `• Proof logged in <#${granted.proofChannelId}>` : null,
        ]
          .filter(Boolean)
          .join('\n'),
      });
      return;
    }

    if (subcommand === 'renew') {
      const targetUser = interaction.options.getUser('user', true);
      const orderId = interaction.options.getInteger('order_id', true);
      const durationRaw = interaction.options.getString('duration', true);

      const existing = await client.orderService.getOrderById(ctx.guild.id, orderId);
      if (!existing || existing.userId !== targetUser.id) {
        await interaction.editReply({
          content: `Order #${orderId} for <@${targetUser.id}> was not found.`,
        });
        return;
      }

      let renewed;
      try {
        renewed = await client.orderService.renewOrder(ctx.guild.id, orderId, durationRaw);
      } catch (error) {
        await interaction.editReply({
          content: error instanceof Error ? error.message : 'Could not renew order.',
        });
        return;
      }

      let roleMsg = '';
      if (guildConfig?.clientRoleId) {
        const res = await assignClientRoleSafely(
          ctx.guild,
          targetUser.id,
          guildConfig.clientRoleId,
          `SANU Order #${renewed.id} Renewed`,
        );
        roleMsg = res.ok ? ` Client role: \`${res.status}\`.` : ` ⚠️ ${res.message}`;
      }

      const expText = renewed.expiresAt
        ? `<t:${Math.floor(renewed.expiresAt.getTime() / 1000)}:R>`
        : '**Lifetime**';
      await interaction.editReply({
        content: `Renewed Order **#${renewed.id}** for <@${targetUser.id}> (new expiry: ${expText}).${roleMsg}`,
      });
      return;
    }

    if (subcommand === 'revoke') {
      const targetUser = interaction.options.getUser('user', true);
      const orderId = interaction.options.getInteger('order_id', true);
      const reason = interaction.options.getString('reason')?.trim();

      const existing = await client.orderService.getOrderById(ctx.guild.id, orderId);
      if (!existing || existing.userId !== targetUser.id) {
        await interaction.editReply({
          content: `Order #${orderId} for <@${targetUser.id}> was not found.`,
        });
        return;
      }

      await client.orderService.revokeOrder(ctx.guild.id, orderId);
      const stillActive = await client.orderService.hasAnyActiveOrder(ctx.guild.id, targetUser.id);

      let roleNotice = stillActive
        ? 'Member still has other active order(s); kept Client role.'
        : 'No remaining active orders.';

      if (!stillActive && guildConfig?.clientRoleId) {
        const res = await removeClientRoleSafely(
          ctx.guild,
          targetUser.id,
          guildConfig.clientRoleId,
          reason ? `SANU Order #${orderId} Revoked: ${reason}` : `SANU Order #${orderId} Revoked`,
        );
        roleNotice = res.ok
          ? res.status === 'removed'
            ? 'Removed Client role (no remaining active orders).'
            : 'Member did not hold Client role.'
          : `Role warning: ${res.message}`;
      }

      await interaction.editReply({
        content: `Revoked Order **#${orderId}** for <@${targetUser.id}>. ${roleNotice}`,
      });
      return;
    }

    if (subcommand === 'list') {
      const statusFilter = (interaction.options.getString('status') as OrderStatus | null) ?? undefined;
      const orders = await client.orderService.listGuildOrders(ctx.guild.id, statusFilter, 15);
      const stats = await client.orderService.getOrderStats(ctx.guild.id);

      const card = buildClientOrdersCard({
        title: statusFilter ? `Orders (${statusFilter.toUpperCase()})` : 'Recent Client Orders',
        subtitle: `Active: ${stats.active} • Expired: ${stats.expired} • Revoked: ${stats.revoked}`,
        orders,
        includeUser: true,
        guildName: ctx.guild.name,
        accentColor: guildConfig?.globalAccentColor,
      });

      await interaction.editReply(card);
      return;
    }

    if (subcommand === 'sweep-expired') {
      const sweep = await runOrderExpirySweep(client);
      await interaction.editReply({
        content: `Expiry sweep complete: marked **${sweep.expiredCount}** order(s) expired and removed **${sweep.rolesRemoved}** Client role(s).`,
      });
    }
  },
};
