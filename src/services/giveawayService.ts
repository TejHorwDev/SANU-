import { createHash } from 'node:crypto';
import { and, desc, eq, ne } from 'drizzle-orm';
import type { BotDatabase } from '../db/client.js';
import {
  giveawayClaims,
  giveaways,
  type GiveawayClaimRow,
  type GiveawayClaimStatus,
  type GiveawayDeliveryTarget,
  type GiveawayPrizeItem,
  type GiveawayPrizeMode,
  type GiveawayRow,
  type GiveawayShareMode,
  type GiveawayStatus,
  type GiveawayVerifyMode,
} from '../db/schema.js';
import { isValidHttpUrl } from '../utils/validation.js';

function parseHexColorValue(raw: string): number | null {
  const cleaned = raw.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    return null;
  }
  return Number.parseInt(cleaned, 16);
}

export type {
  GiveawayClaimRow,
  GiveawayClaimStatus,
  GiveawayDeliveryTarget,
  GiveawayPrizeItem,
  GiveawayPrizeMode,
  GiveawayRow,
  GiveawayShareMode,
  GiveawayStatus,
  GiveawayVerifyMode,
};

export interface UpsertGiveawayInput {
  readonly guildId: string;
  readonly id?: number | null;
  readonly slug: string;
  readonly title: string;
  readonly description?: string | null;
  readonly productSlug?: string | null;
  readonly prizeMode?: GiveawayPrizeMode;
  readonly shareMode?: GiveawayShareMode;
  readonly prizePoolText?: string | null;
  readonly prizePool?: GiveawayPrizeItem[];
  readonly maxClaims?: number;
  readonly packageFilename?: string | null;
  readonly packageUrl?: string | null;
  readonly packageNotes?: string | null;
  readonly requirementsText?: string | null;
  readonly youtubeChannelName?: string | null;
  readonly youtubeChannelHandle?: string | null;
  readonly youtubeChannelUrl?: string | null;
  readonly requireYoutubeVerify?: boolean;
  readonly verifyMode?: GiveawayVerifyMode;
  readonly deliveryTarget?: GiveawayDeliveryTarget;
  readonly requiredRoleId?: string | null;
  readonly grantRoleId?: string | null;
  readonly channelId?: string | null;
  readonly thumbnailUrl?: string | null;
  readonly bannerUrl?: string | null;
  readonly accentColor?: string | number | null;
  readonly buttonLabel?: string | null;
  readonly status?: GiveawayStatus;
}

export function slugifyGiveawaySlug(input: string): string {
  const cleaned = input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return cleaned || `giveaway-${Date.now().toString(36)}`;
}

function makeItemHashId(seed: string, index: number): string {
  return createHash('sha1').update(`${seed}#${index}`).digest('hex').slice(0, 12);
}

/**
 * Parse lines of keys / username:password / key | user | pass into structured prize items
 * while preserving any items already claimed by users in an active giveaway.
 */
