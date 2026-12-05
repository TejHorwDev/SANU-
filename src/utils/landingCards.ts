import type { GuideFaqItem, GuildConfigRow } from '../db/schema.js';
import type { GuideRow } from '../services/guideService.js';
import { parseDbMediaUri } from '../services/mediaService.js';
import {
  buildComponentsV2Message,
  INDRA_COLORS,
  type CardBlock,
  type CardButtonSpec,
  type ComponentsV2Payload,
} from './cardBuilder.js';
import { isValidHttpUrl, truncateText } from './validation.js';

function sanitizeCardEmoji(raw: string | null | undefined, fallback: string): string | undefined {
  if (raw === undefined || raw === null) return fallback;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (/^<a?:[a-zA-Z0-9_]{1,32}:\d{17,20}>$/.test(trimmed) || /^\d{17,20}$/.test(trimmed)) {
    return trimmed;
  }
  if (/\p{Extended_Pictographic}/u.test(trimmed)) {
    return trimmed.slice(0, 12);
  }
  return fallback;
}

function buildResourceButtonSpec(input: {
  label: string;
  url: string;
  emoji?: string | null;
  vaultCustomId: string;
  defaultEmoji?: string;
}): CardButtonSpec | null {
  const url = input.url?.trim();
  if (!url) return null;
  if (parseDbMediaUri(url)) {
    return {
      label: truncateText(input.label.trim() || 'Download File', 80),
      style: 'success',
      emoji: sanitizeCardEmoji(input.emoji ?? null, input.defaultEmoji ?? '📦'),
      customId: input.vaultCustomId,
    };
  }
  if (isValidHttpUrl(url)) {
    return {
      label: truncateText(input.label.trim() || 'Download', 80),
      style: 'link',
      emoji: sanitizeCardEmoji(input.emoji ?? null, input.defaultEmoji ?? '⬇️'),
      url,
    };
  }
  return null;
}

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
  eyebrow?: string | null;
  greetingHeading?: string | null;
  pingText?: string | null;
  footerText?: string | null;
  thumbnailUrl?: string | null;
  bannerUrl?: string | null;
  accentColor?: number;
  pingUser: boolean;
  showQuickStart?: boolean;
  quickStartTitle?: string | null;
  customButtons?: LinkDirectoryItem[];
}

export interface RulesPanelConfig {
  title: string;
  subtitle?: string;
  eyebrow?: string | null;
  sectionHeading?: string | null;
  rulesText: string;
  footerText?: string | null;
  thumbnailUrl?: string | null;
  bannerUrl?: string | null;
  accentColor?: number;
  pingMode?: 'none' | 'members' | 'clients' | 'everyone';
  buttons?: LinkDirectoryItem[];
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
  eyebrow?: string | null;
  description: string;
  footerText?: string | null;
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
  const resolvedEyebrow = welcomeConfig.eyebrow?.trim()
    ? applyWelcomePlaceholders(welcomeConfig.eyebrow.trim(), templateVars)
    : `${guildName} • Member #${memberCount} • Joined <t:${joinedUnix}:R>`;

  containers.push({
    blocks: [
      {
        type: 'text',
        content: [
          `✦ **${truncateText(resolvedTitle, 120)}** ✦`,
          `-# ${truncateText(resolvedEyebrow, 200)}`,
        ].join('\n'),
      },
    ],
  });

  const mainBlocks: CardBlock[] = [];
  const accountLine = accountCreatedAtMs
    ? `\n-# Account Created <t:${Math.floor(accountCreatedAtMs / 1000)}:R>`
    : '';
  const greetingHeading = welcomeConfig.greetingHeading?.trim()
    ? applyWelcomePlaceholders(welcomeConfig.greetingHeading.trim(), templateVars)
    : `👋 Welcome, <@${userId}>!`;
  const greetingText = [
    `### ${truncateText(greetingHeading, 150)}`,
    `> ${truncateText(resolvedSubtitle, 1000).replace(/\n/g, '\n> ')}${accountLine}`,
  ].join('\n');

