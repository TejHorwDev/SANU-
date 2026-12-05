import { eq } from 'drizzle-orm';
import { ChannelType as DiscordChannelType, type Guild as DiscordGuild, type GuildBasedChannel as DiscordGuildChannel, type Role as DiscordRole } from 'discord.js';
import type { BotDatabase } from '../db/client.js';
import {
  guildConfigs,
  guides,
  managedPanels,
  musicSettings,
  products,
  type GuildConfigRow,
} from '../db/schema.js';
import { TtlCache } from '../utils/cache.js';

export type CoreChannelSlot =
  | 'admin'
  | 'registration'
  | 'welcome'
  | 'rules'
  | 'links'
  | 'announcement'
  | 'payment_proof'
  | 'review'
  | 'review_submit'
  | 'ticket'
  | 'ticket_category'
  | 'transcript'
  | 'client_chat'
  | 'support_voice'
  | 'music_voice'
  | 'music_text'
  | 'giveaway';

export type ShopChannelSlot =
  | 'external-max'
  | 'internal-max'
  | 'streamer-max'
  | 'fps-booster'
  | 'projects';

export type GuideChannelSlot = 'free-fire' | 'emulator' | 'requirements';

export type AnyChannelSlot =
  | CoreChannelSlot
  | `shop:${ShopChannelSlot}`
  | `guide:${GuideChannelSlot}`;

export interface ChannelSlotMeta {
  readonly slot: AnyChannelSlot;
  readonly label: string;
  readonly expectedKinds: readonly ('text' | 'category' | 'voice')[];
  readonly aliases: readonly string[];
}

export const CHANNEL_SLOT_CATALOG: readonly ChannelSlotMeta[] = [
  { slot: 'admin', label: 'ADMIN-COMMANDS', expectedKinds: ['text'], aliases: ['admin commands', 'admin command', 'admin'] },
  { slot: 'registration', label: 'INDRA-REGISTRATION', expectedKinds: ['text'], aliases: ['indra registration', 'registration'] },
  { slot: 'welcome', label: 'WELCOME', expectedKinds: ['text'], aliases: ['welcome'] },
  { slot: 'rules', label: 'RULES', expectedKinds: ['text'], aliases: ['rules', 'server rules'] },
  { slot: 'links', label: 'WEBSITES-LINKS', expectedKinds: ['text'], aliases: ['websites links', 'website links', 'links'] },
  { slot: 'announcement', label: 'ANNOUNCEMENT', expectedKinds: ['text'], aliases: ['announcement', 'announcements'] },
  { slot: 'payment_proof', label: 'PAYMENT-PROOF', expectedKinds: ['text'], aliases: ['payment proof', 'payment proofs', 'proofs'] },
  { slot: 'review', label: 'CLIENT-REVIEW (Feed)', expectedKinds: ['text'], aliases: ['client review', 'client reviews', 'reviews', 'vouches'] },
  { slot: 'review_submit', label: 'LEAVE-REVIEW (Submit Button)', expectedKinds: ['text'], aliases: ['leave a review', 'leave review', 'submit review', 'write review', 'give review', 'add review'] },
  { slot: 'ticket', label: 'TICKET', expectedKinds: ['text'], aliases: ['ticket', 'tickets', 'create ticket'] },
  { slot: 'ticket_category', label: 'SUPPORT Category', expectedKinds: ['category'], aliases: ['support', 'tickets'] },
  { slot: 'transcript', label: 'Ticket Transcripts', expectedKinds: ['text'], aliases: ['ticket transcripts', 'transcripts', 'ticket logs'] },
  { slot: 'client_chat', label: 'CLIENT-CHAT', expectedKinds: ['text'], aliases: ['client chat', 'clients chat'] },
  { slot: 'support_voice', label: 'CLIENT SUPPORT Voice', expectedKinds: ['voice'], aliases: ['client support', 'support voice'] },
  { slot: 'music_voice', label: 'PUBLIC VOICE', expectedKinds: ['voice'], aliases: ['public voice', 'music voice', 'voice'] },
  {
    slot: 'music_text',
    label: 'MUSIC-COMMANDS (Music)',
    expectedKinds: ['text'],
    aliases: [
      'music commands',
      'music command',
      'music channel',
      'music player',
      'songs',
      'music',
      'bot commands',
      'public chat',
    ],
  },
  { slot: 'shop:external-max', label: 'SHOP: EXTERNAL-MAX', expectedKinds: ['text'], aliases: ['external max'] },
  { slot: 'shop:internal-max', label: 'SHOP: INTERNAL-MAX', expectedKinds: ['text'], aliases: ['internal max'] },
  { slot: 'shop:streamer-max', label: 'SHOP: STREAMER-MAX', expectedKinds: ['text'], aliases: ['streamer max'] },
  { slot: 'shop:fps-booster', label: 'SHOP: FPS-BOOSTER', expectedKinds: ['text'], aliases: ['fps booster'] },
  { slot: 'shop:projects', label: 'SHOP: PROJECTS', expectedKinds: ['text'], aliases: ['projects', 'custom projects'] },
  { slot: 'guide:free-fire', label: 'STUFFS: FREE-FIRE', expectedKinds: ['text'], aliases: ['free fire', 'freefire'] },
  { slot: 'guide:emulator', label: 'STUFFS: EMULATOR', expectedKinds: ['text'], aliases: ['emulator', 'emulators'] },
  { slot: 'guide:requirements', label: 'STUFFS: REQUIREMENTS', expectedKinds: ['text'], aliases: ['requirements', 'setup requirements'] },
  {
    slot: 'giveaway',
    label: 'GIVEAWAYS',
    expectedKinds: ['text'],
    aliases: ['giveaways', 'giveaway', 'free keys', 'drops'],
  },
];

