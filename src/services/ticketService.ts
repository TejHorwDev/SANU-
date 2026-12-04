import { and, desc, eq, inArray, max } from 'drizzle-orm';
import type { BotDatabase } from '../db/client.js';
import { tickets } from '../db/schema.js';
import { INDRA_COLORS } from '../utils/cardBuilder.js';
import { toSlug } from '../utils/validation.js';

export type TicketRow = typeof tickets.$inferSelect;

export type TicketCategory = 'purchase' | 'support' | 'project' | 'billing';

export const MAX_OPEN_TICKETS_PER_USER = 3;

export interface TicketCategoryMeta {
  readonly id: TicketCategory;
  readonly label: string;
  readonly emoji: string;
  readonly description: string;
  readonly accentColor: number;
}

export const TICKET_CATEGORIES: readonly TicketCategoryMeta[] = [
  {
    id: 'purchase',
    label: 'Buy / Place Order',
    emoji: '🛒',
    description: 'Purchase a license, pick payment method, or ask about plans',
    accentColor: INDRA_COLORS.GREEN,
  },
  {
    id: 'support',
    label: 'Technical Support',
    emoji: '🛠️',
    description: 'Installation help, runtime errors, or configuration issues',
    accentColor: INDRA_COLORS.CYAN,
  },
  {
    id: 'project',
    label: 'Custom Project Quote',
    emoji: '💎',
    description: 'Request custom Discord bots, tools, or web panels',
    accentColor: INDRA_COLORS.BLURPLE,
  },
  {
    id: 'billing',
    label: 'License / Account Help',
    emoji: '🔑',
    description: 'HWID resets, key renewals, or order verification',
    accentColor: INDRA_COLORS.GOLD,
  },
];

export function getTicketCategoryMeta(category: string): TicketCategoryMeta {
  return (
    TICKET_CATEGORIES.find((c) => c.id === category) ?? {
      id: 'support',
      label: 'Support Ticket',
      emoji: '🎫',
      description: 'General support request',
      accentColor: INDRA_COLORS.RED,
    }
  );
}

export function formatTicketNumber(ticketNumber: number): string {
  return String(ticketNumber).padStart(4, '0');
}

export function sanitizeTicketChannelName(ticketNumber: number, username: string): string {
  const userPart = (toSlug(username) || 'member').slice(0, 20);
  return `ticket-${formatTicketNumber(ticketNumber)}-${userPart}`;
}

export interface TranscriptMessageEntry {
  readonly createdAtMs: number;
  readonly authorTag: string;
  readonly authorId: string;
  readonly isBot: boolean;
  readonly content: string;
  readonly attachmentUrls: readonly string[];
}

export function buildTranscriptText(
  entries: readonly TranscriptMessageEntry[],
  meta: {
    guildName: string;
    ticketNumber: number;
    category: string;
    userId: string;
    closedByTag?: string;
    closeReason?: string;
  },
): string {
  const numStr = formatTicketNumber(meta.ticketNumber);
  const headerLines = [
    `=== INDRA BOT SYSTEM — TICKET #${numStr} TRANSCRIPT ===`,
    `Server: ${meta.guildName}`,
    `Ticket Owner ID: ${meta.userId}`,
    `Category: ${meta.category}`,
    `Generated: ${new Date().toISOString()}`,
    meta.closedByTag ? `Closed By: ${meta.closedByTag}` : null,
    meta.closeReason ? `Reason: ${meta.closeReason}` : null,
    `Messages Recorded: ${entries.length}`,
    '============================================================',
    '',
  ].filter((l): l is string => l !== null);

  const sorted = [...entries].sort((a, b) => a.createdAtMs - b.createdAtMs);
  const bodyLines = sorted.map((entry) => {
    const ts = new Date(entry.createdAtMs).toISOString();
    const roleTag = entry.isBot ? ' [BOT]' : '';
    const text = entry.content.trim() || '(components / embed / empty text)';
    const attach =
      entry.attachmentUrls.length > 0 ? ` | Attachments: ${entry.attachmentUrls.join(', ')}` : '';
    return `[${ts}] ${entry.authorTag}${roleTag} (${entry.authorId}): ${text}${attach}`;
  });

  return `${headerLines.join('\n')}${bodyLines.join('\n')}\n`;
}

export class TicketService {
  constructor(private readonly db: BotDatabase) {}

  async allocateNextTicketNumber(guildId: string): Promise<number> {
    const [row] = await this.db
      .select({ maxNumber: max(tickets.ticketNumber) })
      .from(tickets)
      .where(eq(tickets.guildId, guildId));

    return Number(row?.maxNumber ?? 0) + 1;
  }

