import {
  ChannelType,
  MessageFlags,
  SlashCommandBuilder,
  type ButtonInteraction,
  type GuildTextBasedChannel,
} from 'discord.js';
import {
  computeEffectiveCapacity,
  type GiveawayDeliveryTarget,
  type GiveawayPrizeMode,
  type GiveawayVerifyMode,
} from '../../services/giveawayService.js';
import {
  approveGiveawayClaimByStaff,
  completeGiveawayClaimDone,
  ensureGiveawayChannel,
  openGiveawayClaimTicketAndStart,
  processGiveawayScreenshotAttachment,
  rejectGiveawayClaimByStaff,
  syncGiveawayDiscordMessage,
} from '../../services/giveawayWorkflow.js';
import type { BotClient, BotCommand } from '../../types/bot.js';
import { ensureAdminCommand } from '../../utils/adminGuard.js';
import { checkInteractionAdminAccess } from '../../utils/permissions.js';
import { truncateText } from '../../utils/validation.js';

async function isStaffInteraction(
  interaction: ButtonInteraction,
  client: BotClient,
): Promise<boolean> {
  if (!interaction.guild) return false;
  const guildConfig = await client.guildConfigService?.getConfig(interaction.guild.id);
  const access = checkInteractionAdminAccess(
    interaction,
    guildConfig?.staffRoleIds ?? [],
    client.env?.BOT_OWNER_IDS ?? [],
  );
  return access.allowed;
}

function getMemberRoleIds(interaction: ButtonInteraction): string[] {
  const member = interaction.member;
  if (!member) return [];
  if (Array.isArray(member.roles)) return [...member.roles];
  return Array.from(member.roles.cache.keys());
}

function isLikelyImageAttachment(contentType: string | null, name: string | null): boolean {
  if (contentType?.toLowerCase().startsWith('image/')) return true;
  const lower = (name ?? '').toLowerCase();
  return (
    lower.endsWith('.png') ||
    lower.endsWith('.jpg') ||
    lower.endsWith('.jpeg') ||
    lower.endsWith('.webp') ||
    lower.endsWith('.gif')
  );
}

