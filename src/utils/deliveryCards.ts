import type { OrderRow } from '../db/schema.js';
import type { ProductRow } from '../services/productService.js';
import {
  buildComponentsV2Message,
  INDRA_COLORS,
  type CardBlock,
  type CardButtonSpec,
  type ComponentsV2Payload,
} from './cardBuilder.js';
import { truncateText } from './validation.js';

function formatBytesHuman(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return 'External Package';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * Build a clean Components V2 delivery card containing either an attached FileBuilder (.exe/.zip)
 * or a signed/external direct download button, license key, and private setup instructions.
 */
export function buildProductDeliveryCard(input: {
  readonly guildName: string;
  readonly product: ProductRow;
  readonly userId: string;
  readonly deliveryType: 'free_claim' | 'paid_order' | 'manual_deliver';
  readonly filename?: string | null;
  readonly byteSize?: number | null;
  readonly sha256?: string | null;
  readonly attachInDiscord: boolean;
  readonly attachmentName?: string | null;
  readonly downloadUrl?: string | null;
  readonly order?: OrderRow | null;
  readonly licenseKey?: string | null;
  readonly customMessage?: string | null;
  readonly grantedProductRole?: string | null;
  readonly guideChannelUrl?: string | null;
  readonly pingUser?: boolean;
}): ComponentsV2Payload {
  const isFree = input.deliveryType === 'free_claim';
  const accent = isFree
    ? input.product.accentColor || INDRA_COLORS.CYAN
    : input.product.accentColor || INDRA_COLORS.GREEN;

  const badgeTitle = isFree
    ? '✦ **🎁 FREE PRODUCT DELIVERY** ✦'
    : '✦ **📦 ORDER DELIVERED • UNLOCKED** ✦';

  const subtitle = isFree
    ? `-# ${input.guildName} • Instant Release • Claimed by <@${input.userId}>`
    : `-# ${input.guildName} • Verified Client Release for <@${input.userId}>`;

  const containers: Array<{ accentColor?: number; blocks: CardBlock[] }> = [
    {
      blocks: [
        {
          type: 'text',
          content: `${badgeTitle}\n${subtitle}`,
        },
      ],
    },
  ];

  const detailLines = [
    `### ${truncateText(input.product.title, 120)}`,
    input.order
      ? `• **Order:** \`#${input.order.id}\` (${truncateText(input.order.planLabel, 80)})`
      : null,
    input.filename
      ? `• **Package:** \`${truncateText(input.filename, 100)}\` (${formatBytesHuman(input.byteSize)})`
      : null,
    input.sha256 ? `• **SHA-256:** \`${input.sha256.slice(0, 16)}...\`` : null,
    input.grantedProductRole ? `• **Access Role Granted:** <@&${input.grantedProductRole}>` : null,
    input.product.included
      ? `• **Included:** ${truncateText(input.product.included, 300)}`
      : null,
    input.product.requirements
      ? `• **Requirements:** ${truncateText(input.product.requirements, 300)}`
      : null,
  ].filter((line): line is string => line !== null);

  const mainBlocks: CardBlock[] = [
    {
      type: 'text',
      content: detailLines.join('\n'),
    },
  ];

  const effectiveKey = input.licenseKey?.trim() || input.order?.licenseKey?.trim() || null;
  if (effectiveKey) {
    mainBlocks.push({ type: 'divider' });
    mainBlocks.push({
      type: 'text',
      content: `### 🔑 License Key / Access Token\n\`\`\`\n${truncateText(effectiveKey, 400)}\n\`\`\``,
    });
  }

  const instructions = [input.product.packageNotes?.trim(), input.customMessage?.trim()]
    .filter((v): v is string => Boolean(v))
    .join('\n\n');

  if (instructions) {
    mainBlocks.push({ type: 'divider' });
    mainBlocks.push({
      type: 'text',
      content: `### 📝 Delivery & Setup Notes\n> ${truncateText(instructions, 1200).replace(/\n/g, '\n> ')}`,
    });
  }

  if (input.attachInDiscord && input.attachmentName) {
    mainBlocks.push({ type: 'divider' });
    mainBlocks.push({
      type: 'file',
      url: `attachment://${input.attachmentName}`,
    });
  }

  const buttons: CardButtonSpec[] = [];
  if (input.downloadUrl) {
    buttons.push({
      label: input.attachInDiscord
        ? 'Mirror Download Link'
        : truncateText(`Download ${input.filename || input.product.title}`, 80),
      emoji: '⬇️',
      style: 'link',
      url: input.downloadUrl,
    });
  }
  if (input.guideChannelUrl) {
    buttons.push({
      label: 'Requirements / Guide',
      emoji: '🛠️',
      style: 'link',
      url: input.guideChannelUrl,
    });
  }
  if (!isFree && input.order) {
    buttons.push({
      label: 'Leave a Review',
      emoji: '⭐',
      style: 'primary',
      customId: `review:for:${input.product.slug}`,
    });
  }

  if (buttons.length > 0) {
    mainBlocks.push({ type: 'divider' });
    mainBlocks.push({ type: 'buttons', buttons: buttons.slice(0, 5) });
  }

  mainBlocks.push({ type: 'divider' });
  mainBlocks.push({
    type: 'text',
    content: `-# Product ID: \`${input.product.slug}\` • ${truncateText(input.product.footerText, 80)}`,
  });

  containers.push({
    accentColor: accent,
    blocks: mainBlocks,
  });

  return buildComponentsV2Message({
    ...(input.pingUser ? { pingText: `<@${input.userId}>` } : {}),
    containers,
  });
}