export function parsePrizePoolLines(
  rawText: string,
  prizeMode: GiveawayPrizeMode,
  existingPool: readonly GiveawayPrizeItem[] = [],
): GiveawayPrizeItem[] {
  if (prizeMode === 'package_only') {
    return [];
  }

  const claimedItems = existingPool.filter((item) => Boolean(item.claimedByUserId));
  const claimedFingerprints = new Set(
    claimedItems.map(
      (i) => `${(i.licenseKey ?? '').trim()}::${(i.username ?? '').trim()}::${(i.password ?? '').trim()}`,
    ),
  );

  const lines = rawText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('#'));

  const parsedUnclaimed: GiveawayPrizeItem[] = [];
  const seenUnclaimed = new Set<string>();

  lines.forEach((line, idx) => {
    let licenseKey: string | null = null;
    let username: string | null = null;
    let password: string | null = null;
    let note: string | null = null;

    if (prizeMode === 'license_key') {
      const pipeParts = line.split('|').map((p) => p.trim());
      licenseKey = pipeParts[0] || null;
      note = pipeParts.slice(1).join(' | ').trim() || null;
    } else if (prizeMode === 'account_pass') {
      const pipeParts = line.split('|').map((p) => p.trim()).filter(Boolean);
      if (pipeParts.length >= 2) {
        username = pipeParts[0]!;
        password = pipeParts[1]!;
        note = pipeParts.slice(2).join(' | ').trim() || null;
      } else if (line.includes(':')) {
        const colonIdx = line.indexOf(':');
        username = line.slice(0, colonIdx).trim();
        password = line.slice(colonIdx + 1).trim();
      } else {
        const spaceParts = line.split(/\s+/);
        if (spaceParts.length >= 2) {
          username = spaceParts[0]!.trim();
          password = spaceParts.slice(1).join(' ').trim();
        }
      }
    } else if (prizeMode === 'both') {
      const pipeParts = line.split('|').map((p) => p.trim()).filter(Boolean);
      if (pipeParts.length >= 3) {
        licenseKey = pipeParts[0]!;
        username = pipeParts[1]!;
        password = pipeParts[2]!;
        note = pipeParts.slice(3).join(' | ').trim() || null;
      } else if (pipeParts.length === 2) {
        const second = pipeParts[1]!;
        const first = pipeParts[0]!;
        if (second.includes(':')) {
          licenseKey = first;
          const idxColon = second.indexOf(':');
          username = second.slice(0, idxColon).trim();
          password = second.slice(idxColon + 1).trim();
        } else if (first.includes(':')) {
          const idxColon = first.indexOf(':');
          username = first.slice(0, idxColon).trim();
          password = first.slice(idxColon + 1).trim();
          licenseKey = second;
        } else {
          licenseKey = first;
          username = second;
        }
      } else if (line.includes(':')) {
        const idxColon = line.indexOf(':');
        username = line.slice(0, idxColon).trim();
        password = line.slice(idxColon + 1).trim();
      } else {
        licenseKey = line;
      }
    }

    if (!licenseKey && !username && !password) {
      return;
    }

    const fp = `${(licenseKey ?? '').trim()}::${(username ?? '').trim()}::${(password ?? '').trim()}`;
    if (claimedFingerprints.has(fp) || seenUnclaimed.has(fp)) {
      return;
    }
    seenUnclaimed.add(fp);

    parsedUnclaimed.push({
      id: makeItemHashId(fp, idx + claimedItems.length),
      licenseKey,
      username,
      password,
      note,
      claimedByUserId: null,
      claimedAt: null,
    });
  });

  return [...claimedItems, ...parsedUnclaimed];
}

export function formatPrizePoolForEditor(items: readonly GiveawayPrizeItem[], mode: GiveawayPrizeMode): string {
  const unclaimed = items.filter((item) => !item.claimedByUserId);
  return unclaimed
    .map((item) => {
      if (mode === 'license_key') {
        return item.note ? `${item.licenseKey ?? ''} | ${item.note}` : item.licenseKey ?? '';
      }
      if (mode === 'account_pass') {
        const pair = `${item.username ?? ''}:${item.password ?? ''}`;
        return item.note ? `${pair} | ${item.note}` : pair;
      }
      if (mode === 'both') {
        return [item.licenseKey ?? '', item.username ?? '', item.password ?? '', item.note ?? '']
          .filter((p) => p.length > 0)
          .join(' | ');
      }
      return '';
    })
    .filter(Boolean)
    .join('\n');
}

export function computeEffectiveCapacity(giveaway: Pick<GiveawayRow, 'prizeMode' | 'shareMode' | 'prizePool' | 'maxClaims'>): number {
  if (giveaway.prizeMode === 'package_only') {
    return Math.max(1, giveaway.maxClaims || 1);
  }
  const poolLen = giveaway.prizePool?.length ?? 0;
  if (giveaway.shareMode === 'shared_single') {
    if (poolLen === 0) return 0;
    return Math.max(1, giveaway.maxClaims || 1);
  }
  if (giveaway.maxClaims > 0) {
    return Math.min(giveaway.maxClaims, poolLen);
  }
  return poolLen;
}

export type ReserveSlotOutcome =
  | {
      readonly ok: true;
      readonly giveaway: GiveawayRow;
      readonly claim: GiveawayClaimRow;
      readonly remainingSlots: number;
    }
  | {
      readonly ok: false;
      readonly code: 'NOT_FOUND' | 'ENDED' | 'ALREADY_CLAIMED' | 'ALREADY_OPEN' | 'SOLD_OUT';
      readonly existingClaim?: GiveawayClaimRow;
      readonly message: string;
    };