const CORE_SLOT_COLUMN_MAP: Record<CoreChannelSlot, keyof GuildConfigRow> = {
  admin: 'adminChannelId',
  registration: 'registrationChannelId',
  welcome: 'welcomeChannelId',
  rules: 'rulesChannelId',
  links: 'linksChannelId',
  announcement: 'announcementChannelId',
  payment_proof: 'paymentProofChannelId',
  review: 'reviewChannelId',
  review_submit: 'reviewSubmitChannelId',
  ticket: 'ticketChannelId',
  ticket_category: 'ticketCategoryId',
  transcript: 'transcriptChannelId',
  client_chat: 'clientChatChannelId',
  support_voice: 'supportVoiceChannelId',
  music_voice: 'musicVoiceChannelId',
  music_text: 'musicTextChannelId',
  giveaway: 'giveawayChannelId',
};

export interface AutoDetectResult {
  readonly matchedChannels: Partial<Record<AnyChannelSlot, { id: string; name: string }>>;
  readonly matchedMemberRole?: { id: string; name: string };
  readonly matchedClientRole?: { id: string; name: string };
  readonly matchedStaffRoles: Array<{ id: string; name: string }>;
  readonly unmatchedSlots: AnyChannelSlot[];
}

export interface SimpleChannelLike {
  readonly id: string;
  readonly name: string;
  readonly kind: 'text' | 'category' | 'voice' | 'other';
}

export interface SimpleRoleLike {
  readonly id: string;
  readonly name: string;
}

const SMALL_CAPS_MAP: Record<string, string> = {
  'ᴀ': 'a',
  'ʙ': 'b',
  'ᴄ': 'c',
  'ᴅ': 'd',
  'ᴇ': 'e',
  'ꜰ': 'f',
  'ɢ': 'g',
  'ʜ': 'h',
  'ɪ': 'i',
  'ᴊ': 'j',
  'ᴋ': 'k',
  'ʟ': 'l',
  'ᴍ': 'm',
  'ɴ': 'n',
  'ᴏ': 'o',
  'ᴘ': 'p',
  'ꞯ': 'q',
  'ǫ': 'q',
  'ʀ': 'r',
  'ꜱ': 's',
  'ᴛ': 't',
  'ᴜ': 'u',
  'ᴠ': 'v',
  'ᴡ': 'w',
  'ˣ': 'x',
  'ʏ': 'y',
  'ᴢ': 'z',
};

/**
 * Strip emojis, symbols, and punctuation (translating Unicode small-caps) to lowercase words.
 */
