import { and, desc, eq, inArray, isNotNull, lte, ne } from 'drizzle-orm';
import type { BotDatabase } from '../db/client.js';
import { clientOrders, type OrderRow } from '../db/schema.js';
import { toSlug } from '../utils/validation.js';

export type OrderStatus = 'active' | 'expired' | 'revoked';

export const ORDER_STATUS_CHOICES = [
  { name: '🟢 Active', value: 'active' },
  { name: '⏳ Expired', value: 'expired' },
  { name: '⛔ Revoked', value: 'revoked' },
] as const;

export type DurationParseResult =
  | { readonly ok: true; readonly expiresAt: Date | null; readonly label: string }
  | { readonly ok: false; readonly error: string };

/**
 * Parse license durations like `7d`, `30d`, `1m`, `1y`, `12h`, or `lifetime`.
 */
export function parseOrderDuration(
  raw: string | null | undefined,
  fromDate = new Date(),
): DurationParseResult {
  if (!raw || raw.trim() === '') {
    return { ok: true, expiresAt: null, label: 'Lifetime / No Expiry' };
  }

  const trimmed = raw.trim().toLowerCase();
  if (
    trimmed === 'lifetime' ||
    trimmed === 'perm' ||
    trimmed === 'permanent' ||
    trimmed === 'unlimited' ||
    trimmed === 'never' ||
    trimmed === '0'
  ) {
    return { ok: true, expiresAt: null, label: 'Lifetime / No Expiry' };
  }

  const match = trimmed.match(
    /^(\d+)\s*(h|hr|hrs|hour|hours|d|day|days|w|wk|wks|week|weeks|m|mo|mos|month|months|y|yr|yrs|year|years)?$/,
  );
  if (!match) {
    return {
      ok: false,
      error: 'Invalid duration. Examples: `7d`, `30d`, `3m`, `1y`, `24h`, or `lifetime`.',
    };
  }

  const amount = Number.parseInt(match[1]!, 10);
  const unit = match[2] ?? 'd';
  if (!Number.isFinite(amount) || amount <= 0) {
    return { ok: false, error: 'Duration amount must be greater than 0 (or use `lifetime`).' };
  }

  let ms = 0;
  let normalizedLabel = '';
  if (unit.startsWith('h')) {
    ms = amount * 60 * 60 * 1000;
    normalizedLabel = `${amount} Hour(s)`;
  } else if (unit.startsWith('d')) {
    ms = amount * 24 * 60 * 60 * 1000;
    normalizedLabel = `${amount} Day(s)`;
  } else if (unit.startsWith('w')) {
    ms = amount * 7 * 24 * 60 * 60 * 1000;
    normalizedLabel = `${amount} Week(s)`;
  } else if (unit.startsWith('m')) {
    ms = amount * 30 * 24 * 60 * 60 * 1000;
    normalizedLabel = `${amount} Month(s)`;
  } else {
    ms = amount * 365 * 24 * 60 * 60 * 1000;
    normalizedLabel = `${amount} Year(s)`;
  }

  const maxMs = 3650 * 24 * 60 * 60 * 1000;
  if (ms > maxMs) {
    return { ok: false, error: 'Duration cannot exceed 10 years (`lifetime` is supported).' };
  }

  return {
    ok: true,
    expiresAt: new Date(fromDate.getTime() + ms),
    label: normalizedLabel,
  };
}

export class OrderService {
  constructor(private readonly db: BotDatabase) {}

  async createOrder(input: {
    guildId: string;
    userId: string;
    productSlug: string;
    planLabel: string;
    amountText?: string | null;
    paymentMethod?: string | null;
    ticketId?: number | null;
    proofMessageId?: string | null;
    licenseKey?: string | null;
    expiresAt?: Date | null;
    status?: OrderStatus;
    createdAt?: Date;
  }): Promise<OrderRow> {
    const slug = toSlug(input.productSlug) || 'custom';
    const [row] = await this.db
      .insert(clientOrders)
      .values({
        guildId: input.guildId,
        userId: input.userId,
        productSlug: slug,
        planLabel: input.planLabel.trim(),
        amountText: input.amountText?.trim() || null,
        paymentMethod: input.paymentMethod?.trim() || null,
        ticketId: input.ticketId ?? null,
        proofMessageId: input.proofMessageId ?? null,
        licenseKey: input.licenseKey?.trim() || null,
        status: input.status ?? 'active',
        expiresAt: input.expiresAt ?? null,
        ...(input.createdAt ? { createdAt: input.createdAt } : {}),
      })
      .returning();

    return row!;
  }

  async getOrderById(guildId: string, orderId: number): Promise<OrderRow | null> {
    const rows = await this.db
      .select()
      .from(clientOrders)
      .where(and(eq(clientOrders.guildId, guildId), eq(clientOrders.id, orderId)))
      .limit(1);
    return rows[0] ?? null;
  }

