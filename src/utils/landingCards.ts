import type { GuideFaqItem, GuildConfigRow } from '../db/schema.js';
import type { GuideRow } from '../services/guideService.js';
import {
  buildComponentsV2Message,
  INDRA_COLORS,
  type CardBlock,
  type CardButtonSpec,
  type ComponentsV2Payload,
} from './cardBuilder.js';
import { isValidHttpUrl, truncateText } from './validation.js';

export type AccentTheme = 'red' | 'gold' | 'green' | 'cyan' | 'blurple';

export const ACCENT_COLOR_MAP: Record<AccentTheme, number> = {
  red: INDRA_COLORS.RED,
  gold: INDRA_COLORS.GOLD,
  green: INDRA_COLORS.GREEN,
  cyan: INDRA_COLORS.CYAN,
  blurple: INDRA_COLORS.BLURPLE,
};

export const ACCENT_CHOICES = [
  { name: 'Red (INDRA Brand)', value: 'red' },
  { name: 'Gold (Highlight / Sale)', value: 'gold' },
  { name: 'Green (Online / Success)', value: 'green' },
  { name: 'Cyan (Info / Guide)', value: 'cyan' },
  { name: 'Blurple (Discord)', value: 'blurple' },
] as const;

export interface WelcomePanelConfig {
  title: string;
  subtitle: string;
  bannerUrl?: string | null;
  accentColor?: number;
  pingUser: boolean;
}

export interface RulesPanelConfig {
  title: string;
  subtitle?: string;
  rulesText: string;
  thumbnailUrl?: string | null;
  bannerUrl?: string | null;
  accentColor?: number;
}

export interface LinkDirectoryItem {
  id: string;
  label: string;
  url: string;
  description?: string;
  emoji?: string;
}

export interface LinksPanelConfig {
  title: string;
  description: string;
  pingMembers: boolean;
  thumbnailUrl?: string | null;
  bannerUrl?: string | null;
  accentColor?: number;
  items: LinkDirectoryItem[];
}

export const DEFAULT_WELCOME_CONFIG: WelcomePanelConfig = {
  title: 'WELCOME TO THE SERVER',
  subtitle:
    'Welcome aboard! Explore our product showcase, setup guides, and support desk anytime using the links below.',
  bannerUrl: null,
  accentColor: INDRA_COLORS.RED,
  pingUser: true,
};

export const DEFAULT_RULES_TEXT = [
  '1. Be respectful to everyone.',
  '2. No spam, no advertising, and no DM advertising.',
  '3. Keep conversations in the right channels.',
  '4. No illegal, NSFW, or inappropriate content.',
  '5. No harassment, bullying, racism, or discrimination.',
  "6. No doxxing, threats, or sharing anyone's private information.",
  '7. No excessive pinging, mass mentions, or unnecessary notifications.',
  '8. No impersonating staff, members, or other people.',
  '9. No drama, toxicity, or unnecessary arguments.',
  '10. Do not exploit bugs, loopholes, or vulnerabilities.',
  "11. Follow Discord's Terms of Service and Community Guidelines.",
  '12. Respect staff decisions and follow their instructions.',
  '13. Keep your profile, username, and content appropriate.',
  '14. Use common sense and treat everyone fairly.',
  '15. Breaking the rules may result in a warning, mute, kick, or ban.',
].join('\n');

export const DEFAULT_RULES_CONFIG: RulesPanelConfig = {
  title: 'SERVER RULES & GUIDELINES',
  subtitle: 'Read carefully before participating in the community',
  rulesText: DEFAULT_RULES_TEXT,
  thumbnailUrl: null,
  bannerUrl: null,
  accentColor: INDRA_COLORS.RED,
};

export const DEFAULT_LINKS_CONFIG: LinksPanelConfig = {
  title: 'INDRA OFFICIAL DIRECTORY',
  description:
    'Welcome to our official directory! Use only the verified links below to access our website, docs, and portals.',
  pingMembers: true,
  thumbnailUrl: null,
  bannerUrl: null,
  accentColor: INDRA_COLORS.RED,
  items: [],
};