export type FulfillClaimOutcome =
  | {
      readonly ok: true;
      readonly alreadyDelivered: boolean;
      readonly giveaway: GiveawayRow;
      readonly claim: GiveawayClaimRow;
      readonly assignedItem: GiveawayPrizeItem | null;
      readonly remainingSlots: number;
    }
  | {
      readonly ok: false;
      readonly reason: string;
    };

export class GiveawayService {
  constructor(private readonly db: BotDatabase) {}

  async listGiveaways(guildId: string): Promise<GiveawayRow[]> {
    return this.db
      .select()
      .from(giveaways)
      .where(eq(giveaways.guildId, guildId))
      .orderBy(desc(giveaways.createdAt), desc(giveaways.id));
  }

  async getById(guildId: string, giveawayId: number): Promise<GiveawayRow | null> {
    const rows = await this.db
      .select()
      .from(giveaways)
      .where(and(eq(giveaways.guildId, guildId), eq(giveaways.id, giveawayId)))
      .limit(1);
    return rows[0] ?? null;
  }

  async getBySlug(guildId: string, slug: string): Promise<GiveawayRow | null> {
    const rows = await this.db
      .select()
      .from(giveaways)
      .where(and(eq(giveaways.guildId, guildId), eq(giveaways.slug, slug)))
      .limit(1);
    return rows[0] ?? null;
  }

