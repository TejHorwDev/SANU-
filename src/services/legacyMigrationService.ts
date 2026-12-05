import {
  ComponentType,
  MessageFlags,
  MessageType,
  type GuildTextBasedChannel,
  type Message,
} from 'discord.js';
import { loadWelcomeConfig, resolveWelcomeMediaForDispatch } from '../events/guildMemberAdd.js';
import type { BotClient } from '../types/bot.js';
import { buildComponentsV2Message, INDRA_COLORS, type CardBlock } from '../utils/cardBuilder.js';
import { buildWelcomeCard, isMediaUrlAllowed, type WelcomePanelConfig } from '../utils/landingCards.js';
import { logger } from '../utils/logger.js';
import { buildClientReviewCard } from '../utils/phase4Cards.js';
import { toSlug, truncateText } from '../utils/validation.js';
import { applyAndSyncGlobalAccentColor } from './discordSyncService.js';
import { detectServerMappings, extractGuildEntities } from './guildConfigService.js';
import { parseOrderDuration } from './orderService.js';
import type { ProductRow } from './productService.js';
import {
  assignClientRoleSafely,
  loadReviewPanelConfig,
  postPaymentProofMessage,
  REVIEW_PANEL_KEY,
  runOrderExpirySweep,
  syncReviewPanelInPlace,
} from './orderWorkflow.js';

export type LegacyMigrationMode = 'proofs' | 'reviews' | 'general' | 'welcome';

export interface LegacyMediaCandidate {
  readonly url: string;
  readonly filename: string;
  readonly mimeType: string;
}

export interface LegacyMessageSnapshot {
  readonly id: string;
  readonly authorId: string;
  readonly authorTag: string;
  readonly authorAvatarUrl: string | null;
  readonly authorBot: boolean;
  readonly createdAt: Date;
  readonly content: string;
  readonly embeds: readonly {
    readonly title?: string | null;
    readonly description?: string | null;
    readonly authorName?: string | null;
    readonly footerText?: string | null;
    readonly imageUrl?: string | null;
    readonly thumbnailUrl?: string | null;
    readonly fields: readonly { readonly name: string; readonly value: string }[];
  }[];
  readonly attachments: readonly LegacyMediaCandidate[];
  readonly isAlreadySanuCard: boolean;
  readonly messageType?: number;
}

export interface ParsedLegacyProof {
  readonly sourceMessageId: string;
  readonly createdAt: Date;
  readonly buyerUserId: string | null;
  readonly anonymous: boolean;
  readonly productSlug: string;
  readonly productTitle: string;
  readonly planLabel: string;
  readonly amountText: string | null;
  readonly paymentMethod: string | null;
  readonly notes: string | null;
  readonly verifiedByTag: string;
  readonly media: readonly LegacyMediaCandidate[];
}

export interface ParsedLegacyReview {
  readonly sourceMessageId: string;
  readonly createdAt: Date;
  readonly userId: string;
  readonly authorName: string;
  readonly authorAvatarUrl: string | null;
  readonly productSlug: string;
  readonly productTitle: string;
  readonly rating: number;
  readonly comment: string;
  readonly verifiedBuyer: boolean;
}

export interface ParsedLegacyGeneral {
  readonly sourceMessageId: string;
  readonly createdAt: Date;
  readonly authorTag: string;
  readonly title: string;
  readonly body: string;
  readonly media: readonly LegacyMediaCandidate[];
}

export interface ParsedLegacyWelcome {
  readonly sourceMessageId: string;
  readonly joinedAt: Date;
  readonly userId: string | null;
  readonly usernameHint: string;
  readonly avatarUrl: string | null;
}

const IMAGE_VIDEO_URL_RE = /https?:\/\/[^\s<>()]+?\.(?:gif|png|jpg|jpeg|webp|mp4|mov|webm)(?:\?[^\s<>()]*)?/gi;
const MENTION_ID_RE = /<@!?(\d{17,20})>/g;
const RAW_SNOWFLAKE_RE = /\b(\d{17,20})\b/g;
const AMOUNT_RE = /(?:[₹$€£]|USD|INR|NPR|EUR|GBP|USDT)\s*[\d,]+(?:\.\d{1,2})?|[\d,]+(?:\.\d{1,2})?\s*(?:USD|INR|NPR|EUR|GBP|USDT|rs\.?)\b/i;
const METHOD_RE = /\b(UPI|PayPal|Binance|Crypto|BTC|LTC|ETH|USDT|Wise|CashApp|GPay|Google\s*Pay|PhonePe|Paytm|Khalti|eSewa|Esewa|Card|Credit\s*Card|Debit\s*Card|Bank\s*Transfer|Remit|Stripe|Razorpay)\b/i;

function guessMimeFromFilename(filename: string, fallback = 'image/png'): string {
  const lower = filename.toLowerCase().split('?')[0] ?? '';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.mp4')) return 'video/mp4';
  if (lower.endsWith('.webm')) return 'video/webm';
  if (lower.endsWith('.mov')) return 'video/quicktime';
  if (lower.endsWith('.png')) return 'image/png';
  return fallback;
}

function filenameFromUrl(url: string, fallbackName = 'legacy-media.png'): string {
  try {
    const parsed = new URL(url);
    const segment = parsed.pathname.split('/').pop();
    if (segment && /\.[a-z0-9]{2,5}$/i.test(segment)) {
      return segment.slice(0, 64);
    }
  } catch {
    // fallback below
  }
  return fallbackName;
}