function chunkButtons(buttons: readonly CardButtonSpec[], size = 5): CardButtonSpec[][] {
  const rows: CardButtonSpec[][] = [];
  for (let i = 0; i < buttons.length; i += size) {
    rows.push(buttons.slice(i, i + size));
  }
  return rows;
}

/**
 * Resolve the primary shop channel deterministically (avoiding PostgreSQL JSONB key-order drift).
 */
export function resolvePrimaryShopChannelId(
  shopChannels: Record<string, string> | undefined,
): string | undefined {
  if (!shopChannels) {
    return undefined;
  }
  const preferredOrder = [
    'external-max',
    'internal-max',
    'streamer-max',
    'fps-booster',
    'projects',
  ];
  for (const key of preferredOrder) {
    if (shopChannels[key]) {
      return shopChannels[key];
    }
  }
  return Object.values(shopChannels).find((id) => Boolean(id));
}

export function isMediaUrlAllowed(url: string | null | undefined): url is string {
  return Boolean(
    url &&
      (isValidHttpUrl(url) || url.startsWith('attachment://') || url.startsWith('dbmedia://')),
  );
}

function applyWelcomePlaceholders(
  raw: string,
  vars: { userId: string; username: string; guildName: string; memberCount: number },
): string {
  return raw
    .replace(/\{user\}/gi, `<@${vars.userId}>`)
    .replace(/\{username\}/gi, vars.username)
    .replace(/\{server\}/gi, vars.guildName)
    .replace(/\{memberCount\}/gi, String(vars.memberCount));
}

/**
 * Build the upgraded stacked Components V2 #WELCOME card (supports GIFs, videos, and images).
 */