  const resolvedThumb = isMediaUrlAllowed(welcomeConfig.thumbnailUrl)
    ? welcomeConfig.thumbnailUrl
    : isValidHttpUrl(avatarUrl)
      ? avatarUrl
      : null;

  if (resolvedThumb) {
    mainBlocks.push({
      type: 'section',
      texts: [greetingText],
      thumbnailUrl: resolvedThumb,
      thumbnailDescription: `${input.username}'s avatar`,
    });
  } else {
    mainBlocks.push({ type: 'text', content: greetingText });
  }

  const jumpLines: string[] = [];
  const jumpButtons: CardButtonSpec[] = [];

  if (welcomeConfig.showQuickStart !== false) {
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
  }

  const customButtons: CardButtonSpec[] = (welcomeConfig.customButtons ?? [])
    .filter((b) => isValidHttpUrl(b.url))
    .slice(0, 5)
    .map((b) => ({
      label: truncateText(b.label.trim() || 'Open', 80),
      style: 'link',
      url: b.url.trim(),
      emoji: sanitizeCardEmoji(b.emoji ?? null, '🔗'),
    }));

  if (jumpLines.length > 0) {
    const qsTitle = welcomeConfig.quickStartTitle?.trim() || 'Quick Start';
    mainBlocks.push({ type: 'divider' });
    mainBlocks.push({
      type: 'text',
      content: `### ${truncateText(qsTitle, 80)}\n${jumpLines.join('\n')}`,
    });
  }

  const allWelcomeButtons = [...customButtons, ...jumpButtons].slice(0, 5);
  if (allWelcomeButtons.length > 0) {
    mainBlocks.push({
      type: 'buttons',
      buttons: allWelcomeButtons,
    });
  }

  const footerLine = welcomeConfig.footerText?.trim()
    ? applyWelcomePlaceholders(welcomeConfig.footerText.trim(), templateVars)
    : 'INDRA BOT SYSTEM • Community & Storefront';

  mainBlocks.push({ type: 'divider' });
  mainBlocks.push({
    type: 'text',
    content: `-# ${truncateText(footerLine, 160)}`,
  });

  containers.push({
    accentColor: accent,
    blocks: mainBlocks,
  });

  const pingLine = welcomeConfig.pingUser
    ? welcomeConfig.pingText?.trim()
      ? applyWelcomePlaceholders(welcomeConfig.pingText.trim(), templateVars)
      : `👋 Welcome <@${userId}>!`
    : undefined;

  return buildComponentsV2Message({
    pingText: pingLine,
    containers,
  });
}

/**
 * Build the upgraded stacked Components V2 #RULES card (pure rules, no verify button).
 */
