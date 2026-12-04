import { and, desc, eq } from 'drizzle-orm';
import type { BotDatabase } from '../db/client.js';
import { reviews, type ReviewRow } from '../db/schema.js';
import { toSlug, truncateText } from '../utils/validation.js';

export interface RatingSummary {
  readonly total: number;
  readonly verifiedCount: number;
  readonly average: number;
  readonly counts: Record<1 | 2 | 3 | 4 | 5, number>;
}

export class ReviewService {
  constructor(private readonly db: BotDatabase) {}

  async createReview(input: {
    guildId: string;
    userId: string;
    productSlug: string;
    rating: number;
    comment: string;
    verifiedBuyer: boolean;
    messageId?: string | null;
    createdAt?: Date;
  }): Promise<ReviewRow> {
    const rating = Math.min(5, Math.max(1, Math.round(input.rating)));
    const comment = truncateText(input.comment.trim(), 1200);
    if (!comment) {
      throw new Error('Review comment cannot be empty.');
    }

    const slug = toSlug(input.productSlug) || 'general';
    const [row] = await this.db
      .insert(reviews)
      .values({
        guildId: input.guildId,
        userId: input.userId,
        productSlug: slug,
        rating,
        comment,
        verifiedBuyer: input.verifiedBuyer,
        messageId: input.messageId ?? null,
        ...(input.createdAt ? { createdAt: input.createdAt } : {}),
      })
      .returning();

    return row!;
  }

  async getReviewById(guildId: string, reviewId: number): Promise<ReviewRow | null> {
    const rows = await this.db
      .select()
      .from(reviews)
      .where(and(eq(reviews.guildId, guildId), eq(reviews.id, reviewId)))
      .limit(1);
    return rows[0] ?? null;
  }

  async listReviews(guildId: string, productSlug?: string, limit = 20): Promise<ReviewRow[]> {
    const slug = productSlug ? toSlug(productSlug) : '';
    const condition = slug
      ? and(eq(reviews.guildId, guildId), eq(reviews.productSlug, slug))
      : eq(reviews.guildId, guildId);

    return this.db
      .select()
      .from(reviews)
      .where(condition)
      .orderBy(desc(reviews.createdAt), desc(reviews.id))
      .limit(limit);
  }

  async updateMessageId(
    guildId: string,
    reviewId: number,
    messageId: string,
  ): Promise<ReviewRow | null> {
    const [row] = await this.db
      .update(reviews)
      .set({ messageId })
      .where(and(eq(reviews.guildId, guildId), eq(reviews.id, reviewId)))
      .returning();
    return row ?? null;
  }

  async deleteReview(guildId: string, reviewId: number): Promise<ReviewRow | null> {
    const existing = await this.getReviewById(guildId, reviewId);
    if (!existing) {
      return null;
    }

    await this.db
      .delete(reviews)
      .where(and(eq(reviews.guildId, guildId), eq(reviews.id, reviewId)));
    return existing;
  }

  async getRatingSummary(guildId: string, productSlug?: string): Promise<RatingSummary> {
    const slug = productSlug ? toSlug(productSlug) : '';
    const condition = slug
      ? and(eq(reviews.guildId, guildId), eq(reviews.productSlug, slug))
      : eq(reviews.guildId, guildId);

    const rows = await this.db
      .select({
        rating: reviews.rating,
        verifiedBuyer: reviews.verifiedBuyer,
      })
      .from(reviews)
      .where(condition);

    const counts: Record<1 | 2 | 3 | 4 | 5, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    let sum = 0;
    let verifiedCount = 0;

    for (const row of rows) {
      const clamped = Math.min(5, Math.max(1, row.rating)) as 1 | 2 | 3 | 4 | 5;
      counts[clamped] += 1;
      sum += clamped;
      if (row.verifiedBuyer) {
        verifiedCount += 1;
      }
    }

    const total = rows.length;
    const average = total > 0 ? Math.round((sum / total) * 100) / 100 : 0;

    return { total, verifiedCount, average, counts };
  }
}