export function buildWelcomeCard(input: {
  guildId: string;
  guildName: string;
  userId: string;
  username: string;
  avatarUrl: string;
  accountCreatedAtMs?: number;
  joinedAtMs?: number;
  memberCount: number;
  welcomeConfig: WelcomePanelConfig;
  guildConfig: GuildConfigRow | null;
}): ComponentsV2Payload {
  const {
    guildId,
    guildName,
    userId,
    username,
    avatarUrl,
    accountCreatedAtMs,
    joinedAtMs,
    memberCount,
    welcomeConfig,
    guildConfig,
  } = input;

  const templateVars = { userId, username, guildName, memberCount };
  const resolvedTitle = applyWelcomePlaceholders(welcomeConfig.title, templateVars);
  const resolvedSubtitle = applyWelcomePlaceholders(welcomeConfig.subtitle, templateVars);

  const accent = welcomeConfig.accentColor ?? INDRA_COLORS.RED;
  const containers: Array<{ accentColor?: number; blocks: CardBlock[] }> = [];

  if (isMediaUrlAllowed(welcomeConfig.bannerUrl)) {
    containers.push({
      accentColor: accent,
      blocks: [
        {
          type: 'gallery',
          items: [{ url: welcomeConfig.bannerUrl, description: `${guildName} Welcome Banner` }],
        },
      ],
    });
  }

  const joinedUnix = Math.floor((joinedAtMs ?? Date.now()) / 1000);
  containers.push({
    blocks: [
      {
        type: 'text',
        content: [
          `✦ **${truncateText(resolvedTitle, 120)}** ✦`,
          `-# ${guildName} • Member #${memberCount} • Joined <t:${joinedUnix}:R>`,
        ].join('\n'),
      },
    ],
  });

  const mainBlocks: CardBlock[] = [];
  const accountLine = accountCreatedAtMs
    ? `\n-# Account Created <t:${Math.floor(accountCreatedAtMs / 1000)}:R>`
    : '';
  const greetingText = [
    `### 👋 Welcome, <@${userId}>!`,
    `> ${truncateText(resolvedSubtitle, 1000).replace(/\n/g, '\n> ')}${accountLine}`,
  ].join('\n');

  if (isValidHttpUrl(avatarUrl)) {
    mainBlocks.push({
      type: 'section',
      texts: [greetingText],
      thumbnailUrl: avatarUrl,
      thumbnailDescription: `${input.username}'s avatar`,
    });
  } else {
    mainBlocks.push({ type: 'text', content: greetingText });
  }

  const jumpLines: string[] = [];
  const jumpButtons: CardButtonSpec[] = [];

  if (guildConfig?.rulesChannelId) {
    jumpLines.push(`📜 **Rules** — Read community guidelines in <#${guildConfig.rulesChannelId}>`);
    jumpButtons.push({
      label: 'Rules',
      style: 'link',
      emoji: '📜',
      url: `https://discord.com/channels/${guildId}/${guildConfig.rulesChannelId}`,
    });
  }

  const primaryShopChannelId = resolvePrimaryShopChannelId(guildConfig?.shopChannels);
  if (primaryShopChannelId) {
    jumpLines.push(`🛒 **Shop** — Browse products & features in <#${primaryShopChannelId}>`);
    jumpButtons.push({
      label: 'Shop',
      style: 'link',
      emoji: '🛒',
      url: `https://discord.com/channels/${guildId}/${primaryShopChannelId}`,
    });
  }

  const reqChannelId = guildConfig?.guideChannels['requirements'];
  if (reqChannelId) {
    jumpLines.push(`🛠️ **Guides** — Check setup & fixes in <#${reqChannelId}>`);
  }

  if (guildConfig?.ticketChannelId) {
    jumpLines.push(`🎟️ **Support** — Need help or want to buy? Visit <#${guildConfig.ticketChannelId}>`);
    jumpButtons.push({
      label: 'Support Ticket',
      style: 'link',
      emoji: '🎟️',
      url: `https://discord.com/channels/${guildId}/${guildConfig.ticketChannelId}`,
    });
  }

  if (jumpLines.length > 0) {
    mainBlocks.push({ type: 'divider' });
    mainBlocks.push({
      type: 'text',
      content: `### Quick Start\n${jumpLines.join('\n')}`,
    });
  }

  if (jumpButtons.length > 0) {
    mainBlocks.push({
      type: 'buttons',
      buttons: jumpButtons.slice(0, 5),
    });
  }

  mainBlocks.push({ type: 'divider' });
  mainBlocks.push({
    type: 'text',
    content: '-# INDRA BOT SYSTEM • Community & Storefront',
  });

  containers.push({
    accentColor: accent,
    blocks: mainBlocks,
  });

  return buildComponentsV2Message({
    pingText: welcomeConfig.pingUser ? `👋 Welcome <@${userId}>!` : undefined,
    containers,
  });
}

/**
 * Build the upgraded stacked Components V2 #RULES card (pure rules, no verify button).
 */
export function buildRulesCard(config: RulesPanelConfig, updatedAt = new Date()): ComponentsV2Payload {
  const accent = config.accentColor ?? INDRA_COLORS.RED;
  const dateStr = updatedAt.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });

  const containers: Array<{ accentColor?: number; blocks: CardBlock[] }> = [
    {
      blocks: [
        {
          type: 'text',
          content: [
            `✦ **📜 ${truncateText(config.title, 140)}** ✦`,
            `-# ${truncateText(config.subtitle ?? DEFAULT_RULES_CONFIG.subtitle!, 180)} • Updated ${dateStr}`,
          ].join('\n'),
        },
      ],
    },
  ];

  const blocks: CardBlock[] = [];
  const formattedRules = truncateText(config.rulesText, 3200);

  if (isMediaUrlAllowed(config.thumbnailUrl)) {
    blocks.push({
      type: 'section',
      texts: [`### Community Guidelines\n${formattedRules}`],
      thumbnailUrl: config.thumbnailUrl,
      thumbnailDescription: 'Server Rules',
    });
  } else {
    blocks.push({
      type: 'text',
      content: `### Community Guidelines\n${formattedRules}`,
    });
  }

  if (isMediaUrlAllowed(config.bannerUrl)) {
    blocks.push({ type: 'divider' });
    blocks.push({
      type: 'gallery',
      items: [{ url: config.bannerUrl, description: 'Server Rules Banner' }],
    });
  }

  blocks.push({ type: 'divider' });
  blocks.push({
    type: 'text',
    content: `-# Last updated: ${dateStr} • INDRA BOT SYSTEM`,
  });

  containers.push({
    accentColor: accent,
    blocks,
  });

  return buildComponentsV2Message({ containers });
}

