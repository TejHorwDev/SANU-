import type { GuildConfigRow } from '../db/schema.js';
import type { AutoDetectResult } from '../services/guildConfigService.js';
import {
  buildComponentsV2Message,
  INDRA_COLORS,
  type ComponentsV2Payload,
} from './cardBuilder.js';

function fmtChannel(id: string | null | undefined): string {
  return id ? `<#${id}>` : '`not set`';
}

function fmtRole(id: string | null | undefined): string {
  return id ? `<@&${id}>` : '`not set`';
}

/**
 * Render the current guild channel/role mapping summary as a Components V2 card.
 */
export function buildSetupSummaryCard(
  guildName: string,
  config: GuildConfigRow | null,
  dbConnected: boolean,
): ComponentsV2Payload {
  const staffRolesText =
    config && config.staffRoleIds.length > 0
      ? config.staffRoleIds.map((id) => `<@&${id}>`).join(', ')
      : '`not set`';

  const shop = config?.shopChannels ?? {};
  const guides = config?.guideChannels ?? {};

  return buildComponentsV2Message({
    containers: [
      {
        accentColor: INDRA_COLORS.RED,
        blocks: [
          {
            type: 'text',
            content: `## SANU 𐙚 Server Sync — ${guildName}\nDatabase: **${dbConnected ? 'Connected (PostgreSQL)' : 'Not configured'}**`,
          },
          { type: 'divider' },
          {
            type: 'text',
            content: [
              '**Roles**',
              `• Members Role: ${fmtRole(config?.memberRoleId)}`,
              `• Client Role: ${fmtRole(config?.clientRoleId)}`,
              `• Staff Roles: ${staffRolesText}`,
            ].join('\n'),
          },
          { type: 'divider' },
          {
            type: 'text',
            content: [
              '**Landing & Admin Channels**',
              `• Admin: ${fmtChannel(config?.adminChannelId)} | Registration: ${fmtChannel(config?.registrationChannelId)}`,
              `• Welcome: ${fmtChannel(config?.welcomeChannelId)} | Rules: ${fmtChannel(config?.rulesChannelId)}`,
              `• Links: ${fmtChannel(config?.linksChannelId)} | Announcement: ${fmtChannel(config?.announcementChannelId)}`,
              `• Payment Proof: ${fmtChannel(config?.paymentProofChannelId)} | Reviews Feed: ${fmtChannel(config?.reviewChannelId)}`,
              `• Leave Review Panel: ${fmtChannel(config?.reviewSubmitChannelId)}`,
            ].join('\n'),
          },
          { type: 'divider' },
          {
            type: 'text',
            content: [
              '**Shop & Stuffs Channels**',
              `• External: ${fmtChannel(shop['external-max'])} | Internal: ${fmtChannel(shop['internal-max'])}`,
              `• Streamer: ${fmtChannel(shop['streamer-max'])} | FPS Booster: ${fmtChannel(shop['fps-booster'])}`,
              `• Projects: ${fmtChannel(shop['projects'])}`,
              `• Free-Fire: ${fmtChannel(guides['free-fire'])} | Emulator: ${fmtChannel(guides['emulator'])} | Req: ${fmtChannel(guides['requirements'])}`,
            ].join('\n'),
          },
          { type: 'divider' },
          {
            type: 'text',
            content: [
              '**Support, Chat & Voice**',
              `• Ticket Panel: ${fmtChannel(config?.ticketChannelId)} | Support Category: ${fmtChannel(config?.ticketCategoryId)}`,
              `• Transcripts: ${fmtChannel(config?.transcriptChannelId)} | Client Chat: ${fmtChannel(config?.clientChatChannelId)}`,
              `• Support VC: ${fmtChannel(config?.supportVoiceChannelId)} | Music VC: ${fmtChannel(config?.musicVoiceChannelId)}`,
            ].join('\n'),
          },
        ],
      },
    ],
  });
}

/**
 * Render an auto-detect result summary using Components V2.
 */
export function buildAutoDetectCard(
  detected: AutoDetectResult,
  config: GuildConfigRow,
): ComponentsV2Payload {
  const channelLines = Object.entries(detected.matchedChannels).map(
    ([slot, match]) => `• \`${slot}\` → <#${match!.id}>`,
  );

  const roleLines = [
    `• Member Role: ${detected.matchedMemberRole ? `<@&${detected.matchedMemberRole.id}>` : '`no match`'}`,
    `• Client Role: ${detected.matchedClientRole ? `<@&${detected.matchedClientRole.id}>` : '`no match`'}`,
    `• Staff Roles: ${
      detected.matchedStaffRoles.length > 0
        ? detected.matchedStaffRoles.map((r) => `<@&${r.id}>`).join(', ')
        : '`no match`'
    }`,
  ];

  const unmatchedText =
    detected.unmatchedSlots.length > 0
      ? `\n\n**Not auto-matched (${detected.unmatchedSlots.length})** — set manually with \`/setup channel\`:\n${detected.unmatchedSlots.map((s) => `\`${s}\``).join(', ')}`
      : '\n\nAll channel slots matched cleanly!';

  return buildComponentsV2Message({
    containers: [
      {
        accentColor: INDRA_COLORS.GREEN,
        blocks: [
          {
            type: 'text',
            content: `## Auto-Sync Complete (${channelLines.length} channel(s) matched)\nSaved configuration for guild \`${config.guildId}\`.`,
          },
          { type: 'divider' },
          {
            type: 'text',
            content: channelLines.length > 0 ? channelLines.join('\n') : '_No channels matched._',
          },
          { type: 'divider' },
          {
            type: 'text',
            content: `**Detected Roles**\n${roleLines.join('\n')}${unmatchedText}`,
          },
        ],
      },
    ],
  });
}

/**
 * Render a sample Components V2 card demonstrating stacked containers, dividers, and buttons.
 */
export function buildSampleV2PreviewCard(): ComponentsV2Payload {
  return buildComponentsV2Message({
    containers: [
      {
        blocks: [
          {
            type: 'text',
            content: '✦ **SANU 𐙚 — Components V2 Card Preview** ✦\n-# Stacked Containers • Accent Border • Clean Dividers • Interactive Buttons',
          },
        ],
      },
      {
        accentColor: INDRA_COLORS.RED,
        blocks: [
          {
            type: 'text',
            content: '### 1️⃣ Card Engine Ready\n> Reusable stacked containers with brand colors, dividers, and live in-place editing.',
          },
          { type: 'divider' },
          {
            type: 'text',
            content: '### 2️⃣ Next Up: Phase 2\n> Landing cards (`#WELCOME`, `#RULES`, `#WEBSITES-LINKS`, `#ANNOUNCEMENT`) & `#STUFFS` FAQ guides.',
          },
          {
            type: 'buttons',
            buttons: [
              {
                label: 'Preview Button (OK)',
                style: 'primary',
                customId: 'setup:preview:ack',
                emoji: '✅',
              },
            ],
          },
        ],
      },
    ],
  });
}