  async upsertGiveaway(input: UpsertGiveawayInput): Promise<GiveawayRow> {
    const slug = slugifyGiveawaySlug(input.slug || input.title);
    const existing = input.id
      ? await this.getById(input.guildId, input.id)
      : await this.getBySlug(input.guildId, slug);

    const prizeMode: GiveawayPrizeMode = input.prizeMode ?? existing?.prizeMode ?? 'license_key';
    const shareMode: GiveawayShareMode = input.shareMode ?? existing?.shareMode ?? 'unique_pool';
    const nextPool: GiveawayPrizeItem[] =
      input.prizePool !== undefined
        ? input.prizePool
        : input.prizePoolText !== undefined && input.prizePoolText !== null
          ? parsePrizePoolLines(input.prizePoolText, prizeMode, existing?.prizePool ?? [])
          : existing?.prizePool ?? [];

    const accentNum =
      typeof input.accentColor === 'number'
        ? input.accentColor
        : typeof input.accentColor === 'string'
          ? parseHexColorValue(input.accentColor) ?? existing?.accentColor ?? 0xef4444
          : existing?.accentColor ?? 0xef4444;

    const cleanThumbnail =
      input.thumbnailUrl !== undefined
        ? input.thumbnailUrl?.trim() && (isValidHttpUrl(input.thumbnailUrl.trim()) || input.thumbnailUrl.trim().startsWith('dbmedia://'))
          ? input.thumbnailUrl.trim()
          : null
        : existing?.thumbnailUrl ?? null;

    const cleanBanner =
      input.bannerUrl !== undefined
        ? input.bannerUrl?.trim() && (isValidHttpUrl(input.bannerUrl.trim()) || input.bannerUrl.trim().startsWith('dbmedia://'))
          ? input.bannerUrl.trim()
          : null
        : existing?.bannerUrl ?? null;

    const computedMaxClaims =
      input.maxClaims && input.maxClaims > 0
        ? input.maxClaims
        : prizeMode !== 'package_only' && shareMode === 'unique_pool'
          ? Math.max(1, nextPool.length)
          : existing?.maxClaims ?? 10;

    const resolvedVerifyMode: GiveawayVerifyMode =
      input.verifyMode ??
      (input.requireYoutubeVerify === false
        ? 'none'
        : input.requireYoutubeVerify === true
          ? existing?.verifyMode && existing.verifyMode !== 'none'
            ? existing.verifyMode
            : 'ai_with_fallback'
          : existing?.verifyMode ?? 'ai_with_fallback');

    const resolvedRequireVerify = resolvedVerifyMode !== 'none';
    const resolvedDeliveryTarget: GiveawayDeliveryTarget =
      input.deliveryTarget ?? existing?.deliveryTarget ?? 'ticket_only';

    const now = new Date();
    const values = {
      guildId: input.guildId,
      slug,
      title: input.title.trim(),
      description: (input.description ?? existing?.description ?? '').trim(),
      productSlug: input.productSlug !== undefined ? input.productSlug || null : existing?.productSlug ?? null,
      prizeMode,
      shareMode,
      prizePool: nextPool,
      maxClaims: computedMaxClaims,
      packageFilename:
        input.packageFilename !== undefined ? input.packageFilename?.trim() || null : existing?.packageFilename ?? null,
      packageUrl:
        input.packageUrl !== undefined ? input.packageUrl?.trim() || null : existing?.packageUrl ?? null,
      packageNotes:
        input.packageNotes !== undefined ? input.packageNotes?.trim() || null : existing?.packageNotes ?? null,
      requirementsText:
        input.requirementsText !== undefined
          ? input.requirementsText?.trim() || null
          : existing?.requirementsText ?? null,
      youtubeChannelName:
        input.youtubeChannelName !== undefined
          ? input.youtubeChannelName?.trim() || null
          : existing?.youtubeChannelName ?? null,
      youtubeChannelHandle:
        input.youtubeChannelHandle !== undefined
          ? input.youtubeChannelHandle?.trim() || null
          : existing?.youtubeChannelHandle ?? null,
      youtubeChannelUrl:
        input.youtubeChannelUrl !== undefined
          ? input.youtubeChannelUrl?.trim() || null
          : existing?.youtubeChannelUrl ?? null,
      requireYoutubeVerify: resolvedRequireVerify,
      verifyMode: resolvedVerifyMode,
      deliveryTarget: resolvedDeliveryTarget,
      requiredRoleId:
        input.requiredRoleId !== undefined ? input.requiredRoleId || null : existing?.requiredRoleId ?? null,
      grantRoleId:
        input.grantRoleId !== undefined ? input.grantRoleId || null : existing?.grantRoleId ?? null,
      channelId: input.channelId !== undefined ? input.channelId || null : existing?.channelId ?? null,
      thumbnailUrl: cleanThumbnail,
      bannerUrl: cleanBanner,
      accentColor: accentNum,
      buttonLabel: (input.buttonLabel ?? existing?.buttonLabel ?? '🎁 Claim Giveaway').trim() || '🎁 Claim Giveaway',
      status: input.status ?? existing?.status ?? 'active',
      updatedAt: now,
    };

    if (existing) {
      const [updated] = await this.db
        .update(giveaways)
        .set(values)
        .where(eq(giveaways.id, existing.id))
        .returning();
      return updated!;
    }

    const [created] = await this.db
      .insert(giveaways)
      .values({
        ...values,
        claimedCount: 0,
        createdAt: now,
      })
      .returning();
    return created!;
  }

  async setMessageRef(
    guildId: string,
    giveawayId: number,
    channelId: string,
    messageId: string,
  ): Promise<GiveawayRow | null> {
    const [updated] = await this.db
      .update(giveaways)
      .set({ channelId, messageId, updatedAt: new Date() })
      .where(and(eq(giveaways.guildId, guildId), eq(giveaways.id, giveawayId)))
      .returning();
    return updated ?? null;
  }

  async setStatus(guildId: string, giveawayId: number, status: GiveawayStatus): Promise<GiveawayRow | null> {
    const [updated] = await this.db
      .update(giveaways)
      .set({ status, updatedAt: new Date() })
      .where(and(eq(giveaways.guildId, guildId), eq(giveaways.id, giveawayId)))
      .returning();
    return updated ?? null;
  }

  async deleteGiveaway(guildId: string, giveawayId: number): Promise<void> {
    await this.db
      .delete(giveawayClaims)
      .where(and(eq(giveawayClaims.guildId, guildId), eq(giveawayClaims.giveawayId, giveawayId)));
    await this.db
      .delete(giveaways)
      .where(and(eq(giveaways.guildId, guildId), eq(giveaways.id, giveawayId)));
  }