/**
 * Build the upgraded stacked Components V2 #WEBSITES-LINKS directory card with URL link buttons.
 */
export function buildLinksCard(
  config: LinksPanelConfig,
  memberRoleId?: string | null,
  updatedAt = new Date(),
): ComponentsV2Payload {
  const accent = config.accentColor ?? INDRA_COLORS.RED;
  const containers: Array<{ accentColor?: number; blocks: CardBlock[] }> = [];

  if (isMediaUrlAllowed(config.bannerUrl)) {
    containers.push({
      accentColor: accent,
      blocks: [
        {
          type: 'gallery',
          items: [{ url: config.bannerUrl, description: config.title }],
        },
      ],
    });
  }

  containers.push({
    blocks: [
      {
        type: 'text',
        content: [
          `✦ **🔗 ${truncateText(config.title, 140)}** ✦`,
          `-# Verified Portals • Updated ${updatedAt.toLocaleDateString('en-GB')}`,
        ].join('\n'),
      },
    ],
  });

  const blocks: CardBlock[] = [];
  const linksSummary =
    config.items.length > 0
      ? config.items
          .map((item) => {
            const prefix = item.emoji ? `${item.emoji} ` : '🌐 ';
            const desc = item.description ? `\n> ${item.description}` : '';
            return `${prefix}**[${item.label}](${item.url})**${desc}`;
          })
          .join('\n\n')
      : '_No links added yet. Use `/links add` to publish your official links._';

  const bodyText = `${truncateText(config.description, 500)}\n\n${truncateText(linksSummary, 2500)}`;

  if (isMediaUrlAllowed(config.thumbnailUrl)) {
    blocks.push({
      type: 'section',
      texts: [bodyText],
      thumbnailUrl: config.thumbnailUrl,
      thumbnailDescription: 'Official Links',
    });
  } else {
    blocks.push({ type: 'text', content: bodyText });
  }

  blocks.push({ type: 'divider' });
  blocks.push({
    type: 'text',
    content: `-# INDRA BOT SYSTEM • Official Links & Directory`,
  });

  const urlButtons: CardButtonSpec[] = config.items.slice(0, 10).map((item) => ({
    label: truncateText(item.label, 80),
    style: 'link',
    url: item.url,
    emoji: item.emoji ?? '🌐',
  }));

  for (const row of chunkButtons(urlButtons, 5)) {
    blocks.push({ type: 'buttons', buttons: row });
  }

  containers.push({
    accentColor: accent,
    blocks,
  });

  const pingText = config.pingMembers && memberRoleId ? `<@&${memberRoleId}>` : undefined;

  return buildComponentsV2Message({
    pingText,
    containers,
  });
}

/**
 * Build a stacked Components V2 announcement card for #ANNOUNCEMENT (supports GIFs/videos/images).
 */
