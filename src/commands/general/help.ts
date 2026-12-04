import { MessageFlags, PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';
import type { GuildConfigRow } from '../../db/schema.js';
import type { BotCommand } from '../../types/bot.js';
import {
  buildComponentsV2Message,
  INDRA_COLORS,
  type CardBlock,
  type CardButtonSpec,
  type ComponentsV2Payload,
} from '../../utils/cardBuilder.js';
import { resolvePrimaryShopChannelId } from '../../utils/landingCards.js';

export function buildHelpCard(options: {
  guildName?: string;
  guildId?: string;
  isAdmin: boolean;
  guildConfig?: GuildConfigRow | null;
}): ComponentsV2Payload {
  const { guildName = 'SANU 𐙚', guildId, isAdmin, guildConfig } = options;

  const memberSection = [
    '### 👤 Member Commands & Tools',
    '• `/ping` — Check SANU live WebSocket & round-trip latency',
    '• `/help` — Show available commands & quick server navigation',
    '• `/client info` — Check your active licenses, plans & expiry dates',
    '• `/review submit` | `/review stats` — Submit feedback or check verified buyer ratings',
    '• **Shop Purchase & Inquiry** — Click **🛒 Buy Now** or **🎫 Ask Question** inside any `#SHOP` channel to open a private order ticket',
    '• **Support Tickets** — Open a private 1-on-1 channel from `#TICKET`, or use `/ticket close` & `/ticket transcript` inside your ticket',
    '• **Guide FAQ Menus** — Open any `#STUFFS` guide channel and pick a topic in the dropdown for instant troubleshooting steps',
  ].join('\n');

  const musicSection = [
    '### 🎵 Music & Voice Commands (25 Commands + Live Player Card)',
    '• `/play <query>` — Play songs, YouTube/Spotify links, playlists, `random:<genre>`, or `preview:<query>` with live autocomplete',
    '• `/random [genre]` | `/search <query>` | `/preview <query>` — Browse artwork carousels or spin surprise genre mixes',
    '• `/pause` | `/resume` | `/skip` | `/previous` | `/stop` | `/join` | `/leave` | `/unmute` — Full voice & playback controls',
    '• `/queue` | `/nowplaying` | `/jump` | `/remove` | `/clearqueue` | `/shuffle` | `/loop` | `/seek` — Complete queue & timeline control',
    '• `/filter <preset>` | `/volume <1-150>` | `/247` | `/autoplay` | `/lyrics` — 14 real-time FFmpeg DSP filters, persistent settings & lyrics',
  ].join('\n');

  const adminSection = [
    '### 🛡️ Admin Commands (Configure & Customize Live)',
    '• `/setup auto-detect | channel | role | music-channel | view` — Map channels, roles & music room cleanly',
    '• `/music-theme background | color | style | channel-lock | preview | reset` — Upload custom `.gif`/image banner, glow & style',
    '• `/welcome configure | test` — Upload GIF/video/image banners, set accent color, edit greeting & preview live',
    '• `/rules post | edit | reset-default` — Customize `#RULES` text via modal popup + GIF/video media & accent theme',
    '• `/links post | add | remove | configure` — Manage `#WEBSITES-LINKS` directory buttons & media',
    '• `/announce quick | modal` — Publish styled announcements to `#ANNOUNCEMENT` with role pings & GIF/video media',
    '• `/guide init-defaults | post | edit | set-section | add-faq | remove-faq | delete` — Build & live-edit `#STUFFS` guides & FAQ dropdowns',
    '• `/shop init-defaults | create | post | edit | status | delete` — Publish `#SHOP` cards with plans, stock badges & Buy Now buttons',
    '• `/ticket panel | claim | close | reopen | delete | add | remove | rename | transcript | stats` — Customize `#TICKET` & manage support tickets',
    '• `/proof post` — Publish verified payment proof cards into `#PAYMENT-PROOF`',
    '• `/client grant | renew | revoke | info | list | sweep-expired` — Manage client orders, `@</> CLIENTS` role & auto-expiry',
    '• `/review panel | delete | stats` — Customize `#CLIENT-REVIEW` panel & moderate reviews',
  ].join('\n');

  const blocks: CardBlock[] = [
    {
      type: 'text',
      content: memberSection,
    },
    { type: 'divider' },
    {
      type: 'text',
      content: musicSection,
    },
  ];

  if (isAdmin) {
    blocks.push({ type: 'divider' });
    blocks.push({
      type: 'text',
      content: adminSection,
    });
  }

  const quickButtons: CardButtonSpec[] = [];
  if (guildId && guildConfig) {
    if (guildConfig.rulesChannelId) {
      quickButtons.push({
        label: 'Rules',
        emoji: '📜',
        style: 'link',
        url: `https://discord.com/channels/${guildId}/${guildConfig.rulesChannelId}`,
      });
    }
    const primaryShopId = resolvePrimaryShopChannelId(guildConfig.shopChannels);
    if (primaryShopId) {
      quickButtons.push({
        label: 'Shop',
        emoji: '🛒',
        style: 'link',
        url: `https://discord.com/channels/${guildId}/${primaryShopId}`,
      });
    }
    if (guildConfig.linksChannelId) {
      quickButtons.push({
        label: 'Links',
        emoji: '🔗',
        style: 'link',
        url: `https://discord.com/channels/${guildId}/${guildConfig.linksChannelId}`,
      });
    }
    if (guildConfig.ticketChannelId) {
      quickButtons.push({
        label: 'Support',
        emoji: '🎟️',
        style: 'link',
        url: `https://discord.com/channels/${guildId}/${guildConfig.ticketChannelId}`,
      });
    }
  }

  if (quickButtons.length > 0) {
    blocks.push({ type: 'divider' });
    blocks.push({ type: 'buttons', buttons: quickButtons });
  }

  blocks.push({ type: 'divider' });
  blocks.push({
    type: 'text',
    content: `-# ${guildName} • Tip: All visual panels accept uploaded GIFs, videos (.mp4/.webm), images, or https:// URLs`,
  });

  return buildComponentsV2Message({
    containers: [
      {
        blocks: [
          {
            type: 'text',
            content: '✦ **SANU 𐙚 • COMMAND REFERENCE & NAVIGATION** ✦',
          },
        ],
      },
      {
        accentColor: INDRA_COLORS.RED,
        blocks,
      },
    ],
  });
}

export const helpCommand: BotCommand = {
  category: 'general',
  cooldownSeconds: 3,
  data: new SlashCommandBuilder()
    .setName('help')
    .setDescription('View SANU 𐙚 commands and quick server navigation links.'),
  async execute(interaction, client) {
    const isAdmin = Boolean(
      interaction.inGuild() &&
        interaction.memberPermissions?.has(PermissionFlagsBits.Administrator),
    );
    const guildConfig =
      interaction.guildId && client.guildConfigService
        ? await client.guildConfigService.getConfig(interaction.guildId)
        : null;

    const card = buildHelpCard({
      guildName: interaction.guild?.name,
      guildId: interaction.guildId ?? undefined,
      isAdmin,
      guildConfig,
    });

    await interaction.reply({
      ...card,
      flags: [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral],
    });
  },
};
