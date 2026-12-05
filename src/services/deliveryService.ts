import { createHash } from 'node:crypto';
import {
  MessageFlags,
  type ButtonInteraction,
  type Guild,
  type MessageCreateOptions,
} from 'discord.js';
import { desc, eq } from 'drizzle-orm';
import type { BotDatabase } from '../db/client.js';
import {
  productDeliveries,
  type DeliveryRow,
  type OrderRow,
} from '../db/schema.js';
import type { BotClient } from '../types/bot.js';
import { buildProductDeliveryCard } from '../utils/deliveryCards.js';
import { buildSignedDownloadUrl } from '../utils/downloadToken.js';
import { logger } from '../utils/logger.js';
import { isValidHttpUrl } from '../utils/validation.js';
import { MAX_DISCORD_ATTACHMENT_BYTES, parseDbMediaUri } from './mediaService.js';
import { assignClientRoleSafely } from './orderWorkflow.js';
import type { ProductRow } from './productService.js';

export type DeliveryType = 'free_claim' | 'paid_order' | 'manual_deliver';

export class DeliveryService {
  constructor(private readonly db: BotDatabase) {}

  async recordDelivery(input: {
    readonly guildId: string;
    readonly productSlug: string;
    readonly userId: string;
    readonly deliveryType: DeliveryType;
    readonly orderId?: number | null;
    readonly ticketId?: number | null;
    readonly packageFilename?: string | null;
    readonly licenseKey?: string | null;
    readonly channelDelivered: boolean;
    readonly dmDelivered: boolean;
    readonly deliveredBy?: string | null;
  }): Promise<DeliveryRow> {
    const [row] = await this.db
      .insert(productDeliveries)
      .values({
        guildId: input.guildId,
        productSlug: input.productSlug,
        userId: input.userId,
        deliveryType: input.deliveryType,
        orderId: input.orderId ?? null,
        ticketId: input.ticketId ?? null,
        packageFilename: input.packageFilename ?? null,
        licenseKey: input.licenseKey?.trim() || null,
        channelDelivered: input.channelDelivered,
        dmDelivered: input.dmDelivered,
        deliveredBy: input.deliveredBy ?? null,
      })
      .returning();

    return row!;
  }

  async listGuildDeliveries(guildId: string, limit = 50): Promise<DeliveryRow[]> {
    return this.db
      .select()
      .from(productDeliveries)
      .where(eq(productDeliveries.guildId, guildId))
      .orderBy(desc(productDeliveries.createdAt), desc(productDeliveries.id))
      .limit(limit);
  }
}

export interface ProductDeliveryOutcome {
  readonly ok: boolean;
  readonly deliveryRow?: DeliveryRow;
  readonly channelDelivered: boolean;
  readonly dmDelivered: boolean;
  readonly ephemeralDelivered: boolean;
  readonly filename: string | null;
  readonly usedSignedLink: boolean;
  readonly grantedProductRole: boolean;
  readonly warning?: string;
  readonly error?: string;
}

function isDiscordAttachmentError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
  const code = (error as { code?: number })?.code;
  return (
    code === 40005 ||
    msg.includes('entity too large') ||
    msg.includes('asset') ||
    msg.includes('attachment') ||
    msg.includes('413')
  );
}

/**
 * Deliver a product's uploaded package (.exe/.zip/external link), license key, and role to a Discord user.
 * Supports free instant ephemeral delivery (`Get Product`) as well as paid ticket/DM delivery from Dashboard.
 */