  async listClaimsForGuild(guildId: string, limit = 100): Promise<GiveawayClaimRow[]> {
    return this.db
      .select()
      .from(giveawayClaims)
      .where(eq(giveawayClaims.guildId, guildId))
      .orderBy(desc(giveawayClaims.updatedAt), desc(giveawayClaims.id))
      .limit(limit);
  }

  async getClaimById(guildId: string, claimId: number): Promise<GiveawayClaimRow | null> {
    const rows = await this.db
      .select()
      .from(giveawayClaims)
      .where(and(eq(giveawayClaims.guildId, guildId), eq(giveawayClaims.id, claimId)))
      .limit(1);
    return rows[0] ?? null;
  }

  async getActiveClaimByChannelId(guildId: string, channelId: string): Promise<GiveawayClaimRow | null> {
    const rows = await this.db
      .select()
      .from(giveawayClaims)
      .where(and(eq(giveawayClaims.guildId, guildId), eq(giveawayClaims.ticketChannelId, channelId)))
      .orderBy(desc(giveawayClaims.id))
      .limit(1);
    return rows[0] ?? null;
  }

  async isScreenshotHashUsedByOtherUser(
    guildId: string,
    screenshotHash: string,
    currentUserId: string,
  ): Promise<boolean> {
    const rows = await this.db
      .select({ id: giveawayClaims.id })
      .from(giveawayClaims)
      .where(
        and(
          eq(giveawayClaims.guildId, guildId),
          eq(giveawayClaims.screenshotHash, screenshotHash),
          ne(giveawayClaims.userId, currentUserId),
        ),
      )
      .limit(1);
    return rows.length > 0;
  }

  /**
   * Atomically reserve 1 slot for a user in a specific giveaway.
   * Enforces strictly 1 claim per (giveawayId, userId).
   */
  async reserveClaimSlot(input: {
    readonly guildId: string;
    readonly giveawayId: number;
    readonly userId: string;
    readonly username?: string | null;
  }): Promise<ReserveSlotOutcome> {
    return this.db.transaction(async (tx) => {
      const [giveaway] = await tx
        .select()
        .from(giveaways)
        .where(and(eq(giveaways.guildId, input.guildId), eq(giveaways.id, input.giveawayId)))
        .for('update')
        .limit(1);

      if (!giveaway) {
        return { ok: false, code: 'NOT_FOUND', message: 'This giveaway no longer exists.' };
      }
      if (giveaway.status !== 'active') {
        return {
          ok: false,
          code: 'ENDED',
          message: 'This giveaway has ended. Stay tuned for the next giveaway drop!',
        };
      }

      const [existingClaim] = await tx
        .select()
        .from(giveawayClaims)
        .where(and(eq(giveawayClaims.giveawayId, input.giveawayId), eq(giveawayClaims.userId, input.userId)))
        .limit(1);

      if (existingClaim) {
        if (existingClaim.status === 'delivered') {
          return {
            ok: false,
            code: 'ALREADY_CLAIMED',
            existingClaim,
            message:
              'You already claimed a prize from this giveaway! Only **1 claim per account** is allowed per giveaway — wait for the next giveaway to claim again.',
          };
        }
        return {
          ok: false,
          code: 'ALREADY_OPEN',
          existingClaim,
          message: existingClaim.ticketChannelId
            ? `You already have an active claim verification ticket open: <#${existingClaim.ticketChannelId}>`
            : 'Your giveaway claim ticket is already open.',
        };
      }

      const allClaims = await tx
        .select({ id: giveawayClaims.id, status: giveawayClaims.status })
        .from(giveawayClaims)
        .where(eq(giveawayClaims.giveawayId, input.giveawayId));

      const capacity = computeEffectiveCapacity(giveaway);
      if (allClaims.length >= capacity) {
        const deliveredCount = allClaims.filter((c) => c.status === 'delivered').length;
        const pendingCount = allClaims.length - deliveredCount;
        return {
          ok: false,
          code: 'SOLD_OUT',
          message:
            pendingCount > 0
              ? `All **${capacity}** slots are currently claimed or pending verification right now. Check back shortly in case a pending ticket cancels!`
              : `All **${capacity}** prizes in this giveaway have already been claimed! Wait for the next giveaway.`,
        };
      }

      const [created] = await tx
        .insert(giveawayClaims)
        .values({
          giveawayId: input.giveawayId,
          guildId: input.guildId,
          userId: input.userId,
          username: input.username ?? null,
          status: 'pending_screenshot',
        })
        .returning();

      return {
        ok: true,
        giveaway,
        claim: created!,
        remainingSlots: Math.max(0, capacity - (allClaims.length + 1)),
      };
    });
  }

