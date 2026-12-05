import type { GiveawayClaimRow, GiveawayPrizeMode, GiveawayRow, GuildConfigRow } from '../db/schema.js';
import { computeEffectiveCapacity } from '../services/giveawayService.js';
import type { ProductRow } from '../services/productService.js';
import {
  buildComponentsV2Message,
  INDRA_COLORS,
  type CardBlock,
  type CardButtonSpec,
  type ComponentsV2Payload,
} from './cardBuilder.js';
import { isMediaUrlAllowed } from './landingCards.js';
import { isValidHttpUrl, truncateText } from './validation.js';

function formatBytesHuman(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return 'External Build';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function describePrizeModeLabel(mode: GiveawayPrizeMode, hasPackage: boolean): string {
  const pkgSuffix = hasPackage ? ' + Panel Package (.EXE / .ZIP)' : '';
  switch (mode) {
    case 'license_key':
      return `License Key${pkgSuffix}`;
    case 'account_pass':
      return `Username & Password Login${pkgSuffix}`;
    case 'both':
      return `License Key + Username & Password${pkgSuffix}`;
    case 'package_only':
      return 'Free Panel Package (.EXE / .ZIP)';
  }
}

export function resolveYouTubeTarget(
  giveaway: Pick<GiveawayRow, 'youtubeChannelName' | 'youtubeChannelHandle' | 'youtubeChannelUrl'>,
  guildConfig?: GuildConfigRow | null,
): { channelName: string; channelHandle: string; channelUrl: string } {
  const channelName =
    giveaway.youtubeChannelName?.trim() || guildConfig?.youtubeChannelName?.trim() || 'DEV INDRA';
  const channelHandle =
    giveaway.youtubeChannelHandle?.trim() || guildConfig?.youtubeChannelHandle?.trim() || '@devindra_oo';
  const channelUrl =
    giveaway.youtubeChannelUrl?.trim() ||
    guildConfig?.youtubeChannelUrl?.trim() ||
    'https://www.youtube.com/@devindra_oo';
  return { channelName, channelHandle, channelUrl };
}

/**
 * Public giveaway card posted in #🎉ɢɪᴠᴇᴀᴡᴀʏꜱ with live remaining counter & 1-click ticket claim button.
 */
export function buildPublicGiveawayCard(input: {
  readonly giveaway: GiveawayRow;
  readonly linkedProduct?: ProductRow | null;
  readonly guildConfig?: GuildConfigRow | null;
  readonly activePendingCount?: number;
}): ComponentsV2Payload {
  const { giveaway, linkedProduct, guildConfig } = input;
  const brandName = guildConfig?.brandName?.trim() || 'INDRA BOT SYSTEM';
  const capacity = computeEffectiveCapacity(giveaway);
  const claimedCount = Math.max(0, giveaway.claimedCount ?? 0);
  const remainingDelivered = Math.max(0, capacity - claimedCount);
  const effectiveRemaining = Math.max(0, capacity - claimedCount - (input.activePendingCount ?? 0));

  const isEnded = giveaway.status !== 'active';
  const isSoldOut = !isEnded && remainingDelivered <= 0;
  const isBusyWait = !isEnded && !isSoldOut && effectiveRemaining <= 0;

  const accent = isEnded
    ? INDRA_COLORS.NEUTRAL
    : giveaway.accentColor || guildConfig?.globalAccentColor || INDRA_COLORS.RED;

  const statusBadge = isEnded
    ? '🔒 **ENDED**'
    : isSoldOut
      ? '📭 **ALL CLAIMED**'
      : isBusyWait
        ? '⏳ **PENDING SLOTS**'
        : '🟢 **LIVE NOW**';

  const hasPackage = Boolean(
    giveaway.packageUrl?.trim() ||
      giveaway.packageFilename?.trim() ||
      linkedProduct?.packageUrl?.trim(),
  );

  const packageLabel =
    giveaway.packageFilename?.trim() ||
    linkedProduct?.title?.trim() ||
    (hasPackage ? 'Included Panel Build (.EXE / .ZIP)' : null);

  const yt = resolveYouTubeTarget(giveaway, guildConfig);
  const desc = giveaway.description?.trim()
    ? truncateText(giveaway.description.trim(), 900)
    : 'Click **Claim Giveaway** below to open your private verification ticket and unlock your instant drop!';

  const headerContainer = {
    blocks: [
      {
        type: 'text',
        content: [
          `✦ **🎁 GIVEAWAY DROP • ${truncateText(giveaway.title, 100)}** ✦`,
          `-# ${brandName} • ${statusBadge} • Strictly 1 Claim Per Account`,
        ].join('\n'),
      } satisfies CardBlock,
    ],
  };

  const infoLines = [
    desc,
    '',
    `• **Reward Type:** ${describePrizeModeLabel(giveaway.prizeMode, hasPackage)}`,
    linkedProduct ? `• **Panel / Product:** ${truncateText(linkedProduct.title, 100)}` : null,
    packageLabel && !linkedProduct ? `• **Package File:** \`${truncateText(packageLabel, 90)}\`` : null,
    `• **Remaining Slots:** **${remainingDelivered} / ${capacity}** left (${claimedCount} claimed)`,
    giveaway.requiredRoleId ? `• **Required Role:** <@&${giveaway.requiredRoleId}>` : null,
    giveaway.grantRoleId ? `• **Reward Role:** <@&${giveaway.grantRoleId}>` : null,
    giveaway.requireYoutubeVerify
      ? `• **Verification:** Subscribe to **${truncateText(yt.channelName, 60)}** (\`${yt.channelHandle}\`) & send screenshot in ticket`
      : '• **Verification:** Instant ticket claim (No YouTube screenshot required)',
    giveaway.requirementsText?.trim()
      ? `• **Requirements:** ${truncateText(giveaway.requirementsText.trim(), 300)}`
      : null,
  ]
    .filter((line): line is string => line !== null)
    .join('\n');

  const mainBlocks: CardBlock[] = [];
  if (isMediaUrlAllowed(giveaway.thumbnailUrl)) {
    mainBlocks.push({
      type: 'section',
      texts: [infoLines],
      thumbnailUrl: giveaway.thumbnailUrl!,
      thumbnailDescription: giveaway.title,
    });
  } else {
    mainBlocks.push({
      type: 'text',
      content: infoLines,
    });
  }

  if (isMediaUrlAllowed(giveaway.bannerUrl)) {
    mainBlocks.push({ type: 'divider' });
    mainBlocks.push({
      type: 'gallery',
      items: [{ url: giveaway.bannerUrl!, description: giveaway.title }],
    });
  }

  const buttons: CardButtonSpec[] = [];
  const rawLabel = giveaway.buttonLabel?.trim() || 'Claim Giveaway';
  const cleanLabel = rawLabel.replace(/^🎁\s*/u, '');

  if (isEnded) {
    buttons.push({
      label: 'Giveaway Ended',
      emoji: '🔒',
      style: 'secondary',
      customId: `giveaway:claim:${giveaway.id}`,
      disabled: true,
    });
  } else if (isSoldOut) {
    buttons.push({
      label: 'All Prizes Claimed',
      emoji: '📭',
      style: 'secondary',
      customId: `giveaway:claim:${giveaway.id}`,
      disabled: true,
    });
  } else {
    buttons.push({
      label: truncateText(cleanLabel, 75),
      emoji: '🎁',
      style: 'success',
      customId: `giveaway:claim:${giveaway.id}`,
    });
  }

  if (giveaway.requireYoutubeVerify && isValidHttpUrl(yt.channelUrl)) {
    buttons.push({
      label: truncateText(`Subscribe: ${yt.channelName}`, 75),
      emoji: '📺',
      style: 'link',
      url: yt.channelUrl,
    });
  }

  mainBlocks.push({ type: 'divider' });
  mainBlocks.push({ type: 'buttons', buttons });
  mainBlocks.push({ type: 'divider' });
  mainBlocks.push({
    type: 'text',
    content: `-# Drop ID: \`${giveaway.slug}\` • Claiming opens a private ticket • ${brandName}`,
  });

  return buildComponentsV2Message({
    containers: [
      headerContainer,
      {
        accentColor: accent,
        blocks: mainBlocks,
      },
    ],
  });
}

/**
 * Ticket onboarding card asking the user to subscribe to YouTube & drop screenshot proof.
 */
export function buildGiveawayClaimTicketCard(input: {
  readonly guildName: string;
  readonly giveaway: GiveawayRow;
  readonly claim: GiveawayClaimRow;
  readonly guildConfig?: GuildConfigRow | null;
  readonly mentionLine?: string;
}): ComponentsV2Payload {
  const { giveaway, claim, guildConfig } = input;
  const brandName = guildConfig?.brandName?.trim() || 'INDRA BOT SYSTEM';
  const yt = resolveYouTubeTarget(giveaway, guildConfig);
  const accent = giveaway.accentColor || guildConfig?.globalAccentColor || INDRA_COLORS.CYAN;

  const isInstantNoVerify =
    giveaway.verifyMode === 'none' || !giveaway.requireYoutubeVerify;
  const isStaffOnly = giveaway.verifyMode === 'staff_only';

  const steps = !isInstantNoVerify
    ? [
        `### 🎟️ Giveaway Claim Ticket • ${truncateText(giveaway.title, 100)}`,
        `Welcome <@${claim.userId}>! Your prize slot is **reserved while you verify**.`,
        '',
        '**Complete these 2 steps to unlock your prize:**',
        `1️⃣ **Subscribe** to YouTube channel **[${yt.channelName}](${yt.channelUrl})** (\`${yt.channelHandle}\`).`,
        `2️⃣ **Take a clear screenshot** showing the **Subscribed** button + channel name/handle, and **send the image right here in this chat**.`,
        '',
        isStaffOnly
          ? '🛡️ *Staff will review your uploaded screenshot and deliver your prize with 1 click!*'
          : '🤖 *SANU AI inspects your screenshot automatically in seconds (with instant Staff fallback) and unlocks your Key / Login & Panel Package!*',
        '-# ⚠️ Strictly 1 claim per account per giveaway. Fake or reused screenshots will be rejected.',
      ]
    : [
        `### 🎟️ Giveaway Claim Ticket • ${truncateText(giveaway.title, 100)}`,
        `Welcome <@${claim.userId}>! Processing your instant giveaway claim now...`,
      ];

  const buttons: CardButtonSpec[] = [];
  if (!isInstantNoVerify && isValidHttpUrl(yt.channelUrl)) {
    buttons.push({
      label: truncateText(`Subscribe to ${yt.channelName}`, 75),
      emoji: '📺',
      style: 'link',
      url: yt.channelUrl,
    });
  }
  if (!isInstantNoVerify) {
    buttons.push({
      label: 'Re-check Screenshot',
      emoji: '🔄',
      style: 'secondary',
      customId: `giveaway:reverify:${claim.id}`,
    });
  }
  buttons.push({
    label: 'Cancel Claim',
    emoji: '🚫',
    style: 'danger',
    customId: `giveaway:cancel:${claim.id}`,
  });

  return buildComponentsV2Message({
    ...(input.mentionLine ? { pingText: input.mentionLine } : {}),
    containers: [
      {
        accentColor: accent,
        blocks: [
          { type: 'text', content: steps.join('\n') },
          { type: 'divider' },
          { type: 'buttons', buttons },
          { type: 'divider' },
          {
            type: 'text',
            content: `-# Claim #${claim.id} • Target: ${yt.channelName} (${yt.channelHandle}) • ${brandName}`,
          },
        ],
      },
    ],
  });
}

/**
 * Staff approval card shown when AI is uncertain, rate-limited, or Gemini key is not yet configured.
 */
export function buildStaffReviewNoticeCard(input: {
  readonly claim: GiveawayClaimRow;
  readonly giveaway: GiveawayRow;
  readonly reason: string;
  readonly confidence: number;
  readonly staffPing?: string;
  readonly accentColor?: number;
}): ComponentsV2Payload {
  const { claim, giveaway } = input;

  return buildComponentsV2Message({
    ...(input.staffPing ? { pingText: input.staffPing } : {}),
    containers: [
      {
        accentColor: input.accentColor ?? INDRA_COLORS.GOLD,
        blocks: [
          {
            type: 'text',
            content: [
              `### 🛡️ Staff Verification Requested • Claim #${claim.id}`,
              `• **User:** <@${claim.userId}>`,
              `• **Giveaway:** ${truncateText(giveaway.title, 100)}`,
              `• **Check Note:** ${truncateText(input.reason, 280)}`,
              input.confidence > 0 ? `• **AI Confidence:** ${input.confidence}%` : null,
              '',
              'Staff can **Approve & Deliver** or **Reject** with one click below (or in the Web Dashboard).',
            ]
              .filter((line): line is string => line !== null)
              .join('\n'),
          },
          { type: 'divider' },
          {
            type: 'buttons',
            buttons: [
              {
                label: 'Approve & Deliver',
                emoji: '✅',
                style: 'success',
                customId: `giveaway:approve:${claim.id}`,
              },
              {
                label: 'Reject (Ask Retry)',
                emoji: '❌',
                style: 'secondary',
                customId: `giveaway:reject_retry:${claim.id}`,
              },
              {
                label: 'Reject & Close',
                emoji: '🗑️',
                style: 'danger',
                customId: `giveaway:reject_close:${claim.id}`,
              },
            ],
          },
        ],
      },
    ],
  });
}

/**
 * Private ticket delivery card containing License Key, Username & Password, .EXE/.ZIP file/link, and setup notes.
 */
export function buildGiveawayPrizeDeliveryCard(input: {
  readonly guildName: string;
  readonly giveaway: GiveawayRow;
  readonly claim: GiveawayClaimRow;
  readonly linkedProduct?: ProductRow | null;
  readonly guildConfig?: GuildConfigRow | null;
  readonly filename?: string | null;
  readonly byteSize?: number | null;
  readonly sha256?: string | null;
  readonly attachInDiscord: boolean;
  readonly attachmentName?: string | null;
  readonly downloadUrl?: string | null;
  readonly grantedRoleId?: string | null;
  readonly guideChannelUrl?: string | null;
  readonly pingUser?: boolean;
}): ComponentsV2Payload {
  const { giveaway, claim, linkedProduct, guildConfig } = input;
  const brandName = guildConfig?.brandName?.trim() || 'INDRA BOT SYSTEM';
  const accent = giveaway.accentColor || INDRA_COLORS.GREEN;

  const header = {
    blocks: [
      {
        type: 'text',
        content: [
          '✦ **🎁 GIVEAWAY VERIFIED • PRIZE DELIVERED** ✦',
          `-# ${input.guildName} • Claim #${claim.id} • Unlocked for <@${claim.userId}>`,
        ].join('\n'),
      } satisfies CardBlock,
    ],
  };

  const detailLines = [
    `### ${truncateText(giveaway.title, 120)}`,
    linkedProduct ? `• **Panel:** ${truncateText(linkedProduct.title, 100)}` : null,
    input.filename
      ? `• **Package:** \`${truncateText(input.filename, 100)}\` (${formatBytesHuman(input.byteSize)})`
      : null,
    input.sha256 ? `• **SHA-256:** \`${input.sha256.slice(0, 16)}...\`` : null,
    input.grantedRoleId ? `• **Access Role Granted:** <@&${input.grantedRoleId}>` : null,
  ].filter((l): l is string => l !== null);

  const mainBlocks: CardBlock[] = [
    {
      type: 'text',
      content: detailLines.join('\n'),
    },
  ];

  if (claim.deliveredKey?.trim()) {
    mainBlocks.push({ type: 'divider' });
    mainBlocks.push({
      type: 'text',
      content: `### 🔑 Your License Key\n\`\`\`\n${truncateText(claim.deliveredKey.trim(), 400)}\n\`\`\``,
    });
  }

  if (claim.deliveredUsername?.trim() || claim.deliveredPassword?.trim()) {
    const fieldLines = [
      claim.deliveredUsername?.trim() ? `• **Username:** \`${claim.deliveredUsername.trim()}\`` : null,
      claim.deliveredPassword?.trim() ? `• **Password:** \`${claim.deliveredPassword.trim()}\`` : null,
    ]
      .filter((l): l is string => l !== null)
      .join('\n');

    const copyLines = [
      claim.deliveredUsername?.trim() ? `Username: ${claim.deliveredUsername.trim()}` : null,
      claim.deliveredPassword?.trim() ? `Password: ${claim.deliveredPassword.trim()}` : null,
    ]
      .filter((l): l is string => l !== null)
      .join('\n');

    mainBlocks.push({ type: 'divider' });
    mainBlocks.push({
      type: 'text',
      content: `### 👤 Account Login Credentials\n${fieldLines}\n\`\`\`\n${truncateText(copyLines, 400)}\n\`\`\``,
    });
  }

  const notes = [giveaway.packageNotes?.trim(), linkedProduct?.packageNotes?.trim()]
    .filter((v): v is string => Boolean(v))
    .join('\n\n');

  if (notes) {
    mainBlocks.push({ type: 'divider' });
    mainBlocks.push({
      type: 'text',
      content: `### 📝 Setup & Run Instructions\n> ${truncateText(notes, 1100).replace(/\n/g, '\n> ')}`,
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
        : truncateText(`Download ${input.filename || giveaway.title}`, 75),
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
  buttons.push({
    label: 'Done — Close Ticket',
    emoji: '✅',
    style: 'success',
    customId: `giveaway:done:${claim.id}:${giveaway.guildId}`,
  });

  if (buttons.length > 0) {
    mainBlocks.push({ type: 'divider' });
    mainBlocks.push({ type: 'buttons', buttons: buttons.slice(0, 5) });
  }

  mainBlocks.push({ type: 'divider' });
  mainBlocks.push({
    type: 'text',
    content: `-# Save your key/login & file, then click Done to automatically close your ticket • ${brandName}`,
  });

  return buildComponentsV2Message({
    ...(input.pingUser ? { pingText: `<@${claim.userId}>` } : {}),
    containers: [
      header,
      {
        accentColor: accent,
        blocks: mainBlocks,
      },
    ],
  });
}
