import {
  formatTicketNumber,
  getTicketCategoryMeta,
  TICKET_CATEGORIES,
  type TicketRow,
} from '../services/ticketService.js';
import {
  buildComponentsV2Message,
  INDRA_COLORS,
  type CardBlock,
  type CardButtonSpec,
  type ComponentsV2Payload,
} from './cardBuilder.js';
import { isMediaUrlAllowed } from './landingCards.js';
import { truncateText } from './validation.js';

export interface TicketPanelConfig {
  title: string;
  eyebrow?: string | null;
  description: string;
  footerText: string;
  selectPlaceholder?: string | null;
  showCategorySelect?: boolean;
  showQuickButtons?: boolean;
  thumbnailUrl?: string | null;
  bannerUrl?: string | null;
  accentColor?: number;
}

export const DEFAULT_TICKET_PANEL_CONFIG: TicketPanelConfig = {
  title: 'SUPPORT & PURCHASE DESK',
  eyebrow: 'Fast Response • Private 1-on-1 Support & Order Processing',
  description:
    'Need to buy a product, ask technical questions, or request a custom bot/panel? Pick a category below to open a private 1-on-1 channel with our team.',
  footerText: 'INDRA BOT SYSTEM • Private Encrypted Support Channels',
  selectPlaceholder: 'Select ticket type to open a private channel...',
  showCategorySelect: true,
  showQuickButtons: true,
  thumbnailUrl: null,
  bannerUrl: null,
  accentColor: INDRA_COLORS.RED,
};

/**
 * Build the public stacked Components V2 panel posted in #TICKET.
 */
export function buildTicketPanelCard(
  config: TicketPanelConfig,
  staffRoleIds: readonly string[] = [],
): ComponentsV2Payload {
  const accent = config.accentColor ?? INDRA_COLORS.RED;
  const containers: Array<{ accentColor?: number; blocks: CardBlock[] }> = [];

  if (isMediaUrlAllowed(config.bannerUrl)) {
    containers.push({
      accentColor: accent,
      blocks: [
        {
          type: 'gallery',
          items: [{ url: config.bannerUrl, description: truncateText(config.title, 200) }],
        },
      ],
    });
  }

  const eyebrow =
    config.eyebrow?.trim() || 'Fast Response • Private 1-on-1 Support & Order Processing';

  containers.push({
    blocks: [
      {
        type: 'text',
        content: [
          `✦ **🎫 ${truncateText(config.title, 120)}** ✦`,
          `-# ${truncateText(eyebrow, 160)}`,
        ].join('\n'),
      },
    ],
  });

  const bodyLines = [
    `> ${truncateText(config.description, 800).replace(/\n/g, '\n> ')}`,
    '',
    ...TICKET_CATEGORIES.map((cat) => `${cat.emoji} **${cat.label}** — ${cat.description}`),
  ].join('\n');

  const mainBlocks: CardBlock[] = [];
  if (isMediaUrlAllowed(config.thumbnailUrl)) {
    mainBlocks.push({
      type: 'section',
      texts: [bodyLines],
      thumbnailUrl: config.thumbnailUrl,
      thumbnailDescription: 'Support Desk',
    });
  } else {
    mainBlocks.push({ type: 'text', content: bodyLines });
  }

  if (config.showCategorySelect !== false) {
    mainBlocks.push({ type: 'divider' });
    mainBlocks.push({
      type: 'select',
      customId: 'ticket:panel:select',
      placeholder: truncateText(
        config.selectPlaceholder?.trim() || 'Select ticket type to open a private channel...',
        150,
      ),
      options: TICKET_CATEGORIES.map((cat) => ({
        label: cat.label,
        value: cat.id,
        description: truncateText(cat.description, 100),
        emoji: cat.emoji,
      })),
    });
  }

  if (config.showQuickButtons !== false) {
    if (config.showCategorySelect === false) {
      mainBlocks.push({ type: 'divider' });
    }
    const quickButtons: CardButtonSpec[] = TICKET_CATEGORIES.map((cat, idx) => ({
      label: cat.label,
      emoji: cat.emoji,
      style: idx === 0 ? 'success' : idx === 1 ? 'primary' : 'secondary',
      customId: `ticket:open:${cat.id}`,
    }));
    mainBlocks.push({ type: 'buttons', buttons: quickButtons });
  }

  mainBlocks.push({ type: 'divider' });
  const staffSummary =
    staffRoleIds.length > 0
      ? `Handled by ${staffRoleIds.map((id) => `<@&${id}>`).join(', ')}`
      : 'Handled by Staff Team';
  mainBlocks.push({
    type: 'text',
    content: `-# ${truncateText(config.footerText, 120)} • ${staffSummary}`,
  });

  containers.push({
    accentColor: accent,
    blocks: mainBlocks,
  });

  return buildComponentsV2Message({ containers });
}

