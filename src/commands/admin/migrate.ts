import { ChannelType, SlashCommandBuilder } from 'discord.js';
import {
  executeLegacyChannelMigration,
  previewLegacyChannelMigration,
  runFullGuildSync,
  syncLegacyRoleMembers,
  type LegacyMigrationMode,
} from '../../services/legacyMigrationService.js';
import type { BotCommand } from '../../types/bot.js';
import { ensureAdminCommand } from '../../utils/adminGuard.js';
import { buildComponentsV2Message, INDRA_COLORS } from '../../utils/cardBuilder.js';
import { truncateText } from '../../utils/validation.js';

export const migrateCommand: BotCommand = {
  data: new SlashCommandBuilder()
    .setName('migrate')
    .setDescription('Admin: Import, restyle & sync legacy Discord channels, proofs, reviews & roles.')
    .addSubcommand((sub) =>
      sub
        .setName('scan')
        .setDescription('Safe Dry-Run: Preview old channel messages before migrating or deleting.')
        .addStringOption((opt) =>
          opt
            .setName('mode')
            .setDescription('What type of legacy posts are in this channel')
            .setRequired(true)
            .addChoices(
              { name: 'Payment Proofs', value: 'proofs' },
              { name: 'Client Reviews', value: 'reviews' },
              { name: 'Welcome Messages', value: 'welcome' },
              { name: 'General / Previews / Announcements', value: 'general' },
            ),
        )
        .addChannelOption((opt) =>
          opt
            .setName('channel')
            .setDescription('Source channel to scan (defaults to configured channel for Proofs/Reviews)')
            .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement),
        )
        .addIntegerOption((opt) =>
          opt.setName('limit').setDescription('Max messages to scan (1-200)').setMinValue(1).setMaxValue(200),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('proofs')
        .setDescription('Read old payment proofs, save images permanently to Neon, restyle & delete old.')
        .addChannelOption((opt) =>
          opt
            .setName('source_channel')
            .setDescription('Old proof channel (defaults to mapped Payment Proof channel)')
            .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement),
        )
        .addChannelOption((opt) =>
          opt
            .setName('target_channel')
            .setDescription('Where to post restyled cards (defaults to same channel)')
            .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement),
        )
        .addIntegerOption((opt) =>
          opt.setName('limit').setDescription('Max messages (1-200)').setMinValue(1).setMaxValue(200),
        )
        .addStringOption((opt) =>
          opt.setName('default_product').setDescription('Fallback product slug if old proof omits product'),
        )
        .addBooleanOption((opt) =>
          opt.setName('create_orders').setDescription('Also record active lifetime Client Orders for detected buyers'),
        )
        .addBooleanOption((opt) =>
          opt.setName('delete_old').setDescription('Delete old messages after new cards succeed (default: true)'),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('reviews')
        .setDescription('Import old reviews into Neon stats, restyle cards & delete old messages.')
        .addChannelOption((opt) =>
          opt
            .setName('source_channel')
            .setDescription('Old review channel (defaults to mapped Review channel)')
            .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement),
        )
        .addChannelOption((opt) =>
          opt
            .setName('target_channel')
            .setDescription('Where to post restyled review cards (defaults to same channel)')
            .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement),
        )
        .addIntegerOption((opt) =>
          opt.setName('limit').setDescription('Max messages (1-200)').setMinValue(1).setMaxValue(200),
        )
        .addStringOption((opt) =>
          opt.setName('default_product').setDescription('Fallback product slug (default: general)'),
        )
        .addBooleanOption((opt) =>
          opt.setName('delete_old').setDescription('Delete old review messages after import (default: true)'),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('welcome')
        .setDescription('Convert old bot/join welcome messages in #WELCOME into matching SANU welcome cards.')
        .addChannelOption((opt) =>
          opt
            .setName('source_channel')
            .setDescription('Old welcome channel (defaults to mapped Welcome channel)')
            .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement),
        )
        .addChannelOption((opt) =>
          opt
            .setName('target_channel')
            .setDescription('Destination channel (defaults to same channel)')
            .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement),
        )
        .addIntegerOption((opt) =>
          opt.setName('limit').setDescription('Max messages (1-200)').setMinValue(1).setMaxValue(200),
        )
        .addBooleanOption((opt) =>
          opt.setName('delete_old').setDescription('Delete old welcome messages after new cards post (default: true)'),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('restyle')
        .setDescription('Convert old announcements, previews & media posts in any channel into SANU cards.')
        .addChannelOption((opt) =>
          opt
            .setName('source_channel')
            .setDescription('Channel containing legacy posts to restyle')
            .setRequired(true)
            .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement),
        )
        .addChannelOption((opt) =>
          opt
            .setName('target_channel')
            .setDescription('Destination channel (defaults to same channel)')
            .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement),
        )
        .addIntegerOption((opt) =>
          opt.setName('limit').setDescription('Max messages (1-200)').setMinValue(1).setMaxValue(200),
        )
        .addBooleanOption((opt) =>
          opt.setName('delete_old').setDescription('Delete old messages after new cards post (default: true)'),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('roles')
        .setDescription('Sync existing members holding a legacy buyer/VIP role into Client Orders.')
        .addRoleOption((opt) =>
          opt.setName('role').setDescription('Role to scan (defaults to configured Client role)'),
        )
        .addStringOption((opt) =>
          opt.setName('product').setDescription('Product slug to record (default: legacy-client)'),
        )
        .addStringOption((opt) =>
          opt.setName('plan').setDescription('Plan label (default: Legacy Verified Role)'),
        )
        .addStringOption((opt) =>
          opt.setName('duration').setDescription('Duration (default: lifetime, or 30d, 1y, etc.)'),
        )
        .addBooleanOption((opt) =>
          opt.setName('grant_client_role').setDescription('Also assign mapped Client role to matched members'),
        )
        .addBooleanOption((opt) =>
          opt.setName('dry_run').setDescription('Preview matching members without writing orders'),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('sync-all')
        .setDescription('Auto-detect all roles/channels, sync every panel & showcase, and unify line color.'),
    ),

  async execute(interaction, client) {
    const ctx = await ensureAdminCommand(interaction, client, {
      requireDb: true,
      deferEphemeral: true,
    });
    if (!ctx) return;

    const sub = interaction.options.getSubcommand(true);
    const guildConfig = await client.guildConfigService?.getConfig(ctx.guild.id);
    const accent = guildConfig?.globalAccentColor ?? INDRA_COLORS.RED;

    if (sub === 'scan') {
      const mode = interaction.options.getString('mode', true) as LegacyMigrationMode;
      const channel = interaction.options.getChannel('channel');
      const limit = interaction.options.getInteger('limit') ?? 100;

      const scan = await previewLegacyChannelMigration(client, {
        guildId: ctx.guild.id,
        mode,
        sourceChannelId: channel?.id ?? null,
        limit,
      });

      const lines =
        scan.items.length > 0
          ? scan.items
              .slice(0, 12)
              .map(
                (item, idx) =>
                  `${idx + 1}. \`${item.sourceMessageId}\` • ${truncateText(item.summary, 65)} (${item.mediaCount} media)`,
              )
              .join('\n')
          : '_No legacy messages ready to migrate in this scan window._';

      const card = buildComponentsV2Message({
        containers: [
          {
            accentColor: accent,
            blocks: [
              {
                type: 'text',
                content: [
                  `### 🔍 Dry-Run Scan — <#${scan.channelId}> (${scan.mode.toUpperCase()})`,
                  `• **Messages Scanned:** ${scan.totalScanned}`,
                  `• **Ready to Migrate:** **${scan.parseableCount}**`,
                  `• **Skipped (Already Styled SANU):** ${scan.skippedAlreadyStyled}`,
                  `• **Skipped (Empty/System):** ${scan.skippedUnparseable}`,
                ].join('\n'),
              },
              { type: 'divider' },
              { type: 'text', content: lines },
            ],
          },
        ],
      });
      await interaction.editReply(card);
      return;
    }

    if (sub === 'proofs' || sub === 'reviews' || sub === 'welcome' || sub === 'restyle') {
      const mode: LegacyMigrationMode = sub === 'restyle' ? 'general' : sub;
      const source = interaction.options.getChannel('source_channel');
      const target = interaction.options.getChannel('target_channel');
      const limit = interaction.options.getInteger('limit') ?? 100;
      const defaultProduct = interaction.options.getString('default_product') ?? undefined;
      const deleteOriginals = interaction.options.getBoolean('delete_old') ?? true;
      const createOrders = interaction.options.getBoolean('create_orders') ?? false;

      const res = await executeLegacyChannelMigration(client, {
        guildId: ctx.guild.id,
        mode,
        sourceChannelId: source?.id ?? null,
        targetChannelId: target?.id ?? null,
        limit,
        defaultProductSlug: defaultProduct,
        deleteOriginals,
        saveMediaToNeon: true,
        createOrdersFromProofs: createOrders,
      });

      const card = buildComponentsV2Message({
        containers: [
          {
            accentColor: accent,
            blocks: [
              {
                type: 'text',
                content: [
                  `### ✅ Channel Migration Complete (${mode.toUpperCase()})`,
                  `• **Source → Target:** <#${res.sourceChannelId}> → <#${res.targetChannelId}>`,
                  `• **Messages Scanned:** ${res.totalScanned}`,
                  `• **New Styled Cards Posted:** **${res.migratedCount}**`,
                  `• **Old Messages Deleted:** ${res.deletedCount}`,
                  `• **Media Saved Permanently to Neon:** ${res.savedMediaCount}`,
                  res.ordersCreatedCount > 0
                    ? `• **Client Orders Recorded:** ${res.ordersCreatedCount}`
                    : null,
                  `• **Skipped:** ${res.skippedCount}`,
                ]
                  .filter(Boolean)
                  .join('\n'),
              },
            ],
          },
        ],
      });
      await interaction.editReply(card);
      return;
    }

    if (sub === 'roles') {
      const role = interaction.options.getRole('role');
      const productSlug = interaction.options.getString('product') ?? undefined;
      const planLabel = interaction.options.getString('plan') ?? undefined;
      const durationRaw = interaction.options.getString('duration') ?? 'lifetime';
      const grantClientRole = interaction.options.getBoolean('grant_client_role') ?? true;
      const dryRun = interaction.options.getBoolean('dry_run') ?? false;

      const res = await syncLegacyRoleMembers(client, {
        guildId: ctx.guild.id,
        sourceRoleIds: role ? [role.id] : [],
        productSlug,
        planLabel,
        durationRaw,
        grantUnifiedClientRole: grantClientRole,
        dryRun,
      });

      await interaction.editReply({
        content: dryRun
          ? `Role Scan (${res.scannedRoleIds.map((r) => `<@&${r}>`).join(', ')}): found **${res.totalMembersFound}** member(s), **${res.alreadyHadOrder}** already synced cleanly.`
          : `Synced **${res.createdOrders}** new Client Order(s) across **${res.totalMembersFound}** member(s) (skipped **${res.alreadyHadOrder}** existing, updated **${res.syncedRoles}** client role(s)).`,
      });
      return;
    }

    if (sub === 'sync-all') {
      const res = await runFullGuildSync(client, ctx.guild.id);
      await interaction.editReply({
        content: [
          `✅ **Full Server Sync Complete**`,
          `• Auto-detected channels: **${res.detectedChannels.length}** | roles: **${res.detectedRoles.length}**`,
          `• Synced cards/panels: **${res.syncedCards.join(', ') || 'none'}**`,
          `• Expired orders swept: **${res.expiredOrdersSwept}** (${res.expiredRolesRemoved} role(s) removed)`,
          res.cardErrors.length > 0 ? `• Warnings: ${res.cardErrors.join('; ')}` : null,
        ]
          .filter(Boolean)
          .join('\n'),
      });
    }
  },
};
