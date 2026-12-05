import type { OrderRow, ReviewRow } from '../db/schema.js';
import type { RatingSummary } from '../services/reviewService.js';
import {
  buildComponentsV2Message,
  INDRA_COLORS,
  type CardBlock,
  type CardButtonSpec,
  type ComponentsV2Payload,
} from './cardBuilder.js';
import { isMediaUrlAllowed } from './landingCards.js';
import { isValidHttpUrl, truncateText } from './validation.js';

export interface ReviewPanelConfig {
  title: string;
  description: string;
  footerText: string;
  buttonLabel?: string | null;
  viewButtonLabel?: string | null;
  showRatingBreakdown?: boolean;
  thumbnailUrl?: string | null;
  bannerUrl?: string | null;
  accentColor?: number;
}

export const DEFAULT_REVIEW_PANEL_CONFIG: ReviewPanelConfig = {
  title: 'LEAVE A CLIENT REVIEW',
  description:
    'Enjoying our products or support? Click **Leave a Review** below, pick what you purchased, choose 1–5 stars, and share your feedback!',
  footerText: 'INDRA BOT SYSTEM • Submitted reviews appear live in Client Reviews',
  buttonLabel: 'Leave a Review',
  viewButtonLabel: 'View Client Reviews',
  showRatingBreakdown: true,
  thumbnailUrl: null,
  bannerUrl: null,
  accentColor: INDRA_COLORS.GOLD,
};

function renderStars(rating: number): string {
  const safe = Math.min(5, Math.max(1, Math.round(rating)));
  return '⭐'.repeat(safe);
}

function toUnix(value: Date | string): number {
  const d = value instanceof Date ? value : new Date(value);
  return Math.floor(d.getTime() / 1000);
}

/**
 * Build a stacked Components V2 Payment Proof card for #PAYMENT-PROOF.
 */
export function buildPaymentProofCard(input: {
  guildName: string;
  buyerUserId?: string | null;
  productTitle: string;
  productSlug: string;
  planLabel: string;
  amountText?: string | null;
  paymentMethod?: string | null;
  proofUrl?: string | null;
  notes?: string | null;
  anonymous?: boolean;
  verifiedByTag: string;
  accentColor?: number;
  confirmedAt?: Date | string;
}): ComponentsV2Payload {
  const accent = input.accentColor ?? INDRA_COLORS.GREEN;
  const containers: Array<{ accentColor?: number; blocks: CardBlock[] }> = [];

  if (isMediaUrlAllowed(input.proofUrl)) {
    containers.push({
      accentColor: accent,
      blocks: [
        {
          type: 'gallery',
          items: [
            {
              url: input.proofUrl,
              description: `Payment proof for ${truncateText(input.productTitle, 120)}`,
            },
          ],
        },
      ],
    });
  }

  const nowUnix = input.confirmedAt ? toUnix(input.confirmedAt) : Math.floor(Date.now() / 1000);
  containers.push({
    blocks: [
      {
        type: 'text',
        content: [
          '✦ **💸 VERIFIED PAYMENT PROOF** ✦',
          `-# ${input.guildName} • Confirmed <t:${nowUnix}:R>`,
        ].join('\n'),
      },
    ],
  });

  const buyerDisplay =
    input.anonymous || !input.buyerUserId
      ? '_Anonymous Verified Customer_'
      : `<@${input.buyerUserId}>`;

  const lines = [
    `### ✅ Order & Transaction Summary`,
    `• **Product:** **${truncateText(input.productTitle, 120)}** (\`${input.productSlug}\`)`,
    `• **Plan / Tier:** ${truncateText(input.planLabel, 120)}`,
    input.amountText ? `• **Amount Paid:** \`${truncateText(input.amountText, 60)}\`` : null,
    input.paymentMethod ? `• **Method:** ${truncateText(input.paymentMethod, 80)}` : null,
    `• **Client:** ${buyerDisplay}`,
    `• **Verified By:** ${input.verifiedByTag}`,
  ].filter((l): l is string => l !== null);

  const blocks: CardBlock[] = [{ type: 'text', content: lines.join('\n') }];

  if (input.notes && input.notes.trim()) {
    blocks.push({ type: 'divider' });
    blocks.push({
      type: 'text',
      content: `> ${truncateText(input.notes.trim(), 500).replace(/\n/g, '\n> ')}`,
    });
  }

  blocks.push({ type: 'divider' });
  blocks.push({
    type: 'text',
    content: '-# Thank you for trusting INDRA BOT SYSTEM!',
  });

  containers.push({
    accentColor: accent,
    blocks,
  });

  return buildComponentsV2Message({ containers });
}

/**
 * Build the Leave-a-Review prompt panel (placed in the dedicated Submit Review channel).
 */