export function messageToLegacySnapshot(msg: Message, botUserId?: string): LegacyMessageSnapshot {
  const hasV2Container =
    msg.flags?.has(MessageFlags.IsComponentsV2) ||
    (Array.isArray(msg.components) && msg.components.some((c) => c.type === ComponentType.Container));

  const isOwnSanuV2 = Boolean(hasV2Container && botUserId && msg.author.id === botUserId);

  const embeds = msg.embeds.map((e) => ({
    title: e.title ?? null,
    description: e.description ?? null,
    authorName: e.author?.name ?? null,
    footerText: e.footer?.text ?? null,
    imageUrl: e.image?.url ?? null,
    thumbnailUrl: e.thumbnail?.url ?? null,
    fields: e.fields.map((f) => ({ name: f.name, value: f.value })),
  }));

  const attachments: LegacyMediaCandidate[] = [];
  for (const att of msg.attachments.values()) {
    const mime = att.contentType || guessMimeFromFilename(att.name ?? att.url);
    if (mime.startsWith('image/') || mime.startsWith('video/')) {
      attachments.push({
        url: att.url,
        filename: att.name || filenameFromUrl(att.url),
        mimeType: mime,
      });
    }
  }

  return {
    id: msg.id,
    authorId: msg.author.id,
    authorTag: msg.author.tag || msg.author.username,
    authorAvatarUrl: msg.author.displayAvatarURL({ extension: 'png', size: 256 }),
    authorBot: msg.author.bot,
    createdAt: msg.createdAt,
    content: msg.content ?? '',
    embeds,
    attachments,
    isAlreadySanuCard: isOwnSanuV2,
    messageType: msg.type,
  };
}

function flattenSnapshotText(snapshot: LegacyMessageSnapshot): string {
  const parts: string[] = [];
  if (snapshot.content.trim()) parts.push(snapshot.content.trim());
  for (const e of snapshot.embeds) {
    if (e.authorName) parts.push(e.authorName);
    if (e.title) parts.push(e.title);
    if (e.description) parts.push(e.description);
    for (const f of e.fields) {
      parts.push(`${f.name}: ${f.value}`);
    }
    if (e.footerText) parts.push(e.footerText);
  }
  return parts.join('\n').trim();
}

export function extractMediaCandidates(snapshot: LegacyMessageSnapshot): LegacyMediaCandidate[] {
  const seen = new Set<string>();
  const out: LegacyMediaCandidate[] = [];

  const push = (url: string | null | undefined, filename?: string, mimeType?: string) => {
    if (!url || !isMediaUrlAllowed(url)) return;
    const baseKey = url.split('?')[0] ?? url;
    if (seen.has(baseKey)) return;
    seen.add(baseKey);
    const fname = filename || filenameFromUrl(url);
    out.push({
      url,
      filename: fname,
      mimeType: mimeType || guessMimeFromFilename(fname),
    });
  };

  for (const att of snapshot.attachments) {
    push(att.url, att.filename, att.mimeType);
  }
  for (const e of snapshot.embeds) {
    push(e.imageUrl);
    push(e.thumbnailUrl);
  }
  const urlHits = snapshot.content.match(IMAGE_VIDEO_URL_RE) ?? [];
  for (const url of urlHits) {
    push(url);
  }
  return out;
}

function findFieldValue(snapshot: LegacyMessageSnapshot, pattern: RegExp): string | null {
  for (const e of snapshot.embeds) {
    for (const f of e.fields) {
      if (pattern.test(f.name) && f.value.trim()) {
        return f.value.trim();
      }
    }
  }
  return null;
}

function matchProductInText(
  rawText: string,
  catalog: readonly ProductRow[],
  fallbackSlug = 'general',
): { slug: string; title: string } {
  const lower = rawText.toLowerCase();
  for (const prod of catalog) {
    if (lower.includes(prod.slug.toLowerCase()) || lower.includes(prod.title.toLowerCase())) {
      return { slug: prod.slug, title: prod.title };
    }
  }
  const slugLine = rawText.match(/(?:product|item|cheat|package|tool)\s*[:\-]\s*([^\n,|]+)/i);
  if (slugLine?.[1]) {
    const clean = slugLine[1].replace(/[*`]/g, '').trim();
    if (clean.length >= 2) {
      return {
        slug: toSlug(clean) || fallbackSlug,
        title: truncateText(clean, 80),
      };
    }
  }
  const fallback = catalog.find((p) => p.slug === fallbackSlug);
  return {
    slug: fallbackSlug,
    title: fallback?.title ?? (fallbackSlug === 'general' ? 'Legacy Verified Order' : fallbackSlug.toUpperCase()),
  };
}

function extractFirstMemberId(text: string, botUserId?: string): string | null {
  for (const m of text.matchAll(MENTION_ID_RE)) {
    const id = m[1];
    if (id && id !== botUserId) return id;
  }
  for (const m of text.matchAll(RAW_SNOWFLAKE_RE)) {
    const id = m[1];
    if (id && id !== botUserId) return id;
  }
  return null;
}

export function parseLegacyProofMessage(
  snapshot: LegacyMessageSnapshot,
  catalog: readonly ProductRow[],
  botUserId?: string,
  fallbackSlug = 'legacy-order',
): ParsedLegacyProof | null {
  const fullText = flattenSnapshotText(snapshot);
  const media = extractMediaCandidates(snapshot);
  if (!fullText && media.length === 0) {
    return null;
  }

  const buyerField = findFieldValue(snapshot, /client|buyer|customer|member|user/i);
  const isAnon = /\banonymous\b/i.test(buyerField || fullText);
  let buyerUserId = isAnon
    ? null
    : extractFirstMemberId(buyerField || fullText, botUserId) ??
      (!snapshot.authorBot && snapshot.authorId !== botUserId ? snapshot.authorId : null);

  if (buyerUserId && /\banonymous\b/i.test(buyerField ?? '')) {
    buyerUserId = null;
  }

  const matchedProduct = matchProductInText(fullText, catalog, fallbackSlug);

  const planField = findFieldValue(snapshot, /plan|tier|duration|subscription|sub\b/i);
  const planMatch =
    planField ||
    fullText.match(/(?:plan|tier|duration)\s*[:\-]\s*([^\n|]+)/i)?.[1] ||
    fullText.match(/\b(\d+\s*(?:days?|weeks?|months?|years?)|lifetime|permanent|weekly|monthly|yearly)\b/i)?.[1];
  const planLabel = truncateText((planMatch || 'Verified Order').replace(/[*`]/g, '').trim(), 100);

  const amountField = findFieldValue(snapshot, /amount|price|paid|total|cost/i);
  const amountText =
    amountField?.replace(/[*`]/g, '').trim() ||
    fullText.match(AMOUNT_RE)?.[0]?.trim() ||
    null;

  const methodField = findFieldValue(snapshot, /method|via|payment|gateway/i);
  const paymentMethod =
    methodField?.replace(/[*`]/g, '').trim() ||
    fullText.match(METHOD_RE)?.[0]?.trim() ||
    null;

  const cleanContentNotes = snapshot.content
    .replace(IMAGE_VIDEO_URL_RE, '')
    .replace(/\s+/g, ' ')
    .trim();
  const embedDesc = snapshot.embeds.map((e) => e.description).filter(Boolean).join('\n').trim();
  const notesSource = cleanContentNotes || embedDesc;
  const notes =
    notesSource && notesSource.length >= 3
      ? truncateText(notesSource, 450)
      : null;

  return {
    sourceMessageId: snapshot.id,
    createdAt: snapshot.createdAt,
    buyerUserId,
    anonymous: isAnon || !buyerUserId,
    productSlug: matchedProduct.slug,
    productTitle: matchedProduct.title,
    planLabel,
    amountText: amountText ? truncateText(amountText, 60) : null,
    paymentMethod: paymentMethod ? truncateText(paymentMethod, 60) : null,
    notes,
    verifiedByTag: snapshot.authorBot ? 'Legacy Archive' : snapshot.authorTag,
    media,
  };
}