  async attachTicketToClaim(
    guildId: string,
    claimId: number,
    ticketId: number,
    ticketChannelId: string,
  ): Promise<GiveawayClaimRow | null> {
    const [updated] = await this.db
      .update(giveawayClaims)
      .set({
        ticketId,
        ticketChannelId,
        updatedAt: new Date(),
      })
      .where(and(eq(giveawayClaims.guildId, guildId), eq(giveawayClaims.id, claimId)))
      .returning();
    return updated ?? null;
  }

  async recordVerificationAttempt(input: {
    readonly guildId: string;
    readonly claimId: number;
    readonly status: GiveawayClaimStatus;
    readonly screenshotUrl?: string | null;
    readonly screenshotHash?: string | null;
    readonly aiVerdict: string;
    readonly aiConfidence: number;
    readonly aiReason: string;
  }): Promise<GiveawayClaimRow | null> {
    const [updated] = await this.db
      .update(giveawayClaims)
      .set({
        status: input.status,
        screenshotUrl: input.screenshotUrl ?? undefined,
        screenshotHash: input.screenshotHash ?? undefined,
        aiVerdict: input.aiVerdict,
        aiConfidence: input.aiConfidence,
        aiReason: input.aiReason,
        updatedAt: new Date(),
      })
      .where(and(eq(giveawayClaims.guildId, input.guildId), eq(giveawayClaims.id, input.claimId)))
      .returning();
    return updated ?? null;
  }

  /**
   * Release/delete an un-delivered claim reservation (when rejected+closed, cancelled, or ticket closed before prize delivery).
   * Never deletes an already-delivered claim so 1-claim-per-giveaway stays strictly enforced.
   */
  async releaseUnverifiedClaim(guildId: string, claimId: number): Promise<boolean> {
    const deleted = await this.db
      .delete(giveawayClaims)
      .where(
        and(
          eq(giveawayClaims.guildId, guildId),
          eq(giveawayClaims.id, claimId),
          ne(giveawayClaims.status, 'delivered'),
        ),
      )
      .returning({ id: giveawayClaims.id });
    return deleted.length > 0;
  }

  async releaseUnverifiedClaimByTicket(guildId: string, ticketId: number): Promise<boolean> {
    const deleted = await this.db
      .delete(giveawayClaims)
      .where(
        and(
          eq(giveawayClaims.guildId, guildId),
          eq(giveawayClaims.ticketId, ticketId),
          ne(giveawayClaims.status, 'delivered'),
        ),
      )
      .returning({ id: giveawayClaims.id });
    return deleted.length > 0;
  }