  async listOrdersForUser(guildId: string, userId: string): Promise<OrderRow[]> {
    return this.db
      .select()
      .from(clientOrders)
      .where(and(eq(clientOrders.guildId, guildId), eq(clientOrders.userId, userId)))
      .orderBy(desc(clientOrders.createdAt), desc(clientOrders.id));
  }

  async listGuildOrders(
    guildId: string,
    statusFilter?: OrderStatus,
    limit = 25,
  ): Promise<OrderRow[]> {
    const condition = statusFilter
      ? and(eq(clientOrders.guildId, guildId), eq(clientOrders.status, statusFilter))
      : eq(clientOrders.guildId, guildId);

    return this.db
      .select()
      .from(clientOrders)
      .where(condition)
      .orderBy(desc(clientOrders.createdAt), desc(clientOrders.id))
      .limit(limit);
  }

  async hasVerifiedPurchase(
    guildId: string,
    userId: string,
    productSlug?: string,
  ): Promise<boolean> {
    const normalizedSlug = productSlug ? toSlug(productSlug) : '';
    const checkProduct = Boolean(normalizedSlug && normalizedSlug !== 'general');

    const rows = await this.db
      .select({ id: clientOrders.id })
      .from(clientOrders)
      .where(
        checkProduct
          ? and(
              eq(clientOrders.guildId, guildId),
              eq(clientOrders.userId, userId),
              eq(clientOrders.productSlug, normalizedSlug),
              ne(clientOrders.status, 'revoked'),
            )
          : and(
              eq(clientOrders.guildId, guildId),
              eq(clientOrders.userId, userId),
              ne(clientOrders.status, 'revoked'),
            ),
      )
      .limit(1);

    return rows.length > 0;
  }

  async hasAnyActiveOrder(guildId: string, userId: string, now = new Date()): Promise<boolean> {
    const activeRows = await this.db
      .select()
      .from(clientOrders)
      .where(
        and(
          eq(clientOrders.guildId, guildId),
          eq(clientOrders.userId, userId),
          eq(clientOrders.status, 'active'),
        ),
      );

    return activeRows.some((row) => !row.expiresAt || row.expiresAt.getTime() > now.getTime());
  }

  async renewOrder(
    guildId: string,
    orderId: number,
    rawDuration: string,
    now = new Date(),
  ): Promise<OrderRow> {
    const existing = await this.getOrderById(guildId, orderId);
    if (!existing) {
      throw new Error(`Order #${orderId} was not found.`);
    }

    const baseDate =
      existing.expiresAt && existing.expiresAt.getTime() > now.getTime() ? existing.expiresAt : now;
    const parsed = parseOrderDuration(rawDuration, baseDate);
    if (!parsed.ok) {
      throw new Error(parsed.error);
    }

    const [updated] = await this.db
      .update(clientOrders)
      .set({
        status: 'active',
        expiresAt: parsed.expiresAt,
      })
      .where(and(eq(clientOrders.guildId, guildId), eq(clientOrders.id, orderId)))
      .returning();

    return updated!;
  }

  async revokeOrder(guildId: string, orderId: number): Promise<OrderRow> {
    const existing = await this.getOrderById(guildId, orderId);
    if (!existing) {
      throw new Error(`Order #${orderId} was not found.`);
    }

    const [updated] = await this.db
      .update(clientOrders)
      .set({ status: 'revoked' })
      .where(and(eq(clientOrders.guildId, guildId), eq(clientOrders.id, orderId)))
      .returning();

    return updated!;
  }

  async updateProofMessageId(
    guildId: string,
    orderId: number,
    proofMessageId: string,
  ): Promise<OrderRow | null> {
    const [updated] = await this.db
      .update(clientOrders)
      .set({ proofMessageId })
      .where(and(eq(clientOrders.guildId, guildId), eq(clientOrders.id, orderId)))
      .returning();
    return updated ?? null;
  }

  async findDueExpiredActiveOrders(now = new Date()): Promise<OrderRow[]> {
    return this.db
      .select()
      .from(clientOrders)
      .where(
        and(
          eq(clientOrders.status, 'active'),
          isNotNull(clientOrders.expiresAt),
          lte(clientOrders.expiresAt, now),
        ),
      );
  }

  async markOrdersExpired(orderIds: readonly number[]): Promise<void> {
    if (orderIds.length === 0) {
      return;
    }
    await this.db
      .update(clientOrders)
      .set({ status: 'expired' })
      .where(inArray(clientOrders.id, [...orderIds]));
  }

  async getOrderStats(guildId: string): Promise<{
    total: number;
    active: number;
    expired: number;
    revoked: number;
  }> {
    const all = await this.db
      .select({ status: clientOrders.status })
      .from(clientOrders)
      .where(eq(clientOrders.guildId, guildId));

    let active = 0;
    let expired = 0;
    let revoked = 0;
    for (const row of all) {
      if (row.status === 'active') active += 1;
      else if (row.status === 'expired') expired += 1;
      else revoked += 1;
    }
    return { total: all.length, active, expired, revoked };
  }
}