export function parseLegacyReviewMessage(
  snapshot: LegacyMessageSnapshot,
  catalog: readonly ProductRow[],
  botUserId?: string,
  fallbackSlug = 'general',
): ParsedLegacyReview | null {
  const fullText = flattenSnapshotText(snapshot);
  if (!fullText || fullText.length < 3) {
    return null;
  }

  const reviewerField = findFieldValue(snapshot, /reviewer|author|client|buyer|user|member/i);
  const mentionedUser = extractFirstMemberId(reviewerField || fullText, botUserId);
  const userId = !snapshot.authorBot ? snapshot.authorId : (mentionedUser ?? snapshot.authorId);

  // Extract rating 1..5 cleanly
  const starEmojis = (fullText.match(/[⭐★]/g) ?? []).length;
  const slashRating = fullText.match(/\b([1-5])(?:\.\d)?\s*\/\s*5\b/)?.[1];
  const explicitRating = fullText.match(/(?:rating|stars?)\s*[:\-]\s*([1-5])\b/i)?.[1];
  let rating = 5;
  if (starEmojis >= 1 && starEmojis <= 5) {
    rating = starEmojis;
  } else if (slashRating) {
    rating = Number.parseInt(slashRating, 10);
  } else if (explicitRating) {
    rating = Number.parseInt(explicitRating, 10);
  }

  const matchedProduct = matchProductInText(fullText, catalog, fallbackSlug);

  // Build readable quote from embed description or user message content
  const quoteSource =
    snapshot.embeds.map((e) => e.description).filter(Boolean).join('\n').trim() ||
    snapshot.content.trim() ||
    fullText;

  const cleanedQuote = quoteSource
    .replace(/^<@!?\d{17,20}>\s*/g, '')
    .replace(/^[⭐★\s]{1,10}/g, '')
    .trim();

  const finalComment = truncateText(cleanedQuote || quoteSource, 1100);
  if (!finalComment) return null;

  return {
    sourceMessageId: snapshot.id,
    createdAt: snapshot.createdAt,
    userId,
    authorName: snapshot.authorBot && mentionedUser ? `Member ${mentionedUser}` : snapshot.authorTag,
    authorAvatarUrl: snapshot.authorBot ? null : snapshot.authorAvatarUrl,
    productSlug: matchedProduct.slug,
    productTitle: matchedProduct.title,
    rating: Math.min(5, Math.max(1, rating)),
    comment: finalComment,
    verifiedBuyer: true,
  };
}