  /**
   * Atomically allocate the next prize item (key / user:pass / both) and mark claim delivered.
   */
  async fulfillClaimWithPrize(input: {
    readonly guildId: string;
    readonly claimId: number;
    readonly reviewedBy: string;
    readonly aiVerdict?: string | null;
    readonly aiConfidence?: number | null;
    readonly aiReason?: string | null;
    readonly screenshotUrl?: string | null;
    readonly screenshotHash?: string | null;
    readonly deliveredPackageFilename?: string | null;
  }): Promise<FulfillClaimOutcome> {
    return this.db.transaction(async (tx) => {
      const [claim] = await tx
        .select()
        .from(giveawayClaims)
        .where(and(eq(giveawayClaims.guildId, input.guildId), eq(giveawayClaims.id, input.claimId)))
        .for('update')
        .limit(1);

      if (!claim) {
        return { ok: false, reason: 'Giveaway claim record no longer exists.' };
      }

      const [giveaway] = await tx
        .select()
        .from(giveaways)
        .where(and(eq(giveaways.guildId, input.guildId), eq(giveaways.id, claim.giveawayId)))
        .for('update')
        .limit(1);

      if (!giveaway) {
        return { ok: false, reason: 'Parent giveaway was deleted.' };
      }

      if (claim.status === 'delivered') {
        const capacity = computeEffectiveCapacity(giveaway);
        return {
          ok: true,
          alreadyDelivered: true,
          giveaway,
          claim,
          assignedItem: null,
          remainingSlots: Math.max(0, capacity - giveaway.claimedCount),
        };
      }

      const now = new Date();
      let assignedItem: GiveawayPrizeItem | null = null;
      let nextPool = [...(giveaway.prizePool ?? [])];

      const priorDeliveredRows = await tx
        .select({
          id: giveawayClaims.id,
          deliveredKey: giveawayClaims.deliveredKey,
          deliveredUsername: giveawayClaims.deliveredUsername,
          deliveredPassword: giveawayClaims.deliveredPassword,
        })
        .from(giveawayClaims)
        .where(and(eq(giveawayClaims.giveawayId, giveaway.id), eq(giveawayClaims.status, 'delivered')));

      const priorFingerprints = new Set(
        priorDeliveredRows.map(
          (r) =>
            `${(r.deliveredKey ?? '').trim()}::${(r.deliveredUsername ?? '').trim()}::${(r.deliveredPassword ?? '').trim()}`,
        ),
      );

      if (giveaway.prizeMode !== 'package_only') {
        if (giveaway.shareMode === 'shared_single') {
          assignedItem = nextPool[0] ?? null;
          if (!assignedItem) {
            return { ok: false, reason: 'No shared key or login credentials are saved in this giveaway.' };
          }
        } else {
          const openIndex = nextPool.findIndex((item) => {
            if (item.claimedByUserId) return false;
            const fp = `${(item.licenseKey ?? '').trim()}::${(item.username ?? '').trim()}::${(item.password ?? '').trim()}`;
            return !priorFingerprints.has(fp);
          });
          if (openIndex === -1) {
            return { ok: false, reason: 'No unclaimed keys/accounts remain in this giveaway prize pool.' };
          }
          assignedItem = {
            ...nextPool[openIndex]!,
            claimedByUserId: claim.userId,
            claimedByUsername: claim.username ?? null,
            claimedAt: now.toISOString(),
          };
          nextPool[openIndex] = assignedItem;
        }
      }

      const [updatedClaim] = await tx
        .update(giveawayClaims)
        .set({
          status: 'delivered',
          prizeItemId: assignedItem?.id ?? null,
          deliveredKey: assignedItem?.licenseKey ?? null,
          deliveredUsername: assignedItem?.username ?? null,
          deliveredPassword: assignedItem?.password ?? null,
          deliveredPackageFilename: input.deliveredPackageFilename ?? giveaway.packageFilename ?? null,
          screenshotUrl: input.screenshotUrl ?? claim.screenshotUrl,
          screenshotHash: input.screenshotHash ?? claim.screenshotHash,
          aiVerdict: input.aiVerdict ?? claim.aiVerdict ?? 'manual_override',
          aiConfidence: input.aiConfidence ?? claim.aiConfidence ?? 100,
          aiReason: input.aiReason ?? claim.aiReason,
          reviewedBy: input.reviewedBy,
          deliveredAt: now,
          updatedAt: now,
        })
        .where(eq(giveawayClaims.id, claim.id))
        .returning();

      const deliveredRows = await tx
        .select({ id: giveawayClaims.id })
        .from(giveawayClaims)
        .where(and(eq(giveawayClaims.giveawayId, giveaway.id), eq(giveawayClaims.status, 'delivered')));

      const [updatedGiveaway] = await tx
        .update(giveaways)
        .set({
          prizePool: nextPool,
          claimedCount: deliveredRows.length,
          updatedAt: now,
        })
        .where(eq(giveaways.id, giveaway.id))
        .returning();

      const capacity = computeEffectiveCapacity(updatedGiveaway!);
      return {
        ok: true,
        alreadyDelivered: false,
        giveaway: updatedGiveaway!,
        claim: updatedClaim!,
        assignedItem,
        remainingSlots: Math.max(0, capacity - deliveredRows.length),
      };
    });
  }
}