export function buildReviewPanelCard(
  config: ReviewPanelConfig,
  summary: RatingSummary,
  guildName: string,
  options?: { guildId?: string; reviewOutputChannelId?: string | null },
): ComponentsV2Payload {
  const accent = config.accentColor ?? INDRA_COLORS.GOLD;
  const containers: Array<{ accentColor?: number; blocks: CardBlock[] }> = [];

  if (isMediaUrlAllowed(config.bannerUrl)) {
    containers.push({
      accentColor: accent,
      blocks: [
        {
          type: 'gallery',
          items: [{ url: config.bannerUrl, description: truncateText(config.title, 120) }],
        },
      ],
    });
  }

  const avgHeadline =
    summary.total > 0
      ? `⭐ **${summary.average.toFixed(2)} / 5.0** across **${summary.total}** review(s) (${summary.verifiedCount} Verified Clients)`
      : '⭐ **Share Honest Feedback & Ratings**';

  containers.push({
    blocks: [
      {
        type: 'text',
        content: [`✦ **⭐ ${truncateText(config.title, 120)}** ✦`, `-# ${avgHeadline}`].join('\n'),
      },
    ],
  });

  const destNote = options?.reviewOutputChannelId
    ? `• **Published To:** <#${options.reviewOutputChannelId}>`
    : null;

  const breakdownLine =
    summary.total > 0
      ? `**Live Rating Breakdown:** 5★ (${summary.counts[5]}) • 4★ (${summary.counts[4]}) • 3★ (${summary.counts[3]}) • 2★ (${summary.counts[2]}) • 1★ (${summary.counts[1]})`
      : '_No reviews submitted yet — be the first to leave a review!_';

  const bodyParts = [
    `> ${truncateText(config.description, 800).replace(/\n/g, '\n> ')}`,
    destNote,
  ];
  if (config.showRatingBreakdown !== false) {
    bodyParts.push('', breakdownLine);
  }
  const bodyText = bodyParts.filter((l): l is string => l !== null).join('\n');

  const mainBlocks: CardBlock[] = [];
  if (isMediaUrlAllowed(config.thumbnailUrl)) {
    mainBlocks.push({
      type: 'section',
      texts: [bodyText],
      thumbnailUrl: config.thumbnailUrl,
      thumbnailDescription: 'Leave a Review',
    });
  } else {
    mainBlocks.push({ type: 'text', content: bodyText });
  }

  const buttons: CardButtonSpec[] = [
    {
      label: truncateText(config.buttonLabel?.trim() || 'Leave a Review', 80),
      emoji: '⭐',
      style: 'primary',
      customId: 'review:open:modal',
    },
  ];
  if (options?.guildId && options?.reviewOutputChannelId) {
    buttons.push({
      label: truncateText(config.viewButtonLabel?.trim() || 'View Client Reviews', 80),
      emoji: '💬',
      style: 'link',
      url: `https://discord.com/channels/${options.guildId}/${options.reviewOutputChannelId}`,
    });
  }

  mainBlocks.push({ type: 'divider' });
  mainBlocks.push({ type: 'buttons', buttons });
  mainBlocks.push({ type: 'divider' });
  mainBlocks.push({
    type: 'text',
    content: `-# ${truncateText(config.footerText, 120)} • ${guildName}`,
  });

  containers.push({
    accentColor: accent,
    blocks: mainBlocks,
  });

  return buildComponentsV2Message({ containers });
}

/**
 * Build an individual stacked Components V2 review card posted inside #CLIENT-REVIEW.
 */
export function buildClientReviewCard(input: {
  review: ReviewRow;
  productTitle: string;
  authorName: string;
  authorAvatarUrl?: string;
  guildName: string;
  accentColor?: number;
}): ComponentsV2Payload {
  const { review, productTitle, authorName, authorAvatarUrl, guildName } = input;
  const accent = input.accentColor ?? (review.verifiedBuyer ? INDRA_COLORS.GOLD : INDRA_COLORS.CYAN);
  const badge = review.verifiedBuyer ? '✅ **Verified Client**' : '💬 **Community Review**';
  const postedUnix = toUnix(review.createdAt);

  const headerAndQuote = [
    `### ${renderStars(review.rating)}  (${review.rating}.0 / 5.0)`,
    `${badge} • **Product:** ${truncateText(productTitle, 100)}`,
    `• **Reviewer:** <@${review.userId}> (\`${truncateText(authorName, 60)}\`) • <t:${postedUnix}:R>`,
    '',
    `> ${truncateText(review.comment, 1200).replace(/\n/g, '\n> ')}`,
  ].join('\n');

  const mainBlocks: CardBlock[] = [];
  if (authorAvatarUrl && isValidHttpUrl(authorAvatarUrl)) {
    mainBlocks.push({
      type: 'section',
      texts: [headerAndQuote],
      thumbnailUrl: authorAvatarUrl,
      thumbnailDescription: `${authorName}'s avatar`,
    });
  } else {
    mainBlocks.push({ type: 'text', content: headerAndQuote });
  }

  mainBlocks.push({ type: 'divider' });
  mainBlocks.push({
    type: 'text',
    content: `-# Review #${review.id} • \`${review.productSlug}\` • ${guildName}`,
  });

  return buildComponentsV2Message({
    containers: [
      {
        blocks: [
          {
            type: 'text',
            content: `✦ **⭐ CLIENT REVIEW • ${truncateText(productTitle.toUpperCase(), 80)}** ✦`,
          },
        ],
      },
      {
        accentColor: accent,
        blocks: mainBlocks,
      },
    ],
  });
}