export function parseLegacyGeneralMessage(snapshot: LegacyMessageSnapshot): ParsedLegacyGeneral | null {
  const media = extractMediaCandidates(snapshot);
  const embedTitle = snapshot.embeds.map((e) => e.title).find(Boolean)?.trim();
  const contentClean = snapshot.content.replace(IMAGE_VIDEO_URL_RE, '').trim();
  const embedBodies = snapshot.embeds
    .flatMap((e) => [
      e.description?.trim(),
      ...e.fields.map((f) => `• **${f.name}:** ${f.value}`),
    ])
    .filter((line): line is string => Boolean(line))
    .join('\n');

  const combinedBody = [contentClean, embedBodies].filter(Boolean).join('\n\n').trim();
  if (!combinedBody && media.length === 0) {
    return null;
  }

  const firstLine = combinedBody.split('\n')[0]?.replace(/^#+\s*/, '').trim();
  const title = truncateText(
    embedTitle || (firstLine && firstLine.length <= 90 ? firstLine : '') || 'SERVER SHOWCASE',
    140,
  );

  let body = combinedBody;
  if (!embedTitle && firstLine && firstLine.length <= 90 && combinedBody.includes('\n')) {
    body = combinedBody.slice(combinedBody.indexOf('\n') + 1).trim();
  }

  return {
    sourceMessageId: snapshot.id,
    createdAt: snapshot.createdAt,
    authorTag: snapshot.authorTag,
    title,
    body: truncateText(body || '_Media Archive_', 3000),
    media,
  };
}

export function parseLegacyWelcomeMessage(
  snapshot: LegacyMessageSnapshot,
  botUserId?: string,
): ParsedLegacyWelcome | null {
  if (snapshot.messageType === MessageType.UserJoin) {
    return {
      sourceMessageId: snapshot.id,
      joinedAt: snapshot.createdAt,
      userId: snapshot.authorId,
      usernameHint: snapshot.authorTag,
      avatarUrl: snapshot.authorAvatarUrl,
    };
  }

  const fullText = flattenSnapshotText(snapshot);
  if (!fullText && !snapshot.authorTag) {
    return null;
  }

  const mentionedId = extractFirstMemberId(fullText, botUserId);
  const avatarFromEmbed =
    snapshot.embeds.map((e) => e.thumbnailUrl).find((u) => Boolean(u && isMediaUrlAllowed(u))) ??
    snapshot.embeds
      .map((e) => e.imageUrl)
      .find((u) => Boolean(u && u.includes('/avatars/'))) ??
    null;

  if (mentionedId) {
    const cleanNameMatch = fullText.match(/welcome(?:\s+to\s+[^,!\n]+)?[,\s!]+@?([a-zA-Z0-9_.-]{2,32})/i);
    const authorNameHint = snapshot.embeds.map((e) => e.authorName).find(Boolean)?.trim();
    return {
      sourceMessageId: snapshot.id,
      joinedAt: snapshot.createdAt,
      userId: mentionedId,
      usernameHint: authorNameHint || cleanNameMatch?.[1] || `Member ${mentionedId}`,
      avatarUrl: avatarFromEmbed,
    };
  }

  if (!snapshot.authorBot && snapshot.authorId !== botUserId && /\b(welcome|joined|hello|hey|hi)\b/i.test(fullText)) {
    return {
      sourceMessageId: snapshot.id,
      joinedAt: snapshot.createdAt,
      userId: snapshot.authorId,
      usernameHint: snapshot.authorTag,
      avatarUrl: snapshot.authorAvatarUrl ?? avatarFromEmbed,
    };
  }

  const embedAuthorHint = snapshot.embeds.map((e) => e.authorName).find(Boolean)?.trim();
  const textNameMatch = fullText.match(
    /(?:welcome(?:\s+to\s+[^,!\n]+)?[,\s!]+|joined\s+(?:the\s+server)?[,:\s]+)@?([a-zA-Z0-9_.-]{2,32})/i,
  );
  const usernameHint = embedAuthorHint || textNameMatch?.[1]?.trim() || '';
  if (!usernameHint) {
    return null;
  }

  return {
    sourceMessageId: snapshot.id,
    joinedAt: snapshot.createdAt,
    userId: null,
    usernameHint,
    avatarUrl: avatarFromEmbed,
  };
}

async function fetchMessagesChronological(
  channel: GuildTextBasedChannel,
  limit: number,
  includeJoinMessages = false,
): Promise<Message[]> {
  const safeLimit = Math.max(1, Math.min(250, limit));
  const collected: Message[] = [];
  let beforeId: string | undefined;

  while (collected.length < safeLimit) {
    const batchSize = Math.min(100, safeLimit - collected.length);
    const batch = await channel.messages.fetch({
      limit: batchSize,
      ...(beforeId ? { before: beforeId } : {}),
    });
    if (batch.size === 0) break;

    const values = [...batch.values()];
    collected.push(...values);
    beforeId = values[values.length - 1]?.id;
    if (batch.size < batchSize) break;
  }

  return collected
    .filter(
      (m) =>
        m.type === MessageType.Default ||
        m.type === MessageType.Reply ||
        (includeJoinMessages && m.type === MessageType.UserJoin),
    )
    .sort((a, b) => a.createdTimestamp - b.createdTimestamp);
}

async function ingestMediaToNeon(
  client: BotClient,
  guildId: string,
  candidates: readonly LegacyMediaCandidate[],
  tag: string,
): Promise<string[]> {
  if (!client.mediaService || candidates.length === 0) {
    return [];
  }
  const savedUris: string[] = [];

  for (const candidate of candidates.slice(0, 4)) {
    try {
      const res = await fetch(candidate.url, { signal: AbortSignal.timeout(12_000) });
      if (!res.ok) continue;
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.byteLength === 0 || buf.byteLength > 9_500_000) continue;

      const contentType = res.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase();
      const mimeType =
        contentType && (contentType.startsWith('image/') || contentType.startsWith('video/'))
          ? contentType
          : candidate.mimeType;

      const saved = await client.mediaService.saveMedia({
        guildId,
        filename: candidate.filename,
        mimeType,
        buffer: buf,
        tag,
      });
      savedUris.push(saved.uri);
    } catch (error) {
      logger.warn('LegacyMigration', `Failed downloading legacy media ${candidate.url}`, error);
    }
  }

  return savedUris;
}

async function deleteLegacyMessagesSafely(
  channel: GuildTextBasedChannel,
  messagesToDelete: readonly Message[],
): Promise<number> {
  if (messagesToDelete.length === 0) return 0;

  const cutoffMs = Date.now() - 13.5 * 24 * 60 * 60 * 1000;
  const recent = messagesToDelete.filter((m) => m.createdTimestamp > cutoffMs);
  const older = messagesToDelete.filter((m) => m.createdTimestamp <= cutoffMs);
  let deletedCount = 0;

  if ('bulkDelete' in channel && typeof channel.bulkDelete === 'function' && recent.length > 0) {
    for (let i = 0; i < recent.length; i += 95) {
      const slice = recent.slice(i, i + 95);
      if (slice.length === 1) {
        const ok = await slice[0]!.delete().then(() => true).catch(() => false);
        if (ok) deletedCount++;
      } else {
        const res = await channel.bulkDelete(slice, true).catch(() => null);
        deletedCount += res ? res.size : 0;
      }
    }
  } else {
    for (const msg of recent) {
      const ok = await msg.delete().then(() => true).catch(() => false);
      if (ok) deletedCount++;
    }
  }

  for (const msg of older) {
    const ok = await msg.delete().then(() => true).catch(() => false);
    if (ok) deletedCount++;
    await new Promise((resolve) => setTimeout(resolve, 900));
  }

  return deletedCount;
}