/**
 * Build the ticket control card posted inside each private ticket channel.
 */
export function buildTicketControlCard(
  ticket: TicketRow,
  guildName: string,
  mentionLine?: string,
  accentColor?: number,
): ComponentsV2Payload {
  const numStr = formatTicketNumber(ticket.ticketNumber);
  const meta = getTicketCategoryMeta(ticket.category);

  const isClosed = ticket.status === 'closed';
  const isClaimed = Boolean(ticket.claimedBy) && !isClosed;

  const statusText = isClosed
    ? '🔒 **Closed** — Saved transcript & locked'
    : isClaimed
      ? `🔵 **Claimed** by <@${ticket.claimedBy}>`
      : '🟢 **Open** — Waiting for Staff assistance';

  const accent =
    accentColor ??
    (isClosed ? INDRA_COLORS.RED : isClaimed ? INDRA_COLORS.CYAN : meta.accentColor);

  const createdAtDate =
    ticket.createdAt instanceof Date ? ticket.createdAt : new Date(ticket.createdAt);
  const openedUnix = Math.floor(createdAtDate.getTime() / 1000);
  const infoLines = [
    `### ${meta.emoji} Ticket Information`,
    `• **Status:** ${statusText}`,
    `• **Ticket Owner:** <@${ticket.userId}>`,
    `• **Category:** ${meta.label}`,
    `• **Opened:** <t:${openedUnix}:R>`,
    ticket.claimedBy ? `• **Assigned Staff:** <@${ticket.claimedBy}>` : null,
  ].filter((line): line is string => line !== null);

  const blocks: CardBlock[] = [{ type: 'text', content: infoLines.join('\n') }];

  const orderLines = [
    ticket.productSlug ? `• **Product:** \`${ticket.productSlug}\`` : null,
    ticket.planLabel ? `• **Selected Plan:** ${truncateText(ticket.planLabel, 120)}` : null,
    ticket.paymentMethod ? `• **Payment Method:** ${truncateText(ticket.paymentMethod, 120)}` : null,
    ticket.notes
      ? `• **Details / Notes:**\n> ${truncateText(ticket.notes, 1000).replace(/\n/g, '\n> ')}`
      : null,
  ].filter((line): line is string => line !== null);

  if (orderLines.length > 0) {
    blocks.push({ type: 'divider' });
    blocks.push({
      type: 'text',
      content: `### 📋 Request Details\n${orderLines.join('\n')}`,
    });
  }

  blocks.push({ type: 'divider' });

  const showCompleteOrder =
    !isClosed && (ticket.category === 'purchase' || Boolean(ticket.productSlug));

  const actionButtons: CardButtonSpec[] = isClosed
    ? [
        {
          label: 'Reopen Ticket',
          emoji: '🔓',
          style: 'success',
          customId: `ticket:reopen:${ticket.id}`,
        },
        {
          label: 'Delete Channel',
          emoji: '🗑️',
          style: 'danger',
          customId: `ticket:delete:${ticket.id}`,
        },
        {
          label: 'Transcript',
          emoji: '📄',
          style: 'secondary',
          customId: `ticket:transcript:${ticket.id}`,
        },
      ]
    : [
        {
          label: ticket.claimedBy ? 'Claimed' : 'Claim Ticket',
          emoji: '🙋',
          style: 'primary',
          customId: `ticket:claim:${ticket.id}`,
          disabled: Boolean(ticket.claimedBy),
        },
        ...(showCompleteOrder
          ? [
              {
                label: 'Complete Order',
                emoji: '✅',
                style: 'success' as const,
                customId: `ticket:complete:${ticket.id}`,
              },
            ]
          : []),
        {
          label: 'Close Ticket',
          emoji: '🔒',
          style: 'danger',
          customId: `ticket:close:${ticket.id}`,
        },
        {
          label: 'Save Transcript',
          emoji: '📄',
          style: 'secondary',
          customId: `ticket:transcript:${ticket.id}`,
        },
      ];

  blocks.push({ type: 'buttons', buttons: actionButtons });
  blocks.push({ type: 'divider' });
  blocks.push({
    type: 'text',
    content: `-# ${guildName} • Staff can use /ticket add, /ticket remove, /ticket claim, /ticket close`,
  });

  return buildComponentsV2Message({
    pingText: mentionLine,
    containers: [
      {
        blocks: [
          {
            type: 'text',
            content: `✦ **🎫 TICKET #${numStr} • ${meta.label.toUpperCase()}** ✦`,
          },
        ],
      },
      {
        accentColor: accent,
        blocks,
      },
    ],
  });
}