export function normalizeDiscordName(name: string): string {
  const mapped = Array.from(name, (ch) => SMALL_CAPS_MAP[ch] ?? ch).join('');
  return mapped
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function classifyDiscordChannelKind(
  type: DiscordChannelType,
): 'text' | 'category' | 'voice' | 'other' {
  if (type === DiscordChannelType.GuildText || type === DiscordChannelType.GuildAnnouncement) {
    return 'text';
  }
  if (type === DiscordChannelType.GuildCategory) {
    return 'category';
  }
  if (type === DiscordChannelType.GuildVoice || type === DiscordChannelType.GuildStageVoice) {
    return 'voice';
  }
  return 'other';
}

/**
 * Match existing Discord channels and roles against SANU's known server slots.
 */
export function detectServerMappings(
  channels: readonly SimpleChannelLike[],
  roles: readonly SimpleRoleLike[],
): AutoDetectResult {
  const matchedChannels: Partial<Record<AnyChannelSlot, { id: string; name: string }>> = {};
  const unmatchedSlots: AnyChannelSlot[] = [];

  for (const meta of CHANNEL_SLOT_CATALOG) {
    let found: SimpleChannelLike | undefined;

    for (const alias of meta.aliases) {
      found = channels.find(
        (ch) =>
          meta.expectedKinds.includes(ch.kind as 'text' | 'category' | 'voice') &&
          normalizeDiscordName(ch.name) === alias,
      );
      if (found) {
        break;
      }
    }

    if (found) {
      matchedChannels[meta.slot] = { id: found.id, name: found.name };
    } else {
      unmatchedSlots.push(meta.slot);
    }
  }

  const matchedMemberRole = roles.find((r) => {
    const norm = normalizeDiscordName(r.name);
    return norm === 'members' || norm === 'member';
  });

  const matchedClientRole = roles.find((r) => {
    const norm = normalizeDiscordName(r.name);
    return norm === 'client' || norm === 'clients' || norm === 'verified buyer';
  });

  const matchedStaffRoles = roles.filter((r) => {
    const norm = normalizeDiscordName(r.name);
    return norm === 'staff' || norm === 'admin' || norm === 'admins' || norm === 'owner' || norm === 'developer';
  });

  return {
    matchedChannels,
    matchedMemberRole: matchedMemberRole ? { id: matchedMemberRole.id, name: matchedMemberRole.name } : undefined,
    matchedClientRole: matchedClientRole ? { id: matchedClientRole.id, name: matchedClientRole.name } : undefined,
    matchedStaffRoles: matchedStaffRoles.map((r) => ({ id: r.id, name: r.name })),
    unmatchedSlots,
  };
}

export function extractGuildEntities(guild: DiscordGuild): {
  channels: SimpleChannelLike[];
  roles: SimpleRoleLike[];
} {
  const channels: SimpleChannelLike[] = guild.channels.cache.map((ch: DiscordGuildChannel) => ({
    id: ch.id,
    name: ch.name,
    kind: classifyDiscordChannelKind(ch.type),
  }));

  const roles: SimpleRoleLike[] = guild.roles.cache
    .filter((role: DiscordRole) => role.id !== guild.id && !role.managed)
    .map((role: DiscordRole) => ({
      id: role.id,
      name: role.name,
    }));

  return { channels, roles };
}

export class GuildConfigService {
  private readonly cache = new TtlCache<string, GuildConfigRow | null>(300_000);

  constructor(private readonly db: BotDatabase) {}

  async getConfig(guildId: string): Promise<GuildConfigRow | null> {
    const cached = this.cache.get(guildId);
    if (cached !== undefined) {
      return cached;
    }

    const rows = await this.db
      .select()
      .from(guildConfigs)
      .where(eq(guildConfigs.guildId, guildId))
      .limit(1);
    const result = rows[0] ?? null;
    this.cache.set(guildId, result);
    return result;
  }

  invalidateCache(guildId: string): void {
    this.cache.delete(guildId);
  }

  async ensureConfig(guildId: string): Promise<GuildConfigRow> {
    const existing = await this.getConfig(guildId);
    if (existing) {
      return existing;
    }

    const [created] = await this.db
      .insert(guildConfigs)
      .values({ guildId })
      .onConflictDoNothing()
      .returning();

    if (created) {
      this.cache.set(guildId, created);
      return created;
    }

    this.invalidateCache(guildId);
    const refetched = await this.getConfig(guildId);
    if (!refetched) {
      throw new Error(`Failed to initialize guild config for ${guildId}`);
    }
    return refetched;
  }

  async setChannelSlot(
    guildId: string,
    slot: AnyChannelSlot,
    channelId: string,
  ): Promise<GuildConfigRow> {
    const current = await this.ensureConfig(guildId);
    const now = new Date();

    if (slot.startsWith('shop:')) {
      const shopKey = slot.slice('shop:'.length);
      const nextShop = { ...current.shopChannels, [shopKey]: channelId };
      const [updated] = await this.db
        .update(guildConfigs)
        .set({ shopChannels: nextShop, updatedAt: now })
        .where(eq(guildConfigs.guildId, guildId))
        .returning();
      this.cache.set(guildId, updated!);
      return updated!;
    }

    if (slot.startsWith('guide:')) {
      const guideKey = slot.slice('guide:'.length);
      const nextGuides = { ...current.guideChannels, [guideKey]: channelId };
      const [updated] = await this.db
        .update(guildConfigs)
        .set({ guideChannels: nextGuides, updatedAt: now })
        .where(eq(guildConfigs.guildId, guildId))
        .returning();
      this.cache.set(guildId, updated!);
      return updated!;
    }

    const columnKey = CORE_SLOT_COLUMN_MAP[slot as CoreChannelSlot];
    const [updated] = await this.db
      .update(guildConfigs)
      .set({ [columnKey]: channelId, updatedAt: now })
      .where(eq(guildConfigs.guildId, guildId))
      .returning();
    this.cache.set(guildId, updated!);
    return updated!;
  }

  async setMemberRole(guildId: string, roleId: string): Promise<GuildConfigRow> {
    await this.ensureConfig(guildId);
    const [updated] = await this.db
      .update(guildConfigs)
      .set({ memberRoleId: roleId, updatedAt: new Date() })
      .where(eq(guildConfigs.guildId, guildId))
      .returning();
    this.cache.set(guildId, updated!);
    return updated!;
  }

  async setClientRole(guildId: string, roleId: string): Promise<GuildConfigRow> {
    await this.ensureConfig(guildId);
    const [updated] = await this.db
      .update(guildConfigs)
      .set({ clientRoleId: roleId, updatedAt: new Date() })
      .where(eq(guildConfigs.guildId, guildId))
      .returning();
    this.cache.set(guildId, updated!);
    return updated!;
  }

  async addStaffRole(guildId: string, roleId: string): Promise<GuildConfigRow> {
    const current = await this.ensureConfig(guildId);
    if (current.staffRoleIds.includes(roleId)) {
      return current;
    }
    const nextStaff = [...current.staffRoleIds, roleId];
    const [updated] = await this.db
      .update(guildConfigs)
      .set({ staffRoleIds: nextStaff, updatedAt: new Date() })
      .where(eq(guildConfigs.guildId, guildId))
      .returning();
    this.cache.set(guildId, updated!);
    return updated!;
  }

  async removeStaffRole(guildId: string, roleId: string): Promise<GuildConfigRow> {
    const current = await this.ensureConfig(guildId);
    const nextStaff = current.staffRoleIds.filter((id) => id !== roleId);
    const [updated] = await this.db
      .update(guildConfigs)
      .set({ staffRoleIds: nextStaff, updatedAt: new Date() })
      .where(eq(guildConfigs.guildId, guildId))
      .returning();
    this.cache.set(guildId, updated!);
    return updated!;
  }

  async applyAutoDetect(guildId: string, detected: AutoDetectResult): Promise<GuildConfigRow> {
    const current = await this.ensureConfig(guildId);
    const patch: Partial<typeof guildConfigs.$inferInsert> = {
      updatedAt: new Date(),
    };

    const nextShop = { ...current.shopChannels };
    const nextGuides = { ...current.guideChannels };

    for (const [slotKey, match] of Object.entries(detected.matchedChannels) as Array<
      [AnyChannelSlot, { id: string; name: string } | undefined]
    >) {
      if (!match) {
        continue;
      }
      if (slotKey.startsWith('shop:')) {
        nextShop[slotKey.slice('shop:'.length)] = match.id;
      } else if (slotKey.startsWith('guide:')) {
        nextGuides[slotKey.slice('guide:'.length)] = match.id;
      } else {
        const col = CORE_SLOT_COLUMN_MAP[slotKey as CoreChannelSlot];
        (patch as Record<string, unknown>)[col] = match.id;
      }
    }

    patch.shopChannels = nextShop;
    patch.guideChannels = nextGuides;

    if (detected.matchedMemberRole) {
      patch.memberRoleId = detected.matchedMemberRole.id;
    }
    if (detected.matchedClientRole) {
      patch.clientRoleId = detected.matchedClientRole.id;
    }
    if (detected.matchedStaffRoles.length > 0) {
      const mergedStaff = new Set([
        ...current.staffRoleIds,
        ...detected.matchedStaffRoles.map((r) => r.id),
      ]);
      patch.staffRoleIds = Array.from(mergedStaff);
    }

    const [updated] = await this.db
      .update(guildConfigs)
      .set(patch)
      .where(eq(guildConfigs.guildId, guildId))
      .returning();
    this.cache.set(guildId, updated!);
    return updated!;
  }

  async setGlobalAppearance(
    guildId: string,
    patch: { globalAccentColor?: number; brandName?: string },
  ): Promise<GuildConfigRow> {
    await this.ensureConfig(guildId);
    const setObj: Partial<typeof guildConfigs.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (patch.globalAccentColor !== undefined) {
      setObj.globalAccentColor = patch.globalAccentColor & 0xffffff;
    }
    if (patch.brandName !== undefined && patch.brandName.trim()) {
      setObj.brandName = patch.brandName.trim().slice(0, 80);
    }

    const [updated] = await this.db
      .update(guildConfigs)
      .set(setObj)
      .where(eq(guildConfigs.guildId, guildId))
      .returning();
    this.cache.set(guildId, updated!);
    return updated!;
  }

  /**
   * Apply a single left-bar accent color uniformly across ALL bot tables for the guild.
   */
  async applyGlobalAccentColor(guildId: string, colorInt: number): Promise<GuildConfigRow> {
    const cleanColor = colorInt & 0xffffff;
    const hexColor = `#${cleanColor.toString(16).padStart(6, '0')}`;
    const now = new Date();

    const updatedConfig = await this.setGlobalAppearance(guildId, {
      globalAccentColor: cleanColor,
    });

    const panelRows = await this.db
      .select()
      .from(managedPanels)
      .where(eq(managedPanels.guildId, guildId));

    for (const panel of panelRows) {
      const nextPayload = {
        ...(panel.payloadJson ?? {}),
        accentColor: cleanColor,
      };
      await this.db
        .update(managedPanels)
        .set({ payloadJson: nextPayload, updatedAt: now })
        .where(eq(managedPanels.id, panel.id));
    }

    await this.db
      .update(products)
      .set({ accentColor: cleanColor, updatedAt: now })
      .where(eq(products.guildId, guildId));

    await this.db
      .update(guides)
      .set({ accentColor: cleanColor, updatedAt: now })
      .where(eq(guides.guildId, guildId));

    await this.db
      .insert(musicSettings)
      .values({
        guildId,
        cardAccentColor: hexColor,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: musicSettings.guildId,
        set: { cardAccentColor: hexColor, updatedAt: now },
      });

    return updatedConfig;
  }

  async updateYouTubeAiSettings(
    guildId: string,
    patch: {
      geminiApiKey?: string | null;
      youtubeChannelName?: string;
      youtubeChannelHandle?: string;
      youtubeChannelUrl?: string;
      giveawayChannelId?: string | null;
    },
  ): Promise<GuildConfigRow> {
    await this.ensureConfig(guildId);
    const updates: Partial<typeof guildConfigs.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (patch.geminiApiKey !== undefined) {
      updates.geminiApiKey = patch.geminiApiKey?.trim() || null;
    }
    if (patch.youtubeChannelName !== undefined && patch.youtubeChannelName.trim()) {
      updates.youtubeChannelName = patch.youtubeChannelName.trim();
    }
    if (patch.youtubeChannelHandle !== undefined && patch.youtubeChannelHandle.trim()) {
      updates.youtubeChannelHandle = patch.youtubeChannelHandle.trim();
    }
    if (patch.youtubeChannelUrl !== undefined && patch.youtubeChannelUrl.trim()) {
      updates.youtubeChannelUrl = patch.youtubeChannelUrl.trim();
    }
    if (patch.giveawayChannelId !== undefined) {
      updates.giveawayChannelId = patch.giveawayChannelId;
    }

    const [updated] = await this.db
      .update(guildConfigs)
      .set(updates)
      .where(eq(guildConfigs.guildId, guildId))
      .returning();
    this.cache.set(guildId, updated!);
    return updated!;
  }
}