export interface LegacyScanPreviewItem {
  readonly sourceMessageId: string;
  readonly authorTag: string;
  readonly createdAt: string;
  readonly alreadySanuCard: boolean;
  readonly summary: string;
  readonly productSlug: string;
  readonly userId: string | null;
  readonly rating?: number;
  readonly amountText?: string | null;
  readonly paymentMethod?: string | null;
  readonly mediaCount: number;
}

export async function previewLegacyChannelMigration(
  client: BotClient,
  input: {
    guildId: string;
    mode: LegacyMigrationMode;
    sourceChannelId?: string | null;
    limit?: number;
    defaultProductSlug?: string;
    includeAlreadyStyled?: boolean;
  },
) {
  const guildConfig = await client.guildConfigService?.getConfig(input.guildId);
  const channelId =
    input.sourceChannelId ||
    (input.mode === 'proofs'
      ? guildConfig?.paymentProofChannelId
      : input.mode === 'reviews'
        ? guildConfig?.reviewChannelId
        : input.mode === 'welcome'
          ? guildConfig?.welcomeChannelId
          : null);

  if (!channelId) {
    throw new Error(`No source channel selected or mapped for "${input.mode}".`);
  }

  const guild = client.guilds.cache.get(input.guildId) ?? (await client.guilds.fetch(input.guildId));
  const channel = await guild.channels.fetch(channelId).catch(() => null);
  if (!channel || !channel.isTextBased() || !('messages' in channel)) {
    throw new Error(`Channel <#${channelId}> is not readable.`);
  }

  const catalog = input.mode === 'welcome' ? [] : (await client.productService?.listProducts(input.guildId)) ?? [];
  const rawMessages = await fetchMessagesChronological(channel, input.limit ?? 100, input.mode === 'welcome');
  const botId = client.user?.id;
  const fallbackSlug = toSlug(input.defaultProductSlug ?? '') || catalog[0]?.slug || (input.mode === 'reviews' ? 'general' : 'legacy-order');

  const items: LegacyScanPreviewItem[] = [];
  let skippedAlreadyStyled = 0;
  let skippedUnparseable = 0;

  for (const msg of rawMessages) {
    const snap = messageToLegacySnapshot(msg, botId);
    if (snap.isAlreadySanuCard && !input.includeAlreadyStyled) {
      skippedAlreadyStyled++;
      continue;
    }

    if (input.mode === 'proofs') {
      const parsed = parseLegacyProofMessage(snap, catalog, botId, fallbackSlug);
      if (!parsed) {
        skippedUnparseable++;
        continue;
      }
      items.push({
        sourceMessageId: parsed.sourceMessageId,
        authorTag: snap.authorTag,
        createdAt: parsed.createdAt.toISOString(),
        alreadySanuCard: snap.isAlreadySanuCard,
        summary: `${parsed.productTitle} — ${parsed.planLabel}`,
        productSlug: parsed.productSlug,
        userId: parsed.buyerUserId,
        amountText: parsed.amountText,
        paymentMethod: parsed.paymentMethod,
        mediaCount: parsed.media.length,
      });
    } else if (input.mode === 'reviews') {
      const parsed = parseLegacyReviewMessage(snap, catalog, botId, fallbackSlug);
      if (!parsed) {
        skippedUnparseable++;
        continue;
      }
      items.push({
        sourceMessageId: parsed.sourceMessageId,
        authorTag: parsed.authorName,
        createdAt: parsed.createdAt.toISOString(),
        alreadySanuCard: snap.isAlreadySanuCard,
        summary: truncateText(parsed.comment, 90),
        productSlug: parsed.productSlug,
        userId: parsed.userId,
        rating: parsed.rating,
        mediaCount: 0,
      });
    } else if (input.mode === 'welcome') {
      const parsed = parseLegacyWelcomeMessage(snap, botId);
      if (!parsed) {
        skippedUnparseable++;
        continue;
      }
      items.push({
        sourceMessageId: parsed.sourceMessageId,
        authorTag: parsed.usernameHint,
        createdAt: parsed.joinedAt.toISOString(),
        alreadySanuCard: snap.isAlreadySanuCard,
        summary: parsed.userId ? `Welcome member (${parsed.usernameHint})` : `Welcome @${parsed.usernameHint}`,
        productSlug: 'welcome',
        userId: parsed.userId,
        mediaCount: 0,
      });
    } else {
      const parsed = parseLegacyGeneralMessage(snap);
      if (!parsed) {
        skippedUnparseable++;
        continue;
      }
      items.push({
        sourceMessageId: parsed.sourceMessageId,
        authorTag: parsed.authorTag,
        createdAt: parsed.createdAt.toISOString(),
        alreadySanuCard: snap.isAlreadySanuCard,
        summary: `${parsed.title} — ${truncateText(parsed.body, 70)}`,
        productSlug: 'general',
        userId: snap.authorId,
        mediaCount: parsed.media.length,
      });
    }
  }

  return {
    ok: true,
    mode: input.mode,
    channelId,
    channelName: 'name' in channel ? channel.name : channelId,
    totalScanned: rawMessages.length,
    parseableCount: items.length,
    skippedAlreadyStyled,
    skippedUnparseable,
    items,
  };
}