  async createTicket(input: {
    guildId: string;
    ticketNumber?: number;
    channelId: string;
    userId: string;
    category: string;
    productSlug?: string | null;
    planLabel?: string | null;
    paymentMethod?: string | null;
    notes?: string | null;
  }): Promise<TicketRow> {
    const maxAttempts = input.ticketNumber ? 1 : 3;

    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      const ticketNumber =
        input.ticketNumber ?? (await this.allocateNextTicketNumber(input.guildId));
      try {
        const [row] = await this.db
          .insert(tickets)
          .values({
            guildId: input.guildId,
            ticketNumber,
            channelId: input.channelId,
            userId: input.userId,
            category: input.category,
            productSlug: input.productSlug ?? null,
            planLabel: input.planLabel ?? null,
            paymentMethod: input.paymentMethod ?? null,
            notes: input.notes ?? null,
            status: 'open',
          })
          .returning();
        return row!;
      } catch (error) {
        const pgCode = (error as { code?: string })?.code;
        if (pgCode === '23505' && attempt < maxAttempts - 1) {
          continue;
        }
        throw error;
      }
    }

    throw new Error('Could not allocate unique ticket number.');
  }

  async getTicketById(guildId: string, ticketId: number): Promise<TicketRow | null> {
    const rows = await this.db
      .select()
      .from(tickets)
      .where(and(eq(tickets.guildId, guildId), eq(tickets.id, ticketId)))
      .limit(1);
    return rows[0] ?? null;
  }

  async getTicketByChannel(channelId: string): Promise<TicketRow | null> {
    const rows = await this.db
      .select()
      .from(tickets)
      .where(eq(tickets.channelId, channelId))
      .limit(1);
    return rows[0] ?? null;
  }

  async listOpenTicketsForUser(guildId: string, userId: string): Promise<TicketRow[]> {
    return this.db
      .select()
      .from(tickets)
      .where(
        and(
          eq(tickets.guildId, guildId),
          eq(tickets.userId, userId),
          inArray(tickets.status, ['open', 'claimed']),
        ),
      )
      .orderBy(desc(tickets.createdAt));
  }

  async claimTicket(guildId: string, ticketId: number, staffUserId: string): Promise<TicketRow> {
    const [row] = await this.db
      .update(tickets)
      .set({ claimedBy: staffUserId, status: 'claimed' })
      .where(and(eq(tickets.guildId, guildId), eq(tickets.id, ticketId)))
      .returning();

    if (!row) {
      throw new Error(`Ticket #${ticketId} was not found.`);
    }
    return row;
  }

  async closeTicket(
    guildId: string,
    ticketId: number,
    transcriptText?: string | null,
  ): Promise<TicketRow> {
    const [row] = await this.db
      .update(tickets)
      .set({
        status: 'closed',
        closedAt: new Date(),
        ...(transcriptText !== undefined ? { transcriptText } : {}),
      })
      .where(and(eq(tickets.guildId, guildId), eq(tickets.id, ticketId)))
      .returning();

    if (!row) {
      throw new Error(`Ticket #${ticketId} was not found.`);
    }
    return row;
  }

  async reopenTicket(guildId: string, ticketId: number): Promise<TicketRow> {
    const existing = await this.getTicketById(guildId, ticketId);
    if (!existing) {
      throw new Error(`Ticket #${ticketId} was not found.`);
    }

    const nextStatus = existing.claimedBy ? 'claimed' : 'open';
    const [row] = await this.db
      .update(tickets)
      .set({ status: nextStatus, closedAt: null })
      .where(and(eq(tickets.guildId, guildId), eq(tickets.id, ticketId)))
      .returning();

    return row!;
  }

  async updateChannelId(guildId: string, ticketId: number, channelId: string): Promise<TicketRow> {
    const [row] = await this.db
      .update(tickets)
      .set({ channelId })
      .where(and(eq(tickets.guildId, guildId), eq(tickets.id, ticketId)))
      .returning();
    if (!row) {
      throw new Error(`Ticket #${ticketId} was not found.`);
    }
    return row;
  }

  async deleteTicketRecord(guildId: string, ticketId: number): Promise<void> {
    await this.db
      .delete(tickets)
      .where(and(eq(tickets.guildId, guildId), eq(tickets.id, ticketId)));
  }

  async getGuildTicketStats(guildId: string): Promise<{
    total: number;
    open: number;
    claimed: number;
    closed: number;
  }> {
    const all = await this.db.select().from(tickets).where(eq(tickets.guildId, guildId));
    let open = 0;
    let claimed = 0;
    let closed = 0;
    for (const row of all) {
      if (row.status === 'open') {
        open += 1;
      } else if (row.status === 'claimed') {
        claimed += 1;
      } else {
        closed += 1;
      }
    }
    return { total: all.length, open, claimed, closed };
  }
}