/**
 * Build a transcript summary card for the #transcript log channel (embeds the .txt file inside the V2 container).
 */
export function buildTicketTranscriptLogCard(
  ticket: TicketRow,
  meta: {
    guildName: string;
    closedByTag: string;
    closeReason?: string;
    messageCount: number;
    fileName?: string;
    accentColor?: number;
  },
): ComponentsV2Payload {
  const numStr = formatTicketNumber(ticket.ticketNumber);
  const categoryMeta = getTicketCategoryMeta(ticket.category);
  const closedUnix = Math.floor(Date.now() / 1000);

  const blocks: CardBlock[] = [
    {
      type: 'text',
      content: [
        `• **Ticket Owner:** <@${ticket.userId}> (\`${ticket.userId}\`)`,
        `• **Category:** ${categoryMeta.emoji} ${categoryMeta.label}`,
        ticket.productSlug ? `• **Product:** \`${ticket.productSlug}\`` : null,
        ticket.planLabel ? `• **Plan:** ${truncateText(ticket.planLabel, 100)}` : null,
        `• **Claimed By:** ${ticket.claimedBy ? `<@${ticket.claimedBy}>` : '_Unclaimed_'}`,
        `• **Closed By:** ${meta.closedByTag}`,
        meta.closeReason ? `• **Close Reason:** ${truncateText(meta.closeReason, 300)}` : null,
        `• **Messages Logged:** **${meta.messageCount}**`,
        `• **Archived:** <t:${closedUnix}:R>`,
      ]
        .filter(Boolean)
        .join('\n'),
    },
  ];

  if (meta.fileName) {
    blocks.push({ type: 'divider' });
    blocks.push({
      type: 'file',
      url: `attachment://${meta.fileName}`,
    });
  }

  blocks.push({ type: 'divider' });
  blocks.push({
    type: 'text',
    content: `-# ${meta.guildName} • Transcript stored in PostgreSQL & archived here`,
  });

  return buildComponentsV2Message({
    containers: [
      {
        blocks: [
          {
            type: 'text',
            content: `✦ **📄 TICKET #${numStr} TRANSCRIPT LOG** ✦`,
          },
        ],
      },
      {
        accentColor: meta.accentColor ?? INDRA_COLORS.CYAN,
        blocks,
      },
    ],
  });
}