export async function executeLegacyChannelMigration(
  client: BotClient,
  input: {
    guildId: string;
    mode: LegacyMigrationMode;
    sourceChannelId?: string | null;
    targetChannelId?: string | null;
    limit?: number;
    defaultProductSlug?: string;
    deleteOriginals?: boolean;
    saveMediaToNeon?: boolean;
    createOrdersFromProofs?: boolean;
    includeAlreadyStyled?: boolean;
  },
) {
  const guildConfig = await client.guildConfigService?.getConfig(input.guildId);
  const sourceChannelId =
    input.sourceChannelId ||
    (input.mode === 'proofs'
      ? guildConfig?.paymentProofChannelId
      : input.mode === 'reviews'
        ? guildConfig?.reviewChannelId
        : input.mode === 'welcome'
          ? guildConfig?.welcomeChannelId
          : null);

  if (!sourceChannelId) {
    throw new Error(`No source channel configured for "${input.mode}".`);
  }

  const targetChannelId = input.targetChannelId || sourceChannelId;
  const guild = client.guilds.cache.get(input.guildId) ?? (await client.guilds.fetch(input.guildId));
  const sourceChannel = await guild.channels.fetch(sourceChannelId).catch(() => null);
  const targetChannel =
    targetChannelId === sourceChannelId
      ? sourceChannel
      : await guild.channels.fetch(targetChannelId).catch(() => null);

  if (!sourceChannel || !sourceChannel.isTextBased() || !('messages' in sourceChannel)) {
    throw new Error(`Source channel <#${sourceChannelId}> is not readable.`);
  }
  if (!targetChannel || !targetChannel.isTextBased() || !('send' in targetChannel)) {
    throw new Error(`Target channel <#${targetChannelId}> is not writable.`);
  }

  const catalog = input.mode === 'welcome' ? [] : (await client.productService?.listProducts(input.guildId)) ?? [];
  const rawMessages = await fetchMessagesChronological(sourceChannel, input.limit ?? 100, input.mode === 'welcome');
  const botId = client.user?.id;
  const fallbackSlug =
    toSlug(input.defaultProductSlug ?? '') ||
    catalog[0]?.slug ||
    (input.mode === 'reviews' ? 'general' : 'legacy-order');
  const saveMedia = input.saveMediaToNeon !== false;
  const deleteOriginals = input.deleteOriginals !== false;
  const accentColor = guildConfig?.globalAccentColor ?? INDRA_COLORS.RED;

  const existingReviews =
    input.mode === 'reviews' && client.reviewService
      ? await client.reviewService.listReviews(input.guildId, undefined, 500)
      : [];

  let welcomeConfigPrepared: WelcomePanelConfig | null = null;
  let welcomeMediaFiles: Array<{ attachment: string | Buffer; name: string }> = [];
  let membersFetchedForWelcome = false;
  if (input.mode === 'welcome') {
    const rawWelcome = await loadWelcomeConfig(client, input.guildId);
    const media = await resolveWelcomeMediaForDispatch(input.guildId, rawWelcome, client);
    welcomeMediaFiles = media.files;
    welcomeConfigPrepared = {
      ...rawWelcome,
      bannerUrl: media.bannerUrl,
      accentColor: rawWelcome.accentColor ?? accentColor,
      pingUser: false,
    };
  }

  let migratedCount = 0;
  let savedMediaCount = 0;
  let ordersCreatedCount = 0;
  let skippedCount = 0;
  const successfullyMigratedMessages: Message[] = [];

  for (const msg of rawMessages) {
    const snap = messageToLegacySnapshot(msg, botId);
    if (snap.isAlreadySanuCard && !input.includeAlreadyStyled) {
      skippedCount++;
      continue;
    }

    if (input.mode === 'proofs') {
      const parsed = parseLegacyProofMessage(snap, catalog, botId, fallbackSlug);
      if (!parsed) {
        skippedCount++;
        continue;
      }

      const neonUris = saveMedia
        ? await ingestMediaToNeon(client, input.guildId, parsed.media, 'proof')
        : parsed.media.map((m) => m.url);
      if (saveMedia) savedMediaCount += neonUris.length;

      const primaryProofUrl = neonUris[0] ?? null;
      const sent = await postPaymentProofMessage({
        guild,
        client,
        buyerUserId: parsed.buyerUserId,
        productTitle: parsed.productTitle,
        productSlug: parsed.productSlug,
        planLabel: parsed.planLabel,
        amountText: parsed.amountText,
        paymentMethod: parsed.paymentMethod,
        proofUrl: primaryProofUrl,
        notes: parsed.notes,
        anonymous: parsed.anonymous,
        verifiedByTag: parsed.verifiedByTag,
        confirmedAt: parsed.createdAt,
        channelIdOverride: targetChannelId,
      });

      if (sent.ok) {
        migratedCount++;
        successfullyMigratedMessages.push(msg);

        if (input.createOrdersFromProofs && parsed.buyerUserId && client.orderService) {
          const existingOrders = await client.orderService.listOrdersForUser(
            input.guildId,
            parsed.buyerUserId,
          );
          const alreadyHas = existingOrders.some(
            (o) => o.productSlug === parsed.productSlug && o.status === 'active',
          );
          if (!alreadyHas) {
            await client.orderService.createOrder({
              guildId: input.guildId,
              userId: parsed.buyerUserId,
              productSlug: parsed.productSlug,
              planLabel: parsed.planLabel,
              amountText: parsed.amountText,
              paymentMethod: parsed.paymentMethod,
              proofMessageId: sent.messageId,
              expiresAt: null,
              createdAt: parsed.createdAt,
            });
            ordersCreatedCount++;
          }
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 450));
    } else if (input.mode === 'reviews') {
      if (!client.reviewService) {
        throw new Error('ReviewService is unavailable.');
      }
      const parsed = parseLegacyReviewMessage(snap, catalog, botId, fallbackSlug);
      if (!parsed) {
        skippedCount++;
        continue;
      }

      const duplicate = existingReviews.some(
        (r) =>
          r.userId === parsed.userId &&
          Math.abs(new Date(r.createdAt).getTime() - parsed.createdAt.getTime()) < 5_000 &&
          r.comment.trim() === parsed.comment.trim(),
      );
      if (duplicate && !deleteOriginals) {
        skippedCount++;
        continue;
      }

      let resolvedName = parsed.authorName;
      let resolvedAvatar = parsed.authorAvatarUrl ?? undefined;
      if (parsed.userId && !resolvedAvatar) {
        const member = await guild.members.fetch(parsed.userId).catch(() => null);
        if (member) {
          resolvedName = member.user.username;
          resolvedAvatar = member.user.displayAvatarURL({ extension: 'png', size: 256 });
        }
      }

      const hasOrder = client.orderService
        ? (await client.orderService.listOrdersForUser(input.guildId, parsed.userId)).length > 0
        : false;

      const created = await client.reviewService.createReview({
        guildId: input.guildId,
        userId: parsed.userId,
        productSlug: parsed.productSlug,
        rating: parsed.rating,
        comment: parsed.comment,
        verifiedBuyer: hasOrder || parsed.verifiedBuyer,
        createdAt: parsed.createdAt,
      });

      const card = buildClientReviewCard({
        review: created,
        productTitle: parsed.productTitle,
        authorName: resolvedName,
        authorAvatarUrl: resolvedAvatar,
        guildName: guild.name,
        accentColor,
      });

      const sent = await targetChannel.send({
        ...card,
        allowedMentions: { parse: [] },
      });
      await client.reviewService.updateMessageId(input.guildId, created.id, sent.id);
      migratedCount++;
      successfullyMigratedMessages.push(msg);
      await new Promise((resolve) => setTimeout(resolve, 450));
    } else if (input.mode === 'welcome') {
      const parsed = parseLegacyWelcomeMessage(snap, botId);
      if (!parsed || !welcomeConfigPrepared) {
        skippedCount++;
        continue;
      }

      let resolvedUserId = parsed.userId;
      let resolvedUsername = parsed.usernameHint || 'Member';
      let resolvedAvatarUrl = parsed.avatarUrl ?? '';
      let accountCreatedAtMs: number | undefined;

      if (!resolvedUserId && parsed.usernameHint && !membersFetchedForWelcome) {
        membersFetchedForWelcome = true;
        await guild.members?.fetch?.().catch(() => null);
      }

      let matchedMember = resolvedUserId ? guild.members?.cache?.get?.(resolvedUserId) ?? null : null;
      if (!matchedMember && resolvedUserId && typeof guild.members?.fetch === 'function') {
        matchedMember = await guild.members.fetch(resolvedUserId).catch(() => null);
      }
      if (!matchedMember && !resolvedUserId && parsed.usernameHint && guild.members?.cache) {
        const cleanHint = parsed.usernameHint.toLowerCase();
        matchedMember =
          [...guild.members.cache.values()].find(
            (m) =>
              m.user.username.toLowerCase() === cleanHint ||
              m.displayName.toLowerCase() === cleanHint,
          ) ?? null;
      }

      if (matchedMember) {
        resolvedUserId = matchedMember.id;
        resolvedUsername = matchedMember.user.username;
        resolvedAvatarUrl = matchedMember.user.displayAvatarURL({ extension: 'png', size: 256 });
        accountCreatedAtMs = matchedMember.user.createdTimestamp;
      } else if (resolvedUserId && typeof client.users?.fetch === 'function') {
        const fetchedUser = await client.users.fetch(resolvedUserId).catch(() => null);
        if (fetchedUser) {
          resolvedUsername = fetchedUser.username;
          resolvedAvatarUrl = fetchedUser.displayAvatarURL({ extension: 'png', size: 256 });
          accountCreatedAtMs = fetchedUser.createdTimestamp;
        }
      }

      if (!resolvedUserId) {
        skippedCount++;
        continue;
      }

      const payload = buildWelcomeCard({
        guildId: guild.id,
        guildName: guild.name,
        userId: resolvedUserId,
        username: resolvedUsername,
        avatarUrl: resolvedAvatarUrl,
        accountCreatedAtMs,
        joinedAtMs: parsed.joinedAt.getTime(),
        memberCount: guild.memberCount,
        welcomeConfig: welcomeConfigPrepared,
        guildConfig: guildConfig ?? null,
      });

      const sendFiles = welcomeMediaFiles.map((f) => ({
        attachment: Buffer.isBuffer(f.attachment) ? Buffer.from(f.attachment) : f.attachment,
        name: f.name,
      }));

      await targetChannel.send({
        ...payload,
        allowedMentions: { parse: [] },
        ...(sendFiles.length > 0 ? { files: sendFiles } : {}),
      });
      migratedCount++;
      successfullyMigratedMessages.push(msg);
      await new Promise((resolve) => setTimeout(resolve, 450));
    } else {
      const parsed = parseLegacyGeneralMessage(snap);
      if (!parsed) {
        skippedCount++;
        continue;
      }

      const neonUris = saveMedia
        ? await ingestMediaToNeon(client, input.guildId, parsed.media, 'migrated')
        : parsed.media.map((m) => m.url);
      if (saveMedia) savedMediaCount += neonUris.length;

      const containers: Array<{ accentColor?: number; blocks: CardBlock[] }> = [];
      if (neonUris.length > 0) {
        containers.push({
          accentColor,
          blocks: [
            {
              type: 'gallery',
              items: neonUris.map((url) => ({
                url,
                description: truncateText(parsed.title, 180),
              })),
            },
          ],
        });
      }

      const ts = Math.floor(parsed.createdAt.getTime() / 1000);
      containers.push({
        accentColor,
        blocks: [
          {
            type: 'text',
            content: [
              `### ✦ ${parsed.title}`,
              parsed.body ? `> ${parsed.body.replace(/\n/g, '\n> ')}` : '',
            ]
              .filter(Boolean)
              .join('\n'),
          },
          { type: 'divider' },
          {
            type: 'text',
            content: `-# Originally posted by ${parsed.authorTag} • <t:${ts}:F> • ${guildConfig?.brandName ?? guild.name}`,
          },
        ],
      });

      const payload = buildComponentsV2Message({ containers });
      const files =
        client.mediaService && neonUris.length > 0
          ? await client.mediaService.resolveDiscordAttachments(neonUris)
          : [];

      await targetChannel.send({
        ...payload,
        allowedMentions: { parse: [] },
        ...(files.length > 0 ? { files } : {}),
      });
      migratedCount++;
      successfullyMigratedMessages.push(msg);
      await new Promise((resolve) => setTimeout(resolve, 450));
    }
  }

  let deletedCount = 0;
  if (deleteOriginals && successfullyMigratedMessages.length > 0) {
    deletedCount = await deleteLegacyMessagesSafely(sourceChannel, successfullyMigratedMessages);
  }

  if (input.mode === 'reviews' && migratedCount > 0) {
    const panel = await client.panelService?.getPanel(input.guildId, REVIEW_PANEL_KEY);
    if (panel?.channelId && panel.channelId !== 'pending') {
      const cfg = await loadReviewPanelConfig(client, input.guildId);
      await syncReviewPanelInPlace(guild, client, panel.channelId, cfg, false).catch(() => undefined);
    }
  }

  return {
    ok: true,
    mode: input.mode,
    sourceChannelId,
    targetChannelId,
    totalScanned: rawMessages.length,
    migratedCount,
    deletedCount,
    savedMediaCount,
    ordersCreatedCount,
    skippedCount,
  };
}