export function buildRulesCard(
  config: RulesPanelConfig,
  updatedAt = new Date(),
  pingText?: string,
): ComponentsV2Payload {
  const accent = config.accentColor ?? INDRA_COLORS.RED;
  const dateStr = updatedAt.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });

  const subtitleLine = config.eyebrow?.trim()
    ? config.eyebrow.trim()
    : `${truncateText(config.subtitle ?? DEFAULT_RULES_CONFIG.subtitle!, 180)} • Updated ${dateStr}`;

  const containers: Array<{ accentColor?: number; blocks: CardBlock[] }> = [
    {
      blocks: [
        {
          type: 'text',
          content: [
            `✦ **📜 ${truncateText(config.title, 140)}** ✦`,
            `-# ${truncateText(subtitleLine, 220)}`,
          ].join('\n'),
        },
      ],
    },
  ];

  const blocks: CardBlock[] = [];
  const formattedRules = truncateText(config.rulesText, 3200);
  const secHeading = config.sectionHeading?.trim() || 'Community Guidelines';

  if (isMediaUrlAllowed(config.thumbnailUrl)) {
    blocks.push({
      type: 'section',
      texts: [`### ${truncateText(secHeading, 100)}\n${formattedRules}`],
      thumbnailUrl: config.thumbnailUrl,
      thumbnailDescription: 'Server Rules',
    });
  } else {
    blocks.push({
      type: 'text',
      content: `### ${truncateText(secHeading, 100)}\n${formattedRules}`,
    });
  }

  const ruleButtons: CardButtonSpec[] = (config.buttons ?? [])
    .filter((b) => isValidHttpUrl(b.url))
    .slice(0, 5)
    .map((b) => ({
      label: truncateText(b.label.trim() || 'Open', 80),
      style: 'link',
      url: b.url.trim(),
      emoji: sanitizeCardEmoji(b.emoji ?? null, '🔗'),
    }));

  if (ruleButtons.length > 0) {
    blocks.push({ type: 'divider' });
    blocks.push({ type: 'buttons', buttons: ruleButtons });
  }

  if (isMediaUrlAllowed(config.bannerUrl)) {
    blocks.push({ type: 'divider' });
    blocks.push({
      type: 'gallery',
      items: [{ url: config.bannerUrl, description: 'Server Rules Banner' }],
    });
  }

  const footerText = config.footerText?.trim() || `Last updated: ${dateStr} • INDRA BOT SYSTEM`;
  blocks.push({ type: 'divider' });
  blocks.push({
    type: 'text',
    content: `-# ${truncateText(footerText, 160)}`,
  });

  containers.push({
    accentColor: accent,
    blocks,
  });

  return buildComponentsV2Message({ pingText, containers });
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

  const eyebrow =
    config.eyebrow?.trim() || `Verified Portals • Updated ${updatedAt.toLocaleDateString('en-GB')}`;

  containers.push({
    blocks: [
      {
        type: 'text',
        content: [
          `✦ **🔗 ${truncateText(config.title, 140)}** ✦`,
          `-# ${truncateText(eyebrow, 200)}`,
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

  const footerText =
    config.footerText?.trim() || 'INDRA BOT SYSTEM • Official Links & Directory';
  blocks.push({ type: 'divider' });
  blocks.push({
    type: 'text',
    content: `-# ${truncateText(footerText, 160)}`,
  });

  const urlButtons: CardButtonSpec[] = config.items
    .filter((item) => isValidHttpUrl(item.url))
    .slice(0, 15)
    .map((item) => ({
      label: truncateText(item.label, 80),
      style: 'link',
      url: item.url,
      emoji: sanitizeCardEmoji(item.emoji ?? null, '🌐'),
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
 * Build a stacked Components V2 announcement card for #ANNOUNCEMENT (supports GIFs/videos/images, thumbnails, link buttons).
 */
export function buildAnnouncementCard(input: {
  title: string;
  message: string;
  tag?: string;
  pingText?: string;
  imageUrl?: string;
  thumbnailUrl?: string | null;
  footerText?: string | null;
  buttons?: LinkDirectoryItem[];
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
  const bodyContent = `## 🔔 ${truncateText(input.title, 180)}\n> ${truncateText(input.message, 3200).replace(/\n/g, '\n> ')}`;

  const mainBlocks: CardBlock[] = [];
  if (isMediaUrlAllowed(input.thumbnailUrl)) {
    mainBlocks.push({
      type: 'section',
      texts: [bodyContent],
      thumbnailUrl: input.thumbnailUrl,
      thumbnailDescription: truncateText(input.title, 120),
    });
  } else {
    mainBlocks.push({
      type: 'text',
      content: bodyContent,
    });
  }

  const linkButtons: CardButtonSpec[] = (input.buttons ?? [])
    .filter((b) => isValidHttpUrl(b.url))
    .slice(0, 10)
    .map((b) => ({
      label: truncateText(b.label.trim() || 'Open Link', 80),
      style: 'link',
      url: b.url.trim(),
      emoji: sanitizeCardEmoji(b.emoji ?? null, '🔗'),
    }));

  if (linkButtons.length > 0) {
    mainBlocks.push({ type: 'divider' });
    for (const row of chunkButtons(linkButtons, 5)) {
      mainBlocks.push({ type: 'buttons', buttons: row });
    }
  }

  const footerText =
    input.footerText?.trim() ||
    `Posted by ${input.authorTag} • <t:${nowUnix}:R> • INDRA BOT SYSTEM`;

  mainBlocks.push({ type: 'divider' });
  mainBlocks.push({
    type: 'text',
    content: `-# ${truncateText(footerText, 180)}`,
  });

  containers.push({
    accentColor: accent,
    blocks: mainBlocks,
  });

  return buildComponentsV2Message({
    pingText: input.pingText,
    containers,
  });
}

function estimateContainerComponents(blocks: readonly CardBlock[]): number {
  let count = 1; // Container itself
  for (const b of blocks) {
    if (b.type === 'text' || b.type === 'divider') count += 1;
    else if (b.type === 'section') count += 1 + b.texts.length + 1;
    else if (b.type === 'gallery') count += 1 + b.items.length;
    else if (b.type === 'file') count += 1;
    else if (b.type === 'select') count += 2;
    else if (b.type === 'buttons') count += 1 + b.buttons.length;
  }
  return count;
}

function trimBlocksWithinComponentBudget(
  prefixContainers: ReadonlyArray<{ blocks: readonly CardBlock[] }>,
  detailBlocks: CardBlock[],
  hasPingText: boolean,
): CardBlock[] {
  const prefixCount =
    (hasPingText ? 1 : 0) +
    prefixContainers.reduce((acc, c) => acc + estimateContainerComponents(c.blocks), 0);

  let working = [...detailBlocks];
  while (prefixCount + estimateContainerComponents(working) > 39) {
    const divIdx = working.findIndex((b) => b.type === 'divider');
    if (divIdx >= 0) {
      working.splice(divIdx, 1);
      continue;
    }
    break;
  }
  return working;
}

/**
 * Build a stacked Components V2 guide/downloads card for #STUFFS channels (#FREE-FIRE, #EMULATOR, #REQUIREMENTS, etc.),
 * supporting per-section download buttons, bottom link/vault button rows, thumbnails, custom footers, and interactive FAQs.
 */
export function buildGuideCard(
  guide: GuideRow,
  pingText?: string,
): ComponentsV2Payload {
  const accent = guide.accentColor ?? INDRA_COLORS.RED;
  const layout = guide.layoutConfigJson ?? {};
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

  if (layout.showHeader !== false) {
    const headerLines: string[] = [];
    if (guide.eyebrow && guide.eyebrow.trim()) {
      headerLines.push(`-# **${truncateText(guide.eyebrow.trim(), 120)}**`);
    }
    headerLines.push(`✦ **${truncateText(guide.title, 150)}** ✦`);
    if (guide.subtitle && guide.subtitle.trim()) {
      headerLines.push(`-# ${truncateText(guide.subtitle.trim(), 220)}`);
    }

    if (isMediaUrlAllowed(guide.thumbnailUrl)) {
      containers.push({
        blocks: [
          {
            type: 'section',
            texts: [headerLines.join('\n')],
            thumbnailUrl: guide.thumbnailUrl,
            thumbnailDescription: truncateText(guide.title, 120),
          },
        ],
      });
    } else {
      containers.push({
        blocks: [{ type: 'text', content: headerLines.join('\n') }],
      });
    }
  }

  const detailBlocks: CardBlock[] = [];

  if (guide.sectionsJson.length > 0) {
    guide.sectionsJson.forEach((section, index) => {
      if (index > 0) {
        detailBlocks.push({ type: 'divider' });
      }
      const textBody = `### ${truncateText(section.heading, 120)}\n> ${truncateText(section.body, 1200).replace(/\n/g, '\n> ')}`;
      const secButton = section.linkUrl
        ? buildResourceButtonSpec({
            label: section.linkLabel?.trim() || 'Download',
            url: section.linkUrl,
            emoji: section.linkEmoji ?? null,
            vaultCustomId: `guide:dl:${guide.slug}:sec:${index}`,
          })
        : null;

      if (secButton) {
        detailBlocks.push({
          type: 'section',
          texts: [textBody],
          button: secButton,
        });
      } else {
        detailBlocks.push({
          type: 'text',
          content: textBody,
        });
      }
    });
  } else if (guide.buttonsJson.length === 0) {
    detailBlocks.push({
      type: 'text',
      content: '_No sections configured yet. Use `/guide set-section` or the Web Dashboard to add content._',
    });
  }

  const customButtons = (guide.buttonsJson ?? []).slice(0, 15);
  const resolvedButtons: CardButtonSpec[] = [];
  customButtons.forEach((btn, idx) => {
    const built = buildResourceButtonSpec({
      label: btn.label,
      url: btn.url,
      emoji: btn.emoji ?? null,
      vaultCustomId: `guide:dl:${guide.slug}:btn:${idx}`,
    });
    if (built) resolvedButtons.push(built);
  });

  if (resolvedButtons.length > 0) {
    const notedButtons = customButtons.filter((b) => b.note && b.note.trim());
    if (detailBlocks.length > 0) {
      detailBlocks.push({ type: 'divider' });
    }
    if (layout.showDownloadList !== false && notedButtons.length > 0) {
      detailBlocks.push({
        type: 'text',
        content: [
          '### 📦 Downloads & Links',
          ...customButtons
            .filter((b) => b.url?.trim())
            .map((b) => {
              const em = b.emoji?.trim() ? `${b.emoji.trim()} ` : '⬇️ ';
              const notePart = b.note?.trim() ? ` — ${truncateText(b.note.trim(), 160)}` : '';
              return `• ${em}**${truncateText(b.label, 80)}**${notePart}`;
            }),
        ].join('\n'),
      });
    }
    for (const row of chunkButtons(resolvedButtons, 5)) {
      detailBlocks.push({ type: 'buttons', buttons: row });
    }
  }

  if (layout.showFaq !== false && guide.faqItemsJson.length > 0) {
    if (detailBlocks.length > 0) {
      detailBlocks.push({ type: 'divider' });
    }
    detailBlocks.push({
      type: 'select',
      customId: `guide:faq:${guide.slug}`,
      placeholder: truncateText(
        layout.faqPlaceholder?.trim() || 'Select an issue or question for an instant fix...',
        150,
      ),
      options: guide.faqItemsJson.slice(0, 25).map((item) => ({
        label: truncateText(item.label, 100),
        value: truncateText(item.id, 100),
        emoji: '💡',
      })),
    });
  }

  if (layout.showFooter !== false) {
    const footerContent =
      guide.footerText?.trim() || `Guide: \`${guide.slug}\` • INDRA BOT SYSTEM`;
    if (detailBlocks.length > 0) {
      detailBlocks.push({ type: 'divider' });
    }
    detailBlocks.push({
      type: 'text',
      content: `-# ${truncateText(footerContent, 180)}`,
    });
  }

  if (detailBlocks.length === 0) {
    detailBlocks.push({
      type: 'text',
      content: `✦ **${truncateText(guide.title, 150)}** ✦`,
    });
  }

  const budgetedBlocks = trimBlocksWithinComponentBudget(
    containers,
    detailBlocks,
    Boolean(pingText && pingText.trim()),
  );

  containers.push({
    accentColor: accent,
    blocks: budgetedBlocks,
  });

  return buildComponentsV2Message({ pingText, containers });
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