export function buildAnnouncementCard(input: {
  title: string;
  message: string;
  tag?: string;
  pingText?: string;
  imageUrl?: string;
  accentColor?: number;
  authorTag: string;
}): ComponentsV2Payload {
  const accent = input.accentColor ?? INDRA_COLORS.RED;
  const containers: Array<{ accentColor?: number; blocks: CardBlock[] }> = [];

  if (isMediaUrlAllowed(input.imageUrl)) {
    containers.push({
      accentColor: accent,
      blocks: [
        {
          type: 'gallery',
          items: [{ url: input.imageUrl, description: input.title }],
        },
      ],
    });
  }

  if (input.tag && input.tag.trim().length > 0) {
    containers.push({
      blocks: [
        {
          type: 'text',
          content: `✦ **${truncateText(input.tag.trim(), 120)}** ✦`,
        },
      ],
    });
  }

  const nowUnix = Math.floor(Date.now() / 1000);
  const mainBlocks: CardBlock[] = [
    {
      type: 'text',
      content: `## 🔔 ${truncateText(input.title, 180)}\n> ${truncateText(input.message, 3200).replace(/\n/g, '\n> ')}`,
    },
    { type: 'divider' },
    {
      type: 'text',
      content: `-# Posted by ${input.authorTag} • <t:${nowUnix}:R> • INDRA BOT SYSTEM`,
    },
  ];

  containers.push({
    accentColor: accent,
    blocks: mainBlocks,
  });

  return buildComponentsV2Message({
    pingText: input.pingText,
    containers,
  });
}

/**
 * Build a stacked Components V2 guide card for #STUFFS channels, including interactive FAQ dropdown.
 */
export function buildGuideCard(guide: GuideRow): ComponentsV2Payload {
  const accent = guide.accentColor ?? INDRA_COLORS.RED;
  const containers: Array<{ accentColor?: number; blocks: CardBlock[] }> = [];

  if (isMediaUrlAllowed(guide.bannerUrl)) {
    containers.push({
      accentColor: accent,
      blocks: [
        {
          type: 'gallery',
          items: [{ url: guide.bannerUrl, description: guide.title }],
        },
      ],
    });
  }

  containers.push({
    blocks: [
      {
        type: 'text',
        content: `✦ **${truncateText(guide.title, 150)}** ✦${
          guide.subtitle ? `\n-# ${truncateText(guide.subtitle, 200)}` : ''
        }`,
      },
    ],
  });

  const detailBlocks: CardBlock[] = [];

  if (guide.sectionsJson.length > 0) {
    guide.sectionsJson.forEach((section, index) => {
      if (index > 0) {
        detailBlocks.push({ type: 'divider' });
      }
      detailBlocks.push({
        type: 'text',
        content: `### ${truncateText(section.heading, 120)}\n> ${truncateText(section.body, 1200).replace(/\n/g, '\n> ')}`,
      });
    });
  } else {
    detailBlocks.push({
      type: 'text',
      content: '_No sections configured yet. Use `/guide set-section` or `/guide edit` to add content._',
    });
  }

  detailBlocks.push({ type: 'divider' });
  detailBlocks.push({
    type: 'text',
    content: `-# Guide: \`${guide.slug}\` • INDRA BOT SYSTEM`,
  });

  if (guide.faqItemsJson.length > 0) {
    detailBlocks.push({
      type: 'select',
      customId: `guide:faq:${guide.slug}`,
      placeholder: 'Select an issue or question for an instant fix...',
      options: guide.faqItemsJson.slice(0, 25).map((item) => ({
        label: truncateText(item.label, 100),
        value: truncateText(item.id, 100),
        emoji: '💡',
      })),
    });
  }

  containers.push({
    accentColor: accent,
    blocks: detailBlocks,
  });

  return buildComponentsV2Message({ containers });
}

/**
 * Build an ephemeral Components V2 card answering a selected FAQ item.
 */
export function buildFaqAnswerCard(guideTitle: string, item: GuideFaqItem): ComponentsV2Payload {
  return buildComponentsV2Message({
    containers: [
      {
        accentColor: INDRA_COLORS.CYAN,
        blocks: [
          {
            type: 'text',
            content: `### 💡 ${truncateText(item.label, 180)}\n> ${truncateText(item.answer, 3200).replace(/\n/g, '\n> ')}`,
          },
          { type: 'divider' },
          {
            type: 'text',
            content: `-# From guide: ${truncateText(guideTitle, 100)} • INDRA BOT SYSTEM`,
          },
        ],
      },
    ],
  });
}