export async function syncLegacyRoleMembers(
  client: BotClient,
  input: {
    guildId: string;
    sourceRoleIds: readonly string[];
    productSlug?: string;
    planLabel?: string;
    durationRaw?: string | null;
    grantUnifiedClientRole?: boolean;
    dryRun?: boolean;
  },
) {
  if (!client.orderService || !client.guildConfigService) {
    throw new Error('Order / GuildConfig services unavailable.');
  }

  const guild = client.guilds.cache.get(input.guildId) ?? (await client.guilds.fetch(input.guildId));
  const guildConfig = await client.guildConfigService.getConfig(input.guildId);

  const roleIds =
    input.sourceRoleIds.length > 0
      ? input.sourceRoleIds
      : guildConfig?.clientRoleId
        ? [guildConfig.clientRoleId]
        : [];

  if (roleIds.length === 0) {
    throw new Error('Select at least one client/buyer role (or map clientRoleId in Appearance first).');
  }

  const duration = parseOrderDuration(input.durationRaw ?? 'lifetime');
  if (!duration.ok) {
    throw new Error(duration.error);
  }

  const slug = toSlug(input.productSlug ?? '') || 'legacy-client';
  const planLabel = input.planLabel?.trim() || 'Legacy Verified Role';

  await guild.members.fetch();
  const matchedMembers = guild.members.cache.filter(
    (m) => !m.user.bot && roleIds.some((rId) => m.roles.cache.has(rId)),
  );

  const existingOrders = await client.orderService.listGuildOrders(input.guildId, 'active', 1000);
  const existingKeys = new Set(existingOrders.map((o) => `${o.userId}:${o.productSlug}`));

  const previewMembers: Array<{
    userId: string;
    username: string;
    alreadySynced: boolean;
  }> = [];

  let createdOrders = 0;
  let syncedRoles = 0;
  let alreadyHadOrder = 0;

  for (const member of matchedMembers.values()) {
    const hasExact = existingKeys.has(`${member.id}:${slug}`);
    previewMembers.push({
      userId: member.id,
      username: member.user.username,
      alreadySynced: hasExact,
    });

    if (input.dryRun) {
      if (hasExact) alreadyHadOrder++;
      continue;
    }

    if (!hasExact) {
      await client.orderService.createOrder({
        guildId: input.guildId,
        userId: member.id,
        productSlug: slug,
        planLabel,
        expiresAt: duration.expiresAt,
      });
      createdOrders++;
    } else {
      alreadyHadOrder++;
    }

    if (
      input.grantUnifiedClientRole &&
      guildConfig?.clientRoleId &&
      !member.roles.cache.has(guildConfig.clientRoleId)
    ) {
      const res = await assignClientRoleSafely(
        guild,
        member.id,
        guildConfig.clientRoleId,
        'Legacy Role Migration Sync',
      );
      if (res.ok && res.status === 'granted') syncedRoles++;
    }
  }

  return {
    ok: true,
    dryRun: Boolean(input.dryRun),
    scannedRoleIds: roleIds,
    totalMembersFound: matchedMembers.size,
    createdOrders,
    alreadyHadOrder,
    syncedRoles,
    members: previewMembers.slice(0, 60),
  };
}