export async function deliverProductToMember(
  client: BotClient,
  input: {
    readonly guild: Guild;
    readonly product: ProductRow;
    readonly userId: string;
    readonly deliveryType: DeliveryType;
    readonly deliveredBy: string;
    readonly order?: OrderRow | null;
    readonly ticketId?: number | null;
    readonly ticketChannelId?: string | null;
    readonly licenseKey?: string | null;
    readonly customMessage?: string | null;
    readonly overrideTarget?: string | null;
    readonly ephemeralInteraction?: ButtonInteraction;
  },
): Promise<ProductDeliveryOutcome> {
  const { guild, product, userId, deliveryType } = input;
  const guildConfig = client.guildConfigService
    ? await client.guildConfigService.getConfig(guild.id)
    : null;

  const parsedVault = parseDbMediaUri(product.packageUrl);
  const externalDownloadUrl =
    !parsedVault && typeof product.packageUrl === 'string' && isValidHttpUrl(product.packageUrl)
      ? product.packageUrl.trim()
      : null;

  let loadedBinary: { buffer: Buffer; mimeType: string; filename: string } | null = null;
  let sha256: string | null = null;
  let signedUrl: string | null = null;

  if (parsedVault) {
    if (client.mediaService) {
      loadedBinary = await client.mediaService.getMediaBinary(parsedVault.id);
    }
    if (!loadedBinary) {
      return {
        ok: false,
        channelDelivered: false,
        dmDelivered: false,
        ephemeralDelivered: false,
        filename: parsedVault.filename,
        usedSignedLink: false,
        grantedProductRole: false,
        error: `Package file "${parsedVault.filename}" was missing from Neon Vault. Re-upload it in the Shop Builder.`,
      };
    }
    sha256 = createHash('sha256').update(loadedBinary.buffer).digest('hex');
    signedUrl = buildSignedDownloadUrl(
      {
        assetId: parsedVault.id,
        guildId: guild.id,
        productSlug: product.slug,
        userId,
        ttlSeconds: deliveryType === 'free_claim' ? 24 * 3600 : 7 * 24 * 3600,
      },
      { discordToken: client.env?.DISCORD_TOKEN },
    );
  }

  const effectiveDownloadUrl = externalDownloadUrl ?? signedUrl;
  const effectiveKey = input.licenseKey?.trim() || input.order?.licenseKey?.trim() || null;
  const hasNotesOrKey = Boolean(
    product.packageNotes?.trim() || input.customMessage?.trim() || effectiveKey,
  );

  if (!loadedBinary && !effectiveDownloadUrl && !hasNotesOrKey) {
    return {
      ok: false,
      channelDelivered: false,
      dmDelivered: false,
      ephemeralDelivered: false,
      filename: null,
      usedSignedLink: false,
      grantedProductRole: false,
      error: `No download file or delivery notes are configured yet for **${product.title}**.`,
    };
  }

  // Grant product-specific Discord role if configured (in addition to global @CLIENTS handled by orders).
  let grantedProductRole = false;
  let roleWarning: string | undefined;
  if (product.grantRoleId) {
    const roleRes = await assignClientRoleSafely(
      guild,
      userId,
      product.grantRoleId,
      `SANU Product Delivery (${product.slug} • ${deliveryType})`,
    );
    if (roleRes.ok) {
      grantedProductRole = true;
    } else {
      roleWarning = roleRes.message;
    }
  }

  const reqChannelId = guildConfig?.guideChannels['requirements'];
  const guideChannelUrl = reqChannelId
    ? `https://discord.com/channels/${guild.id}/${reqChannelId}`
    : null;

  const targetSetting = (input.overrideTarget || product.deliveryTarget || 'auto').toLowerCase();
  const canAttachInDiscord = Boolean(
    loadedBinary && loadedBinary.buffer.byteLength <= MAX_DISCORD_ATTACHMENT_BYTES,
  );

  // If file is > 9.5 MB and no public URL was detected, fail gracefully with clear fix message.
  if (loadedBinary && !canAttachInDiscord && !effectiveDownloadUrl) {
    return {
      ok: false,
      channelDelivered: false,
      dmDelivered: false,
      ephemeralDelivered: false,
      filename: loadedBinary.filename,
      usedSignedLink: false,
      grantedProductRole,
      error: `"${loadedBinary.filename}" (${(loadedBinary.buffer.byteLength / (1024 * 1024)).toFixed(1)} MB) exceeds Discord's 9.5 MB bot upload cap and PUBLIC_URL/RENDER_EXTERNAL_URL is not configured for signed web downloads.`,
    };
  }

  const buildPayload = (withAttachment: boolean, pingUser: boolean): MessageCreateOptions => {
    const card = buildProductDeliveryCard({
      guildName: guild.name,
      product,
      userId,
      deliveryType,
      filename: loadedBinary?.filename ?? (externalDownloadUrl ? 'External Build' : null),
      byteSize: loadedBinary?.buffer.byteLength ?? null,
      sha256,
      attachInDiscord: withAttachment && canAttachInDiscord,
      attachmentName: loadedBinary?.filename ?? null,
      downloadUrl: effectiveDownloadUrl,
      order: input.order,
      licenseKey: effectiveKey,
      customMessage: input.customMessage,
      grantedProductRole: grantedProductRole ? product.grantRoleId : null,
      guideChannelUrl,
      pingUser,
    });

    const files =
      withAttachment && canAttachInDiscord && loadedBinary
        ? [{ attachment: loadedBinary.buffer, name: loadedBinary.filename }]
        : undefined;

    return {
      ...card,
      ...(files ? { files } : {}),
      allowedMentions: pingUser ? { users: [userId] } : { parse: [] },
    };
  };

  let ephemeralDelivered = false;
  let channelDelivered = false;
  let dmDelivered = false;
  let usedSignedLink = Boolean(!canAttachInDiscord && effectiveDownloadUrl);
  const warnings: string[] = [];
  if (roleWarning) warnings.push(roleWarning);

  // Path 1: Free Claim in-channel Ephemeral Reply (+ optional DM copy)
  if (input.ephemeralInteraction) {
    try {
      const payload = buildPayload(canAttachInDiscord, false);
      await input.ephemeralInteraction.editReply({
        ...payload,
        flags: MessageFlags.IsComponentsV2,
      });
      ephemeralDelivered = true;
    } catch (err) {
      if (isDiscordAttachmentError(err) && effectiveDownloadUrl) {
        usedSignedLink = true;
        const linkOnly = buildPayload(false, false);
        await input.ephemeralInteraction.editReply({
          ...linkOnly,
          flags: MessageFlags.IsComponentsV2,
        });
        ephemeralDelivered = true;
      } else {
        throw err;
      }
    }

    if (targetSetting === 'ephemeral_and_dm' || targetSetting === 'dm_only' || targetSetting === 'ticket_and_dm') {
      dmDelivered = await trySendDmDelivery(guild, userId, buildPayload, canAttachInDiscord, Boolean(effectiveDownloadUrl));
      if (!dmDelivered) {
        warnings.push('User has server DMs disabled; delivered privately in channel.');
      }
    }
  } else {
    // Path 2: Paid Order / Manual Dashboard Delivery -> Ticket Channel and/or DM
    if (targetSetting === 'none') {
      return {
        ok: true,
        channelDelivered: false,
        dmDelivered: false,
        ephemeralDelivered: false,
        filename: loadedBinary?.filename ?? null,
        usedSignedLink: false,
        grantedProductRole,
      };
    }

    // Resolve ticket channel (explicit override OR most recent open ticket for this user + product)
    let resolvedTicketChannelId = input.ticketChannelId ?? null;
    if (!resolvedTicketChannelId && client.ticketService && targetSetting !== 'dm_only') {
      const openTickets = await client.ticketService.listOpenTicketsForUser(guild.id, userId);
      const matching =
        openTickets.find((t) => t.productSlug === product.slug && t.channelId !== 'pending') ??
        openTickets.find((t) => t.channelId !== 'pending');
      if (matching) {
        resolvedTicketChannelId = matching.channelId;
      }
    }

    const shouldSendTicket =
      resolvedTicketChannelId !== null &&
      (targetSetting === 'auto' || targetSetting === 'ticket_and_dm' || targetSetting === 'ticket_only');

    if (shouldSendTicket && resolvedTicketChannelId) {
      try {
        const ch = await guild.channels.fetch(resolvedTicketChannelId).catch(() => null);
        if (ch && ch.isTextBased() && 'send' in ch) {
          try {
            await ch.send(buildPayload(canAttachInDiscord, true));
            channelDelivered = true;
          } catch (err) {
            if (isDiscordAttachmentError(err) && effectiveDownloadUrl) {
              usedSignedLink = true;
              await ch.send(buildPayload(false, true));
              channelDelivered = true;
            } else {
              throw err;
            }
          }
        }
      } catch (err) {
        logger.warn('Delivery', `Failed channel delivery in ${resolvedTicketChannelId}`, err);
        warnings.push(`Ticket channel send failed: ${err instanceof Error ? err.message : 'unknown error'}`);
      }
    }

    const shouldSendDm =
      targetSetting === 'dm_only' ||
      targetSetting === 'ticket_and_dm' ||
      targetSetting === 'ephemeral_and_dm' ||
      (targetSetting === 'auto' && !channelDelivered);

    if (shouldSendDm) {
      dmDelivered = await trySendDmDelivery(
        guild,
        userId,
        buildPayload,
        canAttachInDiscord,
        Boolean(effectiveDownloadUrl),
      );
      if (!dmDelivered) {
        warnings.push(
          channelDelivered
            ? 'Buyer has DMs disabled (product delivered in ticket channel).'
            : 'Could not DM buyer (DMs disabled) and no open ticket channel was found.',
        );
      }
    }

    if (!channelDelivered && !dmDelivered) {
      return {
        ok: false,
        channelDelivered: false,
        dmDelivered: false,
        ephemeralDelivered: false,
        filename: loadedBinary?.filename ?? null,
        usedSignedLink,
        grantedProductRole,
        warning: warnings.join(' ') || undefined,
        error:
          warnings.join(' ') ||
          'Could not reach buyer in DMs or any open ticket channel.',
      };
    }
  }

  let deliveryRow: DeliveryRow | undefined;
  if (client.deliveryService) {
    deliveryRow = await client.deliveryService.recordDelivery({
      guildId: guild.id,
      productSlug: product.slug,
      userId,
      deliveryType,
      orderId: input.order?.id ?? null,
      ticketId: input.ticketId ?? input.order?.ticketId ?? null,
      packageFilename: loadedBinary?.filename ?? (externalDownloadUrl ? 'external-link' : null),
      licenseKey: effectiveKey,
      channelDelivered: channelDelivered || ephemeralDelivered,
      dmDelivered,
      deliveredBy: input.deliveredBy,
    });
  }

  return {
    ok: true,
    deliveryRow,
    channelDelivered,
    dmDelivered,
    ephemeralDelivered,
    filename: loadedBinary?.filename ?? (externalDownloadUrl ? 'external-link' : null),
    usedSignedLink,
    grantedProductRole,
    ...(warnings.length > 0 ? { warning: warnings.join(' ') } : {}),
  };
}

async function trySendDmDelivery(
  guild: Guild,
  userId: string,
  buildPayload: (withAttachment: boolean, pingUser: boolean) => MessageCreateOptions,
  canAttach: boolean,
  hasFallbackUrl: boolean,
): Promise<boolean> {
  try {
    const member = await guild.members.fetch(userId).catch(() => null);
    const user = member?.user ?? (await guild.client.users.fetch(userId).catch(() => null));
    if (!user) return false;

    const dmChannel = await user.createDM();
    try {
      await dmChannel.send(buildPayload(canAttach, false));
      return true;
    } catch (err) {
      if (isDiscordAttachmentError(err) && hasFallbackUrl) {
        await dmChannel.send(buildPayload(false, false));
        return true;
      }
      return false;
    }
  } catch {
    return false;
  }
}
