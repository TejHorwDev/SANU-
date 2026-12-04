import type { GuildConfigRow } from '../db/schema.js';
import type { ProductRow, ProductStatus } from '../services/productService.js';
import {
  buildComponentsV2Message,
  INDRA_COLORS,
  type CardBlock,
  type CardButtonSpec,
  type ComponentsV2Payload,
} from './cardBuilder.js';
import { isMediaUrlAllowed } from './landingCards.js';
import { truncateText } from './validation.js';

export const PRODUCT_STATUS_META: Record<
  ProductStatus,
  { readonly badge: string; readonly label: string; readonly color: number }
> = {
  available: { badge: '🟢', label: 'AVAILABLE', color: INDRA_COLORS.GREEN },
  updating: { badge: '🟡', label: 'UPDATING', color: INDRA_COLORS.GOLD },
  out_of_stock: { badge: '🔴', label: 'OUT OF STOCK', color: INDRA_COLORS.RED },
  discontinued: { badge: '⚫', label: 'DISCONTINUED', color: INDRA_COLORS.NEUTRAL },
};

export function getProductStatusMeta(status: string) {
  return (
    PRODUCT_STATUS_META[status as ProductStatus] ?? {
      badge: '🟢',
      label: status.toUpperCase(),
      color: INDRA_COLORS.GREEN,
    }
  );
}

/**
 * Build a stacked Components V2 product showcase card with interactive Buy & Support controls.
 */
export function buildProductCard(
  product: ProductRow,
  guildId: string,
  guildConfig?: GuildConfigRow | null,
): ComponentsV2Payload {
  const statusMeta = getProductStatusMeta(product.status);
  const accent =
    product.status === 'available' ? product.accentColor || INDRA_COLORS.RED : statusMeta.color;
  const containers: Array<{ accentColor?: number; blocks: CardBlock[] }> = [];

  if (isMediaUrlAllowed(product.bannerUrl)) {
    containers.push({
      accentColor: accent,
      blocks: [
        {
          type: 'gallery',
          items: [{ url: product.bannerUrl, description: truncateText(product.title, 200) }],
        },
      ],
    });
  }

  const headerLines = [
    `✦ **${truncateText(product.category.toUpperCase(), 40)} • ${truncateText(product.title, 120)}** ✦`,
    `-# ${statusMeta.badge} **${statusMeta.label}** • License: ${truncateText(product.license, 60)} • Delivery: ${truncateText(product.delivery, 80)}`,
  ];
  if (product.promoText && product.promoText.trim().length > 0) {
    headerLines.push(`-# 🔥 ${truncateText(product.promoText.trim(), 120)}`);
  }

  containers.push({
    blocks: [{ type: 'text', content: headerLines.join('\n') }],
  });

  const mainBlocks: CardBlock[] = [];
  const featuresText =
    product.featuresJson.length > 0
      ? `### ✨ Key Features\n> ${product.featuresJson.map((f) => `• ${f}`).join('\n> ')}`
      : '### 📦 Product Overview\n> Official digital release by **INDRA BOT SYSTEM**. Use the buttons below to purchase or ask staff before ordering.';

  if (isMediaUrlAllowed(product.thumbnailUrl)) {
    mainBlocks.push({
      type: 'section',
      texts: [truncateText(featuresText, 3000)],
      thumbnailUrl: product.thumbnailUrl,
      thumbnailDescription: truncateText(product.title, 120),
    });
  } else {
    mainBlocks.push({
      type: 'text',
      content: truncateText(featuresText, 3000),
    });
  }

  mainBlocks.push({ type: 'divider' });

  const plansText =
    product.plansJson.length > 0
      ? `### 💳 Plans & Pricing\n${product.plansJson
          .map((plan) => `• **${truncateText(plan.label, 80)}** — \`${truncateText(plan.price, 40)}\``)
          .join('\n')}`
      : '### 💳 Pricing\n• **Custom / Direct Quote** — Open a ticket below for current pricing.';

  mainBlocks.push({
    type: 'text',
    content: truncateText(plansText, 1800),
  });

  const detailLines = [
    product.included ? `📦 **Included:** ${truncateText(product.included, 350)}` : null,
    product.requirements ? `⚙️ **Requirements:** ${truncateText(product.requirements, 350)}` : null,
    product.refundPolicy ? `🛡️ **Policy:** ${truncateText(product.refundPolicy, 350)}` : null,
  ].filter((line): line is string => line !== null);

  if (detailLines.length > 0) {
    mainBlocks.push({ type: 'divider' });
    mainBlocks.push({
      type: 'text',
      content: detailLines.join('\n'),
    });
  }

  const buttons: CardButtonSpec[] = [
    {
      label: product.status === 'available' ? 'Buy Now' : `Status: ${statusMeta.label}`,
      emoji: '🛒',
      style: product.status === 'available' ? 'success' : 'secondary',
      customId: `shop:buy:${product.slug}`,
      disabled: product.status !== 'available',
    },
    {
      label: 'Ask Question',
      emoji: '🎫',
      style: 'primary',
      customId: `shop:ask:${product.slug}`,
    },
  ];

  const reqChannelId = guildConfig?.guideChannels['requirements'];
  if (reqChannelId) {
    buttons.push({
      label: 'Requirements',
      emoji: '🛠️',
      style: 'link',
      url: `https://discord.com/channels/${guildId}/${reqChannelId}`,
    });
  }

  mainBlocks.push({ type: 'divider' });
  mainBlocks.push({ type: 'buttons', buttons });
  mainBlocks.push({ type: 'divider' });
  mainBlocks.push({
    type: 'text',
    content: `-# Product ID: \`${product.slug}\` • ${truncateText(product.footerText, 80)}`,
  });

  containers.push({
    accentColor: accent,
    blocks: mainBlocks,
  });

  return buildComponentsV2Message({ containers });
}

/**
 * Build an ephemeral plan selection card when a multi-plan product's Buy Now button is clicked.
 */
export function buildPlanSelectionCard(product: ProductRow): ComponentsV2Payload {
  const options = product.plansJson.slice(0, 25).map((plan, index) => ({
    label: truncateText(plan.label, 100),
    value: String(index),
    description: truncateText(`Price: ${plan.price} • Click to open checkout form`, 100),
    emoji: '💎',
  }));

  return buildComponentsV2Message({
    containers: [
      {
        accentColor: product.accentColor || INDRA_COLORS.GREEN,
        blocks: [
          {
            type: 'text',
            content: [
              `### 🛒 Purchase — ${truncateText(product.title, 120)}`,
              '> Select the license duration or tier you want below. A quick checkout form will open immediately to create your private ticket.',
            ].join('\n'),
          },
          { type: 'divider' },
          {
            type: 'select',
            customId: `shop:selectplan:${product.slug}`,
            placeholder: 'Choose your plan...',
            options,
          },
        ],
      },
    ],
  });
}