export async function runFullGuildSync(
  client: BotClient,
  guildId: string,
) {
  if (!client.guildConfigService) {
    throw new Error('GuildConfigService unavailable.');
  }
  const guild = client.guilds.cache.get(guildId) ?? (await client.guilds.fetch(guildId));
  await guild.channels.fetch();
  await guild.roles.fetch();

  const { channels, roles } = extractGuildEntities(guild);
  const detection = detectServerMappings(channels, roles);
  await client.guildConfigService.applyAutoDetect(guildId, detection);
  const cfg = await client.guildConfigService.getConfig(guildId);
  const accentSync = await applyAndSyncGlobalAccentColor(
    client,
    guildId,
    cfg?.globalAccentColor ?? INDRA_COLORS.RED,
  );
  const expirySweep = await runOrderExpirySweep(client);

  const detectedChannels = Object.keys(detection.matchedChannels);
  const detectedRoles = [
    detection.matchedMemberRole?.name,
    detection.matchedClientRole?.name,
    ...detection.matchedStaffRoles.map((r) => r.name),
  ].filter((n): n is string => Boolean(n));

  return {
    ok: true,
    detectedChannels,
    detectedRoles,
    syncedCards: accentSync.synced,
    cardErrors: accentSync.errors,
    expiredOrdersSwept: expirySweep.expiredCount,
    expiredRolesRemoved: expirySweep.rolesRemoved,
  };
}