export async function handleGiveawayButton(
  interaction: ButtonInteraction,
  client: BotClient,
): Promise<void> {
  if (!interaction.customId.startsWith('giveaway:')) {
    return;
  }

  if (!client.giveawayService || !client.ticketService || !client.guildConfigService) {
    await interaction.reply({
      content: 'Database services are not connected yet.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const parts = interaction.customId.split(':');
  const action = parts[1];
  const rawId = Number(parts[2]);

  if (!action || !Number.isInteger(rawId) || rawId <= 0) {
    await interaction.reply({
      content: 'Invalid giveaway action.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  // Handle "Done — Close Ticket" from BOTH User DM AND Server Ticket Chat!
  if (action === 'done') {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const targetGuildId = parts[3] || interaction.guildId;
    if (!targetGuildId) {
      await interaction.editReply({ content: 'Missing server context for closing this ticket.' });
      return;
    }
    const targetGuild =
      interaction.guild ?? (await client.guilds.fetch(targetGuildId).catch(() => null));
    if (!targetGuild) {
      await interaction.editReply({ content: 'Could not reach the Discord server.' });
      return;
    }

    let staffAllowed = false;
    if (interaction.inGuild()) {
      staffAllowed = await isStaffInteraction(interaction, client);
    }

    const doneRes = await completeGiveawayClaimDone({
      client,
      guild: targetGuild,
      claimId: rawId,
      actorUserId: interaction.user.id,
      actorTag: interaction.user.tag,
      isStaff: staffAllowed,
    });

    await interaction.editReply({
      content: doneRes.ok ? doneRes.message : `⚠️ ${doneRes.reason}`,
    });
    return;
  }

  if (!interaction.inGuild() || !interaction.guild) {
    await interaction.reply({
      content: 'This giveaway button only works inside a Discord server.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  // 1. User clicks Claim Giveaway -> opens private verification ticket
  if (action === 'claim') {
    const giveaway = await client.giveawayService.getById(interaction.guild.id, rawId);
    if (!giveaway) {
      await interaction.editReply({ content: 'This giveaway is no longer available.' });
      return;
    }

    const res = await openGiveawayClaimTicketAndStart({
      client,
      guild: interaction.guild,
      user: {
        id: interaction.user.id,
        username: interaction.user.username,
        tag: interaction.user.tag,
      },
      memberRoleIds: getMemberRoleIds(interaction),
      giveaway,
    });

    if (!res.ok) {
      await interaction.editReply({ content: res.message });
      return;
    }

    await interaction.editReply({
      content: res.autoDelivered
        ? `🎉 Your giveaway claim ticket is open and your prize was delivered inside <#${res.channelId}>!`
        : `🎟️ Your private giveaway verification ticket is open: <#${res.channelId}>\nHead inside and upload your **YouTube subscription screenshot** to unlock your prize!`,
    });
    return;
  }

  // 2. Claim actions (reverify / cancel / approve / reject_retry / reject_close)
  const claim = await client.giveawayService.getClaimById(interaction.guild.id, rawId);
  if (!claim) {
    await interaction.editReply({ content: 'This giveaway claim no longer exists or was cancelled.' });
    return;
  }

  const isStaff = await isStaffInteraction(interaction, client);

  if (action === 'cancel') {
    if (!isStaff && claim.userId !== interaction.user.id) {
      await interaction.editReply({ content: 'Only the claim owner or Staff can cancel this claim.' });
      return;
    }
    if (claim.status === 'delivered') {
      await interaction.editReply({
        content: 'Your prize has already been delivered! Use the Close Ticket button instead.',
      });
      return;
    }

    const res = await rejectGiveawayClaimByStaff({
      client,
      guild: interaction.guild,
      claimId: claim.id,
      actorTag: interaction.user.tag,
      reason: 'Cancelled by user / staff before verification.',
      closeAndRelease: true,
    });

    await interaction.editReply({
      content: res.ok
        ? '🚫 Claim cancelled and slot returned to the giveaway pool.'
        : res.reason,
    });
    return;
  }

  if (action === 'reverify') {
    if (!isStaff && claim.userId !== interaction.user.id) {
      await interaction.editReply({ content: 'Only the claim owner or Staff can re-verify.' });
      return;
    }
    if (claim.status === 'delivered') {
      await interaction.editReply({ content: '✅ This claim has already been verified and delivered!' });
      return;
    }

    const channel = interaction.channel as GuildTextBasedChannel | null;
    if (!channel || !channel.isTextBased() || !('messages' in channel)) {
      await interaction.editReply({ content: 'Run this inside your claim ticket channel.' });
      return;
    }

    const giveaway = await client.giveawayService.getById(interaction.guild.id, claim.giveawayId);
    if (!giveaway) {
      await interaction.editReply({ content: 'Parent giveaway no longer exists.' });
      return;
    }

    const recent = await channel.messages.fetch({ limit: 25 }).catch(() => null);
    let latestUrl: { url: string; contentType: string | null; filename: string | null; size: number } | null = null;
    if (recent) {
      for (const msg of recent.values()) {
        if (msg.author.id !== claim.userId) continue;
        const att = msg.attachments.find((a) => isLikelyImageAttachment(a.contentType, a.name));
        if (att) {
          latestUrl = {
            url: att.url,
            contentType: att.contentType,
            filename: att.name,
            size: att.size,
          };
          break;
        }
      }
    }

    if (!latestUrl) {
      await interaction.editReply({
        content: '📸 No screenshot image found yet in this ticket! Send your YouTube **Subscribed** screenshot in this channel first.',
      });
      return;
    }

    await interaction.editReply({
      content: '🔎 Re-checking your latest screenshot with SANU AI now...',
    });

    await processGiveawayScreenshotAttachment({
      client,
      guild: interaction.guild,
      channel,
      claim,
      giveaway,
      attachment: latestUrl,
      authorId: claim.userId,
    });
    return;
  }

  // Staff-only moderation buttons
  if (!isStaff) {
    await interaction.editReply({ content: 'Only Staff/Admins can approve or reject giveaway claims.' });
    return;
  }

  if (action === 'approve') {
    const res = await approveGiveawayClaimByStaff({
      client,
      guild: interaction.guild,
      claimId: claim.id,
      reviewedBy: `Staff (${interaction.user.tag})`,
    });
    await interaction.editReply({
      content: res.ok
        ? `✅ Approved Claim #${claim.id} and delivered the prize in-ticket!`
        : `⚠️ ${res.reason}`,
    });
    return;
  }

  if (action === 'reject_retry' || action === 'reject_close') {
    const res = await rejectGiveawayClaimByStaff({
      client,
      guild: interaction.guild,
      claimId: claim.id,
      actorTag: interaction.user.tag,
      reason: 'Screenshot did not verify subscription to the target YouTube channel.',
      closeAndRelease: action === 'reject_close',
    });
    await interaction.editReply({
      content: res.ok
        ? action === 'reject_close'
          ? `🗑️ Rejected Claim #${claim.id}, released the slot, and closed the ticket.`
          : `❌ Asked <@${claim.userId}> for a clearer YouTube Subscribed screenshot.`
        : `⚠️ ${res.reason}`,
    });
  }
}

export const giveawayCommand: BotCommand = {
  data: new SlashCommandBuilder()
    .setName('giveaway')
    .setDescription('Create and manage YouTube-verified key & package giveaways')
    .addSubcommand((sub) =>
      sub
        .setName('setup-channel')
        .setDescription('Create #🎉ɢɪᴠᴇᴀᴡᴀʏꜱ automatically or bind a giveaway channel')
        .addChannelOption((opt) =>
          opt
            .setName('channel')
            .setDescription('Optional existing channel to bind instead of auto-creating #🎉ɢɪᴠᴇᴀᴡᴀʏꜱ')
            .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
            .setRequired(false),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('create')
        .setDescription('Create a giveaway and post its Claim button in the giveaways channel')
        .addStringOption((opt) =>
          opt.setName('title').setDescription('Giveaway title (e.g. INDRA LOADER FREE KEYS)').setRequired(true),
        )
        .addStringOption((opt) =>
          opt
            .setName('mode')
            .setDescription('What prizes to deliver per verified user')
            .addChoices(
              { name: 'License Keys (1 key per line)', value: 'license_key' },
              { name: 'Username & Password (user:pass per line)', value: 'account_pass' },
              { name: 'Both Key + Username & Password', value: 'both' },
              { name: 'Panel Package Only (.exe/.zip link)', value: 'package_only' },
            )
            .setRequired(true),
        )
        .addStringOption((opt) =>
          opt
            .setName('prizes')
            .setDescription('Separate entries with comma or newline (e.g. KEY1,KEY2 or u1:p1,u2:p2)')
            .setRequired(false),
        )
        .addIntegerOption((opt) =>
          opt.setName('slots').setDescription('Total claim slots (optional)').setMinValue(1).setMaxValue(500),
        )
        .addStringOption((opt) =>
          opt.setName('package_url').setDescription('Optional .exe/.zip/MediaFire URL').setRequired(false),
        )
        .addStringOption((opt) =>
          opt.setName('product_slug').setDescription('Optional linked Shop product slug').setRequired(false),
        )
        .addStringOption((opt) =>
          opt
            .setName('verify_mode')
            .setDescription('How YouTube subscription screenshots are verified')
            .addChoices(
              { name: 'AI Auto-Verify + Staff Fallback (Recommended)', value: 'ai_with_fallback' },
              { name: 'Staff Manual Screenshot Approval Only', value: 'staff_only' },
              { name: 'No Verification (Instant Release)', value: 'none' },
            ),
        )
        .addStringOption((opt) =>
          opt
            .setName('delivery_target')
            .setDescription('Where verified users receive credentials & package')
            .addChoices(
              { name: 'Ticket Chat Only', value: 'ticket_only' },
              { name: 'User Direct Message (DM) Only', value: 'dm_only' },
              { name: 'Ticket Chat + DM Backup', value: 'ticket_and_dm' },
            ),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('post')
        .setDescription('Post or refresh a giveaway card in #🎉ɢɪᴠᴇᴀᴡᴀʏꜱ')
        .addStringOption((opt) =>
          opt.setName('slug').setDescription('Giveaway slug ID').setRequired(true),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('end')
        .setDescription('End a live giveaway and lock claiming')
        .addStringOption((opt) =>
          opt.setName('slug').setDescription('Giveaway slug ID').setRequired(true),
        ),
    )
    .addSubcommand((sub) => sub.setName('list').setDescription('List all configured giveaways')),
  category: 'admin',
  cooldownSeconds: 2,

  async execute(interaction, client) {
    const ctx = await ensureAdminCommand(interaction, client, {
      requireDb: true,
      deferEphemeral: true,
    });
    if (!ctx) return;

    if (!client.giveawayService || !client.guildConfigService) {
      await interaction.editReply({ content: 'Giveaway service is not initialized.' });
      return;
    }

    const sub = interaction.options.getSubcommand();
    const guildConfig = await client.guildConfigService.getConfig(ctx.guild.id);

    if (sub === 'setup-channel') {
      const picked = interaction.options.getChannel('channel');
      if (picked) {
        if (picked.type !== ChannelType.GuildText && picked.type !== ChannelType.GuildAnnouncement) {
          await interaction.editReply({ content: 'Select a text channel for giveaways.' });
          return;
        }
        await client.guildConfigService.setChannelSlot(ctx.guild.id, 'giveaway', picked.id);
        await interaction.editReply({ content: `✅ Bound <#${picked.id}> as the server Giveaways channel.` });
        return;
      }

      const ensured = await ensureGiveawayChannel(ctx.guild, client, guildConfig);
      await interaction.editReply({
        content: ensured.ok
          ? ensured.autoCreated
            ? `🎉 Auto-created read-only giveaways channel <#${ensured.channelId}>!`
            : `✅ Using existing giveaways channel <#${ensured.channelId}>.`
          : `⚠️ ${ensured.reason}`,
      });
      return;
    }

    if (sub === 'create') {
      const title = interaction.options.getString('title', true);
      const mode = interaction.options.getString('mode', true) as GiveawayPrizeMode;
      const rawPrizes = interaction.options.getString('prizes') ?? '';
      const slots = interaction.options.getInteger('slots') ?? 0;
      const packageUrl = interaction.options.getString('package_url');
      const productSlug = interaction.options.getString('product_slug');
      const verifyMode = (interaction.options.getString('verify_mode') ??
        'ai_with_fallback') as GiveawayVerifyMode;
      const deliveryTarget = (interaction.options.getString('delivery_target') ??
        'ticket_only') as GiveawayDeliveryTarget;

      const normalizedPoolText = rawPrizes.includes('\n')
        ? rawPrizes
        : rawPrizes
            .split(',')
            .map((p) => p.trim())
            .filter(Boolean)
            .join('\n');

      const created = await client.giveawayService.upsertGiveaway({
        guildId: ctx.guild.id,
        slug: title,
        title,
        prizeMode: mode,
        shareMode: 'unique_pool',
        prizePoolText: normalizedPoolText,
        maxClaims: slots > 0 ? slots : undefined,
        packageUrl,
        productSlug,
        verifyMode,
        deliveryTarget,
        requireYoutubeVerify: verifyMode !== 'none',
        channelId: guildConfig?.giveawayChannelId ?? null,
        status: 'active',
      });

      const syncRes = await syncGiveawayDiscordMessage(client, ctx.guild, created);
      await interaction.editReply({
        content: syncRes.ok
          ? `🎉 Created & posted giveaway **${created.title}** (` +
            `\`${created.slug}\`) in <#${syncRes.channelId}>! (${computeEffectiveCapacity(created)} total slots)`
          : `Saved giveaway \`${created.slug}\`, but Discord post failed: ${syncRes.reason}`,
      });
      return;
    }

    if (sub === 'post') {
      const slug = interaction.options.getString('slug', true).trim().toLowerCase();
      const giveaway = await client.giveawayService.getBySlug(ctx.guild.id, slug);
      if (!giveaway) {
        await interaction.editReply({ content: `No giveaway found with slug \`${slug}\`.` });
        return;
      }
      const syncRes = await syncGiveawayDiscordMessage(client, ctx.guild, giveaway);
      await interaction.editReply({
        content: syncRes.ok
          ? `✅ Synced giveaway **${giveaway.title}** card in <#${syncRes.channelId}>.`
          : `⚠️ ${syncRes.reason}`,
      });
      return;
    }

    if (sub === 'end') {
      const slug = interaction.options.getString('slug', true).trim().toLowerCase();
      const giveaway = await client.giveawayService.getBySlug(ctx.guild.id, slug);
      if (!giveaway) {
        await interaction.editReply({ content: `No giveaway found with slug \`${slug}\`.` });
        return;
      }
      const ended = await client.giveawayService.setStatus(ctx.guild.id, giveaway.id, 'ended');
      if (ended) {
        await syncGiveawayDiscordMessage(client, ctx.guild, ended).catch(() => undefined);
      }
      await interaction.editReply({
        content: `🔒 Ended giveaway **${giveaway.title}** (\`${giveaway.slug}\`).`,
      });
      return;
    }

    if (sub === 'list') {
      const rows = await client.giveawayService.listGiveaways(ctx.guild.id);
      if (rows.length === 0) {
        await interaction.editReply({
          content: 'No giveaways created yet. Use the Web Dashboard `/giveaways` page or `/giveaway create`.',
        });
        return;
      }
      const lines = rows.slice(0, 15).map((g) => {
        const cap = computeEffectiveCapacity(g);
        const icon = g.status === 'active' ? '🟢' : g.status === 'ended' ? '🔒' : '📝';
        return `${icon} **${truncateText(g.title, 45)}** (\`${g.slug}\`) — **${g.claimedCount}/${cap}** claimed`;
      });
      await interaction.editReply({ content: lines.join('\n') });
    }
  },
};