function formatOrderLine(order: OrderRow, includeUser: boolean): string {
  const badge =
    order.status === 'active'
      ? '🟢 Active'
      : order.status === 'expired'
        ? '⏳ Expired'
        : '⛔ Revoked';

  const expiryText = order.expiresAt
    ? `Expires <t:${toUnix(order.expiresAt)}:R> (<t:${toUnix(order.expiresAt)}:d>)`
    : 'Lifetime';

  const metaParts = [
    order.amountText ? `\`${order.amountText}\`` : null,
    order.paymentMethod || null,
    expiryText,
  ]
    .filter(Boolean)
    .join(' • ');

  const userPrefix = includeUser ? `<@${order.userId}> — ` : '';
  return `• **#${order.id}** ${badge} | ${userPrefix}**\`${order.productSlug}\`** (${truncateText(order.planLabel, 80)})\n  -# ${metaParts}`;
}

/**
 * Build a Components V2 summary card of client orders / active licenses.
 */
export function buildClientOrdersCard(input: {
  title: string;
  subtitle: string;
  orders: readonly OrderRow[];
  includeUser?: boolean;
  avatarUrl?: string;
  guildName: string;
  accentColor?: number;
}): ComponentsV2Payload {
  const accent =
    input.accentColor ??
    (input.orders.some((o) => o.status === 'active') ? INDRA_COLORS.GREEN : INDRA_COLORS.RED);

  const listText =
    input.orders.length > 0
      ? input.orders.slice(0, 15).map((o) => formatOrderLine(o, Boolean(input.includeUser))).join('\n')
      : '_No matching orders recorded yet._';

  const blocks: CardBlock[] = [];
  const headerText = `### 🪪 ${truncateText(input.title, 120)}\n-# ${truncateText(input.subtitle, 160)}`;

  if (input.avatarUrl && isValidHttpUrl(input.avatarUrl)) {
    blocks.push({
      type: 'section',
      texts: [headerText],
      thumbnailUrl: input.avatarUrl,
      thumbnailDescription: 'Client Profile',
    });
  } else {
    blocks.push({ type: 'text', content: headerText });
  }

  blocks.push({ type: 'divider' });
  blocks.push({ type: 'text', content: truncateText(listText, 3000) });
  blocks.push({ type: 'divider' });
  blocks.push({
    type: 'text',
    content: `-# Showing ${Math.min(15, input.orders.length)} of ${input.orders.length} order(s) • ${input.guildName}`,
  });

  return buildComponentsV2Message({
    containers: [
      {
        accentColor: accent,
        blocks,
      },
    ],
  });
}

/**
 * Build a Components V2 celebration card dropped in a ticket when an order is completed.
 */
export function buildOrderCompletedNoticeCard(input: {
  userId: string;
  order: OrderRow;
  roleGranted: boolean;
  roleNote?: string;
  proofChannelId?: string | null;
  guildName: string;
  accentColor?: number;
}): ComponentsV2Payload {
  const expiryLine = input.order.expiresAt
    ? `<t:${toUnix(input.order.expiresAt)}:F> (<t:${toUnix(input.order.expiresAt)}:R>)`
    : '**Lifetime / No Expiry**';

  const roleStatus = input.roleGranted
    ? '✅ Client Role assigned!'
    : input.roleNote
      ? `⚠️ ${input.roleNote}`
      : 'ℹ️ Client role not mapped yet (`/setup role`)';

  return buildComponentsV2Message({
    pingText: `<@${input.userId}>`,
    containers: [
      {
        accentColor: input.accentColor ?? INDRA_COLORS.GREEN,
        blocks: [
          {
            type: 'text',
            content: [
              `### 🎉 Order #${input.order.id} Completed!`,
              `• **Product:** \`${input.order.productSlug}\``,
              `• **Plan:** ${truncateText(input.order.planLabel, 120)}`,
              `• **Access Expiry:** ${expiryLine}`,
              `• **Role Status:** ${roleStatus}`,
              input.proofChannelId ? `• **Payment Proof:** Logged in <#${input.proofChannelId}>` : null,
            ]
              .filter(Boolean)
              .join('\n'),
          },
          { type: 'divider' },
          {
            type: 'buttons',
            buttons: [
              {
                label: 'Leave a Verified Review',
                emoji: '⭐',
                style: 'primary',
                customId: `review:for:${input.order.productSlug}`,
              },
            ],
          },
          { type: 'divider' },
          {
            type: 'text',
            content: `-# ${input.guildName} • Use /client info anytime to check your license expiry`,
          },
        ],
      },
    ],
  });
}
